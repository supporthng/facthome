import type { PoolClient } from "pg";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { ErrorNegocio } from "../db.js";
import { insertarProductos, productosPrueba } from "../semilla.js";
import { armarCuotas, type Frecuencia } from "./credito-plan.js";
import { codigoContrato } from "./contrato.js";
import { ROLES_FABRICA } from "../roles-fabrica.js";

/**
 * La historia de la empresa de prueba («Mueblería Demo»), para practicar con datos que parecen de una tienda que ya trabaja:
 *  - 22 productos más (40 en total) de muebles y electrodomésticos, y 40 clientes con nombres, cédulas y teléfonos inventados.
 *  - Contratos con su historia: unos al día, otros atrasados (con mora) y otros casi pagados; un cobrador de calle con los atrasados.
 *  - Ventas enviadas a caja («Por cobrar»), apartados con abonos e interesados del CRM en distintas etapas.
 * Las deudas entran como saldos (como al migrar de otro sistema): no se emite ningún comprobante. Se llama dentro de la transacción
 * que crea la empresa de prueba; si ya tiene la historia, no hace nada.
 */
const NOMBRES = ["María", "José", "Ana", "Luis", "Carmen", "Pedro", "Rosa", "Juan", "Altagracia", "Rafael", "Yolanda", "Miguel", "Francisca", "Ramón", "Milagros",
  "Carlos", "Mercedes", "Manuel", "Juana", "Antonio"];
const APELLIDOS = ["Pérez", "Rodríguez", "Martínez", "Gómez", "Santos", "Reyes", "Díaz", "Peña", "Castillo", "Jiménez", "Ramírez", "Féliz", "Batista", "Núñez",
  "De la Cruz", "Polanco", "Almonte", "Tejada", "Vásquez", "Mejía"];
const SECTORES = ["Los Mina, Santo Domingo Este", "Villa Mella, Santo Domingo Norte", "Herrera, Santo Domingo Oeste", "Los Alcarrizos", "Ensanche Ozama",
  "Cristo Rey, Distrito Nacional", "Villa Consuelo", "San Isidro", "Sabana Perdida", "Pantoja"];
const CALLES = ["C/ Duarte", "C/ Primera", "Av. Charles de Gaulle", "C/ Sánchez", "C/ Mella", "Av. Venezuela", "C/ 5", "C/ Las Palmas", "Av. Independencia", "C/ El Sol"];

/** Cédula inventada pero con su dígito verificador correcto (empieza por 001-99…, que no se asigna) */
export function cedulaPrueba(n: number): string {
  const base = `00199${String(n).padStart(5, "0")}`;
  let suma = 0;
  for (let i = 0; i < 10; i++) { let v = Number(base[i]) * (i % 2 === 0 ? 1 : 2); if (v > 9) v -= 9; suma += v; }
  return base + String((10 - (suma % 10)) % 10);
}

const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const restarDias = (f: string, d: number) => new Date(Date.parse(f + "T12:00:00Z") - d * 86400e3).toISOString().slice(0, 10);

/** Carga la historia dentro de la transacción dada. Devuelve cuántos de cada cosa (o null si ya estaba). */
export async function cargarHistoriaPrueba(c: PoolClient, empresaId: string, adminId: string) {
  const q = (sql: string, p: unknown[] = []) => c.query(sql, p);
  const uno = async <T>(sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0] as T | undefined;
  await q("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);

  // Sucursal (la de este servidor si es de la empresa), su almacén principal y una caja
  if (await uno("SELECT 1 FROM clientes WHERE empresa_id = $1 AND documento LIKE '00199%' LIMIT 1", [empresaId])) return null;
  const suc = await uno<{ id: string }>("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY codigo LIMIT 1", [empresaId]);
  if (!suc) throw new ErrorNegocio("Cree primero la sucursal de la empresa");
  const alm = await uno<{ id: string }>("SELECT id FROM almacenes WHERE sucursal_id = $1 ORDER BY es_principal DESC LIMIT 1", [suc.id]);
  if (!alm) throw new ErrorNegocio("La sucursal no tiene almacén");
  const caja = await uno<{ id: string }>("SELECT id FROM cajas WHERE sucursal_id = $1 AND activo AND NOT eliminada ORDER BY numero LIMIT 1", [suc.id]);

  // Los productos de más, en las categorías y listas de la empresa
  const itbis = (await uno<{ id: string }>("SELECT id FROM impuestos WHERE empresa_id = $1 AND tasa = 0.18 ORDER BY nombre LIMIT 1", [empresaId]))?.id;
  const lista = async (nivel: number) => (await uno<{ id: string }>("SELECT id FROM listas_precio WHERE empresa_id = $1 AND nivel = $2 LIMIT 1", [empresaId, nivel]))?.id;
  const precio1 = await lista(1), precio2 = await lista(2), precio3 = await lista(3);
  if (!itbis || !precio1 || !precio2 || !precio3) throw new ErrorNegocio("A la empresa de prueba le faltan el ITBIS o las listas de precio");
  const cats = Object.fromEntries((await c.query<{ nombre: string; id: string }>("SELECT nombre, id FROM categorias WHERE empresa_id = $1", [empresaId])).rows.map((x) => [x.nombre, x.id]));
  if (!(await uno("SELECT 1 FROM productos WHERE empresa_id = $1 AND sku = $2", [empresaId, productosPrueba[0][0]]))) {
    await insertarProductos(q, { empresa: empresaId, sucursal: suc.id, almacen: alm.id, admin: adminId, itbis18: itbis, precio1, precio2, precio3 }, cats, productosPrueba);
  }
  const ids = Object.fromEntries((await c.query<{ sku: string; id: string }>("SELECT sku, id FROM productos WHERE empresa_id = $1", [empresaId])).rows.map((x) => [x.sku, x.id]));
  const presentacion = async (sku: string) => (await uno<{ id: string; precio: string }>(
    `SELECT pr.id, COALESCE((SELECT pc.precio::text FROM precios pc WHERE pc.presentacion_id = pr.id AND pc.lista_precio_id = $2), '0') AS precio
       FROM presentaciones pr WHERE pr.producto_id = $1 AND pr.es_principal`, [ids[sku], precio1]))!;

  // Financiamiento
  await q("INSERT INTO credito_config (empresa_id, mora_pct, dias_gracia) VALUES ($1, 5, 5) ON CONFLICT (empresa_id) DO NOTHING", [empresaId]);
  if (!(await uno("SELECT 1 FROM cxc_planes_catalogo WHERE empresa_id = $1", [empresaId]))) {
    for (const [nombre, cuotas, frecuencia, interes, inicial, minimo] of [
      ["3 meses", 3, "MENSUAL", 5, 20, 0], ["6 meses", 6, "MENSUAL", 12, 20, 0], ["12 meses", 12, "MENSUAL", 24, 15, 15000],
      ["12 quincenas", 12, "QUINCENAL", 10, 20, 0], ["24 semanas", 24, "SEMANAL", 14, 25, 0],
    ] as const) {
      await q("INSERT INTO cxc_planes_catalogo (id, empresa_id, nombre, cuotas, frecuencia, interes_pct, inicial_min_pct, monto_minimo) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [uuidv7(), empresaId, nombre, cuotas, frecuencia, interes, inicial, minimo]);
    }
  }
  const cfg = (await uno<{ mora_pct: string; dias_gracia: number }>("SELECT mora_pct::text, dias_gracia FROM credito_config WHERE empresa_id = $1", [empresaId]))!;

  // Clientes inventados
  const clientes: { id: string; nombre: string; telefono: string }[] = [];
  for (let i = 0; i < 40; i++) {
    const nombre = `${NOMBRES[i % 20]} ${APELLIDOS[(i * 7) % 20]} ${APELLIDOS[(i * 3 + 5) % 20]}`;
    const telefono = `${["809", "829", "849"][i % 3]}-555-${String(1100 + i * 7).padStart(4, "0")}`;
    const id = uuidv7();
    await q(`INSERT INTO clientes (id, empresa_id, tipo_documento, documento, nombre, telefono, direccion, limite_credito, dias_credito)
             VALUES ($1,$2,'CEDULA',$3,$4,$5,$6,$7,30)`,
      [id, empresaId, cedulaPrueba(i + 1), nombre, telefono, `${CALLES[i % 10]} #${10 + i * 3}, ${SECTORES[(i * 3) % 10]}`, [50000, 80000, 120000, 150000][i % 4]]);
    clientes.push({ id, nombre, telefono });
  }

  // Contratos con su historia: capital, plan, hace cuántos días se hizo y cuántas cuotas pagó
  const historia: [number, string, number, Frecuencia, number, number][] = [
    // cliente, sku vendido, cuotas, frecuencia, días desde el contrato, cuotas pagadas
    [0, "SAL006", 6, "MENSUAL", 75, 2], [1, "ELE001", 12, "MENSUAL", 200, 6], [2, "HAB001", 6, "MENSUAL", 95, 1], [3, "TEC001", 12, "QUINCENAL", 120, 5],
    [4, "COM001", 6, "MENSUAL", 40, 1], [5, "ELE003", 12, "MENSUAL", 150, 3], [6, "SAL001", 24, "SEMANAL", 90, 9], [7, "COL001", 3, "MENSUAL", 70, 2],
    [8, "ELE007", 12, "QUINCENAL", 60, 4], [9, "HAB006", 6, "MENSUAL", 130, 2], [10, "TEC004", 12, "MENSUAL", 30, 1], [11, "SAL005", 6, "MENSUAL", 170, 5],
    [12, "ELE004", 12, "MENSUAL", 20, 0], [13, "COM004", 3, "MENSUAL", 100, 3],
  ];
  const interesDe: Record<string, number> = { "3-MENSUAL": 5, "6-MENSUAL": 12, "12-MENSUAL": 24, "12-QUINCENAL": 10, "24-SEMANAL": 14 };
  const nombrePlan: Record<string, string> = { "3-MENSUAL": "3 meses", "6-MENSUAL": "6 meses", "12-MENSUAL": "12 meses", "12-QUINCENAL": "12 quincenas", "24-SEMANAL": "24 semanas" };
  const hoy = hoyRD();
  const contratos: { id: string; cliente: number; atrasado: boolean }[] = [];
  let numero = ((await uno<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int AS n FROM cxc_planes WHERE empresa_id = $1", [empresaId]))!.n);
  for (const [ci, sku, nCuotas, frecuencia, hace, pagadas] of historia) {
    const cl = clientes[ci]!;
    const p = await presentacion(sku);
    const total = new Decimal(p.precio);
    const inicial = total.mul(0.2).toDecimalPlaces(0);
    const capital = total.minus(inicial);
    const desde = restarDias(hoy, hace);
    const clave = `${nCuotas}-${frecuencia}`;
    const plan = armarCuotas({ capital, interesPct: interesDe[clave]!, cuotas: nCuotas, frecuencia, desde });
    const id = uuidv7();
    numero++;
    const creado = `${desde}T14:00:00Z`;
    // La deuda entra como saldo de prueba (sin factura), con el interés del plan aparte, como al financiar
    await q(`INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por, creado_en)
             VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5,$7)`, [uuidv7(), suc.id, cl.id, capital.toFixed(2), adminId, `Saldo de prueba: ${sku} financiado (datos de prueba)`, creado]);
    await q(`INSERT INTO cxc_planes (id, empresa_id, cliente_id, venta_id, nombre, capital, interes_pct, interes, total, cuotas, frecuencia, mora_pct, dias_gracia, notas, usuario_id, numero, creado_en)
             VALUES ($1,$2,$3,NULL,$4,$5,$6,$7,$8,$9,$10,$11,$12,'Datos de prueba',$13,$14,$15)`,
      [id, empresaId, cl.id, nombrePlan[clave], plan.capital, interesDe[clave], plan.interes, plan.total, nCuotas, frecuencia, cfg.mora_pct, cfg.dias_gracia, adminId, numero, creado]);
    for (const x of plan.cuotas) await q("INSERT INTO cxc_cuotas (id, plan_id, numero, vence, monto) VALUES ($1,$2,$3,$4,$5)", [uuidv7(), id, x.numero, x.vence, x.monto]);
    if (new Decimal(plan.interes).gt(0)) {
      await q(`INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por, plan_id, creado_en)
               VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5,$7,$8)`,
        [uuidv7(), suc.id, cl.id, plan.interes, adminId, `Interés del plan «${nombrePlan[clave]}» · ${codigoContrato(numero)}`, id, creado]);
    }
    // Las cuotas que pagó, cada una el día que vencía
    for (const x of plan.cuotas.slice(0, pagadas)) {
      const fecha = x.vence > hoy ? hoy : x.vence;
      await q(`INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, forma_pago, notas, creado_en)
               VALUES ($1,$2,$3,'ABONO',$4,$5,$6,$7,$8)`,
        [uuidv7(), suc.id, cl.id, new Decimal(x.monto).neg().toFixed(2), adminId, ["EFECTIVO", "TRANSFERENCIA", "EFECTIVO"][x.numero % 3], `Cuota ${x.numero} (datos de prueba)`, `${fecha}T15:00:00Z`]);
    }
    const vencidas = plan.cuotas.slice(pagadas).filter((x) => x.vence < restarDias(hoy, cfg.dias_gracia)).length;
    contratos.push({ id, cliente: ci, atrasado: vencidas > 0 });
  }

  // Cobrador de calle con los contratos atrasados (entra cuando el administrador le ponga la contraseña)
  let rolCobrador = await uno<{ id: string }>("SELECT id FROM roles WHERE empresa_id = $1 AND nombre = 'Cobrador' LIMIT 1", [empresaId]);
  if (!rolCobrador) {
    rolCobrador = { id: uuidv7() };
    const permisos = ROLES_FABRICA.find((r) => r.nombre === "Cobrador")?.permisos ?? ["cxc.abono", "admin.cobranza"];
    await q("INSERT INTO roles (id, empresa_id, nombre, permisos) VALUES ($1,$2,'Cobrador',$3)", [rolCobrador.id, empresaId, permisos]);
  }
  let cobradores = 0;
  {
    const usuario = (await uno("SELECT 1 FROM usuarios WHERE empresa_id = $1 AND usuario = 'cobrador.prueba'", [empresaId])) ? null : "cobrador.prueba";
    if (usuario) {
      const cob = uuidv7();
      await q("INSERT INTO usuarios (id, empresa_id, rol_id, nombre, usuario, clave_hash) VALUES ($1,$2,$3,'Cobrador de prueba',$4,'pendiente')", [cob, empresaId, rolCobrador.id, usuario]);
      for (const k of contratos.filter((x) => x.atrasado)) await q("INSERT INTO cobranza_asignaciones (plan_id, cobrador_id, asignado_por) VALUES ($1,$2,$3)", [k.id, cob, adminId]);
      cobradores = 1;
    }
  }

  // Ventas enviadas a caja («Por cobrar»): una de contado y otra a plazos, para practicar el cobro
  let porCobrar = 0;
  if (caja) {
    const plan6 = await uno<{ id: string }>("SELECT id FROM cxc_planes_catalogo WHERE empresa_id = $1 AND nombre = '6 meses'", [empresaId]);
    for (const [ci, skus, aPlazos] of [[20, ["SAL007", "SAL008"], false], [21, ["COM004", "COM005"], true], [22, ["COL004"], false]] as const) {
      const items: { presentacionId: string; cantidad: string }[] = [];
      let total = new Decimal(0);
      for (const sku of skus) {
        const p = await presentacion(sku);
        const cant = sku === "COM005" ? 4 : 1;
        items.push({ presentacionId: p.id, cantidad: String(cant) });
        total = total.plus(new Decimal(p.precio).mul(cant));
      }
      await q(`INSERT INTO ventas_por_cobrar (id, sucursal_id, numero, caja_id, cliente_id, items, total, notas, creada_por, plan_id, inicial)
               VALUES ($1,$2,(SELECT COALESCE(MAX(numero),0)+1 FROM ventas_por_cobrar WHERE sucursal_id = $2),$3,$4,$5::jsonb,$6,$7,$8,$9,$10)`,
        [uuidv7(), suc.id, caja.id, clientes[ci]!.id, JSON.stringify(items), total.toFixed(2), "Datos de prueba", adminId,
          aPlazos && plan6 ? plan6.id : null, aPlazos && plan6 ? total.mul(0.25).toDecimalPlaces(0).toFixed(2) : "0"]);
      porCobrar++;
    }
  }

  // Apartados con abonos (uno ya vencido)
  let apartados = 0;
  let numAp = (await uno<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int AS n FROM apartados WHERE sucursal_id = $1", [suc.id]))!.n;
  for (const [ci, sku, cant, abonos, vence] of [[24, "HAB004", 1, ["3000", "2500"], 20], [25, "ELE005", 1, ["2000"], 25], [26, "COM007", 4, ["1500", "1500", "1000"], -5]] as const) {
    const p = await presentacion(sku);
    const total = new Decimal(p.precio).mul(cant);
    const id = uuidv7();
    numAp++;
    const pagado = abonos.reduce((a, x) => a.plus(x), new Decimal(0));
    await q(`INSERT INTO apartados (id, empresa_id, sucursal_id, numero, cliente_id, items, total, pagado, vence, notas, creado_por, creado_en)
             VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,'Datos de prueba',$10,$11)`,
      [id, empresaId, suc.id, numAp, clientes[ci]!.id, JSON.stringify([{ presentacionId: p.id, cantidad: String(cant) }]), total.toFixed(2), pagado.toFixed(2),
        restarDias(hoy, -vence), adminId, `${restarDias(hoy, 25)}T14:00:00Z`]);
    for (const [n, m] of abonos.entries()) {
      await q("INSERT INTO apartados_pagos (id, apartado_id, tipo, monto, forma_pago, usuario_id, creado_en) VALUES ($1,$2,'ABONO',$3,'EFECTIVO',$4,$5)",
        [uuidv7(), id, m, adminId, `${restarDias(hoy, 25 - n * 7)}T15:00:00Z`]);
    }
    apartados++;
  }

  // Interesados del CRM en distintas etapas
  const interesados: [number, string, string, string, string, string, number][] = [
    [30, "Juego de comedor de 6 sillas", "CREDITO", "WHATSAPP", "NUEVO", "", 0],
    [31, "Nevera de 18 pies y estufa", "CREDITO", "TIENDA", "CONTACTADO", "Viene el sábado con el esposo", 1],
    [32, "Colchón king", "CONTADO", "PAGINA", "COTIZADO", "Se le envió la cotización por WhatsApp", 2],
    [33, "Juego de habitación para la hija", "CREDITO", "REFERIDO", "SOLICITUD", "Trajo la carta de trabajo", -1],
    [34, "Televisor de 65 pulgadas", "CONTADO", "REDES", "PERDIDO", "Compró en otra tienda", 0],
    [35, "Aire acondicionado de 12 000 BTU", "NO_SABE", "LLAMADA", "CONTACTADO", "Pidió precio a plazos", 0],
  ];
  let numCrm = (await uno<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int AS n FROM crm_interesados WHERE empresa_id = $1", [empresaId]))!.n;
  for (const [ci, interes, forma, origen, etapa, nota, proximo] of interesados) {
    const cl = clientes[ci]!;
    const id = uuidv7();
    numCrm++;
    const cerrado = etapa === "PERDIDO";
    await q(`INSERT INTO crm_interesados (id, empresa_id, numero, sucursal_id, nombre, telefono, interes, forma_pago, origen, vendedor_id, etapa, motivo_perdida,
                                          proximo_contacto, creado_por, creado_en, cerrado_en)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$10,$14,$15)`,
      [id, empresaId, numCrm, suc.id, cl.nombre, cl.telefono, interes, forma, origen, adminId, etapa, cerrado ? nota : null,
        cerrado ? null : `${restarDias(hoy, -proximo)}T14:00:00Z`, `${restarDias(hoy, 6)}T13:00:00Z`, cerrado ? `${restarDias(hoy, 1)}T13:00:00Z` : null]);
    if (nota && !cerrado) await q("INSERT INTO crm_actividades (id, interesado_id, tipo, texto, usuario_id, creado_en) VALUES ($1,$2,'LLAMADA',$3,$4,$5)",
      [uuidv7(), id, nota, adminId, `${restarDias(hoy, 3)}T15:00:00Z`]);
  }

  // Chofer de las entregas, si no hay
  if (!(await uno("SELECT 1 FROM repartidores WHERE sucursal_id = $1", [suc.id]))) {
    await q("INSERT INTO repartidores (id, sucursal_id, nombre, telefono, vehiculo) VALUES ($1,$2,'Chofer de prueba','809-555-0909','Camión')", [uuidv7(), suc.id]);
  }

  return {
    productos: Object.keys(ids).length, clientes: clientes.length, contratos: contratos.length, atrasados: contratos.filter((x) => x.atrasado).length,
    porCobrar, apartados, interesados: interesados.length, cobradores,
  };
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { aplicarAbono } from "./cxc-aplicar.js";
import { emitirRecibo } from "./venta-plazos.js";
import { construirRutaCobranza } from "./central-cobranza.js";
import { uuidv7, calcularLinea } from "@facthome/compartido";

/**
 * App del cobrador (mueblería). El celular baja SU ruta del día, y lo que hace en la calle (cobros y visitas) lo guarda con su
 * propio identificador y lo envía cuando hay internet. Un envío repetido devuelve el resultado ya guardado: el cobro no se duplica.
 *  - El cobro es un abono normal a la cuenta del cliente (con recibo numerado), igual que en la oficina.
 *  - Una visita es una gestión de cobranza (promesa de pago, no localizado, etc.).
 * Pide el permiso «admin.cobranza» (también para leer).
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

const Cobro = z.object({
  id: uuid, tipo: z.literal("COBRO"), hechaEn: z.string().datetime({ offset: true }), planId: uuid, monto,
  formaPago: z.enum(["EFECTIVO", "TRANSFERENCIA", "CHEQUE"]).default("EFECTIVO"), referencia: z.string().trim().max(40).optional(), nota: z.string().trim().max(200).optional(),
});
const Gestion = z.object({
  id: uuid, tipo: z.literal("GESTION"), hechaEn: z.string().datetime({ offset: true }), planId: uuid,
  medio: z.enum(["LLAMADA", "VISITA", "MENSAJE", "OTRO"]).default("VISITA"), resultado: z.enum(["PROMESA", "NO_LOCALIZADO", "SIN_PAGO", "OTRO"]),
  nota: z.string().trim().max(500).optional(), promesaFecha: fechaZ.optional(), promesaMonto: monto.optional(), proximaFecha: fechaZ.optional(),
});
const Cotizacion = z.object({
  id: uuid, tipo: z.literal("COTIZACION"), hechaEn: z.string().datetime({ offset: true }),
  clienteId: uuid.nullable().default(null), clienteNombre: z.string().trim().min(2, "Escriba el nombre del cliente").max(150),
  clienteTelefono: z.string().trim().max(30).nullable().default(null), clienteDocumento: z.string().trim().max(20).nullable().default(null),
  notas: z.string().trim().max(500).nullable().default(null),
  // El precio no viaja: lo pone el servidor con la lista de precios del cliente (el teléfono solo muestra un aproximado)
  lineas: z.array(z.object({ presentacionId: uuid, cantidad: z.number().positive().max(100_000) })).min(1, "Agregue al menos un producto").max(60),
});
const SolicitudPedido = z.object({ id: uuid, tipo: z.literal("PEDIDO"), hechaEn: z.string().datetime({ offset: true }), cotizacionId: uuid, nota: z.string().trim().max(300).optional() });
export const OperacionSchema = z.discriminatedUnion("tipo", [Cobro, Gestion, Cotizacion, SolicitudPedido]);
export type Operacion = z.infer<typeof OperacionSchema>;

export async function rutasCentralCobrador(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  /** Mi ruta: los planes que me asignaron con cuotas vencidas, por vencer o con promesa para hoy */
  app.get("/central/cobrador/ruta", async (req) => {
    const q = z.object({ dias: z.coerce.number().int().min(0).max(30).default(3) }).parse(req.query);
    const filas = await construirRutaCobranza(empresaDe(req), sucursalesDe(req), { dias: q.dias, cobradorId: usuarioDe(req), ordenRuta: true });
    return { generadaEn: new Date().toISOString(), hoy: hoyRD(), filas };
  });

  /**
   * Lo que el celular guarda para cotizar sin internet: productos con su precio (lista predeterminada) y los clientes.
   * Los precios son una referencia: la cotización se vuelve a calcular en el servidor.
   */
  app.get("/central/cobrador/catalogo", async (req) => {
    const e = empresaDe(req);
    const productos = await pool.query(
      `SELECT pr.id, p.nombre || CASE WHEN pr.es_principal THEN '' ELSE ' · ' || pr.nombre END AS nombre, p.sku, p.imagen IS NOT NULL AS "conFoto",
              p.precio_incluye_impuesto AS "incluyeItbis", i.tasa::float AS "tasaItbis",
              COALESCE((SELECT x.precio::float FROM precios x WHERE x.presentacion_id = pr.id AND x.activo AND x.sucursal_id IS NULL
                         AND x.lista_precio_id = (SELECT id FROM listas_precio WHERE empresa_id = $1 AND es_predeterminada LIMIT 1) LIMIT 1), 0) AS precio
         FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id JOIN impuestos i ON i.id = p.impuesto_id
        WHERE p.empresa_id = $1 AND p.activo ORDER BY p.nombre, pr.factor LIMIT 5000`, [e]);
    const clientes = await pool.query(
      `SELECT id, nombre, telefono, documento, direccion FROM clientes WHERE empresa_id = $1 AND activo ORDER BY nombre LIMIT 5000`, [e]);
    return { generadoEn: new Date().toISOString(), productos: productos.rows.map(({ conFoto, ...r }) => r), clientes: clientes.rows };
  });

  /** Lo que he cobrado hoy (para entregar el dinero): por forma de pago */
  app.get("/central/cobrador/hoy", async (req) => {
    const r = await pool.query(
      `SELECT r.forma_pago AS "formaPago", COUNT(*)::int AS cobros, SUM(r.monto)::text AS total
         FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id
        WHERE s.empresa_id = $1 AND r.usuario_id = $2 AND r.creado_en >= ($3::date + interval '4 hours') AND r.creado_en < ($3::date + interval '28 hours')
        GROUP BY r.forma_pago ORDER BY r.forma_pago`, [empresaDe(req), usuarioDe(req), hoyRD()]);
    const e = await pool.query(
      `SELECT COALESCE(SUM(monto), 0)::text AS t FROM cobranza_entregas WHERE empresa_id = $1 AND cobrador_id = $2 AND fecha = $3`, [empresaDe(req), usuarioDe(req), hoyRD()]);
    return { fecha: hoyRD(), formas: r.rows, entregado: e.rows[0].t as string };
  });

  /**
   * Recibe lo hecho en la calle. Cada operación se procesa sola: si una falla (p. ej. el cliente ya pagó en la oficina y el cobro
   * pasaría de lo que debe) las demás siguen, y el resultado de cada una vuelve al celular.
   */
  app.post("/central/cobrador/sincronizar", async (req) => {
    const empresaId = empresaDe(req);
    const usuarioId = usuarioDe(req);
    const { operaciones } = z.object({ operaciones: z.array(z.unknown()).max(200) }).parse(req.body);
    const resultados: { id: string | null; ok: boolean; [k: string]: unknown }[] = [];
    for (const cruda of operaciones) {
      const p = OperacionSchema.safeParse(cruda);
      if (!p.success) {
        const id = (cruda as { id?: unknown })?.id;
        resultados.push({ id: typeof id === "string" ? id : null, ok: false, error: "Operación inválida", definitivo: true });
        continue;
      }
      const op = p.data;
      try {
        resultados.push({ id: op.id, ...(await procesar(empresaId, usuarioId, op, sucursalesDe(req))) });
      } catch (e) {
        if (!(e instanceof ErrorNegocio)) throw e;
        resultados.push({ id: op.id, ok: false, error: e.message, definitivo: true }); // no se reintenta: el cobrador la ve como rechazada
      }
    }
    return { resultados };
  });
}

async function procesar(empresaId: string, usuarioId: string, op: Operacion, permitidas: string[] | null): Promise<{ ok: true; [k: string]: unknown }> {
  return enTransaccion(async (c) => {
    // Mismo identificador = misma operación: se devuelve lo que ya se hizo
    await c.query("SELECT pg_advisory_xact_lock(hashtext('cobrador_op:' || $1))", [op.id]);
    const previa = (await c.query<{ resultado: { ok: true } }>("SELECT resultado FROM cobrador_operaciones WHERE id = $1", [op.id])).rows[0];
    if (previa) return { ...previa.resultado, repetida: true };

    if (op.tipo === "COTIZACION") return guardarOperacion(c, empresaId, usuarioId, op, await crearCotizacion(c, empresaId, usuarioId, op));
    if (op.tipo === "PEDIDO") return guardarOperacion(c, empresaId, usuarioId, op, await solicitarPedido(c, empresaId, usuarioId, op));

    const plan = (await c.query<{ cliente_id: string; sucursal_id: string | null; venta_id: string | null }>(
      `SELECT p.cliente_id, v.sucursal_id, p.venta_id FROM cxc_planes p LEFT JOIN ventas v ON v.id = p.venta_id
        WHERE p.id = $1 AND p.empresa_id = $2 AND p.estado = 'ACTIVO'`, [op.planId, empresaId])).rows[0];
    if (!plan) throw new ErrorNegocio("El plan ya no está activo (pudo haberse saldado o cancelado)", 404);
    if (permitidas && plan.sucursal_id && !permitidas.includes(plan.sucursal_id)) throw new ErrorNegocio("Ese cliente es de una sucursal a la que no tiene acceso", 403);

    let resultado: { ok: true; [k: string]: unknown };
    if (op.tipo === "COBRO") {
      const valor = new Decimal(op.monto);
      if (valor.lte(0)) throw new ErrorNegocio("El monto debe ser mayor que cero");
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [plan.cliente_id, empresaId]);
      const saldo = new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [plan.cliente_id])).rows[0].s);
      if (valor.gt(saldo)) throw new ErrorNegocio(`El cliente debe RD$ ${saldo.toFixed(2)}: el cobro de RD$ ${valor.toFixed(2)} es mayor (¿ya pagó en la oficina?)`);
      const suc = plan.sucursal_id ?? (await c.query<{ id: string }>("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId])).rows[0]?.id;
      if (!suc) throw new ErrorNegocio("No hay una sucursal activa donde registrar el cobro");
      // El cobro va a la factura del contrato visitado (el cliente puede tener varios); si pasa de lo que debe esa factura, se reparte en la cuenta
      const pendFactura = plan.venta_id ? (await c.query<{ pendiente: string }>("SELECT pendiente FROM rpt_cxc_facturas WHERE cliente_id = $1 AND venta_id = $2", [plan.cliente_id, plan.venta_id])).rows[0]?.pendiente : undefined;
      const aFactura = !!pendFactura && valor.lte(pendFactura);
      const partes = await aplicarAbono(c, {
        clienteId: plan.cliente_id, sucursalId: suc, usuarioId, monto: valor, formaPago: op.formaPago, referencia: op.referencia ?? null,
        notas: op.nota ?? `Cobro en ruta (${op.hechaEn})`, modo: aFactura ? "FACTURA" : "CUENTA", ventaId: aFactura ? plan.venta_id : null,
      });
      const rec = await emitirRecibo(c, {
        sucursalId: suc, tipo: "ABONO", clienteId: plan.cliente_id, ventaId: partes.find((x) => x.ventaId)?.ventaId ?? null, monto: valor, formaPago: op.formaPago,
        referencia: op.referencia ?? null, saldoAnterior: saldo, saldoNuevo: saldo.minus(valor), aplicaciones: partes, usuarioId,
      });
      // El cobro también queda en el historial de gestiones del plan
      await c.query(
        `INSERT INTO cobranza_gestiones (id, empresa_id, plan_id, cliente_id, tipo, resultado, nota, usuario_id, creada_en) VALUES ($1,$2,$3,$4,'VISITA','PAGO',$5,$6,$7)`,
        [op.id, empresaId, op.planId, plan.cliente_id, `Cobro RD$ ${valor.toFixed(2)} · ${rec.codigo}`, usuarioId, op.hechaEn]);
      resultado = { ok: true, recibo: rec.codigo, reciboId: rec.id, saldoNuevo: saldo.minus(valor).toFixed(2) };
    } else {
      if (op.resultado === "PROMESA" && !op.promesaFecha) throw new ErrorNegocio("Indique la fecha en que el cliente prometió pagar");
      await c.query(
        `INSERT INTO cobranza_gestiones (id, empresa_id, plan_id, cliente_id, tipo, resultado, nota, promesa_fecha, promesa_monto, proxima_fecha, usuario_id, creada_en)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [op.id, empresaId, op.planId, plan.cliente_id, op.medio, op.resultado, op.nota || null, op.resultado === "PROMESA" ? op.promesaFecha : null,
         op.resultado === "PROMESA" ? op.promesaMonto ?? null : null, op.proximaFecha ?? null, usuarioId, op.hechaEn]);
      resultado = { ok: true };
    }
    return guardarOperacion(c, empresaId, usuarioId, op, resultado);
  });
}

type Tx = Parameters<Parameters<typeof enTransaccion>[0]>[0];
async function guardarOperacion(c: Tx, empresaId: string, usuarioId: string, op: Operacion, resultado: { ok: true; [k: string]: unknown }) {
  await c.query("INSERT INTO cobrador_operaciones (id, empresa_id, usuario_id, tipo, hecha_en, resultado) VALUES ($1,$2,$3,$4,$5,$6::jsonb)",
    [op.id, empresaId, usuarioId, op.tipo, op.hechaEn, JSON.stringify(resultado)]);
  return resultado;
}

/** Cotización hecha en la calle: el identificador de la operación es el de la cotización; precios y totales los calcula el servidor. */
async function crearCotizacion(c: Tx, empresaId: string, usuarioId: string, op: Extract<Operacion, { tipo: "COTIZACION" }>) {
  const ids = [...new Set(op.lineas.map((l) => l.presentacionId))];
  const cat = await c.query<{ id: string; nombre: string; incluyeItbis: boolean; tasaItbis: number; precio: number }>(
    `SELECT pr.id, p.nombre || CASE WHEN pr.es_principal THEN '' ELSE ' · ' || pr.nombre END AS nombre, p.precio_incluye_impuesto AS "incluyeItbis", i.tasa::float AS "tasaItbis",
            COALESCE((SELECT x.precio::float FROM precios x WHERE x.presentacion_id = pr.id AND x.activo AND x.sucursal_id IS NULL
                       AND x.lista_precio_id = COALESCE((SELECT lista_precio_id FROM clientes WHERE id = $3 AND empresa_id = $1), (SELECT id FROM listas_precio WHERE empresa_id = $1 AND es_predeterminada LIMIT 1)) LIMIT 1), 0) AS precio
       FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id JOIN impuestos i ON i.id = p.impuesto_id
      WHERE p.empresa_id = $1 AND pr.id = ANY($2::uuid[])`, [empresaId, ids, op.clienteId]);
  const porId = new Map(cat.rows.map((r) => [r.id, r]));
  if (op.clienteId && !(await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2", [op.clienteId, empresaId])).rowCount) throw new ErrorNegocio("El cliente ya no existe");
  const lineas = op.lineas.map((l) => {
    const p = porId.get(l.presentacionId);
    if (!p) throw new ErrorNegocio("Un producto de la cotización ya no existe: actualice el catálogo");
    let k;
    try { k = calcularLinea({ cantidad: l.cantidad, precioUnitario: p.precio, tasaItbis: p.tasaItbis, precioIncluyeItbis: p.incluyeItbis, descuento: 0 }); } catch (e) { throw new ErrorNegocio(`${p.nombre}: ${(e as Error).message}`); }
    return { l, p, k };
  });
  const suma = (f: "base" | "itbis" | "total" | "descuento") => Math.round(lineas.reduce((a, x) => a + Number(x.k[f]), 0) * 100) / 100;
  await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`cotizaciones:${empresaId}`]);
  const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero),0)+1 AS n FROM cotizaciones WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
  const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const vence = new Date(Date.parse(hoy) + 15 * 86400e3).toISOString().slice(0, 10);
  await c.query(
    `INSERT INTO cotizaciones (id, empresa_id, numero, cliente_id, cliente_nombre, cliente_documento, cliente_telefono, fecha, vence, notas, subtotal, descuento, itbis, total, creado_por, origen)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'COBRADOR')`,
    [op.id, empresaId, numero, op.clienteId, op.clienteNombre, op.clienteDocumento, op.clienteTelefono, hoy, vence, op.notas, suma("base"), suma("descuento"), suma("itbis"), suma("total"), usuarioId]);
  let orden = 1;
  for (const { l, p, k } of lineas) {
    await c.query(
      `INSERT INTO cotizacion_lineas (id, cotizacion_id, orden, presentacion_id, descripcion, cantidad, precio, incluye_itbis, tasa_itbis, descuento, base, itbis, total)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,0,$10,$11,$12)`,
      [uuidv7(), op.id, orden++, l.presentacionId, p.nombre, l.cantidad, p.precio, p.incluyeItbis, p.tasaItbis, k.base, k.itbis, k.total]);
  }
  return { ok: true as const, cotizacionId: op.id, numero: `COT-${String(numero).padStart(4, "0")}`, total: suma("total").toFixed(2), vence };
}

/** El vendedor pide convertir su cotización en pedido. No se crea el pedido: queda marcada para que el dueño la apruebe en la administración. */
async function solicitarPedido(c: Tx, empresaId: string, usuarioId: string, op: Extract<Operacion, { tipo: "PEDIDO" }>) {
  const cot = (await c.query<{ numero: number; pedido_id: string | null; estado: string; creado_por: string | null; pedido_solicitado_en: string | null }>(
    "SELECT numero, pedido_id, estado, creado_por, pedido_solicitado_en FROM cotizaciones WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [op.cotizacionId, empresaId])).rows[0];
  if (!cot) throw new ErrorNegocio("La cotización no existe", 404);
  if (cot.creado_por !== usuarioId) throw new ErrorNegocio("Solo quien hizo la cotización puede pedir su pedido", 403);
  if (cot.pedido_id) throw new ErrorNegocio("Esa cotización ya se convirtió en pedido");
  if (cot.estado === "RECHAZADA") throw new ErrorNegocio("Esa cotización fue rechazada");
  await c.query("UPDATE cotizaciones SET pedido_solicitado_en = COALESCE(pedido_solicitado_en, now()), pedido_solicitado_por = $3, pedido_solicitud_nota = COALESCE($4, pedido_solicitud_nota) WHERE id = $1 AND empresa_id = $2",
    [op.cotizacionId, empresaId, usuarioId, op.nota ?? null]);
  return { ok: true as const, numero: `COT-${String(cot.numero).padStart(4, "0")}` };
}

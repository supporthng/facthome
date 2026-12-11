import type { PoolClient } from "pg";
import { Decimal } from "decimal.js";
import { pool } from "./db.js";
import { crearAsiento, type LineaAsiento } from "./asientos.js";
import { USOS } from "./catalogo-fabrica.js";

/**
 * Asientos automáticos: cada operación del central genera su asiento con las cuentas de los «usos» del catálogo.
 *  · COMPRA (compras): inventario + ITBIS adelantado contra proveedores (a crédito) o caja (al contado).
 *  · PAGO (cxp_pagos): proveedores contra el banco del que salió (o caja si fue en efectivo).
 *  · BANCO (bancos_movimientos): depósito de un cierre (banco contra caja), transferencia entre cuentas con cuentas contables
 *    distintas, cargos (comisiones) e intereses; un depósito, retiro o ajuste a mano, si tiene su cuenta de contrapartida.
 *    Las salidas de un pago a proveedor o de la caja chica se contabilizan con su operación.
 *  · CAJA_CHICA (caja_chica_movimientos): fondo y reposiciones (caja chica contra banco o caja), gastos (gasto + ITBIS contra
 *    caja chica) y ajustes del arqueo (contra faltantes y sobrantes).
 *  · VENTA (ventas): factura (caja, bancos o cuentas por cobrar contra ventas e ITBIS; costo contra inventario) y nota de crédito
 *    (al revés, contra devoluciones en ventas).
 *  · CXC (cxc_movimientos): interés de un contrato (cuentas por cobrar contra intereses por devengar), mora (contra recargos por mora),
 *    abono (caja o bancos contra cuentas por cobrar; en un contrato, la parte de interés pasa de por devengar a ganado), anulación de
 *    un abono (al revés) y ajustes (contra otros ingresos o rebajas a clientes). Los cargos de una factura van en la factura.
 *  · NOMINA (nominas pagadas): sueldos, comisiones y aportes de la empresa contra la TSS por pagar, el ISR retenido, los préstamos
 *    descontados y el banco (o la caja) por el neto.
 *  · CAJA (movimientos_caja): gastos pagados en la caja. CIERRE (turnos): faltante o sobrante del cierre.
 *  Las de las sucursales se contabilizan desde empresas.contabilidad_desde (cada pocos minutos, en el servidor principal).
 * Si falta el catálogo o la cuenta de un uso, la operación sigue sin asiento: queda pendiente y se genera después
 * (Contabilidad › Asientos automáticos). Un error aquí nunca tumba la operación.
 */
export type Origen = "COMPRA" | "PAGO" | "BANCO" | "CAJA_CHICA" | "VENTA" | "CXC" | "CAJA" | "CIERRE" | "NOMINA";
type Db = Pick<PoolClient, "query">;
type Parte = { uso?: string; cuentaId?: string | null; debe?: Decimal.Value; haber?: Decimal.Value; descripcion?: string | null };
interface Borrador { fecha: string; concepto: string; sucursalId?: string | null; partes: Parte[] }

const nombreUso = (u: string) => USOS.find((x) => x.uso === u)?.nombre ?? u;
const PP = (n: number) => `PP-${String(n).padStart(5, "0")}`;

/** La cuenta contable de una cuenta bancaria: la suya o la del uso BANCOS */
async function cuentaBanco(c: Db, bancoId: string): Promise<Parte> {
  const r = (await c.query<{ cont_cuenta_id: string | null }>("SELECT cont_cuenta_id FROM bancos_cuentas WHERE id = $1", [bancoId])).rows[0];
  return r?.cont_cuenta_id ? { cuentaId: r.cont_cuenta_id } : { uso: "BANCOS" };
}

/** La cuenta según cómo se cobró: efectivo a caja, tarjeta y transferencia al banco, crédito a cuentas por cobrar */
export const usoDeForma = (forma: string | null) =>
  forma === "CREDITO" ? "CXC" : forma === "TARJETA" || forma === "TRANSFERENCIA" || forma === "CHEQUE" ? "BANCOS" : "CAJA";
const FECHA_RD = (col: string) => `to_char(${col} AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD')`;

/** Parte del interés de un contrato que corresponde a un pago: interés ÷ total del contrato (el contrato de la factura o el del abono) */
async function interesDelPago(c: Db, planId: string | null, ventaId: string | null, monto: Decimal) {
  const p = (await c.query<{ interes: string; total: string; numero: number | null }>(
    `SELECT interes::text, total::text, numero FROM cxc_planes
      WHERE ($1::uuid IS NOT NULL AND id = $1) OR ($1::uuid IS NULL AND $2::uuid IS NOT NULL
            AND (venta_id = $2 OR id IN (SELECT plan_id FROM cxc_plan_facturas WHERE venta_id = $2)))
      ORDER BY (estado = 'REFINANCIADO'), numero DESC NULLS LAST LIMIT 1`, [planId, ventaId])).rows[0];
  if (!p || !new Decimal(p.interes).gt(0) || !new Decimal(p.total).gt(0)) return null;
  const parte = Decimal.min(monto.mul(p.interes).div(p.total).toDecimalPlaces(2), monto);
  return parte.gt(0) ? { parte, contrato: p.numero ? `CON-${String(p.numero).padStart(4, "0")}` : "contrato" } : null;
}

/** Arma el asiento de una operación; null si esa operación no lleva asiento automático */
export async function armar(c: Db, empresaId: string, origen: Origen, id: string): Promise<Borrador | null> {
  if (origen === "VENTA" || origen === "CXC" || origen === "CAJA" || origen === "CIERRE") return armarSucursal(c, empresaId, origen, id);
  if (origen === "NOMINA") {
    const n = (await c.query<{ numero: number; tipo: string; anio: string; fecha: string; desde: string; hasta: string; cuenta_id: string | null; sucursal_id: string | null; sueldos: string;
      prestaciones: string; empleado: string | null; comisiones: string;
      cargas: string; tss: string; isr: string; prestamos: string; otros: string; neto: string }>(
      `SELECT n.numero, n.tipo, to_char(n.hasta,'YYYY') AS anio, max(e.nombres || ' ' || e.apellidos) AS empleado, to_char(n.fecha_pago,'YYYY-MM-DD') AS fecha, to_char(n.desde,'DD/MM/YYYY') AS desde, to_char(n.hasta,'DD/MM/YYYY') AS hasta, n.cuenta_id, n.sucursal_id,
              SUM(l.salario + l.horas_extra + l.bonos + l.otros_ingresos
                  - COALESCE((l.detalle->>'preaviso')::numeric, 0) - COALESCE((l.detalle->>'cesantia')::numeric, 0))::text AS sueldos,
              SUM(COALESCE((l.detalle->>'preaviso')::numeric, 0) + COALESCE((l.detalle->>'cesantia')::numeric, 0))::text AS prestaciones,
              SUM(l.comisiones)::text AS comisiones,
              SUM(l.sfs_empleador + l.afp_empleador + l.srl + l.infotep)::text AS cargas,
              SUM(l.sfs + l.afp + l.sfs_empleador + l.afp_empleador + l.srl + l.infotep)::text AS tss, SUM(l.isr)::text AS isr,
              SUM(l.prestamos)::text AS prestamos, SUM(l.otros_descuentos)::text AS otros, SUM(l.neto)::text AS neto
         FROM nominas n JOIN nomina_lineas l ON l.nomina_id = n.id JOIN empleados e ON e.id = l.empleado_id WHERE n.id = $1 AND n.empresa_id = $2 AND n.estado = 'PAGADA' GROUP BY n.id`, [id, empresaId])).rows[0];
    if (!n) return null;
    const de = n.cuenta_id ? await cuentaBanco(c, n.cuenta_id) : { uso: "CAJA" };
    const D = (v: string) => new Decimal(v);
    // los otros descuentos (que no son préstamos) se quedan en sueldos por pagar hasta que se entreguen a quien corresponda
    const partes: Parte[] = [
      ...(D(n.sueldos).gt(0) ? [{ uso: "SUELDOS", debe: n.sueldos }] : []), ...(D(n.sueldos).lt(0) ? [{ uso: "SUELDOS", haber: D(n.sueldos).neg() }] : []),
      ...(D(n.prestaciones).gt(0) ? [{ uso: "PRESTACIONES", debe: n.prestaciones, descripcion: "Preaviso y cesantía" }] : []), ...(D(n.comisiones).gt(0) ? [{ uso: "COMISIONES_PERSONAL", debe: n.comisiones }] : []),
      ...(D(n.cargas).gt(0) ? [{ uso: "CARGAS_SOCIALES", debe: n.cargas, descripcion: "SFS, AFP, riesgos laborales e INFOTEP de la empresa" }] : []),
      ...(D(n.tss).gt(0) ? [{ uso: "TSS_POR_PAGAR", haber: n.tss, descripcion: "TSS e INFOTEP del período" }] : []),
      ...(D(n.isr).gt(0) ? [{ uso: "RETENCIONES_POR_PAGAR", haber: n.isr, descripcion: "ISR retenido (IR-3)" }] : []),
      ...(D(n.prestamos).gt(0) ? [{ uso: "PRESTAMOS_EMPLEADOS", haber: n.prestamos, descripcion: "Préstamos descontados" }] : []),
      ...(D(n.otros).gt(0) ? [{ uso: "TSS_POR_PAGAR", haber: n.otros, descripcion: "Otros descuentos por entregar" }] : []),
      ...(D(n.neto).gt(0) ? [{ ...de, haber: n.neto, descripcion: "Neto pagado a los empleados" }] : []),
    ];
    if (n.tipo === "LIQUIDACION") return { fecha: n.fecha, sucursalId: n.sucursal_id, concepto: `Liquidación de ${n.empleado} (N-${String(n.numero).padStart(4, "0")})`, partes };
    return { fecha: n.fecha, sucursalId: n.sucursal_id, concepto: n.tipo === "REGALIA"
      ? `Regalía pascual ${n.anio} (N-${String(n.numero).padStart(4, "0")})` : `Nómina N-${String(n.numero).padStart(4, "0")} del ${n.desde} al ${n.hasta}`, partes };
  }
  if (origen === "COMPRA") {
    const k = (await c.query<{ fecha: string; condicion: string; total: string; itbis: string; sucursal_id: string; proveedor: string; numero_factura: string | null; ncf: string | null }>(
      `SELECT to_char(c.fecha_factura,'YYYY-MM-DD') AS fecha, c.condicion, c.total::text, c.itbis::text, c.sucursal_id, p.nombre AS proveedor, c.numero_factura, c.ncf_proveedor AS ncf
         FROM compras c JOIN sucursales s ON s.id = c.sucursal_id JOIN proveedores p ON p.id = c.proveedor_id WHERE c.id = $1 AND s.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!k || !new Decimal(k.total).gt(0)) return null;
    const neto = new Decimal(k.total).minus(k.itbis);
    return {
      fecha: k.fecha, sucursalId: k.sucursal_id,
      concepto: `Compra a ${k.proveedor}${k.numero_factura ? ` · factura ${k.numero_factura}` : ""}${k.ncf ? ` · NCF ${k.ncf}` : ""}${k.condicion === "CREDITO" ? " (a crédito)" : " (al contado)"}`,
      partes: [
        ...(neto.gt(0) ? [{ uso: "INVENTARIO", debe: neto }] : []),
        ...(new Decimal(k.itbis).gt(0) ? [{ uso: "ITBIS_ADELANTADO", debe: k.itbis }] : []),
        { uso: k.condicion === "CREDITO" ? "CXP" : "CAJA", haber: k.total, descripcion: k.proveedor },
      ],
    };
  }
  if (origen === "PAGO") {
    const p = (await c.query<{ fecha: string; numero: number; monto: string; forma: string; cuenta_id: string | null; proveedor: string; referencia: string | null }>(
      `SELECT to_char(p.fecha,'YYYY-MM-DD') AS fecha, p.numero, p.monto::text, p.forma, p.cuenta_id, v.nombre AS proveedor, p.referencia
         FROM cxp_pagos p JOIN proveedores v ON v.id = p.proveedor_id WHERE p.id = $1 AND p.empresa_id = $2 AND NOT p.anulado`, [id, empresaId])).rows[0];
    if (!p) return null;
    const de = p.cuenta_id ? await cuentaBanco(c, p.cuenta_id) : { uso: "CAJA" };
    return {
      fecha: p.fecha, concepto: `Pago ${PP(p.numero)} a ${p.proveedor}${p.referencia ? ` · ref. ${p.referencia}` : ""}`,
      partes: [{ uso: "CXP", debe: p.monto, descripcion: p.proveedor }, { ...de, haber: p.monto, descripcion: p.forma.toLowerCase() }],
    };
  }
  if (origen === "BANCO") {
    const m = (await c.query<{ fecha: string; tipo: string; monto: string; cuenta_id: string; banco: string; descripcion: string | null; referencia: string | null;
      transferencia_id: string | null; turno_id: string | null; cxp_pago_id: string | null; caja_chica_mov_id: string | null; contrapartida_id: string | null }>(
      `SELECT to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.cuenta_id, b.banco || ' · ' || b.nombre AS banco, m.descripcion, m.referencia,
              m.transferencia_id, m.turno_id, m.cxp_pago_id, m.caja_chica_mov_id, m.contrapartida_id
         FROM bancos_movimientos m JOIN bancos_cuentas b ON b.id = m.cuenta_id WHERE m.id = $1 AND m.empresa_id = $2 AND NOT m.anulado`, [id, empresaId])).rows[0];
    if (!m || m.cxp_pago_id || m.caja_chica_mov_id || m.tipo === "PAGO_PROVEEDOR" || m.tipo === "CAJA_CHICA" || m.tipo === "NOMINA") return null;
    const monto = new Decimal(m.monto), abs = monto.abs();
    const banco = await cuentaBanco(c, m.cuenta_id);
    const det = [m.descripcion, m.referencia && `ref. ${m.referencia}`].filter(Boolean).join(" · ") || null;
    const par = (otra: Parte, concepto: string): Borrador => ({
      fecha: m.fecha, concepto,
      partes: monto.gt(0) ? [{ ...banco, debe: abs, descripcion: m.banco }, { ...otra, haber: abs, descripcion: det }]
        : [{ ...otra, debe: abs, descripcion: det }, { ...banco, haber: abs, descripcion: m.banco }],
    });
    if (m.tipo === "TRANSFERENCIA") {
      if (monto.lt(0) || !m.transferencia_id) return null; // la transferencia se contabiliza en la pata que entra
      const o = (await c.query<{ cuenta_id: string; banco: string }>(
        `SELECT o.cuenta_id, b.banco || ' · ' || b.nombre AS banco FROM bancos_movimientos o JOIN bancos_cuentas b ON b.id = o.cuenta_id
          WHERE o.transferencia_id = $1 AND o.id <> $2 AND NOT o.anulado LIMIT 1`, [m.transferencia_id, id])).rows[0];
      if (!o) return null;
      const desde = await cuentaBanco(c, o.cuenta_id);
      if ((desde.cuentaId ?? desde.uso) === (banco.cuentaId ?? banco.uso)) return null; // las dos van a la misma cuenta contable
      return par({ ...desde }, `Transferencia de ${o.banco} a ${m.banco}`);
    }
    if (m.turno_id) {
      const t = (await c.query<{ sucursal_id: string; sucursal: string }>("SELECT t.sucursal_id, s.nombre AS sucursal FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id WHERE t.id = $1", [m.turno_id])).rows[0];
      return { ...par({ uso: "CAJA" }, `Depósito del cierre de caja${t ? ` de ${t.sucursal}` : ""}`), sucursalId: t?.sucursal_id ?? null };
    }
    if (m.tipo === "CARGO") return par({ uso: "COMISIONES_BANCARIAS" }, `Cargo del banco · ${m.banco}`);
    if (m.tipo === "INTERES") return par({ uso: "OTROS_INGRESOS" }, `Intereses del banco · ${m.banco}`);
    if (m.contrapartida_id) return par({ cuentaId: m.contrapartida_id }, `${m.tipo === "DEPOSITO" ? "Depósito" : m.tipo === "RETIRO" ? "Retiro" : "Ajuste"} · ${m.banco}`);
    return null; // depósito, retiro o ajuste a mano sin contrapartida: se contabiliza cuando se le ponga
  }
  // CAJA_CHICA
  const k = (await c.query<{ fecha: string; tipo: string; monto: string; itbis: string; concepto: string | null; categoria: string | null; beneficiario: string | null; ncf: string | null; caja: string; sucursal_id: string }>(
    `SELECT to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.itbis::text, m.concepto, m.categoria, m.beneficiario, m.ncf, k.nombre AS caja, k.sucursal_id
       FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id WHERE m.id = $1 AND k.empresa_id = $2 AND NOT m.anulado`, [id, empresaId])).rows[0];
  if (!k) return null;
  const abs = new Decimal(k.monto).abs();
  const base = { fecha: k.fecha, sucursalId: k.sucursal_id };
  if (k.tipo === "APERTURA" || k.tipo === "REPOSICION") {
    const bm = (await c.query<{ cuenta_id: string }>("SELECT cuenta_id FROM bancos_movimientos WHERE caja_chica_mov_id = $1 AND NOT anulado LIMIT 1", [id])).rows[0];
    const de = bm ? await cuentaBanco(c, bm.cuenta_id) : { uso: "CAJA" };
    return { ...base, concepto: `${k.tipo === "APERTURA" ? "Fondo inicial" : "Reposición"} de la caja chica «${k.caja}»`,
      partes: [{ uso: "CAJA_CHICA", debe: abs }, { ...de, haber: abs }] };
  }
  if (k.tipo === "GASTO") {
    const itbis = new Decimal(k.itbis), neto = abs.minus(itbis);
    const det = [k.categoria, k.beneficiario, k.ncf && `NCF ${k.ncf}`].filter(Boolean).join(" · ") || null;
    return { ...base, concepto: `Caja chica «${k.caja}»: ${k.concepto ?? "gasto"}`,
      partes: [...(neto.gt(0) ? [{ uso: "GASTOS_CAJA_CHICA", debe: neto, descripcion: det }] : []), ...(itbis.gt(0) ? [{ uso: "ITBIS_ADELANTADO", debe: itbis }] : []),
        { uso: "CAJA_CHICA", haber: abs }] };
  }
  // AJUSTE del arqueo: sobrante entra a la caja chica, faltante sale
  const sobra = new Decimal(k.monto).gt(0);
  return { ...base, concepto: `Caja chica «${k.caja}»: ${k.concepto ?? (sobra ? "sobrante" : "faltante")}`,
    partes: sobra ? [{ uso: "CAJA_CHICA", debe: abs }, { uso: "DIFERENCIA_CAJA", haber: abs }] : [{ uso: "DIFERENCIA_CAJA", debe: abs }, { uso: "CAJA_CHICA", haber: abs }] };
}

async function armarSucursal(c: Db, empresaId: string, origen: Origen, id: string): Promise<Borrador | null> {
  if (origen === "VENTA") {
    const v = (await c.query<{ fecha: string; tipo: string; origen_id: string | null; total: string; itbis: string; sucursal_id: string; documento: string | null; numero: string; cliente: string | null }>(
      `SELECT ${FECHA_RD("v.creado_en")} AS fecha, v.tipo_documento AS tipo, v.venta_origen_id AS origen_id, v.total::text, v.itbis::text, v.sucursal_id,
              v.numero_documento AS documento, v.numero_interno::text AS numero, cl.nombre AS cliente
         FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id LEFT JOIN clientes cl ON cl.id = v.cliente_id WHERE v.id = $1 AND s.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!v || !new Decimal(v.total).gt(0)) return null;
    const nota = !!v.origen_id;
    const pagos = (await c.query<{ forma: string; monto: string }>(
      "SELECT forma_pago AS forma, SUM(monto)::text AS monto FROM venta_pagos WHERE venta_id = $1 GROUP BY forma_pago ORDER BY forma_pago", [id])).rows;
    const total = new Decimal(v.total), itbis = new Decimal(v.itbis), neto = total.minus(itbis);
    // lo cobrado en cada forma; si los pagos no suman el total, el resto va a cuentas por cobrar (con cliente) o a la caja
    const cobros = new Map<string, Decimal>();
    for (const p of pagos) { const u = usoDeForma(p.forma); cobros.set(u, (cobros.get(u) ?? new Decimal(0)).plus(p.monto)); }
    const resto = total.minus([...cobros.values()].reduce((a, x) => a.plus(x), new Decimal(0)));
    if (!resto.isZero()) { const u = v.cliente ? "CXC" : "CAJA"; cobros.set(u, (cobros.get(u) ?? new Decimal(0)).plus(resto)); }
    const costo = new Decimal((await c.query<{ costo: string }>(
      `SELECT COALESCE(ABS(SUM(cantidad * costo_unitario)), 0)::text AS costo FROM kardex_movimientos
        WHERE documento_tipo = 'venta' AND documento_id = $1 AND tipo = $2`, [id, nota ? "DEVOLUCION_VENTA" : "VENTA"])).rows[0]!.costo).toDecimalPlaces(2);
    const doc = v.documento ? `${v.documento}` : `#${v.numero}`;
    const lados = [...cobros.entries()].filter(([, m]) => !m.isZero()).map(([uso, m]) => ({ uso, m }));
    const partes: Parte[] = nota
      ? [{ uso: "DEVOLUCIONES_VENTAS", debe: neto }, ...(itbis.gt(0) ? [{ uso: "ITBIS_POR_PAGAR", debe: itbis }] : []),
         ...lados.map((x) => (x.m.gt(0) ? { uso: x.uso, haber: x.m, descripcion: v.cliente } : { uso: x.uso, debe: x.m.neg(), descripcion: v.cliente }))]
      : [...lados.map((x) => (x.m.gt(0) ? { uso: x.uso, debe: x.m, descripcion: v.cliente } : { uso: x.uso, haber: x.m.neg(), descripcion: v.cliente })),
         ...(neto.gt(0) ? [{ uso: "VENTAS", haber: neto }] : []), ...(itbis.gt(0) ? [{ uso: "ITBIS_POR_PAGAR", haber: itbis }] : [])];
    if (costo.gt(0)) partes.push(...(nota ? [{ uso: "INVENTARIO", debe: costo, descripcion: "Costo de lo devuelto" }, { uso: "COSTO_VENTAS", haber: costo }]
      : [{ uso: "COSTO_VENTAS", debe: costo, descripcion: "Costo de lo vendido" }, { uso: "INVENTARIO", haber: costo }]));
    return { fecha: v.fecha, sucursalId: v.sucursal_id, concepto: `${nota ? "Nota de crédito" : "Factura"} ${doc}${v.cliente ? ` · ${v.cliente}` : ""}`, partes };
  }
  if (origen === "CXC") {
    const m = (await c.query<{ fecha: string; tipo: string; monto: string; venta_id: string | null; plan_id: string | null; forma: string | null; notas: string | null;
      referencia: string | null; sucursal_id: string; cliente: string; nota_credito: boolean; carga_venta: boolean }>(
      `SELECT ${FECHA_RD("m.creado_en")} AS fecha, m.tipo, m.monto::text, m.venta_id, m.plan_id, m.forma_pago AS forma, m.notas, m.referencia, m.sucursal_id, cl.nombre AS cliente,
              EXISTS (SELECT 1 FROM ventas n WHERE n.id = m.venta_id AND n.venta_origen_id IS NOT NULL) AS nota_credito,
              EXISTS (SELECT 1 FROM ventas n WHERE n.id = m.venta_id AND n.venta_origen_id IS NULL) AS carga_venta
         FROM cxc_movimientos m JOIN clientes cl ON cl.id = m.cliente_id WHERE m.id = $1 AND cl.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!m) return null;
    const monto = new Decimal(m.monto), abs = monto.abs();
    const base = { fecha: m.fecha, sucursalId: m.sucursal_id };
    const notas = m.notas ?? "";
    if (m.tipo === "CARGO") return null; // el cargo de una factura va en la factura; un saldo inicial sin factura va en el asiento de apertura
    if (m.tipo === "ABONO" || notas.startsWith("Anulación del abono ")) {
      // abono (negativo) o su anulación (positivo, en la forma del abono original)
      let forma = m.forma, planId = m.plan_id;
      if (m.tipo !== "ABONO") {
        const orig = /^Anulación del abono ([0-9a-f-]{36})/.exec(notas)?.[1];
        const o = orig ? (await c.query<{ forma: string | null; plan_id: string | null }>("SELECT forma_pago AS forma, plan_id FROM cxc_movimientos WHERE id = $1", [orig])).rows[0] : undefined;
        forma = o?.forma ?? null; planId = o?.plan_id ?? null;
      }
      const cobro = usoDeForma(forma);
      const int = await interesDelPago(c, planId, m.venta_id, abs);
      const entra = monto.lt(0);
      const partes: Parte[] = entra
        ? [{ uso: cobro === "CXC" ? "CAJA" : cobro, debe: abs, descripcion: (forma ?? "efectivo").toLowerCase() }, { uso: "CXC", haber: abs, descripcion: m.cliente }]
        : [{ uso: "CXC", debe: abs, descripcion: m.cliente }, { uso: cobro === "CXC" ? "CAJA" : cobro, haber: abs }];
      if (int) partes.push(...(entra ? [{ uso: "INTERESES_DIFERIDOS", debe: int.parte, descripcion: int.contrato }, { uso: "INTERESES_GANADOS", haber: int.parte }]
        : [{ uso: "INTERESES_GANADOS", debe: int.parte, descripcion: int.contrato }, { uso: "INTERESES_DIFERIDOS", haber: int.parte }]));
      return { ...base, concepto: `${entra ? "Cobro" : "Anulación de un cobro"} de ${m.cliente}${m.referencia ? ` · ref. ${m.referencia}` : ""}`, partes };
    }
    // AJUSTE
    if (m.plan_id && notas.startsWith("Interés")) {
      return { ...base, concepto: `${notas.slice(0, 200)} · ${m.cliente}`,
        partes: monto.gt(0) ? [{ uso: "CXC", debe: abs }, { uso: "INTERESES_DIFERIDOS", haber: abs }] : [{ uso: "INTERESES_DIFERIDOS", debe: abs }, { uso: "CXC", haber: abs }] };
    }
    if (m.plan_id && notas.startsWith("Mora")) {
      return { ...base, concepto: `${notas.slice(0, 200)} · ${m.cliente}`,
        partes: monto.gt(0) ? [{ uso: "CXC", debe: abs }, { uso: "MORA", haber: abs }] : [{ uso: "MORA", debe: abs }, { uso: "CXC", haber: abs }] };
    }
    if (m.nota_credito || m.carga_venta && !m.notas) return null; // lo que revierte una nota de crédito ya va en la nota
    if (m.referencia && !m.venta_id && !m.plan_id && notas.startsWith("Saldo inicial")) return null; // saldo inicial: asiento de apertura
    return { ...base, concepto: `Ajuste a ${m.cliente}: ${notas.slice(0, 200) || "sin nota"}`,
      partes: monto.gt(0) ? [{ uso: "CXC", debe: abs }, { uso: "OTROS_INGRESOS", haber: abs }] : [{ uso: "INCOBRABLES", debe: abs }, { uso: "CXC", haber: abs }] };
  }
  if (origen === "CAJA") {
    const g = (await c.query<{ fecha: string; monto: string; concepto: string | null; categoria: string | null; beneficiario: string | null; comprobante: string | null; sucursal_id: string; sucursal: string }>(
      `SELECT ${FECHA_RD("m.creado_en")} AS fecha, m.monto::text, m.concepto, m.categoria, m.beneficiario, m.comprobante, m.sucursal_id, s.nombre AS sucursal
         FROM movimientos_caja m JOIN sucursales s ON s.id = m.sucursal_id WHERE m.id = $1 AND s.empresa_id = $2 AND m.tipo = 'GASTO'`, [id, empresaId])).rows[0];
    if (!g) return null;
    const abs = new Decimal(g.monto).abs();
    if (abs.isZero()) return null;
    const det = [g.categoria, g.beneficiario, g.comprobante && `NCF ${g.comprobante}`].filter(Boolean).join(" · ") || null;
    return { fecha: g.fecha, sucursalId: g.sucursal_id, concepto: `Gasto en la caja de ${g.sucursal}: ${g.concepto ?? "sin concepto"}`,
      partes: [{ uso: "GASTOS_CAJA_CHICA", debe: abs, descripcion: det }, { uso: "CAJA", haber: abs }] };
  }
  // CIERRE: faltante (negativo) o sobrante (positivo) del cierre de un turno
  const t = (await c.query<{ fecha: string; diferencia: string | null; sucursal_id: string; sucursal: string; caja: string }>(
    `SELECT ${FECHA_RD("t.cerrado_en")} AS fecha, t.diferencia::text, t.sucursal_id, s.nombre AS sucursal, cj.nombre AS caja
       FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id JOIN cajas cj ON cj.id = t.caja_id WHERE t.id = $1 AND s.empresa_id = $2 AND t.estado = 'CERRADO'`, [id, empresaId])).rows[0];
  if (!t?.diferencia || new Decimal(t.diferencia).isZero()) return null;
  const d = new Decimal(t.diferencia), abs = d.abs();
  return { fecha: t.fecha, sucursalId: t.sucursal_id, concepto: `${d.gt(0) ? "Sobrante" : "Faltante"} en el cierre de ${t.caja} (${t.sucursal})`,
    partes: d.gt(0) ? [{ uso: "CAJA", debe: abs }, { uso: "DIFERENCIA_CAJA", haber: abs }] : [{ uso: "DIFERENCIA_CAJA", debe: abs }, { uso: "CAJA", haber: abs }] };
}

export type Resultado = { estado: "creado"; numero: number } | { estado: "ya-existe" | "no-aplica" } | { estado: "pendiente" | "error"; motivo: string };

/**
 * Genera el asiento de una operación dentro de la transacción del que llama (con un punto de guardado: si algo falla, la operación sigue
 * y el asiento queda pendiente). No hace nada si la operación ya tiene su asiento.
 */
export async function contabilizar(c: Db, empresaId: string, origen: Origen, id: string, usuarioId: string | null): Promise<Resultado> {
  await c.query("SAVEPOINT asiento_auto");
  try {
    const r = await generar(c, empresaId, origen, id, usuarioId);
    await c.query("RELEASE SAVEPOINT asiento_auto");
    return r;
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT asiento_auto");
    return { estado: "error", motivo: (e as Error).message };
  }
}

/** Lo mismo, para quien no está en una transacción */
export async function contabilizarAparte(empresaId: string, origen: Origen, id: string, usuarioId: string | null): Promise<Resultado> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const r = await contabilizar(c, empresaId, origen, id, usuarioId);
    await c.query("COMMIT");
    return r;
  } catch (e) { await c.query("ROLLBACK").catch(() => {}); return { estado: "error", motivo: (e as Error).message }; } finally { c.release(); }
}

async function generar(c: Db, empresaId: string, origen: Origen, id: string, usuarioId: string | null): Promise<Resultado> {
  if ((await c.query("SELECT 1 FROM cont_asientos WHERE origen = $1 AND origen_id = $2 AND NOT anulado", [origen, id])).rowCount) return { estado: "ya-existe" };
  const b = await armar(c, empresaId, origen, id);
  if (!b) return { estado: "no-aplica" };
  const usos = new Map((await c.query<{ uso: string; id: string }>("SELECT uso, id FROM cont_cuentas WHERE empresa_id = $1 AND uso IS NOT NULL", [empresaId])).rows.map((r) => [r.uso, r.id]));
  const lineas: LineaAsiento[] = [];
  for (const p of b.partes) {
    const cuentaId = p.cuentaId ?? (p.uso ? usos.get(p.uso) : undefined);
    if (!cuentaId) return { estado: "pendiente", motivo: usos.size ? `Falta la cuenta de «${nombreUso(p.uso ?? "")}»` : "No hay catálogo de cuentas" };
    lineas.push({ cuentaId, debe: p.debe, haber: p.haber, descripcion: p.descripcion ?? null });
  }
  const r = await crearAsiento(c, { empresaId, fecha: b.fecha, concepto: b.concepto.slice(0, 300), lineas, origen, origenId: id, sucursalId: b.sucursalId ?? null, usuarioId });
  return { estado: "creado", numero: r.numero };
}

/** Anula los asientos de operaciones que se anularon */
export async function anularAsientosDe(c: Db, origen: Origen, ids: string[], motivo: string, usuarioId: string | null) {
  if (!ids.length) return;
  await c.query(
    `UPDATE cont_asientos SET anulado = true, anulado_por = $3, anulado_en = now(), motivo_anulacion = $4
      WHERE origen = $1 AND origen_id = ANY($2::uuid[]) AND NOT anulado`, [origen, ids, usuarioId, motivo.slice(0, 300)]);
}

/**
 * Operaciones que deberían tener asiento y no lo tienen (desde una fecha). Para BANCO quedan fuera los depósitos, retiros y ajustes
 * a mano sin contrapartida y las transferencias entre cuentas que van a la misma cuenta contable.
 */
export const SQL_PENDIENTES: Record<Origen, string> = {
  COMPRA: `SELECT c.id, c.fecha_factura AS fecha FROM compras c JOIN sucursales s ON s.id = c.sucursal_id
            WHERE s.empresa_id = $1 AND c.fecha_factura >= $2 AND c.total > 0`,
  PAGO: `SELECT p.id, p.fecha FROM cxp_pagos p WHERE p.empresa_id = $1 AND p.fecha >= $2 AND NOT p.anulado`,
  BANCO: `SELECT m.id, m.fecha FROM bancos_movimientos m JOIN bancos_cuentas b ON b.id = m.cuenta_id
           WHERE m.empresa_id = $1 AND m.fecha >= $2 AND NOT m.anulado AND m.cxp_pago_id IS NULL AND m.caja_chica_mov_id IS NULL
             AND m.tipo NOT IN ('PAGO_PROVEEDOR','CAJA_CHICA','NOMINA')
             AND (m.tipo IN ('CARGO','INTERES') OR m.turno_id IS NOT NULL OR m.contrapartida_id IS NOT NULL
                  OR (m.tipo = 'TRANSFERENCIA' AND m.monto > 0 AND EXISTS (
                        SELECT 1 FROM bancos_movimientos o JOIN bancos_cuentas bo ON bo.id = o.cuenta_id
                         WHERE o.transferencia_id = m.transferencia_id AND o.id <> m.id AND NOT o.anulado AND bo.cont_cuenta_id IS DISTINCT FROM b.cont_cuenta_id)))`,
  CAJA_CHICA: `SELECT m.id, m.fecha FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id
                WHERE k.empresa_id = $1 AND m.fecha >= $2 AND NOT m.anulado`,
  VENTA: `SELECT v.id, (v.creado_en AT TIME ZONE 'America/Santo_Domingo')::date AS fecha FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id
           WHERE s.empresa_id = $1 AND v.creado_en >= ($2::date::timestamp AT TIME ZONE 'America/Santo_Domingo') AND v.total > 0`,
  CXC: `SELECT m.id, (m.creado_en AT TIME ZONE 'America/Santo_Domingo')::date AS fecha FROM cxc_movimientos m JOIN clientes cl ON cl.id = m.cliente_id
         WHERE cl.empresa_id = $1 AND m.creado_en >= ($2::date::timestamp AT TIME ZONE 'America/Santo_Domingo') AND m.tipo <> 'CARGO' AND m.monto <> 0
           AND NOT (m.tipo = 'AJUSTE' AND m.notas IS NULL AND m.venta_id IS NOT NULL)
           AND NOT EXISTS (SELECT 1 FROM ventas n WHERE n.id = m.venta_id AND n.venta_origen_id IS NOT NULL AND NOT (m.plan_id IS NOT NULL AND m.notas LIKE 'Interés%'))
           AND NOT (m.referencia IS NOT NULL AND m.venta_id IS NULL AND m.plan_id IS NULL AND m.notas LIKE 'Saldo inicial%')`,
  CAJA: `SELECT m.id, (m.creado_en AT TIME ZONE 'America/Santo_Domingo')::date AS fecha FROM movimientos_caja m JOIN sucursales s ON s.id = m.sucursal_id
          WHERE s.empresa_id = $1 AND m.creado_en >= ($2::date::timestamp AT TIME ZONE 'America/Santo_Domingo') AND m.tipo = 'GASTO' AND m.monto <> 0`,
  NOMINA: `SELECT n.id, n.fecha_pago AS fecha FROM nominas n WHERE n.empresa_id = $1 AND n.estado = 'PAGADA' AND n.fecha_pago >= $2`,
  CIERRE: `SELECT t.id, (t.cerrado_en AT TIME ZONE 'America/Santo_Domingo')::date AS fecha FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id
            WHERE s.empresa_id = $1 AND t.estado = 'CERRADO' AND t.cerrado_en >= ($2::date::timestamp AT TIME ZONE 'America/Santo_Domingo') AND COALESCE(t.diferencia, 0) <> 0`,
};
export const ORIGENES: Origen[] = ["COMPRA", "PAGO", "BANCO", "CAJA_CHICA", "NOMINA", "VENTA", "CXC", "CAJA", "CIERRE"];
/** Los que llegan de las sucursales: se contabilizan desde la fecha de inicio de la contabilidad de la empresa */
export const ORIGENES_SUCURSAL: Origen[] = ["VENTA", "CXC", "CAJA", "CIERRE"];

/**
 * Contabiliza lo que le falte a una empresa con fecha de inicio de la contabilidad (hasta «limite» por tipo de operación). Un candado
 * por empresa evita que dos lo hagan a la vez (si está ocupado, no hace nada). Devuelve cuántos asientos hizo.
 */
export async function contabilizarEmpresa(empresaId: string, limite = 300) {
  const c = await pool.connect();
  let hechos = 0;
  try {
    const desde = (await c.query<{ desde: string | null; catalogo: boolean }>(
      `SELECT to_char(contabilidad_desde,'YYYY-MM-DD') AS desde, EXISTS (SELECT 1 FROM cont_cuentas k WHERE k.empresa_id = e.id) AS catalogo FROM empresas e WHERE id = $1`,
      [empresaId])).rows[0];
    if (!desde?.desde || !desde.catalogo) return 0;
    if (!(await c.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext('contabilizar:' || $1)) AS ok", [empresaId])).rows[0]!.ok) return 0;
    try {
      for (const o of ORIGENES) {
        const ids = (await c.query<{ id: string }>(`SELECT p.id FROM (${sinAsiento(o)}) p ORDER BY p.fecha LIMIT ${Math.max(1, Math.floor(limite))}`, [empresaId, desde.desde])).rows;
        for (const x of ids) if ((await contabilizarAparte(empresaId, o, x.id, null)).estado === "creado") hechos++;
      }
    } finally { await c.query("SELECT pg_advisory_unlock(hashtext('contabilizar:' || $1))", [empresaId]); }
  } finally { c.release(); }
  return hechos;
}

/** Todas las empresas con fecha de inicio (el servidor principal lo corre cada pocos minutos, si no está en Vercel) */
export async function contabilizarPendientes(limite = 500) {
  const ids = (await pool.query<{ id: string }>("SELECT id FROM empresas WHERE contabilidad_desde IS NOT NULL")).rows;
  let n = 0;
  for (const e of ids) n += await contabilizarEmpresa(e.id, limite);
  return n;
}

export const sinAsiento = (origen: Origen) =>
  `SELECT x.id, x.fecha FROM (${SQL_PENDIENTES[origen]}) x
    WHERE NOT EXISTS (SELECT 1 FROM cont_asientos a WHERE a.origen = '${origen}' AND a.origen_id = x.id AND NOT a.anulado)`;

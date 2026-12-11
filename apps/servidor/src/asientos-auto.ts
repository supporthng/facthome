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
 * Si falta el catálogo o la cuenta de un uso, la operación sigue sin asiento: queda pendiente y se genera después
 * (Contabilidad › Asientos automáticos). Un error aquí nunca tumba la operación.
 */
export type Origen = "COMPRA" | "PAGO" | "BANCO" | "CAJA_CHICA";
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

/** Arma el asiento de una operación; null si esa operación no lleva asiento automático */
export async function armar(c: Db, empresaId: string, origen: Origen, id: string): Promise<Borrador | null> {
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
    if (!m || m.cxp_pago_id || m.caja_chica_mov_id || m.tipo === "PAGO_PROVEEDOR" || m.tipo === "CAJA_CHICA") return null;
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
             AND m.tipo NOT IN ('PAGO_PROVEEDOR','CAJA_CHICA')
             AND (m.tipo IN ('CARGO','INTERES') OR m.turno_id IS NOT NULL OR m.contrapartida_id IS NOT NULL
                  OR (m.tipo = 'TRANSFERENCIA' AND m.monto > 0 AND EXISTS (
                        SELECT 1 FROM bancos_movimientos o JOIN bancos_cuentas bo ON bo.id = o.cuenta_id
                         WHERE o.transferencia_id = m.transferencia_id AND o.id <> m.id AND NOT o.anulado AND bo.cont_cuenta_id IS DISTINCT FROM b.cont_cuenta_id)))`,
  CAJA_CHICA: `SELECT m.id, m.fecha FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id
                WHERE k.empresa_id = $1 AND m.fecha >= $2 AND NOT m.anulado`,
};
export const ORIGENES: Origen[] = ["COMPRA", "PAGO", "BANCO", "CAJA_CHICA"];
export const sinAsiento = (origen: Origen) =>
  `SELECT x.id, x.fecha FROM (${SQL_PENDIENTES[origen]}) x
    WHERE NOT EXISTS (SELECT 1 FROM cont_asientos a WHERE a.origen = '${origen}' AND a.origen_id = x.id AND NOT a.anulado)`;

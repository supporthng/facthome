import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { estadoCuotas, rebajarDesdeElFinal, type CuotaEstado } from "./credito-plan.js";

/**
 * Estado de un contrato de financiamiento (cxc_planes): lo pagado y su calendario.
 * Un cliente puede tener varios contratos, así que lo pagado se cuenta por la factura financiada: todo lo que entró a esa factura
 * después de hacer el contrato (lo cargado en la misma operación, como la mora de un contrato que se refinancia, ya va en el capital) (abonos, abonos anulados, mercancía recuperada…), sin contar el interés y la mora del propio contrato.
 * La mora cargada se paga primero; lo demás va a las cuotas por orden. Un contrato sin factura (deuda general) cuenta lo que abona el cliente.
 */
type Db = { query: <R = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<{ rows: R[] }> };
export interface ContratoBase { id: string; cliente_id: string; venta_id: string | null; creado_en: Date | string; mora_pct: string; dias_gracia: number; estado?: string; total?: string }

export const codigoContrato = (n: number) => `CON-${String(n).padStart(4, "0")}`;
/** Número siguiente por empresa (llamar dentro de la transacción) */
export async function siguienteNumeroContrato(c: Db, empresaId: string): Promise<number> {
  await c.query("SELECT pg_advisory_xact_lock(hashtext('contrato:' || $1))", [empresaId]);
  const r = await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM cxc_planes WHERE empresa_id = $1", [empresaId]);
  return r.rows[0].n;
}

/** Liga el contrato a sus facturas (la principal y las consolidadas). Una factura que aún no llegó de la sucursal se omite. */
export async function ligarFacturas(c: Db, planId: string, ventaIds: string[]) {
  if (ventaIds.length) await c.query(
    `INSERT INTO cxc_plan_facturas (plan_id, venta_id) SELECT $1, v.id FROM ventas v WHERE v.id = ANY($2::uuid[]) ON CONFLICT DO NOTHING`, [planId, ventaIds]);
}
/** Facturas del contrato con lo que debe cada una, de la más vieja a la más nueva */
export async function facturasContrato(c: Db, p: { id: string; venta_id: string | null }) {
  return (await c.query<{ ventaId: string; pendiente: string }>(
    `SELECT f.venta_id AS "ventaId", f.pendiente::text FROM rpt_cxc_facturas f
      WHERE f.venta_id = $1 OR f.venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $2) ORDER BY f.creado_en, f.venta_id`, [p.venta_id, p.id])).rows;
}

export async function pagadoContrato(c: Db, p: ContratoBase): Promise<Decimal> {
  const r = p.venta_id
    ? await c.query<{ p: string }>(
      `SELECT COALESCE(-SUM(monto), 0)::text AS p FROM cxc_movimientos
        WHERE (venta_id = $1 OR venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $3)
               -- las notas de crédito (devoluciones y anulaciones) de esas facturas
               OR venta_id IN (SELECT n.id FROM ventas n WHERE n.tipo_documento IN ('E34','ANU')
                                 AND (n.venta_origen_id = $1 OR n.venta_origen_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $3))))
          AND tipo <> 'CARGO' AND creado_en > $2 AND (plan_id IS NULL OR plan_id <> $3)`, [p.venta_id, p.creado_en, p.id])
    : await c.query<{ p: string }>(
      `SELECT (COALESCE(-SUM(monto) FILTER (WHERE tipo = 'ABONO'), 0) + COALESCE(SUM(monto) FILTER (WHERE tipo = 'AJUSTE' AND notas LIKE 'Anulación del abono%'), 0))::text AS p
         FROM cxc_movimientos WHERE cliente_id = $1 AND creado_en >= $2`, [p.cliente_id, p.creado_en]);
  return new Decimal(r.rows[0].p);
}

export interface EstadoContrato { calendario: CuotaEstado[]; pagado: string; pendiente: string; moraPorCobrar: string; vencidas: number; vencido: string; pagadoCompleto: boolean }
export async function estadoContrato(c: Db, p: ContratoBase, hoy: string, conMora = true): Promise<EstadoContrato> {
  const cuotas = (await c.query<{ numero: number; vence: string; monto: string; moraCobrada: string }>(
    `SELECT numero, to_char(vence,'YYYY-MM-DD') AS vence, monto::text, mora_cobrada::text AS "moraCobrada" FROM cxc_cuotas WHERE plan_id = $1 ORDER BY numero`, [p.id])).rows;
  const activo = !p.estado || p.estado === "ACTIVO";
  const moraCargada = cuotas.reduce((a, x) => a.plus(x.moraCobrada), new Decimal(0));
  const pagado = activo ? Decimal.max(0, (await pagadoContrato(c, p)).minus(moraCargada)) : new Decimal(p.estado === "PAGADO" || p.estado === "RECUPERADO" ? (p.total ?? 0) : 0);
  const cal = estadoCuotas(cuotas, pagado, hoy, activo && conMora ? p.mora_pct : 0, p.dias_gracia);
  const sum = (xs: CuotaEstado[], k: "pendiente" | "moraPorCobrar") => xs.reduce((a, x) => a.plus(x[k]), new Decimal(0)).toFixed(2);
  const vencidas = cal.filter((x) => x.estado === "VENCIDA");
  return {
    calendario: cal, pagado: pagado.toFixed(2), pendiente: sum(cal, "pendiente"), moraPorCobrar: sum(cal, "moraPorCobrar"),
    vencidas: vencidas.length, vencido: sum(vencidas, "pendiente"), pagadoCompleto: cal.every((x) => x.estado === "PAGADA"),
  };
}

/** Fecha de hoy en República Dominicana (AAAA-MM-DD) */
export const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

/**
 * Carga a la deuda la mora acumulada del contrato (queda anotada por cuota para no cobrarla dos veces), marcada con el contrato.
 * Llamar dentro de la transacción. Devuelve lo cargado.
 */
export async function cargarMoraContrato(c: Db, p: ContratoBase & { numero: number }, sucursalId: string, usuarioId: string): Promise<Decimal> {
  const e = (await estadoContrato(c, p, hoyRD())).calendario.filter((y) => new Decimal(y.moraPorCobrar).gt(0));
  const total = e.reduce((a, x) => a.plus(x.moraPorCobrar), new Decimal(0));
  if (total.lte(0)) return total;
  for (const x of e) await c.query("UPDATE cxc_cuotas SET mora_cobrada = mora_cobrada + $3 WHERE plan_id = $1 AND numero = $2", [p.id, x.numero, x.moraPorCobrar]);
  await c.query(
    `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por, venta_id, plan_id)
     VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5,$7,$8)`,
    [uuidv7(), sucursalId, p.cliente_id, total.toFixed(2), usuarioId, `Mora del contrato ${codigoContrato(p.numero)} (${e.map((y) => `cuota ${y.numero}`).join(", ")})`, p.venta_id, p.id]);
  return total;
}

/** Contrato activo que cubre una factura (o null) */
export async function contratoDeVenta(c: Db, ventaId: string) {
  return (await c.query<ContratoBase & { numero: number; capital: string; interes: string; total: string }>(
    `SELECT id, numero, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, capital::text, interes::text, total::text FROM cxc_planes
      WHERE estado = 'ACTIVO' AND (venta_id = $1 OR id IN (SELECT plan_id FROM cxc_plan_facturas WHERE venta_id = $1)) ORDER BY numero LIMIT 1`, [ventaId])).rows[0] ?? null;
}

/**
 * Mercancía financiada que se devuelve (o factura que se anula): el contrato baja en lo devuelto y en su parte de interés, desde la
 * última cuota (la cuota queda fija). La reversión del cargo ya se registró marcada con el contrato; aquí se registra la del interés
 * (también marcada, en la nota de crédito) y se rebaja el calendario. Si ya no queda nada por pagar, el contrato se cierra.
 * Devuelve el interés que se rebajó.
 */
export async function ajustarContratoPorDevolucion(c: Db, ctr: NonNullable<Awaited<ReturnType<typeof contratoDeVenta>>>,
  d: { capital: Decimal.Value; ncId: string; sucursalId: string; clienteId: string; turnoId: string | null; usuarioId: string; anulada: boolean; hoy: string }) {
  const capital = Decimal.min(new Decimal(d.capital), ctr.capital);
  if (capital.lte(0)) return new Decimal(0);
  const interes = new Decimal(ctr.capital).gt(0) ? Decimal.min(ctr.interes, new Decimal(ctr.interes).mul(capital).div(ctr.capital).toDecimalPlaces(2)) : new Decimal(0);
  if (interes.gt(0)) {
    await c.query(
      `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, venta_id, turno_id, usuario_id, notas, plan_id)
       VALUES (gen_random_uuid(), $1, $2, 'AJUSTE', $3, $4, $5, $6, $7, $8)`,
      [d.sucursalId, d.clienteId, interes.neg().toFixed(2), d.ncId, d.turnoId, d.usuarioId,
       `Interés de lo devuelto · ${codigoContrato(ctr.numero)}`, ctr.id]);
  }
  const e = await estadoContrato(c, ctr, d.hoy, false);
  const r = rebajarDesdeElFinal(e.calendario, capital.plus(interes));
  for (const q of r.cuotas) {
    if (new Decimal(q.monto).isZero()) await c.query("DELETE FROM cxc_cuotas WHERE plan_id = $1 AND numero = $2", [ctr.id, q.numero]);
    else await c.query("UPDATE cxc_cuotas SET monto = $3 WHERE plan_id = $1 AND numero = $2", [ctr.id, q.numero, q.monto]);
  }
  const quedan = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM cxc_cuotas WHERE plan_id = $1", [ctr.id])).rows[0]!.n;
  await c.query(
    // si se devuelve todo, los montos del contrato se quedan como estaban (historial) y solo se cierra
    `UPDATE cxc_planes SET capital = CASE WHEN capital - $2 > 0 THEN capital - $2 ELSE capital END,
            interes = CASE WHEN capital - $2 > 0 THEN GREATEST(0, interes - $3) ELSE interes END,
            total = CASE WHEN capital - $2 > 0 THEN total - $2 - LEAST(interes, $3) ELSE total END, cuotas = GREATEST($4, 1),
            notas = COALESCE(notas || ' · ', '') || $5 WHERE id = $1`,
    [ctr.id, capital.toFixed(2), interes.toFixed(2), quedan, `${d.anulada ? "Factura anulada" : "Devolución"} el ${d.hoy}: RD$ ${capital.toFixed(2)} + interés RD$ ${interes.toFixed(2)}`]);
  const despues = await estadoContrato(c, { ...ctr, estado: "ACTIVO" }, d.hoy, false);
  if (quedan === 0 || despues.pagadoCompleto) {
    await c.query("UPDATE cxc_planes SET estado = $2, cerrado_en = now() WHERE id = $1", [ctr.id, d.anulada ? "CANCELADO" : "PAGADO"]);
  }
  return interes;
}

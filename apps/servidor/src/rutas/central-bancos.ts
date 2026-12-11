import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { anularAsientosDe, contabilizar, contabilizarAparte } from "../asientos-auto.js";

/**
 * Bancos (permiso «admin.bancos», también para leer): las cuentas bancarias de la empresa y sus movimientos.
 *  · Cada cuenta tiene un saldo inicial a una fecha; su saldo es ese más los movimientos no anulados (+ entra, − sale).
 *  · Movimientos a mano: depósito, retiro, cargo del banco, interés y ajuste. Transferencia entre cuentas (dos patas, misma moneda).
 *  · Los depósitos del efectivo de un cierre y los pagos a proveedores se registran desde su pantalla y se anulan allí.
 *  · Un movimiento no se borra: se anula con su motivo (una transferencia se anula entera). Lo conciliado con el banco no se anula
 *    (la conciliación está en central-conciliacion.ts).
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido").refine((v) => Number(v) > 0, "El monto debe ser mayor que cero");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
type Db = Pick<PoolClient, "query">;

/** Cuenta activa de la empresa (para registrar en ella) */
export async function cuentaDe(c: Db, empresaId: string, cuentaId: string) {
  const r = (await c.query<{ id: string; nombre: string; moneda: string; activa: boolean }>(
    "SELECT id, nombre, moneda, activa FROM bancos_cuentas WHERE id = $1 AND empresa_id = $2", [cuentaId, empresaId])).rows[0];
  if (!r) throw new ErrorNegocio("No existe esa cuenta bancaria", 404);
  if (!r.activa) throw new ErrorNegocio(`La cuenta «${r.nombre}» está cerrada`);
  return r;
}
/** Registra un movimiento (monto con signo: + entra, − sale) */
export async function registrarMovimiento(c: Db, m: {
  empresaId: string; cuentaId: string; fecha: string; tipo: string; monto: Decimal.Value; descripcion?: string | null; referencia?: string | null;
  transferenciaId?: string | null; turnoId?: string | null; cxpPagoId?: string | null; usuarioId: string | null;
}) {
  const id = uuidv7();
  await c.query(
    `INSERT INTO bancos_movimientos (id, empresa_id, cuenta_id, fecha, tipo, monto, descripcion, referencia, transferencia_id, turno_id, cxp_pago_id, usuario_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, m.empresaId, m.cuentaId, m.fecha, m.tipo, new Decimal(m.monto).toFixed(2), m.descripcion || null, m.referencia || null,
      m.transferenciaId ?? null, m.turnoId ?? null, m.cxpPagoId ?? null, m.usuarioId]);
  return id;
}
/** Anula los movimientos que salieron de otro registro (un pago a proveedor o el depósito de un cierre) */
export async function anularMovimientosDe(c: Db, filtro: { cxpPagoId?: string; turnoId?: string }, usuarioId: string | null, motivo: string) {
  const conc = await c.query(
    `SELECT 1 FROM bancos_movimientos WHERE NOT anulado AND conciliado AND (cxp_pago_id = $1 OR turno_id = $2)`, [filtro.cxpPagoId ?? null, filtro.turnoId ?? null]);
  if (conc.rowCount) throw new ErrorNegocio("Ese movimiento ya está conciliado con el estado del banco: no se puede anular");
  const r = await c.query<{ id: string }>(
    `UPDATE bancos_movimientos SET anulado = true, anulado_por = $3, anulado_en = now(), motivo_anulacion = $4
      WHERE NOT anulado AND (cxp_pago_id = $1 OR turno_id = $2) RETURNING id`, [filtro.cxpPagoId ?? null, filtro.turnoId ?? null, usuarioId, motivo]);
  await anularAsientosDe(c, "BANCO", r.rows.map((x) => x.id), motivo, usuarioId);
}

export async function rutasCentralBancos(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const SALDO = `b.saldo_inicial + COALESCE((SELECT SUM(m.monto) FROM bancos_movimientos m WHERE m.cuenta_id = b.id AND NOT m.anulado), 0)`;

  /** Lista corta de cuentas activas para escoger de dónde sale un pago o a dónde va un depósito (sin saldos) */
  for (const u of ["/central/cxp/cuentas-bancarias", "/central/cierres/cuentas-bancarias"]) {
    app.get(u, async (req) => (await pool.query(
      "SELECT id, banco, nombre, moneda FROM bancos_cuentas WHERE empresa_id = $1 AND activa ORDER BY banco, nombre", [empresaDe(req)])).rows);
  }

  /** Cuentas con su saldo de hoy (las activas primero) */
  app.get("/central/bancos/cuentas", async (req) => (await pool.query(
    `SELECT b.id, b.banco, b.nombre, b.numero, b.tipo, b.moneda, b.saldo_inicial::text AS "saldoInicial", to_char(b.fecha_saldo_inicial,'YYYY-MM-DD') AS "fechaSaldoInicial",
            b.activa, (${SALDO})::text AS saldo,
            (SELECT count(*)::int FROM bancos_movimientos m WHERE m.cuenta_id = b.id AND NOT m.anulado) AS movimientos,
            (SELECT to_char(MAX(m.fecha),'YYYY-MM-DD') FROM bancos_movimientos m WHERE m.cuenta_id = b.id AND NOT m.anulado) AS "ultimoMovimiento"
       FROM bancos_cuentas b WHERE b.empresa_id = $1 ORDER BY b.activa DESC, b.banco, b.nombre`, [empresaDe(req)])).rows);

  const CuentaZ = z.object({
    banco: z.string().trim().min(2).max(60), nombre: z.string().trim().min(2).max(60), numero: z.string().trim().max(30).optional(),
    tipo: z.enum(["CORRIENTE", "AHORROS", "OTRA"]).default("CORRIENTE"), moneda: z.enum(["DOP", "USD", "EUR"]).default("DOP"),
    saldoInicial: z.string().regex(/^-?\d+(\.\d{1,2})?$/, "Saldo inválido").default("0"), fechaSaldoInicial: fechaZ.optional(),
  });
  app.post("/central/bancos/cuentas", async (req, rep) => {
    const b = CuentaZ.parse(req.body);
    const id = uuidv7();
    try {
      await pool.query(
        `INSERT INTO bancos_cuentas (id, empresa_id, banco, nombre, numero, tipo, moneda, saldo_inicial, fecha_saldo_inicial) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, empresaDe(req), b.banco, b.nombre, b.numero || null, b.tipo, b.moneda, b.saldoInicial, b.fechaSaldoInicial ?? hoyRD()]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio(`Ya hay una cuenta que se llama «${b.nombre}»`); throw e; }
    rep.code(201);
    return { id };
  });
  /** Cambiar los datos de la cuenta, o cerrarla (activa = false). La moneda no cambia si ya tiene movimientos. */
  app.put("/central/bancos/cuentas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = CuentaZ.extend({ activa: z.boolean().default(true) }).parse(req.body);
    const empresaId = empresaDe(req);
    const act = (await pool.query<{ moneda: string; movs: number; saldo_inicial: string; fecha_saldo_inicial: string; conciliada: boolean }>(
      `SELECT moneda, (SELECT count(*)::int FROM bancos_movimientos m WHERE m.cuenta_id = b.id) AS movs, saldo_inicial::text,
              to_char(fecha_saldo_inicial,'YYYY-MM-DD') AS fecha_saldo_inicial,
              EXISTS (SELECT 1 FROM bancos_conciliaciones c WHERE c.cuenta_id = b.id AND c.estado = 'CERRADA') AS conciliada
         FROM bancos_cuentas b WHERE id = $1 AND empresa_id = $2`, [id, empresaId])).rows[0];
    if (!act) throw new ErrorNegocio("No existe esa cuenta bancaria", 404);
    if (act.movs > 0 && act.moneda !== b.moneda) throw new ErrorNegocio("La cuenta ya tiene movimientos: no se le puede cambiar la moneda");
    if (act.conciliada && (!new Decimal(act.saldo_inicial).equals(b.saldoInicial) || (b.fechaSaldoInicial && b.fechaSaldoInicial !== act.fecha_saldo_inicial)))
      throw new ErrorNegocio("La cuenta ya tiene conciliaciones cerradas: el saldo inicial ya no se cambia (anote un ajuste)");
    try {
      await pool.query(
        `UPDATE bancos_cuentas SET banco = $3, nombre = $4, numero = $5, tipo = $6, moneda = $7, saldo_inicial = $8, fecha_saldo_inicial = COALESCE($9, fecha_saldo_inicial), activa = $10
          WHERE id = $1 AND empresa_id = $2`,
        [id, empresaId, b.banco, b.nombre, b.numero || null, b.tipo, b.moneda, b.saldoInicial, b.fechaSaldoInicial ?? null, b.activa]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio(`Ya hay una cuenta que se llama «${b.nombre}»`); throw e; }
    return { ok: true };
  });

  /** Movimientos de una cuenta en un período, con el saldo antes del período y el saldo después de cada movimiento */
  app.get("/central/bancos/cuentas/:id/movimientos", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const q = z.object({ desde: fechaZ.optional(), hasta: fechaZ.optional(), anulados: z.enum(["1"]).optional() }).parse(req.query);
    const empresaId = empresaDe(req);
    const hasta = q.hasta ?? hoyRD();
    const desde = q.desde ?? hasta.slice(0, 8) + "01";
    const cu = (await pool.query<{ saldo_inicial: string; fecha_saldo_inicial: string; nombre: string; moneda: string }>(
      "SELECT saldo_inicial::text, to_char(fecha_saldo_inicial,'YYYY-MM-DD') AS fecha_saldo_inicial, nombre, moneda FROM bancos_cuentas WHERE id = $1 AND empresa_id = $2",
      [id, empresaId])).rows[0];
    if (!cu) throw new ErrorNegocio("No existe esa cuenta bancaria", 404);
    const antes = (await pool.query<{ s: string }>(
      "SELECT COALESCE(SUM(monto), 0)::text AS s FROM bancos_movimientos WHERE cuenta_id = $1 AND NOT anulado AND fecha < $2", [id, desde])).rows[0]!.s;
    const movs = (await pool.query<{ id: string; fecha: string; tipo: string; monto: string; descripcion: string | null; referencia: string | null; anulado: boolean; motivoAnulacion: string | null;
      conciliado: boolean; transferenciaId: string | null; turnoId: string | null; cxpPagoId: string | null; usuario: string | null; contraparte: string | null }>(
      `SELECT m.id, to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.descripcion, m.referencia, m.anulado, m.motivo_anulacion AS "motivoAnulacion", m.conciliado,
              m.transferencia_id AS "transferenciaId", m.turno_id AS "turnoId", m.cxp_pago_id AS "cxpPagoId", m.caja_chica_mov_id AS "cajaChicaMovId", u.nombre AS usuario,
              CASE WHEN m.transferencia_id IS NOT NULL THEN (SELECT b2.nombre FROM bancos_movimientos o JOIN bancos_cuentas b2 ON b2.id = o.cuenta_id
                                                            WHERE o.transferencia_id = m.transferencia_id AND o.id <> m.id LIMIT 1)
                   WHEN m.cxp_pago_id IS NOT NULL THEN (SELECT pv.nombre || ' · PP-' || lpad(p.numero::text, 5, '0') FROM cxp_pagos p JOIN proveedores pv ON pv.id = p.proveedor_id WHERE p.id = m.cxp_pago_id)
                   WHEN m.nomina_id IS NOT NULL THEN (SELECT 'Nómina N-' || lpad(nn.numero::text, 4, '0') FROM nominas nn WHERE nn.id = m.nomina_id)
                   WHEN m.caja_chica_mov_id IS NOT NULL THEN (SELECT 'Caja chica «' || k.nombre || '»' FROM caja_chica_movimientos cm JOIN cajas_chicas k ON k.id = cm.caja_chica_id WHERE cm.id = m.caja_chica_mov_id)
                   WHEN m.turno_id IS NOT NULL THEN (SELECT 'Cierre de ' || s.nombre || ' · ' || to_char(t.cerrado_en AT TIME ZONE 'America/Santo_Domingo', 'DD/MM/YYYY')
                                                       FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id WHERE t.id = m.turno_id) END AS contraparte
         FROM bancos_movimientos m LEFT JOIN usuarios u ON u.id = m.usuario_id
        WHERE m.cuenta_id = $1 AND m.fecha BETWEEN $2 AND $3 AND ($4::boolean OR NOT m.anulado)
        ORDER BY m.fecha, m.creado_en`, [id, desde, hasta, !!q.anulados])).rows;
    let saldo = new Decimal(cu.saldo_inicial).plus(antes);
    const saldoAntes = saldo.toFixed(2);
    let entradas = new Decimal(0), salidas = new Decimal(0);
    const filas = movs.map((m) => {
      if (!m.anulado) {
        saldo = saldo.plus(m.monto);
        if (Number(m.monto) > 0) entradas = entradas.plus(m.monto); else salidas = salidas.minus(m.monto);
      }
      return { ...m, saldo: m.anulado ? null : saldo.toFixed(2) };
    });
    return { cuenta: { id, nombre: cu.nombre, moneda: cu.moneda }, desde, hasta, saldoAntes, entradas: entradas.toFixed(2), salidas: salidas.toFixed(2), saldoDespues: saldo.toFixed(2), movimientos: filas };
  });

  /** Movimiento a mano: depósito, retiro, cargo, interés o ajuste (en el ajuste, «sale» indica si resta) */
  app.post("/central/bancos/movimientos", async (req, rep) => {
    const b = z.object({
      cuentaId: uuid, fecha: fechaZ.optional(), tipo: z.enum(["DEPOSITO", "RETIRO", "CARGO", "INTERES", "AJUSTE"]), monto: montoZ, sale: z.boolean().optional(),
      descripcion: z.string().trim().max(200).optional(), referencia: z.string().trim().max(60).optional(),
      conciliacionId: uuid.optional(), // anotado desde la conciliación abierta: queda marcado en ella
    }).parse(req.body);
    const fecha = b.fecha ?? hoyRD();
    if (fecha > hoyRD()) throw new ErrorNegocio("La fecha no puede ser futura");
    if (b.tipo === "AJUSTE" && !(b.descripcion && b.descripcion.length >= 3)) throw new ErrorNegocio("Explique el ajuste en la descripción");
    const empresaId = empresaDe(req);
    await cuentaDe(pool, empresaId, b.cuentaId);
    const sale = b.tipo === "RETIRO" || b.tipo === "CARGO" || (b.tipo === "AJUSTE" && !!b.sale);
    const id = await registrarMovimiento(pool, { empresaId, cuentaId: b.cuentaId, fecha, tipo: b.tipo, monto: sale ? `-${b.monto}` : b.monto,
      descripcion: b.descripcion, referencia: b.referencia, usuarioId: usuarioDe(req) });
    if (b.conciliacionId) await pool.query(
      `UPDATE bancos_movimientos m SET conciliacion_id = c.id FROM bancos_conciliaciones c
        WHERE m.id = $1 AND c.id = $2 AND c.empresa_id = $3 AND c.estado = 'ABIERTA' AND c.cuenta_id = m.cuenta_id AND m.fecha <= c.fecha_corte`,
      [id, b.conciliacionId, empresaId]);
    await contabilizarAparte(empresaId, "BANCO", id, usuarioDe(req)); // cargos e intereses; depósitos y retiros cuando tengan contrapartida
    rep.code(201);
    return { id };
  });

  /** Transferencia entre dos cuentas de la empresa (de la misma moneda) */
  app.post("/central/bancos/transferencias", async (req, rep) => {
    const b = z.object({ desdeId: uuid, haciaId: uuid, fecha: fechaZ.optional(), monto: montoZ, descripcion: z.string().trim().max(200).optional(), referencia: z.string().trim().max(60).optional() })
      .refine((x) => x.desdeId !== x.haciaId, "Escoja dos cuentas distintas").parse(req.body);
    const fecha = b.fecha ?? hoyRD();
    if (fecha > hoyRD()) throw new ErrorNegocio("La fecha no puede ser futura");
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const de = await cuentaDe(c, empresaId, b.desdeId), a = await cuentaDe(c, empresaId, b.haciaId);
      if (de.moneda !== a.moneda) throw new ErrorNegocio("Las dos cuentas deben ser de la misma moneda");
      const transferenciaId = uuidv7();
      const desc = b.descripcion || null;
      await registrarMovimiento(c, { empresaId, cuentaId: de.id, fecha, tipo: "TRANSFERENCIA", monto: `-${b.monto}`, descripcion: desc ?? `A ${a.nombre}`, referencia: b.referencia, transferenciaId, usuarioId });
      const entra = await registrarMovimiento(c, { empresaId, cuentaId: a.id, fecha, tipo: "TRANSFERENCIA", monto: b.monto, descripcion: desc ?? `Desde ${de.nombre}`, referencia: b.referencia, transferenciaId, usuarioId });
      await contabilizar(c, empresaId, "BANCO", entra, usuarioId);
      await c.query("COMMIT");
      rep.code(201);
      return { transferenciaId };
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  });

  /** Anular un movimiento hecho aquí (una transferencia se anula entera). Los de un pago o un cierre se anulan desde allí. */
  app.post("/central/bancos/movimientos/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const empresaId = empresaDe(req);
    const m = (await pool.query<{ anulado: boolean; conciliado: boolean; transferencia_id: string | null; turno_id: string | null; cxp_pago_id: string | null; caja_chica_mov_id: string | null }>(
      "SELECT anulado, conciliado, transferencia_id, turno_id, cxp_pago_id, caja_chica_mov_id FROM bancos_movimientos WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!m) throw new ErrorNegocio("No existe ese movimiento", 404);
    if (m.anulado) throw new ErrorNegocio("Ese movimiento ya está anulado");
    if (m.cxp_pago_id) throw new ErrorNegocio("Es un pago a proveedor: anúlelo desde Cuentas por pagar");
    if (m.turno_id) throw new ErrorNegocio("Es el depósito de un cierre de caja: cámbielo desde Cierres de caja");
    if (m.caja_chica_mov_id) throw new ErrorNegocio("Es dinero de la caja chica: anúlelo desde Bancos › Caja chica");
    const conc = await pool.query("SELECT 1 FROM bancos_movimientos WHERE conciliado AND (id = $1 OR ($2::uuid IS NOT NULL AND transferencia_id = $2))", [id, m.transferencia_id]);
    if (conc.rowCount) throw new ErrorNegocio("Ya está conciliado con el estado del banco: no se puede anular");
    const anulados = await pool.query<{ id: string }>(
      `UPDATE bancos_movimientos SET anulado = true, anulado_por = $3, anulado_en = now(), motivo_anulacion = $4
        WHERE NOT anulado AND empresa_id = $2 AND (id = $1 OR ($5::uuid IS NOT NULL AND transferencia_id = $5)) RETURNING id`, [id, empresaId, usuarioDe(req), motivo, m.transferencia_id]);
    await anularAsientosDe(pool, "BANCO", anulados.rows.map((x) => x.id), `Movimiento de banco anulado: ${motivo}`, usuarioDe(req));
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { cuentaDe, registrarMovimiento } from "./central-bancos.js";
import { anularAsientosDe, contabilizar } from "../asientos-auto.js";

/**
 * Caja chica (fondo fijo).
 *  · /central/caja-chica… (permiso «admin.cajachica»): ver las cajas y sus movimientos, anotar gastos (con concepto, categoría,
 *    a quién se pagó y su NCF), anular un gasto que todavía no se ha repuesto y el arqueo (contar el efectivo: la diferencia queda como ajuste).
 *  · /central/bancos/caja-chica… (permiso «admin.bancos»): crear la caja con su fondo, reponer lo gastado y anular una apertura o
 *    reposición. Si el dinero sale de una cuenta bancaria, en Bancos queda la salida ligada.
 * El saldo es la suma de los movimientos no anulados. Un gasto no puede pasar de lo que hay en la caja.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido").refine((v) => Number(v) > 0, "El monto debe ser mayor que cero");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
export const CATEGORIAS_GASTO = ["Transporte", "Combustible", "Alimentos", "Limpieza", "Oficina", "Mensajería", "Reparaciones", "Propinas", "Otros"] as const;
type Db = Pick<PoolClient, "query">;

async function cajaDe(c: Db, empresaId: string, id: string, permitidas: string[] | null, bloquear = false) {
  const r = (await c.query<{ id: string; nombre: string; sucursal_id: string; fondo: string; activa: boolean; saldo: string }>(
    `SELECT k.id, k.nombre, k.sucursal_id, k.fondo::text, k.activa,
            COALESCE((SELECT SUM(m.monto) FROM caja_chica_movimientos m WHERE m.caja_chica_id = k.id AND NOT m.anulado), 0)::text AS saldo
       FROM cajas_chicas k WHERE k.id = $1 AND k.empresa_id = $2 ${bloquear ? "FOR UPDATE" : ""}`, [id, empresaId])).rows[0];
  if (!r) throw new ErrorNegocio("No existe esa caja chica", 404);
  if (permitidas && !permitidas.includes(r.sucursal_id)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
  return r;
}
async function nuevoMov(c: Db, m: { cajaId: string; fecha: string; tipo: string; monto: Decimal.Value; concepto?: string | null; categoria?: string | null;
  beneficiario?: string | null; ncf?: string | null; itbis?: Decimal.Value; rncSuplidor?: string | null; usuarioId: string | null }) {
  const id = uuidv7();
  await c.query(
    `INSERT INTO caja_chica_movimientos (id, caja_chica_id, fecha, tipo, monto, concepto, categoria, beneficiario, ncf, itbis, usuario_id, rnc_suplidor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, m.cajaId, m.fecha, m.tipo, new Decimal(m.monto).toFixed(2), m.concepto || null, m.categoria || null, m.beneficiario || null, m.ncf || null, new Decimal(m.itbis ?? 0).toFixed(2), m.usuarioId,
     m.rncSuplidor || null]);
  return id;
}
const enTx = async <T>(f: (c: PoolClient) => Promise<T>) => {
  const c = await pool.connect();
  try { await c.query("BEGIN"); const r = await f(c); await c.query("COMMIT"); return r; }
  catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
};

export async function rutasCentralCajaChica(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const fechaHoy = (f?: string) => { const h = hoyRD(); if (f && f > h) throw new ErrorNegocio("La fecha no puede ser futura"); return f ?? h; };

  // ---------------------------------------------------------- Quien maneja la caja chica
  app.get("/central/caja-chica", async (req) => {
    const r = await pool.query(
      `SELECT k.id, k.nombre, k.sucursal_id AS "sucursalId", s.nombre AS sucursal, k.responsable_id AS "responsableId", u.nombre AS responsable, k.fondo::text, k.activa,
              COALESCE((SELECT SUM(m.monto) FROM caja_chica_movimientos m WHERE m.caja_chica_id = k.id AND NOT m.anulado), 0)::text AS saldo,
              COALESCE((SELECT -SUM(m.monto) FROM caja_chica_movimientos m WHERE m.caja_chica_id = k.id AND NOT m.anulado AND m.tipo = 'GASTO' AND m.reposicion_id IS NULL), 0)::text AS "porReponer",
              (SELECT count(*)::int FROM caja_chica_movimientos m WHERE m.caja_chica_id = k.id AND NOT m.anulado AND m.tipo = 'GASTO' AND m.reposicion_id IS NULL) AS "gastosPorReponer"
         FROM cajas_chicas k JOIN sucursales s ON s.id = k.sucursal_id LEFT JOIN usuarios u ON u.id = k.responsable_id
        WHERE k.empresa_id = $1 AND ($2::uuid[] IS NULL OR k.sucursal_id = ANY($2)) ORDER BY k.activa DESC, s.nombre, k.nombre`, [empresaDe(req), sucursalesDe(req)]);
    return { cajas: r.rows, categorias: CATEGORIAS_GASTO };
  });

  /** Movimientos de la caja en un período con el saldo después de cada uno, y lo gastado por categoría */
  app.get("/central/caja-chica/:id/movimientos", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const q = z.object({ desde: fechaZ.optional(), hasta: fechaZ.optional(), anulados: z.enum(["1"]).optional() }).parse(req.query);
    const k = await cajaDe(pool, empresaDe(req), id, sucursalesDe(req));
    const hasta = q.hasta ?? hoyRD(), desde = q.desde ?? hasta.slice(0, 8) + "01";
    const antes = (await pool.query<{ s: string }>("SELECT COALESCE(SUM(monto), 0)::text AS s FROM caja_chica_movimientos WHERE caja_chica_id = $1 AND NOT anulado AND fecha < $2", [id, desde])).rows[0]!.s;
    const movs = (await pool.query<{ id: string; fecha: string; tipo: string; monto: string; anulado: boolean } & Record<string, unknown>>(
      `SELECT m.id, to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.concepto, m.categoria, m.beneficiario, m.ncf, m.itbis::text,
              m.reposicion_id AS "reposicionId", m.anulado, m.motivo_anulacion AS "motivoAnulacion", u.nombre AS usuario,
              (SELECT bc.banco || ' · ' || bc.nombre FROM bancos_movimientos b JOIN bancos_cuentas bc ON bc.id = b.cuenta_id WHERE b.caja_chica_mov_id = m.id AND NOT b.anulado LIMIT 1) AS cuenta
         FROM caja_chica_movimientos m LEFT JOIN usuarios u ON u.id = m.usuario_id
        WHERE m.caja_chica_id = $1 AND m.fecha BETWEEN $2 AND $3 AND ($4::boolean OR NOT m.anulado) ORDER BY m.fecha, m.creado_en`, [id, desde, hasta, !!q.anulados])).rows;
    let saldo = new Decimal(antes);
    const saldoAntes = saldo.toFixed(2);
    const porCategoria = new Map<string, Decimal>();
    const filas = movs.map((m) => {
      if (!m.anulado) {
        saldo = saldo.plus(m.monto);
        if (m.tipo === "GASTO") { const cat = (m.categoria as string | null) ?? "Otros"; porCategoria.set(cat, (porCategoria.get(cat) ?? new Decimal(0)).minus(m.monto)); }
      }
      return { ...m, saldo: m.anulado ? null : saldo.toFixed(2) };
    });
    const pendientes = (await pool.query(
      `SELECT id, to_char(fecha,'YYYY-MM-DD') AS fecha, (-monto)::text AS monto, concepto, categoria, beneficiario, ncf, itbis::text
         FROM caja_chica_movimientos WHERE caja_chica_id = $1 AND tipo = 'GASTO' AND NOT anulado AND reposicion_id IS NULL ORDER BY fecha, creado_en`, [id])).rows;
    return {
      caja: { id: k.id, nombre: k.nombre, fondo: k.fondo, saldo: k.saldo }, desde, hasta, saldoAntes, saldoDespues: saldo.toFixed(2), movimientos: filas,
      porCategoria: [...porCategoria.entries()].map(([categoria, v]) => ({ categoria, monto: v.toFixed(2) })).sort((a, b) => Number(b.monto) - Number(a.monto)),
      porReponer: pendientes,
    };
  });

  /** Anotar un gasto pagado con el efectivo de la caja */
  app.post("/central/caja-chica/:id/gastos", async (req, rep) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      fecha: fechaZ.optional(), monto: montoZ, concepto: z.string().trim().min(3, "Diga en qué se gastó").max(200),
      categoria: z.enum(CATEGORIAS_GASTO).default("Otros"), beneficiario: z.string().trim().max(120).optional(),
      ncf: z.string().trim().regex(/^[BE]\d{10,12}$/, "NCF inválido (ej. B0100000001)").optional(),
      rncSuplidor: z.string().transform((v) => v.replace(/\D/g, "")).refine((v) => v.length === 9 || v.length === 11, "El RNC tiene 9 dígitos y la cédula 11").optional(), itbis: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    }).parse(req.body);
    if (b.itbis && Number(b.itbis) > Number(b.monto)) throw new ErrorNegocio("El ITBIS no puede pasar del monto");
    const fecha = fechaHoy(b.fecha);
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    const movId = await enTx(async (c) => {
      const k = await cajaDe(c, empresaId, id, permitidas, true);
      if (!k.activa) throw new ErrorNegocio(`La caja chica «${k.nombre}» está cerrada`);
      if (new Decimal(b.monto).gt(k.saldo)) throw new ErrorNegocio(`En la caja solo hay RD$ ${new Decimal(k.saldo).toFixed(2)}: pida la reposición`);
      const mov = await nuevoMov(c, { cajaId: id, fecha, tipo: "GASTO", monto: `-${b.monto}`, concepto: b.concepto, categoria: b.categoria, beneficiario: b.beneficiario,
        ncf: b.ncf, itbis: b.itbis ?? 0, rncSuplidor: b.rncSuplidor, usuarioId: usuarioDe(req) });
      await contabilizar(c, empresaId, "CAJA_CHICA", mov, usuarioDe(req));
      return mov;
    });
    rep.code(201);
    return { id: movId };
  });

  /** Arqueo: lo que se contó en la caja. Si no cuadra con el saldo, la diferencia queda como ajuste con su explicación. */
  app.post("/central/caja-chica/:id/arqueo", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ contado: z.string().regex(/^\d+(\.\d{1,2})?$/), nota: z.string().trim().max(200).optional() }).parse(req.body);
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    return enTx(async (c) => {
      const k = await cajaDe(c, empresaId, id, permitidas, true);
      const dif = new Decimal(b.contado).minus(k.saldo);
      if (dif.isZero()) return { cuadra: true, diferencia: "0.00" };
      if (!(b.nota && b.nota.length >= 3)) throw new ErrorNegocio(`La caja ${dif.gt(0) ? "tiene de más" : "tiene de menos"} RD$ ${dif.abs().toFixed(2)}: explique la diferencia`);
      const mov = await nuevoMov(c, { cajaId: id, fecha: hoyRD(), tipo: "AJUSTE", monto: dif, concepto: `Arqueo: ${dif.gt(0) ? "sobrante" : "faltante"} · ${b.nota}`, usuarioId: usuarioDe(req) });
      await contabilizar(c, empresaId, "CAJA_CHICA", mov, usuarioDe(req));
      return { cuadra: false, diferencia: dif.toFixed(2) };
    });
  });

  /** Anular un gasto (si no se ha repuesto) o un ajuste */
  app.post("/central/caja-chica/movimientos/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const empresaId = empresaDe(req);
    const m = (await pool.query<{ tipo: string; anulado: boolean; reposicion_id: string | null; caja_chica_id: string }>(
      "SELECT m.tipo, m.anulado, m.reposicion_id, m.caja_chica_id FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id WHERE m.id = $1 AND k.empresa_id = $2",
      [id, empresaId])).rows[0];
    if (!m) throw new ErrorNegocio("No existe ese movimiento", 404);
    await cajaDe(pool, empresaId, m.caja_chica_id, sucursalesDe(req));
    if (m.anulado) throw new ErrorNegocio("Ya está anulado");
    if (m.tipo === "APERTURA" || m.tipo === "REPOSICION") throw new ErrorNegocio("La apertura y las reposiciones se anulan desde Bancos › Caja chica");
    if (m.reposicion_id) throw new ErrorNegocio("Ese gasto ya se repuso: anule primero la reposición");
    await pool.query("UPDATE caja_chica_movimientos SET anulado = true, anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 WHERE id = $1", [id, usuarioDe(req), motivo]);
    await anularAsientosDe(pool, "CAJA_CHICA", [id], `Caja chica: ${motivo}`, usuarioDe(req));
    return { ok: true };
  });

  // ---------------------------------------------------------- Quien maneja el dinero (Bancos)
  app.post("/central/bancos/caja-chica", async (req, rep) => {
    const b = z.object({ sucursalId: uuid, nombre: z.string().trim().min(2).max(60), responsableId: uuid.optional(), fondo: montoZ, cuentaId: uuid.optional(), fecha: fechaZ.optional() }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req), fecha = fechaHoy(b.fecha);
    const id = uuidv7();
    await enTx(async (c) => {
      if (!(await c.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2", [b.sucursalId, empresaId])).rowCount) throw new ErrorNegocio("No existe esa sucursal", 404);
      if (b.responsableId && !(await c.query("SELECT 1 FROM usuarios WHERE id = $1 AND empresa_id = $2", [b.responsableId, empresaId])).rowCount) throw new ErrorNegocio("No existe ese usuario", 404);
      try {
        await c.query("INSERT INTO cajas_chicas (id, empresa_id, sucursal_id, nombre, responsable_id, fondo) VALUES ($1,$2,$3,$4,$5,$6)",
          [id, empresaId, b.sucursalId, b.nombre, b.responsableId ?? null, b.fondo]);
      } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio(`Ya hay una caja chica que se llama «${b.nombre}»`); throw e; }
      const mov = await nuevoMov(c, { cajaId: id, fecha, tipo: "APERTURA", monto: b.fondo, concepto: "Fondo inicial", usuarioId });
      if (b.cuentaId) {
        if ((await cuentaDe(c, empresaId, b.cuentaId)).moneda !== "DOP") throw new ErrorNegocio("El fondo de la caja chica sale de una cuenta en pesos");
        const bm = await registrarMovimiento(c, { empresaId, cuentaId: b.cuentaId, fecha, tipo: "CAJA_CHICA", monto: `-${b.fondo}`, descripcion: `Fondo de caja chica «${b.nombre}»`, usuarioId });
        await c.query("UPDATE bancos_movimientos SET caja_chica_mov_id = $2 WHERE id = $1", [bm, mov]);
      }
      await contabilizar(c, empresaId, "CAJA_CHICA", mov, usuarioId); // caja chica contra el banco o la caja
    });
    rep.code(201);
    return { id };
  });

  app.put("/central/bancos/caja-chica/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ nombre: z.string().trim().min(2).max(60), responsableId: uuid.nullable().optional(), activa: z.boolean() }).parse(req.body);
    const empresaId = empresaDe(req);
    const k = await cajaDe(pool, empresaId, id, null);
    if (!b.activa && k.activa && !new Decimal(k.saldo).isZero()) throw new ErrorNegocio(`Para cerrar la caja, primero devuelva el efectivo (quedan RD$ ${new Decimal(k.saldo).toFixed(2)}): haga un arqueo en cero explicando a dónde fue`);
    try {
      await pool.query("UPDATE cajas_chicas SET nombre = $3, responsable_id = $4, activa = $5 WHERE id = $1 AND empresa_id = $2", [id, empresaId, b.nombre, b.responsableId ?? null, b.activa]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio(`Ya hay una caja chica que se llama «${b.nombre}»`); throw e; }
    return { ok: true };
  });

  /** Reponer lo gastado: devuelve al fondo la suma de los gastos sin reponer (y los marca). Puede salir de una cuenta bancaria. */
  app.post("/central/bancos/caja-chica/:id/reponer", async (req, rep) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ cuentaId: uuid.optional(), fecha: fechaZ.optional(), referencia: z.string().trim().max(60).optional() }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req), fecha = fechaHoy(b.fecha);
    const r = await enTx(async (c) => {
      const k = await cajaDe(c, empresaId, id, null, true);
      const g = (await c.query<{ n: number; total: string }>(
        `SELECT count(*)::int AS n, COALESCE(-SUM(monto), 0)::text AS total FROM caja_chica_movimientos WHERE caja_chica_id = $1 AND tipo = 'GASTO' AND NOT anulado AND reposicion_id IS NULL`, [id])).rows[0]!;
      if (!g.n) throw new ErrorNegocio("No hay gastos por reponer");
      const mov = await nuevoMov(c, { cajaId: id, fecha, tipo: "REPOSICION", monto: g.total, concepto: `Reposición de ${g.n} gasto(s)${b.referencia ? ` · ${b.referencia}` : ""}`, usuarioId });
      await c.query("UPDATE caja_chica_movimientos SET reposicion_id = $2 WHERE caja_chica_id = $1 AND tipo = 'GASTO' AND NOT anulado AND reposicion_id IS NULL", [id, mov]);
      if (b.cuentaId) {
        if ((await cuentaDe(c, empresaId, b.cuentaId)).moneda !== "DOP") throw new ErrorNegocio("La reposición sale de una cuenta en pesos");
        const bm = await registrarMovimiento(c, { empresaId, cuentaId: b.cuentaId, fecha, tipo: "CAJA_CHICA", monto: new Decimal(g.total).neg(), descripcion: `Reposición de caja chica «${k.nombre}»`,
          referencia: b.referencia, usuarioId });
        await c.query("UPDATE bancos_movimientos SET caja_chica_mov_id = $2 WHERE id = $1", [bm, mov]);
      }
      await contabilizar(c, empresaId, "CAJA_CHICA", mov, usuarioId);
      return { id: mov, gastos: g.n, monto: new Decimal(g.total).toFixed(2) };
    });
    rep.code(201);
    return r;
  });

  /** Anular una apertura o una reposición: sus gastos vuelven a quedar por reponer y la salida del banco se anula */
  app.post("/central/bancos/caja-chica/movimientos/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    await enTx(async (c) => {
      const m = (await c.query<{ tipo: string; anulado: boolean }>(
        "SELECT m.tipo, m.anulado FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id WHERE m.id = $1 AND k.empresa_id = $2 FOR UPDATE OF m", [id, empresaId])).rows[0];
      if (!m) throw new ErrorNegocio("No existe ese movimiento", 404);
      if (m.anulado) throw new ErrorNegocio("Ya está anulado");
      if (m.tipo !== "APERTURA" && m.tipo !== "REPOSICION") throw new ErrorNegocio("Los gastos y ajustes se anulan desde Caja chica");
      if ((await c.query("SELECT 1 FROM bancos_movimientos WHERE caja_chica_mov_id = $1 AND NOT anulado AND conciliado", [id])).rowCount) throw new ErrorNegocio("La salida del banco ya está conciliada: no se puede anular");
      await c.query("UPDATE caja_chica_movimientos SET anulado = true, anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 WHERE id = $1", [id, usuarioId, motivo]);
      await c.query("UPDATE caja_chica_movimientos SET reposicion_id = NULL WHERE reposicion_id = $1", [id]);
      await c.query("UPDATE bancos_movimientos SET anulado = true, anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 WHERE caja_chica_mov_id = $1 AND NOT anulado",
        [id, usuarioId, `Caja chica: ${motivo}`]);
      await anularAsientosDe(c, "CAJA_CHICA", [id], `Caja chica: ${motivo}`, usuarioId);
    });
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio, enTransaccion } from "../db.js";
import { sucursalesDe } from "../sesion.js";

/**
 * Rutas de cobro (mueblería): una ruta con nombre (zona o barrio) y su cobrador responsable; cada cuenta puede estar en una ruta, con su orden de
 * visita. Asignar una cuenta a la ruta la deja con el cobrador de esa ruta, y la app del cobrador la muestra en ese orden.
 * También el cierre del día: lo que cobró cada cobrador y lo que ya entregó en la tienda. (Pide el permiso «admin.cobranza».)
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

export async function rutasCentralRutasCobro(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  const cobradorValido = async (empresaId: string, id: string) => {
    if (!(await pool.query("SELECT 1 FROM usuarios WHERE id = $1 AND empresa_id = $2 AND activo", [id, empresaId])).rowCount) throw new ErrorNegocio("Cobrador no válido", 404);
  };
  const rutaDe = async (empresaId: string, id: string) => {
    const r = (await pool.query<{ id: string; cobrador_id: string; activa: boolean }>("SELECT id, cobrador_id, activa FROM cobranza_rutas WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!r) throw new ErrorNegocio("Ruta no encontrada", 404);
    return r;
  };

  app.get("/central/cobranza/rutas", async (req) => {
    const r = await pool.query(
      `SELECT r.id, r.nombre, r.zona, r.activa, r.cobrador_id AS "cobradorId", u.nombre AS cobrador,
              (SELECT COUNT(*)::int FROM cobranza_asignaciones a WHERE a.ruta_id = r.id) AS cuentas
         FROM cobranza_rutas r JOIN usuarios u ON u.id = r.cobrador_id WHERE r.empresa_id = $1 ORDER BY r.activa DESC, lower(r.nombre)`, [empresaDe(req)]);
    return r.rows;
  });

  const CuerpoRuta = z.object({ nombre: z.string().trim().min(1, "Falta el nombre de la ruta").max(60), zona: z.string().trim().max(120).optional(), cobradorId: uuid });

  app.post("/central/cobranza/rutas", async (req, rep) => {
    const empresaId = empresaDe(req);
    const b = CuerpoRuta.parse(req.body);
    await cobradorValido(empresaId, b.cobradorId);
    if ((await pool.query("SELECT 1 FROM cobranza_rutas WHERE empresa_id = $1 AND lower(nombre) = lower($2)", [empresaId, b.nombre])).rowCount) throw new ErrorNegocio("Ya hay una ruta con ese nombre");
    const id = uuidv7();
    await pool.query("INSERT INTO cobranza_rutas (id, empresa_id, nombre, zona, cobrador_id) VALUES ($1,$2,$3,$4,$5)", [id, empresaId, b.nombre, b.zona || null, b.cobradorId]);
    rep.code(201);
    return { id };
  });

  /** Cambiar nombre, zona o cobrador. Si cambia el cobrador, todas las cuentas de la ruta pasan al nuevo. */
  app.put("/central/cobranza/rutas/:id", async (req) => {
    const empresaId = empresaDe(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = CuerpoRuta.extend({ activa: z.boolean().default(true) }).parse(req.body);
    const ruta = await rutaDe(empresaId, id);
    await cobradorValido(empresaId, b.cobradorId);
    if ((await pool.query("SELECT 1 FROM cobranza_rutas WHERE empresa_id = $1 AND lower(nombre) = lower($2) AND id <> $3", [empresaId, b.nombre, id])).rowCount) throw new ErrorNegocio("Ya hay una ruta con ese nombre");
    await enTransaccion(async (c) => {
      await c.query("UPDATE cobranza_rutas SET nombre = $2, zona = $3, cobrador_id = $4, activa = $5 WHERE id = $1", [id, b.nombre, b.zona || null, b.cobradorId, b.activa]);
      if (ruta.cobrador_id !== b.cobradorId) await c.query("UPDATE cobranza_asignaciones SET cobrador_id = $2, asignado_por = $3, asignado_en = now() WHERE ruta_id = $1", [id, b.cobradorId, usuarioDe(req)]);
    });
    return { ok: true };
  });

  /** Borrar la ruta: las cuentas conservan su cobrador, pero quedan sin ruta ni orden */
  app.delete("/central/cobranza/rutas/:id", async (req) => {
    const empresaId = empresaDe(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    await rutaDe(empresaId, id);
    await pool.query("UPDATE cobranza_asignaciones SET orden = NULL WHERE ruta_id = $1", [id]);
    await pool.query("DELETE FROM cobranza_rutas WHERE id = $1", [id]);
    return { ok: true };
  });

  /** Cuentas (planes activos) de una ruta, en su orden, o las que aún no tienen ruta (rutaId = SIN) */
  app.get("/central/cobranza/rutas/cuentas", async (req) => {
    const q = z.object({ rutaId: z.union([uuid, z.literal("SIN")]) }).parse(req.query);
    const r = await pool.query(
      `SELECT p.id AS "planId", cl.nombre AS cliente, cl.telefono, cl.direccion, p.nombre AS plan, v.numero_interno AS factura, a.orden, a.ruta_id AS "rutaId", cu.nombre AS cobrador,
              COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = p.cliente_id), 0)::text AS saldo
         FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id LEFT JOIN ventas v ON v.id = p.venta_id
         LEFT JOIN cobranza_asignaciones a ON a.plan_id = p.id LEFT JOIN usuarios cu ON cu.id = a.cobrador_id
        WHERE p.empresa_id = $1 AND p.estado = 'ACTIVO' AND ($2::uuid[] IS NULL OR v.sucursal_id IS NULL OR v.sucursal_id = ANY($2::uuid[]))
          AND (CASE WHEN $3 = 'SIN' THEN a.ruta_id IS NULL ELSE a.ruta_id::text = $3 END)
        ORDER BY a.orden NULLS LAST, cl.nombre LIMIT 500`, [empresaDe(req), sucursalesDe(req), q.rutaId]);
    return r.rows;
  });

  /** Poner cuentas en una ruta (al final, en el orden dado) o sacarlas de ella (rutaId = null, conservan su cobrador) */
  app.put("/central/cobranza/rutas/asignar", async (req) => {
    const empresaId = empresaDe(req);
    const b = z.object({ rutaId: uuid.nullable(), planIds: z.array(uuid).min(1).max(300) }).parse(req.body);
    const ids = [...new Set(b.planIds)];
    const validos = (await pool.query("SELECT id FROM cxc_planes WHERE empresa_id = $1 AND id = ANY($2::uuid[])", [empresaId, ids])).rowCount;
    if (validos !== ids.length) throw new ErrorNegocio("Alguna cuenta no existe", 404);
    if (!b.rutaId) {
      await pool.query("UPDATE cobranza_asignaciones SET ruta_id = NULL, orden = NULL WHERE plan_id = ANY($1::uuid[])", [ids]);
      return { ok: true, movidas: ids.length };
    }
    const ruta = await rutaDe(empresaId, b.rutaId);
    if (!ruta.activa) throw new ErrorNegocio("Esa ruta está desactivada");
    await enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('ruta_cobro:' || $1))", [b.rutaId]);
      let orden = (await c.query<{ m: number }>("SELECT COALESCE(MAX(orden), 0)::int AS m FROM cobranza_asignaciones WHERE ruta_id = $1", [b.rutaId])).rows[0].m;
      for (const planId of ids) {
        orden += 1;
        await c.query(
          `INSERT INTO cobranza_asignaciones (plan_id, cobrador_id, asignado_por, ruta_id, orden) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (plan_id) DO UPDATE SET cobrador_id = EXCLUDED.cobrador_id, asignado_por = EXCLUDED.asignado_por, asignado_en = now(), ruta_id = EXCLUDED.ruta_id, orden = EXCLUDED.orden`,
          [planId, ruta.cobrador_id, usuarioDe(req), b.rutaId, orden]);
      }
    });
    return { ok: true, movidas: ids.length };
  });

  /** El orden de visita de la ruta: la lista completa de sus cuentas, en el orden nuevo */
  app.put("/central/cobranza/rutas/:id/orden", async (req) => {
    const empresaId = empresaDe(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ planIds: z.array(uuid).min(1).max(500) }).parse(req.body);
    await rutaDe(empresaId, id);
    await enTransaccion(async (c) => {
      for (let i = 0; i < b.planIds.length; i++) await c.query("UPDATE cobranza_asignaciones SET orden = $3 WHERE plan_id = $1 AND ruta_id = $2", [b.planIds[i], id, i + 1]);
    });
    return { ok: true };
  });

  /** Cierre del día: por cobrador, lo cobrado (por forma de pago), lo entregado y lo que falta por entregar */
  app.get("/central/cobranza/cierre", async (req) => {
    const empresaId = empresaDe(req);
    const q = z.object({ fecha: fechaZ.default(hoyRD) }).parse(req.query);
    const cobros = await pool.query(
      `SELECT r.usuario_id AS "cobradorId", u.nombre AS cobrador, r.forma_pago AS "formaPago", COUNT(*)::int AS cobros, SUM(r.monto)::text AS total
         FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id JOIN usuarios u ON u.id = r.usuario_id
        WHERE s.empresa_id = $1 AND r.tipo = 'ABONO' AND r.creado_en >= ($2::date + interval '4 hours') AND r.creado_en < ($2::date + interval '28 hours')
          AND r.usuario_id IN (SELECT a.cobrador_id FROM cobranza_asignaciones a JOIN usuarios x ON x.id = a.cobrador_id WHERE x.empresa_id = $1)
        GROUP BY r.usuario_id, u.nombre, r.forma_pago ORDER BY u.nombre, r.forma_pago`, [empresaId, q.fecha]);
    const entregas = await pool.query(
      `SELECT e.id, e.cobrador_id AS "cobradorId", u.nombre AS cobrador, e.monto::text, e.nota, e.creada_en AS "creadaEn", rp.nombre AS "recibidoPor"
         FROM cobranza_entregas e JOIN usuarios u ON u.id = e.cobrador_id LEFT JOIN usuarios rp ON rp.id = e.recibido_por
        WHERE e.empresa_id = $1 AND e.fecha = $2 ORDER BY e.creada_en`, [empresaId, q.fecha]);
    const por = new Map<string, { cobradorId: string; cobrador: string; formas: { formaPago: string; cobros: number; total: string }[]; cobrado: number; entregado: number }>();
    const fila = (cobradorId: string, cobrador: string) => {
      if (!por.has(cobradorId)) por.set(cobradorId, { cobradorId, cobrador, formas: [], cobrado: 0, entregado: 0 });
      return por.get(cobradorId)!;
    };
    for (const c of cobros.rows) { const f = fila(c.cobradorId, c.cobrador); f.formas.push({ formaPago: c.formaPago, cobros: c.cobros, total: c.total }); f.cobrado += Math.round(Number(c.total) * 100); }
    for (const e of entregas.rows) fila(e.cobradorId, e.cobrador).entregado += Math.round(Number(e.monto) * 100);
    return {
      fecha: q.fecha, entregas: entregas.rows,
      cobradores: [...por.values()].map((f) => ({ ...f, cobrado: (f.cobrado / 100).toFixed(2), entregado: (f.entregado / 100).toFixed(2), pendiente: ((f.cobrado - f.entregado) / 100).toFixed(2) })),
    };
  });

  /** Anotar el dinero que el cobrador entregó en la tienda */
  app.post("/central/cobranza/entregas", async (req, rep) => {
    const empresaId = empresaDe(req);
    const b = z.object({ cobradorId: uuid, fecha: fechaZ.default(hoyRD), monto: z.coerce.number().positive("Indique el monto entregado").max(99999999), nota: z.string().trim().max(200).optional() }).parse(req.body);
    await cobradorValido(empresaId, b.cobradorId);
    const id = uuidv7();
    await pool.query("INSERT INTO cobranza_entregas (id, empresa_id, cobrador_id, fecha, monto, nota, recibido_por) VALUES ($1,$2,$3,$4,$5,$6,$7)", [id, empresaId, b.cobradorId, b.fecha, b.monto.toFixed(2), b.nota || null, usuarioDe(req)]);
    rep.code(201);
    return { id };
  });
}

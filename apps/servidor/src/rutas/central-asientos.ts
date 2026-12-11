import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool, ErrorNegocio } from "../db.js";
import { crearAsiento, reemplazarAsiento, saldoSegun } from "../asientos.js";
import { contabilizarEmpresa } from "../asientos-auto.js";

/**
 * Contabilidad › Libro diario y libro mayor (permiso «admin.contabilidad»).
 *  · Asientos a mano: fecha, concepto y líneas al debe o al haber; el debe tiene que ser igual al haber.
 *  · Se corrigen mientras no estén anulados (los automáticos se corrigen desde su origen). No se borran: se anulan con su motivo.
 *  · Libro mayor de una cuenta de detalle: saldo antes del período, cada línea y el saldo después de cada una.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.union([z.string(), z.number()]).transform(String).refine((v) => v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Monto inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

const AsientoZ = z.object({
  fecha: fechaZ, concepto: z.string().trim().min(3, "Escriba el concepto").max(300),
  lineas: z.array(z.object({ cuentaId: uuid, debe: montoZ.optional(), haber: montoZ.optional(), descripcion: z.string().trim().max(200).optional() })).min(2).max(200),
});

export async function rutasCentralAsientos(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;

  /** Asientos con sus líneas, en un período (por defecto el mes en curso), con búsqueda por número, concepto o cuenta */
  const asientos = async (empresaId: string, f: { desde: string; hasta: string; buscar?: string; anulados?: boolean; id?: string }) => {
    const b = f.buscar?.trim() || null;
    const cab = (await pool.query<{ id: string; numero: number; fecha: string; concepto: string; origen: string; total: string; anulado: boolean; motivoAnulacion: string | null; usuario: string | null; editado: boolean }>(
      `SELECT a.id, a.numero, to_char(a.fecha,'YYYY-MM-DD') AS fecha, a.concepto, a.origen, a.total::text, a.anulado, a.motivo_anulacion AS "motivoAnulacion",
              u.nombre AS usuario, a.editado_en IS NOT NULL AS editado
         FROM cont_asientos a LEFT JOIN usuarios u ON u.id = a.usuario_id
        WHERE a.empresa_id = $1 AND ($6::uuid IS NOT NULL AND a.id = $6 OR $6::uuid IS NULL AND a.fecha BETWEEN $2 AND $3 AND ($4::boolean OR NOT a.anulado)
          AND ($5::text IS NULL OR a.numero::text = $5 OR a.concepto ILIKE '%' || $5 || '%'
               OR EXISTS (SELECT 1 FROM cont_lineas l JOIN cont_cuentas k ON k.id = l.cuenta_id WHERE l.asiento_id = a.id
                           AND (k.codigo LIKE $5 || '%' OR k.nombre ILIKE '%' || $5 || '%' OR l.descripcion ILIKE '%' || $5 || '%'))))
        ORDER BY a.fecha, a.numero LIMIT 1000`, [empresaId, f.desde || null, f.hasta || null, !!f.anulados, b, f.id ?? null])).rows;
    if (!cab.length) return [];
    const lineas = (await pool.query<{ asientoId: string; cuentaId: string; codigo: string; cuenta: string; debe: string; haber: string; descripcion: string | null }>(
      `SELECT l.asiento_id AS "asientoId", l.cuenta_id AS "cuentaId", k.codigo, k.nombre AS cuenta, l.debe::text, l.haber::text, l.descripcion
         FROM cont_lineas l JOIN cont_cuentas k ON k.id = l.cuenta_id WHERE l.asiento_id = ANY($1::uuid[]) ORDER BY l.asiento_id, l.orden`, [cab.map((a) => a.id)])).rows;
    const por = new Map<string, typeof lineas>();
    for (const l of lineas) { const k = por.get(l.asientoId) ?? []; k.push(l); por.set(l.asientoId, k); }
    return cab.map((a) => ({ ...a, lineas: (por.get(a.id) ?? []).map((l) => ({ cuentaId: l.cuentaId, codigo: l.codigo, cuenta: l.cuenta, debe: l.debe, haber: l.haber, descripcion: l.descripcion })) }));
  };

  app.get("/central/contabilidad/asientos", async (req) => {
    const q = z.object({ desde: fechaZ.optional(), hasta: fechaZ.optional(), buscar: z.string().max(100).optional(), anulados: z.enum(["1"]).optional() }).parse(req.query);
    const hasta = q.hasta ?? hoyRD();
    const desde = q.desde ?? hasta.slice(0, 8) + "01";
    await contabilizarEmpresa(empresaDe(req), 100); // lo que haya llegado de las sucursales
    const lista = await asientos(empresaDe(req), { desde, hasta, buscar: q.buscar, anulados: !!q.anulados });
    const vivos = lista.filter((a) => !a.anulado);
    return { desde, hasta, asientos: lista, total: vivos.reduce((s, a) => s.plus(a.total), new Decimal(0)).toFixed(2), cantidad: vivos.length };
  });

  app.get("/central/contabilidad/asientos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const a = (await asientos(empresaDe(req), { desde: "", hasta: "", id }))[0];
    if (!a) throw new ErrorNegocio("No existe ese asiento", 404);
    return a;
  });

  app.post("/central/contabilidad/asientos", async (req, rep) => {
    const b = AsientoZ.parse(req.body);
    if (b.fecha > hoyRD()) throw new ErrorNegocio("La fecha no puede ser futura");
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const r = await crearAsiento(c, { empresaId: empresaDe(req), fecha: b.fecha, concepto: b.concepto, lineas: b.lineas, usuarioId: usuarioDe(req) });
      await c.query("COMMIT");
      rep.code(201);
      return r;
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  });

  /** Corregir un asiento hecho a mano (no anulado) */
  app.put("/central/contabilidad/asientos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = AsientoZ.parse(req.body);
    if (b.fecha > hoyRD()) throw new ErrorNegocio("La fecha no puede ser futura");
    const empresaId = empresaDe(req);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const a = (await c.query<{ origen: string; anulado: boolean }>("SELECT origen, anulado FROM cont_asientos WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [id, empresaId])).rows[0];
      if (!a) throw new ErrorNegocio("No existe ese asiento", 404);
      if (a.anulado) throw new ErrorNegocio("Ese asiento está anulado");
      if (a.origen !== "MANUAL") throw new ErrorNegocio("Es un asiento automático: se corrige desde la operación que lo generó");
      await reemplazarAsiento(c, empresaId, id, b);
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    return { ok: true };
  });

  app.post("/central/contabilidad/asientos/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const empresaId = empresaDe(req);
    const a = (await pool.query<{ origen: string; anulado: boolean }>("SELECT origen, anulado FROM cont_asientos WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!a) throw new ErrorNegocio("No existe ese asiento", 404);
    if (a.anulado) throw new ErrorNegocio("Ese asiento ya está anulado");
    if (a.origen !== "MANUAL") throw new ErrorNegocio("Es un asiento automático: se anula al anular la operación que lo generó");
    await pool.query("UPDATE cont_asientos SET anulado = true, anulado_por = $3, anulado_en = now(), motivo_anulacion = $4 WHERE id = $1 AND empresa_id = $2 AND NOT anulado",
      [id, empresaId, usuarioDe(req), motivo]);
    return { ok: true };
  });

  /** Libro mayor de una cuenta de detalle en un período */
  app.get("/central/contabilidad/mayor", async (req) => {
    const q = z.object({ cuentaId: uuid, desde: fechaZ.optional(), hasta: fechaZ.optional() }).parse(req.query);
    const empresaId = empresaDe(req);
    await contabilizarEmpresa(empresaId, 100);
    const hasta = q.hasta ?? hoyRD();
    const desde = q.desde ?? hasta.slice(0, 5) + "01-01";
    const k = (await pool.query<{ id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; detalle: boolean }>(
      "SELECT id, codigo, nombre, tipo, naturaleza, detalle FROM cont_cuentas WHERE id = $1 AND empresa_id = $2", [q.cuentaId, empresaId])).rows[0];
    if (!k) throw new ErrorNegocio("No existe esa cuenta", 404);
    const antes = (await pool.query<{ debe: string; haber: string }>(
      `SELECT COALESCE(SUM(l.debe),0)::text AS debe, COALESCE(SUM(l.haber),0)::text AS haber
         FROM cont_lineas l JOIN cont_asientos a ON a.id = l.asiento_id WHERE l.cuenta_id = $1 AND NOT a.anulado AND a.fecha < $2`, [k.id, desde])).rows[0]!;
    const movs = (await pool.query<{ asientoId: string; numero: number; fecha: string; concepto: string; origen: string; descripcion: string | null; debe: string; haber: string }>(
      `SELECT a.id AS "asientoId", a.numero, to_char(a.fecha,'YYYY-MM-DD') AS fecha, a.concepto, a.origen, l.descripcion, l.debe::text, l.haber::text
         FROM cont_lineas l JOIN cont_asientos a ON a.id = l.asiento_id
        WHERE l.cuenta_id = $1 AND NOT a.anulado AND a.fecha BETWEEN $2 AND $3 ORDER BY a.fecha, a.numero, l.orden`, [k.id, desde, hasta])).rows;
    let saldo = saldoSegun(k.naturaleza, antes.debe, antes.haber);
    const saldoAntes = saldo.toFixed(2);
    let debe = new Decimal(0), haber = new Decimal(0);
    const filas = movs.map((m) => {
      saldo = saldo.plus(saldoSegun(k.naturaleza, m.debe, m.haber));
      debe = debe.plus(m.debe); haber = haber.plus(m.haber);
      return { ...m, saldo: saldo.toFixed(2) };
    });
    return { cuenta: { id: k.id, codigo: k.codigo, nombre: k.nombre, tipo: k.tipo, naturaleza: k.naturaleza }, desde, hasta, saldoAntes,
      debe: debe.toFixed(2), haber: haber.toFixed(2), saldoDespues: saldo.toFixed(2), movimientos: filas };
  });
}

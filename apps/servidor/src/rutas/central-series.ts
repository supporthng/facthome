import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { uuidv7 } from "@facthome/compartido";
import { normalizarSerie } from "./ventas.js";

/**
 * Series y garantías (administración): busca un equipo por su número de serie / IMEI, por el cliente o por la factura,
 * y dice si su garantía está vigente. Las series se capturan al facturar (productos con «Lleva número de serie»).
 */
const uuid = z.string().uuid();
export async function rutasCentralSeries(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  app.get("/central/series", async (req) => {
    const f = z.object({
      q: z.string().trim().max(60).optional(),
      garantia: z.enum(["vigente", "por_vencer", "vencida"]).optional(),
      sucursalId: uuid.optional(),
    }).parse(req.query);
    const permitidas = sucursalesDe(req);
    const params: unknown[] = [empresaDe(req), permitidas, f.sucursalId ?? null];
    const cond: string[] = [];
    if (f.q) {
      params.push(`%${f.q}%`, `%${normalizarSerie(f.q)}%`);
      cond.push(`(sp.serie LIKE $5 OR cl.nombre ILIKE $4 OR COALESCE(cl.documento,'') ILIKE $4 OR p.nombre ILIKE $4 OR d.encf ILIKE $4)`);
    }
    if (f.garantia === "vigente") cond.push("sp.devuelta_en IS NULL AND sp.garantia_hasta >= CURRENT_DATE");
    if (f.garantia === "por_vencer") cond.push("sp.devuelta_en IS NULL AND sp.garantia_hasta BETWEEN CURRENT_DATE AND CURRENT_DATE + 30");
    if (f.garantia === "vencida") cond.push("sp.devuelta_en IS NULL AND sp.garantia_hasta < CURRENT_DATE");
    const r = await pool.query(
      `SELECT sp.id, sp.serie, p.nombre AS producto, p.sku, cl.nombre AS cliente, cl.documento AS "clienteDocumento", s.nombre AS sucursal,
              sp.venta_id AS "ventaId", v.numero_interno::text AS numero, d.encf, sp.vendida_en AS "vendidaEn", sp.garantia_hasta::text AS "garantiaHasta",
              CASE WHEN sp.devuelta_en IS NOT NULL THEN 'DEVUELTA'
                   WHEN sp.garantia_hasta IS NULL THEN 'SIN_GARANTIA'
                   WHEN sp.garantia_hasta < CURRENT_DATE THEN 'VENCIDA'
                   WHEN sp.garantia_hasta <= CURRENT_DATE + 30 THEN 'POR_VENCER'
                   ELSE 'VIGENTE' END AS estado
         FROM series_producto sp
         JOIN productos p ON p.id = sp.producto_id AND p.empresa_id = $1
         JOIN sucursales s ON s.id = sp.sucursal_id
         JOIN ventas v ON v.id = sp.venta_id
         LEFT JOIN ecf_documentos d ON d.venta_id = v.id
         LEFT JOIN clientes cl ON cl.id = sp.cliente_id
        WHERE ($2::uuid[] IS NULL OR sp.sucursal_id = ANY($2::uuid[])) AND ($3::uuid IS NULL OR sp.sucursal_id = $3)
          ${cond.length ? "AND " + cond.join(" AND ") : ""}
        ORDER BY sp.vendida_en DESC LIMIT 200`, params);
    return r.rows;
  });

  /**
   * Garantía extendida: suma meses a la garantía de una pieza vendida. Si la garantía sigue vigente se cuenta desde su vencimiento;
   * si ya venció (o no tenía), desde hoy. Queda registrada la extensión. El cobro de la garantía extendida se factura aparte, como un servicio.
   */
  app.post("/central/series/:id/extender", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ meses: z.coerce.number().int().min(1).max(60), nota: z.string().trim().max(200).optional(), ventaId: uuid.optional() }).parse(req.body);
    const usuario = uuid.safeParse(req.headers["x-usuario-id"]);
    return enTransaccion(async (c) => {
      const s = (await c.query<{ sucursal_id: string; devuelta_en: string | null; garantia_hasta: string | null }>(
        `SELECT sp.sucursal_id, sp.devuelta_en, sp.garantia_hasta::text FROM series_producto sp JOIN productos p ON p.id = sp.producto_id
          WHERE sp.id = $1 AND p.empresa_id = $2 FOR UPDATE OF sp`, [id, empresaDe(req)])).rows[0];
      if (!s) throw new ErrorNegocio("Serie no encontrada", 404);
      const permitidas = sucursalesDe(req);
      if (permitidas && !permitidas.includes(s.sucursal_id)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
      if (s.devuelta_en) throw new ErrorNegocio("Esa pieza fue devuelta (factura anulada): no se extiende su garantía");
      if (b.ventaId) { // la factura con que se cobró la garantía: de esta empresa, de una sucursal a la que tiene acceso y no anulada
        const v = (await c.query<{ sucursal_id: string; anulada: boolean }>(
          `SELECT v.sucursal_id, EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = v.id AND NOT n.parcial AND n.tipo_documento IN ('E34','ANU')) AS anulada
             FROM ventas v JOIN sucursales su ON su.id = v.sucursal_id WHERE v.id = $1 AND su.empresa_id = $2`, [b.ventaId, empresaDe(req)])).rows[0];
        if (!v) throw new ErrorNegocio("Factura no encontrada", 404);
        if (permitidas && !permitidas.includes(v.sucursal_id)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
        if (v.anulada) throw new ErrorNegocio("Esa factura está anulada: elija otra");
      }
      const f = (await c.query<{ desde: string; hasta: string }>(
        `WITH base AS (SELECT GREATEST(COALESCE($1::date, '0001-01-01'::date), (now() AT TIME ZONE 'America/Santo_Domingo')::date) AS d)
         SELECT d::text AS desde, (d + make_interval(months => $2))::date::text AS hasta FROM base`, [s.garantia_hasta, b.meses])).rows[0]!;
      await c.query("INSERT INTO garantia_extensiones (id, serie_id, meses, desde, hasta, nota, usuario_id, venta_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
        [uuidv7(), id, b.meses, f.desde, f.hasta, b.nota ?? null, usuario.success ? usuario.data : null, b.ventaId ?? null]);
      await c.query("UPDATE series_producto SET garantia_hasta = $2 WHERE id = $1", [id, f.hasta]);
      return { garantiaHasta: f.hasta };
    });
  });

  /** Las extensiones que ha tenido una pieza */
  app.get("/central/series/:id/extensiones", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query(
      `SELECT g.id, g.meses, g.desde::text, g.hasta::text, g.nota, g.creada_en AS "creadaEn", u.nombre AS usuario,
              COALESCE(d.encf, fv.numero_documento) AS factura
         FROM garantia_extensiones g JOIN series_producto sp ON sp.id = g.serie_id JOIN productos p ON p.id = sp.producto_id
         LEFT JOIN usuarios u ON u.id = g.usuario_id
         LEFT JOIN ventas fv ON fv.id = g.venta_id LEFT JOIN ecf_documentos d ON d.venta_id = g.venta_id
        WHERE g.serie_id = $1 AND p.empresa_id = $2 AND ($3::uuid[] IS NULL OR sp.sucursal_id = ANY($3::uuid[])) ORDER BY g.creada_en DESC`,
      [id, empresaDe(req), sucursalesDe(req) ?? null]);
    return r.rows;
  });
}

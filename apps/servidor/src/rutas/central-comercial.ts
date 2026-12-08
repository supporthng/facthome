import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { SQL_PRESENTACION } from "../contexto.js";

/**
 * Área comercial:
 *  · /central/estadisticas/comercial (permiso «Reportes»): ventas, cotizaciones y crédito del período comparados con el período anterior
 *    del mismo largo, y los dos embudos: cotizaciones → convertidas en venta, y solicitudes de crédito → aprobadas → contratos.
 *  · /central/ventas/comparador (permiso «Vender»): productos con su precio de contado (ITBIS incluido) y existencia en una sucursal,
 *    y los planes activos, para comparar cuotas frente al cliente.
 */
const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const RD = "America/Santo_Domingo";
const NC = "('E34','ANU')";

/** El período anterior del mismo largo, que termina el día antes de «desde» */
export function periodoAnterior(desde: string, hasta: string) {
  const d = Date.parse(desde + "T00:00:00Z"), h = Date.parse(hasta + "T00:00:00Z");
  const largo = Math.round((h - d) / 86400e3) + 1;
  const f = (t: number) => new Date(t).toISOString().slice(0, 10);
  return { desde: f(d - largo * 86400e3), hasta: f(d - 86400e3) };
}

export async function rutasCentralComercial(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  app.get("/central/estadisticas/comercial", async (req) => {
    const q = z.object({ desde: fecha, hasta: fecha }).parse(req.query);
    if (q.desde > q.hasta) throw new ErrorNegocio("La fecha «desde» va después de «hasta»");
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    const medir = async (desde: string, hasta: string) => {
      const p = [empresaId, permitidas, desde, hasta];
      const enRango = (col: string) => `(${col} AT TIME ZONE '${RD}')::date BETWEEN $3::date AND $4::date`;
      const ENSUC = (col: string) => `${col} IN (SELECT id FROM sucursales WHERE empresa_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2)))`;
      const v = (await pool.query<{ n: number; total: string; credito: number }>(
        `SELECT count(*)::int AS n, COALESCE(SUM(v.total), 0)::text AS total, count(*) FILTER (WHERE v.condicion = 'CREDITO')::int AS credito
           FROM ventas v
          WHERE ${ENSUC("v.sucursal_id")} AND ${enRango("v.creado_en")} AND v.tipo_documento NOT IN ${NC}
            AND NOT EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = v.id AND n.tipo_documento IN ${NC} AND NOT n.parcial)`, p)).rows[0]!;
      const c = (await pool.query<{ n: number; total: string; convertidas: number; total_conv: string }>(
        `SELECT count(*)::int AS n, COALESCE(SUM(total), 0)::text AS total,
                count(*) FILTER (WHERE venta_id IS NOT NULL OR por_cobrar_id IS NOT NULL OR estado = 'ACEPTADA')::int AS convertidas,
                COALESCE(SUM(total) FILTER (WHERE venta_id IS NOT NULL OR por_cobrar_id IS NOT NULL OR estado = 'ACEPTADA'), 0)::text AS total_conv
           FROM cotizaciones WHERE empresa_id = $1 AND ($2::uuid[] IS NULL OR TRUE) AND fecha BETWEEN $3::date AND $4::date`, p)).rows[0]!;
      const s = (await pool.query<{ n: number; aprobadas: number; rechazadas: number; revision: number; pendientes: number }>(
        `SELECT count(*)::int AS n, count(*) FILTER (WHERE estado = 'APROBADA')::int AS aprobadas, count(*) FILTER (WHERE estado = 'RECHAZADA')::int AS rechazadas,
                count(*) FILTER (WHERE estado = 'REVISION')::int AS revision, count(*) FILTER (WHERE estado = 'PENDIENTE')::int AS pendientes
           FROM solicitudes_credito WHERE empresa_id = $1 AND ($2::uuid[] IS NULL OR TRUE) AND ${enRango("creado_en")}`, p)).rows[0]!;
      const k = (await pool.query<{ n: number; financiado: string }>(
        `SELECT count(*)::int AS n, COALESCE(SUM(p.capital), 0)::text AS financiado FROM cxc_planes p LEFT JOIN ventas v ON v.id = p.venta_id
          WHERE p.empresa_id = $1 AND ($2::uuid[] IS NULL OR v.sucursal_id IS NULL OR v.sucursal_id = ANY($2)) AND ${enRango("p.creado_en")}
            AND p.estado <> 'CANCELADO'`, p)).rows[0]!;
      return {
        ventas: { facturas: v.n, total: new Decimal(v.total).toFixed(2), aCredito: v.credito },
        cotizaciones: { hechas: c.n, total: new Decimal(c.total).toFixed(2), convertidas: c.convertidas, totalConvertido: new Decimal(c.total_conv).toFixed(2) },
        solicitudes: { recibidas: s.n, aprobadas: s.aprobadas, rechazadas: s.rechazadas, enRevision: s.revision, pendientes: s.pendientes },
        contratos: { nuevos: k.n, financiado: new Decimal(k.financiado).toFixed(2) },
      };
    };
    const ant = periodoAnterior(q.desde, q.hasta);
    const [actual, anterior] = await Promise.all([medir(q.desde, q.hasta), medir(ant.desde, ant.hasta)]);
    return { desde: q.desde, hasta: q.hasta, anterior: { ...ant, ...anterior }, ...actual };
  });

  app.get("/central/ventas/comparador", async (req) => {
    const f = z.object({ sucursalId: uuid, q: z.string().trim().max(60).optional(), categoriaId: uuid.optional() }).parse(req.query);
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(f.sucursalId)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
    const alm = (await pool.query<{ almacen: string | null }>(
      `SELECT (SELECT a.id FROM almacenes a WHERE a.sucursal_id = s.id AND a.es_principal) AS almacen FROM sucursales s WHERE s.id = $1 AND s.empresa_id = $2`,
      [f.sucursalId, empresaId])).rows[0];
    if (!alm) throw new ErrorNegocio("No existe esa sucursal", 404);
    const productos = (await pool.query<{ presentacionId: string; productoId: string; sku: string; nombre: string; categoriaId: string | null; precio: string; precioIncluyeItbis: boolean; tasaItbis: string; existencia: string; tipo: string }>(
      `${SQL_PRESENTACION} AND pr.es_principal AND pc.precio IS NOT NULL AND p.tipo <> 'SERVICIO' AND NOT COALESCE(p.precio_variable, false)
         AND ($5::text IS NULL OR p.nombre ILIKE $5 OR p.sku ILIKE $5) AND ($6::uuid IS NULL OR p.categoria_id = $6)
       ORDER BY p.nombre LIMIT 60`,
      [empresaId, f.sucursalId, alm.almacen, null, f.q ? `%${f.q}%` : null, f.categoriaId ?? null])).rows;
    const planes = (await pool.query(
      `SELECT id, nombre, cuotas, frecuencia, interes_pct::text AS "interesPct", inicial_min_pct::text AS "inicialMinPct", inicial_tipo AS "inicialTipo",
              inicial_min_monto::text AS "inicialMinMonto", monto_minimo::text AS "montoMinimo"
         FROM cxc_planes_catalogo WHERE empresa_id = $1 AND activo ORDER BY cuotas, nombre`, [empresaId])).rows;
    return {
      productos: productos.map((p) => ({
        presentacionId: p.presentacionId, productoId: p.productoId, sku: p.sku, nombre: p.nombre, categoriaId: p.categoriaId, existencia: new Decimal(p.existencia).toString(),
        // precio de contado con ITBIS, como lo paga el cliente
        precio: (p.precioIncluyeItbis ? new Decimal(p.precio) : new Decimal(p.precio).mul(new Decimal(1).plus(p.tasaItbis))).toDecimalPlaces(2).toFixed(2),
      })),
      planes,
    };
  });
}

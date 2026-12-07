import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";

/**
 * Piezas de exhibición o con detalle: unidades de un producto que se venden a un precio especial. Se registran en Precios (permiso de
 * precios) y la venta las ofrece en la vitrina y al buscar el producto. Al venderlas baja lo disponible; si la venta se anula o se
 * devuelve, vuelven a estar disponibles.
 */
const uuid = z.string().uuid();
const monto = z.number().positive().max(100_000_000);

export async function rutasCentralExhibicion(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const COLS = `x.id, x.sucursal_id AS "sucursalId", s.nombre AS sucursal, x.producto_id AS "productoId", p.nombre AS producto, p.sku,
                x.condicion, x.nota, x.precio::text, x.cantidad::text, x.disponible::text, x.activo, x.creado_en AS "creadoEn",
                (SELECT pr.id FROM presentaciones pr WHERE pr.producto_id = p.id ORDER BY pr.factor LIMIT 1) AS "presentacionId",
                (SELECT COALESCE(SUM(vi.cantidad * vi.factor), 0)::text FROM venta_items vi JOIN ventas v ON v.id = vi.venta_id
                  WHERE vi.pieza_exhibicion_id = x.id AND v.tipo_documento NOT IN ('E34','ANU')) AS vendidas`;

  app.get("/central/precios/exhibicion", async (req) => {
    const f = z.object({ todas: z.enum(["1"]).optional() }).parse(req.query);
    return (await pool.query(
      `SELECT ${COLS} FROM piezas_exhibicion x JOIN productos p ON p.id = x.producto_id JOIN sucursales s ON s.id = x.sucursal_id
        WHERE x.empresa_id = $1 AND ($2::boolean OR (x.activo AND x.disponible > 0)) ORDER BY x.activo DESC, p.nombre, x.creado_en`, [empresaDe(req), !!f.todas])).rows;
  });
  app.post("/central/precios/exhibicion", async (req, rep) => {
    const b = z.object({
      sucursalId: uuid, productoId: uuid, condicion: z.enum(["EXHIBICION", "DETALLE"]), nota: z.string().trim().max(200).optional(),
      precio: monto, cantidad: z.number().positive().max(10000),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const ok = (await pool.query(
      `SELECT 1 FROM productos p JOIN sucursales s ON s.empresa_id = p.empresa_id WHERE p.id = $1 AND s.id = $2 AND p.empresa_id = $3 AND p.tipo <> 'SERVICIO'`,
      [b.productoId, b.sucursalId, empresaId])).rowCount;
    if (!ok) throw new ErrorNegocio("Ese producto o esa sucursal no son de la empresa", 404);
    if (b.condicion === "DETALLE" && !b.nota) throw new ErrorNegocio("Indique el detalle de la pieza (por ejemplo: «rayón en la puerta izquierda»)");
    const id = uuidv7();
    await pool.query(
      `INSERT INTO piezas_exhibicion (id, empresa_id, sucursal_id, producto_id, condicion, nota, precio, cantidad, disponible, creado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8,$9)`,
      [id, empresaId, b.sucursalId, b.productoId, b.condicion, b.nota ?? null, b.precio.toFixed(2), b.cantidad, usuarioDe(req)]);
    rep.code(201);
    return { id };
  });
  app.put("/central/precios/exhibicion/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ precio: monto.optional(), nota: z.string().trim().max(200).nullable().optional(), activo: z.boolean().optional() }).parse(req.body);
    const r = await pool.query(
      `UPDATE piezas_exhibicion SET precio = COALESCE($3, precio), nota = CASE WHEN $4::boolean THEN $5 ELSE nota END, activo = COALESCE($6, activo)
        WHERE id = $1 AND empresa_id = $2`,
      [id, empresaDe(req), b.precio?.toFixed(2) ?? null, b.nota !== undefined, b.nota ?? null, b.activo ?? null]);
    if (!r.rowCount) throw new ErrorNegocio("No existe esa pieza", 404);
    return { ok: true };
  });
}

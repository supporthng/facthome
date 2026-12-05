import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";

/**
 * Colecciones de productos (mueblería): una línea o estilo («Pasión»), una temporada, una liquidación.
 * Un producto puede estar en varias colecciones. Sirven para buscar («Pasión» y salen todas sus piezas) y para
 * armar una cotización con toda una colección de un clic. No cambian productos, precios ni existencias.
 * Pide el permiso «admin.productos» (como el resto del catálogo).
 */
const uuid = z.string().uuid();
const nombreZ = z.string().trim().min(2, "El nombre necesita al menos 2 letras").max(60);

export async function rutasCentralColecciones(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  const existe = async (empresaId: string, id: string) => {
    const r = await pool.query("SELECT 1 FROM colecciones WHERE id = $1 AND empresa_id = $2", [id, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Colección no encontrada", 404);
  };
  const repetida = (e: unknown) => {
    if ((e as { code?: string }).code === "23505") throw new ErrorNegocio("Ya existe una colección con ese nombre", 409);
    throw e;
  };

  /** Todas las colecciones con cuántos productos activos tiene cada una. */
  app.get("/central/colecciones", async (req) => {
    const { todas } = z.object({ todas: z.enum(["1", "0"]).default("0") }).parse(req.query);
    const r = await pool.query(
      `SELECT c.id, c.nombre, c.activo,
              (SELECT COUNT(*) FROM producto_colecciones pc JOIN productos p ON p.id = pc.producto_id AND p.activo WHERE pc.coleccion_id = c.id)::int AS productos
         FROM colecciones c WHERE c.empresa_id = $1 AND ($2 = '1' OR c.activo) ORDER BY c.activo DESC, lower(c.nombre)`,
      [empresaDe(req), todas]);
    return r.rows;
  });

  app.post("/central/colecciones", async (req, rep) => {
    const b = z.object({ nombre: nombreZ }).parse(req.body);
    const id = uuidv7();
    try { await pool.query("INSERT INTO colecciones (id, empresa_id, nombre) VALUES ($1,$2,$3)", [id, empresaDe(req), b.nombre]); } catch (e) { repetida(e); }
    rep.code(201);
    return { id };
  });

  /** Cambiar el nombre o desactivarla (una colección desactivada deja de ofrecerse, pero conserva sus piezas). */
  app.put("/central/colecciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ nombre: nombreZ.optional(), activo: z.boolean().optional() }).refine((x) => x.nombre !== undefined || x.activo !== undefined, "Nada que cambiar").parse(req.body);
    const e = empresaDe(req);
    await existe(e, id);
    try {
      await pool.query("UPDATE colecciones SET nombre = COALESCE($3, nombre), activo = COALESCE($4, activo) WHERE id = $1 AND empresa_id = $2", [id, e, b.nombre ?? null, b.activo ?? null]);
    } catch (err) { repetida(err); }
    return { ok: true };
  });

  /** Las piezas de una colección, con la presentación principal (para cotizar toda la colección). */
  app.get("/central/colecciones/:id/productos", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const e = empresaDe(req);
    await existe(e, id);
    const r = await pool.query(
      `SELECT p.id AS "productoId", p.sku, p.nombre, pr.id AS "presentacionId", pr.nombre AS presentacion
         FROM producto_colecciones pc JOIN productos p ON p.id = pc.producto_id AND p.empresa_id = $2 AND p.activo
         JOIN LATERAL (SELECT x.id, x.nombre FROM presentaciones x WHERE x.producto_id = p.id ORDER BY x.es_principal DESC, x.factor LIMIT 1) pr ON TRUE
        WHERE pc.coleccion_id = $1 ORDER BY p.nombre`,
      [id, e]);
    return r.rows;
  });

  /** Agregar o quitar varias piezas de una colección (desde la pantalla de colecciones). */
  app.post("/central/colecciones/:id/productos", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ accion: z.enum(["agregar", "quitar"]), productoIds: z.array(uuid).min(1).max(500) }).parse(req.body);
    const e = empresaDe(req);
    await existe(e, id);
    await enTransaccion(async (c) => {
      if (b.accion === "agregar") {
        await c.query(
          `INSERT INTO producto_colecciones (coleccion_id, producto_id) SELECT $1, p.id FROM productos p WHERE p.empresa_id = $2 AND p.id = ANY($3::uuid[])
           ON CONFLICT DO NOTHING`, [id, e, b.productoIds]);
      } else {
        await c.query("DELETE FROM producto_colecciones WHERE coleccion_id = $1 AND producto_id = ANY($2::uuid[])", [id, b.productoIds]);
      }
    });
    return { ok: true };
  });

  /** Las colecciones de un producto (para la ficha). */
  app.get("/central/productos/:id/colecciones", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query(
      `SELECT pc.coleccion_id AS id FROM producto_colecciones pc JOIN productos p ON p.id = pc.producto_id WHERE pc.producto_id = $1 AND p.empresa_id = $2`,
      [id, empresaDe(req)]);
    return { coleccionIds: r.rows.map((x: { id: string }) => x.id) };
  });

  /** Fija las colecciones de un producto (reemplaza el conjunto completo). */
  app.put("/central/productos/:id/colecciones", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ coleccionIds: z.array(uuid).max(50) }).parse(req.body);
    const e = empresaDe(req);
    if (!(await pool.query("SELECT 1 FROM productos WHERE id = $1 AND empresa_id = $2", [id, e])).rowCount) throw new ErrorNegocio("Producto no encontrado", 404);
    const ids = [...new Set(b.coleccionIds)];
    await enTransaccion(async (c) => {
      await c.query("DELETE FROM producto_colecciones WHERE producto_id = $1", [id]);
      if (ids.length) {
        await c.query(
          `INSERT INTO producto_colecciones (coleccion_id, producto_id) SELECT c.id, $1 FROM colecciones c WHERE c.empresa_id = $2 AND c.id = ANY($3::uuid[])`,
          [id, e, ids]);
      }
    });
    return { ok: true };
  });
}

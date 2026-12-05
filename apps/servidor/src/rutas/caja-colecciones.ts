import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db.js";
import { contextoCaja } from "../contexto.js";

/**
 * Colecciones de productos para la caja (mueblería): por cada producto, los nombres de sus colecciones activas, para que el buscador
 * de la caja encuentre «Pasión» y muestre todas sus piezas. Solo lee; va aparte del catálogo para no cambiar su consulta ni su versión
 * (el catálogo lo comparten todas las ediciones). Si el negocio no tiene colecciones, devuelve {}.
 */
export async function rutasCajaColecciones(app: FastifyInstance) {
  app.get("/cajas/:cajaId/colecciones", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    const ctx = await contextoCaja(cajaId);
    const r = await pool.query<{ producto_id: string; nombres: string }>(
      `SELECT pc.producto_id, string_agg(c.nombre, ' · ' ORDER BY c.nombre) AS nombres
         FROM producto_colecciones pc JOIN colecciones c ON c.id = pc.coleccion_id AND c.activo
        WHERE c.empresa_id = $1
        GROUP BY pc.producto_id`, [ctx.empresaId]);
    rep.header("cache-control", "no-store");
    return Object.fromEntries(r.rows.map((x) => [x.producto_id, x.nombres]));
  });
}

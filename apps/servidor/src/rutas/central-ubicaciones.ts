import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";

/**
 * Ubicaciones del almacén (estante › nivel › posición). Al recibir una compra se anota dónde se guardó cada producto.
 * Escribir pide «admin.inventario»; leer, la sesión de administración.
 */
const uuid = z.string().uuid();
const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

export async function rutasCentralUbicaciones(app: FastifyInstance) {
  app.get("/central/ubicaciones", async (req) => {
    const r = await pool.query(
      `SELECT u.id, u.almacen_id AS "almacenId", a.nombre AS almacen, u.estante, u.nivel, u.posicion, u.activo,
              (SELECT COUNT(*)::int FROM producto_ubicaciones pu WHERE pu.ubicacion_id = u.id) AS productos
         FROM almacen_ubicaciones u JOIN almacenes a ON a.id = u.almacen_id
        WHERE u.empresa_id = $1 ORDER BY a.nombre, u.estante, u.nivel, u.posicion`, [empresaDe(req)]);
    return r.rows;
  });
  app.get("/central/ubicaciones/almacenes", async (req) => {
    return (await pool.query(
      `SELECT a.id, a.nombre || ' · ' || s.nombre AS nombre FROM almacenes a JOIN sucursales s ON s.id = a.sucursal_id
        WHERE s.empresa_id = $1 AND s.activo AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[])) ORDER BY s.nombre, a.nombre`, [empresaDe(req), sucursalesDe(req)])).rows;
  });
  /** Crea una ubicación, o una tanda: «posiciones: 12» crea de la 1 a la 12 del estante y nivel indicados */
  app.post("/central/ubicaciones", async (req, rep) => {
    const b = z.object({
      almacenId: uuid, estante: z.string().trim().min(1).max(20).transform((x) => x.toUpperCase()),
      nivel: z.number().int().min(1).max(30), posicion: z.string().trim().min(1).max(10).default("1"), posiciones: z.number().int().min(1).max(60).optional(),
    }).parse(req.body);
    const e = empresaDe(req);
    if (!(await pool.query("SELECT 1 FROM almacenes a JOIN sucursales s ON s.id = a.sucursal_id WHERE a.id = $1 AND s.empresa_id = $2", [b.almacenId, e])).rowCount) throw new ErrorNegocio("Almacén no encontrado", 404);
    const lista = b.posiciones ? Array.from({ length: b.posiciones }, (_, i) => String(i + 1)) : [b.posicion];
    let nuevas = 0;
    for (const pos of lista) {
      const r = await pool.query(
        "INSERT INTO almacen_ubicaciones (id, empresa_id, almacen_id, estante, nivel, posicion) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (almacen_id, estante, nivel, posicion) DO NOTHING",
        [uuidv7(), e, b.almacenId, b.estante, b.nivel, pos]);
      nuevas += r.rowCount ?? 0;
    }
    if (!nuevas) throw new ErrorNegocio("Esa ubicación ya existe", 409);
    rep.code(201);
    return { creadas: nuevas };
  });
  app.put("/central/ubicaciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { activo } = z.object({ activo: z.boolean() }).parse(req.body);
    const r = await pool.query("UPDATE almacen_ubicaciones SET activo = $3 WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req), activo]);
    if (!r.rowCount) throw new ErrorNegocio("Ubicación no encontrada", 404);
    return { ok: true };
  });
}

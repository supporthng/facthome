import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool, ErrorNegocio } from "../db.js";

/**
 * Ficha de mueblería y electrodomésticos: los datos propios de este tipo de negocio (modelo, color, material, medidas, voltaje,
 * si se arma, transporte, precio mínimo y descuento máximo). Van en la tabla lateral producto_mueble; el producto en sí
 * (nombre, precios, existencias, series, garantía) se crea y se guarda con las rutas de siempre, que esta ruta no toca.
 * Pide el permiso «admin.productos» (la ruta empieza por /central/productos).
 */
const uuid = z.string().uuid();
const texto = (max: number) => z.string().trim().max(max).nullable().default(null).transform((v) => (v ? v : null));
const medida = (max: number) => z.number().positive().max(max).nullable().default(null);

export const FichaMuebleSchema = z.object({
  modelo: texto(60), color: texto(40), material: texto(60), capacidad: texto(40), voltaje: texto(20),
  anchoCm: medida(99999), altoCm: medida(99999), fondoCm: medida(99999), pesoKg: medida(999999),
  seArma: z.boolean().default(false),
  requiereTransporte: z.boolean().default(false),
  bultos: z.number().int().min(1).max(99).nullable().default(null),
  precioMinimo: z.number().min(0).max(999999999).nullable().default(null),
  descuentoMaxPct: z.number().min(0).max(100).nullable().default(null),
});

export async function rutasCentralProductoMueble(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  const duenio = async (id: string, empresaId: string) => {
    const r = await pool.query("SELECT 1 FROM productos WHERE id = $1 AND empresa_id = $2", [id, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Producto no encontrado", 404);
  };

  app.get("/central/productos-mueble/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const e = empresaDe(req);
    await duenio(id, e);
    const r = await pool.query(
      `SELECT modelo, color, material, capacidad, voltaje, ancho_cm::float AS "anchoCm", alto_cm::float AS "altoCm", fondo_cm::float AS "fondoCm",
              peso_kg::float AS "pesoKg", se_arma AS "seArma", requiere_transporte AS "requiereTransporte", bultos,
              precio_minimo::float AS "precioMinimo", descuento_max_pct::float AS "descuentoMaxPct"
         FROM producto_mueble WHERE producto_id = $1`, [id]);
    return r.rows[0] ?? { ...FichaMuebleSchema.parse({}) };
  });

  app.put("/central/productos-mueble/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = FichaMuebleSchema.parse(req.body);
    await duenio(id, empresaDe(req));
    await pool.query(
      `INSERT INTO producto_mueble (producto_id, modelo, color, material, capacidad, voltaje, ancho_cm, alto_cm, fondo_cm, peso_kg,
                                    se_arma, requiere_transporte, bultos, precio_minimo, descuento_max_pct, actualizado_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now())
       ON CONFLICT (producto_id) DO UPDATE SET modelo = EXCLUDED.modelo, color = EXCLUDED.color, material = EXCLUDED.material,
         capacidad = EXCLUDED.capacidad, voltaje = EXCLUDED.voltaje, ancho_cm = EXCLUDED.ancho_cm, alto_cm = EXCLUDED.alto_cm,
         fondo_cm = EXCLUDED.fondo_cm, peso_kg = EXCLUDED.peso_kg, se_arma = EXCLUDED.se_arma,
         requiere_transporte = EXCLUDED.requiere_transporte, bultos = EXCLUDED.bultos, precio_minimo = EXCLUDED.precio_minimo,
         descuento_max_pct = EXCLUDED.descuento_max_pct, actualizado_en = now()`,
      [id, b.modelo, b.color, b.material, b.capacidad, b.voltaje, b.anchoCm, b.altoCm, b.fondoCm, b.pesoKg,
        b.seArma, b.requiereTransporte, b.bultos, b.precioMinimo, b.descuentoMaxPct]);
    return { id };
  });
}

import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { tieneModulo, uuidv7, combinaciones, nombreVariante, codigoVariante, prefijoDeModelo, esCode128B } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { ProductoSchema, guardar } from "./central-productos.js";

/**
 * Boutique: modelos con tallas y colores. Cada combinación es un producto normal (existencia, código de barras y precio propios, que
 * viaja a las sucursales como cualquier producto); el modelo las agrupa en la central. El nombre del producto lleva modelo, color y talla,
 * así la caja lo encuentra escribiéndolos, y el SKU es también su código de barras («SANDMIA-NEG-38»).
 */
const uuid = z.string().uuid();
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
const lista = z.array(z.string().trim().min(1).max(20)).max(40).default([]);
// Los precios de venta son múltiplos de 5 (igual que en Productos)
const a5 = (v: string) => (Math.round(Number(v) / 5) * 5).toFixed(2);

interface Plantilla { impuestoId: string; categoriaId: string | null; marca: string | null; precioIncluyeItbis: boolean; costo: string; precio: string }

async function crearVariantes(c: PoolClient, empresaId: string, usuarioId: string | null, modelo: { id: string; nombre: string; prefijo: string }, pl: Plantilla, tallas: string[], colores: string[]) {
  const sucursales = (await c.query<{ id: string }>("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo", [empresaId])).rows;
  const ya = new Set((await c.query<{ talla: string; color: string }>("SELECT talla, color FROM producto_variante WHERE modelo_id = $1", [modelo.id])).rows.map((r) => `${r.talla.toLowerCase()}|${r.color.toLowerCase()}`));
  let creadas = 0;
  for (const comb of combinaciones(tallas, colores)) {
    if (ya.has(`${comb.talla.toLowerCase()}|${comb.color.toLowerCase()}`)) continue;
    const sku = codigoVariante(modelo.prefijo, comb.color, comb.talla);
    if (!sku || !esCode128B(sku)) throw new ErrorNegocio(`No se pudo armar el código de ${comb.color} ${comb.talla}`);
    const id = uuidv7();
    const p = ProductoSchema.parse({
      sku, nombre: nombreVariante(modelo.nombre, comb.color, comb.talla), marca: pl.marca, categoriaId: pl.categoriaId, impuestoId: pl.impuestoId,
      precioIncluyeItbis: pl.precioIncluyeItbis, costoReferencia: pl.costo,
      presentaciones: [{ nombre: "Unidad", factor: "1", codigos: [sku], precios: Number(pl.precio) > 0 ? { "1": a5(pl.precio) } : {} }],
      sucursales: sucursales.map((s) => ({ sucursalId: s.id })),
    });
    await guardar(c, empresaId, usuarioId, id, p, true);
    await c.query("INSERT INTO producto_variante (producto_id, modelo_id, talla, color) VALUES ($1,$2,$3,$4)", [id, modelo.id, comb.talla, comb.color]);
    creadas++;
  }
  return creadas;
}

export async function rutasCentralBoutique(app: FastifyInstance) {
  app.addHook("preHandler", async (req) => {
    if (!req.url.startsWith("/central/boutique")) return;
    const r = (await pool.query<{ t: string; m: string[] }>("SELECT tipo_negocio AS t, modulos_extra AS m FROM empresas WHERE id = $1", [empresaDe(req)])).rows[0];
    if (!r || !tieneModulo("BOUTIQUE", r.t, r.m)) throw new ErrorNegocio("El módulo de boutique no está activado: se enciende en Datos de la empresa", 409);
  });

  app.get("/central/boutique/modelos", async (req) => {
    const f = z.object({ q: z.string().trim().max(60).optional(), temporada: z.string().trim().max(30).optional() }).parse(req.query);
    return (await pool.query(
      `SELECT m.id, m.nombre, m.marca, m.temporada, m.prefijo,
              (SELECT COUNT(*)::int FROM producto_variante v JOIN productos p ON p.id = v.producto_id WHERE v.modelo_id = m.id AND p.activo) AS variantes,
              COALESCE((SELECT SUM(e.cantidad) FROM producto_variante v JOIN existencias e ON e.producto_id = v.producto_id JOIN almacenes a ON a.id = e.almacen_id
                         JOIN sucursales s ON s.id = a.sucursal_id WHERE v.modelo_id = m.id AND s.empresa_id = $1 AND ($4::uuid[] IS NULL OR s.id = ANY($4::uuid[]))), 0)::text AS existencia,
              (SELECT pr.precio FROM producto_variante v JOIN presentaciones ps ON ps.producto_id = v.producto_id JOIN precios pr ON pr.presentacion_id = ps.id AND pr.sucursal_id IS NULL AND pr.activo
                WHERE v.modelo_id = m.id ORDER BY pr.lista_precio_id, ps.factor LIMIT 1)::text AS precio
         FROM modelos_prenda m
        WHERE m.empresa_id = $1 AND m.activo
          AND ($2::text IS NULL OR translate(lower(m.nombre || ' ' || COALESCE(m.marca,'')), 'áéíóúñ', 'aeioun') LIKE '%' || translate(lower($2), 'áéíóúñ', 'aeioun') || '%')
          AND ($3::text IS NULL OR m.temporada = $3)
        ORDER BY m.nombre LIMIT 300`, [empresaDe(req), f.q ?? null, f.temporada ?? null, sucursalesDe(req)])).rows;
  });

  /** El modelo con todas sus variantes y la existencia de cada una por sucursal */
  app.get("/central/boutique/modelos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const e = empresaDe(req);
    const m = (await pool.query("SELECT id, nombre, prefijo, marca, temporada FROM modelos_prenda WHERE id = $1 AND empresa_id = $2 AND activo", [id, e])).rows[0];
    if (!m) throw new ErrorNegocio("Modelo no encontrado", 404);
    const variantes = (await pool.query(
      `SELECT v.producto_id AS "productoId", p.sku, v.talla, v.color, p.activo, p.costo_promedio::text AS costo,
              (SELECT pr.precio FROM presentaciones ps JOIN precios pr ON pr.presentacion_id = ps.id AND pr.sucursal_id IS NULL AND pr.activo
                WHERE ps.producto_id = p.id ORDER BY pr.lista_precio_id, ps.factor LIMIT 1)::text AS precio,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('sucursalId', s.id, 'sucursal', s.nombre, 'cantidad', x.cant::text) ORDER BY s.nombre)
                          FROM (SELECT a.sucursal_id, SUM(ex.cantidad) AS cant FROM existencias ex JOIN almacenes a ON a.id = ex.almacen_id
                                 WHERE ex.producto_id = p.id GROUP BY a.sucursal_id) x JOIN sucursales s ON s.id = x.sucursal_id
                         WHERE s.empresa_id = $2 AND ($3::uuid[] IS NULL OR s.id = ANY($3::uuid[]))), '[]'::jsonb) AS existencias
         FROM producto_variante v JOIN productos p ON p.id = v.producto_id WHERE v.modelo_id = $1 AND p.activo ORDER BY v.color, v.talla`, [id, e, sucursalesDe(req)])).rows;
    return { ...m, variantes };
  });

  const Nuevo = z.object({
    nombre: z.string().trim().min(2).max(90), prefijo: z.string().trim().max(10).optional(), marca: z.string().trim().max(60).nullish(),
    temporada: z.string().trim().max(30).nullish(), categoriaId: uuid.nullish(), impuestoId: uuid, precioIncluyeItbis: z.boolean().default(true),
    costo: z.string().regex(/^\d+(\.\d{1,4})?$/, "Costo inválido").default("0"), precio: monto.default("0"), tallas: lista, colores: lista,
  });

  app.post("/central/boutique/modelos", async (req, rep) => {
    const b = Nuevo.parse(req.body);
    const e = empresaDe(req);
    const comb = combinaciones(b.tallas, b.colores);
    if (comb.length > 200) throw new ErrorNegocio("Son demasiadas combinaciones (máximo 200 a la vez)");
    const prefijo = (b.prefijo?.trim() ? b.prefijo : prefijoDeModelo(b.nombre)).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
    if (!prefijo) throw new ErrorNegocio("Escriba un código para el modelo (letras o números)");
    const out = await enTransaccion(async (c) => {
      const id = uuidv7();
      try {
        await c.query("INSERT INTO modelos_prenda (id, empresa_id, nombre, prefijo, marca, temporada) VALUES ($1,$2,$3,$4,$5,$6)", [id, e, b.nombre, prefijo, b.marca ?? null, b.temporada ?? null]);
      } catch (err: any) {
        if (err.code === "23505") throw new ErrorNegocio(`Ya existe un modelo llamado ${b.nombre}`, 409);
        throw err;
      }
      const creadas = await crearVariantes(c, e, usuarioDe(req), { id, nombre: b.nombre, prefijo }, { impuestoId: b.impuestoId, categoriaId: b.categoriaId ?? null, marca: b.marca ?? null, precioIncluyeItbis: b.precioIncluyeItbis, costo: b.costo, precio: b.precio }, b.tallas, b.colores);
      return { id, creadas };
    });
    rep.code(201);
    return out;
  });

  /** Agrega tallas o colores nuevos a un modelo que ya existe: solo se crean las combinaciones que faltan, con el precio y costo de las que ya hay */
  app.post("/central/boutique/modelos/:id/variantes", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ tallas: lista, colores: lista }).parse(req.body);
    const e = empresaDe(req);
    return enTransaccion(async (c) => {
      const m = (await c.query<{ id: string; nombre: string; prefijo: string }>("SELECT id, nombre, prefijo FROM modelos_prenda WHERE id = $1 AND empresa_id = $2 AND activo", [id, e])).rows[0];
      if (!m) throw new ErrorNegocio("Modelo no encontrado", 404);
      const t = (await c.query<{ impuesto_id: string; categoria_id: string | null; marca: string | null; precio_incluye_impuesto: boolean; costo: string; precio: string | null }>(
        `SELECT p.impuesto_id, p.categoria_id, p.marca, p.precio_incluye_impuesto, p.costo_promedio::text AS costo,
                (SELECT pr.precio FROM presentaciones ps JOIN precios pr ON pr.presentacion_id = ps.id AND pr.sucursal_id IS NULL AND pr.activo
                  WHERE ps.producto_id = p.id ORDER BY pr.lista_precio_id, ps.factor LIMIT 1)::text AS precio
           FROM producto_variante v JOIN productos p ON p.id = v.producto_id WHERE v.modelo_id = $1 ORDER BY p.activo DESC, p.sku LIMIT 1`, [id])).rows[0];
      if (!t) throw new ErrorNegocio("El modelo no tiene variantes de donde tomar el precio");
      const creadas = await crearVariantes(c, e, usuarioDe(req), m, { impuestoId: t.impuesto_id, categoriaId: t.categoria_id, marca: t.marca, precioIncluyeItbis: t.precio_incluye_impuesto, costo: t.costo, precio: t.precio ?? "0" }, b.tallas, b.colores);
      return { creadas };
    });
  });

  /** Nombre, marca y temporada del modelo (el nombre se cambia también en cada variante) */
  app.patch("/central/boutique/modelos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ nombre: z.string().trim().min(2).max(90).optional(), marca: z.string().trim().max(60).nullish(), temporada: z.string().trim().max(30).nullish() }).parse(req.body);
    const e = empresaDe(req);
    await enTransaccion(async (c) => {
      const m = (await c.query<{ nombre: string }>("SELECT nombre FROM modelos_prenda WHERE id = $1 AND empresa_id = $2 AND activo", [id, e])).rows[0];
      if (!m) throw new ErrorNegocio("Modelo no encontrado", 404);
      await c.query("UPDATE modelos_prenda SET nombre = COALESCE($2, nombre), marca = CASE WHEN $4 THEN $3 ELSE marca END, temporada = CASE WHEN $6 THEN $5 ELSE temporada END WHERE id = $1",
        [id, b.nombre ?? null, b.marca ?? null, b.marca !== undefined, b.temporada ?? null, b.temporada !== undefined]);
      const nuevo = b.nombre ?? m.nombre;
      const vs = (await c.query<{ producto_id: string; talla: string; color: string }>("SELECT producto_id, talla, color FROM producto_variante WHERE modelo_id = $1", [id])).rows;
      for (const v of vs) {
        await c.query("UPDATE productos SET nombre = $2, marca = CASE WHEN $4 THEN $3 ELSE marca END WHERE id = $1 AND empresa_id = $5",
          [v.producto_id, nombreVariante(nuevo, v.color, v.talla), b.marca ?? null, b.marca !== undefined, e]);
      }
    });
    return { ok: true };
  });

  /** Precio de venta y/o costo para todo el modelo a la vez */
  app.put("/central/boutique/modelos/:id/precio", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ precio: monto.optional(), costo: z.string().regex(/^\d+(\.\d{1,4})?$/).optional() }).parse(req.body);
    if (b.precio === undefined && b.costo === undefined) throw new ErrorNegocio("Indique el precio o el costo");
    const e = empresaDe(req);
    const u = usuarioDe(req);
    return enTransaccion(async (c) => {
      if (!(await c.query("SELECT 1 FROM modelos_prenda WHERE id = $1 AND empresa_id = $2 AND activo", [id, e])).rowCount) throw new ErrorNegocio("Modelo no encontrado", 404);
      const lp = (await c.query<{ id: string }>("SELECT id FROM listas_precio WHERE empresa_id = $1 AND nivel = 1", [e])).rows[0];
      const prods = (await c.query<{ producto_id: string; pres: string }>(
        `SELECT v.producto_id, (SELECT ps.id FROM presentaciones ps WHERE ps.producto_id = v.producto_id ORDER BY ps.es_principal DESC, ps.factor LIMIT 1) AS pres
           FROM producto_variante v JOIN productos p ON p.id = v.producto_id WHERE v.modelo_id = $1 AND p.activo`, [id])).rows;
      for (const x of prods) {
        if (b.costo !== undefined) {
          // Como al guardar un producto: el costo de referencia solo se cambia mientras no haya existencia
          await c.query("UPDATE productos SET costo_promedio = $2 WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM existencias WHERE producto_id = $1 AND cantidad <> 0)", [x.producto_id, b.costo]);
        }
        if (b.precio !== undefined && lp && x.pres) {
          const nuevo = a5(b.precio);
          const act = (await c.query<{ precio: string; activo: boolean }>("SELECT precio, activo FROM precios WHERE lista_precio_id = $1 AND presentacion_id = $2 AND sucursal_id IS NULL", [lp.id, x.pres])).rows[0];
          const anterior = act?.activo ? act.precio : null;
          if (anterior !== null && Number(anterior) === Number(nuevo)) continue;
          await c.query(
            `INSERT INTO precios (id, lista_precio_id, presentacion_id, precio, porcentaje, base) VALUES ($1,$2,$3,$4,NULL,'COSTO')
             ON CONFLICT (lista_precio_id, presentacion_id, COALESCE(sucursal_id, '00000000-0000-0000-0000-000000000000'))
             DO UPDATE SET precio = EXCLUDED.precio, porcentaje = NULL, base = 'COSTO', activo = true`, [uuidv7(), lp.id, x.pres, nuevo]);
          await c.query("INSERT INTO historial_precios (id, presentacion_id, lista_precio_id, precio_anterior, precio_nuevo, usuario_id) VALUES ($1,$2,$3,$4,$5,$6)",
            [uuidv7(), x.pres, lp.id, anterior, nuevo, u]);
        }
      }
      return { productos: prods.length };
    });
  });

  /** Sacar un modelo de circulación: sus variantes dejan de venderse (no se borra nada: ya pueden estar en ventas) */
  app.delete("/central/boutique/modelos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const e = empresaDe(req);
    await enTransaccion(async (c) => {
      const r = await c.query("UPDATE modelos_prenda SET activo = false WHERE id = $1 AND empresa_id = $2 AND activo", [id, e]);
      if (!r.rowCount) throw new ErrorNegocio("Modelo no encontrado", 404);
      await c.query("UPDATE productos SET activo = false WHERE empresa_id = $2 AND id IN (SELECT producto_id FROM producto_variante WHERE modelo_id = $1)", [id, e]);
    });
    return { ok: true };
  });

  /** Productos con existencia que llevan más de N días sin venderse, para liquidar */
  app.get("/central/boutique/sin-movimiento", async (req) => {
    const { dias } = z.object({ dias: z.coerce.number().int().min(15).max(720).default(90) }).parse(req.query);
    return (await pool.query(
      `SELECT m.id AS "modeloId", m.nombre AS modelo, m.temporada, SUM(x.cant)::text AS existencia,
              MAX(x.ultima)::date AS "ultimaVenta"
         FROM modelos_prenda m JOIN producto_variante v ON v.modelo_id = m.id
         JOIN LATERAL (SELECT COALESCE((SELECT SUM(ex.cantidad) FROM existencias ex JOIN almacenes a ON a.id = ex.almacen_id JOIN sucursales s ON s.id = a.sucursal_id
                                         WHERE ex.producto_id = v.producto_id AND s.empresa_id = $1 AND ($3::uuid[] IS NULL OR s.id = ANY($3::uuid[]))), 0) AS cant,
                              (SELECT MAX(ve.creado_en) FROM venta_items vi JOIN ventas ve ON ve.id = vi.venta_id JOIN presentaciones ps ON ps.id = vi.presentacion_id
                                WHERE ps.producto_id = v.producto_id) AS ultima) x ON TRUE
        WHERE m.empresa_id = $1 AND m.activo
        GROUP BY m.id HAVING SUM(x.cant) > 0 AND (MAX(x.ultima) IS NULL OR MAX(x.ultima) < now() - make_interval(days => $2::int))
        ORDER BY MAX(x.ultima) NULLS FIRST, m.nombre LIMIT 200`, [empresaDe(req), dias, sucursalesDe(req)])).rows;
  });
}

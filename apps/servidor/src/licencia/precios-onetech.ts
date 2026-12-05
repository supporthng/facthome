import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";

/**
 * Onetech es la matriz de planes y precios. El portal de FactHome baja de ahí (GET /api/precios) la tabla de ediciones y niveles
 * y la guarda como respaldo. Los planes «nivel-basico / nivel-pro / nivel-empresarial» (los que usa la venta de Onetech para crear
 * la licencia) se mantienen al día con ese precio y su límite de cajas. Si Onetech no responde se usa la última copia buena.
 */
const URL_PRECIOS = () => process.env.ONETECH_PRECIOS_URL?.trim() || "https://www.onetechrd.com/api/precios";
const URL_DESGLOSE = () => URL_PRECIOS().replace(/\/api\/precios\/?$/, "/api/desglose");

/** Edición de la propuesta (portal) → edición de Onetech. Las que no están aquí todavía no tienen precio en Onetech. */
const EDICION_ONETECH: Record<string, string> = { ESTANDAR: "base", FARMACIA: "farmacia", MUEBLERIA: "muebleria", BAR_RESTAURANTE: "bar-restaurante", AUTOLAVADO: "auto-detailing" };

export interface LineaInversion { concepto: string; detalle: string; monto: number }
export interface Inversion { producto: string; plan: string; periodo: string; lineas: LineaInversion[]; subtotal: number; itbis: number; total: number; totalUsd: number; licencias: number; sucursales: number }

/** El desglose de precios de Onetech para una propuesta: cada línea con su monto y su porqué. */
export async function desgloseOnetech(edicionPropuesta: string, p: { nivel: string; periodo: "mensual" | "anual" | "unico"; sucursales: number; licencias: number }): Promise<Inversion> {
  const edicion = EDICION_ONETECH[edicionPropuesta];
  if (!edicion) throw new ErrorNegocio("Esa edición todavía no tiene precio en Onetech: cree la propuesta sin cotización", 400);
  const u = new URL(URL_DESGLOSE());
  u.search = new URLSearchParams({ producto: "facthome", edicion, nivel: p.nivel, periodo: p.periodo, sucursales: String(p.sucursales), licencias: String(p.licencias) }).toString();
  let r: Response;
  try { r = await fetch(u, { signal: AbortSignal.timeout(10_000), headers: { Accept: "application/json" } }); }
  catch (e) { throw new ErrorNegocio(`No se pudo consultar a Onetech: ${(e as Error).message}`, 502); }
  if (!r.ok) throw new ErrorNegocio(`Onetech no pudo calcular el precio (${r.status})`, 502);
  const d = z.object({
    producto: z.string(), plan: z.string(), periodo: z.string(), subtotal: z.number(), itbis: z.number(), total: z.number(), totalUsd: z.number(),
    lineas: z.array(z.object({ concepto: z.string(), detalle: z.string(), monto: z.number() })),
  }).parse(await r.json());
  return { ...d, licencias: p.licencias, sucursales: p.sucursales };
}
const VIGENCIA_MS = 6 * 3600e3;

const Periodos = z.object({ mensual: z.number().nullable(), anual: z.number().nullable(), unico: z.number().nullable() });
const Nivel = z.object({ id: z.string(), nombre: z.string(), incluye: z.string(), precios: Periodos });
const Respuesta = z.object({
  moneda: z.literal("DOP"), tasa: z.number().positive(), soporteAnual: z.number().nullable().optional(),
  productos: z.object({
    facthome: z.object({
      nombre: z.string(),
      ediciones: z.array(z.object({ id: z.string(), nombre: z.string(), precios: Periodos, niveles: z.array(Nivel).nullable() })).min(1),
    }),
  }).passthrough(),
}).passthrough();
export type PreciosOnetech = z.infer<typeof Respuesta>;

/** «1 caja por sucursal…» → 1; «Hasta 3 cajas…» → 3; «Cajas sin límite…» → null */
export const cajasDeNivel = (incluye: string): number | null => {
  const m = /(\d+)\s+cajas?/i.exec(incluye);
  return m ? Number(m[1]) : null;
};

export async function sincronizarPrecios(): Promise<{ planes: number; sincronizadoEn: string }> {
  let datos: PreciosOnetech;
  try {
    const r = await fetch(URL_PRECIOS(), { signal: AbortSignal.timeout(10_000), headers: { Accept: "application/json" } });
    if (!r.ok) throw new Error(`Onetech respondió ${r.status}`);
    datos = Respuesta.parse(await r.json());
  } catch (e) {
    const msg = e instanceof z.ZodError ? "Onetech mandó precios con un formato que no se reconoce" : (e as Error).message;
    await pool.query(
      `INSERT INTO portal_precios_onetech (id, datos, ultimo_error, sincronizado_en) VALUES (1, '{}'::jsonb, $1, to_timestamp(0))
       ON CONFLICT (id) DO UPDATE SET ultimo_error = EXCLUDED.ultimo_error`, [msg]);
    throw new ErrorNegocio(`No se pudieron bajar los precios de Onetech: ${msg}`, 502);
  }
  // Precio por sucursal de la edición base (la que usa la venta de Onetech cuando no hay otra edición), por nivel
  const base = datos.productos.facthome.ediciones.find((e) => e.id === "base") ?? datos.productos.facthome.ediciones[0];
  let planes = 0;
  for (const [i, n] of (base.niveles ?? []).entries()) {
    if (n.precios.mensual == null) continue;
    const codigo = `nivel-${n.id}`;
    if (!/^[a-z0-9-]{2,30}$/.test(codigo)) continue;
    await pool.query(
      `INSERT INTO portal_planes (id, codigo, nombre, descripcion, precio_sucursal, periodo, sucursales_incluidas, activo, orden, cajas_por_sucursal)
       VALUES ($1,$2,$3,$4,$5,'MENSUAL',1,TRUE,$6,$7)
       ON CONFLICT (codigo) DO UPDATE SET nombre = EXCLUDED.nombre, descripcion = EXCLUDED.descripcion, precio_sucursal = EXCLUDED.precio_sucursal,
         periodo = 'MENSUAL', cajas_por_sucursal = EXCLUDED.cajas_por_sucursal`,
      [uuidv7(), codigo, `Onetech ${n.nombre}`, n.incluye, n.precios.mensual, 100 + i, cajasDeNivel(n.incluye)]);
    planes++;
  }
  const r = await pool.query<{ t: string }>(
    `INSERT INTO portal_precios_onetech (id, datos, sincronizado_en, ultimo_error) VALUES (1, $1::jsonb, now(), NULL)
     ON CONFLICT (id) DO UPDATE SET datos = EXCLUDED.datos, sincronizado_en = now(), ultimo_error = NULL RETURNING sincronizado_en::text AS t`, [JSON.stringify(datos)]);
  return { planes, sincronizadoEn: r.rows[0].t };
}

/** La última copia de los precios de Onetech. Si es vieja (más de 6 h) o no existe, intenta bajarla; si no se puede, devuelve la que haya. */
export async function preciosOnetech(): Promise<{ datos: PreciosOnetech; sincronizadoEn: string; ultimoError: string | null } | null> {
  const leer = async () => (await pool.query<{ datos: PreciosOnetech; t: string; edad: number; e: string | null }>(
    `SELECT datos, sincronizado_en::text AS t, extract(epoch FROM now() - sincronizado_en)::float * 1000 AS edad, ultimo_error AS e FROM portal_precios_onetech WHERE id = 1`)).rows[0];
  let f = await leer();
  if (!f || f.edad > VIGENCIA_MS) {
    try { await sincronizarPrecios(); f = await leer(); } catch { f = await leer(); }
  }
  if (!f || !f.datos || !(f.datos as { productos?: unknown }).productos) return null;
  return { datos: f.datos, sincronizadoEn: f.t, ultimoError: f.e };
}

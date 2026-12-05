/**
 * Boutique (módulo BOUTIQUE): ropa, zapatos, carteras y accesorios con tallas y colores.
 * Cada combinación talla/color es un producto normal (con su existencia, su código de barras y su precio), agrupado bajo un MODELO.
 * El nombre del producto lleva el modelo, el color y la talla («Sandalia Mía Negro 38»): así la caja lo encuentra escribiéndolos.
 */
export const JUEGOS_TALLAS = [
  { id: "ROPA", nombre: "Ropa (XS a XXL)", tallas: ["XS", "S", "M", "L", "XL", "XXL"] },
  { id: "ROPA_NUM", nombre: "Ropa numérica", tallas: ["2", "4", "6", "8", "10", "12", "14", "16"] },
  { id: "CALZADO_DAMA", nombre: "Calzado dama", tallas: ["35", "36", "37", "38", "39", "40", "41"] },
  { id: "CALZADO_CABALLERO", nombre: "Calzado caballero", tallas: ["39", "40", "41", "42", "43", "44", "45"] },
  { id: "CALZADO_NINO", nombre: "Calzado niño", tallas: ["20", "22", "24", "26", "28", "30", "32", "34"] },
  { id: "UNICA", nombre: "Talla única (carteras, accesorios)", tallas: [] },
] as const;

const sinAcentos = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Letras del color para el código: «Negro» → NEG, «Azul marino» → AZM */
export function siglaColor(color: string): string {
  const palabras = sinAcentos(color).toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (!palabras.length) return "";
  if (palabras.length === 1) return palabras[0]!.slice(0, 3);
  return (palabras[0]!.slice(0, 2) + palabras[1]!.slice(0, 1)).slice(0, 3);
}

/** Nombre del producto de una variante: «Sandalia Mía Negro 38» (si no hay color o talla, se omite) */
export function nombreVariante(modelo: string, color: string, talla: string): string {
  return [modelo.trim(), color.trim(), talla.trim()].filter(Boolean).join(" ").slice(0, 120);
}

/** Código (SKU y código de barras) de una variante: «SAND-NEG-38». El prefijo sale del modelo si no se da. */
export function codigoVariante(prefijo: string, color: string, talla: string): string {
  const p = sinAcentos(prefijo).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);
  const t = sinAcentos(talla).toUpperCase().replace(/[^A-Z0-9.]/g, "");
  return [p, siglaColor(color), t].filter(Boolean).join("-").slice(0, 30);
}

/** Prefijo por omisión: las primeras letras del modelo («Sandalia Mía» → SANDMIA) */
export function prefijoDeModelo(modelo: string): string {
  const palabras = sinAcentos(modelo).toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (!palabras.length) return "MOD";
  return palabras.length === 1 ? palabras[0]!.slice(0, 6) : palabras.map((w) => w.slice(0, 4)).join("").slice(0, 8);
}

export interface Combinacion { talla: string; color: string }

/** Todas las combinaciones talla × color (sin repetir; si no hay tallas o colores, solo se usa el otro eje) */
export function combinaciones(tallas: string[], colores: string[]): Combinacion[] {
  const limpiar = (l: string[]) => [...new Map(l.map((x) => x.trim()).filter(Boolean).map((x) => [x.toLowerCase(), x] as [string, string])).values()];
  const ts = limpiar(tallas), cs = limpiar(colores);
  const T = ts.length ? ts : [""], C = cs.length ? cs : [""];
  const out: Combinacion[] = [];
  for (const color of C) for (const talla of T) out.push({ talla, color });
  return out;
}

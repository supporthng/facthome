/**
 * Código de barras Code 128 (juego B: letras, números y signos) para las etiquetas. Cada símbolo son 6 barras y espacios que suman 11 módulos
 * (la parada, 13). Devuelve las anchuras de las barras en módulos, empezando por una barra negra.
 */
const PATRONES = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213","221312","231212","112232","122132","122231","113222",
  "123122","123221","223211","221132","221231","213212","223112","312131","311222","321122","321221","312212","322112","322211","212123","212321",
  "232121","111323","131123","131321","112313","132113","132311","211313","231113","231311","112133","112331","132131","113123","113321","133121",
  "313121","211331","231131","213113","213311","213131","311123","311321","331121","312113","312311","332111","314111","221411","431111","111224",
  "111422","121124","121421","141122","141221","112214","112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141","214121","412121","111143","111341","131141","114113",
  "114311","411113","411311","113141","114131","311141","411131","211412","211214","211232","2331112",
];
export const PATRONES_128 = PATRONES;
const INICIO_B = 104, PARADA = 106;

/** Los caracteres que admite el juego B (ASCII 32 a 126) */
export const esCode128B = (t: string) => t.length > 0 && [...t].every((c) => c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126);

export function simbolosCode128(texto: string): number[] {
  if (!esCode128B(texto)) throw new Error("El código solo puede llevar letras, números y signos");
  const valores = [...texto].map((c) => c.charCodeAt(0) - 32);
  let suma = INICIO_B;
  valores.forEach((v, i) => { suma += v * (i + 1); });
  return [INICIO_B, ...valores, suma % 103, PARADA];
}

/** Anchuras (en módulos) de barra, espacio, barra… del código completo */
export function anchurasCode128(texto: string): number[] {
  return simbolosCode128(texto).flatMap((s) => [...PATRONES[s]!].map(Number));
}

/** SVG del código de barras: `modulo` es el ancho de la barra más fina en px y `alto` la altura de las barras */
export function svgCode128(texto: string, modulo = 2, alto = 40): string {
  const anchuras = anchurasCode128(texto);
  const silencio = 10 * modulo;
  let x = silencio;
  let barras = "";
  anchuras.forEach((w, i) => {
    if (i % 2 === 0) barras += `<rect x="${x}" y="0" width="${w * modulo}" height="${alto}"/>`;
    x += w * modulo;
  });
  const ancho = x + silencio;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" fill="#000" shape-rendering="crispEdges">${barras}</svg>`;
}

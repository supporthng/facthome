import type { TipoNegocio } from "./tipo-negocio.js";

/**
 * FactHome a secas es el producto base (los clientes que ya lo tienen siguen así). FactHome Comercio es su edición con nombre propio para abarrotes, minimarkets, supermercados y licorerías. Las EDICIONES son derivados
 * para negocios con un funcionamiento propio (hoy mueblería; después, departamentos). Es UN solo producto y UN
 * solo instalador: la edición es el nombre comercial que el proveedor le da a cada cliente en el portal (y viaja en su licencia). Al activar, fija el tipo de negocio inicial
 * de la empresa; el cliente lo puede cambiar después en Datos de la empresa.
 */
export const EDICIONES = [
  { id: "COMERCIO", nombre: "FactHome Comercio", slug: "comercio", tipoNegocio: "TIENDA", lema: "Punto de venta e inventario para minimarkets, colmados, licorerías y supermercados, con ofertas, precios por nivel y facturación electrónica" },
  { id: "MUEBLERIA", nombre: "FactHome Mueblería", slug: "muebleria", tipoNegocio: "MUEBLERIA", lema: "Venta a plazos, cobranza y entregas para mueblerías y tiendas de electrodomésticos" },
] as const satisfies readonly { id: string; nombre: string; slug: string; tipoNegocio: TipoNegocio; lema: string }[];

export type EdicionId = (typeof EDICIONES)[number]["id"];
export const IDS_EDICION = EDICIONES.map((e) => e.id) as [EdicionId, ...EdicionId[]];

/** La edición con ese id (la edición estándar «FactHome» no tiene: devuelve undefined). */
export const edicionPorId = (id: string | null | undefined) =>
  EDICIONES.find((e) => e.id === id);
/** Nombre comercial para mostrar: «FactHome Mueblería», o «FactHome» si no hay edición. */
export const nombreEdicion = (id: string | null | undefined) => edicionPorId(id)?.nombre ?? "FactHome";

/** Título de la ventana de la administración según el tipo de negocio: «FactHome Mueblería»…; la tienda es FactHome a secas. */
const TITULO_POR_TIPO: Record<string, string> = {
  MUEBLERIA: "FactHome Mueblería",
};
export const tituloPorTipo = (tipo: string | null | undefined) => TITULO_POR_TIPO[tipo ?? ""] ?? "FactHome";

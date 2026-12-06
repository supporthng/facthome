/**
 * Tipo de negocio de la empresa. TIENDA es la tienda general (supermercado, ferretería, ropa…); MUEBLERIA (muebles y
 * electrodomésticos) activa la venta a plazos con inicial, apartados y entregas.
 */
export const TIPOS_NEGOCIO = ["TIENDA", "MUEBLERIA"] as const;
export type TipoNegocio = (typeof TIPOS_NEGOCIO)[number];

/** ¿Es una mueblería / tienda de electrodomésticos (venta a plazos, apartados, entregas)? */
export const esMuebleria = (tipo: string | null | undefined) => tipo === "MUEBLERIA";

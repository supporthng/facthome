/**
 * Módulos que una empresa enciende además de los de su tipo de negocio: SALON (peluquería, barbería, uñas o spa: servicios
 * con estilista, citas y turnos) y BOUTIQUE (ropa, zapatos y accesorios con talla y color). Sin extras, todo funciona como siempre.
 */
export const MODULOS_EMPRESA = ["SALON", "BOUTIQUE"] as const;
export type ModuloEmpresa = (typeof MODULOS_EMPRESA)[number];

/** Módulos que trae cada tipo de negocio por defecto (hoy ninguno: todos se encienden aparte). */
const DEL_TIPO: Readonly<Record<string, readonly ModuloEmpresa[]>> = {};

/** Los módulos activos de la empresa: los de su tipo más los que encendió. Ignora lo desconocido. */
export const modulosDeEmpresa = (tipo: string | null | undefined, extras?: readonly string[] | null): ModuloEmpresa[] => {
  const activos = new Set<ModuloEmpresa>(tipo ? DEL_TIPO[tipo] ?? [] : []);
  for (const m of extras ?? []) if ((MODULOS_EMPRESA as readonly string[]).includes(m)) activos.add(m as ModuloEmpresa);
  return [...activos];
};

export const tieneModulo = (modulo: ModuloEmpresa, tipo: string | null | undefined, extras?: readonly string[] | null) =>
  modulosDeEmpresa(tipo, extras).includes(modulo);

/** Variantes de precio de un servicio de SALON: «Único» (barbería, uñas…) o por largo del cabello. */
export const VARIANTES_SERVICIO = [
  { id: "UNICO", nombre: "Único" },
  { id: "CORTO", nombre: "Cabello corto" },
  { id: "MEDIO", nombre: "Cabello medio" },
  { id: "LARGO", nombre: "Cabello largo" },
] as const;
export type VarianteServicio = (typeof VARIANTES_SERVICIO)[number]["id"];

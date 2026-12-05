import type { TipoNegocio } from "./tipo-negocio.js";
import type { ModuloEmpresa } from "./modulos-empresa.js";

/**
 * FactHome a secas es el producto base (los clientes que ya lo tienen siguen así). FactHome Comercio es su edición con nombre propio para abarrotes, minimarkets, supermercados y licorerías. Las EDICIONES son derivados
 * para negocios con un funcionamiento propio (hoy mueblería y bar/restaurante; después los que vengan). Es UN solo producto y UN
 * solo instalador: la edición es el nombre comercial que el proveedor le da a cada cliente en el portal (y viaja en su licencia). Al activar, fija el tipo de negocio inicial
 * de la empresa; el cliente lo puede cambiar después en Datos de la empresa.
 */
export const EDICIONES = [
  { id: "COMERCIO", nombre: "FactHome Comercio", slug: "comercio", tipoNegocio: "TIENDA", lema: "Punto de venta e inventario para minimarkets, colmados, licorerías y supermercados, con ofertas, precios por nivel y facturación electrónica" },
  { id: "MUEBLERIA", nombre: "FactHome Mueblería", slug: "muebleria", tipoNegocio: "MUEBLERIA", lema: "Venta a plazos, cobranza y entregas para mueblerías y tiendas de electrodomésticos" },
  { id: "FARMACIA", nombre: "FactHome Farmacia", slug: "farmacia", tipoNegocio: "FARMACIA", lema: "Ubicación en tramería, vencimientos con aviso y venta con receta para farmacias y droguerías" },
  { id: "BAR_RESTAURANTE", nombre: "FactHome Bar y Restaurante", slug: "bar-restaurante", tipoNegocio: "RESTAURANTE", lema: "Mesas, comandas, cuentas abiertas y propina para bares, restaurantes y discotecas" },
  { id: "AUTOLAVADO", nombre: "FactHome Auto Detailing", slug: "auto-detailing", tipoNegocio: "TIENDA", modulos: ["LAVADO"], lema: "Recepción de vehículos, órdenes de lavado, bahías y comisión por lavado para autolavados y auto detailing" },
  { id: "PELUQUERIA", nombre: "FactHome Peluquería", slug: "peluqueria", tipoNegocio: "TIENDA", modulos: ["SALON"], lema: "Citas por estilista, servicios con comisión y venta de productos para peluquerías, salones de belleza, uñas y spa" },
  { id: "BARBERIA", nombre: "FactHome Barbería", slug: "barberia", tipoNegocio: "TIENDA", modulos: ["SALON"], lema: "Turnos sin cita, citas por barbero y comisión por servicio para barberías" },
  { id: "GOMERA", nombre: "FactHome Gomera", slug: "gomera", tipoNegocio: "TIENDA", modulos: ["GOMERA", "LAVADO"], lema: "Neumáticos nuevos y usados por medida, DOT y ubicación, con servicios de reparación por tipo de vehículo, para gomeras y casas de neumáticos con sucursales" },
  { id: "BOUTIQUE", nombre: "FactHome Boutique", slug: "boutique", tipoNegocio: "TIENDA", modulos: ["BOUTIQUE"], lema: "Ropa, zapatos, carteras y accesorios por modelo, talla y color, con etiquetas de código de barras y existencias por sucursal" },
] as const satisfies readonly { id: string; nombre: string; slug: string; tipoNegocio: TipoNegocio; lema: string; /** módulos que la edición enciende además de los de su tipo */ modulos?: readonly ModuloEmpresa[] }[];

export type EdicionId = (typeof EDICIONES)[number]["id"];
export const IDS_EDICION = EDICIONES.map((e) => e.id) as [EdicionId, ...EdicionId[]];

/** La edición con ese id (la edición estándar «FactHome» no tiene: devuelve undefined). */
export const edicionPorId = (id: string | null | undefined) =>
  EDICIONES.find((e) => e.id === id) as ((typeof EDICIONES)[number] & { modulos?: readonly ModuloEmpresa[] }) | undefined;
/** Nombre comercial para mostrar: «FactHome Mueblería», o «FactHome» si no hay edición. */
export const nombreEdicion = (id: string | null | undefined) => edicionPorId(id)?.nombre ?? "FactHome";

/** Título de la ventana de la administración según el tipo de negocio: «FactHome Farmacia», «FactHome Mueblería»…; la tienda es FactHome a secas. */
const TITULO_POR_TIPO: Record<string, string> = {
  MUEBLERIA: "FactHome Mueblería", FARMACIA: "FactHome Farmacia", RESTAURANTE: "FactHome Restaurante", BAR: "FactHome Bar",
  DISCOTECA: "FactHome Discoteca", COMIDA_RAPIDA: "FactHome Comida rápida",
};
export const tituloPorTipo = (tipo: string | null | undefined) => TITULO_POR_TIPO[tipo ?? ""] ?? "FactHome";

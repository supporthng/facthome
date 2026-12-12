/**
 * Plan básico y módulos que se venden aparte.
 *
 * FactHome completo trae todo. El plan BÁSICO es para la mueblería pequeña (una sucursal): vender al contado, a
 * crédito y con financiamiento (contrato, inicial y cuotas), cobrar cuotas en la caja, inventario y compras, entregas,
 * lo fiscal (e-CF, NCF, 606/607/608) y los reportes. Lo demás son MÓDULOS que se agregan uno por uno.
 *
 * La licencia lo dice en su lista de módulos:
 *   - sin "BASICO" (las licencias de siempre, lista vacía) → sistema completo, no se esconde nada;
 *   - con "BASICO" → solo lo básico, más los módulos extra que también estén en la lista (p. ej. ["BASICO", "CRM"]).
 * En el plan básico, la administración esconde las pantallas de los módulos que no tiene y el servidor rechaza sus rutas.
 */
export const PLAN_BASICO = "BASICO";

export interface ModuloExtra {
  id: string;
  nombre: string;
  /** Una línea para el portal y la pantalla de Licencia */
  descripcion: string;
  /** Pantallas de la administración (id del menú) que trae */
  secciones: readonly string[];
  /** Rutas del servidor que trae (solo las de la administración, /central/…) */
  rutas: readonly RegExp[];
}

export const MODULOS_EXTRA: readonly ModuloExtra[] = [
  {
    id: "COBRANZA", nombre: "Cobranza en ruta",
    descripcion: "Centro de cobranzas, rutas de cobro y la aplicación del cobrador en la calle",
    secciones: ["centro-cobranzas", "cobranza", "rutas-cobro"],
    rutas: [/^\/central\/(cobranza|cobrador)(\/|$)/],
  },
  {
    id: "CREDITO", nombre: "Crédito avanzado",
    descripcion: "Recordatorios de cuotas por correo y WhatsApp, y registro de contratos (Ley 483)",
    secciones: ["recordatorios-cuotas", "registro-contratos"],
    rutas: [/^\/central\/cxc\/(recordatorios|registros)(\/|$)/],
  },
  {
    id: "CRM", nombre: "CRM",
    descripcion: "Interesados, seguimiento y campañas",
    secciones: ["interesados", "campanas"],
    rutas: [/^\/central\/crm(\/|$)/],
  },
  {
    id: "VENTAS", nombre: "Ventas avanzadas",
    descripcion: "Pedidos de clientes, comisiones y ventas por vendedor",
    secciones: ["pedidos", "comisiones", "ventas-vendedor"],
    rutas: [/^\/central\/(pedidos|pedidos-sucursal|comisiones)(\/|$)/],
  },
  {
    id: "INVENTARIO", nombre: "Inventario avanzado",
    descripcion: "Órdenes de compra, traspasos entre sucursales, ubicaciones, conteos físicos, piezas de exhibición y verificador de precios",
    secciones: ["ordenes-compra", "traspasos", "ubicaciones", "conteos", "piezas-exhibicion", "verificador"],
    rutas: [/^\/central\/(ordenes-compra|traspasos|traspasos-resumen|ubicaciones|conteos|verificador)(\/|$)/, /^\/central\/precios\/exhibicion(\/|$)/],
  },
  {
    id: "POSVENTA", nombre: "Servicio técnico",
    descripcion: "Órdenes de servicio técnico y reparaciones en garantía",
    secciones: ["servicio"],
    rutas: [/^\/central\/servicio(\/|$)/],
  },
  {
    id: "FINANZAS", nombre: "Finanzas y bancos",
    descripcion: "Cuentas por pagar, bancos, conciliación bancaria y caja chica",
    secciones: ["cxp", "bancos", "conciliacion", "caja-chica"],
    rutas: [/^\/central\/(cxp|bancos|caja-chica)(\/|$)/],
  },
  {
    id: "CONTABILIDAD", nombre: "Contabilidad",
    descripcion: "Catálogo de cuentas, asientos automáticos, libros, balanza y estados financieros",
    secciones: ["catalogo-cuentas", "libro-diario", "libro-mayor", "balanza", "estado-resultados", "balance-general", "asientos-automaticos"],
    rutas: [/^\/central\/contabilidad(\/|$)/],
  },
  {
    id: "NOMINA", nombre: "Recursos humanos y nómina",
    descripcion: "Empleados, nómina con TSS e ISR, y vacaciones",
    secciones: ["empleados", "nomina", "vacaciones"],
    rutas: [/^\/central\/nomina(\/|$)/],
  },
];

/** Lo que trae el plan básico, para el portal y la página de planes */
export const INCLUYE_BASICO: readonly string[] = [
  "Venta al contado, a crédito y con financiamiento (contrato, inicial y cuotas)",
  "Planes de financiamiento, tabla de amortización, mora y estado de cuenta",
  "Caja de cobros: cuotas, abonos, apartados y pago mixto",
  "Clientes con límite de crédito y padrón de la DGII",
  "Cotizaciones, borradores y ventas enviadas a caja",
  "Productos, colecciones (juegos de comedor, habitación), series y garantía",
  "Existencias, compras, ajustes, kardex y precios",
  "Entregas a domicilio con sus choferes",
  "Facturación electrónica (e-CF), NCF serie B, 606, 607 y 608",
  "Cierres de caja, retiros y gastos",
  "Reportes y estadísticas",
];

const porId = new Map(MODULOS_EXTRA.map((m) => [m.id, m]));
const porSeccion = new Map(MODULOS_EXTRA.flatMap((m) => m.secciones.map((s) => [s, m] as const)));

export const esPlanBasico = (modulos: readonly string[] | null | undefined) => !!modulos?.includes(PLAN_BASICO);
export const moduloExtra = (id: string) => porId.get(id);

/** ¿La licencia trae esa pantalla? Fuera del plan básico, todo. */
export const seccionLicenciada = (seccion: string, modulos: readonly string[] | null | undefined): boolean => {
  if (!esPlanBasico(modulos)) return true;
  const m = porSeccion.get(seccion);
  return !m || modulos!.includes(m.id);
};

/** Módulo que le falta a la licencia para esa ruta (null = la puede usar) */
export const moduloQueFalta = (ruta: string, modulos: readonly string[] | null | undefined): ModuloExtra | null => {
  if (!esPlanBasico(modulos)) return null;
  const m = MODULOS_EXTRA.find((x) => x.rutas.some((r) => r.test(ruta)));
  return m && !modulos!.includes(m.id) ? m : null;
};

/** Módulos extra que la licencia NO trae (para ofrecerlos en la pantalla de Licencia) */
export const modulosNoIncluidos = (modulos: readonly string[] | null | undefined): ModuloExtra[] =>
  esPlanBasico(modulos) ? MODULOS_EXTRA.filter((m) => !modulos!.includes(m.id)) : [];

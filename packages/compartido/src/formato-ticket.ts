/**
 * Formato de impresión del ticket: lo diseña el administrador (Cajas y equipos › Formatos de impresión)
 * y lo usan la caja al imprimir y la vista previa de la administración.
 */
export interface FormatoTicket {
  /**
   * 58 y 80 = rollo térmico (mm); mediacarta = 5½ × 8½ in (vertical); mediacartah = 8½ × 5½ in acostada, en la mitad de arriba de una hoja carta (así sale derecha en cualquier impresora); carta = 8½ × 11 in (impresora de hojas, por el driver de Windows);
   * matricial = papel continuo de 9½ × 11 in y matricialmedia = continuo de 9½ × 5½ in (impresora de matriz de puntos, p. ej. Epson LX-350).
   */
  papel: "58" | "80" | "mediacarta" | "mediacartah" | "carta" | "matricial" | "matricialmedia";
  letra: "pequena" | "normal" | "grande";
  logoTamano: "pequeno" | "mediano" | "grande";
  mostrarRnc: boolean;
  mostrarSucursal: boolean;
  mostrarDireccion: boolean;
  mostrarTelefono: boolean;
  /** Líneas libres bajo el nombre (web, Instagram, horario…), una por renglón */
  encabezadoExtra: string;
  mostrarCajero: boolean;
  mostrarCliente: boolean;
  mostrarAhorro: boolean;
  mostrarQr: boolean;
  pie: string;
  /** Texto adicional al final (garantía, horario…) */
  pieExtra: string;
  /** Política de cambios y devoluciones: sale al final de las facturas si está encendida */
  mostrarPolitica: boolean;
  politica: string;
}

/** Política de cambios y devoluciones de fábrica (mueblería). Cada tienda la ajusta a la suya y la revisa con su abogado. */
export const POLITICA_DEVOLUCIONES_BASE = `POLÍTICA DE CAMBIOS Y DEVOLUCIONES
1. Revise su mercancía al recibirla. Daños de transporte o piezas faltantes se reportan dentro de las 48 horas de la entrega.
2. Cambios dentro de los 7 días de la compra, con esta factura, la mercancía sin uso, en su empaque y con todas sus piezas.
3. No se aceptan cambios ni devoluciones de colchones usados, piezas hechas o modificadas a pedido, ni artículos de exhibición o liquidación.
4. Los electrodomésticos tienen la garantía indicada en esta factura; no cubre mal uso, golpes, variaciones de voltaje ni reparaciones de terceros.
5. Las devoluciones aprobadas se reembolsan por la misma vía de pago o con nota de crédito. El flete y el armado no se reembolsan.
6. En las ventas a plazos, la mercancía es de la tienda hasta el pago total (venta condicional, Ley 483).`;

export const FORMATO_TICKET_BASE: FormatoTicket = {
  papel: "80", letra: "normal", logoTamano: "mediano",
  mostrarRnc: true, mostrarSucursal: true, mostrarDireccion: true, mostrarTelefono: true, encabezadoExtra: "",
  mostrarCajero: true, mostrarCliente: true, mostrarAhorro: true, mostrarQr: true,
  pie: "¡Gracias por su compra!", pieExtra: "",
  mostrarPolitica: false, politica: POLITICA_DEVOLUCIONES_BASE,
};

export const formatoTicket = (guardado?: Partial<FormatoTicket> | null): FormatoTicket => ({ ...FORMATO_TICKET_BASE, ...(guardado ?? {}) });

export const PAPELES_TICKET: { id: FormatoTicket["papel"]; nombre: string; hoja: boolean }[] = [
  { id: "80", nombre: "Rollo de 80 mm (el más común)", hoja: false },
  { id: "58", nombre: "Rollo de 58 mm", hoja: false },
  { id: "mediacarta", nombre: "Media carta vertical (5½ × 8½ pulg.)", hoja: true },
  { id: "mediacartah", nombre: "Media carta acostada (8½ × 5½ pulg., mitad de una hoja carta)", hoja: true },
  { id: "carta", nombre: "Carta (8½ × 11 pulg.)", hoja: true },
  { id: "matricial", nombre: "Matricial: papel continuo 9½ × 11 pulg. (Epson LX)", hoja: true },
  { id: "matricialmedia", nombre: "Matricial: media página continua 9½ × 5½ pulg. (Epson LX)", hoja: true },
];

/** Hojas (media carta y carta) frente a rollos térmicos. */
export const esHoja = (f: Pick<FormatoTicket, "papel">) => f.papel === "carta" || f.papel === "mediacarta" || f.papel === "mediacartah" || esMatricial(f);
/** Impresora de matriz de puntos con papel continuo (tractor): 80 columnas, unas 8 pulgadas de ancho imprimible. */
export const esMatricial = (f: Pick<FormatoTicket, "papel">) => f.papel === "matricial" || f.papel === "matricialmedia";

/** Tamaño de página para CSS @page y su margen: el rollo no tiene largo fijo; las hojas son de tamaño exacto. */
export function paginaTicket(f: Pick<FormatoTicket, "papel">): { size: string; margen: string; corteMm?: number } {
  if (f.papel === "carta") return { size: "215.9mm 279.4mm", margen: "10mm" };
  if (f.papel === "mediacarta") return { size: "139.7mm 215.9mm", margen: "8mm" };
  // Media carta acostada: la hoja que entra a la impresora es carta (vertical) y el documento ocupa la mitad de arriba (se corta).
  // Si se pidiera una página de 8½ × 5½ (más ancha que alta), el navegador y el controlador la giran y sale de lado.
  if (f.papel === "mediacartah") return { size: "215.9mm 279.4mm", margen: "8mm", corteMm: 139.7 };
  // Continuo de 9½ pulg.: las franjas del tractor (½ pulg. por lado) no se imprimen; quedan unas 8 pulg. (80 columnas) al centro
  if (f.papel === "matricial") return { size: "241.3mm 279.4mm", margen: "6mm 19mm" };
  if (f.papel === "matricialmedia") return { size: "241.3mm 139.7mm", margen: "5mm 19mm" };
  return { size: `${f.papel}mm auto`, margen: "0" };
}

/** Medidas CSS del formato (ancho del papel, tamaño de letra y del logo). */
export function medidasTicket(f: FormatoTicket) {
  const hoja = esHoja(f);
  if (esMatricial(f)) return {
    ancho: "200mm",
    // la letra de la matricial se ve mejor algo más grande y sin trazos finos
    letra: { pequena: "12.5px", normal: "14px", grande: "16px" }[f.letra],
    logoAlto: { pequeno: "10mm", mediano: "14mm", grande: "20mm" }[f.logoTamano],
    logoAncho: { pequeno: "35mm", mediano: "50mm", grande: "70mm" }[f.logoTamano],
  };
  return {
    // En hoja el contenido ocupa el ancho útil de la página (menos los márgenes de @page)
    ancho: f.papel === "carta" ? "195mm" : f.papel === "mediacartah" ? "199mm" : f.papel === "mediacarta" ? "123mm" : f.papel === "58" ? "48mm" : "72mm",
    letra: { pequena: hoja ? "12px" : "10.5px", normal: hoja ? "13.5px" : "12px", grande: hoja ? "15.5px" : "14px" }[f.letra],
    logoAlto: { pequeno: "12mm", mediano: "20mm", grande: "30mm" }[f.logoTamano],
    logoAncho: hoja ? { pequeno: "40mm", mediano: "60mm", grande: "80mm" }[f.logoTamano] : f.papel === "58" ? "40mm" : { pequeno: "34mm", mediano: "46mm", grande: "64mm" }[f.logoTamano],
  };
}

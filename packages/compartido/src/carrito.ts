import { Decimal } from "decimal.js";
import { calcularLinea, totalizar, type LineaCalculada, type TotalesVenta } from "./impuestos.js";

/**
 * Motor único de cotización.
 *
 * La terminal lo ejecuta con su catálogo en memoria para mostrar el total al
 * instante mientras se escanea; el servidor lo ejecuta con los datos de la
 * base al cobrar. Mismo código = mismo resultado al centavo.
 */
export interface LineaCarrito {
  cantidad: string;
  precio: string;               // precio del nivel que corresponde al cliente
  tasaItbis: string;
  precioIncluyeItbis: boolean;
  nombre: string;
  descuentoManual?: string;     // reemplaza al descuento del nivel
  /** % de descuento del nivel de precio del cliente sobre el precio 1 (precios 2 y 3). Solo aplica si la línea no tiene descuento manual. */
  descuentoNivelPct?: string;
}

export interface LineaCotizada {
  descuentoManual: string;
  /** Descuento por el nivel de precio del cliente (precio 2 o 3) */
  descuentoNivel: string;
  /** Parte del descuento general de la factura que le toca a esta línea */
  descuentoGeneral: string;
  calc: LineaCalculada;
}

export interface Cotizacion {
  lineas: LineaCotizada[];
  totales: TotalesVenta;
}

export class ErrorCarrito extends Error {}

/** Múltiplo de 5 más cercano (los precios de venta se manejan en múltiplos de 5, sin centavos). */
export const redondear5 = (d: Decimal) => d.div(5).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).mul(5);

/**
 * Cotiza el carrito. `descuentoGeneral` (RD$, de toda la factura) se reparte entre las líneas en proporción a lo que queda de
 * cada una después de su descuento propio y el de nivel; la última línea con importe se lleva el redondeo, así la suma es exacta.
 */
export function cotizarCarrito(lineas: LineaCarrito[], descuentoGeneral: Decimal.Value = 0): Cotizacion {
  const previas = lineas.map((l) => {
    if (!Number.isInteger(Number(l.cantidad))) {
      throw new ErrorCarrito(`${l.nombre}: la cantidad debe ser entera`);
    }
    const bruto = new Decimal(l.cantidad).mul(l.precio).toDecimalPlaces(2);
    const manual = new Decimal(l.descuentoManual ?? 0);
    const pctNivel = new Decimal(l.descuentoNivelPct ?? 0);
    // Precios 2 y 3: el precio con descuento se redondea al múltiplo de 5 más cercano (por unidad si la cantidad es entera)
    let nivelDesc = new Decimal(0);
    if (!manual.gt(0) && pctNivel.gt(0)) {
      const f = new Decimal(1).minus(pctNivel.div(100));
      const neto5 = Number.isInteger(Number(l.cantidad))
        ? redondear5(new Decimal(l.precio).mul(f)).mul(l.cantidad)
        : redondear5(bruto.mul(f));
      nivelDesc = Decimal.max(bruto.minus(neto5), 0).toDecimalPlaces(2);
    }
    const resto = bruto.minus(manual).minus(nivelDesc);
    if (resto.lt(0)) throw new ErrorCarrito(`El descuento de ${l.nombre} supera el importe`);
    return { l, manual, nivelDesc, resto };
  });
  // Descuento general: repartido por lo que queda de cada línea
  const general = new Decimal(descuentoGeneral || 0).toDecimalPlaces(2);
  if (general.lt(0)) throw new ErrorCarrito("El descuento general no puede ser negativo");
  const base = previas.reduce((a, p) => a.plus(p.resto), new Decimal(0));
  if (general.gt(base)) throw new ErrorCarrito("El descuento general supera el importe de la factura");
  const ultima = previas.map((p) => p.resto.gt(0)).lastIndexOf(true);
  let repartido = new Decimal(0);
  const partes = previas.map((p, i) => {
    if (general.lte(0) || p.resto.lte(0)) return new Decimal(0);
    const parte = i === ultima ? general.minus(repartido) : general.mul(p.resto).div(base).toDecimalPlaces(2);
    repartido = repartido.plus(parte);
    return parte;
  });
  const cotizadas = previas.map(({ l, manual, nivelDesc }, i) => ({
    descuentoManual: manual.toFixed(2),
    descuentoNivel: nivelDesc.toFixed(2),
    descuentoGeneral: partes[i].toFixed(2),
    calc: calcularLinea({
      cantidad: l.cantidad,
      precioUnitario: l.precio,
      tasaItbis: l.tasaItbis,
      precioIncluyeItbis: l.precioIncluyeItbis,
      descuento: manual.plus(nivelDesc).plus(partes[i]),
    }),
  }));
  return { lineas: cotizadas, totales: totalizar(cotizadas.map((c) => c.calc)) };
}

// ---------------------------------------------------------------------
// Catálogo en memoria (lo que descarga la terminal)
// ---------------------------------------------------------------------
export interface ProductoCatalogo {
  presentacionId: string;
  productoId: string;
  categoriaId: string | null;
  sku: string;
  nombre: string;
  presentacion: string;
  factor: string;
  precioIncluyeItbis: boolean;
  tasaItbis: string;
  codigos: string[];
  precios: Record<string, string>; // nivel → precio
  // Para el modo Catálogo de la terminal
  imagen?: string | null;
  categoria?: string | null;
  categoriaColor?: string | null;
  categoriaIcono?: string | null;
  controlaStock?: boolean;
  existencia?: string;
  minimo?: string | null;
  tipo?: "INVENTARIABLE" | "SERVICIO" | "COMBO";
  permiteSinExistencia?: boolean;
  precioVariable?: boolean;
  precioVariableMin?: string | null;
  precioVariableMax?: string | null;
  nombreCorto?: string | null;
}

export interface Catalogo {
  version: string;
  nivelPredeterminado: number;
  /** nivel ("2", "3") → % de descuento sobre el precio 1. Si un nivel está aquí, sus precios no se leen del producto. */
  descuentosNivel?: Record<string, string>;
  productos: ProductoCatalogo[];
}

/** Índices para buscar por código en O(1). */
export function indexarCatalogo(c: Catalogo) {
  const porCodigo = new Map<string, ProductoCatalogo>();
  const porId = new Map<string, ProductoCatalogo>();
  for (const p of c.productos) {
    porId.set(p.presentacionId, p);
    for (const cod of p.codigos) porCodigo.set(cod, p);
  }
  return { porCodigo, porId };
}

/** Precio para un nivel; si el producto no lo tiene, el del nivel predeterminado. */
export function precioPara(p: ProductoCatalogo, nivel: number | null, predeterminado: number): { precio: string | null; nivel: number } {
  if (nivel !== null && p.precios[nivel] !== undefined) return { precio: p.precios[nivel], nivel };
  return { precio: p.precios[predeterminado] ?? null, nivel: predeterminado };
}

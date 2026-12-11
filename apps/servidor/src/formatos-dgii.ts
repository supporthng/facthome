import { Decimal } from "decimal.js";

/**
 * Formatos de envío de datos de la DGII (Norma General 07-2018): 606 compras, 607 ventas y 608 comprobantes anulados.
 * El archivo es texto con campos separados por «|»: una línea de encabezado (formato|RNC|AAAAMM|cantidad) y una por comprobante.
 * Los códigos van con dos dígitos (09, 01…). Antes de enviarlo, conviene pasarlo por la herramienta de pre-validación de la DGII.
 */
export const soloDigitos = (v: string | null | undefined) => (v ?? "").replace(/\D/g, "");
/** 1 = RNC (9 dígitos), 2 = cédula (11), 3 = pasaporte u otro (solo en el 607); "" si no hay documento */
export function tipoId(doc: string | null | undefined, pasaporte = false) {
  const d = soloDigitos(doc);
  if (d.length === 9) return "1";
  if (d.length === 11) return "2";
  return pasaporte && (doc ?? "").trim() ? "3" : "";
}
export const NCF_VALIDO = /^(B\d{10}|E\d{12})$/;
export const fechaDgii = (f: string | null | undefined) => (f ? f.replace(/-/g, "").slice(0, 8) : "");
const m = (v: Decimal.Value | null | undefined, vacioSiCero = false) => {
  const d = new Decimal(v ?? 0).toDecimalPlaces(2);
  return vacioSiCero && d.isZero() ? "" : d.toFixed(2);
};
const dos = (c: string | number | null | undefined) => (c === null || c === undefined || c === "" ? "" : String(c).padStart(2, "0"));

export const TIPOS_BIENES: Record<string, string> = {
  "01": "Gastos de personal", "02": "Gastos por trabajos, suministros y servicios", "03": "Arrendamientos", "04": "Gastos de activos fijos",
  "05": "Gastos de representación", "06": "Otras deducciones admitidas", "07": "Gastos financieros", "08": "Gastos extraordinarios",
  "09": "Compras y gastos que forman parte del costo de venta", "10": "Adquisiciones de activos", "11": "Gastos de seguros",
};
export const FORMAS_PAGO_606: Record<string, string> = {
  "01": "Efectivo", "02": "Cheques, transferencias o depósito", "03": "Tarjeta de crédito o débito", "04": "Compra a crédito", "05": "Permuta", "06": "Notas de crédito", "07": "Mixto",
};
export const TIPOS_ANULACION: Record<string, string> = {
  "01": "Deterioro de factura preimpresa", "02": "Errores de impresión (factura preimpresa)", "03": "Impresión defectuosa", "04": "Corrección de la información",
  "05": "Cambio de productos", "06": "Devolución de productos", "07": "Omisión de productos", "08": "Errores en secuencias de NCF", "09": "Por cese de operaciones",
  "10": "Pérdida o hurto de talonarios",
};

export interface Linea606 {
  rnc: string; tipoBienes: string; ncf: string; ncfModificado?: string | null; fecha: string; fechaPago?: string | null;
  servicios: Decimal.Value; bienes: Decimal.Value; itbis: Decimal.Value; itbisRetenido?: Decimal.Value; itbisCosto?: Decimal.Value;
  tipoRetencionIsr?: string | null; retencionIsr?: Decimal.Value; isc?: Decimal.Value; otros?: Decimal.Value; propina?: Decimal.Value; formaPago: string;
}
export function linea606(l: Linea606) {
  const total = new Decimal(l.servicios).plus(l.bienes), porAdelantar = new Decimal(l.itbis).minus(l.itbisCosto ?? 0);
  return [soloDigitos(l.rnc), tipoId(l.rnc), dos(l.tipoBienes), l.ncf, l.ncfModificado ?? "", fechaDgii(l.fecha), fechaDgii(l.fechaPago),
    m(l.servicios), m(l.bienes), m(total), m(l.itbis), m(l.itbisRetenido, true), "", m(l.itbisCosto, true), m(porAdelantar), "",
    dos(l.tipoRetencionIsr), m(l.retencionIsr, true), "", m(l.isc, true), m(l.otros, true), m(l.propina, true), dos(l.formaPago)].join("|");
}

export interface Linea607 {
  documento: string | null; ncf: string; ncfModificado?: string | null; tipoIngreso: string; fecha: string;
  monto: Decimal.Value; itbis: Decimal.Value; isc?: Decimal.Value; otros?: Decimal.Value; propina?: Decimal.Value;
  efectivo: Decimal.Value; chequeTransferencia: Decimal.Value; tarjeta: Decimal.Value; credito: Decimal.Value; otras: Decimal.Value;
}
export function linea607(l: Linea607) {
  return [soloDigitos(l.documento) || (l.documento ?? "").trim(), tipoId(l.documento, true), l.ncf, l.ncfModificado ?? "", dos(l.tipoIngreso), fechaDgii(l.fecha), "",
    m(l.monto), m(l.itbis), "", "", "", "", m(l.isc, true), m(l.otros, true), m(l.propina, true),
    m(l.efectivo, true), m(l.chequeTransferencia, true), m(l.tarjeta, true), m(l.credito, true), "", "", m(l.otras, true)].join("|");
}

export const linea608 = (l: { ncf: string; fecha: string; tipoAnulacion: string }) => [l.ncf, fechaDgii(l.fecha), dos(l.tipoAnulacion)].join("|");

/** Archivo completo: encabezado y líneas, con fin de línea de Windows (como el que arma la herramienta de la DGII) */
export function archivo(formato: "606" | "607" | "608", rnc: string, periodo: string, lineas: string[]) {
  return [`${formato}|${soloDigitos(rnc)}|${periodo}|${lineas.length}`, ...lineas].join("\r\n") + "\r\n";
}
export const nombreArchivo = (formato: string, rnc: string, periodo: string) => `DGII_F_${formato}_${soloDigitos(rnc)}_${periodo}.TXT`;

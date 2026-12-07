/**
 * Contrato de venta condicional y pagaré: textos que la empresa escribe una vez (con su abogado) y que el sistema llena con los datos
 * de cada contrato. Las variables van entre llaves dobles: {{cliente}}, {{total_letras}}… Una variable que no existe se deja tal cual,
 * para que se note al revisar el texto.
 */

const UNIDADES = ["", "UNO", "DOS", "TRES", "CUATRO", "CINCO", "SEIS", "SIETE", "OCHO", "NUEVE", "DIEZ", "ONCE", "DOCE", "TRECE", "CATORCE",
  "QUINCE", "DIECISÉIS", "DIECISIETE", "DIECIOCHO", "DIECINUEVE", "VEINTE", "VEINTIUNO", "VEINTIDÓS", "VEINTITRÉS", "VEINTICUATRO",
  "VEINTICINCO", "VEINTISÉIS", "VEINTISIETE", "VEINTIOCHO", "VEINTINUEVE"];
const DECENAS = ["", "", "", "TREINTA", "CUARENTA", "CINCUENTA", "SESENTA", "SETENTA", "OCHENTA", "NOVENTA"];
const CENTENAS = ["", "CIENTO", "DOSCIENTOS", "TRESCIENTOS", "CUATROCIENTOS", "QUINIENTOS", "SEISCIENTOS", "SETECIENTOS", "OCHOCIENTOS", "NOVECIENTOS"];

/** 0 a 999 en letras («UNO» al final; para «mil» y «millones» se apocopa aparte) */
function cientos(n: number): string {
  if (n === 0) return "";
  if (n === 100) return "CIEN";
  const c = Math.floor(n / 100), r = n % 100;
  const resto = r < 30 ? UNIDADES[r]! : DECENAS[Math.floor(r / 10)]! + (r % 10 ? ` Y ${UNIDADES[r % 10]}` : "");
  return [CENTENAS[c], resto].filter(Boolean).join(" ");
}
/** «UNO» → «UN» delante de mil, millón o pesos (veintiún, treinta y un…) */
const apocopar = (s: string) => s.replace(/VEINTIUNO$/, "VEINTIÚN").replace(/UNO$/, "UN");

/** Número entero en letras, en español (hasta 999 999 999 999) */
export function enteroEnLetras(n: number): string {
  if (!Number.isFinite(n) || n < 0) throw new Error("Número inválido");
  n = Math.floor(n);
  if (n === 0) return "CERO";
  const millones = Math.floor(n / 1_000_000), miles = Math.floor((n % 1_000_000) / 1000), resto = n % 1000;
  const partes: string[] = [];
  if (millones) partes.push(millones === 1 ? "UN MILLÓN" : `${apocopar(enteroEnLetras(millones))} MILLONES`);
  if (miles) partes.push(miles === 1 ? "MIL" : `${apocopar(cientos(miles))} MIL`);
  if (resto) partes.push(cientos(resto));
  return partes.join(" ");
}

/** Monto en letras como se escribe en un pagaré: «VEINTICINCO MIL SETECIENTOS CINCUENTA Y CUATRO PESOS DOMINICANOS CON 40/100» */
export function montoEnLetras(monto: number | string): string {
  const centavos = Math.round(Number(monto) * 100);
  if (!Number.isFinite(centavos) || centavos < 0) throw new Error("Monto inválido");
  const pesos = Math.floor(centavos / 100), cts = centavos % 100;
  const letras = pesos === 0 ? "CERO" : apocopar(enteroEnLetras(pesos));
  const de = pesos > 0 && pesos % 1_000_000 === 0 ? " DE" : ""; // «un millón de pesos»
  return `${letras}${de} ${pesos === 1 ? "PESO DOMINICANO" : "PESOS DOMINICANOS"} CON ${String(cts).padStart(2, "0")}/100`;
}

/** Llena las variables {{nombre}} del texto. Las que no están en `datos` quedan como estaban. */
export function llenarPlantilla(texto: string, datos: Record<string, string | number | null | undefined>): string {
  return texto.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (todo, k: string) => {
    const v = datos[k];
    return v === undefined || v === null || v === "" ? (k in datos ? "________________" : todo) : String(v);
  });
}

/** Variables que se pueden usar en el contrato y el pagaré (para mostrarlas al editar el texto) */
export const VARIABLES_CONTRATO: [string, string][] = [
  ["empresa", "Razón social de la empresa"], ["rnc", "RNC de la empresa"], ["direccion_empresa", "Dirección de la empresa"], ["ciudad", "Ciudad o provincia"],
  ["contrato", "Número del contrato (CON-0001)"], ["fecha", "Fecha del contrato, en letras"], ["factura", "Factura(s) del contrato"],
  ["cliente", "Nombre del cliente"], ["cedula", "Cédula o RNC del cliente"], ["direccion", "Dirección del cliente"], ["telefono", "Teléfono del cliente"],
  ["garante", "Nombre del garante"], ["garante_cedula", "Cédula del garante"], ["garante_telefono", "Teléfono del garante"],
  ["piezas", "Lista de piezas con su serie"], ["precio", "Precio de lo financiado"], ["inicial", "Inicial pagada"], ["capital", "Monto financiado"],
  ["interes", "Interés"], ["interes_pct", "% de interés"], ["total", "Total a pagar en cuotas"], ["total_letras", "Total a pagar, en letras"],
  ["cuotas", "Cantidad de cuotas"], ["frecuencia", "semanales / quincenales / mensuales"], ["monto_cuota", "Monto de cada cuota"],
  ["primera_cuota", "Fecha de la primera cuota"], ["ultima_cuota", "Fecha de la última cuota"], ["mora_pct", "% de mora mensual"], ["dias_gracia", "Días de gracia"],
];

/**
 * Modelo de contrato de venta condicional (Ley 483 sobre Venta Condicional de Muebles): la tienda conserva la propiedad hasta el pago total.
 * Es un punto de partida: la empresa debe revisarlo con su abogado antes de usarlo.
 */
export const CONTRATO_MODELO = `CONTRATO DE VENTA CONDICIONAL DE MUEBLES No. {{contrato}}

Entre {{empresa}}, RNC {{rnc}}, con domicilio en {{direccion_empresa}}, en lo adelante LA VENDEDORA; y {{cliente}}, cédula {{cedula}}, domiciliado(a) en {{direccion}}, teléfono {{telefono}}, en lo adelante EL COMPRADOR; con la garantía solidaria de {{garante}}, cédula {{garante_cedula}}, en lo adelante EL GARANTE; se ha convenido lo siguiente:

PRIMERO. Objeto. LA VENDEDORA vende a EL COMPRADOR, bajo la modalidad de venta condicional de muebles conforme a la Ley No. 483, los bienes siguientes:
{{piezas}}

SEGUNDO. Precio y forma de pago. El precio de los bienes es de RD$ {{precio}}. EL COMPRADOR pagó una inicial de RD$ {{inicial}} y el saldo de RD$ {{capital}}, más un interés fijo de {{interes_pct}} % (RD$ {{interes}}), para un total de RD$ {{total}} ({{total_letras}}), se pagará en {{cuotas}} cuotas {{frecuencia}} de RD$ {{monto_cuota}}, a partir del {{primera_cuota}} y hasta el {{ultima_cuota}}, según la tabla de amortización anexa, que forma parte de este contrato.

TERCERO. Propiedad. LA VENDEDORA conserva la propiedad de los bienes hasta que EL COMPRADOR haya pagado la totalidad del precio. Mientras tanto, EL COMPRADOR los recibe en calidad de depositario: no podrá venderlos, darlos en garantía, prestarlos ni sacarlos del domicilio indicado sin autorización escrita de LA VENDEDORA.

CUARTO. Mora. Cada cuota no pagada a su vencimiento generará un recargo de {{mora_pct}} % mensual sobre el monto vencido, después de {{dias_gracia}} días de gracia.

QUINTO. Falta de pago. La falta de pago de dos (2) cuotas consecutivas da derecho a LA VENDEDORA a dar por vencido el plazo, exigir el saldo completo o recuperar los bienes conforme a la ley, sin perjuicio de las demás acciones que le correspondan.

SEXTO. Pago por adelantado. EL COMPRADOR puede adelantar cuotas o saldar el contrato en cualquier momento, pagando las cuotas que falten con su interés completo.

SÉPTIMO. Garante. EL GARANTE se obliga solidariamente con EL COMPRADOR al pago de todas las sumas debidas en virtud de este contrato.

OCTAVO. Garantía de los bienes. Los bienes tienen la garantía del fabricante o de LA VENDEDORA indicada en la factura. La garantía no cubre el mal uso ni los daños causados por terceros.

NOVENO. Domicilio. Para todo lo relativo a este contrato, las partes eligen domicilio en sus direcciones indicadas y se someten a los tribunales de {{ciudad}}.

Hecho y firmado en {{ciudad}}, el {{fecha}}, en dos originales, uno para cada parte.`;

/** Modelo de pagaré por el total a pagar en cuotas */
export const PAGARE_MODELO = `PAGARÉ A LA ORDEN

Por RD$ {{total}}

Yo, {{cliente}}, cédula {{cedula}}, domiciliado(a) en {{direccion}}, me obligo a pagar incondicionalmente a la orden de {{empresa}}, RNC {{rnc}}, la suma de {{total_letras}} (RD$ {{total}}), en {{cuotas}} cuotas {{frecuencia}} de RD$ {{monto_cuota}} cada una, la primera el {{primera_cuota}} y la última el {{ultima_cuota}}, por concepto del contrato de venta condicional No. {{contrato}}.

La falta de pago de dos (2) cuotas hará exigible el total adeudado. Las cuotas vencidas generarán un recargo de {{mora_pct}} % mensual.

Como garante solidario, {{garante}}, cédula {{garante_cedula}}, se obliga al pago de este pagaré junto con el deudor.

{{ciudad}}, {{fecha}}.`;

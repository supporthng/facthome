/**
 * Catálogo de cuentas de fábrica para una tienda de muebles y electrodomésticos con ventas a crédito (práctica dominicana).
 * Código jerárquico: 1 Activos › 1.1 Activos corrientes › 1.1.01 Efectivo en caja. Las cuentas con hijas son de grupo.
 * El tipo y la naturaleza se toman del primer nivel, salvo las cuentas que van al revés (depreciación acumulada, devoluciones).
 */
export type TipoCuenta = "ACTIVO" | "PASIVO" | "CAPITAL" | "INGRESO" | "COSTO" | "GASTO";
export type Naturaleza = "DEUDORA" | "ACREEDORA";

/** Las claves que usan los asientos automáticos para encontrar su cuenta */
export const USOS: { uso: string; nombre: string; tipo: TipoCuenta }[] = [
  { uso: "CAJA", nombre: "Efectivo de las cajas (ventas y cobros en efectivo)", tipo: "ACTIVO" },
  { uso: "CAJA_CHICA", nombre: "Caja chica", tipo: "ACTIVO" },
  { uso: "BANCOS", nombre: "Bancos (cobros con tarjeta o transferencia, y las cuentas bancarias sin cuenta propia)", tipo: "ACTIVO" },
  { uso: "CXC", nombre: "Cuentas por cobrar a clientes (ventas a crédito)", tipo: "ACTIVO" },
  { uso: "INVENTARIO", nombre: "Inventario de mercancía", tipo: "ACTIVO" },
  { uso: "ITBIS_ADELANTADO", nombre: "ITBIS pagado en compras", tipo: "ACTIVO" },
  { uso: "CXP", nombre: "Cuentas por pagar a proveedores", tipo: "PASIVO" },
  { uso: "ITBIS_POR_PAGAR", nombre: "ITBIS cobrado en ventas", tipo: "PASIVO" },
  { uso: "ANTICIPOS_CLIENTES", nombre: "Anticipos de clientes (apartados y pedidos)", tipo: "PASIVO" },
  { uso: "INTERESES_DIFERIDOS", nombre: "Intereses de financiamiento por devengar", tipo: "PASIVO" },
  { uso: "RESULTADO", nombre: "Resultado del período", tipo: "CAPITAL" },
  { uso: "VENTAS", nombre: "Ventas de mercancía", tipo: "INGRESO" },
  { uso: "DEVOLUCIONES_VENTAS", nombre: "Devoluciones y descuentos en ventas", tipo: "INGRESO" },
  { uso: "INTERESES_GANADOS", nombre: "Intereses de financiamiento", tipo: "INGRESO" },
  { uso: "MORA", nombre: "Recargos por mora", tipo: "INGRESO" },
  { uso: "OTROS_INGRESOS", nombre: "Otros ingresos (flete, armado, intereses del banco)", tipo: "INGRESO" },
  { uso: "COSTO_VENTAS", nombre: "Costo de la mercancía vendida", tipo: "COSTO" },
  { uso: "GASTOS_CAJA_CHICA", nombre: "Gastos pagados con caja chica o en la caja", tipo: "GASTO" },
  { uso: "COMISIONES_BANCARIAS", nombre: "Comisiones y cargos del banco", tipo: "GASTO" },
  { uso: "DIFERENCIA_CAJA", nombre: "Faltantes y sobrantes de caja", tipo: "GASTO" },
  { uso: "SUELDOS", nombre: "Sueldos, horas extra y bonos de la nómina", tipo: "GASTO" },
  { uso: "COMISIONES_PERSONAL", nombre: "Comisiones de vendedores y cobradores en la nómina", tipo: "GASTO" },
  { uso: "PRESTACIONES", nombre: "Preaviso y cesantía de los empleados que salen", tipo: "GASTO" },
  { uso: "CARGAS_SOCIALES", nombre: "Aportes de la empresa a la TSS e INFOTEP", tipo: "GASTO" },
  { uso: "TSS_POR_PAGAR", nombre: "TSS e INFOTEP por pagar (lo retenido y lo que aporta la empresa)", tipo: "PASIVO" },
  { uso: "RETENCIONES_POR_PAGAR", nombre: "ISR retenido a los empleados por pagar", tipo: "PASIVO" },
  { uso: "PRESTAMOS_EMPLEADOS", nombre: "Préstamos y avances a empleados (lo que se les descuenta)", tipo: "ACTIVO" },
  { uso: "INCOBRABLES", nombre: "Rebajas a clientes y cuentas incobrables (ajustes que bajan la deuda)", tipo: "GASTO" },
];

/** [código, nombre, uso?, naturaleza si va al revés de su tipo?] */
type Fila = [string, string, string?, Naturaleza?];
const FILAS: Fila[] = [
  ["1", "Activos"],
  ["1.1", "Activos corrientes"],
  ["1.1.01", "Efectivo en caja", "CAJA"],
  ["1.1.02", "Caja chica", "CAJA_CHICA"],
  ["1.1.03", "Bancos", "BANCOS"],
  ["1.1.04", "Cuentas por cobrar a clientes", "CXC"],
  ["1.1.05", "Otras cuentas por cobrar", "PRESTAMOS_EMPLEADOS"],
  ["1.1.06", "Inventario de mercancía", "INVENTARIO"],
  ["1.1.07", "ITBIS adelantado", "ITBIS_ADELANTADO"],
  ["1.1.08", "Anticipos a proveedores"],
  ["1.1.09", "Anticipo del impuesto sobre la renta"],
  ["1.2", "Activos no corrientes"],
  ["1.2.01", "Mobiliario y equipo"],
  ["1.2.02", "Vehículos"],
  ["1.2.03", "Equipos de cómputo"],
  ["1.2.04", "Mejoras en local alquilado"],
  ["1.2.05", "Depreciación acumulada", undefined, "ACREEDORA"],
  ["1.2.06", "Depósitos en garantía"],
  ["2", "Pasivos"],
  ["2.1", "Pasivos corrientes"],
  ["2.1.01", "Cuentas por pagar a proveedores", "CXP"],
  ["2.1.02", "ITBIS por pagar", "ITBIS_POR_PAGAR"],
  ["2.1.03", "Retenciones por pagar (ISR e ITBIS)", "RETENCIONES_POR_PAGAR"],
  ["2.1.04", "Anticipos de clientes", "ANTICIPOS_CLIENTES"],
  ["2.1.05", "Sueldos y TSS por pagar", "TSS_POR_PAGAR"],
  ["2.1.06", "Intereses de financiamiento por devengar", "INTERESES_DIFERIDOS"],
  ["2.1.07", "Impuesto sobre la renta por pagar"],
  ["2.1.08", "Préstamos bancarios a corto plazo"],
  ["2.2", "Pasivos no corrientes"],
  ["2.2.01", "Préstamos bancarios a largo plazo"],
  ["3", "Capital"],
  ["3.1", "Capital social"],
  ["3.2", "Reserva legal"],
  ["3.3", "Utilidades retenidas"],
  ["3.4", "Resultado del período", "RESULTADO"],
  ["4", "Ingresos"],
  ["4.1", "Ventas de mercancía", "VENTAS"],
  ["4.2", "Devoluciones y descuentos en ventas", "DEVOLUCIONES_VENTAS", "DEUDORA"],
  ["4.3", "Intereses de financiamiento", "INTERESES_GANADOS"],
  ["4.4", "Recargos por mora", "MORA"],
  ["4.5", "Otros ingresos", "OTROS_INGRESOS"],
  ["5", "Costos"],
  ["5.1", "Costo de ventas", "COSTO_VENTAS"],
  ["6", "Gastos"],
  ["6.1", "Gastos de personal"],
  ["6.1.01", "Sueldos y salarios", "SUELDOS"],
  ["6.1.02", "Aportes a la TSS e INFOTEP", "CARGAS_SOCIALES"],
  ["6.1.03", "Comisiones de vendedores y cobradores", "COMISIONES_PERSONAL"],
  ["6.1.04", "Regalía pascual y bonificaciones"],
  ["6.1.05", "Prestaciones laborales (preaviso y cesantía)", "PRESTACIONES"],
  ["6.2", "Gastos generales y administrativos"],
  ["6.2.01", "Alquiler"],
  ["6.2.02", "Energía eléctrica"],
  ["6.2.03", "Agua, teléfono e internet"],
  ["6.2.04", "Combustible y transporte"],
  ["6.2.05", "Mantenimiento y reparaciones"],
  ["6.2.06", "Publicidad"],
  ["6.2.07", "Materiales de oficina y limpieza"],
  ["6.2.08", "Gastos menores", "GASTOS_CAJA_CHICA"],
  ["6.2.09", "Depreciación"],
  ["6.2.10", "Seguros"],
  ["6.3", "Gastos financieros"],
  ["6.3.01", "Comisiones y cargos bancarios", "COMISIONES_BANCARIAS"],
  ["6.3.02", "Intereses pagados"],
  ["6.4", "Otros gastos"],
  ["6.4.01", "Faltantes y sobrantes de caja", "DIFERENCIA_CAJA"],
  ["6.4.02", "Cuentas incobrables", "INCOBRABLES"],
];

const TIPO_RAIZ: Record<string, TipoCuenta> = { "1": "ACTIVO", "2": "PASIVO", "3": "CAPITAL", "4": "INGRESO", "5": "COSTO", "6": "GASTO" };
/** La naturaleza normal de cada tipo: lo que aumenta la cuenta, el debe o el haber */
export const naturalezaDe = (t: TipoCuenta): Naturaleza => (t === "ACTIVO" || t === "COSTO" || t === "GASTO" ? "DEUDORA" : "ACREEDORA");
export const padreDe = (codigo: string) => (codigo.includes(".") ? codigo.slice(0, codigo.lastIndexOf(".")) : null);

export interface CuentaFabrica { codigo: string; nombre: string; tipo: TipoCuenta; naturaleza: Naturaleza; padre: string | null; detalle: boolean; uso: string | null }
export const CATALOGO_FABRICA: CuentaFabrica[] = FILAS.map(([codigo, nombre, uso, nat]) => {
  const tipo = TIPO_RAIZ[codigo.split(".")[0]!]!;
  return { codigo, nombre, tipo, naturaleza: nat ?? naturalezaDe(tipo), padre: padreDe(codigo), detalle: !FILAS.some(([c]) => padreDe(c) === codigo), uso: uso ?? null };
});

/** Orden natural de los códigos (1.1.10 va después de 1.1.9) */
export const compararCodigos = (a: string, b: string) => {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    if (x[i] !== y[i]) return x[i]! - y[i]!;
  }
  return 0;
};

import { Decimal } from "decimal.js";

/**
 * Cálculo de la nómina dominicana: aportes a la TSS (Ley 87-01) del trabajador y del empleador, con sus topes, e ISR de
 * asalariados (escala anual del art. 296 del Código Tributario). Los valores cambian por año: se guardan por empresa en
 * nomina_parametros y, si no hay, se usan los de PARAMETROS_SISTEMA.
 */
export interface TramoIsr { desde: number; cuota: number; tasa: number }   // anual: sobre lo que pase de «desde»
export interface Parametros {
  salarioMinimo: number; sfsEmpleado: number; afpEmpleado: number; sfsEmpleador: number; afpEmpleador: number; srlEmpleador: number; infotep: number;
  topeSfs: number; topeAfp: number; topeSrl: number; escalaIsr: TramoIsr[];
}

/**
 * 2026: salario mínimo nacional de la TSS RD$23,223 (topes desde feb. 2026: SRL 4, SFS 10 y AFP 20 salarios); trabajador SFS 3.04 %
 * y AFP 2.87 %; empleador SFS 7.09 %, AFP 7.10 %, riesgos laborales 1.10 % (según la clase de riesgo) e INFOTEP 1 %.
 * ISR 2026: exento hasta RD$416,220; 15 % hasta 624,329; 20 % hasta 867,123 (+31,216); 25 % después (+79,776).
 * Para 2027 la Ley 30-26 cambia la escala: se carga en Parámetros cuando la DGII publique la tabla.
 */
export const PARAMETROS_2026: Parametros = {
  salarioMinimo: 23223, sfsEmpleado: 0.0304, afpEmpleado: 0.0287, sfsEmpleador: 0.0709, afpEmpleador: 0.071, srlEmpleador: 0.011, infotep: 0.01,
  topeSfs: 10, topeAfp: 20, topeSrl: 4,
  escalaIsr: [{ desde: 416220.01, cuota: 0, tasa: 0.15 }, { desde: 624329.01, cuota: 31216, tasa: 0.2 }, { desde: 867123.01, cuota: 79776, tasa: 0.25 }],
};
export const PARAMETROS_SISTEMA: Record<number, Parametros> = { 2026: PARAMETROS_2026 };
/** Los del año, o los del último año que el sistema conozca */
export function parametrosDelSistema(anio: number): Parametros {
  const anios = Object.keys(PARAMETROS_SISTEMA).map(Number).sort((a, b) => a - b);
  const k = anios.filter((a) => a <= anio).pop() ?? anios[0]!;
  return PARAMETROS_SISTEMA[k]!;
}

/** ISR anual de una renta neta gravable anual */
export function isrAnual(renta: Decimal.Value, escala: TramoIsr[]) {
  const r = new Decimal(renta);
  const tramo = [...escala].sort((a, b) => b.desde - a.desde).find((t) => r.gte(t.desde));
  if (!tramo) return new Decimal(0);
  return r.minus(tramo.desde).mul(tramo.tasa).plus(tramo.cuota).toDecimalPlaces(2); // «el excedente de» el inicio del tramo
}

export interface Ingresos { salario: Decimal.Value; horasExtra?: Decimal.Value; comisiones?: Decimal.Value; bonos?: Decimal.Value; otros?: Decimal.Value }
/**
 * Descuentos y aportes de un período. «periodos» es cuántos períodos tiene el mes (2 en quincenal, 1 en mensual): los topes del mes
 * se reparten y el ISR se anualiza con 12 × periodos. Cotizan a la TSS el salario, las horas extra y las comisiones; los bonos y otros
 * ingresos pagan ISR pero no TSS.
 */
export function calcularPeriodo(i: Ingresos, p: Parametros, periodos: 1 | 2, o: { exentoIsr?: boolean; otrosDescuentos?: Decimal.Value } = {}) {
  const d = (v?: Decimal.Value) => new Decimal(v ?? 0);
  const cotizable = d(i.salario).plus(d(i.horasExtra)).plus(d(i.comisiones));
  const bruto = cotizable.plus(d(i.bonos)).plus(d(i.otros));
  const hasta = (topeSm: number) => Decimal.min(cotizable, new Decimal(p.salarioMinimo).mul(topeSm).div(periodos));
  const r2 = (v: Decimal) => v.toDecimalPlaces(2);
  const sfs = r2(hasta(p.topeSfs).mul(p.sfsEmpleado)), afp = r2(hasta(p.topeAfp).mul(p.afpEmpleado));
  const gravable = bruto.minus(sfs).minus(afp);
  const isr = o.exentoIsr ? new Decimal(0) : r2(isrAnual(gravable.mul(12 * periodos), p.escalaIsr).div(12 * periodos));
  const otros = d(o.otrosDescuentos);
  const descuentos = sfs.plus(afp).plus(isr).plus(otros);
  return {
    cotizable: cotizable.toFixed(2), bruto: bruto.toFixed(2), sfs: sfs.toFixed(2), afp: afp.toFixed(2), isr: isr.toFixed(2), otrosDescuentos: otros.toFixed(2),
    descuentos: descuentos.toFixed(2), neto: bruto.minus(descuentos).toFixed(2),
    sfsEmpleador: r2(hasta(p.topeSfs).mul(p.sfsEmpleador)).toFixed(2), afpEmpleador: r2(hasta(p.topeAfp).mul(p.afpEmpleador)).toFixed(2),
    srl: r2(hasta(p.topeSrl).mul(p.srlEmpleador)).toFixed(2), infotep: r2(bruto.mul(p.infotep)).toFixed(2),
  };
}

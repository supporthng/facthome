import { Decimal } from "decimal.js";

/**
 * Prestaciones laborales del Código de Trabajo (Ley 16-92):
 *  · Salario diario = salario mensual promedio del último año ÷ 23.83.
 *  · Preaviso (art. 76): de 3 a 6 meses, 7 días; de 6 meses a 1 año, 14; más de 1 año, 28.
 *  · Cesantía (art. 80): de 3 a 6 meses, 6 días; de 6 meses a 1 año, 13; de 1 a 5 años, 21 por año; más de 5 años, 23 por año;
 *    la fracción de año de más de 3 meses suma 6 o 13 días.
 *  · Vacaciones (arts. 177 y 180): 14 días laborables al año (18 desde los 5 años); en el año sin completar, la parte proporcional
 *    (con menos de un año: desde los 5 meses, 6 días, y uno más por mes hasta 12).
 *  · Regalía pascual proporcional (art. 219): la doceava parte de lo ganado en el año hasta la salida.
 * Preaviso y cesantía corresponden en el desahucio y en la dimisión justificada; en la renuncia, el despido justificado y los demás,
 * solo los derechos adquiridos (vacaciones y regalía). Ley 30-26: el preaviso, la cesantía y la regalía están exentos del ISR.
 */
export const DIVISOR_DIARIO = 23.83;
export type Motivo = "RENUNCIA" | "DESAHUCIO" | "DESPIDO" | "DIMISION" | "MUTUO_ACUERDO" | "FIN_CONTRATO" | "OTRO";
const dia = (f: string) => Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10)));

/** Años, meses y días cumplidos entre dos fechas */
export function antiguedad(desde: string, hasta: string) {
  const a = new Date(dia(desde)), b = new Date(dia(hasta));
  let meses = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  if (b.getUTCDate() < a.getUTCDate()) meses--;
  meses = Math.max(0, meses);
  const ultimo = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + meses, a.getUTCDate()));
  return { anios: Math.floor(meses / 12), meses: meses % 12, totalMeses: meses, dias: Math.max(0, Math.round((b.getTime() - ultimo.getTime()) / 864e5)) };
}

export function diasPreaviso(totalMeses: number) {
  if (totalMeses >= 12) return 28;
  if (totalMeses >= 6) return 14;
  if (totalMeses >= 3) return 7;
  return 0;
}
export function diasCesantia(anios: number, meses: number) {
  const fraccion = meses >= 6 ? 13 : meses >= 3 ? 6 : 0;
  if (anios === 0) return fraccion;
  return anios * (anios >= 5 ? 23 : 21) + fraccion;
}
/** Vacaciones del año sin completar (desde el último aniversario) */
export function diasVacacionesProporcionales(anios: number, meses: number) {
  if (anios === 0) return meses >= 5 ? meses + 1 : 0;   // art. 180: 5 meses, 6 días … 11 meses, 12 días
  return new Decimal(anios >= 5 ? 18 : 14).mul(meses).div(12).toDecimalPlaces(2).toNumber();
}

export interface DatosLiquidacion {
  ingreso: string; salida: string; motivo: Motivo; salarioPromedio: Decimal.Value;
  preavisoDado?: boolean;            // el empleador avisó con tiempo (desahucio) o el trabajador avisó (renuncia)
  descontarPreaviso?: boolean;       // renuncia sin aviso: el empleador descuenta el preaviso (art. 76)
  diasVacaciones?: number;           // si no se indica, las proporcionales
  diasSalarioPendiente?: number;     // días trabajados que no se han pagado
  regaliaPagada?: boolean;           // la regalía del año ya se pagó
  salarioAnio?: Decimal.Value;       // salario ordinario del año hasta la salida (si no, se estima con el salario)
}
export function calcularLiquidacion(d: DatosLiquidacion) {
  const ant = antiguedad(d.ingreso, d.salida);
  const diario = new Decimal(d.salarioPromedio).div(DIVISOR_DIARIO);
  const conIndemnizacion = d.motivo === "DESAHUCIO" || d.motivo === "DIMISION";
  const dPreaviso = conIndemnizacion && !d.preavisoDado ? diasPreaviso(ant.totalMeses) : 0;
  const dCesantia = conIndemnizacion ? diasCesantia(ant.anios, ant.meses) : 0;
  const dDescuento = d.motivo === "RENUNCIA" && d.descontarPreaviso && !d.preavisoDado ? diasPreaviso(ant.totalMeses) : 0;
  const dVac = d.diasVacaciones ?? diasVacacionesProporcionales(ant.anios, ant.meses);
  const r2 = (v: Decimal) => v.toDecimalPlaces(2);
  // regalía: lo ganado del 1 de enero (o el ingreso) a la salida ÷ 12
  const inicioAnio = d.salida.slice(0, 4) + "-01-01";
  const desde = d.ingreso > inicioAnio ? d.ingreso : inicioAnio;
  const diasAnio = Math.round((dia(d.salida) - dia(desde)) / 864e5) + 1;
  const salarioAnio = d.salarioAnio !== undefined ? new Decimal(d.salarioAnio) : new Decimal(d.salarioPromedio).mul(12).mul(diasAnio).div(365);
  const regalia = d.regaliaPagada ? new Decimal(0) : r2(salarioAnio.div(12));
  const conceptos = {
    salarioPendiente: r2(diario.mul(d.diasSalarioPendiente ?? 0)),
    preaviso: r2(diario.mul(dPreaviso)), cesantia: r2(diario.mul(dCesantia)), vacaciones: r2(diario.mul(dVac)), regalia,
    descuentoPreaviso: r2(diario.mul(dDescuento)),
  };
  const total = conceptos.salarioPendiente.plus(conceptos.preaviso).plus(conceptos.cesantia).plus(conceptos.vacaciones).plus(conceptos.regalia).minus(conceptos.descuentoPreaviso);
  return {
    antiguedad: ant, salarioDiario: r2(diario).toFixed(2),
    dias: { preaviso: dPreaviso, cesantia: dCesantia, vacaciones: dVac, salarioPendiente: d.diasSalarioPendiente ?? 0, descuentoPreaviso: dDescuento },
    salarioAnio: r2(salarioAnio).toFixed(2),
    montos: Object.fromEntries(Object.entries(conceptos).map(([k, v]) => [k, v.toFixed(2)])) as Record<keyof typeof conceptos, string>,
    total: Decimal.max(0, total).toFixed(2),
  };
}

/** Días de vacaciones de un año de servicio (art. 177): 14 días laborables; desde el quinto año, 18 */
export const diasVacacionesDelAnio = (anioDeServicio: number) => (anioDeServicio >= 5 ? 18 : 14);

/**
 * Vacaciones ganadas a una fecha: un período por cada aniversario cumplido desde el ingreso, con sus días.
 * Devuelve también el próximo aniversario y cuántos días dará.
 */
export function vacacionesGanadas(ingreso: string, aFecha: string) {
  const { anios } = antiguedad(ingreso, aFecha);
  const i = new Date(dia(ingreso));
  const aniversario = (n: number) => new Date(Date.UTC(i.getUTCFullYear() + n, i.getUTCMonth(), i.getUTCDate())).toISOString().slice(0, 10);
  const periodos = Array.from({ length: anios }, (_, k) => ({ periodo: k + 1, desde: aniversario(k), hasta: aniversario(k + 1), dias: diasVacacionesDelAnio(k + 1) }));
  return {
    anios, periodos, ganados: periodos.reduce((a, p) => a + p.dias, 0),
    proximoAniversario: aniversario(anios + 1), diasProximo: diasVacacionesDelAnio(anios + 1),
  };
}

/** Días laborables entre dos fechas (ambas incluidas): de lunes a viernes, o de lunes a sábado */
export function diasLaborables(desde: string, hasta: string, conSabado: boolean) {
  let n = 0;
  for (let t = dia(desde); t <= dia(hasta); t += 864e5) {
    const d = new Date(t).getUTCDay();
    if (d !== 0 && (conSabado || d !== 6)) n++;
  }
  return n;
}

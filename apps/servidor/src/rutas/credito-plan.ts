import { Decimal } from "decimal.js";

/** Cálculo de planes de cuotas (interés fijo sobre el monto financiado) y estado de cada cuota. Sin base de datos: se prueba aparte. */
export type Frecuencia = "SEMANAL" | "QUINCENAL" | "MENSUAL";
const dec = (v: Decimal.Value) => new Decimal(v);
const r2 = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/** Suma «n» períodos a una fecha AAAA-MM-DD (el mes se ajusta al último día: 31 ene + 1 mes = 28/29 feb) */
export function sumarPeriodos(fecha: string, frecuencia: Frecuencia, n: number): string {
  const [y, m, d] = fecha.split("-").map(Number) as [number, number, number];
  if (frecuencia === "MENSUAL") {
    const total = (m - 1) + n, ny = y + Math.floor(total / 12), nm = ((total % 12) + 12) % 12;
    const ultimo = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return new Date(Date.UTC(ny, nm, Math.min(d, ultimo))).toISOString().slice(0, 10);
  }
  return new Date(Date.UTC(y, m - 1, d + n * (frecuencia === "SEMANAL" ? 7 : 15))).toISOString().slice(0, 10);
}

export interface CuotaPlan { numero: number; vence: string; monto: string }
/** Calendario: interés = capital × % (fijo), repartido en cuotas iguales; el centavo que sobra va en la última. La primera vence un período después de «desde». */
/** `baseInteres`: sobre qué se cobra el interés si no es todo lo financiado (al refinanciar: solo el capital que se debía) */
export function armarCuotas(p: { capital: Decimal.Value; interesPct: Decimal.Value; cuotas: number; frecuencia: Frecuencia; desde: string; primera?: string; baseInteres?: Decimal.Value }) {
  const capital = r2(dec(p.capital));
  const interes = r2(r2(dec(p.baseInteres ?? capital)).mul(dec(p.interesPct)).div(100));
  const total = capital.plus(interes);
  const base = total.div(p.cuotas).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const cuotas: CuotaPlan[] = [];
  for (let i = 1; i <= p.cuotas; i++) {
    const monto = i === p.cuotas ? total.minus(base.mul(p.cuotas - 1)) : base;
    cuotas.push({ numero: i, vence: p.primera ? sumarPeriodos(p.primera, p.frecuencia, i - 1) : sumarPeriodos(p.desde, p.frecuencia, i), monto: monto.toFixed(2) });
  }
  return { capital: capital.toFixed(2), interes: interes.toFixed(2), total: total.toFixed(2), cuotas };
}

export interface CuotaEstado { numero: number; vence: string; monto: string; pagado: string; pendiente: string; estado: "PAGADA" | "PARCIAL" | "VENCIDA" | "PENDIENTE"; diasAtraso: number; moraDevengada: string; moraCobrada: string; moraPorCobrar: string }
const dias = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

/**
 * Aplica lo pagado a las cuotas por orden y calcula la mora de lo vencido:
 * mora diaria = pendiente × (% mensual ÷ 30) por cada día pasado el vencimiento + días de gracia.
 */
export function estadoCuotas(cuotas: (CuotaPlan & { moraCobrada?: string })[], pagado: Decimal.Value, hoy: string, moraPct: Decimal.Value, diasGracia: number): CuotaEstado[] {
  let resto = dec(pagado).lt(0) ? dec(0) : dec(pagado);
  return cuotas.map((c) => {
    const monto = dec(c.monto);
    const aplicado = Decimal.min(resto, monto);
    resto = resto.minus(aplicado);
    const pendiente = monto.minus(aplicado);
    const atraso = pendiente.gt(0) ? Math.max(0, dias(c.vence, hoy) - diasGracia) : 0;
    const devengada = atraso > 0 ? r2(pendiente.mul(dec(moraPct)).div(100).div(30).mul(atraso)) : dec(0);
    const cobrada = dec(c.moraCobrada ?? 0);
    const estado = pendiente.isZero() ? "PAGADA" : atraso > 0 ? "VENCIDA" : aplicado.gt(0) ? "PARCIAL" : "PENDIENTE";
    return {
      numero: c.numero, vence: c.vence, monto: monto.toFixed(2), pagado: aplicado.toFixed(2), pendiente: pendiente.toFixed(2), estado, diasAtraso: atraso,
      moraDevengada: devengada.toFixed(2), moraCobrada: cobrada.toFixed(2), moraPorCobrar: Decimal.max(0, devengada.minus(cobrada)).toFixed(2),
    };
  });
}

/**
 * Abono a capital: rebaja las cuotas que todavía no tienen nada pagado (el interés se cobra completo, solo cambia el calendario).
 *  · PLAZO: rebaja desde la última hacia atrás; las que quedan en cero desaparecen (termina antes).
 *  · CUOTA: reparte la rebaja por igual entre esas cuotas (mismo plazo, cuotas más bajas); el centavo que sobra va en la última.
 * Devuelve el monto nuevo de cada cuota (0 = se elimina).
 */
export function rebajarCuotas(cuotas: { numero: number; monto: Decimal.Value }[], abono: Decimal.Value, modo: "PLAZO" | "CUOTA"): { numero: number; monto: string }[] {
  const a = r2(dec(abono));
  const total = cuotas.reduce((s, c) => s.plus(c.monto), dec(0));
  if (a.lte(0)) throw new Error("El abono debe ser mayor que cero");
  if (a.gt(total)) throw new Error(`Las cuotas sin pagar suman ${total.toFixed(2)}: el abono no puede ser mayor`);
  if (modo === "PLAZO") {
    let resto = a;
    const out = cuotas.map((c) => ({ numero: c.numero, monto: dec(c.monto) }));
    for (let i = out.length - 1; i >= 0 && resto.gt(0); i--) {
      const quita = Decimal.min(resto, out[i]!.monto);
      out[i]!.monto = out[i]!.monto.minus(quita);
      resto = resto.minus(quita);
    }
    return out.map((c) => ({ numero: c.numero, monto: c.monto.toFixed(2) }));
  }
  const n = cuotas.length;
  const parte = a.div(n).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const out = cuotas.map((c, i) => ({ numero: c.numero, monto: dec(c.monto).minus(i === n - 1 ? a.minus(parte.mul(n - 1)) : parte) }));
  if (out.some((c) => c.monto.lte(0))) throw new Error("El abono deja alguna cuota en cero: use «Acortar el plazo»");
  return out.map((c) => ({ numero: c.numero, monto: c.monto.toFixed(2) }));
}

/**
 * Rebaja un monto del calendario desde la última cuota hacia atrás (la cuota queda fija y el contrato termina antes), sin bajar ninguna
 * cuota de lo que ya tiene pagado. Se usa al devolver mercancía financiada. Devuelve el monto nuevo de cada cuota (0 = se elimina) y lo
 * que no cupo (si lo devuelto pasa de lo que falta por pagar).
 */
export function rebajarDesdeElFinal(cuotas: { numero: number; monto: Decimal.Value; pagado: Decimal.Value }[], rebaja: Decimal.Value) {
  let resto = r2(dec(rebaja));
  const out = cuotas.map((c) => ({ numero: c.numero, monto: dec(c.monto), pagado: dec(c.pagado) }));
  for (let i = out.length - 1; i >= 0 && resto.gt(0); i--) {
    const cabe = Decimal.max(0, out[i]!.monto.minus(out[i]!.pagado));
    const quita = Decimal.min(resto, cabe);
    out[i]!.monto = out[i]!.monto.minus(quita);
    resto = resto.minus(quita);
  }
  return { cuotas: out.map((c) => ({ numero: c.numero, monto: c.monto.toFixed(2) })), sobra: resto.toFixed(2) };
}

/**
 * Apartados (mueblería): el cliente aparta mercancía y la va pagando sin que se facture. Al completar se factura (de contado o a plazos).
 * Si cancela, la tienda se queda con una penalidad (un porcentaje de lo abonado, que define el dueño) y devuelve el resto.
 */
export const ESTADOS_APARTADO = ["ACTIVO", "COMPLETADO", "CANCELADO"] as const;
export type EstadoApartado = (typeof ESTADOS_APARTADO)[number];

/** Días que un apartado se mantiene si el dueño no define otra cosa */
export const DIAS_APARTADO = 30;
/** Penalidad por cancelar, en porcentaje de lo abonado, si el dueño no define otra cosa */
export const PENALIDAD_APARTADO_PCT = 10;

const aCentavos = (v: string | number) => Math.round(Number(v) * 100);
const aMonto = (c: number) => (c / 100).toFixed(2);

/** Cuánto se queda la tienda y cuánto se devuelve al cancelar. Todo en centavos enteros; la penalidad se redondea hacia arriba al centavo. */
export function liquidarCancelacion(pagado: string | number, penalidadPct: number): { penalidad: string; devuelto: string } {
  if (!(penalidadPct >= 0 && penalidadPct <= 100)) throw new Error("La penalidad debe estar entre 0 y 100 %");
  const p = aCentavos(pagado);
  if (!(p >= 0)) throw new Error("Lo abonado no puede ser negativo");
  const pen = Math.min(p, Math.ceil((p * penalidadPct) / 100 - 1e-9));
  return { penalidad: aMonto(pen), devuelto: aMonto(p - pen) };
}

/** Lo que falta por pagar de un apartado (nunca negativo) */
export const saldoApartado = (total: string | number, pagado: string | number): string => aMonto(Math.max(0, aCentavos(total) - aCentavos(pagado)));

/** Código con que se ve un apartado: APA-0001 */
export const codigoApartado = (numero: number | string): string => `APA-${String(numero).padStart(4, "0")}`;

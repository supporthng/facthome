/**
 * Puntaje de crédito (0 a 100) de una solicitud, con cinco criterios:
 *  · Historial de pagos (30): cómo ha pagado en la tienda. Un cliente nuevo queda en el medio (18).
 *  · Capacidad de pago (25): lo que le queda libre del ingreso después de sus gastos.
 *  · Estabilidad de ingresos (20): tipo de empleo y tiempo en él.
 *  · Endeudamiento (15): lo que ya debe en la tienda comparado con su ingreso del mes.
 *  · Arraigo y documentos (10): vivienda, cédula, referencias y comprobantes de ingreso.
 * De 75 para arriba es riesgo bajo; de 55 a 74, medio; menos de 55, alto.
 * El límite sugerido sale de la cuota que puede pagar (lo menor entre la mitad de lo libre y el 30 % del ingreso) por 12 meses,
 * rebajado según el riesgo. Es una guía: quien aprueba decide.
 */
export type TipoEmpleo = "FIJO" | "INDEPENDIENTE" | "INFORMAL" | "PENSIONADO";
export const TIPOS_EMPLEO: Record<TipoEmpleo, string> = { FIJO: "Empleado fijo", INDEPENDIENTE: "Negocio propio", INFORMAL: "Trabajo informal", PENSIONADO: "Pensionado" };

export interface DatosEvaluacion {
  ingresos: number; otrosIngresos?: number; gastos?: number;
  tipoEmpleo?: TipoEmpleo; antiguedadMeses?: number;
  vivienda?: "PROPIA" | "ALQUILADA" | "FAMILIAR";
  referencias?: unknown[]; documentos?: { cartaTrabajo?: boolean; comprobantes?: boolean };
}
export interface HistorialCredito {
  /** Contratos terminados (pagados completos) */
  contratosPagados: number;
  /** Contratos que terminaron con la mercancía recuperada por falta de pago */
  contratosRecuperados: number;
  /** Mayor atraso hoy, en días, de sus contratos abiertos (0 si está al día) */
  diasAtrasoActual: number;
  /** Promesas de pago que no cumplió */
  promesasIncumplidas: number;
  /** Lo que debe hoy en la tienda (todas sus cuentas) */
  debeHoy: number;
  tieneCedula: boolean;
}
export type Riesgo = "BAJO" | "MEDIO" | "ALTO";
export interface CriterioPuntaje { id: string; nombre: string; peso: number; puntos: number; detalle: string }
export interface EvaluacionCredito {
  puntaje: number; riesgo: Riesgo; criterios: CriterioPuntaje[];
  ingresoTotal: number; disponible: number | null; cuotaMaxima: number; limiteSugerido: number; inicialSugerida: number;
}

const rd = (n: number) => "RD$ " + Math.round(n).toLocaleString("en-US");
const meses = (m: number) => (m >= 12 ? `${Math.floor(m / 12)} año(s)${m % 12 ? ` y ${m % 12} mes(es)` : ""}` : `${m} mes(es)`);

export function evaluarCredito(d: DatosEvaluacion, h: HistorialCredito): EvaluacionCredito {
  const ingresoTotal = Math.max(0, d.ingresos + (d.otrosIngresos ?? 0));
  const criterios: CriterioPuntaje[] = [];

  // 1) Historial de pagos (30)
  let hist: number, hDet: string;
  const conHistorial = h.contratosPagados + h.contratosRecuperados > 0 || h.diasAtrasoActual > 0 || h.debeHoy > 0 || h.promesasIncumplidas > 0;
  if (h.contratosRecuperados > 0) { hist = 0; hDet = "Ya se le recuperó mercancía por falta de pago"; }
  else if (!conHistorial) { hist = 18; hDet = "Cliente nuevo: sin historial en la tienda"; }
  else {
    hist = 30;
    if (h.diasAtrasoActual > 60) hist -= 20; else if (h.diasAtrasoActual > 30) hist -= 14; else if (h.diasAtrasoActual > 7) hist -= 8; else if (h.diasAtrasoActual > 0) hist -= 3;
    hist -= Math.min(9, h.promesasIncumplidas * 3);
    hist = Math.max(0, hist);
    hDet = [h.contratosPagados ? `${h.contratosPagados} contrato(s) pagado(s)` : null, h.diasAtrasoActual ? `${h.diasAtrasoActual} días de atraso hoy` : "al día",
      h.promesasIncumplidas ? `${h.promesasIncumplidas} promesa(s) incumplida(s)` : null].filter(Boolean).join(" · ");
  }
  criterios.push({ id: "historial", nombre: "Historial de pagos", peso: 30, puntos: hist, detalle: hDet });

  // 2) Capacidad de pago (25)
  const disponible = d.gastos == null ? null : ingresoTotal - d.gastos;
  let cap: number, cDet: string;
  if (ingresoTotal <= 0) { cap = 0; cDet = "Sin ingreso declarado"; }
  else if (disponible == null) { cap = 15; cDet = "No se indicaron los gastos del mes"; }
  else {
    const libre = disponible / ingresoTotal;
    cap = libre >= 0.5 ? 25 : libre >= 0.35 ? 20 : libre >= 0.2 ? 14 : libre >= 0.1 ? 8 : libre > 0 ? 4 : 0;
    cDet = disponible > 0 ? `Le quedan ${rd(disponible)} libres al mes (${Math.round(libre * 100)} % del ingreso)` : "Sus gastos son iguales o mayores que su ingreso";
  }
  criterios.push({ id: "capacidad", nombre: "Capacidad de pago", peso: 25, puntos: cap, detalle: cDet });

  // 3) Estabilidad de ingresos (20)
  const base = d.tipoEmpleo === "FIJO" || d.tipoEmpleo === "PENSIONADO" ? 12 : d.tipoEmpleo === "INDEPENDIENTE" ? 8 : d.tipoEmpleo === "INFORMAL" ? 5 : 6;
  const ant = d.antiguedadMeses ?? 0;
  const est = Math.min(20, base + (ant >= 36 ? 8 : ant >= 12 ? 5 : ant >= 6 ? 3 : 0));
  criterios.push({ id: "estabilidad", nombre: "Estabilidad de ingresos", peso: 20, puntos: est,
    detalle: [d.tipoEmpleo ? TIPOS_EMPLEO[d.tipoEmpleo] : "Tipo de empleo sin indicar", d.antiguedadMeses ? meses(d.antiguedadMeses) : null].filter(Boolean).join(" · ") });

  // 4) Endeudamiento en la tienda (15)
  const veces = ingresoTotal > 0 ? h.debeHoy / ingresoTotal : h.debeHoy > 0 ? 99 : 0;
  const deuda = h.debeHoy <= 0 ? 15 : veces <= 1 ? 12 : veces <= 2 ? 8 : veces <= 4 ? 4 : 0;
  criterios.push({ id: "endeudamiento", nombre: "Nivel de endeudamiento", peso: 15, puntos: deuda,
    detalle: h.debeHoy > 0 ? `Debe ${rd(h.debeHoy)} en la tienda (${veces.toFixed(1)} veces su ingreso)` : "No debe nada en la tienda" });

  // 5) Arraigo y documentos (10)
  const viv = d.vivienda === "PROPIA" ? 4 : d.vivienda === "FAMILIAR" ? 2 : d.vivienda === "ALQUILADA" ? 1 : 0;
  const refs = (d.referencias?.length ?? 0) >= 2 ? 2 : 0;
  const docs = d.documentos?.cartaTrabajo || d.documentos?.comprobantes ? 2 : 0;
  const arr = Math.min(10, viv + (h.tieneCedula ? 2 : 0) + refs + docs);
  criterios.push({ id: "arraigo", nombre: "Arraigo y documentos", peso: 10, puntos: arr,
    detalle: [d.vivienda ? { PROPIA: "Casa propia", FAMILIAR: "Vive con familiares", ALQUILADA: "Alquila" }[d.vivienda] : null, h.tieneCedula ? "cédula" : "sin cédula",
      refs ? "2+ referencias" : "pocas referencias", docs ? "comprobante de ingresos" : null].filter(Boolean).join(" · ") });

  const puntaje = criterios.reduce((a, c) => a + c.puntos, 0);
  const riesgo: Riesgo = puntaje >= 75 ? "BAJO" : puntaje >= 55 ? "MEDIO" : "ALTO";
  const cuotaMaxima = Math.max(0, Math.min(disponible == null ? ingresoTotal * 0.3 : disponible * 0.5, ingresoTotal * 0.3));
  const factor = riesgo === "BAJO" ? 1 : riesgo === "MEDIO" ? 0.7 : 0.4;
  const limiteSugerido = Math.floor((cuotaMaxima * 12 * factor) / 1000) * 1000;
  return { puntaje, riesgo, criterios, ingresoTotal, disponible, cuotaMaxima: Math.round(cuotaMaxima), limiteSugerido, inicialSugerida: riesgo === "BAJO" ? 10 : riesgo === "MEDIO" ? 20 : 30 };
}

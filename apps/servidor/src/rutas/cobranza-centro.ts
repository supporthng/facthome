import { Decimal } from "decimal.js";
import type { construirRutaCobranza } from "./central-cobranza.js";

/**
 * Centro de cobranzas (sin base de datos, para poder probarlo solo): prioridad de cada cliente, su próxima acción
 * y el resumen del día a partir de los contratos activos con su estado ya calculado.
 */
export type FilaRuta = Awaited<ReturnType<typeof construirRutaCobranza>>[number];
type Prioridad = "ALTA" | "MEDIA" | "BAJA";
const PESO: Record<Prioridad, number> = { ALTA: 0, MEDIA: 1, BAJA: 2 };
/** Fecha (AAAA-MM-DD) en República Dominicana de un instante */
const fechaRD = (f: Date | string) => new Date(new Date(f).getTime() - 4 * 3600e3).toISOString().slice(0, 10);
const masDias = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);

/**
 * Prioridad de un cliente en la cola: ALTA si incumplió una promesa o pasa de 30 días de atraso; MEDIA de 8 a 30 días; BAJA hasta 7.
 * La próxima acción: confirmar la promesa que está corriendo, la gestión que quedó agendada, o llamar (visitar si pasa de 30 días).
 */
export function prioridadCobro(f: Pick<FilaRuta, "diasAtraso" | "promesa" | "proximaGestion" | "ultimaGestion">, hoy: string) {
  const prioridad: Prioridad = f.promesa?.incumplida || f.diasAtraso > 30 ? "ALTA" : f.diasAtraso > 7 ? "MEDIA" : "BAJA";
  const promesaCorriendo = f.promesa && !f.promesa.incumplida && f.promesa.fecha >= hoy;
  const accion = promesaCorriendo ? { tipo: "CONFIRMAR" as const, fecha: f.promesa!.fecha }
    : f.proximaGestion ? { tipo: "GESTIONAR" as const, fecha: f.proximaGestion }
    : { tipo: f.diasAtraso > 30 && f.ultimaGestion ? "VISITAR" as const : "LLAMAR" as const, fecha: hoy };
  return { prioridad, accion };
}

/** Resumen del centro de cobranzas a partir de todos los contratos activos (con su estado ya calculado) */
export function resumenCentro(filas: FilaRuta[], hoy: string) {
  const d = (x: Decimal.Value) => new Decimal(x);
  const suma = (xs: FilaRuta[], f: (x: FilaRuta) => Decimal.Value) => xs.reduce((a, x) => a.plus(f(x)), d(0)).toFixed(2);
  const vencidos = filas.filter((f) => f.estado === "VENCIDO");
  const corriendo = (f: FilaRuta) => !!f.promesa && !f.promesa.incumplida && f.promesa.fecha >= hoy;
  const pendientes = filas.filter(corriendo);
  const incumplidas = filas.filter((f) => f.promesa?.incumplida);
  const venceHoy = filas.filter((f) => d(f.porFecha[hoy] ?? 0).gt(0));
  const agendadas = filas.filter((f) => f.proximaGestion && f.proximaGestion <= hoy && f.estado !== "AL_DIA");
  const gestionadoHoy = (f: FilaRuta) => !!f.ultimaGestion && fechaRD(f.ultimaGestion.fecha) === hoy;
  const enGestion = vencidos.filter(corriendo), sinGestion = vencidos.filter((f) => !corriendo(f));
  const alDia = filas.filter((f) => f.estado !== "VENCIDO");
  const dias = [0, 1, 2, 3].map((n) => masDias(hoy, n));
  const cola = filas.filter((f) => f.estado === "VENCIDO" || f.promesa?.fecha === hoy)
    .map((f) => ({ ...f, ...prioridadCobro(f, hoy), gestionadoHoy: gestionadoHoy(f) }))
    .sort((a, b) => PESO[a.prioridad] - PESO[b.prioridad] || b.diasAtraso - a.diasAtraso || Number(b.vencido) - Number(a.vencido));
  return {
    hoy,
    indicadores: {
      venceHoy: { cantidad: venceHoy.length, monto: suma(venceHoy, (f) => f.porFecha[hoy] ?? 0) },
      promesasPendientes: { cantidad: pendientes.length, monto: suma(pendientes, (f) => f.promesa?.monto ?? f.vencido) },
      promesasIncumplidas: { cantidad: incumplidas.length, monto: suma(incumplidas, (f) => f.vencido) },
      gestionesAgendadas: { cantidad: agendadas.length },
    },
    cartera: {
      alDia: { contratos: alDia.length, saldo: suma(alDia, (f) => f.saldo) },
      enGestion: { contratos: enGestion.length, saldo: suma(enGestion, (f) => f.saldo) },
      vencida: { contratos: sinGestion.length, saldo: suma(sinGestion, (f) => f.saldo) },
    },
    proximos: dias.map((fecha) => ({ fecha, monto: suma(filas, (f) => f.porFecha[fecha] ?? 0), contratos: filas.filter((f) => d(f.porFecha[fecha] ?? 0).gt(0)).length })),
    tareas: {
      porGestionar: vencidos.filter((f) => !gestionadoHoy(f)).length,
      agendadas: agendadas.length,
      promesasHoy: filas.filter((f) => f.promesa?.fecha === hoy).length,
      incumplidas: incumplidas.length,
    },
    cola,
  };
}


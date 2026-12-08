import { describe, expect, it } from "vitest";
import { prioridadCobro, resumenCentro, type FilaRuta } from "./cobranza-centro.js";

const HOY = "2026-12-07";
/** Contrato de prueba (datos inventados) */
const fila = (x: Partial<FilaRuta>): FilaRuta => ({
  planId: "p", clienteId: "c", cliente: "Cliente de prueba", telefono: null, documento: null, direccion: null, plan: "CON-0001", factura: null,
  garante: null, garanteTelefono: null, saldo: "10000.00", cobradorId: null, cobrador: null, rutaId: null, ruta: null, orden: null,
  estado: "AL_DIA", porFecha: {}, cuotasVencidas: 0, diasAtraso: 0, vencido: "0.00", proxima: null, ultimaGestion: null, promesa: null, proximaGestion: null,
  ...x,
}) as FilaRuta;

describe("prioridad de cobro", () => {
  it("promesa incumplida o más de 30 días es ALTA; de 8 a 30, MEDIA; hasta 7, BAJA", () => {
    expect(prioridadCobro(fila({ diasAtraso: 45 }), HOY).prioridad).toBe("ALTA");
    expect(prioridadCobro(fila({ diasAtraso: 3, promesa: { fecha: "2026-12-01", monto: null, incumplida: true } }), HOY).prioridad).toBe("ALTA");
    expect(prioridadCobro(fila({ diasAtraso: 15 }), HOY).prioridad).toBe("MEDIA");
    expect(prioridadCobro(fila({ diasAtraso: 5 }), HOY).prioridad).toBe("BAJA");
  });
  it("la próxima acción: confirmar la promesa que corre, la gestión agendada, o llamar (visitar si pasa de 30 días y ya se llamó)", () => {
    expect(prioridadCobro(fila({ diasAtraso: 10, promesa: { fecha: "2026-12-09", monto: "500", incumplida: false } }), HOY).accion).toEqual({ tipo: "CONFIRMAR", fecha: "2026-12-09" });
    expect(prioridadCobro(fila({ diasAtraso: 10, proximaGestion: "2026-12-08" }), HOY).accion).toEqual({ tipo: "GESTIONAR", fecha: "2026-12-08" });
    expect(prioridadCobro(fila({ diasAtraso: 40 }), HOY).accion.tipo).toBe("LLAMAR");
    expect(prioridadCobro(fila({ diasAtraso: 40, ultimaGestion: { fecha: "2026-12-01T15:00:00Z", tipo: "LLAMADA", resultado: "SIN_PAGO", nota: null, por: null } }), HOY).accion.tipo).toBe("VISITAR");
  });
});

describe("resumen del centro", () => {
  const filas = [
    fila({ planId: "a", estado: "AL_DIA", saldo: "20000.00", porFecha: { [HOY]: "2000.00" } }),
    fila({ planId: "b", estado: "VENCIDO", saldo: "8000.00", diasAtraso: 12, vencido: "3000.00", promesa: { fecha: "2026-12-10", monto: "3000.00", incumplida: false } }),
    fila({ planId: "c", estado: "VENCIDO", saldo: "15000.00", diasAtraso: 50, vencido: "9000.00", promesa: { fecha: "2026-12-01", monto: null, incumplida: true },
      ultimaGestion: { fecha: "2026-12-07T14:00:00Z", tipo: "LLAMADA", resultado: "SIN_PAGO", nota: null, por: null } }),
    fila({ planId: "d", estado: "POR_VENCER", saldo: "5000.00", porFecha: { "2026-12-08": "1250.00" }, proximaGestion: "2026-12-07" }),
  ];
  const r = resumenCentro(filas, HOY);
  it("indicadores del día", () => {
    expect(r.indicadores.venceHoy).toEqual({ cantidad: 1, monto: "2000.00" });
    expect(r.indicadores.promesasPendientes).toEqual({ cantidad: 1, monto: "3000.00" });
    expect(r.indicadores.promesasIncumplidas).toEqual({ cantidad: 1, monto: "9000.00" });
    expect(r.indicadores.gestionesAgendadas.cantidad).toBe(1);
  });
  it("cartera por estado: al día, en gestión (con promesa que corre) y vencida", () => {
    expect(r.cartera.alDia).toEqual({ contratos: 2, saldo: "25000.00" });
    expect(r.cartera.enGestion).toEqual({ contratos: 1, saldo: "8000.00" });
    expect(r.cartera.vencida).toEqual({ contratos: 1, saldo: "15000.00" });
  });
  it("próximos vencimientos de hoy a 3 días", () => {
    expect(r.proximos.map((p) => p.fecha)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]);
    expect(r.proximos[0]!.monto).toBe("2000.00");
    expect(r.proximos[1]).toEqual({ fecha: "2026-12-08", monto: "1250.00", contratos: 1 });
  });
  it("la cola solo trae lo vencido, primero lo de prioridad alta, y marca lo ya gestionado hoy", () => {
    expect(r.cola.map((c) => c.planId)).toEqual(["c", "b"]);
    expect(r.cola[0]!.gestionadoHoy).toBe(true);
    expect(r.tareas).toEqual({ porGestionar: 1, agendadas: 1, promesasHoy: 0, incumplidas: 1 });
  });
});

import { describe, expect, it } from "vitest";
import { evaluarCredito, type HistorialCredito } from "./puntaje-credito.js";

const nuevo: HistorialCredito = { contratosPagados: 0, contratosRecuperados: 0, diasAtrasoActual: 0, promesasIncumplidas: 0, debeHoy: 0, tieneCedula: true };

describe("puntaje de crédito", () => {
  it("buen cliente con historial, empleo fijo y capacidad: riesgo bajo", () => {
    const e = evaluarCredito(
      { ingresos: 65000, otrosIngresos: 10000, gastos: 35000, tipoEmpleo: "FIJO", antiguedadMeses: 42, vivienda: "PROPIA", referencias: [1, 2], documentos: { cartaTrabajo: true } },
      { ...nuevo, contratosPagados: 1 });
    expect(e.criterios.map((c) => c.puntos)).toEqual([30, 25, 20, 15, 10]);
    expect(e.puntaje).toBe(100);
    expect(e.riesgo).toBe("BAJO");
    expect(e.disponible).toBe(40000);
    // cuota máxima: lo menor entre 50 % de lo libre (20,000) y 30 % del ingreso (22,500) → 20,000 × 12
    expect(e.cuotaMaxima).toBe(20000);
    expect(e.limiteSugerido).toBe(240000);
    expect(e.inicialSugerida).toBe(10);
  });
  it("cliente nuevo queda en el medio del historial; sin gastos, la capacidad queda en 15; con poco arraigo es riesgo alto", () => {
    const e = evaluarCredito({ ingresos: 25000, tipoEmpleo: "INFORMAL", referencias: [1] }, { ...nuevo, tieneCedula: false });
    expect(e.criterios[0]!.puntos).toBe(18);
    expect(e.criterios[1]!.puntos).toBe(15);
    expect(e.criterios[2]!.puntos).toBe(5);
    expect(e.puntaje).toBe(18 + 15 + 5 + 15 + 0);
    expect(e.riesgo).toBe("ALTO"); // 53 puntos
    expect(e.limiteSugerido).toBe(36000); // 30 % de 25,000 × 12 × 0.4
  });
  it("atrasado, con promesas incumplidas y endeudado: riesgo alto", () => {
    const e = evaluarCredito({ ingresos: 20000, gastos: 18000, tipoEmpleo: "INDEPENDIENTE", antiguedadMeses: 8, vivienda: "ALQUILADA" },
      { ...nuevo, contratosPagados: 1, diasAtrasoActual: 45, promesasIncumplidas: 2, debeHoy: 50000 });
    expect(e.criterios[0]!.puntos).toBe(30 - 14 - 6);
    expect(e.criterios[1]!.puntos).toBe(8); // le queda libre el 10 %
    expect(e.riesgo).toBe("ALTO");
    expect(e.inicialSugerida).toBe(30);
  });
  it("a quien se le recuperó mercancía no suma historial", () => {
    expect(evaluarCredito({ ingresos: 30000 }, { ...nuevo, contratosRecuperados: 1 }).criterios[0]!.puntos).toBe(0);
  });
});

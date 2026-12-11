import { describe, expect, it } from "vitest";
import { antiguedad, calcularLiquidacion, diasCesantia, diasLaborables, diasPreaviso, diasVacacionesProporcionales, vacacionesGanadas } from "./prestaciones.js";

describe("prestaciones laborales", () => {
  it("antigüedad y escalas del Código de Trabajo", () => {
    expect(antiguedad("2022-05-10", "2026-12-15")).toEqual({ anios: 4, meses: 7, totalMeses: 55, dias: 5 });
    expect([diasPreaviso(2), diasPreaviso(4), diasPreaviso(8), diasPreaviso(30)]).toEqual([0, 7, 14, 28]);
    expect([diasCesantia(0, 2), diasCesantia(0, 4), diasCesantia(0, 8)]).toEqual([0, 6, 13]);
    expect(diasCesantia(4, 7)).toBe(4 * 21 + 13);
    expect(diasCesantia(5, 2)).toBe(5 * 23);
    expect([diasVacacionesProporcionales(0, 4), diasVacacionesProporcionales(0, 5), diasVacacionesProporcionales(0, 11)]).toEqual([0, 6, 12]);
    expect(diasVacacionesProporcionales(2, 6)).toBe(7);
  });
  it("desahucio sin preaviso con 3 años y RD$50,000: 28 días de preaviso y 63 de cesantía", () => {
    const r = calcularLiquidacion({ ingreso: "2023-12-15", salida: "2026-12-15", motivo: "DESAHUCIO", salarioPromedio: 50000, diasVacaciones: 0, regaliaPagada: true });
    expect(r.salarioDiario).toBe("2098.20");
    expect([r.dias.preaviso, r.dias.cesantia]).toEqual([28, 63]);
    expect(r.montos.preaviso).toBe("58749.48");
    expect(r.montos.cesantia).toBe("132186.32");
  });
  it("renuncia: solo vacaciones y regalía; con preaviso no dado, el empleador lo puede descontar", () => {
    const r = calcularLiquidacion({ ingreso: "2024-01-02", salida: "2026-09-01", motivo: "RENUNCIA", salarioPromedio: 30000 });
    expect([r.dias.preaviso, r.dias.cesantia]).toEqual([0, 0]);
    expect(Number(r.montos.regalia)).toBeGreaterThan(0);
    const d = calcularLiquidacion({ ingreso: "2024-01-02", salida: "2026-09-01", motivo: "RENUNCIA", salarioPromedio: 30000, descontarPreaviso: true });
    expect(d.dias.descuentoPreaviso).toBe(28);
    expect(Number(d.total)).toBeLessThan(Number(r.total));
  });

  it("vacaciones ganadas: 14 días por año y 18 desde el quinto, por aniversario", () => {
    expect(vacacionesGanadas("2026-03-15", "2027-03-14")).toMatchObject({ anios: 0, ganados: 0, proximoAniversario: "2027-03-15", diasProximo: 14 });
    expect(vacacionesGanadas("2026-03-15", "2027-03-15")).toMatchObject({ anios: 1, ganados: 14 });
    const seis = vacacionesGanadas("2020-01-10", "2026-12-11");
    expect(seis.anios).toBe(6);
    expect(seis.periodos.map((p) => p.dias)).toEqual([14, 14, 14, 14, 18, 18]);
    expect(seis.ganados).toBe(92);
    expect(seis.periodos[5]).toMatchObject({ desde: "2025-01-10", hasta: "2026-01-10" });
  });

  it("días laborables: de lunes a viernes o de lunes a sábado", () => {
    // del lunes 14 al domingo 27 de diciembre de 2026
    expect(diasLaborables("2026-12-14", "2026-12-27", false)).toBe(10);
    expect(diasLaborables("2026-12-14", "2026-12-27", true)).toBe(12);
    expect(diasLaborables("2026-12-19", "2026-12-20", false)).toBe(0);
  });
});

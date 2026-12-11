import { describe, expect, it } from "vitest";
import { PARAMETROS_2026, calcularPeriodo, isrAnual, parametrosDelSistema } from "./nomina-calculo.js";

const p = PARAMETROS_2026;
describe("nómina dominicana 2026", () => {
  it("ISR anual por tramos", () => {
    expect(isrAnual(416220, p.escalaIsr).toFixed(2)).toBe("0.00");
    expect(isrAnual(624329, p.escalaIsr).toFixed(2)).toBe("31216.35");     // 15 % de 208,108.99
    expect(isrAnual(867123, p.escalaIsr).toFixed(2)).toBe("79774.80");
    expect(isrAnual(1000000, p.escalaIsr).toFixed(2)).toBe("112995.25");
  });
  it("salario de RD$50,000 mensual: TSS del trabajador 5.91 % e ISR mensual", () => {
    const r = calcularPeriodo({ salario: 50000 }, p, 1);
    expect([r.sfs, r.afp]).toEqual(["1520.00", "1435.00"]);
    // renta anual 12 × (50,000 − 2,955) = 564,540 → 15 % de 148,319.99 = 22,248.00 al año → 1,854.00 al mes
    expect(r.isr).toBe("1854.00");
    expect(r.neto).toBe("45191.00");
    expect([r.sfsEmpleador, r.afpEmpleador, r.srl, r.infotep]).toEqual(["3545.00", "3550.00", "550.00", "500.00"]);
  });
  it("quincena: la mitad del mes y los topes repartidos", () => {
    const m = calcularPeriodo({ salario: 50000 }, p, 1), q = calcularPeriodo({ salario: 25000 }, p, 2);
    expect(Number(q.sfs) * 2).toBeCloseTo(Number(m.sfs), 2);
    expect(Number(q.isr) * 2).toBeCloseTo(Number(m.isr), 1);
    // salario alto: el SRL topa en 4 salarios mínimos (92,892 al mes → 46,446 por quincena)
    expect(calcularPeriodo({ salario: 150000 }, p, 2).srl).toBe("510.91");
  });
  it("bonos pagan ISR pero no TSS; exentos y otros descuentos", () => {
    const r = calcularPeriodo({ salario: 30000, bonos: 10000 }, p, 1, { otrosDescuentos: 500 });
    expect(r.cotizable).toBe("30000.00");
    expect(r.sfs).toBe("912.00");
    expect(Number(r.isr)).toBeGreaterThan(0);
    expect(calcularPeriodo({ salario: 90000 }, p, 1, { exentoIsr: true }).isr).toBe("0.00");
    expect(parametrosDelSistema(2030)).toBe(p);
  });
});

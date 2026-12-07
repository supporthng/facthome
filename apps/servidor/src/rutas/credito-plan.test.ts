import { describe, expect, it } from "vitest";
import { armarCuotas, estadoCuotas, rebajarCuotas, rebajarDesdeElFinal, sumarPeriodos } from "./credito-plan.js";

describe("fechas de las cuotas", () => {
  it("mensual ajusta al último día del mes", () => {
    expect(sumarPeriodos("2026-01-31", "MENSUAL", 1)).toBe("2026-02-28");
    expect(sumarPeriodos("2026-11-16", "MENSUAL", 3)).toBe("2027-02-16");
  });
  it("semanal y quincenal", () => {
    expect(sumarPeriodos("2026-11-16", "SEMANAL", 2)).toBe("2026-11-30");
    expect(sumarPeriodos("2026-11-16", "QUINCENAL", 1)).toBe("2026-12-01");
  });
});

describe("armar cuotas", () => {
  it("interés fijo sobre el capital, repartido en cuotas iguales", () => {
    const p = armarCuotas({ capital: "10000", interesPct: "12", cuotas: 6, frecuencia: "MENSUAL", desde: "2026-11-16" });
    expect(p.interes).toBe("1200.00");
    expect(p.total).toBe("11200.00");
    expect(p.cuotas.map((c) => c.monto)).toEqual(["1866.66", "1866.66", "1866.66", "1866.66", "1866.66", "1866.70"]);
    expect(p.cuotas[0]!.vence).toBe("2026-12-16");
    expect(p.cuotas.reduce((a, c) => a + Number(c.monto), 0)).toBeCloseTo(11200, 2);
  });
  it("sin interés", () => {
    const p = armarCuotas({ capital: "900", interesPct: "0", cuotas: 3, frecuencia: "QUINCENAL", desde: "2026-11-16" });
    expect(p.cuotas.map((c) => c.monto)).toEqual(["300.00", "300.00", "300.00"]);
  });
  it("primera cuota en la fecha indicada", () => {
    const p = armarCuotas({ capital: "100", interesPct: "0", cuotas: 2, frecuencia: "MENSUAL", desde: "2026-11-16", primera: "2026-11-30" });
    expect(p.cuotas.map((c) => c.vence)).toEqual(["2026-11-30", "2026-12-30"]);
  });
});

describe("estado de las cuotas y mora", () => {
  const cuotas = [{ numero: 1, vence: "2026-11-01", monto: "1000.00" }, { numero: 2, vence: "2026-12-01", monto: "1000.00" }];
  it("lo pagado cubre las cuotas por orden", () => {
    const e = estadoCuotas(cuotas, "1500", "2026-11-16", "3", 0);
    expect(e.map((x) => x.estado)).toEqual(["PAGADA", "PARCIAL"]);
    expect(e[1]!.pendiente).toBe("500.00");
  });
  it("mora diaria sobre lo vencido, con días de gracia", () => {
    const e = estadoCuotas(cuotas, "0", "2026-11-16", "3", 5);
    expect(e[0]!.estado).toBe("VENCIDA");
    expect(e[0]!.diasAtraso).toBe(10);
    expect(e[0]!.moraDevengada).toBe("10.00"); // 1000 × 3 % ÷ 30 × 10 días
    expect(e[1]!.estado).toBe("PENDIENTE");
  });
  it("descuenta la mora ya cobrada", () => {
    const e = estadoCuotas([{ ...cuotas[0]!, moraCobrada: "4.00" }], "0", "2026-11-16", "3", 5);
    expect(e[0]!.moraPorCobrar).toBe("6.00");
  });
  it("sin mora configurada no hay recargo", () => {
    expect(estadoCuotas(cuotas, "0", "2026-11-16", "0", 0)[0]!.moraDevengada).toBe("0.00");
  });
});

describe("abono a capital", () => {
  const cuotas = [{ numero: 3, monto: "3000.00" }, { numero: 4, monto: "3000.00" }, { numero: 5, monto: "3000.00" }];
  it("acortar el plazo rebaja desde la última", () => {
    expect(rebajarCuotas(cuotas, "4000", "PLAZO")).toEqual([{ numero: 3, monto: "3000.00" }, { numero: 4, monto: "2000.00" }, { numero: 5, monto: "0.00" }]);
  });
  it("bajar la cuota reparte por igual y el centavo va en la última", () => {
    expect(rebajarCuotas(cuotas, "1000", "CUOTA")).toEqual([{ numero: 3, monto: "2666.67" }, { numero: 4, monto: "2666.67" }, { numero: 5, monto: "2666.66" }]);
  });
  it("no pasa de lo que falta ni deja cuotas en cero al bajar la cuota", () => {
    expect(() => rebajarCuotas(cuotas, "9000.01", "PLAZO")).toThrow();
    expect(() => rebajarCuotas(cuotas, "9000", "CUOTA")).toThrow();
  });
});

describe("refinanciar: interés solo sobre el capital", () => {
  it("financia todo pero cobra el interés sobre la base indicada", () => {
    const r = armarCuotas({ capital: "10500", interesPct: 10, cuotas: 3, frecuencia: "MENSUAL", desde: "2026-01-15", baseInteres: "10000" });
    expect(r.capital).toBe("10500.00");
    expect(r.interes).toBe("1000.00");
    expect(r.total).toBe("11500.00");
  });
});

describe("devolución de mercancía financiada", () => {
  const cal = [{ numero: 1, monto: "3000", pagado: "3000" }, { numero: 2, monto: "3000", pagado: "1000" }, { numero: 3, monto: "3000", pagado: "0" }];
  it("rebaja desde la última cuota sin bajar lo ya pagado", () => {
    expect(rebajarDesdeElFinal(cal, "4500")).toEqual({ cuotas: [{ numero: 1, monto: "3000.00" }, { numero: 2, monto: "1500.00" }, { numero: 3, monto: "0.00" }], sobra: "0.00" });
  });
  it("lo que pasa de lo que falta por pagar sobra", () => {
    expect(rebajarDesdeElFinal(cal, "6000").sobra).toBe("1000.00");
  });
});

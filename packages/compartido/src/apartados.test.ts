import { describe, expect, it } from "vitest";
import { liquidarCancelacion, saldoApartado, codigoApartado } from "./apartados.js";

describe("cancelar un apartado", () => {
  it("la tienda retiene el porcentaje y devuelve el resto", () => {
    expect(liquidarCancelacion("5000.00", 10)).toEqual({ penalidad: "500.00", devuelto: "4500.00" });
    expect(liquidarCancelacion("1234.56", 10)).toEqual({ penalidad: "123.46", devuelto: "1111.10" }); // 123.456 sube al centavo
  });
  it("sin penalidad se devuelve todo; con 100 % no se devuelve nada", () => {
    expect(liquidarCancelacion("800", 0)).toEqual({ penalidad: "0.00", devuelto: "800.00" });
    expect(liquidarCancelacion("800", 100)).toEqual({ penalidad: "800.00", devuelto: "0.00" });
  });
  it("lo retenido más lo devuelto es siempre lo abonado", () => {
    for (const [p, pct] of [["0.01", 10], ["99.99", 33.3], ["15000", 7.5]] as const) {
      const r = liquidarCancelacion(p, pct);
      expect(Math.round((Number(r.penalidad) + Number(r.devuelto)) * 100)).toBe(Math.round(Number(p) * 100));
    }
  });
  it("rechaza porcentajes imposibles", () => {
    expect(() => liquidarCancelacion("100", -1)).toThrow();
    expect(() => liquidarCancelacion("100", 101)).toThrow();
  });
});

describe("saldo y código", () => {
  it("el saldo no baja de cero", () => {
    expect(saldoApartado("1000", "250.50")).toBe("749.50");
    expect(saldoApartado("1000", "1200")).toBe("0.00");
  });
  it("el código lleva ceros", () => { expect(codigoApartado(7)).toBe("APA-0007"); });
});

import { describe, expect, it } from "vitest";
import { cuadrarAsiento, saldoSegun } from "./asientos.js";

const A = "0190a000-0000-7000-8000-000000000001", B = "0190a000-0000-7000-8000-000000000002";
describe("partida doble", () => {
  it("acepta un asiento cuadrado y redondea a dos decimales", () => {
    const r = cuadrarAsiento([{ cuentaId: A, debe: "1500.5" }, { cuentaId: B, haber: 1000 }, { cuentaId: B, haber: "500.50", descripcion: "  resto " }]);
    expect(r.total).toBe("1500.50");
    expect(r.lineas[0]).toEqual({ cuentaId: A, debe: "1500.50", haber: "0.00", descripcion: null });
    expect(r.lineas[2]!.descripcion).toBe("resto");
  });
  it("rechaza lo que no cuadra, una sola línea, líneas con debe y haber o sin monto, y negativos", () => {
    expect(() => cuadrarAsiento([{ cuentaId: A, debe: 100 }, { cuentaId: B, haber: 99.99 }])).toThrow(/no cuadra/);
    expect(() => cuadrarAsiento([{ cuentaId: A, debe: 100 }])).toThrow(/dos líneas/);
    expect(() => cuadrarAsiento([{ cuentaId: A, debe: 100, haber: 100 }, { cuentaId: B, haber: 0 }])).toThrow(/Línea 1/);
    expect(() => cuadrarAsiento([{ cuentaId: A, debe: 100 }, { cuentaId: B }])).toThrow(/Línea 2/);
    expect(() => cuadrarAsiento([{ cuentaId: A, debe: -5 }, { cuentaId: B, haber: -5 }])).toThrow(/negativos/);
  });
  it("el saldo sigue la naturaleza de la cuenta", () => {
    expect(saldoSegun("DEUDORA", 300, 100).toFixed(2)).toBe("200.00");
    expect(saldoSegun("ACREEDORA", 300, 100).toFixed(2)).toBe("-200.00");
  });
});

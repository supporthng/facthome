import { describe, expect, it } from "vitest";
import { arbolDeSaldos, movimientoDeTipo, netoDeTipo, type CuentaE } from "./estados.js";

const k = (id: string, codigo: string, tipo: string, naturaleza: string, padreId: string | null, detalle = true): CuentaE =>
  ({ id, codigo, nombre: id, tipo, naturaleza, padreId, detalle, activa: true });
const cuentas = [
  k("act", "1", "ACTIVO", "DEUDORA", null, false), k("caja", "1.1", "ACTIVO", "DEUDORA", "act"), k("dep", "1.2", "ACTIVO", "ACREEDORA", "act"),
  k("cap", "3", "CAPITAL", "ACREEDORA", null, false), k("aporte", "3.1", "CAPITAL", "ACREEDORA", "cap"),
  k("ing", "4", "INGRESO", "ACREEDORA", null, false), k("ventas", "4.1", "INGRESO", "ACREEDORA", "ing"), k("devol", "4.2", "INGRESO", "DEUDORA", "ing"),
  k("gas", "6", "GASTO", "DEUDORA", null, false), k("alq", "6.1", "GASTO", "DEUDORA", "gas"),
];
const s = (debeAntes: number, haberAntes: number, debe: number, haber: number) => ({ antes: { debe: debeAntes, haber: haberAntes }, periodo: { debe, haber } });

describe("estados financieros", () => {
  // antes: aporte 1000 a caja. En el período: venta 500 en efectivo, devolución 50, alquiler 200, depreciación 30 (contra gasto)
  const filas = arbolDeSaldos(cuentas, new Map([
    ["caja", s(1000, 0, 500, 250)], ["aporte", s(0, 1000, 0, 0)], ["ventas", s(0, 0, 0, 500)], ["devol", s(0, 0, 50, 0)],
    ["alq", s(0, 0, 230, 0)], ["dep", s(0, 0, 0, 30)],
  ]));
  const f = (id: string) => filas.find((x) => x.id === id)!;
  it("los grupos suman a sus hijas y el saldo sigue la naturaleza", () => {
    expect(f("caja").saldo).toBe("1250.00");
    expect(f("dep").saldo).toBe("30.00"); // acreedora dentro de un grupo deudor: resta
    expect(f("act").saldo).toBe("1220.00");
    expect(f("ing").saldo).toBe("450.00"); // ventas menos devoluciones
    expect(f("caja").saldoAntes).toBe("1000.00");
    expect(filas.map((x) => x.codigo)).toEqual(["1", "1.1", "1.2", "3", "3.1", "4", "4.1", "4.2", "6", "6.1"]);
  });
  it("la utilidad y la ecuación contable cuadran", () => {
    const utilidad = movimientoDeTipo(filas, "INGRESO").plus(movimientoDeTipo(filas, "GASTO")).neg();
    expect(utilidad.toFixed(2)).toBe("220.00");
    const activo = netoDeTipo(filas, "ACTIVO"), capital = netoDeTipo(filas, "CAPITAL").neg();
    const resultado = netoDeTipo(filas, "INGRESO").plus(netoDeTipo(filas, "GASTO")).neg();
    expect(activo.toFixed(2)).toBe(capital.plus(resultado).toFixed(2));
  });
});

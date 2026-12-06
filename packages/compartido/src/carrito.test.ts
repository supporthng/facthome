import { describe, expect, it } from "vitest";
import { cotizarCarrito, type LineaCarrito } from "./carrito.js";

const linea = (extra: Partial<LineaCarrito> = {}): LineaCarrito => ({
  cantidad: "2", precio: "100.00", tasaItbis: "0.18", precioIncluyeItbis: true, nombre: "Producto", ...extra,
});

describe("descuento por nivel de precio (precios 2 y 3 como % sobre el precio 1)", () => {
  it("cobra el precio 1 y marca el descuento en la línea", () => {
    const r = cotizarCarrito([linea({ descuentoNivelPct: "10" })]);
    expect(r.lineas[0]!.descuentoNivel).toBe("20.00");   // 10 % de 200
    expect(r.lineas[0]!.calc.descuento).toBe("20.00");
    expect(r.totales.total).toBe("180.00");
  });

  it("el precio con descuento queda en múltiplo de 5", () => {
    // 13 % menos que 2,420 = 2,105.40 → 2,105
    const r = cotizarCarrito([linea({ cantidad: "1", precio: "2420.00", descuentoNivelPct: "13" })]);
    expect(r.totales.total).toBe("2105.00");
    // por unidad: 105 − 13 % = 91.35 → 90, por 3 unidades = 270
    const r3 = cotizarCarrito([linea({ cantidad: "3", precio: "105.00", descuentoNivelPct: "13" })]);
    expect(r3.totales.total).toBe("270.00");
  });

  it("sin porcentaje no cambia nada", () => {
    const r = cotizarCarrito([linea()]);
    expect(r.lineas[0]!.descuentoNivel).toBe("0.00");
    expect(r.totales.total).toBe("200.00");
  });

  it("un descuento manual reemplaza al del nivel (no se acumulan)", () => {
    const r = cotizarCarrito([linea({ descuentoNivelPct: "10", descuentoManual: "5.00" })]);
    expect(r.lineas[0]!.descuentoNivel).toBe("0.00");
    expect(r.totales.total).toBe("195.00");
  });

  it("base e ITBIS cuadran con el total", () => {
    const r = cotizarCarrito([linea({ cantidad: "3", precio: "59.90", descuentoNivelPct: "12.5" })]);
    const c = r.lineas[0]!.calc;
    expect(Number(c.base) + Number(c.itbis)).toBeCloseTo(Number(c.total), 2);
  });

  it("reparte el descuento general entre las líneas y la suma es exacta", () => {
    const r = cotizarCarrito([linea({ precio: "1000.00", cantidad: "1" }), linea({ precio: "2000.00", cantidad: "1" }), linea({ precio: "333.33", cantidad: "3" })], "100");
    const total = r.lineas.reduce((a, l) => a + Number(l.descuentoGeneral), 0);
    expect(total.toFixed(2)).toBe("100.00");
    expect(r.lineas[1].descuentoGeneral).toBe("50.00");
    expect(Number(r.totales.descuento)).toBeCloseTo(100, 2);
  });
  it("el descuento general no puede pasar del importe", () => {
    expect(() => cotizarCarrito([linea({ precio: "100.00", cantidad: "1" })], "150")).toThrow(/supera el importe/);
  });
});

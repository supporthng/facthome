import { describe, expect, it } from "vitest";
import { combinaciones, codigoVariante, nombreVariante, prefijoDeModelo, siglaColor } from "./boutique.js";
import { PATRONES_128, anchurasCode128, esCode128B, simbolosCode128, svgCode128 } from "./codigo128.js";

describe("variantes de boutique", () => {
  it("combina tallas y colores sin repetir", () => {
    expect(combinaciones(["38", "39", "38"], ["Negro", "Rojo"])).toHaveLength(4);
    expect(combinaciones([], ["Negro", "Rojo"]).map((c) => c.color)).toEqual(["Negro", "Rojo"]);
    expect(combinaciones(["S", "M"], [])).toEqual([{ talla: "S", color: "" }, { talla: "M", color: "" }]);
    expect(combinaciones([], [])).toEqual([{ talla: "", color: "" }]);
  });
  it("nombres y códigos", () => {
    expect(nombreVariante("Sandalia Mía", "Negro", "38")).toBe("Sandalia Mía Negro 38");
    expect(nombreVariante("Cartera Eva", "Rojo", "")).toBe("Cartera Eva Rojo");
    expect(siglaColor("Negro")).toBe("NEG");
    expect(siglaColor("Azul marino")).toBe("AZM");
    expect(prefijoDeModelo("Sandalia Mía")).toBe("SANDMIA");
    expect(codigoVariante("SANDMIA", "Negro", "38")).toBe("SANDMIA-NEG-38");
    expect(codigoVariante("CAR", "Rojo", "")).toBe("CAR-ROJ");
  });
});

describe("Code 128", () => {
  it("107 patrones, cada uno suma 11 módulos (la parada 13)", () => {
    expect(PATRONES_128).toHaveLength(107);
    PATRONES_128.forEach((p, i) => expect([...p].reduce((a, n) => a + Number(n), 0)).toBe(i === 106 ? 13 : 11));
  });
  it("el dígito de control es el estándar", () => {
    // «A»: inicio B (104) + 33*1 = 137 → 137 mod 103 = 34
    expect(simbolosCode128("A")).toEqual([104, 33, 34, 106]);
    expect(esCode128B("SAND-NEG-38")).toBe(true);
    expect(esCode128B("")).toBe(false);
    expect(esCode128B("ñ")).toBe(false);
  });
  it("el ancho total es 11 módulos por símbolo más la parada", () => {
    const a = anchurasCode128("AB");
    expect(a.reduce((x, y) => x + y, 0)).toBe(11 * 4 + 13);
    expect(svgCode128("AB")).toContain("<rect");
  });
});

import { describe, expect, it } from "vitest";
import { enteroEnLetras, llenarPlantilla, montoEnLetras } from "./contrato-legal.js";

describe("números en letras", () => {
  it.each([
    [1, "UNO"], [15, "QUINCE"], [21, "VEINTIUNO"], [30, "TREINTA"], [31, "TREINTA Y UNO"], [100, "CIEN"], [101, "CIENTO UNO"], [500, "QUINIENTOS"],
    [1000, "MIL"], [1001, "MIL UNO"], [2021, "DOS MIL VEINTIUNO"], [21000, "VEINTIÚN MIL"], [31000, "TREINTA Y UN MIL"], [100000, "CIEN MIL"],
    [1_000_000, "UN MILLÓN"], [2_500_000, "DOS MILLONES QUINIENTOS MIL"], [21_000_000, "VEINTIÚN MILLONES"],
  ])("%d → %s", (n, t) => expect(enteroEnLetras(n)).toBe(t));
  it("monto de pagaré con centavos", () => {
    expect(montoEnLetras("25754.40")).toBe("VEINTICINCO MIL SETECIENTOS CINCUENTA Y CUATRO PESOS DOMINICANOS CON 40/100");
    expect(montoEnLetras(1)).toBe("UN PESO DOMINICANO CON 00/100");
    expect(montoEnLetras(21)).toBe("VEINTIÚN PESOS DOMINICANOS CON 00/100");
    expect(montoEnLetras(1_000_000)).toBe("UN MILLÓN DE PESOS DOMINICANOS CON 00/100");
    expect(montoEnLetras(0.5)).toBe("CERO PESOS DOMINICANOS CON 50/100");
  });
});

describe("plantilla", () => {
  it("llena las variables, deja raya en las vacías y no toca las desconocidas", () => {
    expect(llenarPlantilla("{{cliente}} · {{garante}} · {{otra}}", { cliente: "Juan", garante: null })).toBe("Juan · ________________ · {{otra}}");
  });
});

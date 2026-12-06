import { describe, expect, it } from "vitest";
import { modulosDeEmpresa, tieneModulo } from "./modulos-empresa.js";

describe("módulos de la empresa", () => {
  it("un módulo extra solo existe si se enciende", () => {
    expect(tieneModulo("BOUTIQUE", "TIENDA")).toBe(false);
    expect(tieneModulo("BOUTIQUE", "TIENDA", ["BOUTIQUE"])).toBe(true);
    expect(tieneModulo("BOUTIQUE", "MUEBLERIA", ["BOUTIQUE"])).toBe(true);
  });
  it("sin duplicados y se ignora lo desconocido", () => {
    expect(modulosDeEmpresa("TIENDA", ["BOUTIQUE", "BOUTIQUE", "OTRO"])).toEqual(["BOUTIQUE"]);
    expect(modulosDeEmpresa("TIENDA", ["OTRO"])).toEqual([]);
  });
  it("los módulos quitados de FactHome (mesas, lavado, gomera, salón) se ignoran", () => {
    expect(modulosDeEmpresa("TIENDA", ["MESAS", "GOMERA", "LAVADO", "SALON"])).toEqual([]);
  });
});

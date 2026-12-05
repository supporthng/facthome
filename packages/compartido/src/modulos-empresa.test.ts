import { describe, expect, it } from "vitest";
import { modulosDeEmpresa, tieneMesas, tieneModulo } from "./modulos-empresa.js";
import { TIPOS_NEGOCIO, esNegocioDeMesas } from "./tipo-negocio.js";

describe("módulos de la empresa", () => {
  it("sin extras, tieneMesas coincide exactamente con esNegocioDeMesas para cada tipo", () => {
    for (const t of TIPOS_NEGOCIO) expect(tieneMesas(t)).toBe(esNegocioDeMesas(t));
    expect(tieneMesas(null)).toBe(false);
    expect(tieneMesas(undefined, [])).toBe(false);
  });
  it("un tipo sin mesas las enciende con el módulo extra", () => {
    expect(tieneMesas("TIENDA", ["MESAS"])).toBe(true);
    expect(tieneMesas("FARMACIA", ["MESAS"])).toBe(true);
  });
  it("un módulo extra solo existe si se enciende", () => {
    expect(tieneModulo("SALON", "TIENDA")).toBe(false);
    expect(tieneModulo("SALON", "TIENDA", ["SALON"])).toBe(true);
  });
  it("sin duplicados y se ignora lo desconocido", () => {
    expect(modulosDeEmpresa("BAR", ["MESAS", "MESAS", "OTRO"])).toEqual(["MESAS"]);
    expect(modulosDeEmpresa("TIENDA", ["OTRO"])).toEqual([]);
  });
  it("los módulos quitados de FactHome (lavado, gomera) se ignoran", () => {
    expect(modulosDeEmpresa("TIENDA", ["GOMERA", "LAVADO"])).toEqual([]);
  });
});

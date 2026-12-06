import { describe, expect, it } from "vitest";
import { esMuebleria, TIPOS_NEGOCIO } from "./tipo-negocio.js";

describe("tipo de negocio", () => {
  it("solo MUEBLERIA es mueblería", () => {
    expect(esMuebleria("MUEBLERIA")).toBe(true);
    expect(esMuebleria("TIENDA")).toBe(false);
    expect(TIPOS_NEGOCIO).toContain("MUEBLERIA");
  });
  it("FactHome no tiene tipos de farmacia ni de mesas", () => {
    for (const t of ["FARMACIA", "RESTAURANTE", "BAR", "DISCOTECA", "COMIDA_RAPIDA"]) expect(TIPOS_NEGOCIO as readonly string[]).not.toContain(t);
  });
});

import { describe, expect, it } from "vitest";
import { EDICIONES, edicionPorId, nombreEdicion, tituloPorTipo } from "./ediciones.js";
import { TIPOS_NEGOCIO } from "./tipo-negocio.js";

describe("ediciones", () => {
  it("cada edición apunta a un tipo de negocio que existe y tiene id y slug únicos", () => {
    for (const e of EDICIONES) expect(TIPOS_NEGOCIO).toContain(e.tipoNegocio);
    expect(new Set(EDICIONES.map((e) => e.id)).size).toBe(EDICIONES.length);
    expect(new Set(EDICIONES.map((e) => e.slug)).size).toBe(EDICIONES.length);
  });
  it("mueblería y bar/restaurante son derivados y fijan su tipo de negocio", () => {
    expect(edicionPorId("MUEBLERIA")?.tipoNegocio).toBe("MUEBLERIA");
    expect(edicionPorId("BAR_RESTAURANTE")?.tipoNegocio).toBe("RESTAURANTE");
  });
  it("farmacia es una edición derivada", () => {
    expect(edicionPorId("FARMACIA")?.tipoNegocio).toBe("FARMACIA");
    expect(edicionPorId("AUTOLAVADO")?.tipoNegocio).toBe("TIENDA");
    expect(edicionPorId("AUTOLAVADO")?.modulos).toEqual(["LAVADO"]);
    expect(nombreEdicion("FARMACIA")).toBe("FactHome Farmacia");
  });
  it("peluquería y barbería son ediciones que encienden el módulo SALON", () => {
    for (const id of ["PELUQUERIA", "BARBERIA"]) {
      expect(edicionPorId(id)?.tipoNegocio).toBe("TIENDA");
      expect(edicionPorId(id)?.modulos).toEqual(["SALON"]);
    }
    expect(nombreEdicion("BARBERIA")).toBe("FactHome Barbería");
  });
  it("boutique enciende solo su módulo", () => {
    expect(edicionPorId("BOUTIQUE")?.modulos).toEqual(["BOUTIQUE"]);
    expect(nombreEdicion("BOUTIQUE")).toBe("FactHome Boutique");
  });
  it("gomera enciende neumáticos y servicios de taller", () => {
    expect(edicionPorId("GOMERA")?.modulos).toEqual(["GOMERA", "LAVADO"]);
    expect(nombreEdicion("GOMERA")).toBe("FactHome Gomera");
  });
  it("comercio es la edición de abarrotes, supermercado y licorería: tipo tienda y sin módulos extra", () => {
    expect(edicionPorId("COMERCIO")?.tipoNegocio).toBe("TIENDA");
    expect(edicionPorId("COMERCIO")?.modulos).toBeUndefined();
    expect(nombreEdicion("COMERCIO")).toBe("FactHome Comercio");
  });
  it("abarrotes, supermercado y licorería son FactHome a secas (no tienen edición)", () => {
    for (const id of ["ABARROTES", "LICORERIA", "SUPERMERCADO"]) expect(edicionPorId(id)).toBeUndefined();
  });
  it("sin edición (o una desconocida) es FactHome estándar", () => {
    expect(nombreEdicion(null)).toBe("FactHome");
    expect(nombreEdicion("XYZ")).toBe("FactHome");
    expect(nombreEdicion("MUEBLERIA")).toBe("FactHome Mueblería");
  });
  it("el título de la ventana lleva el tipo de negocio; la tienda es FactHome a secas", () => {
    expect(tituloPorTipo("FARMACIA")).toBe("FactHome Farmacia");
    expect(tituloPorTipo("MUEBLERIA")).toBe("FactHome Mueblería");
    expect(tituloPorTipo("TIENDA")).toBe("FactHome");
    expect(tituloPorTipo(null)).toBe("FactHome");
    for (const t of TIPOS_NEGOCIO) expect(tituloPorTipo(t).startsWith("FactHome")).toBe(true);
  });
});

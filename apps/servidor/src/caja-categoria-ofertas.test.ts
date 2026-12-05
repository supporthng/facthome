import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const fuente = readFileSync(join(__dirname, "../../terminal/src/Catalogo.tsx"), "utf8").replace(/\r\n/g, "\n");

describe("Caja · categoría Ofertas", () => {
  it("la categoría Ofertas va antes de «Todas» y solo aparece si hay ofertas", () => {
    expect(fuente).toContain("enOferta.size > 0");
    expect(fuente.indexOf("Ofertas <span>")).toBeLessThan(fuente.indexOf("Todas <span>"));
  });
  it("lista solo productos con oferta vigente y con existencias de oferta", () => {
    expect(fuente).toContain("function ofertaActiva(");
    expect(fuente).toContain("ofertaVigente(o, ahora)");
    expect(fuente).toContain("categoria === CAT_OFERTAS ? enOferta.has(p.presentacionId)");
  });
});

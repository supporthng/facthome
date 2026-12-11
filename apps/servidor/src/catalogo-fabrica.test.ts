import { describe, expect, it } from "vitest";
import { CATALOGO_FABRICA, USOS, compararCodigos, naturalezaDe } from "./catalogo-fabrica.js";

describe("catálogo de cuentas de fábrica", () => {
  it("cada cuenta cuelga de una que existe antes, de grupo, y los códigos no se repiten", () => {
    const vistos = new Map<string, boolean>();
    for (const c of CATALOGO_FABRICA) {
      expect(vistos.has(c.codigo)).toBe(false);
      if (c.padre) {
        expect(vistos.has(c.padre)).toBe(true);
        expect(CATALOGO_FABRICA.find((x) => x.codigo === c.padre)!.detalle).toBe(false);
      }
      vistos.set(c.codigo, true);
    }
    expect(CATALOGO_FABRICA.filter((c) => !c.padre).map((c) => c.tipo)).toEqual(["ACTIVO", "PASIVO", "CAPITAL", "INGRESO", "COSTO", "GASTO"]);
  });
  it("cada uso de los asientos automáticos tiene exactamente una cuenta de detalle del tipo correcto", () => {
    for (const u of USOS) {
      const cs = CATALOGO_FABRICA.filter((c) => c.uso === u.uso);
      expect(cs, u.uso).toHaveLength(1);
      expect(cs[0]!.detalle).toBe(true);
      expect(cs[0]!.tipo).toBe(u.tipo);
    }
    expect(CATALOGO_FABRICA.filter((c) => c.uso).length).toBe(USOS.length);
  });
  it("naturaleza: la normal de su tipo, salvo las cuentas que restan (depreciación acumulada, devoluciones)", () => {
    const de = (cod: string) => CATALOGO_FABRICA.find((c) => c.codigo === cod)!;
    expect(de("1.1.01").naturaleza).toBe("DEUDORA");
    expect(de("2.1.02").naturaleza).toBe("ACREEDORA");
    expect(de("1.2.05").naturaleza).toBe("ACREEDORA");
    expect(de("4.2").naturaleza).toBe("DEUDORA");
    expect(naturalezaDe("GASTO")).toBe("DEUDORA");
  });
  it("ordena los códigos como números", () => {
    expect(["1.1.10", "1.1.9", "1.2", "1", "1.1"].sort(compararCodigos)).toEqual(["1", "1.1", "1.1.9", "1.1.10", "1.2"]);
  });
});

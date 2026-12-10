import { describe, expect, it } from "vitest";
import { ROLES_FABRICA } from "./roles-fabrica.js";
import { PERMISOS } from "./sesion.js";

describe("roles de fábrica", () => {
  it("solo usan permisos que existen, sin repetir, y ninguno es administrador completo", () => {
    const ids = new Set(PERMISOS.map((p) => p.id));
    for (const r of ROLES_FABRICA) {
      for (const p of r.permisos) expect(ids.has(p), `${r.nombre}: ${p}`).toBe(true);
      expect(new Set(r.permisos).size).toBe(r.permisos.length);
      expect(r.permisos).not.toContain("*");
    }
  });
  it("el cobrador cobra y ve su ruta; el vendedor no cobra abonos", () => {
    const rol = (n: string) => ROLES_FABRICA.find((r) => r.nombre === n)!.permisos;
    expect(rol("Cobrador")).toEqual(expect.arrayContaining(["cxc.abono", "admin.cobranza"]));
    expect(rol("Vendedor")).not.toContain("cxc.abono");
    expect(rol("Contabilidad y finanzas")).toEqual(expect.arrayContaining(["admin.cxp", "admin.bancos"]));
  });
});

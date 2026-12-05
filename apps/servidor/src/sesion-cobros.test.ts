import { describe, expect, it } from "vitest";
import { permisoDeRuta, tienePermiso, PERMISOS } from "./sesion.js";

// «Cajero de cobros»: cobra abonos y da seguimiento a la mora, pero no anula, ajusta, cambia planes ni recupera mercancía.
describe("permiso admin.cobros", () => {
  const cl = "01900000-0000-7000-8000-0000000000aa";
  it("cobrar y dar seguimiento piden admin.cobros", () => {
    for (const ruta of [`/central/cxc/${cl}/abonos`, `/central/cxc/${cl}/promesas`, `/central/cxc/${cl}/enviar-estado`, `/central/cxc/${cl}/planes/previsualizar`, "/central/cxc-promesas/abc"]) {
      expect(permisoDeRuta("POST", ruta) ?? permisoDeRuta("DELETE", ruta)).toBe("admin.cobros");
    }
    expect(permisoDeRuta("DELETE", "/central/cxc-promesas/abc")).toBe("admin.cobros");
  });
  it("lo delicado sigue pidiendo admin.cxc", () => {
    for (const ruta of [`/central/cxc/${cl}/abonos/x/anular`, `/central/cxc/${cl}/ajustes`, `/central/cxc/saldos-iniciales`, `/central/cxc/${cl}/planes`,
      `/central/cxc/${cl}/planes/p1/mora`, `/central/cxc/${cl}/planes/p1/cancelar`, `/central/cxc/${cl}/recuperaciones`, "/central/cxc/recuperaciones/r1/aplicar", "/central/cxc/config/planes", "/central/cxc/config/credito"]) {
      expect(permisoDeRuta("POST", ruta), ruta).toBe("admin.cxc");
    }
    expect(permisoDeRuta("PUT", `/central/cxc/${cl}/credito`)).toBe("admin.cxc");
    expect(permisoDeRuta("PUT", "/central/cxc/config/credito")).toBe("admin.cxc");
    expect(permisoDeRuta("PUT", "/central/cxc/config/planes/p1")).toBe("admin.cxc");
  });
  it("quien tenía admin.cxc sigue pudiendo cobrar; admin.cobros solo no entra a lo delicado", () => {
    expect(tienePermiso(["admin.cxc"], "admin.cobros")).toBe(true);
    expect(tienePermiso(["admin.cobros"], "admin.cobros")).toBe(true);
    expect(tienePermiso(["admin.cobros"], "admin.cxc")).toBe(false);
    expect(tienePermiso(["venta.crear"], "admin.cobros")).toBe(false);
    expect(tienePermiso(["*"], "admin.cobros")).toBe(true);
  });
  it("aparece en el catálogo de permisos para armar roles", () => {
    expect(PERMISOS.some((p) => p.id === "admin.cobros")).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { MODULOS_EXTRA, esPlanBasico, moduloQueFalta, modulosNoIncluidos, seccionLicenciada } from "./planes.js";

describe("plan básico", () => {
  it("las licencias de siempre (sin BASICO) traen todo", () => {
    expect(esPlanBasico([])).toBe(false);
    expect(seccionLicenciada("nomina", [])).toBe(true);
    expect(moduloQueFalta("/central/contabilidad/cuentas", null)).toBeNull();
    expect(modulosNoIncluidos(undefined)).toEqual([]);
  });

  it("el básico esconde y bloquea los módulos que no trae", () => {
    const m = ["BASICO"];
    expect(seccionLicenciada("vender", m)).toBe(true);
    expect(seccionLicenciada("cartera-contratos", m)).toBe(true);
    expect(seccionLicenciada("entregas", m)).toBe(true);
    expect(seccionLicenciada("nomina", m)).toBe(false);
    expect(seccionLicenciada("interesados", m)).toBe(false);
    expect(moduloQueFalta("/central/nomina/empleados", m)?.id).toBe("NOMINA");
    expect(moduloQueFalta("/central/cxc/recordatorios", m)?.id).toBe("CREDITO");
    expect(moduloQueFalta("/central/precios/exhibicion", m)?.id).toBe("INVENTARIO");
    // lo esencial sigue: ventas, cuentas por cobrar, contratos, cobros, entregas, colecciones, fiscal
    for (const r of ["/central/por-cobrar", "/central/cxc/clientes", "/central/cxc/solicitudes", "/central/entregas", "/central/colecciones", "/central/fiscal", "/central/precios"]) {
      expect(moduloQueFalta(r, m)).toBeNull();
    }
    expect(modulosNoIncluidos(m)).toHaveLength(MODULOS_EXTRA.length);
  });

  it("un módulo agregado al básico se puede usar", () => {
    const m = ["BASICO", "CRM", "NOMINA"];
    expect(seccionLicenciada("campanas", m)).toBe(true);
    expect(moduloQueFalta("/central/crm/campanas", m)).toBeNull();
    expect(moduloQueFalta("/central/nomina/vacaciones", m)).toBeNull();
    expect(moduloQueFalta("/central/cxp", m)?.id).toBe("FINANZAS");
    expect(modulosNoIncluidos(m).map((x) => x.id)).not.toContain("CRM");
  });

  it("cada pantalla está en un solo módulo", () => {
    const todas = MODULOS_EXTRA.flatMap((x) => x.secciones);
    expect(new Set(todas).size).toBe(todas.length);
  });
});

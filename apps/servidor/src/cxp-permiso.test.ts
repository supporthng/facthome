import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

describe("cuentas por pagar", () => {
  it("leer y pagar pide el permiso de cuentas por pagar", () => {
    expect(permisoDeRuta("GET", "/central/cxp")).toBe("admin.cxp");
    expect(permisoDeRuta("GET", "/central/cxp/proveedores/0190")).toBe("admin.cxp");
    expect(permisoDeRuta("POST", "/central/cxp/pagos")).toBe("admin.cxp");
    expect(permisoDeRuta("POST", "/central/cxp/pagos/0190/anular")).toBe("admin.cxp");
  });
  it("bancos pide su permiso, también para leer; la lista corta de cuentas va con el permiso de quien paga o deposita", () => {
    expect(permisoDeRuta("GET", "/central/bancos/cuentas")).toBe("admin.bancos");
    expect(permisoDeRuta("POST", "/central/bancos/transferencias")).toBe("admin.bancos");
    expect(permisoDeRuta("GET", "/central/cxp/cuentas-bancarias")).toBe("admin.cxp");
    expect(permisoDeRuta("GET", "/central/cierres/cuentas-bancarias")).toBe("admin.cierres");
  });
  it("caja chica: el responsable anota gastos; crear y reponer va con el permiso de bancos", () => {
    expect(permisoDeRuta("GET", "/central/caja-chica")).toBe("admin.cajachica");
    expect(permisoDeRuta("GET", "/central/contabilidad/cuentas")).toBe("admin.contabilidad");
    expect(permisoDeRuta("GET", "/central/dgii/606")).toBe("admin.fiscal");
    expect(permisoDeRuta("GET", "/central/nomina/empleados")).toBe("admin.nomina");
    expect(permisoDeRuta("POST", "/central/crm/interesados")).toBe("admin.crm");
    expect(permisoDeRuta("PUT", "/central/contabilidad/usos/CAJA")).toBe("admin.contabilidad");
    expect(permisoDeRuta("POST", "/central/caja-chica/0190/gastos")).toBe("admin.cajachica");
    expect(permisoDeRuta("POST", "/central/bancos/caja-chica")).toBe("admin.bancos");
    expect(permisoDeRuta("POST", "/central/bancos/caja-chica/0190/reponer")).toBe("admin.bancos");
  });
});

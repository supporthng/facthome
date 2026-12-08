import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

describe("fotos de la cédula de la solicitud de crédito", () => {
  it("solo las ve quien revisa el crédito; la lista de solicitudes la lee cualquiera con sesión", () => {
    expect(permisoDeRuta("GET", "/central/cxc/solicitudes/0190/cedula")).toBe("admin.cxc");
    expect(permisoDeRuta("GET", "/central/cxc/solicitudes")).toBeNull();
    expect(permisoDeRuta("POST", "/central/cxc/solicitudes/0190/revisar")).toBe("admin.cxc");
    expect(permisoDeRuta("GET", "/central/cxc/solicitudes/0190/evaluacion")).toBe("admin.cxc");
  });
});

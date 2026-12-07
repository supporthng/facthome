import { describe, expect, it } from "vitest";
import { enlaceWhatsApp, numeroWhatsApp, textoRecordatorio } from "./whatsapp.js";

describe("whatsapp", () => {
  it("pone el 1 a los números de RD y descarta los incompletos", () => {
    expect(numeroWhatsApp("809-555-0101")).toBe("18095550101");
    expect(numeroWhatsApp("(829) 555 0303")).toBe("18295550303");
    expect(numeroWhatsApp("+1 849 555 0000")).toBe("18495550000");
    expect(numeroWhatsApp("555-0101")).toBeNull();
    expect(enlaceWhatsApp(null, "hola")).toBeNull();
  });
  it("el recordatorio dice lo vencido o la próxima cuota", () => {
    const base = { empresa: "Mueblería Demo", cliente: "Juan Pérez", contrato: "CON-0012", cuotasVencidas: 0, diasAtraso: 0 };
    expect(textoRecordatorio({ ...base, vencido: 0, proxima: { vence: "2026-12-11", monto: "2843.00" } })).toContain("próxima cuota de RD$ 2,843.00");
    const v = textoRecordatorio({ ...base, vencido: "5686", cuotasVencidas: 2, diasAtraso: 35, proxima: null, moraPorCobrar: "312.50" });
    expect(v).toContain("2 cuotas vencidas");
    expect(v).toContain("35 días de atraso");
    expect(v).toContain("Saludos, Juan."); // solo el primer nombre
    expect(v).not.toContain("Pérez");
  });
});

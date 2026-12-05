import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Fecha de entrega estimada en las cotizaciones: solo mueblería y solo informa (lee la disponibilidad; no cambia la cotización).
describe("entrega estimada en la cotización", () => {
  const cot = leer("../../admin/src/paginas/Cotizaciones.tsx");
  it("el panel solo se dibuja en mueblería y con líneas de producto", () => {
    expect(cot).toMatch(/r\.tipoNegocio === "MUEBLERIA"/);
    expect(cot).toMatch(/\{esMuebleria && lineas\.some\(\(l\) => l\.presentacionId\) && \(/);
    expect(cot).toMatch(/<EntregaEstimada /);
  });
  it("no cambia lo que se guarda ni lo que se envía por WhatsApp", () => {
    expect(cot).not.toMatch(/entregaEstimada|fechaEntrega/);
  });
  it("la lectura de disponibilidad es de solo lectura", () => {
    const oc = leer("./rutas/central-ordenes-compra.ts");
    const i = oc.indexOf('"/central/ordenes-compra/disponibilidad"');
    const j = oc.indexOf("app.", i + 10);
    expect(oc.slice(i, j < 0 ? undefined : j)).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s/i);
  });
});

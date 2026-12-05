import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Garantía extendida ligada a su factura: opcional, solo en la tabla de extensiones, sin tocar el camino de ventas ni a Comercio.
describe("garantía extendida ligada a la factura", () => {
  it("la migración solo agrega una columna opcional a garantia_extensiones", () => {
    const sql = leer("../../../db/migrations/0179_garantia_extension_factura.sql").replace(/--.*$/gm, "");
    expect(sql).toMatch(/ALTER TABLE garantia_extensiones ADD COLUMN IF NOT EXISTS venta_id UUID REFERENCES ventas\(id\);/);
    expect(sql.match(/ALTER TABLE/gi)?.length).toBe(1);
    expect(sql).not.toMatch(/NOT NULL/i);
  });
  it("extender valida la factura (de la empresa, de su sucursal y no anulada) y solo la lee", () => {
    const ts = leer("./rutas/central-series.ts");
    const bloque = ts.slice(ts.indexOf('"/central/series/:id/extender"'), ts.indexOf('"/central/series/:id/extensiones"'));
    expect(bloque).toMatch(/ventaId: uuid\.optional\(\)/);
    expect(bloque).toMatch(/su\.empresa_id = \$2/);
    expect(bloque).toMatch(/Esa factura está anulada/);
    expect(bloque).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+(ventas|venta_items|kardex_movimientos|productos|existencias)\b/i);
  });
  it("la ficha sin factura sigue funcionando igual (campo opcional)", () => {
    const tsx = leer("../../admin/src/paginas/Series.tsx");
    expect(tsx).toMatch(/\.\.\.\(factura \? \{ ventaId: factura\.id \} : \{\}\)/);
  });
});

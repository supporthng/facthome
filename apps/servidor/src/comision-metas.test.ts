import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Metas mensuales: solo para ver el avance. No pueden cambiar cómo se calcula ni se paga la comisión.
describe("metas mensuales de cobro por vendedor", () => {
  const ts = leer("./rutas/comision.ts");
  it("la meta vive en una tabla nueva y no altera las existentes", () => {
    const sql = leer("../../../db/migrations/0175_comision_metas.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS comision_metas/);
    expect(sql).not.toMatch(/ALTER TABLE/i);
  });
  it("el cálculo de la comisión (devengarComision) no usa las metas", () => {
    const fn = ts.slice(ts.indexOf("export async function devengarComision"), ts.indexOf("export async function rutasComisiones"));
    expect(fn.length).toBeGreaterThan(300);
    expect(fn).not.toMatch(/comision_metas|meta/i);
  });
  it("el avance del mes solo lee las comisiones", () => {
    const bloque = ts.slice(ts.indexOf('"/central/comisiones/metas"'), ts.indexOf('"/central/comisiones/resumen"'));
    expect(bloque.length).toBeGreaterThan(300);
    expect(bloque).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Garantía extendida: solo mueblería la ofrece en pantalla, cada extensión queda registrada y no se toca el camino de ventas.
describe("garantía extendida", () => {
  it("extender y ver las extensiones piden el permiso de facturas (igual que toda la pantalla de series)", () => {
    expect(permisoDeRuta("POST", "/central/series/abc/extender")).toBe("admin.facturas");
    expect(permisoDeRuta("GET", "/central/series/abc/extensiones")).toBe("admin.facturas");
  });
  it("la migración crea una tabla nueva y no altera las existentes", () => {
    const sql = leer("../../../db/migrations/0176_garantia_extendida.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS garantia_extensiones/);
    expect(sql).not.toMatch(/ALTER TABLE/i);
  });
  it("extender registra la extensión y mueve solo la garantía de esa serie, dentro de una transacción", () => {
    const ts = leer("./rutas/central-series.ts");
    const bloque = ts.slice(ts.indexOf('"/central/series/:id/extender"'), ts.indexOf('"/central/series/:id/extensiones"'));
    expect(bloque).toMatch(/enTransaccion/);
    expect(bloque).toMatch(/FOR UPDATE/);
    expect(bloque).toMatch(/INSERT INTO garantia_extensiones/);
    expect(bloque).toMatch(/UPDATE series_producto SET garantia_hasta = \$2 WHERE id = \$1/);
    expect(bloque).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+(ventas|venta_items|kardex_movimientos|productos|existencias)\b/i);
  });
  it("el botón solo aparece en mueblería", () => {
    const tsx = leer("../../admin/src/paginas/Series.tsx");
    expect(tsx).toMatch(/tipoNegocio === "MUEBLERIA"/);
    expect(tsx).toMatch(/puedeExtender = esMueble && puede\("admin.facturas"\)/);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seccionDisponible } from "@facthome/compartido";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Colecciones de productos (mueblería): no deben tocar el guardado de productos ni aparecer en otros tipos de negocio.
describe("colecciones de productos", () => {
  it("crear y cambiar piden el permiso de productos; leer basta con la sesión (como el catálogo, para cotizar)", () => {
    expect(permisoDeRuta("GET", "/central/colecciones")).toBeNull();
    expect(permisoDeRuta("POST", "/central/colecciones")).toBe("admin.productos");
    expect(permisoDeRuta("PUT", "/central/colecciones/abc")).toBe("admin.productos");
    expect(permisoDeRuta("POST", "/central/colecciones/abc/productos")).toBe("admin.productos");
    expect(permisoDeRuta("PUT", "/central/productos/abc/colecciones")).toBe("admin.productos");
  });
  it("la pantalla es solo de mueblería", () => {
    expect(seccionDisponible("colecciones", "MUEBLERIA")).toBe(true);
    for (const t of ["TIENDA", "FARMACIA", "BAR", "RESTAURANTE"]) expect(seccionDisponible("colecciones", t)).toBe(false);
  });
  it("la migración permite varias colecciones por producto y evita nombres repetidos", () => {
    const sql = leer("../../../db/migrations/0173_colecciones.sql");
    expect(sql).toMatch(/PRIMARY KEY \(coleccion_id, producto_id\)/);
    expect(sql).toMatch(/UNIQUE INDEX IF NOT EXISTS ux_colecciones_nombre ON colecciones \(empresa_id, lower\(nombre\)\)/);
    expect(sql).not.toMatch(/ALTER TABLE productos/i); // no cambia la tabla de productos
  });
  it("la API de colecciones nunca escribe en productos, precios ni existencias", () => {
    const ts = leer("./rutas/central-colecciones.ts");
    expect(ts).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+(productos|presentaciones|precios|existencias)\b/i);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// Productos de mueblería: pantalla propia. La de los demás tipos de negocio (Productos.tsx) y el guardado de productos no se tocan.
describe("productos de mueblería", () => {
  it("guardar la ficha pide el permiso de productos; leerla basta con la sesión (como el catálogo)", () => {
    expect(permisoDeRuta("GET", "/central/productos-mueble/abc")).toBeNull();
    expect(permisoDeRuta("PUT", "/central/productos-mueble/abc")).toBe("admin.productos");
  });

  it("la migración solo agrega una tabla lateral: no cambia productos ni nada existente", () => {
    const sql = leer("../../../db/migrations/0180_producto_mueble.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS producto_mueble/);
    expect(sql).toMatch(/producto_id\s+UUID PRIMARY KEY REFERENCES productos\(id\) ON DELETE CASCADE/);
    expect(sql).not.toMatch(/ALTER TABLE|DROP |DELETE FROM|UPDATE /i);
  });

  it("la API solo escribe en producto_mueble", () => {
    const ts = leer("./rutas/central-producto-mueble.ts");
    expect(ts).toMatch(/INSERT INTO producto_mueble/);
    expect(ts).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+(productos|presentaciones|precios|existencias|codigos_barra)\b/i);
  });

  it("la pantalla de los demás tipos de negocio no cambió: sigue pidiendo 6 a 14 dígitos y no conoce la de mueblería", () => {
    const tsx = leer("../../admin/src/paginas/Productos.tsx");
    expect(tsx).toMatch(/\\d\{6,14\}/);
    expect(tsx).not.toMatch(/ProductosMueble|producto_mueble|productos-mueble|minDigitosCodigo/);
  });

  it("Mueblería (y sin saber el tipo) ve su pantalla; la tienda general sigue con la de siempre", () => {
    const sel = leer("../../admin/src/paginas/ProductosSegunTipo.tsx");
    expect(sel).toMatch(/tipo === "MUEBLERIA" \? <ProductosMueble \/> : <Productos \/>/);
    expect(sel).toMatch(/\.catch\(\(\) => setTipo\("MUEBLERIA"\)\)/);
    const app = leer("../../admin/src/App.tsx");
    expect(app).toMatch(/import\("\.\/paginas\/ProductosSegunTipo"\)/);
  });

  it("en mueblería el código de barras acepta desde 4 dígitos y la ficha se guarda aparte", () => {
    const tsx = leer("../../admin/src/paginas/ProductosMueble.tsx");
    expect(tsx).toMatch(/\/\^\\d\{4,14\}\$\/\.test\(c\)/);
    expect(tsx).toMatch(/\/central\/productos-mueble\//);
    expect(tsx).toMatch(/"\/central\/productos"/); // el producto se crea con la ruta de siempre
  });

  it("la pantalla es una sola página a todo el ancho, sin pestañas, y el ancho completo solo aplica a ella", () => {
    const tsx = leer("../../admin/src/paginas/ProductosMueble.tsx");
    expect(tsx).not.toMatch(/PESTANAS|className="pestanas"/);
    expect(tsx).toMatch(/className="pantalla-mueble"/);
    const css = leer("../../admin/src/estilos.css");
    expect(css).toMatch(/\.contenido main:has\(> \.pantalla-mueble\) \{ max-width: none; \}/);
    expect(css).toMatch(/\.contenido main \{ padding: 28px 32px 60px; max-width: 1400px; \}/); // el ancho de las demás pantallas no cambia
  });
});

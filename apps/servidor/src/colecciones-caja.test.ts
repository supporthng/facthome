import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Colecciones en la caja (mueblería): el catálogo lo comparten todas las ediciones y no debe cambiar.
describe("colecciones en la caja", () => {
  it("la consulta es aparte, solo lee y no toca el catálogo ni su versión", () => {
    const ts = leer("./rutas/caja-colecciones.ts");
    expect(ts).toMatch(/\/cajas\/:cajaId\/colecciones/);
    expect(ts).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s/i);
    const cat = leer("./rutas/productos.ts");
    expect(cat).not.toMatch(/colecciones/i);
  });
  it("leer las colecciones desde la caja no pide permisos de administración", () => {
    expect(permisoDeRuta("GET", "/cajas/abc/colecciones")).toBeNull();
  });
  it("la caja solo las pide en mueblería y el buscador solo suma el texto de la colección", () => {
    const venta = leer("../../terminal/src/Venta.tsx");
    expect(venta).toMatch(/config\.tipoNegocio !== "MUEBLERIA"\) return;/);
    const cat = leer("../../terminal/src/Catalogo.tsx");
    expect(cat).toMatch(/colecciones\?\.\[p\.productoId\] \?\? ""/);
  });
});

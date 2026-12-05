import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seccionDisponible } from "@facthome/compartido";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Órdenes de compra (mueblería): son un documento aparte; no deben mover inventario ni costos, y la mercancía entra solo por Compras.
describe("órdenes de compra a proveedores", () => {
  it("crear, cambiar y recibir piden el permiso de compras; leer basta con la sesión", () => {
    expect(permisoDeRuta("GET", "/central/ordenes-compra")).toBeNull();
    expect(permisoDeRuta("POST", "/central/ordenes-compra")).toBe("admin.compras");
    expect(permisoDeRuta("POST", "/central/ordenes-compra/abc/recibir")).toBe("admin.compras");
    expect(permisoDeRuta("PUT", "/central/ordenes-compra/abc")).toBe("admin.compras");
  });
  it("la pantalla es solo de mueblería", () => {
    expect(seccionDisponible("ordenes-compra", "MUEBLERIA")).toBe(true);
    for (const t of ["TIENDA", "FARMACIA", "BAR", "RESTAURANTE"]) expect(seccionDisponible("ordenes-compra", t)).toBe(false);
  });
  it("la API de órdenes nunca toca inventario, kardex, costos ni la tabla de compras", () => {
    const ts = leer("./rutas/central-ordenes-compra.ts");
    expect(ts).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)\s+(kardex_movimientos|compras|compra_items|productos|presentaciones|existencias|proveedores)\b/i);
  });
  it("la migración no altera tablas existentes y una compra solo se vincula a una orden", () => {
    const sql = leer("../../../db/migrations/0174_ordenes_compra.sql");
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(sql).toMatch(/UNIQUE \(compra_id\)/);
    expect(sql).toMatch(/UNIQUE \(orden_id, presentacion_id\)/);
  });
  it("«por pedir» solo lee: no cambia apartados, inventario ni órdenes", () => {
    const ts = leer("./rutas/central-ordenes-compra.ts");
    const bloque = ts.slice(ts.indexOf("/central/ordenes-compra/por-pedir"), ts.indexOf('app.get("/central/ordenes-compra/:id"'));
    expect(bloque.length).toBeGreaterThan(200);
    expect(bloque).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(permisoDeRuta("GET", "/central/ordenes-compra/por-pedir")).toBeNull();
  });
  it("la fecha de entrega estimada solo lee y no reserva nada", () => {
    const ts = leer("./rutas/central-ordenes-compra.ts");
    const bloque = ts.slice(ts.indexOf('"/central/ordenes-compra/disponibilidad"'), ts.indexOf('app.get("/central/ordenes-compra/:id"'));
    expect(bloque.length).toBeGreaterThan(500);
    expect(bloque).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
    expect(permisoDeRuta("GET", "/central/ordenes-compra/disponibilidad")).toBeNull();
  });
  it("registrar la recepción usa la compra normal (entra al inventario por Compras) y luego la vincula", () => {
    const tsx = leer("../../admin/src/paginas/OrdenesCompra.tsx");
    expect(tsx).toMatch(/"\/central\/compras"/);
    expect(tsx.indexOf('"/central/compras"')).toBeLessThan(tsx.indexOf("/recibir`"));
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { permisoDeRuta } from "./sesion.js";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8");

// Firma digital del cliente al recibir: opcional, en tabla propia, y la constancia en papel sigue valiendo.
describe("firma del cliente en la entrega", () => {
  const ts = leer("./rutas/central-entregas.ts");
  it("la firma vive en una tabla nueva y solo acepta una imagen PNG pequeña", () => {
    const sql = leer("../../../db/migrations/0177_entrega_firmas.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS entrega_firmas/);
    expect(sql).toMatch(/length\(firma\) <= 250000/);
    expect(sql).not.toMatch(/ALTER TABLE/i);
    expect(ts).toMatch(/data:image\\\/png;base64/);
  });
  it("marcar entregada sigue sin exigir la firma", () => {
    const bloque = ts.slice(ts.indexOf('"/central/entregas/:id/entregar"'), ts.indexOf('"/central/entregas/:id/no-entregada"'));
    expect(bloque).toMatch(/firma: z\.string\(\)[^\n]*\.optional\(\)/);
    expect(bloque).toMatch(/if \(b\.firma\)/);
    expect(bloque).toMatch(/recibeNombre: z\.string\(\)\.trim\(\)\.min\(3/);
  });
  it("entregar pide el permiso de entregas; ver la firma basta con la sesión", () => {
    expect(permisoDeRuta("POST", "/central/entregas/abc/entregar")).toBe("admin.entregas");
    expect(permisoDeRuta("GET", "/central/entregas/abc/firma")).toBeNull();
  });
});

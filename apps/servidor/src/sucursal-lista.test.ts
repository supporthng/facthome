import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// Recién instalado: el servidor reconoce su sucursal al momento y «Vender» se abre sola.
describe("sucursal lista al instalar", () => {
  it("al terminar la configuración inicial el servidor resuelve su sucursal local sin esperar el reintento", () => {
    const ts = leer("./rutas/inicio.ts");
    expect(ts).toMatch(/import \{ resolverSucursalLocal \} from "\.\.\/contexto\.js";/);
    expect(ts.indexOf("INSERT INTO sucursales")).toBeLessThan(ts.indexOf("await resolverSucursalLocal()"));
    expect(ts.indexOf("await resolverSucursalLocal()")).toBeLessThan(ts.indexOf("rep.code(201)"));
  });
  it("la configuración inicial sigue creando la sucursal, el almacén y la caja", () => {
    const ts = leer("./rutas/inicio.ts");
    for (const t of ["INSERT INTO sucursales", "INSERT INTO almacenes", "INSERT INTO cajas"]) expect(ts).toContain(t);
  });
  it("la pantalla Vender vuelve a preguntar solo mientras está bloqueada y con tope", () => {
    const tsx = leer("../../admin/src/paginas/Vender.tsx");
    expect(tsx).toMatch(/const bloqueada = !esLocal\(\) && !sucursalPropia\(\);/);
    expect(tsx).toMatch(/if \(!bloqueada\) return;/);
    expect(tsx).toMatch(/if \(\+\+intentos > 30\)/);
    expect(tsx).toMatch(/\/central\/sesion/);
  });
});

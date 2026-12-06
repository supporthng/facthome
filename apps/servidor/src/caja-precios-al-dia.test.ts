import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// La caja no debe quedarse con precios viejos: compara la versión con una referencia (no dentro de setState),
// baja el catálogo completo cada 5 minutos aunque la versión no cambie, muestra la hora y deja actualizar a mano.
describe("caja: precios al día", () => {
  const venta = leer("../../terminal/src/Venta.tsx");
  it("compara la versión con una referencia y no dispara la descarga dentro de un setState", () => {
    expect(venta).toMatch(/const versionCatalogo = useRef<string \| null>\(null\);/);
    expect(venta).toMatch(/versionCatalogo\.current = c\.version;/);
    expect(venta).not.toMatch(/setCatalogo\(\(actual\) => \{\s*if \(actual && actual\.version !== v\.version\) cargarCatalogo\(\);/);
  });
  it("baja el catálogo completo si pasaron más de 5 minutos aunque la versión no cambie", () => {
    expect(venta).toMatch(/Date\.now\(\) - catalogoDescargadoEn\.current > 5 \* 60_000/);
    expect(venta).toMatch(/versionCatalogo\.current === null \|\| versionCatalogo\.current !== v\.version/);
  });
  it("muestra la hora de los precios, avisa si falla y permite actualizar a mano", () => {
    expect(venta).toMatch(/<dt>Precios<\/dt>/);
    expect(venta).toMatch(/Sin actualizar/);
    expect(venta).toMatch(/onClick=\{\(\) => \{ cargarCatalogo\(\)\.catch\(\(\) => setCatalogoFallo\(true\)\); \}\}/);
  });
  it("no cambia lo que se baja ni cómo se calcula la versión en el servidor", () => {
    const srv = leer("./rutas/productos.ts");
    expect(srv).toMatch(/const SQL_VERSION = `COALESCE\(\(SELECT GREATEST\(/);
    expect(srv).toMatch(/rep\.header\("cache-control", "no-store"\)/);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// El portal debe poder anunciar la última versión aunque el token de GitHub esté vencido, y decir por qué cuando no puede.
describe("portal: última versión", () => {
  const portal = leer("./licencia/portal.ts");
  it("si GitHub rechaza la consulta con token, reintenta sin token (el repositorio es público)", () => {
    expect(portal).toMatch(/if \(!r\.ok && process\.env\.GITHUB_TOKEN\) r = await pedir\(false\);/);
  });
  it("el error «Todavía no hay versiones publicadas» incluye el motivo", () => {
    expect(portal).toMatch(/motivoVersion = `no se pudo leer GitHub: \$\{\(e as Error\)\.message\}`/);
    expect(portal).toMatch(/Todavía no hay versiones publicadas\$\{motivoUltimaVersion\(\)/);
  });
  it("sigue buscando la versión en el ZIP FactHome-Instalador-X.Y.Z.zip de «ultima»", () => {
    expect(portal).toMatch(/x\.tag_name === "ultima" \|\| \/\^v\\d\+\\\.\\d\+\\\.\\d\+\$\/\.test\(x\.tag_name\)/);
    expect(portal).toMatch(/FactHome-Instalador-\(\\d\+\\\.\\d\+\\\.\\d\+\)\\\.zip/);
  });

  it("la descarga no falla con «GitHub 401»: si el token no sirve usa la dirección pública", () => {
    expect(portal).not.toMatch(/No se pudo preparar la descarga \(GitHub/);
    expect(portal).toMatch(/Token vencido o revocado \(GitHub 401\)[^\n]*\n\s*return a\.descarga;/);
  });
  it("las apps (verificador, vendedor…) también reintentan sin token", () => {
    expect(portal.match(/process\.env\.GITHUB_TOKEN\) r = await pedir\(false\)/g)?.length).toBe(2);
  });
});

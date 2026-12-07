import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// En Windows (build de los instaladores) los archivos llegan con CRLF: se normaliza para comparar texto.
const leer = (ruta: string) => readFileSync(new URL(ruta, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// Instalador general (FactHome-Setup.exe): una sola PC o varias, a elegir al instalar. Los demás instaladores no cambian.
describe("instalador: una sola PC o varias", () => {
  const nsi = leer("../../../instalador/setup/FactHome.nsi");
  const emp = leer("../../../scripts/empaquetar.mjs");
  it("solo el instalador general pide la pantalla (y se instala como siempre, sin carpeta ni instancia aparte)", () => {
    const usos = emp.match(/-DMODO_ELEGIR=1/g) ?? [];
    expect(usos.length).toBe(1);
    const linea = emp.split("\n").find((l) => l.includes("-DMODO_ELEGIR=1"))!;
    expect(linea).toMatch(/FactHome-Setup\.exe/);
    expect(linea).not.toMatch(/APARTE|INSTANCIA/);
  });
  it("sin -DMODO_ELEGIR la pantalla se salta y todo queda como antes", () => {
    const f = nsi.slice(nsi.indexOf("Function PaginaModo\n"), nsi.indexOf("Function PaginaModoSalir"));
    expect(f).toMatch(/^Function PaginaModo\n!ifndef MODO_ELEGIR\n  Abort\n!else/);
    const t = nsi.slice(nsi.indexOf("Function PaginaTipo\n"), nsi.indexOf("Function PaginaTipoSalir"));
    expect(t).toMatch(/!ifdef MODO_ELEGIR[\s\S]*\$ModoPC == "mono"[\s\S]*Abort/);
    expect(t).toMatch(/!else\n    \$\{NSD_Check\} \$hR1\n!endif/);
  });
  it("«una sola computadora» deja la instalación completa (servidor + caja + administración)", () => {
    const s = nsi.slice(nsi.indexOf("Function PaginaModoSalir"), nsi.indexOf("; ------------------------------------------------------------------ 1. tipo"));
    expect(s).toMatch(/StrCpy \$ModoPC "mono"\n\s+StrCpy \$Tipo "master"/);
  });
  it("la pantalla va antes de la de tipo", () => {
    expect(nsi.indexOf("Page custom PaginaModo PaginaModoSalir")).toBeLessThan(nsi.indexOf("Page custom PaginaTipo PaginaTipoSalir"));
  });
});

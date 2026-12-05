import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// El instalador del servidor es PowerShell y no se puede ejecutar en CI. Estas pruebas protegen lo que no debe cambiar:
// sin -Instancia, los nombres de la instalación normal (la de los clientes actuales) quedan exactamente como siempre.
const ps1 = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../instalador/instalar-servidor.ps1"), "utf8");

const actualizar = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../instalador/actualizar.ps1"), "utf8");
const actualizacionTs = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "./actualizacion.ts"), "utf8");

describe("actualizador: instancia propia", () => {
  it("sin instancia conserva las tareas y el puerto de siempre", () => {
    expect(actualizar).toContain('$tarea = "FactHome Servidor$sfxEsp"');
    expect(actualizar).toContain("$puertoSrv = 3000");
    expect(actualizacionTs).toContain('"FactHome Actualizar"');
    expect(actualizar).toContain('$_.CommandLine -like "*apps\\servidor\\dist\\index.js*"');   // la instalación normal se detiene como siempre
  });
  it("con instancia solo se detiene lo suyo y se pasa -Instancia al script", () => {
    expect(actualizar).toContain("if ($Instancia) {");
    expect(actualizar).toContain('localhost:$puertoSrv*"');
    expect(actualizacionTs).toContain("-Instancia ${INSTANCIA}");
    expect(actualizacionTs).toContain("TAREA_ACTUALIZAR");
  });
  it("el instalador guarda INSTANCIA en el .env para que el servidor sepa cuál es", () => {
    expect(ps1).toContain("INSTANCIA=$Instancia");
  });
});

describe("instalar-servidor.ps1: instancia propia", () => {
  it("sin -Instancia conserva carpeta, puerto y nombres de la instalación normal", () => {
    expect(ps1).toContain('[string]$Carpeta = "C:\\FactHome"');
    expect(ps1).toContain("[int]$Puerto = 3000");
    expect(ps1).toContain('[string]$Instancia = ""');
    expect(ps1).toContain('else { "FactHome-PostgreSQL" }');
    expect(ps1).toContain('$tareaServidor = "FactHome Servidor$sfxEsp"');
    expect(ps1).toContain('$sfxEsp = if ($Instancia) { " $Instancia" } else { "" }');
    expect(ps1).toContain("@('FactHome-PostgreSQL', 'postgresql-16')");
  });
  it("con instancia, una instalación no toca el servicio, las tareas ni los accesos de la otra", () => {
    // ningún nombre fijo queda en los lugares que registran o detienen cosas
    expect(ps1).not.toMatch(/Stop-ScheduledTask -TaskName 'FactHome Servidor'/);
    expect(ps1).not.toMatch(/register -N 'FactHome-PostgreSQL'/);
    expect(ps1).not.toMatch(/\$tarea = "FactHome Servidor"/);
    expect(ps1).toContain('AccesoWeb "FactHome Administración$sfxEsp"');
    expect(ps1).toContain('AccesoWeb "FactHome Caja (navegador)$sfxEsp"');
  });
  it("la instancia nueva usa su propia carpeta y busca un puerto libre desde el 3001", () => {
    expect(ps1).toContain('$Carpeta = "C:\\FactHome-$Instancia"');
    expect(ps1).toContain("$Puerto = 3001");
  });
});

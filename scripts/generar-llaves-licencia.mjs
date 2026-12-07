#!/usr/bin/env node
/**
 * Genera el par de llaves Ed25519 de las licencias de FactHome.
 *
 * YA NO HACE FALTA: el portal genera y guarda su propio par la primera vez que firma una licencia
 * (apps/servidor/src/licencia/llaves.ts). Este script queda solo para quien prefiera manejar la llave a mano.
 *
 * Correr UNA vez, en la PC del dueño (nunca en un servidor compartido ni en un chat):
 *
 *   node scripts/generar-llaves-licencia.mjs [archivo-de-la-llave-privada]
 *
 * - La llave PRIVADA se guarda en un archivo fuera del repositorio (por omisión
 *   ~/facthome-llave-privada-licencias.txt) y NO se imprime. Va solo en la variable
 *   LICENCIAS_CLAVE_PRIVADA del portal. Guárdela también en un lugar seguro: si se
 *   pierde, hay que reemitir todas las licencias.
 * - La llave PÚBLICA sí se imprime: se pega en LLAVE_PUBLICA_PROVEEDOR
 *   (apps/servidor/src/licencia/nucleo.ts).
 */
import { generateKeyPairSync } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const destino = resolve(process.argv[2] || join(homedir(), "facthome-llave-privada-licencias.txt"));
const repo = resolve(new URL("..", import.meta.url).pathname);
if (destino.startsWith(repo)) {
  console.error("La llave privada no puede quedar dentro del repositorio. Elija otra ruta.");
  process.exit(1);
}
if (existsSync(destino)) {
  console.error(`Ya existe ${destino}: no se sobrescribe. Bórrelo o elija otra ruta.`);
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const privada = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
const publica = publicKey.export({ format: "der", type: "spki" }).toString("base64");

writeFileSync(destino, privada + "\n", { mode: 0o600 });
console.log(`Llave privada guardada en: ${destino}`);
console.log("  → cópiela a LICENCIAS_CLAVE_PRIVADA del portal y guarde una copia segura.");
console.log("");
console.log("Llave pública (péguela en LLAVE_PUBLICA_PROVEEDOR, apps/servidor/src/licencia/nucleo.ts):");
console.log(publica);

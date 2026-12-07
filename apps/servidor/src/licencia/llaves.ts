import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto";
import { pool, ErrorNegocio } from "../db.js";
import { fijarLlavePublica } from "./nucleo.js";

/**
 * Llaves de licencias sin paso manual.
 *  · Portal: usa LICENCIAS_CLAVE_PRIVADA si está en las variables (como antes). Si no, la primera vez que firma genera
 *    su par Ed25519 y guarda la privada CIFRADA en la base (licencias_llave), con una llave sacada de un secreto que
 *    solo vive en las variables del servidor (el primero que exista de los de FUENTES). La pública se entrega a las
 *    instalaciones con cada licencia.
 *  · Instalaciones: guardan esa pública la primera vez (licencia.llave_publica) y desde ahí verifican sin internet.
 *    Si el portal llegara a mandar otra distinta, se rechaza.
 */
const FUENTES = ["LICENCIAS_SECRETO", "SESION_SECRETO", "PIN_SECRETO", "CLAVE_ACCESO"] as const;
const llaveCifrado = (secreto: string) => createHash("sha256").update(`facthome-llaves-licencias:${secreto}`).digest();
const limpiar = (k: string) => k.replace(/-----(BEGIN|END)[^-]*-----/g, "").replace(/["'\s]/g, "");
const publicaDe = (privadaB64: string) =>
  createPublicKey(createPrivateKey({ key: Buffer.from(privadaB64, "base64"), format: "der", type: "pkcs8" }))
    .export({ format: "der", type: "spki" }).toString("base64");

export function cifrar(texto: string, secreto: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", llaveCifrado(secreto), iv);
  const datos = Buffer.concat([c.update(texto, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), datos].map((b) => b.toString("base64url")).join(".");
}
export function descifrar(guardado: string, secreto: string) {
  const [iv, tag, datos] = guardado.split(".").map((x) => Buffer.from(x, "base64url"));
  const d = createDecipheriv("aes-256-gcm", llaveCifrado(secreto), iv!);
  d.setAuthTag(tag!);
  return Buffer.concat([d.update(datos!), d.final()]).toString("utf8");
}

let enPortal: { privada: string; publica: string } | null = null;
/** El par del portal: de la variable, de la base o recién generado. */
export async function llavesPortal(): Promise<{ privada: string; publica: string }> {
  if (enPortal) return enPortal;
  const env = process.env.LICENCIAS_CLAVE_PRIVADA;
  if (env) {
    const privada = limpiar(env);
    let publica: string;
    try { publica = publicaDe(privada); } catch {
      throw new ErrorNegocio("LICENCIAS_CLAVE_PRIVADA del portal no es válida (debe ser la llave privada Ed25519 PKCS#8 en base64). Corríjala o bórrela para que el portal use la suya.", 503);
    }
    return guardarEnMemoria(privada, publica);
  }
  let fila = (await pool.query<{ privada_cifrada: string; publica: string; secreto_fuente: string }>(
    "SELECT privada_cifrada, publica, secreto_fuente FROM licencias_llave WHERE id = 1")).rows[0];
  if (!fila) {
    const fuente = FUENTES.find((f) => process.env[f]);
    if (!fuente) throw new ErrorNegocio("El portal no tiene un secreto para guardar su llave de licencias: configure SESION_SECRETO (o CLAVE_ACCESO) en las variables del servidor.", 503);
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    const privada = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64");
    const publica = publicKey.export({ format: "der", type: "spki" }).toString("base64");
    // Si dos procesos la generan a la vez, se queda la primera
    await pool.query(
      "INSERT INTO licencias_llave (id, privada_cifrada, publica, secreto_fuente) VALUES (1, $1, $2, $3) ON CONFLICT (id) DO NOTHING",
      [cifrar(privada, process.env[fuente]!), publica, fuente]);
    fila = (await pool.query<{ privada_cifrada: string; publica: string; secreto_fuente: string }>(
      "SELECT privada_cifrada, publica, secreto_fuente FROM licencias_llave WHERE id = 1")).rows[0]!;
  }
  const secreto = process.env[fila.secreto_fuente];
  if (!secreto) throw new ErrorNegocio(`La llave de licencias del portal se guardó con ${fila.secreto_fuente}, que ya no está en las variables del servidor: vuelva a ponerla.`, 503);
  let privada: string;
  try { privada = descifrar(fila.privada_cifrada, secreto); } catch {
    throw new ErrorNegocio(`No se pudo abrir la llave de licencias del portal: ${fila.secreto_fuente} cambió. Devuélvale su valor anterior.`, 503);
  }
  return guardarEnMemoria(privada, fila.publica);
}
function guardarEnMemoria(privada: string, publica: string) {
  enPortal = { privada, publica };
  fijarLlavePublica(publica); // el portal también verifica las licencias que firmó
  return enPortal;
}
export const olvidarLlavesPortal = () => { enPortal = null; };

/**
 * En una instalación: la pública que manda el portal. La primera vez se guarda; después debe ser la misma.
 * (Si el código trae LLAVE_PUBLICA_PROVEEDOR o hay LICENCIAS_CLAVE_PUBLICA, esas mandan y esto no cambia nada.)
 */
export async function recibirLlavePublica(publica: string | undefined) {
  if (!publica) return;
  const guardada = (await pool.query<{ k: string | null }>("SELECT llave_publica AS k FROM licencia WHERE id = 1")).rows[0]?.k ?? null;
  if (guardada && guardada !== publica) throw new ErrorNegocio("El portal respondió con una llave de licencias distinta a la de esta instalación: no se acepta. Comuníquese con el proveedor.", 502);
  try { createPublicKey({ key: Buffer.from(publica, "base64"), format: "der", type: "spki" }); } catch {
    throw new ErrorNegocio("El portal mandó una llave de licencias que no es válida", 502);
  }
  if (!guardada) await pool.query("UPDATE licencia SET llave_publica = $1 WHERE id = 1 AND llave_publica IS NULL", [publica]);
  fijarLlavePublica(publica);
}

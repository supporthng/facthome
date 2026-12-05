#!/usr/bin/env node
/*
 * Herramientas de base de datos del instalador de FactHome (reemplazan a psql y pg_dump,
 * que no vienen con el PostgreSQL incluido en el instalador).
 * Usa la librería "pg" de FactHome: se ejecuta desde C:\FactHome\instalador\bd.cjs.
 *
 *   node bd.cjs probar     <url>                         → código 0 si conecta
 *   node bd.cjs sql        <url> "<sentencia>"           → imprime la primera columna de la primera fila
 *   node bd.cjs preparar   <url-postgres> <clave-facthome> → crea/actualiza el usuario y la base facthome
 *   node bd.cjs respaldar  <url> <archivo.fpbak>          → copia de los datos (comprimida y CIFRADA)
 *   node bd.cjs restaurar  <url-postgres> <archivo.fpbak> → carga la copia en una base con las mismas migraciones
 *   node bd.cjs descifrar  <archivo.fpbak> <destino>      → copia sin cifrar (solo gzip)
 *   node bd.cjs clave                                     → muestra la clave de cifrado de esta instalación
 *   node bd.cjs limpiar    <carpeta> <dias>               → borra respaldos automáticos más viejos que N días
 *
 * Formato del respaldo: el esquema sale de las migraciones (db/migrations); el archivo guarda
 * qué migraciones tenía la base, los valores de las secuencias y todas las filas de cada tabla.
 */
"use strict";
const { Client } = require("pg");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const readline = require("node:readline");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const FORMATO = "facthome-respaldo-1";

/*
 * Cifrado de los respaldos (AES-256-GCM). Archivo: MARCA (9 bytes) + IV (12) + datos cifrados (gzip) + etiqueta (16).
 * La clave es propia de cada instalación: variable FACTHOME_CLAVE_RESPALDO (64 hex) o el archivo clave-respaldo.key
 * junto a .env (solo administradores). Sin la clave el respaldo no se puede leer ni restaurar: guárdela aparte
 * (node instalador\bd.cjs clave). Los respaldos anteriores, sin cifrar, se siguen pudiendo restaurar.
 */
const MARCA = Buffer.from("FPBAKENC1");
const RAIZ = path.resolve(__dirname, "..");
const ARCHIVO_CLAVE = path.join(RAIZ, "clave-respaldo.key");
const HEX64 = /^[0-9a-fA-F]{64}$/;

/** ¿Existe el archivo de la clave? Solo ENOENT significa que no existe: un EPERM/EACCES es un archivo que está pero no se deja abrir. */
function existeClave() {
  try { fs.statSync(ARCHIVO_CLAVE); return true; } catch (e) { if (e && e.code === "ENOENT") return false; return true; }
}
/** En Windows el archivo puede quedar con permisos o atributos (oculto, solo lectura) que impiden abrirlo al servicio: se devuelve el control a administradores y sistema y se reintenta. */
function repararClave() {
  if (process.platform !== "win32") return;
  try { execFileSync("attrib", ["-h", "-s", "-r", ARCHIVO_CLAVE], { stdio: "ignore" }); } catch { /* sin attrib */ }
  try { execFileSync("takeown", ["/f", ARCHIVO_CLAVE], { stdio: "ignore" }); } catch { /* sin takeown */ }
  try { execFileSync("icacls", [ARCHIVO_CLAVE, "/grant:r", "*S-1-5-32-544:F", "*S-1-5-18:F"], { stdio: "ignore" }); } catch { /* sin icacls */ }
}
function conReparo(accion) {
  try { return accion(); } catch (e) {
    if (!e || (e.code !== "EPERM" && e.code !== "EACCES")) throw e;
    repararClave();
    return accion();
  }
}
function claveRespaldo(crear) {
  const env = (process.env.FACTHOME_CLAVE_RESPALDO || "").trim();
  if (env) { if (!HEX64.test(env)) throw new Error("FACTHOME_CLAVE_RESPALDO no es una clave válida (64 caracteres hexadecimales)"); return Buffer.from(env, "hex"); }
  if (existeClave()) {
    const t = conReparo(() => fs.readFileSync(ARCHIVO_CLAVE, "utf8")).trim();
    if (!HEX64.test(t)) throw new Error(`El archivo ${ARCHIVO_CLAVE} no tiene una clave válida`);
    return Buffer.from(t, "hex");
  }
  if (!crear) throw new Error(`Este respaldo está cifrado y no hay clave: falta ${ARCHIVO_CLAVE} (o la variable FACTHOME_CLAVE_RESPALDO con la clave de la instalación que lo hizo)`);
  const k = crypto.randomBytes(32);
  fs.writeFileSync(ARCHIVO_CLAVE, k.toString("hex") + "\r\n", { mode: 0o600 });
  restringir(ARCHIVO_CLAVE);
  return k;
}
/** Solo administradores y el sistema (igual que .env). En Windows con icacls; en otros sistemas basta el modo 600. */
function restringir(ruta) {
  if (process.platform !== "win32") return;
  try { execFileSync("icacls", [ruta, "/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"], { stdio: "ignore" }); } catch { /* sin icacls */ }
}
function esCifrado(archivo) {
  const fd = fs.openSync(archivo, "r");
  try { const b = Buffer.alloc(MARCA.length); fs.readSync(fd, b, 0, b.length, 0); return b.equals(MARCA); } finally { fs.closeSync(fd); }
}
/** Flujo con el contenido ya descifrado (gzip), tanto de respaldos cifrados como de los antiguos. */
function abrirGzip(archivo) {
  if (!esCifrado(archivo)) return fs.createReadStream(archivo);
  const k = claveRespaldo(false);
  const tam = fs.statSync(archivo).size;
  const fd = fs.openSync(archivo, "r");
  const iv = Buffer.alloc(12), tag = Buffer.alloc(16);
  fs.readSync(fd, iv, 0, 12, MARCA.length);
  fs.readSync(fd, tag, 0, 16, tam - 16);
  fs.closeSync(fd);
  const dec = crypto.createDecipheriv("aes-256-gcm", k, iv);
  dec.setAuthTag(tag);
  const fuente = fs.createReadStream(archivo, { start: MARCA.length + 12, end: tam - 17 });
  fuente.on("error", (e) => dec.destroy(e));
  dec.on("error", (e) => { if (/auth/i.test(e.message)) e.message = "No se pudo descifrar el respaldo: la clave no es la de este respaldo o el archivo está dañado"; });
  return fuente.pipe(dec);
}

const LOTE = 2000;

async function conectar(url) {
  const c = new Client({ connectionString: url, connectionTimeoutMillis: 10000 });
  await c.connect();
  return c;
}
const ident = (s) => '"' + String(s).replace(/"/g, '""') + '"';
const literal = (s) => "'" + String(s).replace(/'/g, "''") + "'";

async function probar(url) {
  const c = await conectar(url);
  await c.query("SELECT 1");
  await c.end();
  console.log("ok");
}

async function sql(url, sentencia) {
  const c = await conectar(url);
  try {
    const r = await c.query(sentencia);
    const fila = r.rows?.[0];
    if (fila) console.log(String(Object.values(fila)[0] ?? ""));
  } finally { await c.end(); }
}

/** Usuario facthome con la clave dada y base facthome de su propiedad; comprueba que entra. */
async function preparar(urlAdmin, clave) {
  if (!/^[A-Za-z0-9]{8,}$/.test(clave)) throw new Error("La clave de facthome debe ser alfanumérica (8 o más caracteres)");
  const c = await conectar(urlAdmin);
  try {
    const rol = await c.query("SELECT 1 FROM pg_roles WHERE rolname = 'facthome'");
    await c.query(`${rol.rowCount ? "ALTER" : "CREATE"} ROLE facthome WITH LOGIN PASSWORD ${literal(clave)}`);
    const base = await c.query("SELECT 1 FROM pg_database WHERE datname = 'facthome'");
    if (!base.rowCount) await c.query("CREATE DATABASE facthome OWNER facthome ENCODING 'UTF8' TEMPLATE template0");
  } finally { await c.end(); }
  const u = new URL(urlAdmin);
  u.username = "facthome"; u.password = clave; u.pathname = "/facthome";
  await probar(u.toString());
}

async function tablas(c) {
  return (await c.query(
    `SELECT c.relname AS nombre FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY c.relname`)).rows.map((r) => r.nombre);
}

async function respaldar(url, archivo) {
  const c = await conectar(url);
  const temporal = archivo + ".parcial";
  const salida = zlib.createGzip({ level: 6 });
  const destino = fs.createWriteStream(temporal);
  const iv = crypto.randomBytes(12);
  const cif = crypto.createCipheriv("aes-256-gcm", claveRespaldo(true), iv);
  destino.write(Buffer.concat([MARCA, iv]));
  salida.pipe(cif).pipe(destino, { end: false });
  cif.on("end", () => { destino.write(cif.getAuthTag()); destino.end(); });
  const escribirTexto = (t) => new Promise((ok) => { if (salida.write(t + "\n")) ok(); else salida.once("drain", ok); });
  const escribir = (o) => escribirTexto(JSON.stringify(o));
  let filas = 0;
  try {
    // Una sola foto consistente de toda la base
    await c.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const migraciones = (await c.query("SELECT nombre FROM schema_migraciones ORDER BY nombre")).rows.map((r) => r.nombre);
    const secuencias = (await c.query(
      `SELECT sequencename AS nombre, last_value::text AS valor FROM pg_sequences WHERE schemaname = 'public'`)).rows;
    const lista = (await tablas(c)).filter((t) => t !== "schema_migraciones");
    await escribir({ formato: FORMATO, creado: new Date().toISOString(), migraciones, secuencias, tablas: lista });
    for (const t of lista) {
      await escribir({ tabla: t });
      // El JSON sale como texto de PostgreSQL y se guarda tal cual: los decimales no pasan por JavaScript
      await c.query(`DECLARE cur NO SCROLL CURSOR FOR SELECT to_jsonb(x)::text AS f FROM ${ident(t)} x`);
      for (;;) {
        const r = await c.query(`FETCH ${LOTE} FROM cur`);
        if (!r.rowCount) break;
        await escribirTexto('{"filas":[' + r.rows.map((x) => x.f).join(",") + "]}");
        filas += r.rowCount;
      }
      await c.query("CLOSE cur");
    }
    await escribir({ fin: true, filas });
    await c.query("COMMIT");
  } catch (e) {
    salida.destroy(); destino.destroy();
    fs.rmSync(temporal, { force: true });
    throw e;
  } finally { await c.end().catch(() => {}); }
  await new Promise((ok, mal) => { destino.on("finish", ok); destino.on("error", mal); salida.end(); });
  fs.renameSync(temporal, archivo);
  console.log(`Respaldo listo: ${archivo} (${filas} filas, ${(fs.statSync(archivo).size / 1048576).toFixed(1)} MB)`);
}

async function restaurar(urlAdmin, archivo) {
  if (!fs.existsSync(archivo)) throw new Error(`No existe ${archivo}`);
  const c = await conectar(urlAdmin);
  let cab = null, tabla = null, filas = 0, terminado = false;
  try {
    await c.query("BEGIN");
    // El lector se crea justo antes de recorrerlo (si no, las líneas se pierden mientras se conecta)
    const lector = readline.createInterface({ input: abrirGzip(archivo).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    for await (const linea of lector) {
      if (!linea) continue;
      if (linea.startsWith('{"filas":[')) {   // filas: se pasan como texto, sin convertir los números
        if (!cab || !tabla) throw new Error("Respaldo dañado: filas fuera de una tabla");
        const texto = linea.slice(9, -1);
        const r = await c.query(`INSERT INTO ${ident(tabla)} SELECT * FROM jsonb_populate_recordset(NULL::${ident(tabla)}, $1::jsonb)`, [texto]);
        filas += r.rowCount;
        continue;
      }
      const o = JSON.parse(linea);
      if (!cab) {
        if (o.formato !== FORMATO) throw new Error("El archivo no es un respaldo de FactHome");
        cab = o;
        const tiene = (await c.query("SELECT nombre FROM schema_migraciones ORDER BY nombre")).rows.map((r) => r.nombre);
        const faltan = cab.migraciones.filter((m) => !tiene.includes(m));
        if (faltan.length) throw new Error(`Primero aplique las migraciones (faltan ${faltan.length}, desde ${faltan[0]})`);
        // Sin triggers ni llaves foráneas mientras se carga (el kardex ya trae sus saldos calculados)
        await c.query("SET LOCAL session_replication_role = replica");
        await c.query(`TRUNCATE ${cab.tablas.map(ident).join(", ")} CASCADE`);
        continue;
      }
      if (o.tabla) { tabla = o.tabla; continue; }
      if (o.fin) {
        if (o.filas !== filas) throw new Error(`El respaldo está incompleto (${filas} de ${o.filas} filas)`);
        terminado = true;
      }
    }
    if (!terminado) throw new Error("El respaldo está cortado (no tiene el final)");
    for (const s of cab.secuencias) {
      if (s.valor !== null) await c.query(`SELECT setval(${literal(s.nombre)}, $1::bigint, true)`, [s.valor]);
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally { await c.end().catch(() => {}); }
  console.log(`Restaurado: ${filas} filas de ${cab.tablas.length} tablas (respaldo del ${cab.creado})`);
}

/** Deja el respaldo sin cifrar (solo gzip), p. ej. para cifrarlo con la clave de la copia en la nube. */
async function descifrar(origen, destino) {
  await require("node:stream/promises").pipeline(abrirGzip(origen), fs.createWriteStream(destino));
  console.log(`Listo: ${destino}`);
}

/** Muestra la clave de cifrado de esta instalación (guárdela en un lugar seguro, aparte del equipo). */
function clave() { console.log(claveRespaldo(true).toString("hex")); }

function limpiar(carpeta, dias) {
  const limite = Date.now() - Number(dias) * 86400e3;
  let borrados = 0;
  for (const n of fs.existsSync(carpeta) ? fs.readdirSync(carpeta) : []) {
    if (!/^facthome-auto-.*\.(fpbak|dump)$/.test(n)) continue;   // solo los automáticos
    const f = path.join(carpeta, n);
    if (fs.statSync(f).mtimeMs < limite) { fs.rmSync(f); borrados++; }
  }
  console.log(`${borrados} respaldo(s) viejo(s) borrado(s)`);
}

const [orden, ...args] = process.argv.slice(2);
const acciones = { probar, sql, preparar, respaldar, restaurar, descifrar, clave, limpiar };
if (!acciones[orden]) {
  console.error("Uso: node bd.cjs probar|sql|preparar|respaldar|restaurar|descifrar|clave|limpiar ...");
  process.exit(2);
}
Promise.resolve(acciones[orden](...args)).catch((e) => { console.error("ERROR: " + (e && e.message ? e.message : e)); process.exit(1); });

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { hostname } from "node:os";
import { estadoTunel, pedirTunelFijo, reportarTunel, tunelActivo } from "../tunel.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7, edicionPorId, esPlanBasico } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { config } from "../config.js";
import { evaluarLicencia, fijarLlavePublica, type ResultadoLicencia } from "./nucleo.js";
import { recibirLlavePublica } from "./llaves.js";
import { syncActiva } from "../sync/sucursal.js";

/**
 * Licencia en la instalación de un CLIENTE.
 *
 *  - Nube del cliente (MODO=central): se activa con la clave que da el proveedor,
 *    se renueva sola cada 12 h con el portal y se manda a las sucursales en la
 *    sincronización. Controla cuántas sucursales (tiendas) puede tener activas.
 *  - Servidor de sucursal: recibe la licencia de su nube, la verifica con la
 *    llave pública (sin internet) y, si venció y pasó la gracia, no deja vender
 *    (solo consulta). Nunca se borra nada.
 *
 * Al portal solo viajan: id de licencia, id de esta instalación, versión y
 * cuántas sucursales hay activas. Ningún dato del negocio.
 */
/** Dirección pública para entrar a la administración web (la que se le da al cliente). */
export const WEB_URL = () => (process.env.FACTHOME_WEB_URL || "https://portal.facthome.app").replace(/\/+$/, "");
export const PORTAL_URL = () => (process.env.FACTHOME_PORTAL_URL || "https://portal.facthome.app").replace(/\/+$/, "");
const PRUEBA_SUCURSALES = 2;
const RENOVAR_CADA_MS = 12 * 3600_000;

interface FilaLicencia {
  instalacion_id: string; token: string | null; secreto: string | null; prueba_desde: string;
  ultimo_contacto: string | null; ultimo_error: string | null;
}

export async function filaLicencia(): Promise<FilaLicencia> {
  const r = await pool.query<FilaLicencia & { llave_publica: string | null }>("SELECT instalacion_id, token, secreto, prueba_desde, ultimo_contacto, ultimo_error, llave_publica FROM licencia WHERE id = 1");
  if (r.rows[0]) { fijarLlavePublica(r.rows[0].llave_publica); return r.rows[0]; }
  await pool.query("INSERT INTO licencia (id, instalacion_id) VALUES (1, $1) ON CONFLICT (id) DO NOTHING", [uuidv7()]);
  return (await pool.query<FilaLicencia>("SELECT instalacion_id, token, secreto, prueba_desde, ultimo_contacto, ultimo_error FROM licencia WHERE id = 1")).rows[0];
}

const trasladada = async () =>
  !!(await pool.query<{ t: string | null }>("SELECT traslado_en AS t FROM licencia WHERE id = 1").catch(() => ({ rows: [] }))).rows[0]?.t;
let cache: { r: ResultadoLicencia; t: number } | null = null;
export const olvidarLicencia = () => { cache = null; };
export async function estadoLicencia(): Promise<ResultadoLicencia> {
  if (cache && Date.now() - cache.t < 60_000) return cache.r;
  const f = await filaLicencia();
  let r = evaluarLicencia(f.token, { instalacion: f.instalacion_id, pruebaDesde: f.prueba_desde });
  if (await trasladada()) {
    // Este equipo ya se movió a otro: se puede consultar y respaldar, pero no vender.
    r = { ...r, estado: "VENCIDA", permiteVender: false,
      mensaje: "Esta licencia se movió a otro equipo. Aquí solo puede consultar. Si acaba de mover el servidor a este equipo, complete el traslado en Administración › Licencia." };
  }
  cache = { r, t: Date.now() };
  return r;
}

/** Antes de vender (servidor de sucursal): con la licencia vencida solo se consulta. */
export async function exigirLicenciaParaVender() {
  const r = await estadoLicencia().catch(() => null);
  if (r && !r.permiteVender) throw new ErrorNegocio(r.mensaje ?? "La licencia de FactHome no está vigente", 402);
}

/** Máximo de sucursales (tiendas) activas que permite la licencia (o la prueba). */
export async function verificarCupoSucursal(c: { query: typeof pool.query }, empresaId: string, excluir?: string) {
  const r = await estadoLicencia();
  const maximo = r.datos?.sucursales ?? PRUEBA_SUCURSALES;
  const n = (await c.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM sucursales WHERE empresa_id = $1 AND activo AND tipo = 'TIENDA' AND ($2::uuid IS NULL OR id <> $2)",
    [empresaId, excluir ?? null])).rows[0].n;
  if (n >= maximo) {
    throw new ErrorNegocio(r.datos && esPlanBasico(r.datos.modulos) && maximo <= 1
      ? "El plan Básico es solo para la tienda principal. Las sucursales vienen en el plan siguiente: pídalo a su proveedor de FactHome."
      : r.datos
      ? `Su licencia permite ${maximo} sucursal(es) activas y ya tiene ${n}. Para agregar otra, amplíe su licencia con su proveedor de FactHome.`
      : `La versión de prueba permite ${maximo} sucursales. Active su licencia en Administración › Licencia.`, 402);
  }
}

/**
 * Cajas de venta por sucursal que permite el plan de la licencia (Básico 1, Pro 3…). Sin límite en la prueba y en las
 * licencias cuyo plan no lo indica. La caja de facturación no cuenta.
 */
export async function verificarCupoCaja(c: { query: typeof pool.query }, sucursalId: string) {
  const maximo = (await estadoLicencia()).datos?.cajas;
  if (!maximo) return;
  const n = (await c.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM cajas WHERE sucursal_id = $1 AND activo AND NOT eliminada AND tipo = 'CAJA'", [sucursalId])).rows[0].n;
  if (n >= maximo) {
    throw new ErrorNegocio(`Su plan permite ${maximo} caja(s) de venta por sucursal y esta sucursal ya tiene ${n}. Para agregar otra, cambie a un plan con más cajas.`, 402);
  }
}

// -------------------------------------------------------------------------------- portal
/** Comprobantes e-CF emitidos este mes y el anterior (hora de Santo Domingo), para el plan de facturación electrónica del portal. */
async function usoEcf() {
  try {
    const r = await pool.query<{ mes: string; n: number }>(
      `SELECT to_char(creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM') AS mes, COUNT(*)::int AS n
         FROM ecf_documentos
        WHERE estado IN ('ENVIADO','ACEPTADO','ACEPTADO_COND')
          AND creado_en >= date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo') AT TIME ZONE 'America/Santo_Domingo' - interval '1 month'
        GROUP BY 1`);
    return { meses: r.rows.map((x) => ({ mes: x.mes, emitidos: x.n })), conexion: await conexionEcf() };
  } catch { return undefined; }
}

/** Cómo está conectada la facturación electrónica de este cliente (sin ninguna clave ni dato de la empresa). */
async function conexionEcf() {
  try {
    const c = (await pool.query<{ transmisor: string; ambiente: string; proveedor: string | null; credenciales: boolean }>(
      `SELECT transmisor, ambiente, lower(pse_nombre) AS proveedor, (pse_token IS NOT NULL AND pse_token <> '') AS credenciales
         FROM configuracion_fiscal ORDER BY actualizado_en DESC LIMIT 1`)).rows[0];
    if (!c) return undefined;
    const e = (await pool.query<{ aceptados: number; rechazados: number; pendientes: number }>(
      `SELECT COUNT(*) FILTER (WHERE estado IN ('ACEPTADO','ACEPTADO_COND'))::int AS aceptados,
              COUNT(*) FILTER (WHERE estado = 'RECHAZADO')::int AS rechazados,
              COUNT(*) FILTER (WHERE estado IN ('PENDIENTE','ENVIADO','EN_PROCESO','CONTINGENCIA'))::int AS pendientes
         FROM ecf_documentos
        WHERE creado_en >= date_trunc('month', now() AT TIME ZONE 'America/Santo_Domingo') AT TIME ZONE 'America/Santo_Domingo'`)).rows[0];
    return {
      transmisor: c.transmisor, ambiente: c.ambiente, proveedor: /mseller/.test(c.proveedor ?? "") ? "mseller" : c.proveedor ? "otro" : null,
      credenciales: c.credenciales, aceptados: e?.aceptados ?? 0, rechazados: e?.rechazados ?? 0, pendientes: e?.pendientes ?? 0,
    };
  } catch { return undefined; }
}

export async function llamarPortal<T>(ruta: string, cuerpo: unknown, tiempoMs = 20_000): Promise<T> {
  let r: Response;
  if (ruta === "/licencias/renovar" || ruta === "/licencias/activar") {
    const ecf = await usoEcf();
    if (ecf) cuerpo = { ...(cuerpo as object), ecf };
  }
  try {
    r = await fetch(`${PORTAL_URL()}${ruta}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(tiempoMs),
    });
  } catch {
    throw new ErrorNegocio("No hay conexión con el portal de licencias de FactHome. Revise el internet e intente de nuevo.", 502);
  }
  const d = await r.json().catch(() => ({})) as T & { error?: string; llavePublica?: string };
  if (!r.ok) throw new ErrorNegocio(d.error ?? `El portal de licencias respondió ${r.status}`, r.status >= 500 ? 502 : r.status);
  await recibirLlavePublica(d.llavePublica); // la primera vez queda fijada; después debe ser la misma
  return d;
}

const sucursalesEnUso = async () =>
  (await pool.query<{ n: number }>("SELECT COUNT(*)::int AS n FROM sucursales WHERE activo AND tipo = 'TIENDA'")).rows[0].n;
let version: string | undefined;
const versionApp = () => {
  if (version) return version;
  try {
    const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
    version = JSON.parse(readFileSync(path.join(raiz, "package.json"), "utf8")).version;
  } catch { version = process.env.npm_package_version; }
  return version;
};

/** La edición de la licencia MANDA sobre el tipo que se eligió al instalar (la prueba arranca con lo elegido; lo pagado es lo que cuenta). Una licencia sin edición no toca el tipo. El cliente no lo cambia desde el programa. */
async function aplicarEdicion(edicion: string | undefined) {
  const ed = edicionPorId(edicion);
  if (!ed) return;
  await pool.query("UPDATE empresas SET tipo_negocio = $1 WHERE tipo_negocio <> $1", [ed.tipoNegocio]).catch(() => {});
}

export async function activarLicencia(clave: string, apiUrl?: string) {
  const f = await filaLicencia();
  apiUrl = estadoTunel().url ?? apiUrl; // master con túnel: la web y las sucursales entran por ahí
  const r = await llamarPortal<{ licencia: string; secreto: string; cliente: { nombre: string } }>("/licencias/activar", {
    clave, instalacionId: f.instalacion_id, version: versionApp(), sucursalesEnUso: await sucursalesEnUso(), apiUrl,
  });
  const e = evaluarLicencia(r.licencia, { instalacion: f.instalacion_id });
  if (e.error) throw new ErrorNegocio(`El portal devolvió una licencia que no se pudo verificar: ${e.error}`, 502);
  await pool.query("UPDATE licencia SET token = $1, secreto = $2, portal_url = $3, clave_activacion = $4, ultimo_contacto = now(), ultimo_error = NULL, actualizado_en = now() WHERE id = 1",
    [r.licencia, r.secreto, PORTAL_URL(), clave.trim().toUpperCase()]);
  olvidarLicencia();
  await aplicarEdicion(e.datos?.edicion);
  await reportarTunel(PORTAL_URL()).catch(() => false);
  // Master: con la licencia activa ya puede tener su dirección fija (<empresa>.facthome.app)
  const { guardarEnEnv } = await import("../sync/alta.js");
  pedirTunelFijo(PORTAL_URL(), guardarEnEnv).catch(() => false);
  return estadoLicencia();
}

export async function renovarLicencia() {
  const f = await filaLicencia();
  if (!f.token || !f.secreto) throw new ErrorNegocio("Esta instalación todavía no tiene licencia: actívela con su clave", 409);
  const actual = evaluarLicencia(f.token, { instalacion: f.instalacion_id });
  try {
    const r = await llamarPortal<{ licencia: string }>("/licencias/renovar", {
      licenciaId: actual.datos?.id, instalacionId: f.instalacion_id, secreto: f.secreto, version: versionApp(), sucursalesEnUso: await sucursalesEnUso(),
    });
    const e = evaluarLicencia(r.licencia, { instalacion: f.instalacion_id });
    if (e.error) throw new ErrorNegocio(`Licencia recibida inválida: ${e.error}`, 502);
    await pool.query("UPDATE licencia SET token = $1, ultimo_contacto = now(), ultimo_error = NULL, actualizado_en = now() WHERE id = 1", [r.licencia]);
    await aplicarEdicion(e.datos?.edicion);
  } catch (err) {
    // Se conserva la licencia que había: sigue valiendo hasta su fecha
    await pool.query("UPDATE licencia SET ultimo_error = $1 WHERE id = 1", [(err as Error).message.slice(0, 300)]);
    // El portal avisa que la licencia se movió a otro equipo: éste queda solo en modo consulta
    if ((err as Error).message.startsWith("TRASLADADA")) await pool.query("UPDATE licencia SET traslado_en = COALESCE(traslado_en, now()) WHERE id = 1");
    olvidarLicencia();
    throw err;
  }
  olvidarLicencia();
  return estadoLicencia();
}


// ----------------------------------------------------------------- traslado a otro equipo
/**
 * «Mover el servidor a otro equipo»: la licencia no se puede mover sola; viaja con TODA la base de datos y la
 * configuración (.env). Se crea un paquete (respaldo + entorno) y un código de traslado. En el equipo nuevo se
 * instala FactHome, se restaura el paquete y se completa el traslado con el código. El equipo anterior queda
 * solo en modo consulta: el portal le quitó el permiso de renovar.
 */
const raizInstalacion = () => path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

export async function iniciarTraslado() {
  const f = await filaLicencia();
  if (!f.token || !f.secreto) throw new ErrorNegocio("Esta instalación todavía no tiene licencia activada: no hay nada que trasladar", 409);
  if (await trasladada()) throw new ErrorNegocio("Este equipo ya fue trasladado", 409);
  const actual = evaluarLicencia(f.token, { instalacion: f.instalacion_id });
  if (!actual.datos) throw new ErrorNegocio("La licencia de esta instalación no es válida", 409);
  const raiz = raizInstalacion();
  const bd = path.join(raiz, "instalador", "bd.cjs");
  const url = process.env.DATABASE_URL;
  if (!existsSync(bd) || !url) throw new ErrorNegocio("Esta instalación no puede crear el paquete de traslado (falta el instalador o la conexión a la base de datos)", 501);
  // 1) El paquete primero: si falla, no se cambia nada
  const sello = new Date().toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
  const carpeta = path.join(raiz, "traslado", `FactHome-traslado-${sello}`);
  mkdirSync(carpeta, { recursive: true });
  try {
    await new Promise<void>((ok, mal) => execFile(process.execPath, [bd, "respaldar", url, path.join(carpeta, "facthome.fpbak")], { timeout: 30 * 60_000 },
      (e, _o, err) => (e ? mal(new Error(String(err || e.message).slice(0, 300))) : ok())));
    const env = path.join(raiz, ".env");
    if (!existsSync(env)) throw new Error("No se encontró el archivo de configuración (.env)");
    copyFileSync(env, path.join(carpeta, "entorno.env"));
    // El respaldo va cifrado: su clave viaja en el paquete (igual de sensible que entorno.env)
    const claveRespaldo = path.join(raiz, "clave-respaldo.key");
    if (existsSync(claveRespaldo)) copyFileSync(claveRespaldo, path.join(carpeta, "clave-respaldo.key"));
  } catch (e) {
    throw new ErrorNegocio(`No se pudo crear el paquete de traslado: ${(e as Error).message}. No se cambió nada.`, 500);
  }
  // 2) El portal quita el permiso de este equipo y da el código
  const r = await llamarPortal<{ codigo: string }>("/licencias/traslado/iniciar", {
    licenciaId: actual.datos.id, instalacionId: f.instalacion_id, secreto: f.secreto, version: versionApp(),
  });
  // 3) Este equipo queda solo en consulta
  await pool.query("UPDATE licencia SET traslado_en = now(), actualizado_en = now() WHERE id = 1");
  olvidarLicencia();
  writeFileSync(path.join(carpeta, "LEEME.txt"),
    `Paquete de traslado de FactHome (${new Date().toLocaleString("es-DO")})\r\n\r\n` +
    `1. Copie esta carpeta completa al equipo nuevo (memoria USB).\r\n` +
    `2. En el equipo nuevo instale FactHome (misma versión o más reciente) con el instalador.\r\n` +
    `3. Ejecute en el equipo nuevo: C:\\FactHome\\instalador\\restaurar-traslado.ps1 -Paquete "<ruta de esta carpeta>"\r\n` +
    `4. Abra Administración › Licencia y escriba el código de traslado: ${r.codigo}\r\n\r\n` +
    `Este equipo quedó solo en modo consulta. Guarde esta carpeta: contiene todos los datos del negocio.\r\n`, "utf8");
  return { codigo: r.codigo, carpeta };
}

export async function completarTraslado(codigo: string, apiUrl?: string) {
  const f = await filaLicencia();
  const actual = f.token ? evaluarLicencia(f.token, { instalacion: f.instalacion_id }) : null;
  if (!actual?.datos) throw new ErrorNegocio("Primero restaure el paquete de traslado en este equipo (restaurar-traslado.ps1)", 409);
  apiUrl = estadoTunel().url ?? apiUrl;
  const r = await llamarPortal<{ licencia: string; secreto: string }>("/licencias/traslado/completar", {
    licenciaId: actual.datos.id, instalacionId: f.instalacion_id, codigo, version: versionApp(), sucursalesEnUso: await sucursalesEnUso(), apiUrl,
  });
  const e = evaluarLicencia(r.licencia, { instalacion: f.instalacion_id });
  if (e.error) throw new ErrorNegocio(`El portal devolvió una licencia que no se pudo verificar: ${e.error}`, 502);
  await pool.query("UPDATE licencia SET token = $1, secreto = $2, portal_url = $3, traslado_en = NULL, ultimo_contacto = now(), ultimo_error = NULL, actualizado_en = now() WHERE id = 1",
    [r.licencia, r.secreto, PORTAL_URL()]);
  olvidarLicencia();
  await reportarTunel(PORTAL_URL()).catch(() => false);
  const { guardarEnEnv } = await import("../sync/alta.js");
  pedirTunelFijo(PORTAL_URL(), guardarEnEnv).catch(() => false);
  return estadoLicencia();
}

// ----------------------------------------------------------------- solicitud de activación
/**
 * El cliente prueba FactHome 15 días. Si le interesa, pulsa «Solicitar activación», elige el plan y manda sus datos
 * (empresa, RNC, correo, teléfono). La solicitud llega al portal; el proveedor lo contacta (en el plazo que él defina),
 * confirma el pago y la aprueba. Entonces la licencia llega sola a esta instalación.
 * Hasta que el cliente pida la activación, esta instalación NO le dice nada al portal.
 */
export type EstadoSolicitud = { estado: "PENDIENTE" | "ASIGNADA" | "RECHAZADA" | "LIBERADA" | "SUSPENDIDA"; revisada: string } | null;
let solicitud: EstadoSolicitud = null;
let ultimaSolicitud = 0;
export const estadoSolicitud = () => solicitud;

export const DatosSolicitud = z.object({
  empresa: z.string().trim().min(2, "Escriba el nombre de la empresa").max(120),
  rnc: z.string().trim().regex(/^\d{9}(\d{2})?$/, "El RNC debe tener 9 u 11 dígitos"),
  correo: z.string().trim().email("Correo inválido").max(120),
  telefono: z.string().trim().min(7, "Teléfono inválido").max(30),
  contacto: z.string().trim().max(120).nullable().optional(),
  planId: z.string().uuid().nullable().optional(),
  sucursales: z.number().int().min(1).max(999),
  mensaje: z.string().trim().max(500).nullable().optional(),
});

/** Aplica lo que respondió el portal: si ya la aprobaron, guarda la licencia. */
async function aplicarRespuesta(f: FilaLicencia, r: { estado: NonNullable<EstadoSolicitud>["estado"]; secreto?: string; licencia?: string }) {
  if (r.secreto) await pool.query("UPDATE licencia SET secreto = $1, portal_url = $2, actualizado_en = now() WHERE id = 1", [r.secreto, PORTAL_URL()]);
  if (r.estado === "ASIGNADA" && r.licencia) {
    const e = evaluarLicencia(r.licencia, { instalacion: f.instalacion_id });
    if (e.error) throw new ErrorNegocio(`El portal devolvió una licencia que no se pudo verificar: ${e.error}`, 502);
    await pool.query("UPDATE licencia SET token = $1, ultimo_contacto = now(), ultimo_error = NULL, actualizado_en = now() WHERE id = 1", [r.licencia]);
    olvidarLicencia();
    await reportarTunel(PORTAL_URL()).catch(() => false);
    const { guardarEnEnv } = await import("../sync/alta.js");
    pedirTunelFijo(PORTAL_URL(), guardarEnEnv).catch(() => false);
  }
  solicitud = { estado: r.estado, revisada: new Date().toISOString() };
}

export async function enviarSolicitudActivacion(datos: z.infer<typeof DatosSolicitud>) {
  const f = await filaLicencia();
  if (f.token) throw new ErrorNegocio("Esta instalación ya tiene licencia", 409);
  const r = await llamarPortal<{ estado: NonNullable<EstadoSolicitud>["estado"]; secreto?: string; licencia?: string }>("/licencias/solicitar", {
    instalacionId: f.instalacion_id, secreto: f.secreto ?? undefined, version: versionApp(), sucursalesEnUso: await sucursalesEnUso(),
    apiUrl: estadoTunel().url ?? undefined, solicitud: { ...datos, equipo: hostname().slice(0, 80) },
  });
  await pool.query("UPDATE licencia SET solicitud_enviada_en = now(), solicitud_datos = $1 WHERE id = 1", [JSON.stringify(datos)]);
  await aplicarRespuesta(f, r);
  return solicitud;
}

/** Consulta si ya aprobaron la solicitud (solo si el cliente la envió). */
export async function sincronizarSolicitud(forzar = false): Promise<EstadoSolicitud> {
  if (!forzar && Date.now() - ultimaSolicitud < 5 * 60_000) return solicitud;
  ultimaSolicitud = Date.now();
  const f = await filaLicencia();
  if (f.token || !f.secreto || !(await solicitudEnviada())) return solicitud;
  const r = await llamarPortal<{ estado: NonNullable<EstadoSolicitud>["estado"]; secreto?: string; licencia?: string }>("/licencias/solicitar", {
    instalacionId: f.instalacion_id, secreto: f.secreto, version: versionApp(), sucursalesEnUso: await sucursalesEnUso(),
  });
  await aplicarRespuesta(f, r);
  return solicitud;
}

async function solicitudEnviada() {
  const r = (await pool.query<{ solicitud_enviada_en: string | null; solicitud_datos: Record<string, unknown> | null }>(
    "SELECT solicitud_enviada_en, solicitud_datos FROM licencia WHERE id = 1").catch(() => ({ rows: [] as { solicitud_enviada_en: string | null; solicitud_datos: Record<string, unknown> | null }[] }))).rows[0];
  return r?.solicitud_enviada_en ? { enviadaEn: r.solicitud_enviada_en, datos: r.solicitud_datos } : null;
}

/** Planes que ofrece el proveedor (para el formulario). Sin internet, lista vacía. */
let cachePlanes: { p: unknown[]; t: number } | null = null;
export async function planesPortal(): Promise<unknown[]> {
  if (cachePlanes && Date.now() - cachePlanes.t < 30 * 60_000) return cachePlanes.p;
  try {
    const r = await fetch(`${PORTAL_URL()}/licencias/planes`, { signal: AbortSignal.timeout(8_000) });
    const p = r.ok ? ((await r.json()) as unknown[]) : [];
    cachePlanes = { p, t: Date.now() };
    return p;
  } catch { return cachePlanes?.p ?? []; }
}

/** Lo llama la vigilancia (cron): renueva si pasaron más de 12 h desde el último contacto. */
export async function renovarSiToca(log?: (m: string) => void) {
  if (config.modo !== "central" && !(config.modo === "sucursal" && !syncActiva())) return;
  const f = await filaLicencia();
  if (!f.token) { await sincronizarSolicitud().catch(() => {}); return; } // sin licencia: consulta si aprobaron su solicitud
  if (!f.secreto) return;
  if (f.ultimo_contacto && Date.now() - new Date(f.ultimo_contacto).getTime() < RENOVAR_CADA_MS) return;
  await renovarLicencia().then(() => log?.("Licencia: renovada con el portal")).catch((e) => log?.(`Licencia: no se pudo renovar (${(e as Error).message})`));
}

/** Para la sincronización: lo que baja a las sucursales (sin el secreto). */
export async function licenciaParaSucursal() {
  const f = await filaLicencia();
  const k = (await pool.query<{ k: string | null }>("SELECT llave_publica AS k FROM licencia WHERE id = 1")).rows[0]?.k ?? null;
  return { token: f.token, instalacionId: f.instalacion_id, pruebaDesde: f.prueba_desde, llavePublica: k };
}
/** En la sucursal: guarda la licencia que mandó su nube. */
export async function guardarLicenciaDeCentral(l: { token: string | null; instalacionId: string; pruebaDesde: string; llavePublica?: string | null } | undefined) {
  if (!l) return;
  if (l.llavePublica) await pool.query("UPDATE licencia SET llave_publica = $1 WHERE id = 1 AND llave_publica IS NULL", [l.llavePublica]).then(() => fijarLlavePublica(l.llavePublica));
  await pool.query(
    `INSERT INTO licencia (id, instalacion_id, token, prueba_desde) VALUES (1, $1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET instalacion_id = $1, token = $2, prueba_desde = $3, ultimo_contacto = now(), actualizado_en = now()
      WHERE licencia.token IS DISTINCT FROM $2 OR licencia.instalacion_id <> $1 OR licencia.prueba_desde <> $3`,
    [l.instalacionId, l.token, l.pruebaDesde]);
  olvidarLicencia();
}

/** Reglas y contacto del proveedor (Portal › Reglas). Se consulta poco y, sin internet, simplemente no hay datos. */
export interface Politica { pruebaActualiza: boolean; contacto: { nombre: string | null; telefono: string | null; whatsapp: string | null; correo: string | null } }
let cachePolitica: { p: Politica | null; t: number } | null = null;
export async function politicaPortal(): Promise<Politica | null> {
  if (cachePolitica && Date.now() - cachePolitica.t < 30 * 60_000) return cachePolitica.p;
  try {
    const r = await fetch(`${PORTAL_URL()}/licencias/politica`, { signal: AbortSignal.timeout(6_000) });
    const p = r.ok ? ((await r.json()) as Politica) : null;
    cachePolitica = { p, t: Date.now() };
    return p;
  } catch { return cachePolitica?.p ?? null; }
}

const publico = (r: ResultadoLicencia) => ({
  plan: r.datos?.plan ?? null, edicion: r.datos?.edicion ?? null,
  estado: r.estado, permiteVender: r.permiteVender, dias: r.dias, mensaje: r.mensaje, error: r.error ?? null,
  cliente: r.datos?.cliente.nombre ?? null, sucursales: r.datos?.sucursales ?? null, vence: r.datos?.vence ?? null, modulos: r.datos?.modulos ?? [],
});

/** Servidor de sucursal: estado para la caja (aviso y bloqueo). */
export async function rutasLicenciaSucursal(app: FastifyInstance) {
  app.get("/licencia/estado", async () => publico(await estadoLicencia()));
  if (!syncActiva()) return; // tienda sola: usa la página completa (rutasLicenciaCentral)
  // Administración local: la licencia se ve, pero se activa y renueva en la nube
  // Liviana, para el menú: qué módulos trae la licencia (plan básico)
  app.get("/central/licencia/modulos", async () => ({ modulos: (await estadoLicencia().catch(() => null))?.datos?.modulos ?? [] }));
  app.get("/central/licencia", async () => {
    const f = await filaLicencia();
    const e = await estadoLicencia();
    return {
      ...publico(e), local: true,
      instalacionId: f.instalacion_id, licenciaId: e.datos?.id ?? null, activada: !!f.token, ultimoContacto: f.ultimo_contacto, ultimoError: null,
      portal: PORTAL_URL(), sucursalesEnUso: await sucursalesEnUso(), politica: await politicaPortal(),
    };
  });
}

/** Código de conexión corto de la empresa (FH-XXXXXX), tal como lo guarda el portal. Se recuerda una hora; sin internet queda vacío. */
let cacheCodigo: { slug: string; valor: string | null; hasta: number } | null = null;
async function codigoConexion(slug: string): Promise<string | null> {
  if (cacheCodigo && cacheCodigo.slug === slug && cacheCodigo.hasta > Date.now()) return cacheCodigo.valor;
  let valor: string | null = null;
  try {
    const r = await fetch(`${PORTAL_URL()}/licencias/cliente/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(4000) });
    const c = r.ok ? ((await r.json()) as { codigo?: string }).codigo : null;
    valor = c && /^FH-[2-9A-HJKMNP-Z]{6}$/.test(c) ? c : null;
  } catch { /* sin internet o portal sin actualizar */ }
  cacheCodigo = { slug, valor, hasta: Date.now() + (valor ? 3600_000 : 120_000) };
  return valor;
}

/** Nube del cliente: página Administración › Licencia. */
export async function rutasLicenciaCentral(app: FastifyInstance) {
  // Liviana, para el menú: qué módulos trae la licencia (plan básico)
  app.get("/central/licencia/modulos", async () => ({ modulos: (await estadoLicencia().catch(() => null))?.datos?.modulos ?? [] }));
  app.get("/central/licencia", async () => {
    const f = await filaLicencia();
    // Si toca, se renueva en segundo plano (no hace esperar a la pantalla)
    renovarSiToca().catch(() => {});
    const e = await estadoLicencia();
    return {
      ...publico(e),
      instalacionId: f.instalacion_id, licenciaId: e.datos?.id ?? null, activada: !!f.token, ultimoContacto: f.ultimo_contacto, ultimoError: f.ultimo_error,
      traslado: await trasladada(),
      clave: (await pool.query<{ c: string | null }>("SELECT clave_activacion AS c FROM licencia WHERE id = 1").catch(() => ({ rows: [] }))).rows[0]?.c ?? null,
      portal: PORTAL_URL(), sucursalesEnUso: await sucursalesEnUso(), politica: await politicaPortal(), solicitud: estadoSolicitud(), solicitudEnviada: await solicitudEnviada(),
      empresa: (await pool.query("SELECT COALESCE(nombre_comercial, razon_social) AS nombre, rnc FROM empresas ORDER BY actualizado_en LIMIT 1").catch(() => ({ rows: [] }))).rows[0] ?? null,
      // Servidor master: dirección pública y acceso web por el portal
      tunel: tunelActivo() ? estadoTunel() : null,
      web: e.datos ? `${WEB_URL()}/${e.datos.cliente.slug}/` : null,
      codigo: e.datos ? await codigoConexion(e.datos.cliente.slug) : null,
    };
  });
  app.post("/central/licencia/activar", async (req) => {
    const b = z.object({ clave: z.string().trim().min(16).max(40) }).parse(req.body);
    const host = req.headers["x-forwarded-host"] ?? req.headers.host;
    const apiUrl = host ? `https://${String(host).split(",")[0]}` : undefined;
    return publico(await activarLicencia(b.clave, apiUrl?.includes("localhost") ? undefined : apiUrl));
  });
  /** Archivo de la licencia aplicada (para guardarla o respaldarla). */
  app.get("/central/licencia/archivo", async () => {
    const f = await filaLicencia();
    if (!f.token) throw new ErrorNegocio("Esta instalación todavía no tiene licencia", 404);
    const e = evaluarLicencia(f.token, { instalacion: f.instalacion_id });
    const slug = (e.datos?.cliente.slug ?? "licencia").replace(/[^a-z0-9-]/gi, "");
    return { nombre: `licencia-facthome-${slug}.fpslic`, contenido: f.token.trim() + "\n" };
  });
  app.post("/central/licencia/renovar", async () => publico(await renovarLicencia()));
  /** Mover el servidor a otro equipo (paquete con toda la base de datos + código de traslado). */
  app.post("/central/licencia/traslado/iniciar", async (req) => {
    z.object({ confirmar: z.literal("MOVER") }).parse(req.body);
    return iniciarTraslado();
  });
  /** En el equipo nuevo, después de restaurar el paquete: el código reactiva la licencia aquí. */
  app.post("/central/licencia/traslado/completar", async (req) => {
    const b = z.object({ codigo: z.string().trim().min(10).max(30) }).parse(req.body);
    const host = req.headers["x-forwarded-host"] ?? req.headers.host;
    const apiUrl = host ? `https://${String(host).split(",")[0]}` : undefined;
    return publico(await completarTraslado(b.codigo, apiUrl?.includes("localhost") ? undefined : apiUrl));
  });
  /** «Comprobar ahora»: consulta al portal si ya aprobaron la solicitud de activación. */
  app.post("/central/licencia/comprobar", async () => {
    const sol = await sincronizarSolicitud(true).catch((e) => { throw e instanceof ErrorNegocio ? e : new ErrorNegocio((e as Error).message, 502); });
    return { solicitud: sol, ...publico(await estadoLicencia()) };
  });
  /** «Solicitar activación»: el cliente en prueba pide su licencia con sus datos y el plan que quiere. */
  app.post("/central/licencia/solicitar", async (req) => {
    const datos = DatosSolicitud.parse(req.body);
    const sol = await enviarSolicitudActivacion(datos);
    return { solicitud: sol, ...publico(await estadoLicencia()) };
  });
  app.get("/central/licencia/planes", async () => planesPortal());
}

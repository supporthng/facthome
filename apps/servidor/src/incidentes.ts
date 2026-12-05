import { createHash } from "node:crypto";
import { hostname, uptime } from "node:os";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { renovarSiToca } from "./licencia/cliente.js";
import { uuidv7 } from "@facthome/compartido";
import { avisoIncidentePorCorreo, incidentesPorCorreo, procesarEnvios } from "./correo/envios.js";
import { versionActual } from "./actualizacion.js";
import { pool } from "./db.js";
import { encolarFilas } from "./sync/outbox.js";

/**
 * Incidentes y avisos al servicio técnico.
 *
 * Canales (se usan los que estén configurados; pueden ser varios):
 *   SOPORTE_TELEGRAM_TOKEN + SOPORTE_TELEGRAM_CHAT   bot de Telegram (grupo de soporte)
 *   SOPORTE_WEBHOOK_URL                              POST JSON { text, incidente } — Slack, Teams,
 *                                                    Make/Zapier (para WhatsApp), etc.
 *   SOPORTE_CORREO + RESEND_API_KEY [+ CORREO_DESDE] correo por Resend
 *
 * Los avisos los manda la CENTRAL (tiene internet estable): así llega el aviso aunque
 * el servidor de la sucursal esté apagado.
 */
export type TipoIncidente = "CAJA_SIN_SERVIDOR" | "SERVIDOR_APAGADO" | "SUCURSAL_SIN_COMUNICACION" | "PRUEBA" | "RESPALDO_ATRASADO" | "ERROR_SISTEMA";

export interface Incidente {
  id: string; empresa_id: string | null; sucursal_id: string | null; caja_id: string | null; tipo: TipoIncidente;
  gravedad: string; titulo: string; detalle: Record<string, unknown> | null; desde: string; hasta: string | null;
}

type Q = { query: typeof pool.query };

/** Registra un incidente en esta base. En una sucursal, además lo sube a la central. */
export async function registrarIncidente(c: Q, i: Omit<Incidente, "id" | "gravedad"> & { gravedad?: string; id?: string }) {
  const id = i.id ?? uuidv7();
  await c.query(
    `INSERT INTO incidentes (id, empresa_id, sucursal_id, caja_id, tipo, gravedad, titulo, detalle, desde, hasta)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (id) DO UPDATE SET hasta = EXCLUDED.hasta, detalle = EXCLUDED.detalle, titulo = EXCLUDED.titulo, actualizado_en = now()`,
    [id, i.empresa_id, i.sucursal_id, i.caja_id, i.tipo, i.gravedad ?? "ALTA", i.titulo, i.detalle ? JSON.stringify(i.detalle) : null, i.desde, i.hasta],
  );
  await encolarFilas(c, "incidentes", [id]);
  return id;
}

// --------------------------------------------------------------- Avisos
export const canalesConfigurados = () => [
  process.env.SOPORTE_TELEGRAM_TOKEN && process.env.SOPORTE_TELEGRAM_CHAT ? "Telegram" : null,
  process.env.SOPORTE_WEBHOOK_URL ? "Webhook" : null,
  process.env.SOPORTE_CORREO && process.env.RESEND_API_KEY ? "Correo" : null,
].filter(Boolean) as string[];

/** Canales de aviso: los del servidor (.env) más el correo configurado en el panel. */
let cacheCanales: { t: number; empresa: string | null; correo: boolean } | null = null;
export async function canales(empresaId: string | null = null) {
  if (!cacheCanales || cacheCanales.empresa !== empresaId || Date.now() - cacheCanales.t > 60_000) {
    cacheCanales = { t: Date.now(), empresa: empresaId, correo: await incidentesPorCorreo(empresaId) };
  }
  return [...canalesConfigurados(), ...(cacheCanales.correo ? ["Correo (panel)"] : [])];
}
export const olvidarCanales = () => { cacheCanales = null; };

const duracion = (desde: string, hasta: string | null) => {
  const min = Math.round(((hasta ? new Date(hasta) : new Date()).getTime() - new Date(desde).getTime()) / 60000);
  return min < 1 ? "menos de 1 min" : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
const hora = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", hour12: false, dateStyle: "short", timeStyle: "short" });

/** Texto del aviso, corto y claro para leer en el teléfono. */
export function textoAviso(i: Incidente & { sucursal?: string | null; caja?: string | null; empresa?: string | null }, fin = false) {
  const lugar = [i.empresa, i.sucursal, i.caja].filter(Boolean).join(" · ");
  const d = i.detalle ?? {};
  const lineas = [
    `${fin ? "✅ RESUELTO" : i.gravedad === "ALTA" ? "🔴 ALERTA" : "🟡 AVISO"} FactHome — ${fin ? i.titulo.replace("no se comunica con la nube", "volvió a comunicarse con la nube") : i.titulo}`,
    lugar && `📍 ${lugar}`,
    `🕒 Desde ${hora(i.desde)}${i.hasta ? ` hasta ${hora(i.hasta)} (${duracion(i.desde, i.hasta)})` : ` · lleva ${duracion(i.desde, null)}`}`,
    typeof d.ventas === "number" && `🧾 Ventas hechas sin servidor: ${d.ventas}${d.monto ? ` (RD$${Number(d.monto).toLocaleString("es-DO", { minimumFractionDigits: 2 })})` : ""}`,
    typeof d.pendientes === "number" && d.pendientes > 0 && `⏳ Ventas pendientes de subir a la nube: ${d.pendientes}`,
    typeof d.causa === "string" && `🔎 Causa probable: ${d.causa}`,
    typeof d.equipo === "string" && `💻 Equipo: ${d.equipo}`,
    i.tipo === "ERROR_SISTEMA" && typeof d.ruta === "string" && `🧩 ${d.metodo ?? ""} ${d.ruta}`.trim(),
    i.tipo === "ERROR_SISTEMA" && typeof d.mensaje === "string" && `⚠ ${d.mensaje}`,
    i.tipo === "ERROR_SISTEMA" && typeof d.version === "string" && `🏷 Versión ${d.version}${typeof d.veces === "number" && d.veces > 1 ? ` · se repitió ${d.veces} veces` : ""}`,
    !fin && i.tipo === "ERROR_SISTEMA" && "El sistema detectó un error inesperado y lo reportó solo. Si se repite o afecta las ventas, reenvíe este mensaje al servicio técnico.",
    !fin && i.tipo === "SUCURSAL_SIN_COMUNICACION" && "Revise: luz e internet de la tienda, que la PC del servidor esté encendida y el servicio «FactHome Servidor» corriendo.",
    !fin && i.tipo === "CAJA_SIN_SERVIDOR" && `La caja siguió vendiendo y ya envió sus ventas.${typeof d.causa === "string" ? "" : " Revise por qué se cayó el servidor (registro: C:\\FactHome\\logs\\servidor.log)."}`,
    !fin && i.tipo === "RESPALDO_ATRASADO" && "Hace más de 24 horas que no se hace un respaldo. Revise el disco (espacio libre) y que el servidor esté encendido; en Administración › Respaldos puede hacer uno ahora.",
    !fin && i.tipo === "SERVIDOR_APAGADO" && "El servidor de la tienda estuvo apagado o reiniciándose. Revise la luz, el UPS y Windows Update.",
  ];
  return lineas.filter(Boolean).join("\n");
}

async function enviar(texto: string, i: unknown, empresaId: string | null) {
  const errores: string[] = [];
  const tareas: Promise<void>[] = [];
  const errCorreo: string[] = [];
  // Correo configurado en Administración › Correo y envíos (null = no configurado)
  const porCorreo = avisoIncidentePorCorreo(empresaId, texto)
    .then((r) => (r ? 1 : 0)).catch((e: Error) => { errCorreo.push(`Correo: ${e.message}`); return 0; });
  const tg = process.env.SOPORTE_TELEGRAM_TOKEN, chat = process.env.SOPORTE_TELEGRAM_CHAT;
  if (tg && chat) {
    tareas.push(fetch(`https://api.telegram.org/bot${tg}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chat, text: texto, disable_web_page_preview: true }), signal: AbortSignal.timeout(15000),
    }).then((r) => { if (!r.ok) errores.push(`Telegram ${r.status}`); }).catch((e) => { errores.push(`Telegram: ${e.message}`); }));
  }
  const wh = process.env.SOPORTE_WEBHOOK_URL;
  if (wh) {
    tareas.push(fetch(wh, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: texto, incidente: i }), signal: AbortSignal.timeout(15000),
    }).then((r) => { if (!r.ok) errores.push(`Webhook ${r.status}`); }).catch((e) => { errores.push(`Webhook: ${e.message}`); }));
  }
  const correo = process.env.SOPORTE_CORREO, resend = process.env.RESEND_API_KEY;
  if (correo && resend) {
    tareas.push(fetch("https://api.resend.com/emails", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${resend}` },
      body: JSON.stringify({
        from: process.env.CORREO_DESDE ?? "FactHome <onboarding@resend.dev>",
        to: correo.split(",").map((x) => x.trim()),
        subject: texto.split("\n")[0], text: texto,
      }), signal: AbortSignal.timeout(15000),
    }).then((r) => { if (!r.ok) errores.push(`Correo ${r.status}`); }).catch((e) => { errores.push(`Correo: ${e.message}`); }));
  }
  const fallidas = await Promise.all(tareas).then(() => errores.length);
  const porPanel = await porCorreo;
  return { enviados: tareas.length - fallidas + porPanel, errores: [...errores, ...errCorreo] };
}

/**
 * Envía los avisos pendientes (inicio y fin de cada incidente). Se llama al recibir
 * incidentes de una sucursal y desde la vigilancia periódica. Si no hay canales
 * configurados, el incidente queda igual a la vista en la administración.
 */
export async function avisarPendientes(log: (m: string) => void = () => {}) {
  if (!(await canales()).length) return 0;
  const r = await pool.query<Incidente & { sucursal: string | null; caja: string | null; empresa: string | null; aviso: "inicio" | "fin" }>(
    `SELECT i.*, s.nombre AS sucursal, ca.nombre AS caja, e.nombre_comercial AS empresa,
            CASE WHEN i.notificado_en IS NULL THEN 'inicio' ELSE 'fin' END AS aviso
       FROM incidentes i
       LEFT JOIN sucursales s ON s.id = i.sucursal_id LEFT JOIN cajas ca ON ca.id = i.caja_id
       LEFT JOIN empresas e ON e.id = i.empresa_id
      WHERE (i.notificado_en IS NULL AND i.creado_en > now() - interval '2 days')
         OR (i.notificado_en IS NOT NULL AND i.hasta IS NOT NULL AND i.notificado_fin IS NULL
             AND i.tipo = 'SUCURSAL_SIN_COMUNICACION')
      ORDER BY i.desde LIMIT 20`,
  );
  let n = 0;
  for (const i of r.rows) {
    // Un incidente que ya terminó cuando se avisa por primera vez va en un solo mensaje
    const fin = i.aviso === "fin";
    const res = await enviar(textoAviso(i, fin), i, i.empresa_id ?? null);
    if (res.enviados > 0) {
      await pool.query(
        fin ? "UPDATE incidentes SET notificado_fin = now() WHERE id = $1"
            : "UPDATE incidentes SET notificado_en = now(), notificado_fin = CASE WHEN hasta IS NOT NULL THEN now() END WHERE id = $1",
        [i.id],
      );
      n++;
    } else if (res.errores.length) log(`Avisos a soporte: no se pudo enviar (${res.errores.join("; ")})`);
  }
  return n;
}

export async function avisoDePrueba(empresaId: string, usuario: string) {
  const i = {
    id: uuidv7(), empresa_id: empresaId, sucursal_id: null, caja_id: null, tipo: "PRUEBA" as const, gravedad: "BAJA",
    titulo: `Aviso de prueba enviado por ${usuario}`, detalle: null, desde: new Date().toISOString(), hasta: new Date().toISOString(),
  };
  const r = await enviar(textoAviso(i), i, empresaId);
  return { canales: await canales(empresaId), ...r };
}

// --------------------------------------------------------------- Vigilancia (central)
/** Minutos sin noticias de un servidor de sucursal para dar la alarma. */
const MINUTOS_SIN_COMUNICACION = Number(process.env.ALERTA_MINUTOS ?? 5);

/**
 * Revisa qué servidores de sucursal dejaron de comunicarse y abre (o cierra) el
 * incidente. Solo vigila sucursales que alguna vez se conectaron.
 */
export async function vigilar(log: (m: string) => void = () => {}) {
  const abiertos = await pool.query<{ id: string; nombre: string }>(
    `INSERT INTO incidentes (id, empresa_id, sucursal_id, tipo, gravedad, titulo, detalle, desde)
     SELECT gen_random_uuid(), s.empresa_id, s.id, 'SUCURSAL_SIN_COMUNICACION', 'ALTA',
            'El servidor de ' || s.nombre || ' no se comunica con la nube',
            jsonb_build_object('pendientes', y.pendientes, 'equipo', y.equipo),
            GREATEST(y.ultima_subida, y.ultima_bajada)
       FROM sync_sucursales y JOIN sucursales s ON s.id = y.sucursal_id AND s.activo
      WHERE GREATEST(y.ultima_subida, y.ultima_bajada) < now() - make_interval(secs => $1::numeric * 60)
        AND NOT EXISTS (SELECT 1 FROM incidentes i WHERE i.sucursal_id = s.id AND i.tipo = 'SUCURSAL_SIN_COMUNICACION' AND i.hasta IS NULL)
     RETURNING id, titulo AS nombre`,
    [MINUTOS_SIN_COMUNICACION],
  );
  for (const a of abiertos.rows) log(`Incidente: ${a.nombre}`);
  await cerrarSinComunicacion();
  return { abiertos: abiertos.rowCount, avisos: await avisarPendientes(log) };
}

/** Cierra el incidente de comunicación de las sucursales que volvieron a hablar. */
export async function cerrarSinComunicacion(sucursalId?: string) {
  await pool.query(
    `UPDATE incidentes i SET hasta = GREATEST(y.ultima_subida, y.ultima_bajada), actualizado_en = now()
       FROM sync_sucursales y
      WHERE i.sucursal_id = y.sucursal_id AND i.tipo = 'SUCURSAL_SIN_COMUNICACION' AND i.hasta IS NULL
        AND GREATEST(y.ultima_subida, y.ultima_bajada) > i.desde
        AND GREATEST(y.ultima_subida, y.ultima_bajada) > now() - interval '2 minutes'
        AND ($1::uuid IS NULL OR i.sucursal_id = $1)`,
    [sucursalId ?? null],
  );
}

export function iniciarVigilancia(log: (m: string) => void) {
  const t = setInterval(() => {
    vigilar(log).catch((e) => log(`Vigilancia: ${e.message}`));
    procesarEnvios(log).catch((e) => log(`Correos: ${e.message}`));
    renovarSiToca(log).catch(() => {});
  }, 60_000);
  t.unref();
  log(`Vigilancia de sucursales activa. Avisos a soporte por: ${[...canalesConfigurados(), "correo si se configura en el panel"].join(", ") || "ningún canal configurado (solo en la administración)"}`);
}

// --------------------------------------------------------------- Latido (sucursal)
/**
 * El servidor de la sucursal anota un latido cada minuto. Al arrancar, si el último
 * latido es de hace más de 3 minutos, el servidor estuvo apagado: se registra.
 */
export async function iniciarLatido(log: (m: string) => void) {
  try {
    const previo = (await pool.query<{ ultimo: string }>("SELECT ultimo FROM servidor_latido WHERE id = 1")).rows[0];
    vigilarErrorFatal();
    if (previo) await registrarArranque(new Date(previo.ultimo), log).catch((e) => log(`Arranque: ${(e as Error).message}`));
    if (previo && Date.now() - new Date(previo.ultimo).getTime() > 3 * 60_000) {
      const s = (await pool.query<{ id: string; empresa_id: string; nombre: string }>(
        "SELECT id, empresa_id, nombre FROM sucursales WHERE id = $1",
        [process.env.SUCURSAL_ID || null],
      )).rows[0];
      await registrarIncidente(pool, {
        empresa_id: s?.empresa_id ?? null, sucursal_id: s?.id ?? null, caja_id: null, tipo: "SERVIDOR_APAGADO", gravedad: "MEDIA",
        titulo: `El servidor${s ? ` de ${s.nombre}` : ""} estuvo apagado`,
        detalle: { equipo: hostname() }, desde: previo.ultimo, hasta: new Date().toISOString(),
      });
      log(`El servidor estuvo apagado desde ${previo.ultimo}: incidente registrado`);
    }
    const retraso = monitorEventLoopDelay({ resolution: 20 });
    retraso.enable();
    const latir = () => {
      // Si el servidor se quedó sin atender más de 5 s seguidos, las cajas lo dan por caído: se anota para explicarlo en el aviso
      const maxMs = Math.round(retraso.max / 1e6);
      retraso.reset();
      if (maxMs > 5000) {
        pool.query(`INSERT INTO servidor_eventos (id, tipo, desde, hasta, detalle, version, equipo) VALUES ($1,'SERVIDOR_LENTO', now() - ($2 || ' milliseconds')::interval, now(), $3, $4, $5)`,
          [uuidv7(), String(maxMs), JSON.stringify({ segundos: Math.round(maxMs / 1000) }), versionActual(), hostname()]).catch(() => {});
      }
      return pool.query(
        `INSERT INTO servidor_latido (id, ultimo, iniciado) VALUES (1, now(), now())
         ON CONFLICT (id) DO UPDATE SET ultimo = now()`,
      ).catch(() => {});
    };
    await pool.query(`INSERT INTO servidor_latido (id, ultimo, iniciado) VALUES (1, now(), now())
                      ON CONFLICT (id) DO UPDATE SET ultimo = now(), iniciado = now()`);
    setInterval(latir, 60_000).unref();
  } catch (e) {
    log(`Latido: ${(e as Error).message}`);
  }
}


// --------------------------------------------------------------- Causa de las caídas
const raizApp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const ARCHIVO_ERROR = path.join(raizApp, "logs", "ultimo-error.json");
const ARCHIVO_ACTUALIZACION = path.join(raizApp, "logs", "actualizacion-estado.json");
const leerJson = (f: string): Record<string, string> | null => {
  try { return JSON.parse(readFileSync(f, "utf8").replace(/^\uFEFF/, "")); } catch { return null; }
};

/** Si el servidor se cae por un error interno, deja anotado cuál fue (solo observa: no cambia lo que Node hace con el error). */
let observandoError = false;
function vigilarErrorFatal() {
  if (observandoError) return;
  observandoError = true;
  process.on("uncaughtExceptionMonitor", (e) => {
    try {
      mkdirSync(path.dirname(ARCHIVO_ERROR), { recursive: true });
      writeFileSync(ARCHIVO_ERROR, JSON.stringify({ en: new Date().toISOString(), mensaje: String((e as Error)?.message ?? e).slice(0, 300), pila: String((e as Error)?.stack ?? "").split("\n").slice(0, 4).join(" | ").slice(0, 500) }));
    } catch { /* sin disco: no se anota */ }
  });
}

/** Al arrancar: ¿por qué estuvo caído? Se deduce de lo que dejó escrito el servidor, el instalador y el propio Windows. */
async function registrarArranque(ultimoLatido: Date, log: (m: string) => void) {
  const t0 = ultimoLatido.getTime();
  const error = leerJson(ARCHIVO_ERROR);
  const actualizacion = leerJson(ARCHIVO_ACTUALIZACION);
  let motivo: string;
  const detalle: Record<string, unknown> = {};
  if (error?.en && Date.parse(error.en) >= t0 - 60_000) { motivo = "ERROR_FATAL"; detalle.error = error.mensaje; detalle.pila = error.pila; }
  else if (actualizacion?.en && actualizacion.estado !== "ERROR" && Date.parse(actualizacion.en) >= t0 - 5 * 60_000) motivo = "ACTUALIZACION";
  else if (Date.now() - uptime() * 1000 > t0 - 60_000) motivo = "REINICIO_WINDOWS"; // la PC arrancó después del último latido
  else motivo = "SERVICIO_REINICIADO";
  await pool.query(
    "INSERT INTO servidor_eventos (id, tipo, motivo, desde, hasta, detalle, version, equipo) VALUES ($1,'ARRANQUE',$2,$3,now(),$4,$5,$6)",
    [uuidv7(), motivo, ultimoLatido, JSON.stringify(detalle), versionActual(), hostname()],
  );
  log(`El servidor arrancó (${motivo}); último latido ${ultimoLatido.toISOString()}`);
}

const TEXTO_FALLO: Record<string, string> = {
  TIMEOUT: "la caja llegó a conectarse pero el servidor no le contestó en 3 segundos",
  RED: "la caja no pudo comunicarse con la PC del servidor",
};
/**
 * Causa probable de que una caja trabajara sin servidor entre `desde` y `hasta`, para el aviso a soporte.
 * `fallo` es lo que vio la caja (TIMEOUT, RED o HTTP nnn).
 */
export async function causaProbable(desde: string, hasta: string, fallo?: string | null): Promise<{ codigo: string; causa: string }> {
  const e = (await pool.query<{ tipo: string; motivo: string | null; detalle: Record<string, unknown> | null; desde: string; hasta: string }>(
    `SELECT tipo, motivo, detalle, desde, hasta FROM servidor_eventos
      WHERE hasta >= $1::timestamptz - interval '3 minutes' AND desde <= $2::timestamptz + interval '3 minutes'
      ORDER BY CASE WHEN tipo = 'ARRANQUE' THEN 0 ELSE 1 END, hasta DESC LIMIT 1`, [desde, hasta]).catch(() => ({ rows: [] }))).rows[0];
  const lo = fallo ? ` (${TEXTO_FALLO[fallo] ?? fallo})` : "";
  if (e?.tipo === "SERVIDOR_LENTO") return { codigo: "SERVIDOR_LENTO", causa: `El servidor se quedó ocupado unos ${e.detalle?.segundos ?? "varios"} segundos sin responder (una tarea pesada: respaldo, reporte grande o la PC saturada). Si se repite, revise que la PC del servidor no esté haciendo otras cosas pesadas.` };
  switch (e?.motivo) {
    case "ACTUALIZACION": return { codigo: "ACTUALIZACION", causa: "El servidor se reinició para instalar una actualización de FactHome. Es normal y dura 1 o 2 minutos." };
    case "ERROR_FATAL": return { codigo: "ERROR_FATAL", causa: `El servidor se cerró por un error interno: «${String(e.detalle?.error ?? "sin detalle")}». Reenvíe este aviso al servicio técnico.` };
    case "REINICIO_WINDOWS": return { codigo: "REINICIO_WINDOWS", causa: "La PC del servidor se reinició o se apagó (Windows Update, corte de luz o reinicio manual). Revise el UPS y desactive el reinicio automático por actualizaciones de Windows." };
    case "SERVICIO_REINICIADO": return { codigo: "SERVICIO_REINICIADO", causa: "El programa del servidor se detuvo y volvió a arrancar sin reiniciar la PC (alguien lo cerró, el antivirus o una falla que no dejó error). Revise C:\\FactHome\\logs\\servidor.log." };
  }
  return { codigo: "RED", causa: `El servidor no se reinició ni se bloqueó en ese rato${lo}: lo más probable es la red entre esa caja y el servidor (WiFi, cable, switch o router) o la propia caja.` };
}

// --------------------------------------------------------------- Auto-reporte de errores
/**
 * Los errores inesperados del servidor (500 o promesas rechazadas sin atender) se registran solos como incidentes y
 * salen por los canales de aviso (correo del panel, Telegram, webhook). Nunca incluye datos de ventas ni clientes:
 * solo la ruta, el mensaje corto y las primeras líneas de la pila. El mismo error no se repite en una hora y hay un tope
 * de avisos por hora, para que una falla repetida no llene el correo.
 */
const VENTANA_MS = 60 * 60_000, MAX_POR_HORA = 10;
const vistos = new Map<string, { t: number; n: number; id: string }>();
let recientes: number[] = [];

export async function reportarError(err: unknown, ctx: { ruta?: string; metodo?: string; empresaId?: unknown } = {}) {
  try {
    if (process.env.NODE_ENV === "test" || process.env.VITEST) return;
    const e = err instanceof Error ? err : new Error(String(err));
    const ahora = Date.now();
    for (const [k, v] of vistos) if (ahora - v.t > VENTANA_MS) vistos.delete(k);
    const mensaje = e.message.replace(/\s+/g, " ").slice(0, 200);
    const pila = (e.stack ?? "").split("\n").slice(1, 5).map((l) => l.trim().replace(/^at /, "").replace(/(?:[A-Za-z]:)?[\\/][^\s():]*[\\/]/g, "…/").slice(0, 160));
    const ruta = (ctx.ruta ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}|\b\d+\b/gi, ":id");
    const firma = createHash("sha1").update([ctx.metodo, ruta, e.name, mensaje, pila[0]].join("|")).digest("hex");
    const previo = vistos.get(firma);
    if (previo) {
      previo.n++;
      if ([5, 25, 100, 500].includes(previo.n)) await pool.query("UPDATE incidentes SET detalle = jsonb_set(COALESCE(detalle, '{}'::jsonb), '{veces}', to_jsonb($2::int)), actualizado_en = now() WHERE id = $1", [previo.id, previo.n]).catch(() => {});
      return;
    }
    recientes = recientes.filter((t) => ahora - t < VENTANA_MS);
    if (recientes.length >= MAX_POR_HORA) return;
    recientes.push(ahora);
    let empresa = typeof ctx.empresaId === "string" && /^[0-9a-f-]{36}$/i.test(ctx.empresaId) ? ctx.empresaId : null;
    if (!empresa) {
      const r = await pool.query<{ id: string }>("SELECT id FROM empresas WHERE activo ORDER BY id LIMIT 2").catch(() => null);
      if (r?.rowCount === 1) empresa = r.rows[0]!.id;
    }
    const id = uuidv7();
    vistos.set(firma, { t: ahora, n: 1, id });
    const desde = new Date(ahora).toISOString();
    await registrarIncidente(pool, {
      id, empresa_id: empresa, sucursal_id: null, caja_id: null, tipo: "ERROR_SISTEMA", gravedad: "MEDIA",
      titulo: `Error del sistema: ${mensaje.slice(0, 100) || e.name}`,
      detalle: { ruta: ctx.ruta ?? null, metodo: ctx.metodo ?? null, mensaje, pila, version: versionActual(), equipo: hostname(), veces: 1 },
      desde, hasta: desde,
    });
    void avisarPendientes().catch(() => {});
  } catch { /* reportar nunca debe causar otro error */ }
}

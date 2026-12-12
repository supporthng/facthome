import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { documento } from "./sitio-web.js";
import { desgloseOnetech, type Inversion } from "./precios-onetech.js";
import { BASE_COMUN, PASOS, PROPUESTAS, propuestaPorId, propuestaPorSlug, type PropuestaTipo, type TarjetaProp } from "./propuestas-contenido.js";

/**
 * Propuestas del portal: el proveedor elige el tipo de sistema (FactHome estándar o una edición), escribe a quién va dirigida
 * y manda por WhatsApp un enlace propio a una página con sus características y funciones. Queda registrado si la abrió
 * y si pidió hablar con ventas.
 */
const uuid = z.string().uuid();
const BOT = /whatsapp|facebookexternalhit|telegram|twitterbot|slackbot|bot\b|crawler|preview/i;

const telefono = (t: string) => {
  const d = t.replace(/\D/g, "");
  return d.length === 10 ? `1${d}` : d; // 10 dígitos = número dominicano
};
const baseUrl = (h: Record<string, unknown>) => {
  const host = String(h["x-forwarded-host"] ?? h.host ?? "").split(",")[0];
  return `${host.includes("localhost") ? "http" : "https"}://${host}`;
};
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Material de ventas que acompaña cada propuesta: video, presentación y la web de Onetech con los demás productos. */
const VIDEO = "https://www.onetechrd.com/materiales/facthome-promo.mp4";
const PRESENTACION = "https://www.onetechrd.com/materiales/presentacion-facthome.pdf";
const WEB = "https://www.onetechrd.com/#productos";

const plantilla = (p: PropuestaTipo) => `¡Hola {nombre}! 👋 Le saluda {contacto}, de Onetech.

Le presento *${p.nombre}*: el punto de venta que pone su caja a cobrar en segundos, le quita el dolor de cabeza de la facturación electrónica y le dice cuánto gana cada día. Pensado ${p.para.charAt(0).toLowerCase()}${p.para.slice(1)}.

Con ${p.nombre} usted puede:
${[...p.viñetas, "Manejar su negocio desde donde esté: revise su inventario y sus ventas desde el celular o la computadora, todo en uno"].map((v) => `✅ ${v}`).join("\n")}

🎬 Vea el video (1 minuto):
{video}

📊 Presentación con planes y precios:
{presentacion}

🌐 Conozca nuestros demás productos (FactPOS, FactServi y Prezcio):
${WEB}

Puede probarlo *gratis por 15 días*. ¿Le gustaría que coordinemos una demostración esta semana?

📲 *Solicite información* por WhatsApp:
{contactar}`;

export async function rutasPropuestas(app: FastifyInstance) {
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  // ---------------------------------------------------------------- Administración (proveedor)
  app.get("/central/portal/propuestas", async (req) => {
    const c = (await pool.query<{ nombre: string | null }>("SELECT contacto_nombre AS nombre FROM portal_config WHERE id = 1")).rows[0];
    const lista = (await pool.query(
      `SELECT id, edicion, nombre, telefono, correo, nota, creada_en AS "creadaEn", enviada_en AS "enviadaEn", visitas,
              primera_visita AS "primeraVisita", ultima_visita AS "ultimaVisita", contactos, ultimo_contacto AS "ultimoContacto", mensaje, videos, presentaciones,
              (inversion->>'total')::float AS "inversionTotal", inversion->>'periodo' AS "inversionPeriodo"
         FROM portal_propuestas ORDER BY creada_en DESC LIMIT 200`)).rows;
    const contacto = c?.nombre || "nuestro equipo";
    return {
      base: baseUrl(req.headers),
      tipos: PROPUESTAS.map((p) => ({ id: p.id, slug: p.slug, nombre: p.nombre, para: p.para, titulo: p.titulo, plantilla: plantilla(p).replace("{contacto}", contacto) })),
      lista,
    };
  });

  /** Crea la propuesta (su enlace propio) y devuelve el mensaje listo y el enlace de WhatsApp si hay número. */
  app.post("/central/portal/propuestas", async (req) => {
    const b = z.object({
      edicion: z.string().max(30),
      nombre: z.string().trim().max(120).default(""),
      telefono: z.string().trim().max(20).nullable().optional(),
      correo: z.string().trim().email("Correo inválido").max(120).nullable().optional().or(z.literal("")),
      nota: z.string().trim().max(300).nullable().optional(),
      mensaje: z.string().trim().min(10).max(2000),
      // Opcional: incluir el desglose de la inversión (lo calcula Onetech y se guarda tal cual en la propuesta)
      cotizacion: z.object({
        nivel: z.enum(["basico", "pro", "empresarial"]), periodo: z.enum(["mensual", "anual", "unico"]),
        sucursales: z.number().int().min(1).max(50), licencias: z.number().int().min(1).max(20),
      }).nullable().optional(),
    }).parse(req.body);
    if (!propuestaPorId(b.edicion)) throw new ErrorNegocio("Tipo de propuesta no válido", 400);
    const tel = b.telefono ? telefono(b.telefono) : null;
    if (tel && (tel.length < 10 || tel.length > 15)) throw new ErrorNegocio("Número de WhatsApp inválido: escríbalo con código de país (ej. 18095551234)", 400);
    const inversion = b.cotizacion ? await desgloseOnetech(b.edicion, b.cotizacion) : null;
    const id = uuidv7();
    const link = `${baseUrl(req.headers)}/propuesta?i=${id}`;
    // Sin nombre: «¡Hola {nombre}!» queda «¡Hola!»
    const conNombre = b.nombre ? b.mensaje.replaceAll("{nombre}", b.nombre) : b.mensaje.replace(/ ?\{nombre\}/g, "");
    // El enlace propio solo va si el mensaje lo pide con {link}, o si lleva «Su inversión», que se ve en esa página.
    // {contactar}: enlace limpio (sin espacios, WhatsApp lo corta en la coma) que lleva al WhatsApp de ventas y cuenta «Pidió hablar».
    const mensaje = conNombre.replaceAll("{link}", link).replaceAll("{contactar}", `${baseUrl(req.headers)}/propuesta/contactar?i=${id}`)
      .replaceAll("{video}", `${baseUrl(req.headers)}/propuesta/ir?i=${id}&a=video`).replaceAll("{presentacion}", `${baseUrl(req.headers)}/propuesta/ir?i=${id}&a=presentacion`) + (b.mensaje.includes("{link}") || !inversion ? "" : `\n\n💰 Su inversión, con el precio desglosado:\n${link}`);
    await pool.query(
      "INSERT INTO portal_propuestas (id, edicion, nombre, telefono, correo, nota, mensaje, creada_por, inversion) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)",
      [id, b.edicion, b.nombre, tel, b.correo || null, b.nota ?? null, mensaje, usuarioDe(req), inversion ? JSON.stringify(inversion) : null]);
    return { id, link, mensaje, whatsapp: tel ? `https://api.whatsapp.com/send?phone=${tel}&text=${encodeURIComponent(mensaje)}` : null };
  });

  app.post("/central/portal/propuestas/:id/enviada", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query("UPDATE portal_propuestas SET enviada_en = now() WHERE id = $1 RETURNING id", [id]);
    if (!r.rows[0]) throw new ErrorNegocio("Propuesta no encontrada", 404);
    return { ok: true };
  });

  app.delete("/central/portal/propuestas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    await pool.query("DELETE FROM portal_propuestas WHERE id = $1", [id]);
    return { ok: true };
  });

  // ---------------------------------------------------------------- Públicas
  /** /propuesta?i=<enlace> (la del prospecto), /propuesta?e=<tipo> (vista previa, sin registrar) o /propuesta (índice de tipos). */
  app.get("/propuesta", async (req, rep) => {
    const q = z.object({ i: uuid.optional(), e: z.string().max(30).optional() }).safeParse(req.query);
    const i = q.success ? q.data.i : undefined;
    const e = q.success ? q.data.e : undefined;
    const c = (await pool.query<{ w: string | null }>("SELECT contacto_whatsapp AS w FROM portal_config WHERE id = 1").catch(() => ({ rows: [] }))).rows[0];
    let tipo: PropuestaTipo | undefined;
    let para: string | null = null;
    let inversion: Inversion | null = null;
    if (i) {
      const f = (await pool.query<{ edicion: string; nombre: string; inversion: Inversion | null }>("SELECT edicion, nombre, inversion FROM portal_propuestas WHERE id = $1", [i])).rows[0];
      if (f) {
        tipo = propuestaPorId(f.edicion);
        para = f.nombre;
        inversion = f.inversion;
        if (!BOT.test(String(req.headers["user-agent"] ?? ""))) {
          await pool.query("UPDATE portal_propuestas SET visitas = visitas + 1, primera_visita = COALESCE(primera_visita, now()), ultima_visita = now() WHERE id = $1", [i]).catch(() => {});
        }
      }
    } else if (e) tipo = propuestaPorSlug(e);
    const base = baseUrl(req.headers);
    const html = tipo ? paginaPropuesta(tipo, para, i ?? null, !!c?.w, inversion) : paginaIndice();
    return rep.type("text/html; charset=utf-8").header("cache-control", "no-store").send(html.replaceAll("__BASE__", base));
  });

  /** Video y presentación del mensaje: cuenta la apertura (no la vista previa de WhatsApp) y lleva al archivo. */
  app.get("/propuesta/ir", async (req, rep) => {
    const q = z.object({ i: uuid.optional(), a: z.enum(["video", "presentacion"]).default("video") }).safeParse(req.query);
    const a = q.success ? q.data.a : "video";
    const i = q.success ? q.data.i : undefined;
    const destino = a === "video" ? VIDEO : PRESENTACION;
    // La vista previa de WhatsApp (y otros) recibe una tarjeta con imagen y título, no el archivo: así el chat muestra la portada.
    if (BOT.test(String(req.headers["user-agent"] ?? ""))) {
      const t = a === "video" ? "FactHome · Video promocional (1 minuto)" : "FactHome · Presentación con planes y precios";
      const d = "Punto de venta y facturación electrónica e-CF. Pruébalo gratis por 15 días.";
      const img = a === "video" ? "https://www.onetechrd.com/materiales/facthome-video.jpg" : "https://www.onetechrd.com/materiales/presentacion-facthome.jpg";
      return rep.type("text/html; charset=utf-8").send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(t)}</title>
<meta property="og:type" content="website"><meta property="og:site_name" content="FactHome by Onetech"><meta property="og:title" content="${esc(t)}">
<meta property="og:description" content="${esc(d)}"><meta property="og:image" content="${img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta http-equiv="refresh" content="0;url=${destino}"></head><body><a href="${destino}">${esc(t)}</a></body></html>`);
    }
    if (i) {
      const col = a === "video" ? "videos" : "presentaciones";
      await pool.query(`UPDATE portal_propuestas SET ${col} = ${col} + 1, visitas = visitas + 1, primera_visita = COALESCE(primera_visita, now()), ultima_visita = now() WHERE id = $1`, [i]).catch(() => {});
    }
    return rep.redirect(destino);
  });

  /** «Hablar con nosotros»: cuenta el interés del prospecto y lo lleva al WhatsApp del proveedor. */
  app.get("/propuesta/contactar", async (req, rep) => {
    const q = z.object({ i: uuid.optional(), e: z.string().max(30).optional() }).safeParse(req.query);
    const i = q.success ? q.data.i : undefined;
    let nombrePropuesta = "FactHome";
    if (i) {
      const f = (await pool.query<{ edicion: string; nombre: string }>(
        "UPDATE portal_propuestas SET contactos = contactos + 1, ultimo_contacto = now() WHERE id = $1 RETURNING edicion, nombre", [i]).catch(() => ({ rows: [] as { edicion: string; nombre: string }[] }))).rows[0];
      if (f) nombrePropuesta = propuestaPorId(f.edicion)?.nombre ?? nombrePropuesta;
      if (f?.nombre) nombrePropuesta += ` (soy de ${f.nombre})`;
    } else if (q.success && q.data.e) nombrePropuesta = propuestaPorSlug(q.data.e)?.nombre ?? nombrePropuesta;
    const w = (await pool.query<{ w: string | null }>("SELECT contacto_whatsapp AS w FROM portal_config WHERE id = 1").catch(() => ({ rows: [] }))).rows[0]?.w;
    if (!w) return rep.code(404).type("text/plain; charset=utf-8").send("Escríbanos para más información.");
    return rep.redirect(`https://wa.me/${w.replace(/\D/g, "")}?text=${encodeURIComponent(`Hola, vi la propuesta de ${nombrePropuesta} y quiero más información`)}`);
  });
}

// ===================================================================================== Páginas
const tarjeta = (t: TarjetaProp) =>
  `<div class="tarj"><div class="ic">${t.i}</div><h3>${esc(t.t)}</h3><p>${esc(t.d)}</p>${t.l ? `<ul class="mini-l">${t.l.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}</div>`;

const rd = (v: number) => `RD$ ${v.toLocaleString("es-DO")}`;
/** «Su inversión»: cada línea del precio con su porqué, el ITBIS y el total. Es el desglose que calculó Onetech al crear la propuesta. */
function seccionInversion(v: Inversion): string {
  const nota = v.periodo === "Mensual" ? "al mes" : v.periodo === "Anual" ? "al año" : "en un solo pago";
  return `<section id="inversion"><div class="cont"><div class="tit"><small>Su inversión</small><h2>Qué cuesta y por qué</h2>
  <p>${esc(v.plan)} · ${v.licencias > 1 ? `${v.licencias} licencias (una por razón social)` : "1 licencia"} · ${v.sucursales} sucursal${v.sucursales > 1 ? "es" : ""} por licencia. Precios en pesos dominicanos.</p></div>
  <div class="tarj" style="padding:0;overflow:hidden"><table style="width:100%;border-collapse:collapse;font-size:15px">
    ${v.lineas.map((l) => `<tr><td style="padding:14px 16px;border-bottom:1px solid rgba(128,128,128,.25)"><b>${esc(l.concepto)}</b><div style="opacity:.75;font-size:13.5px;margin-top:4px">${esc(l.detalle)}</div></td><td style="padding:14px 16px;border-bottom:1px solid rgba(128,128,128,.25);text-align:right;white-space:nowrap;vertical-align:top">${l.monto === 0 ? "Incluida" : rd(l.monto)}</td></tr>`).join("")}
    <tr><td style="padding:12px 16px;opacity:.8">Subtotal</td><td style="padding:12px 16px;text-align:right">${rd(v.subtotal)}</td></tr>
    <tr><td style="padding:12px 16px;opacity:.8">ITBIS 18%</td><td style="padding:12px 16px;text-align:right">${rd(v.itbis)}</td></tr>
    <tr><td style="padding:14px 16px;font-size:17px"><b>Total ${nota}</b></td><td style="padding:14px 16px;text-align:right;font-size:17px"><b>${rd(v.total)}</b></td></tr>
  </table></div>
  <p style="opacity:.7;font-size:13.5px;margin-top:10px">Precios vigentes al momento de esta propuesta, sin compromiso. Incluye actualizaciones y soporte.</p></div></section>`;
}

function paginaPropuesta(p: PropuestaTipo, para: string | null, id: string | null, hayWhatsapp: boolean, inversion: Inversion | null = null): string {
  const q = id ? `?i=${id}` : `?e=${p.slug}`;
  const contactar = hayWhatsapp ? `<a class="btn p" href="/propuesta/contactar${q}">Hablar con nosotros</a>` : "";
  const areas = p.areas.map((a, n) =>
    `<section class="area" id="a${n}"><div class="cont"><div class="tit"><small>${esc(a.nombre)}</small><h2>${esc(a.titulo)}</h2><p>${esc(a.intro)}</p></div><div class="rejilla">${a.tarjetas.map(tarjeta).join("")}</div></div></section>`).join("\n");
  const cuerpo = `
<div class="ph"><div class="cont">
  <span class="etq"><i></i>${para ? `Propuesta para ${esc(para)}` : `Propuesta · ${esc(p.nombre)}`}</span>
  <h1>${esc(p.titulo)}</h1>
  <p>${esc(p.resumen)}</p>
  <p style="font-size:15px;margin-bottom:22px"><b>${esc(p.nombre)}</b> · ${esc(p.para)}</p>
  <div class="acc">${contactar}<a class="btn s" href="#incluye">Qué incluye</a><a class="btn s" href="#empezar">Cómo empezamos</a></div>
</div></div>
<section><div class="cont"><div class="tit"><small>Para su negocio</small><h2>Problemas del día a día que resuelve</h2></div>
  <div class="rejilla">${p.retos.map((r) => `<div class="tarj"><h3>${esc(r.t)}</h3><p>${esc(r.d)}</p></div>`).join("")}</div></div></section>
<div class="indice"><div class="cont">${p.areas.map((a, n) => `<a href="#a${n}">${esc(a.nombre)}</a>`).join("")}${inversion ? '<a href="#inversion">Su inversión</a>' : ""}<a href="#incluye">Incluido en todo FactHome</a></div></div>
${areas}
${inversion ? seccionInversion(inversion) : ""}
<section class="area" id="incluye"><div class="cont"><div class="tit"><small>Incluido en todo FactHome</small><h2>Lo que trae cualquier edición</h2><p>La base común del sistema, sin costo aparte.</p></div>
  <div class="rejilla">${BASE_COMUN.map(tarjeta).join("")}</div></div></section>
<section id="empezar"><div class="cont"><div class="tit"><small>Cómo empezamos</small><h2>De la propuesta a vender en su negocio</h2></div>
  <div class="pasos" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">${PASOS.map((x) => `<div class="paso"><h3>${esc(x.t)}</h3><p>${esc(x.d)}</p></div>`).join("")}</div></div></section>
<section><div class="cont"><div class="cta">
  <h2>¿Lo vemos funcionando en su negocio?</h2>
  <p>Pruébelo 15 días gratis, sin pagar y sin tarjeta. Si le gusta, activamos su licencia y sigue con todo ya cargado.</p>
  <div class="acc">${contactar}<a class="btn s" href="https://www.onetechrd.com/facthome#descargas">Descargar y probar 15 días</a><a class="btn s" href="https://www.onetechrd.com/facthome#precios">Planes y precios</a><a class="btn s" href="/demo">Ver la demo</a></div>
</div></div></section>`;
  return documento({
    ruta: "/propuesta", activa: "", titulo: `${p.nombre} · Propuesta`, descripcion: esc(p.resumen), cuerpo,
    extraHead: '<meta name="robots" content="noindex,nofollow">\n',
  });
}

function paginaIndice(): string {
  const cuerpo = `
<div class="ph"><div class="cont">
  <span class="etq"><i></i>Propuestas FactHome</span>
  <h1>Un FactHome para cada tipo de negocio</h1>
  <p>Elija el que se parece al suyo para ver sus características y funciones.</p>
</div></div>
<section><div class="cont"><div class="rejilla">${PROPUESTAS.map((p) =>
    `<a class="tarj" href="/propuesta?e=${p.slug}" style="text-decoration:none;color:inherit"><h3>${esc(p.nombre)}</h3><p>${esc(p.para)}</p><p style="margin-top:8px">${esc(p.resumen)}</p></a>`).join("")}</div></div></section>`;
  return documento({
    ruta: "/propuesta", activa: "", titulo: "Propuestas · FactHome", descripcion: "Propuestas de FactHome por tipo de negocio.", cuerpo,
    extraHead: '<meta name="robots" content="noindex,nofollow">\n',
  });
}

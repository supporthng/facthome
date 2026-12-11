import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { enviarCorreo, correoListo } from "../correo/transporte.js";
import { codigoContrato, estadoContrato, hoyRD, type ContratoBase } from "./contrato.js";

/**
 * Área crediticia › Recordatorios de cuotas (permiso «admin.cxc»): la lista de cada día con a quién recordarle una cuota
 *  - ANTES: la cuota vence dentro de los próximos N días (2 por defecto).
 *  - ATRASO: la cuota lleva N días vencida (3 por defecto) y no se ha pagado.
 * Cada cuota se recuerda una sola vez por tipo. Por WhatsApp se envía desde la lista (se abre el chat con el mensaje listo); por correo,
 * con un botón o solo cada día si la empresa lo activa (el servidor de la tienda lo hace; en la nube, al abrir la pantalla).
 * El mensaje admite {nombre}, {cuota}, {monto}, {vence}, {dias}, {mora}, {contrato} y {empresa}.
 */
const uuid = z.string().uuid();
export const MENSAJE_ANTES = "Hola {nombre}, le recordamos que su cuota {cuota} del contrato {contrato} por {monto} vence el {vence}. Gracias por pagar a tiempo. {empresa}";
export const MENSAJE_ATRASO = "Hola {nombre}, su cuota {cuota} del contrato {contrato} por {monto} venció el {vence} (hace {dias} días){mora}. Por favor pase a pagar o comuníquese con nosotros. {empresa}";
const rd = (v: Decimal.Value) => `RD$${new Decimal(v).toNumber().toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fechaCorta = (d: string) => d.split("-").reverse().join("/");

interface Config { activos: boolean; diasAntes: number; diasDespues: number; mensajeAntes: string; mensajeAtraso: string; correoAutomatico: boolean }
export interface Recordatorio {
  planId: string; contrato: string; cuota: number; tipo: "ANTES" | "ATRASO"; vence: string; monto: string; diasAtraso: number; mora: string;
  clienteId: string; cliente: string; telefono: string | null; correo: string | null; mensaje: string;
}

async function configDe(empresaId: string): Promise<Config> {
  const r = (await pool.query(
    `SELECT recordatorios_activos AS activos, recordatorio_dias_antes AS "diasAntes", recordatorio_dias_despues AS "diasDespues",
            recordatorio_mensaje_antes AS "mensajeAntes", recordatorio_mensaje_atraso AS "mensajeAtraso", recordatorio_correo_automatico AS "correoAutomatico"
       FROM credito_config WHERE empresa_id = $1`, [empresaId])).rows[0];
  return { activos: r?.activos ?? true, diasAntes: r?.diasAntes ?? 2, diasDespues: r?.diasDespues ?? 3, mensajeAntes: r?.mensajeAntes || MENSAJE_ANTES,
    mensajeAtraso: r?.mensajeAtraso || MENSAJE_ATRASO, correoAutomatico: r?.correoAutomatico ?? false };
}

export function armarMensaje(plantilla: string, d: { cliente: string; cuota: number; monto: string; vence: string; diasAtraso: number; mora: string; contrato: string }, empresa: string) {
  const primer = d.cliente.trim().split(/\s+/)[0] ?? d.cliente;
  return plantilla.replace(/\{nombre\}/gi, primer).replace(/\{cuota\}/gi, String(d.cuota)).replace(/\{monto\}/gi, rd(d.monto)).replace(/\{vence\}/gi, fechaCorta(d.vence))
    .replace(/\{dias\}/gi, String(d.diasAtraso)).replace(/\{contrato\}/gi, d.contrato).replace(/\{empresa\}/gi, empresa)
    .replace(/\{mora\}/gi, new Decimal(d.mora).gt(0) ? `, con ${rd(d.mora)} de mora` : "");
}

/** Los recordatorios que tocan hoy (lo ya recordado no sale) */
export async function recordatoriosDeHoy(empresaId: string): Promise<Recordatorio[]> {
  const cfg = await configDe(empresaId);
  if (!cfg.activos) return [];
  const hoy = hoyRD();
  const tope = new Date(Date.parse(hoy) + cfg.diasAntes * 864e5).toISOString().slice(0, 10);
  const empresa = (await pool.query<{ n: string }>("SELECT COALESCE(nombre_comercial, razon_social) AS n FROM empresas WHERE id = $1", [empresaId])).rows[0]?.n ?? "";
  const planes = (await pool.query<ContratoBase & { numero: number; cliente: string; telefono: string | null; correo: string | null }>(
    `SELECT p.id, p.numero, p.cliente_id, p.venta_id, p.creado_en, p.mora_pct::text, p.dias_gracia, p.estado, p.total::text, c.nombre AS cliente, c.telefono, c.correo
       FROM cxc_planes p JOIN clientes c ON c.id = p.cliente_id WHERE p.empresa_id = $1 AND p.estado = 'ACTIVO' ORDER BY c.nombre`, [empresaId])).rows;
  const hechos = new Set((await pool.query<{ k: string }>(
    "SELECT plan_id || ':' || cuota || ':' || tipo AS k FROM cxc_recordatorios WHERE empresa_id = $1", [empresaId])).rows.map((x) => x.k));
  const out: Recordatorio[] = [];
  for (const p of planes) {
    const e = await estadoContrato(pool, p, hoy);
    const contrato = codigoContrato(p.numero);
    for (const q of e.calendario) {
      if (!new Decimal(q.pendiente).gt(0)) continue;
      let tipo: "ANTES" | "ATRASO" | null = null;
      if (q.vence >= hoy && q.vence <= tope) tipo = "ANTES";
      else if (q.vence < hoy && q.diasAtraso >= cfg.diasDespues) tipo = "ATRASO";
      if (!tipo || hechos.has(`${p.id}:${q.numero}:${tipo}`)) continue;
      const d = { cliente: p.cliente, cuota: q.numero, monto: q.pendiente, vence: q.vence, diasAtraso: q.diasAtraso, mora: q.moraPorCobrar, contrato };
      out.push({ planId: p.id, contrato, cuota: q.numero, tipo, vence: q.vence, monto: q.pendiente, diasAtraso: q.diasAtraso, mora: q.moraPorCobrar,
        clienteId: p.cliente_id, cliente: p.cliente, telefono: p.telefono, correo: p.correo, mensaje: armarMensaje(tipo === "ANTES" ? cfg.mensajeAntes : cfg.mensajeAtraso, d, empresa) });
      if (tipo === "ATRASO") break; // del atrasado, un solo recordatorio (el de la cuota más vieja)
    }
  }
  return out;
}

const anotar = (empresaId: string, r: { planId: string; cuota: number; tipo: string }, canal: string, usuarioId: string | null) =>
  pool.query(`INSERT INTO cxc_recordatorios (id, empresa_id, plan_id, cuota, tipo, canal, usuario_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (plan_id, cuota, tipo) DO NOTHING`,
    [uuidv7(), empresaId, r.planId, r.cuota, r.tipo, canal, usuarioId]);

/** Envía por correo los recordatorios de hoy de quienes tienen correo. Devuelve cuántos salieron. */
export async function enviarRecordatoriosCorreo(empresaId: string, usuarioId: string | null = null) {
  if (!(await correoListo(empresaId))) return { enviados: 0, fallidos: 0, sinCorreo: true };
  let enviados = 0, fallidos = 0;
  for (const r of (await recordatoriosDeHoy(empresaId)).filter((x) => x.correo && /@/.test(x.correo))) {
    try {
      await enviarCorreo(empresaId, { para: [r.correo!], asunto: r.tipo === "ANTES" ? `Su cuota ${r.cuota} vence el ${fechaCorta(r.vence)}` : `Cuota ${r.cuota} vencida`,
        texto: r.mensaje, html: `<p>${r.mensaje.replace(/[&<>]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[x]!)}</p>` });
      await anotar(empresaId, r, "CORREO", usuarioId);
      enviados++;
    } catch { fallidos++; }
  }
  return { enviados, fallidos, sinCorreo: false };
}

/** Cada día, las empresas con el correo automático activo (lo llama el servidor de la tienda) */
export async function recordatoriosAutomaticos() {
  const es = (await pool.query<{ empresa_id: string }>(
    "SELECT empresa_id FROM credito_config WHERE recordatorios_activos AND recordatorio_correo_automatico")).rows;
  let n = 0;
  for (const e of es) n += (await enviarRecordatoriosCorreo(e.empresa_id).catch(() => ({ enviados: 0 }))).enviados;
  return n;
}

export async function rutasCentralRecordatorios(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;

  app.get("/central/cxc/recordatorios", async (req) => {
    const empresaId = empresaDe(req);
    const cfg = await configDe(empresaId);
    const hoy = hoyRD();
    const enviadosHoy = (await pool.query<{ canal: string; n: number }>(
      `SELECT canal, COUNT(*)::int AS n FROM cxc_recordatorios WHERE empresa_id = $1 AND (enviado_en AT TIME ZONE 'America/Santo_Domingo')::date = $2 GROUP BY canal`,
      [empresaId, hoy])).rows;
    return { config: cfg, correoListo: await correoListo(empresaId), lista: await recordatoriosDeHoy(empresaId), enviadosHoy };
  });

  app.put("/central/cxc/recordatorios/config", async (req) => {
    const b = z.object({
      activos: z.boolean(), diasAntes: z.coerce.number().int().min(0).max(15), diasDespues: z.coerce.number().int().min(1).max(60),
      mensajeAntes: z.string().trim().min(10, "El mensaje de antes de vencer es muy corto").max(500),
      mensajeAtraso: z.string().trim().min(10, "El mensaje de atraso es muy corto").max(500), correoAutomatico: z.boolean(),
    }).parse(req.body);
    await pool.query(
      `INSERT INTO credito_config (empresa_id, recordatorios_activos, recordatorio_dias_antes, recordatorio_dias_despues, recordatorio_mensaje_antes,
                                   recordatorio_mensaje_atraso, recordatorio_correo_automatico)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (empresa_id) DO UPDATE SET recordatorios_activos = $2, recordatorio_dias_antes = $3, recordatorio_dias_despues = $4,
              recordatorio_mensaje_antes = $5, recordatorio_mensaje_atraso = $6, recordatorio_correo_automatico = $7`,
      [empresaDe(req), b.activos, b.diasAntes, b.diasDespues, b.mensajeAntes === MENSAJE_ANTES ? null : b.mensajeAntes,
        b.mensajeAtraso === MENSAJE_ATRASO ? null : b.mensajeAtraso, b.correoAutomatico]);
    return { ok: true };
  });

  /** Marcar uno como enviado por WhatsApp (o como «no enviar»: sale de la lista sin enviarse) */
  app.post("/central/cxc/recordatorios/marcar", async (req) => {
    const b = z.object({ planId: uuid, cuota: z.number().int().min(1), tipo: z.enum(["ANTES", "ATRASO"]), canal: z.enum(["WHATSAPP", "OMITIDO"]) }).parse(req.body);
    const empresaId = empresaDe(req);
    if (!(await pool.query("SELECT 1 FROM cxc_planes WHERE id = $1 AND empresa_id = $2", [b.planId, empresaId])).rowCount) throw new ErrorNegocio("No existe ese contrato", 404);
    await anotar(empresaId, b, b.canal, usuarioDe(req));
    return { ok: true };
  });

  app.post("/central/cxc/recordatorios/enviar-correos", async (req) => {
    const empresaId = empresaDe(req);
    const r = await enviarRecordatoriosCorreo(empresaId, usuarioDe(req));
    if (r.sinCorreo) throw new ErrorNegocio("Falta configurar el correo de la empresa: Negocio › Correo y envíos.");
    return r;
  });
}

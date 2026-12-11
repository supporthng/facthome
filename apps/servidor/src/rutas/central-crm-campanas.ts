import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { enviarCorreo, correoListo } from "../correo/transporte.js";
import { estadoContrato, hoyRD, type ContratoBase } from "./contrato.js";

/**
 * CRM › Campañas (permiso «admin.crm»): un mensaje para un grupo de clientes o de interesados, por WhatsApp o por correo.
 *  - Grupos: todos los clientes, los que van al día, los atrasados, a los que les faltan pocas cuotas (para ofrecerles otra compra),
 *    los que no compran hace tiempo y los interesados abiertos.
 *  - Al crearla se saca la lista (queda fija). WhatsApp se envía uno por uno desde la pantalla (se abre el chat con el mensaje listo y
 *    queda marcado); el correo se envía a todos de una vez. Se anota qué respondió cada uno.
 *  - Resultado: quiénes compraron en los 30 días siguientes y cuánto, y los interesados que se ganaron.
 * El mensaje admite {nombre} (primer nombre), {saldo} y {empresa}.
 */
const uuid = z.string().uuid();
const SEGMENTOS = ["TODOS", "AL_DIA", "ATRASADOS", "POR_TERMINAR", "SIN_COMPRAR", "INTERESADOS"] as const;
type Segmento = (typeof SEGMENTOS)[number];
interface Destino { clienteId: string | null; interesadoId: string | null; nombre: string; telefono: string | null; correo: string | null; saldo: string }
const rd = (v: Decimal.Value) => `RD$${new Decimal(v).toNumber().toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** El mensaje con los datos de la persona */
export function personalizar(mensaje: string, d: { nombre: string; saldo?: string | null }, empresa: string) {
  const primer = d.nombre.trim().split(/\s+/)[0] ?? d.nombre;
  return mensaje.replace(/\{nombre\}/gi, primer).replace(/\{saldo\}/gi, rd(d.saldo ?? 0)).replace(/\{empresa\}/gi, empresa);
}

/** Saca la lista de un grupo (clientes activos o interesados abiertos) */
async function lista(empresaId: string, segmento: Segmento, parametro: number | null): Promise<Destino[]> {
  if (segmento === "INTERESADOS") {
    return (await pool.query<Destino>(
      `SELECT NULL AS "clienteId", i.id AS "interesadoId", i.nombre, i.telefono, i.email AS correo, '0' AS saldo
         FROM crm_interesados i WHERE i.empresa_id = $1 AND i.etapa NOT IN ('GANADO','PERDIDO') ORDER BY i.nombre`, [empresaId])).rows;
  }
  const base = `SELECT c.id AS "clienteId", NULL AS "interesadoId", c.nombre, c.telefono, c.correo,
                       COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = c.id), 0)::text AS saldo
                  FROM clientes c WHERE c.empresa_id = $1 AND c.activo`;
  if (segmento === "TODOS") return (await pool.query<Destino>(`${base} ORDER BY c.nombre`, [empresaId])).rows;
  if (segmento === "SIN_COMPRAR") {
    const dias = parametro ?? 180;
    return (await pool.query<Destino>(
      `${base} AND EXISTS (SELECT 1 FROM ventas v WHERE v.cliente_id = c.id AND v.tipo_documento NOT IN ('E34','ANU'))
          AND NOT EXISTS (SELECT 1 FROM ventas v WHERE v.cliente_id = c.id AND v.tipo_documento NOT IN ('E34','ANU') AND v.creado_en >= now() - make_interval(days => $2))
        ORDER BY c.nombre`, [empresaId, dias])).rows;
  }
  // Al día, atrasados o por terminar: según la cuenta (antigüedad) y las cuotas de sus contratos
  const conDeuda = (await pool.query<Destino & { vencido: string }>(
    `SELECT c.id AS "clienteId", NULL AS "interesadoId", c.nombre, c.telefono, c.correo, a.saldo::text AS saldo,
            (a.vencido_30 + a.vencido_60 + a.vencido_mas)::text AS vencido
       FROM rpt_cxc_antiguedad a JOIN clientes c ON c.id = a.cliente_id WHERE a.empresa_id = $1 AND c.activo AND a.saldo > 0 ORDER BY c.nombre`, [empresaId])).rows;
  const planes = (await pool.query<ContratoBase>(
    `SELECT id, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text FROM cxc_planes WHERE empresa_id = $1 AND estado = 'ACTIVO'`, [empresaId])).rows;
  const hoy = hoyRD();
  const atrasados = new Set<string>(), pocas = new Set<string>(), conContrato = new Set<string>();
  for (const p of planes) {
    const e = await estadoContrato(pool, p, hoy);
    if (e.pagadoCompleto) continue;
    conContrato.add(p.cliente_id);
    if (e.vencidas > 0) atrasados.add(p.cliente_id);
    if (e.calendario.filter((x) => x.estado !== "PAGADA").length <= (parametro ?? 2)) pocas.add(p.cliente_id);
  }
  const limpio = ({ vencido: _v, ...d }: Destino & { vencido: string }) => d;
  if (segmento === "ATRASADOS") return conDeuda.filter((d) => atrasados.has(d.clienteId!) || (!conContrato.has(d.clienteId!) && Number(d.vencido) > 0)).map(limpio);
  if (segmento === "AL_DIA") return conDeuda.filter((d) => !atrasados.has(d.clienteId!) && Number(d.vencido) <= 0).map(limpio);
  return conDeuda.filter((d) => pocas.has(d.clienteId!) && !atrasados.has(d.clienteId!)).map(limpio); // POR_TERMINAR
}

export async function rutasCentralCrmCampanas(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const nombreEmpresa = async (empresaId: string) =>
    (await pool.query<{ n: string }>("SELECT COALESCE(nombre_comercial, razon_social) AS n FROM empresas WHERE id = $1", [empresaId])).rows[0]?.n ?? "";
  const Grupo = z.object({ segmento: z.enum(SEGMENTOS), parametro: z.coerce.number().int().min(1).max(3650).nullable().default(null), canal: z.enum(["WHATSAPP", "CORREO"]).default("WHATSAPP") });
  const alcanzables = (ds: Destino[], canal: "WHATSAPP" | "CORREO") =>
    ds.filter((d) => (canal === "CORREO" ? !!d.correo && /@/.test(d.correo) : (d.telefono ?? "").replace(/\D/g, "").length >= 10));

  /** Cuántos hay en el grupo y una muestra del mensaje, antes de crearla */
  app.post("/central/crm/campanas/vista", async (req) => {
    const b = Grupo.extend({ mensaje: z.string().max(700).default("") }).parse(req.body);
    const empresaId = empresaDe(req);
    const ds = await lista(empresaId, b.segmento, b.parametro);
    const ok = alcanzables(ds, b.canal);
    const empresa = await nombreEmpresa(empresaId);
    return { total: ds.length, alcanzables: ok.length, sinContacto: ds.length - ok.length,
      muestra: ok.slice(0, 5).map((d) => ({ nombre: d.nombre, telefono: d.telefono, correo: d.correo, mensaje: personalizar(b.mensaje, d, empresa) })) };
  });

  app.post("/central/crm/campanas", async (req, rep) => {
    const b = Grupo.extend({ nombre: z.string().trim().min(3, "Póngale un nombre a la campaña").max(100), mensaje: z.string().trim().min(10, "Escriba el mensaje").max(700) }).parse(req.body);
    const empresaId = empresaDe(req);
    const ds = alcanzables(await lista(empresaId, b.segmento, b.parametro), b.canal);
    if (!ds.length) throw new ErrorNegocio(b.canal === "CORREO" ? "Nadie de ese grupo tiene correo" : "Nadie de ese grupo tiene un teléfono para WhatsApp");
    return enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('crm_campanas:' || $1))", [empresaId]);
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM crm_campanas WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      const id = uuidv7();
      await c.query(`INSERT INTO crm_campanas (id, empresa_id, numero, nombre, segmento, parametro, mensaje, canal, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, empresaId, numero, b.nombre, b.segmento, b.parametro, b.mensaje, b.canal, usuarioDe(req)]);
      for (const d of ds) {
        await c.query(`INSERT INTO crm_campana_destinos (id, campana_id, cliente_id, interesado_id, nombre, telefono, correo) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [uuidv7(), id, d.clienteId, d.interesadoId, d.nombre.slice(0, 150), d.telefono, d.correo?.slice(0, 150) ?? null]);
      }
      rep.code(201);
      return { id, numero, destinos: ds.length };
    });
  });

  /** Resultado: quiénes compraron en los 30 días siguientes (y cuánto) y los interesados que se ganaron */
  const RESULTADO = `
    WITH compras AS (
      SELECT d.campana_id, d.id AS destino_id, COUNT(v.id)::int AS ventas, COALESCE(SUM(v.total), 0) AS vendido
        FROM crm_campana_destinos d JOIN crm_campanas k ON k.id = d.campana_id
        LEFT JOIN ventas v ON v.cliente_id = d.cliente_id AND v.tipo_documento NOT IN ('E34','ANU')
             AND v.creado_en >= k.creado_en AND v.creado_en < k.creado_en + interval '30 days'
       GROUP BY d.campana_id, d.id)`;

  app.get("/central/crm/campanas", async (req) => {
    return (await pool.query(
      `${RESULTADO}
       SELECT k.id, k.numero, k.nombre, k.segmento, k.parametro, k.canal, k.estado, k.creado_en AS "creadoEn", u.nombre AS "creadoPor",
              COUNT(d.id)::int AS destinos, COUNT(d.enviado_en)::int AS enviados,
              COUNT(*) FILTER (WHERE d.respuesta = 'INTERESADO')::int AS interesados,
              COUNT(*) FILTER (WHERE cp.ventas > 0 OR i.etapa = 'GANADO')::int AS compraron, COALESCE(SUM(cp.vendido), 0)::text AS vendido
         FROM crm_campanas k LEFT JOIN usuarios u ON u.id = k.creado_por
         LEFT JOIN crm_campana_destinos d ON d.campana_id = k.id LEFT JOIN compras cp ON cp.destino_id = d.id
         LEFT JOIN crm_interesados i ON i.id = d.interesado_id
        WHERE k.empresa_id = $1 GROUP BY k.id, u.nombre ORDER BY k.creado_en DESC LIMIT 200`, [empresaDe(req)])).rows;
  });

  const campana = async (empresaId: string, id: string) => {
    const k = (await pool.query(
      `SELECT id, numero, nombre, segmento, parametro, mensaje, canal, estado, creado_en AS "creadoEn" FROM crm_campanas WHERE id = $1 AND empresa_id = $2`, [id, empresaId])).rows[0];
    if (!k) throw new ErrorNegocio("No existe esa campaña", 404);
    return k as { id: string; numero: number; nombre: string; segmento: Segmento; mensaje: string; canal: "WHATSAPP" | "CORREO"; estado: string; creadoEn: string };
  };

  app.get("/central/crm/campanas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const k = await campana(empresaId, id);
    const empresa = await nombreEmpresa(empresaId);
    const destinos = (await pool.query<{ nombre: string; saldo: string } & Record<string, unknown>>(
      `${RESULTADO}
       SELECT d.id, d.cliente_id AS "clienteId", d.interesado_id AS "interesadoId", d.nombre, d.telefono, d.correo, d.enviado_en AS "enviadoEn",
              d.respuesta, d.nota, cp.ventas, cp.vendido::text AS vendido, i.etapa,
              COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = d.cliente_id), 0)::text AS saldo
         FROM crm_campana_destinos d LEFT JOIN compras cp ON cp.destino_id = d.id LEFT JOIN crm_interesados i ON i.id = d.interesado_id
        WHERE d.campana_id = $1 ORDER BY d.enviado_en NULLS FIRST, d.nombre`, [id])).rows;
    return { ...k, destinos: destinos.map((d) => ({ ...d, mensaje: personalizar(k.mensaje, d, empresa) })) };
  });

  /** Marcar enviado, la respuesta o la nota de una persona */
  app.post("/central/crm/campanas/:id/destinos/:destinoId", async (req) => {
    const { id, destinoId } = z.object({ id: uuid, destinoId: uuid }).parse(req.params);
    const b = z.object({ enviado: z.boolean().optional(), respuesta: z.enum(["INTERESADO", "NO_INTERESA", "SIN_RESPUESTA"]).nullable().optional(),
      nota: z.string().trim().max(200).nullable().optional() }).parse(req.body);
    await campana(empresaDe(req), id);
    const r = await pool.query(
      `UPDATE crm_campana_destinos SET
              enviado_en = CASE WHEN $3::boolean IS NULL THEN enviado_en WHEN $3 THEN COALESCE(enviado_en, now()) ELSE NULL END,
              enviado_por = CASE WHEN $3::boolean THEN COALESCE(enviado_por, $4::uuid) WHEN $3::boolean = false THEN NULL ELSE enviado_por END,
              respuesta = CASE WHEN $5::boolean THEN $6 ELSE respuesta END,
              nota = CASE WHEN $7::boolean THEN $8 ELSE nota END
        WHERE id = $1 AND campana_id = $2`,
      [destinoId, id, b.enviado ?? null, usuarioDe(req), b.respuesta !== undefined, b.respuesta ?? null, b.nota !== undefined, b.nota ?? null]);
    if (!r.rowCount) throw new ErrorNegocio("No está en la campaña", 404);
    return { ok: true };
  });

  /** Quien respondió con interés pasa a Interesados (con su vendedor = quien lo anota) para darle seguimiento */
  app.post("/central/crm/campanas/:id/destinos/:destinoId/interesado", async (req, rep) => {
    const { id, destinoId } = z.object({ id: uuid, destinoId: uuid }).parse(req.params);
    const { interes } = z.object({ interes: z.string().trim().min(2, "Escriba lo que le interesa").max(300) }).parse(req.body);
    const empresaId = empresaDe(req);
    const k = await campana(empresaId, id);
    return enTransaccion(async (c) => {
      const d = (await c.query<{ nombre: string; telefono: string | null; correo: string | null; interesado_id: string | null; cliente_id: string | null }>(
        "SELECT nombre, telefono, correo, interesado_id, cliente_id FROM crm_campana_destinos WHERE id = $1 AND campana_id = $2 FOR UPDATE", [destinoId, id])).rows[0];
      if (!d) throw new ErrorNegocio("No está en la campaña", 404);
      if (d.interesado_id) throw new ErrorNegocio("Ya es un interesado");
      await c.query("SELECT pg_advisory_xact_lock(hashtext('crm_interesados:' || $1))", [empresaId]);
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM crm_interesados WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      const nuevo = uuidv7();
      await c.query(
        `INSERT INTO crm_interesados (id, empresa_id, numero, nombre, telefono, email, interes, origen, vendedor_id, cliente_id, notas, creado_por, proximo_contacto)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'OTRO',$8,$9,$10,$8, now() + interval '1 day')`,
        [nuevo, empresaId, numero, d.nombre.slice(0, 120), d.telefono, d.correo?.slice(0, 120) ?? null, interes, usuarioDe(req), d.cliente_id, `Respondió a la campaña «${k.nombre}»`]);
      await c.query("UPDATE crm_campana_destinos SET interesado_id = $2, respuesta = 'INTERESADO' WHERE id = $1", [destinoId, nuevo]);
      rep.code(201);
      return { id: nuevo, numero };
    });
  });

  /** Campaña por correo: envía a todos los que faltan (con el mensaje de cada uno) */
  app.post("/central/crm/campanas/:id/enviar-correos", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const k = await campana(empresaId, id);
    if (k.canal !== "CORREO") throw new ErrorNegocio("Esta campaña es por WhatsApp: se envía uno por uno desde la lista");
    if (!(await correoListo(empresaId))) throw new ErrorNegocio("Falta configurar el correo: Negocio › Correo y envíos.");
    const empresa = await nombreEmpresa(empresaId);
    const pendientes = (await pool.query<{ id: string; nombre: string; correo: string; cliente_id: string | null }>(
      "SELECT id, nombre, correo, cliente_id FROM crm_campana_destinos WHERE campana_id = $1 AND enviado_en IS NULL AND correo IS NOT NULL", [id])).rows;
    let enviados = 0;
    const fallidos: string[] = [];
    for (const d of pendientes) {
      const saldo = d.cliente_id ? (await pool.query<{ s: string }>("SELECT COALESCE(SUM(monto), 0)::text AS s FROM cxc_movimientos WHERE cliente_id = $1", [d.cliente_id])).rows[0]!.s : "0";
      const texto = personalizar(k.mensaje, { nombre: d.nombre, saldo }, empresa);
      try {
        await enviarCorreo(empresaId, { para: [d.correo], asunto: k.nombre, texto, html: `<p>${texto.replace(/[&<>]/g, (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[x]!).replace(/\n/g, "<br>")}</p>` });
        await pool.query("UPDATE crm_campana_destinos SET enviado_en = now(), enviado_por = $2 WHERE id = $1", [d.id, usuarioDe(req)]);
        enviados++;
      } catch { fallidos.push(d.nombre); }
    }
    return { enviados, fallidos };
  });

  app.post("/central/crm/campanas/:id/cerrar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query("UPDATE crm_campanas SET estado = 'CERRADA', cerrada_en = now() WHERE id = $1 AND empresa_id = $2 AND estado = 'ABIERTA'", [id, empresaDe(req)]);
    if (!r.rowCount) throw new ErrorNegocio("La campaña no existe o ya está cerrada", 404);
    return { ok: true };
  });
}

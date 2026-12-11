import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";

/**
 * Área comercial › Interesados (CRM, permiso «admin.crm»).
 *  · Un interesado es quien pregunta y todavía no compra: lo que busca, cómo piensa pagar, de dónde llegó y quién lo atiende.
 *  · Va por etapas: NUEVO → CONTACTADO → COTIZADO → SOLICITUD (de crédito) → GANADO o PERDIDO (con el motivo).
 *  · Cada llamada, WhatsApp, visita o nota queda en su historial, y se le pone la fecha del próximo contacto (la lista «Para hoy»).
 *  · Al comprar se enlaza con su cliente (el que ya existía o uno nuevo hecho con sus datos).
 */
const uuid = z.string().uuid();
const ETAPAS = ["NUEVO", "CONTACTADO", "COTIZADO", "SOLICITUD", "GANADO", "PERDIDO"] as const;
const NOMBRE_ETAPA: Record<string, string> = { NUEVO: "Nuevo", CONTACTADO: "Contactado", COTIZADO: "Cotizado", SOLICITUD: "Solicitud de crédito", GANADO: "Ganado", PERDIDO: "Perdido" };
const fechaHora = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Fecha inválida");
const vacio = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

const InteresadoZ = z.object({
  nombre: z.string().trim().min(2).max(120), telefono: z.string().trim().max(20).nullable().default(null), email: z.string().trim().max(120).nullable().default(null),
  documento: z.string().trim().max(20).nullable().default(null), interes: z.string().trim().min(2, "Escriba lo que busca").max(300),
  montoEstimado: z.union([z.string(), z.number()]).transform(String).refine((v) => v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Monto inválido").nullable().default(null),
  formaPago: z.enum(["CONTADO", "CREDITO", "NO_SABE"]).default("NO_SABE"),
  origen: z.enum(["TIENDA", "WHATSAPP", "LLAMADA", "PAGINA", "REDES", "REFERIDO", "OTRO"]).default("TIENDA"),
  vendedorId: uuid.nullable().default(null), sucursalId: uuid.nullable().default(null), proximoContacto: fechaHora.nullable().default(null),
  notas: z.string().trim().max(500).nullable().default(null),
});

const COLS = `i.id, i.numero, i.sucursal_id AS "sucursalId", s.nombre AS sucursal, i.nombre, i.telefono, i.email, i.documento, i.interes, i.monto_estimado::text AS "montoEstimado",
  i.forma_pago AS "formaPago", i.origen, i.vendedor_id AS "vendedorId", v.nombre AS vendedor, i.etapa, i.motivo_perdida AS "motivoPerdida", i.cliente_id AS "clienteId",
  cl.nombre AS cliente, i.proximo_contacto AS "proximoContacto", i.notas, i.creado_en AS "creadoEn", i.actualizado_en AS "actualizadoEn", i.cerrado_en AS "cerradoEn",
  (SELECT max(a.creado_en) FROM crm_actividades a WHERE a.interesado_id = i.id AND a.tipo <> 'ETAPA') AS "ultimoContacto"`;
const DESDE = `FROM crm_interesados i LEFT JOIN sucursales s ON s.id = i.sucursal_id LEFT JOIN usuarios v ON v.id = i.vendedor_id LEFT JOIN clientes cl ON cl.id = i.cliente_id`;

export async function rutasCentralCrm(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const enTx = async <T>(f: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await f(c); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  };
  const revisar = async (empresaId: string, b: { vendedorId: string | null; sucursalId: string | null }) => {
    if (b.vendedorId && !(await pool.query("SELECT 1 FROM usuarios WHERE id = $1 AND empresa_id = $2", [b.vendedorId, empresaId])).rowCount) throw new ErrorNegocio("Ese vendedor no es de la empresa");
    if (b.sucursalId && !(await pool.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2", [b.sucursalId, empresaId])).rowCount) throw new ErrorNegocio("Esa sucursal no es de la empresa");
  };
  const existe = async (c: Pick<PoolClient, "query">, empresaId: string, id: string) => {
    const r = (await c.query<{ etapa: string }>("SELECT etapa FROM crm_interesados WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [id, empresaId])).rows[0];
    if (!r) throw new ErrorNegocio("No existe ese interesado", 404);
    return r;
  };
  const actividad = (c: Pick<PoolClient, "query">, interesadoId: string, tipo: string, texto: string, usuarioId: string | null) =>
    c.query("INSERT INTO crm_actividades (id, interesado_id, tipo, texto, usuario_id) VALUES ($1,$2,$3,$4,$5)", [uuidv7(), interesadoId, tipo, texto.slice(0, 500), usuarioId]);

  /** Lista: abiertos por defecto; «para hoy» = con contacto pendiente hasta hoy; «míos» = los del usuario */
  app.get("/central/crm/interesados", async (req) => {
    const q = z.object({ etapa: z.enum([...ETAPAS, "ABIERTOS", "TODOS"]).default("ABIERTOS"), buscar: z.string().max(80).optional(), vendedorId: uuid.optional(),
      mios: z.enum(["1"]).optional(), hoy: z.enum(["1"]).optional() }).parse(req.query);
    const b = q.buscar?.trim() || null;
    return (await pool.query(
      `SELECT ${COLS} ${DESDE}
        WHERE i.empresa_id = $1
          AND ($2 = 'TODOS' OR ($2 = 'ABIERTOS' AND i.etapa NOT IN ('GANADO','PERDIDO')) OR i.etapa = $2)
          AND ($3::text IS NULL OR i.nombre ILIKE '%' || $3 || '%' OR i.interes ILIKE '%' || $3 || '%'
               OR (regexp_replace($3, '\\D', '', 'g') <> '' AND regexp_replace(COALESCE(i.telefono, ''), '\\D', '', 'g') LIKE '%' || regexp_replace($3, '\\D', '', 'g') || '%'))
          AND ($4::uuid IS NULL OR i.vendedor_id = $4)
          AND (NOT $5::boolean OR (i.proximo_contacto IS NOT NULL AND i.proximo_contacto < date_trunc('day', now() AT TIME ZONE 'America/Santo_Domingo') AT TIME ZONE 'America/Santo_Domingo' + interval '1 day'
                                   AND i.etapa NOT IN ('GANADO','PERDIDO')))
        ORDER BY i.proximo_contacto ASC NULLS LAST, i.actualizado_en DESC LIMIT 500`,
      [empresaDe(req), q.etapa, b, q.mios ? usuarioDe(req) : (q.vendedorId ?? null), !!q.hoy])).rows;
  });

  app.get("/central/crm/interesados/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const i = (await pool.query(`SELECT ${COLS} ${DESDE} WHERE i.id = $1 AND i.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!i) throw new ErrorNegocio("No existe ese interesado", 404);
    const actividades = (await pool.query(
      `SELECT a.id, a.tipo, a.texto, a.creado_en AS "creadoEn", u.nombre AS usuario FROM crm_actividades a LEFT JOIN usuarios u ON u.id = a.usuario_id
        WHERE a.interesado_id = $1 ORDER BY a.creado_en DESC`, [id])).rows;
    // otros con el mismo teléfono (para no atender dos veces a la misma persona) y si ya es cliente
    const tel = (i.telefono ?? "").replace(/\D/g, "");
    const parecidos = tel.length >= 7 ? (await pool.query(
      `SELECT 'INTERESADO' AS tipo, x.id, x.nombre, x.etapa AS detalle FROM crm_interesados x
        WHERE x.empresa_id = $1 AND x.id <> $2 AND regexp_replace(COALESCE(x.telefono, ''), '\\D', '', 'g') = $3
       UNION ALL
       SELECT 'CLIENTE', c.id, c.nombre, NULL FROM clientes c WHERE c.empresa_id = $1 AND regexp_replace(COALESCE(c.telefono, ''), '\\D', '', 'g') = $3 LIMIT 10`,
      [empresaId, id, tel])).rows : [];
    return { ...i, actividades, parecidos };
  });

  app.post("/central/crm/interesados", async (req, rep) => {
    const b = InteresadoZ.parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    await revisar(empresaId, b);
    return enTx(async (c) => {
      await c.query("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM crm_interesados WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      const id = uuidv7();
      await c.query(
        `INSERT INTO crm_interesados (id, empresa_id, numero, sucursal_id, nombre, telefono, email, documento, interes, monto_estimado, forma_pago, origen, vendedor_id, proximo_contacto, notas, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [id, empresaId, numero, b.sucursalId, b.nombre, vacio(b.telefono), vacio(b.email), vacio(b.documento), b.interes, b.montoEstimado || null, b.formaPago, b.origen,
          b.vendedorId ?? usuarioId, b.proximoContacto, vacio(b.notas), usuarioId]);
      rep.code(201);
      return { id, numero };
    });
  });

  app.put("/central/crm/interesados/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = InteresadoZ.parse(req.body);
    const empresaId = empresaDe(req);
    await revisar(empresaId, b);
    const r = await pool.query(
      `UPDATE crm_interesados SET sucursal_id = $3, nombre = $4, telefono = $5, email = $6, documento = $7, interes = $8, monto_estimado = $9, forma_pago = $10, origen = $11,
              vendedor_id = $12, proximo_contacto = $13, notas = $14, actualizado_en = now() WHERE id = $1 AND empresa_id = $2`,
      [id, empresaId, b.sucursalId, b.nombre, vacio(b.telefono), vacio(b.email), vacio(b.documento), b.interes, b.montoEstimado || null, b.formaPago, b.origen, b.vendedorId,
        b.proximoContacto, vacio(b.notas)]);
    if (!r.rowCount) throw new ErrorNegocio("No existe ese interesado", 404);
    return { ok: true };
  });

  /** Lo que se hizo (llamada, WhatsApp, visita, nota, cotización) y, si se quiere, cuándo volver a contactarlo */
  app.post("/central/crm/interesados/:id/actividades", async (req, rep) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ tipo: z.enum(["NOTA", "LLAMADA", "WHATSAPP", "VISITA", "COTIZACION"]), texto: z.string().trim().min(2, "Escriba qué pasó").max(500),
      proximoContacto: fechaHora.nullable().optional() }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    return enTx(async (c) => {
      const i = await existe(c, empresaId, id);
      await actividad(c, id, b.tipo, b.texto, usuarioId);
      // el primer contacto lo pasa de «nuevo» a «contactado»
      const avanza = i.etapa === "NUEVO" && b.tipo !== "NOTA";
      if (avanza) await actividad(c, id, "ETAPA", "Nuevo → Contactado", usuarioId);
      await c.query(`UPDATE crm_interesados SET actualizado_en = now()${avanza ? ", etapa = 'CONTACTADO'" : ""}${b.proximoContacto !== undefined ? ", proximo_contacto = $2" : ""} WHERE id = $1`,
        b.proximoContacto !== undefined ? [id, b.proximoContacto] : [id]);
      rep.code(201);
      return { ok: true };
    });
  });

  /** Cambiar de etapa; al perderlo hace falta el motivo. Ganado o perdido lo cierra (y quita el próximo contacto). */
  app.post("/central/crm/interesados/:id/etapa", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ etapa: z.enum(ETAPAS), motivo: z.string().trim().max(200).optional() }).parse(req.body);
    if (b.etapa === "PERDIDO" && !b.motivo) throw new ErrorNegocio("Indique por qué se perdió (precio, compró en otro lado, no calificó al crédito…)");
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    return enTx(async (c) => {
      const i = await existe(c, empresaId, id);
      if (i.etapa === b.etapa) return { ok: true };
      const cierra = b.etapa === "GANADO" || b.etapa === "PERDIDO";
      await c.query(`UPDATE crm_interesados SET etapa = $2, motivo_perdida = $3, cerrado_en = ${cierra ? "now()" : "NULL"}${cierra ? ", proximo_contacto = NULL" : ""}, actualizado_en = now() WHERE id = $1`,
        [id, b.etapa, b.etapa === "PERDIDO" ? b.motivo : null]);
      await actividad(c, id, "ETAPA", `${NOMBRE_ETAPA[i.etapa]} → ${NOMBRE_ETAPA[b.etapa]}${b.motivo ? `: ${b.motivo}` : ""}`, usuarioId);
      return { ok: true };
    });
  });

  /** Enlazar con su cliente (el que ya existía o el que se acaba de crear con sus datos); si no estaba cerrado, queda ganado */
  app.post("/central/crm/interesados/:id/cliente", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    return enTx(async (c) => {
      const i = await existe(c, empresaId, id);
      const cl = (await c.query<{ nombre: string }>("SELECT nombre FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId])).rows[0];
      if (!cl) throw new ErrorNegocio("No existe ese cliente", 404);
      await c.query(`UPDATE crm_interesados SET cliente_id = $2, actualizado_en = now()${i.etapa === "PERDIDO" ? "" : ", etapa = 'GANADO', cerrado_en = COALESCE(cerrado_en, now()), proximo_contacto = NULL"} WHERE id = $1`, [id, clienteId]);
      await actividad(c, id, "ETAPA", `Enlazado con el cliente ${cl.nombre}${i.etapa !== "GANADO" && i.etapa !== "PERDIDO" ? ` · ${NOMBRE_ETAPA[i.etapa]} → Ganado` : ""}`, usuarioId);
      return { ok: true };
    });
  });

  /** Cómo va el embudo: abiertos por etapa, ganados y perdidos del período, conversión, por origen y por vendedor */
  app.get("/central/crm/resumen", async (req) => {
    const q = z.object({ desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.query);
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const hasta = q.hasta ?? hoy, desde = q.desde ?? hasta.slice(0, 8) + "01";
    const empresaId = empresaDe(req);
    const etapas = (await pool.query<{ etapa: string; n: number; monto: string }>(
      `SELECT etapa, count(*)::int AS n, COALESCE(SUM(monto_estimado), 0)::text AS monto FROM crm_interesados WHERE empresa_id = $1 AND etapa NOT IN ('GANADO','PERDIDO') GROUP BY etapa`,
      [empresaId])).rows;
    const rango = `(%s AT TIME ZONE 'America/Santo_Domingo')::date BETWEEN $2 AND $3`;
    const periodo = (await pool.query<{ nuevos: number; ganados: number; perdidos: number; para_hoy: number }>(
      `SELECT count(*) FILTER (WHERE ${rango.replace("%s", "creado_en")})::int AS nuevos,
              count(*) FILTER (WHERE etapa = 'GANADO' AND ${rango.replace("%s", "cerrado_en")})::int AS ganados,
              count(*) FILTER (WHERE etapa = 'PERDIDO' AND ${rango.replace("%s", "cerrado_en")})::int AS perdidos,
              count(*) FILTER (WHERE etapa NOT IN ('GANADO','PERDIDO') AND proximo_contacto IS NOT NULL
                               AND (proximo_contacto AT TIME ZONE 'America/Santo_Domingo')::date <= (now() AT TIME ZONE 'America/Santo_Domingo')::date)::int AS para_hoy
         FROM crm_interesados WHERE empresa_id = $1`, [empresaId, desde, hasta])).rows[0]!;
    const porOrigen = (await pool.query(
      `SELECT origen, count(*)::int AS nuevos, count(*) FILTER (WHERE etapa = 'GANADO')::int AS ganados FROM crm_interesados
        WHERE empresa_id = $1 AND ${rango.replace("%s", "creado_en")} GROUP BY origen ORDER BY nuevos DESC`, [empresaId, desde, hasta])).rows;
    const porVendedor = (await pool.query(
      `SELECT COALESCE(u.nombre, 'Sin asignar') AS vendedor, count(*) FILTER (WHERE i.etapa NOT IN ('GANADO','PERDIDO'))::int AS abiertos,
              count(*) FILTER (WHERE i.etapa = 'GANADO' AND ${rango.replace("%s", "i.cerrado_en")})::int AS ganados,
              count(*) FILTER (WHERE i.etapa = 'PERDIDO' AND ${rango.replace("%s", "i.cerrado_en")})::int AS perdidos
         FROM crm_interesados i LEFT JOIN usuarios u ON u.id = i.vendedor_id WHERE i.empresa_id = $1 GROUP BY u.nombre ORDER BY ganados DESC, abiertos DESC`,
      [empresaId, desde, hasta])).rows;
    const motivos = (await pool.query(
      `SELECT motivo_perdida AS motivo, count(*)::int AS n FROM crm_interesados WHERE empresa_id = $1 AND etapa = 'PERDIDO' AND ${rango.replace("%s", "cerrado_en")}
        GROUP BY motivo_perdida ORDER BY n DESC LIMIT 8`, [empresaId, desde, hasta])).rows;
    const cerrados = periodo.ganados + periodo.perdidos;
    return { desde, hasta, etapas, ...{ nuevos: periodo.nuevos, ganados: periodo.ganados, perdidos: periodo.perdidos, paraHoy: periodo.para_hoy },
      conversion: cerrados ? Math.round((periodo.ganados / cerrados) * 1000) / 10 : null, porOrigen, porVendedor, motivos };
  });
}

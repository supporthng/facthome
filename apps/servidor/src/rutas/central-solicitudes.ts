import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { uuidv7, evaluarCredito, type HistorialCredito } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { estadoContrato } from "./contrato.js";

/**
 * Solicitud y aprobación de crédito. El vendedor llena la ficha del cliente (dónde vive, dónde trabaja, cuánto gana, referencias) y el
 * gerente la aprueba con un límite o la rechaza con su motivo. Aprobar pone ese límite de crédito al cliente. Si la empresa lo exige
 * (credito_config.exigir_solicitud), no se vende a plazos sin una solicitud aprobada y vigente.
 *  · El vendedor: /central/ventas/solicitudes-credito (permiso «Vender») y /central/facturas/… (permiso «Facturas»).
 *  · El gerente: /central/cxc/solicitudes (leer con sesión; aprobar y rechazar con «Cuentas por cobrar»).
 */
const uuid = z.string().uuid();
const texto = (n: number) => z.string().trim().max(n).optional().transform((v) => v || undefined);
export const DatosSolicitud = z.object({
  direccion: texto(200), sector: texto(80), ciudad: texto(80),
  vivienda: z.enum(["PROPIA", "ALQUILADA", "FAMILIAR"]).optional(), tiempoResidencia: texto(40), telefono2: texto(30),
  trabajo: z.object({ empresa: texto(120), cargo: texto(80), telefono: texto(30), direccion: texto(200), tiempo: texto(40) }).default({}),
  ingresos: z.number().min(0).max(100_000_000),
  otrosIngresos: z.number().min(0).max(100_000_000).optional(),
  dependientes: z.number().int().min(0).max(30).optional(),
  // Para el puntaje: gastos del mes, tipo de empleo, tiempo en él (meses) y comprobantes de ingreso que trajo
  gastos: z.number().min(0).max(100_000_000).optional(),
  tipoEmpleo: z.enum(["FIJO", "INDEPENDIENTE", "INFORMAL", "PENSIONADO"]).optional(),
  antiguedadMeses: z.number().int().min(0).max(720).optional(),
  documentos: z.object({ cartaTrabajo: z.boolean().optional(), comprobantes: z.boolean().optional() }).optional(),
  referencias: z.array(z.object({ nombre: z.string().trim().min(2).max(120), telefono: z.string().trim().min(7).max(30), relacion: texto(40) })).min(1, "Ponga al menos una referencia").max(4),
  notas: texto(500),
});

type Db = Pick<PoolClient, "query">;
/** Solicitud vigente del cliente: la más reciente, si está aprobada y no ha vencido */
export async function solicitudVigente(c: Db, clienteId: string) {
  return (await c.query<{ id: string; limite: string; vence: string | null }>(
    `SELECT id, limite_aprobado::text AS limite, to_char(vence,'YYYY-MM-DD') AS vence FROM solicitudes_credito
      WHERE cliente_id = $1 AND estado = 'APROBADA' AND (vence IS NULL OR vence >= (now() AT TIME ZONE 'America/Santo_Domingo')::date)
      ORDER BY revisado_en DESC LIMIT 1`, [clienteId])).rows[0] ?? null;
}
/** Para vender a plazos: si la empresa exige solicitud, el cliente debe tener una aprobada y vigente */
export async function exigirSolicitudAprobada(c: Db, empresaId: string, clienteId: string, nombre: string) {
  const exige = (await c.query<{ x: boolean }>("SELECT exigir_solicitud AS x FROM credito_config WHERE empresa_id = $1", [empresaId])).rows[0]?.x;
  if (!exige || await solicitudVigente(c, clienteId)) return;
  const pend = (await c.query("SELECT 1 FROM solicitudes_credito WHERE cliente_id = $1 AND estado = 'PENDIENTE'", [clienteId])).rowCount;
  throw new ErrorNegocio(pend
    ? `La solicitud de crédito de ${nombre} todavía no se ha aprobado: pida al gerente que la revise`
    : `${nombre} necesita una solicitud de crédito aprobada para comprar a plazos: llénela con «Solicitud de crédito»`);
}

const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
/** Cómo ha pagado el cliente en la tienda: contratos terminados y recuperados, atraso de hoy, promesas incumplidas y lo que debe */
export async function historialCredito(c: Db, clienteId: string, tieneCedula: boolean): Promise<HistorialCredito> {
  const r = (await c.query<{ pagados: number; recuperados: number; incumplidas: number; debe: string }>(
    `SELECT (SELECT count(*)::int FROM cxc_planes WHERE cliente_id = $1 AND estado = 'PAGADO') AS pagados,
            (SELECT count(*)::int FROM cxc_planes WHERE cliente_id = $1 AND estado = 'RECUPERADO') AS recuperados,
            (SELECT count(*)::int FROM rpt_cxc_promesas WHERE cliente_id = $1 AND estado = 'VENCIDA') AS incumplidas,
            (SELECT COALESCE(SUM(monto), 0)::text FROM cxc_movimientos WHERE cliente_id = $1) AS debe`, [clienteId])).rows[0]!;
  const activos = (await c.query<{ id: string; cliente_id: string; venta_id: string | null; creado_en: string; mora_pct: string; dias_gracia: number }>(
    "SELECT id, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia FROM cxc_planes WHERE cliente_id = $1 AND estado = 'ACTIVO'", [clienteId])).rows;
  let atraso = 0;
  const hoy = hoyRD();
  for (const p of activos) for (const x of (await estadoContrato(c as never, p, hoy, false)).calendario) if (x.estado === "VENCIDA") atraso = Math.max(atraso, x.diasAtraso);
  return { contratosPagados: r.pagados, contratosRecuperados: r.recuperados, diasAtrasoActual: atraso, promesasIncumplidas: r.incumplidas, debeHoy: Math.max(0, Number(r.debe)), tieneCedula };
}
/** Evaluación de una solicitud con el historial de hoy */
async function evaluarSolicitud(c: Db, s: { cliente_id: string; datos: z.infer<typeof DatosSolicitud>; tiene_cedula: boolean }) {
  const historial = await historialCredito(c, s.cliente_id, s.tiene_cedula);
  return { historial, evaluacion: evaluarCredito(s.datos, historial) };
}

export async function rutasCentralSolicitudes(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const clienteDe = async (empresaId: string, clienteId: string) => {
    const c = (await pool.query<{ nombre: string }>("SELECT nombre FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId])).rows[0];
    if (!c) throw new ErrorNegocio("No existe ese cliente", 404);
    return c;
  };
  const COLS = `s.id, s.cliente_id AS "clienteId", cl.nombre AS cliente, cl.documento, cl.telefono, s.estado, s.datos, s.limite_solicitado::text AS "limiteSolicitado",
                s.limite_aprobado::text AS "limiteAprobado", s.motivo, to_char(s.vence,'YYYY-MM-DD') AS vence, s.creado_en AS "creadoEn", s.revisado_en AS "revisadoEn",
                uc.nombre AS "creadoPor", ur.nombre AS "revisadoPor", cl.limite_credito::text AS "limiteActual",
                (SELECT COALESCE(SUM(monto),0)::text FROM cxc_movimientos WHERE cliente_id = s.cliente_id) AS "debeHoy",
                (SELECT count(*)::int FROM cxc_planes p WHERE p.cliente_id = s.cliente_id AND p.estado = 'ACTIVO') AS "contratosActivos",
                (s.cedula_frente IS NOT NULL OR s.cedula_dorso IS NOT NULL) AS "tieneCedula", s.puntaje, s.evaluacion`;
  const DESDE = `FROM solicitudes_credito s JOIN clientes cl ON cl.id = s.cliente_id
                 LEFT JOIN usuarios uc ON uc.id = s.creado_por LEFT JOIN usuarios ur ON ur.id = s.revisado_por`;

  // ---------------------------------------------------------- El vendedor
  for (const b of ["/central/ventas", "/central/facturas"]) {
    /** Solicitudes de un cliente (la más reciente primero) y si puede comprar a plazos hoy */
    app.get(`${b}/solicitudes-credito`, async (req) => {
      const { clienteId } = z.object({ clienteId: uuid }).parse(req.query);
      const empresaId = empresaDe(req);
      await clienteDe(empresaId, clienteId);
      const lista = (await pool.query(`SELECT ${COLS} ${DESDE} WHERE s.cliente_id = $1 AND s.empresa_id = $2 ORDER BY s.creado_en DESC LIMIT 10`, [clienteId, empresaId])).rows;
      const exige = !!(await pool.query<{ x: boolean }>("SELECT exigir_solicitud AS x FROM credito_config WHERE empresa_id = $1", [empresaId])).rows[0]?.x;
      return { exige, vigente: await solicitudVigente(pool, clienteId), solicitudes: lista };
    });
    app.post(`${b}/solicitudes-credito`, async (req, rep) => {
      const foto = z.string().regex(/^data:image\/(jpeg|png|webp);base64,/, "Foto inválida").max(400_000, "La foto es muy pesada").optional();
      const x = z.object({ clienteId: uuid, limiteSolicitado: z.number().min(0).max(100_000_000).optional(), datos: DatosSolicitud,
        cedula: z.object({ frente: foto, dorso: foto }).default({}) }).parse(req.body);
      const empresaId = empresaDe(req);
      await clienteDe(empresaId, x.clienteId);
      if ((await pool.query("SELECT 1 FROM solicitudes_credito WHERE cliente_id = $1 AND estado = 'PENDIENTE'", [x.clienteId])).rowCount) {
        throw new ErrorNegocio("Este cliente ya tiene una solicitud esperando aprobación");
      }
      const id = uuidv7();
      await pool.query(
        `INSERT INTO solicitudes_credito (id, empresa_id, cliente_id, datos, limite_solicitado, creado_por, cedula_frente, cedula_dorso) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
        [id, empresaId, x.clienteId, JSON.stringify(x.datos), x.limiteSolicitado ?? null, usuarioDe(req), x.cedula.frente ?? null, x.cedula.dorso ?? null]);
      // la dirección y el teléfono de la solicitud completan la ficha del cliente si estaban vacíos
      await pool.query(
        `UPDATE clientes SET direccion = COALESCE(NULLIF(direccion,''), $2), telefono = COALESCE(NULLIF(telefono,''), $3) WHERE id = $1`,
        [x.clienteId, [x.datos.direccion, x.datos.sector, x.datos.ciudad].filter(Boolean).join(", ") || null, x.datos.telefono2 ?? null]);
      rep.code(201);
      return { id };
    });
  }

  // ---------------------------------------------------------- El gerente
  app.get("/central/cxc/solicitudes", async (req) => {
    const { estado } = z.object({ estado: z.enum(["PENDIENTE", "APROBADA", "RECHAZADA", "REVISION", "TODAS"]).default("PENDIENTE") }).parse(req.query);
    return (await pool.query(
      `SELECT ${COLS} ${DESDE} WHERE s.empresa_id = $1 AND ($2::text = 'TODAS' OR s.estado = $2::text) ORDER BY s.creado_en DESC LIMIT 200`, [empresaDe(req), estado])).rows;
  });
  /** Fotos de la cédula de una solicitud (solo para quien revisa: se piden aparte, no van en la lista) */
  app.get("/central/cxc/solicitudes/:id/cedula", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = (await pool.query<{ frente: string | null; dorso: string | null }>(
      "SELECT cedula_frente AS frente, cedula_dorso AS dorso FROM solicitudes_credito WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req)])).rows[0];
    if (!r) throw new ErrorNegocio("No existe esa solicitud", 404);
    return r;
  });
  /** Evaluación crediticia de la solicitud: puntaje de 0 a 100 por criterios, riesgo, límite e inicial sugeridos */
  app.get("/central/cxc/solicitudes/:id/evaluacion", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const s = (await pool.query<{ cliente_id: string; datos: z.infer<typeof DatosSolicitud>; tiene_cedula: boolean }>(
      `SELECT cliente_id, datos, (cedula_frente IS NOT NULL OR cedula_dorso IS NOT NULL) AS tiene_cedula FROM solicitudes_credito WHERE id = $1 AND empresa_id = $2`, [id, empresaDe(req)])).rows[0];
    if (!s) throw new ErrorNegocio("No existe esa solicitud", 404);
    return evaluarSolicitud(pool, s);
  });
  /** Aprobar con un límite, rechazar con su motivo, o devolverla al vendedor para revisión (también con motivo). Guarda el puntaje del momento. */
  app.post("/central/cxc/solicitudes/:id/revisar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      aprobar: z.boolean(), revision: z.boolean().optional(), limite: z.number().min(0).max(100_000_000).optional(), motivo: z.string().trim().max(300).optional(),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const s = (await pool.query<{ cliente_id: string; estado: string; datos: z.infer<typeof DatosSolicitud>; tiene_cedula: boolean }>(
      "SELECT cliente_id, estado, datos, (cedula_frente IS NOT NULL OR cedula_dorso IS NOT NULL) AS tiene_cedula FROM solicitudes_credito WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!s) throw new ErrorNegocio("No existe esa solicitud", 404);
    if (s.estado !== "PENDIENTE") throw new ErrorNegocio("Esa solicitud ya se revisó");
    const revision = !b.aprobar && !!b.revision;
    if (b.aprobar && !(b.limite && b.limite > 0)) throw new ErrorNegocio("Indique el límite de crédito que aprueba");
    if (!b.aprobar && !(b.motivo && b.motivo.length >= 3)) throw new ErrorNegocio(revision ? "Indique qué debe completar o revisar el vendedor" : "Indique por qué se rechaza");
    const { evaluacion } = await evaluarSolicitud(pool, s);
    const meses = (await pool.query<{ m: number }>("SELECT solicitud_meses AS m FROM credito_config WHERE empresa_id = $1", [empresaId])).rows[0]?.m ?? 12;
    await pool.query(
      `UPDATE solicitudes_credito SET estado = $2::text, limite_aprobado = $3, motivo = $4, revisado_por = $5, revisado_en = now(),
              vence = CASE WHEN $2::text = 'APROBADA' THEN (now() AT TIME ZONE 'America/Santo_Domingo')::date + make_interval(months => $6::int) END,
              puntaje = $7, evaluacion = $8::jsonb
        WHERE id = $1`, [id, b.aprobar ? "APROBADA" : revision ? "REVISION" : "RECHAZADA", b.aprobar ? b.limite : null, b.motivo ?? null, usuarioDe(req), meses,
        evaluacion.puntaje, JSON.stringify(evaluacion)]);
    if (b.aprobar) await pool.query("UPDATE clientes SET limite_credito = $2 WHERE id = $1", [s.cliente_id, b.limite]);
    return { ok: true, puntaje: evaluacion.puntaje };
  });
  /** Exigir o no la solicitud para vender a plazos, y cuántos meses vale una aprobación */
  app.get("/central/cxc/config/solicitudes", async (req) => {
    const r = (await pool.query<{ exigir: boolean; meses: number }>("SELECT exigir_solicitud AS exigir, solicitud_meses AS meses FROM credito_config WHERE empresa_id = $1", [empresaDe(req)])).rows[0];
    return { exigir: r?.exigir ?? false, meses: r?.meses ?? 12 };
  });
  app.put("/central/cxc/config/solicitudes", async (req) => {
    const b = z.object({ exigir: z.boolean(), meses: z.number().int().min(1).max(60) }).parse(req.body);
    await pool.query(
      `INSERT INTO credito_config (empresa_id, exigir_solicitud, solicitud_meses) VALUES ($1,$2,$3)
       ON CONFLICT (empresa_id) DO UPDATE SET exigir_solicitud = EXCLUDED.exigir_solicitud, solicitud_meses = EXCLUDED.solicitud_meses`, [empresaDe(req), b.exigir, b.meses]);
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { diasLaborables, vacacionesGanadas } from "../prestaciones.js";

/**
 * Recursos humanos › Vacaciones (permiso «admin.nomina»): lo que cada empleado ha ganado (14 días laborables por año de servicio,
 * 18 desde el quinto, art. 177), lo que ha tomado o tiene programado y su saldo. Se registran los períodos (desde, hasta y los días
 * laborables que descuentan) y se anulan con su motivo. No pueden pasar del saldo ni cruzarse con otras vacaciones del mismo empleado.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

interface EmpleadoVac { id: string; numero: number; nombre: string; cargo: string; ingreso: string; salida: string | null; tomados: number }

/** Saldo de un empleado a hoy (o a su fecha de salida) */
function saldoDe(e: EmpleadoVac) {
  const g = vacacionesGanadas(e.ingreso, e.salida && e.salida < hoyRD() ? e.salida : hoyRD());
  return { ...g, tomados: e.tomados, saldo: g.ganados - e.tomados };
}

export async function rutasCentralVacaciones(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const SQL = `SELECT e.id, e.numero, e.nombres || ' ' || e.apellidos AS nombre, e.cargo, to_char(e.fecha_ingreso, 'YYYY-MM-DD') AS ingreso,
                      to_char(e.fecha_salida, 'YYYY-MM-DD') AS salida,
                      COALESCE((SELECT SUM(v.dias) FROM empleados_vacaciones v WHERE v.empleado_id = e.id AND v.estado = 'VIGENTE'), 0)::int AS tomados
                 FROM empleados e`;

  /** Todos los empleados activos con su saldo, quién está de vacaciones hoy y las próximas */
  app.get("/central/nomina/vacaciones", async (req) => {
    const empresaId = empresaDe(req), hoy = hoyRD();
    const emps = (await pool.query<EmpleadoVac>(`${SQL} WHERE e.empresa_id = $1 AND (e.fecha_salida IS NULL OR e.fecha_salida >= $2) ORDER BY e.nombres, e.apellidos`, [empresaId, hoy])).rows;
    const proximas = (await pool.query<{ empleadoId: string; desde: string; hasta: string; dias: number }>(
      `SELECT v.empleado_id AS "empleadoId", to_char(v.desde, 'YYYY-MM-DD') AS desde, to_char(v.hasta, 'YYYY-MM-DD') AS hasta, v.dias
         FROM empleados_vacaciones v WHERE v.empresa_id = $1 AND v.estado = 'VIGENTE' AND v.hasta >= $2 ORDER BY v.desde`, [empresaId, hoy])).rows;
    return emps.map((e) => {
      const s = saldoDe(e);
      const suyas = proximas.filter((p) => p.empleadoId === e.id);
      return { ...e, anios: s.anios, ganados: s.ganados, tomados: s.tomados, saldo: s.saldo, proximoAniversario: s.proximoAniversario, diasProximo: s.diasProximo,
        deVacaciones: suyas.find((p) => p.desde <= hoy) ?? null, proxima: suyas.find((p) => p.desde > hoy) ?? null };
    });
  });

  /** Un empleado: sus períodos ganados y sus vacaciones (también las anuladas) */
  app.get("/central/nomina/vacaciones/:empleadoId", async (req) => {
    const { empleadoId } = z.object({ empleadoId: uuid }).parse(req.params);
    const e = (await pool.query<EmpleadoVac>(`${SQL} WHERE e.id = $1 AND e.empresa_id = $2`, [empleadoId, empresaDe(req)])).rows[0];
    if (!e) throw new ErrorNegocio("No existe ese empleado", 404);
    const registros = (await pool.query(
      `SELECT v.id, to_char(v.desde, 'YYYY-MM-DD') AS desde, to_char(v.hasta, 'YYYY-MM-DD') AS hasta, v.dias, v.nota, v.estado, v.creado_en AS "creadoEn",
              u.nombre AS "creadoPor", v.motivo_anulacion AS "motivoAnulacion"
         FROM empleados_vacaciones v LEFT JOIN usuarios u ON u.id = v.creado_por WHERE v.empleado_id = $1 ORDER BY v.desde DESC`, [empleadoId])).rows;
    return { ...e, ...saldoDe(e), registros };
  });

  /** Días laborables de un período, para proponerlos al registrar (de lunes a viernes o de lunes a sábado) */
  app.get("/central/nomina/vacaciones-dias", async (req) => {
    const q = z.object({ desde: fechaZ, hasta: fechaZ, sabado: z.enum(["0", "1"]).default("1") }).parse(req.query);
    if (q.hasta < q.desde) throw new ErrorNegocio("La fecha de regreso no puede ser antes de la salida");
    return { dias: diasLaborables(q.desde, q.hasta, q.sabado === "1") };
  });

  app.post("/central/nomina/vacaciones", async (req, rep) => {
    const b = z.object({ empleadoId: uuid, desde: fechaZ, hasta: fechaZ, dias: z.coerce.number().int().min(1, "Indique los días").max(60),
      nota: z.string().trim().max(200).optional() }).parse(req.body);
    if (b.hasta < b.desde) throw new ErrorNegocio("La fecha de regreso no puede ser antes de la salida");
    const empresaId = empresaDe(req);
    return enTransaccion(async (c) => {
      const e = (await c.query<EmpleadoVac>(`${SQL} WHERE e.id = $1 AND e.empresa_id = $2 FOR UPDATE OF e`, [b.empleadoId, empresaId])).rows[0];
      if (!e) throw new ErrorNegocio("No existe ese empleado", 404);
      if (e.salida && e.salida < b.desde) throw new ErrorNegocio("El empleado ya no trabaja en la empresa en esas fechas");
      const s = saldoDe(e);
      if (b.dias > s.saldo) {
        throw new ErrorNegocio(s.anios === 0
          ? `${e.nombre} todavía no cumple su primer año (el ${s.proximoAniversario}): aún no tiene vacaciones ganadas.`
          : `${e.nombre} tiene ${s.saldo} día(s) de vacaciones disponibles: no se le pueden dar ${b.dias}.`);
      }
      const choque = (await c.query<{ desde: string; hasta: string }>(
        `SELECT to_char(desde, 'DD/MM/YYYY') AS desde, to_char(hasta, 'DD/MM/YYYY') AS hasta FROM empleados_vacaciones
          WHERE empleado_id = $1 AND estado = 'VIGENTE' AND desde <= $3 AND hasta >= $2 LIMIT 1`, [b.empleadoId, b.desde, b.hasta])).rows[0];
      if (choque) throw new ErrorNegocio(`Se cruza con las vacaciones del ${choque.desde} al ${choque.hasta}`);
      const id = uuidv7();
      await c.query(`INSERT INTO empleados_vacaciones (id, empresa_id, empleado_id, desde, hasta, dias, nota, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, empresaId, b.empleadoId, b.desde, b.hasta, b.dias, b.nota || null, usuarioDe(req)]);
      rep.code(201);
      return { id, saldo: s.saldo - b.dias };
    });
  });

  app.post("/central/nomina/vacaciones/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Escriba el motivo").max(200) }).parse(req.body);
    const r = await pool.query(
      `UPDATE empleados_vacaciones SET estado = 'ANULADA', anulada_por = $3, anulada_en = now(), motivo_anulacion = $4
        WHERE id = $1 AND empresa_id = $2 AND estado = 'VIGENTE'`, [id, empresaDe(req), usuarioDe(req), motivo]);
    if (!r.rowCount) throw new ErrorNegocio("Esas vacaciones no existen o ya están anuladas", 404);
    return { ok: true };
  });
}

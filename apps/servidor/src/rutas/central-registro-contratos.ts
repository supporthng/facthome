import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool, ErrorNegocio } from "../db.js";
import { codigoContrato } from "./contrato.js";

/**
 * Área crediticia › Registro de contratos (Ley 483 sobre venta condicional de muebles; permiso «admin.cxc»).
 * El vendedor debe registrar cada contrato de venta condicional dentro de los 30 días de firmado, en la oficina de registro de ventas
 * condicionales del municipio. Aquí se ven los que faltan (con los días que quedan o los que pasaron) y se anota el registro:
 * fecha, número (o libro y folio), oficina, costo y nota. Si se anotó mal, se quita con su motivo.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
export const PLAZO_REGISTRO_DIAS = 30;

export async function rutasCentralRegistroContratos(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;

  app.get("/central/cxc/registros", async (req) => {
    const q = z.object({ vista: z.enum(["PENDIENTES", "REGISTRADOS"]).default("PENDIENTES"), buscar: z.string().trim().max(60).optional() }).parse(req.query);
    const empresaId = empresaDe(req), hoy = hoyRD();
    const b = q.buscar || null;
    const filas = (await pool.query<{ numero: number; fecha: string } & Record<string, unknown>>(
      `SELECT p.id, p.numero, p.estado, p.total::text, to_char(p.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS fecha,
              c.id AS "clienteId", c.nombre AS cliente, c.documento, c.telefono,
              COALESCE(d.encf, v.numero_documento, v.numero_interno::text) AS factura,
              to_char(p.registro_fecha, 'YYYY-MM-DD') AS "registroFecha", p.registro_numero AS "registroNumero", p.registro_oficina AS "registroOficina",
              p.registro_costo::text AS "registroCosto", p.registro_nota AS "registroNota", u.nombre AS "registradoPor"
         FROM cxc_planes p JOIN clientes c ON c.id = p.cliente_id
         LEFT JOIN ventas v ON v.id = p.venta_id LEFT JOIN ecf_documentos d ON d.venta_id = p.venta_id LEFT JOIN usuarios u ON u.id = p.registro_por
        WHERE p.empresa_id = $1
          AND ${q.vista === "PENDIENTES" ? "p.registro_fecha IS NULL AND p.estado = 'ACTIVO'" : "p.registro_fecha IS NOT NULL"}
          AND ($2::text IS NULL OR c.nombre ILIKE '%' || $2 || '%' OR c.documento LIKE $2 || '%' OR p.numero::text = ltrim(regexp_replace($2, '\\D', '', 'g'), '0'))
        ORDER BY ${q.vista === "PENDIENTES" ? "p.creado_en" : "p.registro_fecha DESC, p.numero DESC"} LIMIT 500`, [empresaId, b])).rows;
    const dias = (a: string, b2: string) => Math.round((Date.parse(b2) - Date.parse(a)) / 864e5);
    const conPlazo = filas.map((f) => {
      const limite = new Date(Date.parse(f.fecha) + PLAZO_REGISTRO_DIAS * 864e5).toISOString().slice(0, 10);
      return { ...f, contrato: codigoContrato(f.numero), limite, diasRestantes: dias(hoy, limite) };
    });
    const resumen = (await pool.query<{ pendientes: number; vencidos: number; porVencer: number }>(
      `SELECT COUNT(*)::int AS pendientes,
              COUNT(*) FILTER (WHERE (creado_en AT TIME ZONE 'America/Santo_Domingo')::date + $2::int < $3::date)::int AS vencidos,
              COUNT(*) FILTER (WHERE (creado_en AT TIME ZONE 'America/Santo_Domingo')::date + $2::int BETWEEN $3::date AND $3::date + 7)::int AS "porVencer"
         FROM cxc_planes WHERE empresa_id = $1 AND estado = 'ACTIVO' AND registro_fecha IS NULL`, [empresaId, PLAZO_REGISTRO_DIAS, hoy])).rows[0]!;
    return { plazoDias: PLAZO_REGISTRO_DIAS, resumen, contratos: conPlazo };
  });

  /** Anotar (o corregir) el registro de un contrato */
  app.put("/central/cxc/registros/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      fecha: fechaZ, numero: z.string().trim().min(1, "Escriba el número de registro (o libro y folio)").max(40),
      oficina: z.string().trim().min(3, "Escriba la oficina donde se registró").max(100),
      costo: z.union([z.string(), z.number()]).transform(String).refine((v) => v === "" || /^\d+(\.\d{1,2})?$/.test(v), "Costo inválido").optional(),
      nota: z.string().trim().max(200).optional(),
    }).parse(req.body);
    if (b.fecha > hoyRD()) throw new ErrorNegocio("La fecha de registro no puede ser futura");
    const p = (await pool.query<{ fecha: string }>(
      `SELECT to_char(creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS fecha FROM cxc_planes WHERE id = $1 AND empresa_id = $2`, [id, empresaDe(req)])).rows[0];
    if (!p) throw new ErrorNegocio("No existe ese contrato", 404);
    if (b.fecha < p.fecha) throw new ErrorNegocio("El registro no puede ser antes de la fecha del contrato");
    await pool.query(
      `UPDATE cxc_planes SET registro_fecha = $2, registro_numero = $3, registro_oficina = $4, registro_costo = $5, registro_nota = $6, registro_por = $7, registro_en = now()
        WHERE id = $1`, [id, b.fecha, b.numero, b.oficina, b.costo ? b.costo : null, b.nota || null, usuarioDe(req)]);
    return { ok: true };
  });

  /** Quitar un registro anotado por error (queda el motivo en la nota del contrato) */
  app.post("/central/cxc/registros/:id/quitar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Escriba el motivo").max(150) }).parse(req.body);
    const r = await pool.query(
      `UPDATE cxc_planes SET notas = COALESCE(notas || ' · ', '') || $3, registro_fecha = NULL, registro_numero = NULL, registro_oficina = NULL, registro_costo = NULL,
              registro_nota = NULL, registro_por = NULL, registro_en = NULL
        WHERE id = $1 AND empresa_id = $2 AND registro_fecha IS NOT NULL`,
      [id, empresaDe(req), `Se quitó el registro ${new Date().toISOString().slice(0, 10)}: ${motivo}`]);
    if (!r.rowCount) throw new ErrorNegocio("Ese contrato no tiene registro anotado", 404);
    return { ok: true };
  });
}

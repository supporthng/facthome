import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { contextoCaja } from "../contexto.js";
import { encolarFilas } from "../sync/outbox.js";
import { tienePermiso, type SesionCaja } from "../sesion.js";
import { reporteTurno } from "./cierre.js";

/**
 * Caja de cobros (mueblería), lo que no es cobrar una factura ni un abono:
 *  - Entrega de los cobradores de calle: lo que cobraron con sus recibos y lo que traen en efectivo; entra a la gaveta y al cuadre
 *    (movimiento ENTREGA_COBRADOR) y queda como entrega del cobrador (cobranza_entregas), igual que si se anotara en la oficina.
 *  - Recibos de pago de la sucursal para reimprimir (cualquier día o cliente).
 *  - Resumen del turno abierto: lo cobrado por forma de pago, sin cerrar el turno.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const sesionCaja = (req: FastifyRequest) => (req as FastifyRequest & { sesionCaja: SesionCaja }).sesionCaja;
/** Día de RD como rango de fechas UTC */
const DIA = (col: string, p: string) => `${col} >= (${p}::date + interval '4 hours') AND ${col} < (${p}::date + interval '28 hours')`;

/** Recibo listo para imprimir (la misma forma que devuelve el cobro de un abono) */
async function reciboImpreso(id: string, empresaId: string) {
  const r = (await pool.query(
    `SELECT r.id, 'REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0') AS recibo, r.tipo, r.monto::text AS abono, r.forma_pago AS "formaPago", r.referencia,
            r.saldo_anterior::text AS "saldoAnterior", r.saldo_nuevo::text AS "saldoNuevo", r.aplicaciones, r.creado_en AS fecha,
            json_build_object('nombre', c.nombre, 'documento', c.documento) AS cliente, COALESCE(u.nombre, '') AS cajero
       FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id JOIN clientes c ON c.id = r.cliente_id LEFT JOIN usuarios u ON u.id = r.usuario_id
      WHERE r.id = $1 AND s.empresa_id = $2`, [id, empresaId])).rows[0];
  if (!r) throw new ErrorNegocio("No existe ese recibo", 404);
  return { ...r, cambio: "0.00", copia: true };
}

export async function rutasCajaCobros(app: FastifyInstance) {
  /** Cobradores con dinero por entregar: por día (hoy y los 7 anteriores), lo cobrado en efectivo y en otras formas, y lo ya entregado */
  app.get("/cajas/:cajaId/cobradores", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const ctx = await contextoCaja(cajaId);
    const hoy = hoyRD();
    const filas = (await pool.query<{ cobradorId: string; cobrador: string; fecha: string; recibos: number; efectivo: string; otros: string; entregado: string }>(
      `WITH dias AS (SELECT generate_series($2::date - 7, $2::date, interval '1 day')::date AS fecha),
            cobradores AS (SELECT DISTINCT a.cobrador_id AS id FROM cobranza_asignaciones a JOIN usuarios u ON u.id = a.cobrador_id WHERE u.empresa_id = $1),
            cobrado AS (
              SELECT r.usuario_id, ((r.creado_en - interval '4 hours') AT TIME ZONE 'UTC')::date AS fecha, COUNT(*)::int AS recibos,
                     SUM(r.monto) FILTER (WHERE r.forma_pago = 'EFECTIVO') AS efectivo, SUM(r.monto) FILTER (WHERE r.forma_pago <> 'EFECTIVO') AS otros
                FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id
               WHERE s.empresa_id = $1 AND r.tipo = 'ABONO' AND r.turno_id IS NULL AND r.usuario_id IN (SELECT id FROM cobradores)
                 AND r.creado_en >= ($2::date - 7 + interval '4 hours')
               GROUP BY 1, 2),
            entregado AS (SELECT cobrador_id, fecha, SUM(monto) AS monto FROM cobranza_entregas WHERE empresa_id = $1 AND fecha >= $2::date - 7 GROUP BY 1, 2)
       SELECT c.usuario_id AS "cobradorId", u.nombre AS cobrador, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.recibos,
              COALESCE(c.efectivo, 0)::text AS efectivo, COALESCE(c.otros, 0)::text AS otros, COALESCE(e.monto, 0)::text AS entregado
         FROM cobrado c JOIN usuarios u ON u.id = c.usuario_id LEFT JOIN entregado e ON e.cobrador_id = c.usuario_id AND e.fecha = c.fecha
        WHERE c.fecha IN (SELECT fecha FROM dias)
        ORDER BY c.fecha DESC, u.nombre`, [ctx.empresaId, hoy])).rows;
    return filas.map((f) => ({ ...f, pendiente: Decimal.max(0, new Decimal(f.efectivo).minus(f.entregado)).toFixed(2) }))
      .filter((f) => f.fecha === hoy || new Decimal(f.pendiente).gt(0));
  });

  /** Los recibos que hizo el cobrador ese día (para cotejarlos con los que trae) */
  app.get("/cajas/:cajaId/cobradores/:cobradorId/recibos", async (req) => {
    const { cajaId, cobradorId } = z.object({ cajaId: uuid, cobradorId: uuid }).parse(req.params);
    const { fecha } = z.object({ fecha: fechaZ.default(hoyRD) }).parse(req.query);
    const ctx = await contextoCaja(cajaId);
    return (await pool.query(
      `SELECT r.id, 'REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0') AS recibo, c.nombre AS cliente, r.monto::text AS monto, r.forma_pago AS "formaPago",
              r.referencia, r.creado_en AS fecha
         FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id JOIN clientes c ON c.id = r.cliente_id
        WHERE s.empresa_id = $1 AND r.usuario_id = $2 AND r.tipo = 'ABONO' AND r.turno_id IS NULL AND ${DIA("r.creado_en", "$3")}
        ORDER BY r.numero`, [ctx.empresaId, cobradorId, fecha])).rows;
  });

  /** Recibir el efectivo del cobrador: entra a la gaveta del turno y queda anotado como su entrega. Si no cuadra, pide la explicación. */
  app.post("/cajas/:cajaId/cobradores/entregas", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const b = z.object({
      usuarioId: uuid, cobradorId: uuid, fecha: fechaZ.default(hoyRD),
      monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido"), nota: z.string().trim().max(200).optional(),
    }).parse(req.body);
    const s = sesionCaja(req);
    if (!tienePermiso(s.p, "cxc.abono")) throw new ErrorNegocio("Su usuario no puede recibir dinero de cobradores", 403);
    const valor = new Decimal(b.monto);
    if (valor.lte(0)) throw new ErrorNegocio("Indique el monto entregado");
    const ctx = await contextoCaja(cajaId);
    return enTransaccion(async (c) => {
      const t = await c.query<{ id: string }>("SELECT id FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO' FOR UPDATE", [cajaId]);
      if (!t.rowCount) throw new ErrorNegocio("La caja no tiene un turno abierto", 409);
      const turnoId = t.rows[0].id;
      const cob = (await c.query<{ nombre: string }>(
        `SELECT u.nombre FROM usuarios u WHERE u.id = $1 AND u.empresa_id = $2 AND EXISTS (SELECT 1 FROM cobranza_asignaciones a WHERE a.cobrador_id = u.id)`,
        [b.cobradorId, ctx.empresaId])).rows[0];
      if (!cob) throw new ErrorNegocio("Ese usuario no es cobrador de la empresa", 404);
      await c.query("SELECT pg_advisory_xact_lock(hashtext('entrega_cobrador:' || $1 || $2))", [b.cobradorId, b.fecha]);
      const d = (await c.query<{ efectivo: string; entregado: string; recibos: number }>(
        `SELECT COALESCE((SELECT SUM(r.monto) FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id
                           WHERE s.empresa_id = $1 AND r.usuario_id = $2 AND r.tipo = 'ABONO' AND r.turno_id IS NULL AND r.forma_pago = 'EFECTIVO'
                             AND ${DIA("r.creado_en", "$3")}), 0)::text AS efectivo,
                (SELECT COUNT(*)::int FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id
                  WHERE s.empresa_id = $1 AND r.usuario_id = $2 AND r.tipo = 'ABONO' AND r.turno_id IS NULL AND ${DIA("r.creado_en", "$3")}) AS recibos,
                COALESCE((SELECT SUM(monto) FROM cobranza_entregas WHERE empresa_id = $1 AND cobrador_id = $2 AND fecha = $3), 0)::text AS entregado`,
        [ctx.empresaId, b.cobradorId, b.fecha])).rows[0]!;
      const esperado = Decimal.max(0, new Decimal(d.efectivo).minus(d.entregado));
      const diferencia = valor.minus(esperado);
      if (!diferencia.isZero() && !b.nota) {
        throw new ErrorNegocio(`Según sus recibos, ${cob.nombre} debe entregar ${esperado.toFixed(2)} en efectivo: ${diferencia.gt(0) ? "sobran" : "faltan"} ${diferencia.abs().toFixed(2)}. Escriba la explicación para recibirlo así.`);
      }
      const movId = uuidv7(), id = uuidv7();
      await c.query(
        `INSERT INTO movimientos_caja (id, sucursal_id, turno_id, tipo, monto, concepto, usuario_id, forma_pago, beneficiario)
         VALUES ($1,$2,$3,'ENTREGA_COBRADOR',$4,$5,$6,'EFECTIVO',$7)`,
        [movId, ctx.sucursalId, turnoId, valor.toFixed(2), `Entrega del cobrador ${cob.nombre} (${b.fecha})${b.nota ? ` · ${b.nota}` : ""}`.slice(0, 200), b.usuarioId, cob.nombre]);
      await c.query(
        `INSERT INTO cobranza_entregas (id, empresa_id, cobrador_id, fecha, monto, nota, recibido_por, turno_id, movimiento_id, esperado)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, ctx.empresaId, b.cobradorId, b.fecha, valor.toFixed(2), b.nota || null, b.usuarioId, turnoId, movId, esperado.toFixed(2)]);
      await encolarFilas(c, "movimientos_caja", [movId]);
      rep.code(201);
      return {
        id, cobrador: cob.nombre, fecha: b.fecha, recibos: d.recibos, esperado: esperado.toFixed(2), entregado: valor.toFixed(2), diferencia: diferencia.toFixed(2),
        nota: b.nota ?? null, cajero: s.n, en: new Date().toISOString(),
      };
    });
  });

  /** Recibos de pago para reimprimir: los de hoy de la sucursal, o los de un cliente (nombre, cédula o número de recibo) */
  app.get("/cajas/:cajaId/recibos", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const { q, fecha } = z.object({ q: z.string().trim().max(60).optional(), fecha: fechaZ.optional() }).parse(req.query);
    const ctx = await contextoCaja(cajaId);
    const texto = q?.trim() || null;
    const num = texto ? texto.replace(/^rec-?[a-z0-9]*-?/i, "").replace(/\D/g, "") : "";
    return (await pool.query(
      `SELECT r.id, 'REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0') AS recibo, r.tipo, c.nombre AS cliente, r.monto::text AS monto,
              r.forma_pago AS "formaPago", r.creado_en AS fecha, COALESCE(u.nombre, '') AS usuario
         FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id JOIN clientes c ON c.id = r.cliente_id LEFT JOIN usuarios u ON u.id = r.usuario_id
        WHERE r.sucursal_id = $1
          AND CASE WHEN $2::text IS NULL THEN ${DIA("r.creado_en", "$3")}
                   ELSE (c.nombre ILIKE '%' || $2 || '%' OR c.documento LIKE $2 || '%' OR ($4 <> '' AND r.numero::text = $4)) END
        ORDER BY r.creado_en DESC LIMIT 60`, [ctx.sucursalId, texto, fecha ?? hoyRD(), num])).rows;
  });

  app.get("/cajas/:cajaId/recibos/:id", async (req) => {
    const { cajaId, id } = z.object({ cajaId: uuid, id: uuid }).parse(req.params);
    const ctx = await contextoCaja(cajaId);
    return reciboImpreso(id, ctx.empresaId);
  });

  /** Lo cobrado en el turno abierto, por forma de pago (facturas, abonos y entregas de cobradores), sin cerrarlo */
  app.get("/cajas/:cajaId/turno/resumen", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const t = await pool.query<{ id: string }>("SELECT id FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO'", [cajaId]);
    if (!t.rowCount) throw new ErrorNegocio("La caja no tiene un turno abierto", 409);
    const r = await reporteTurno(pool, t.rows[0]!.id);
    const formas: Record<string, Decimal> = { EFECTIVO: new Decimal(0), TARJETA: new Decimal(0), TRANSFERENCIA: new Decimal(0) };
    const sumar = (f: string, m: Decimal.Value) => { formas[f] = (formas[f] ?? new Decimal(0)).plus(m); };
    for (const p of r.formasPago as { formaPago: string; monto: string }[]) sumar(p.formaPago, p.monto);
    const movs = r.movimientos as { tipo: string; monto: string; formaPago: string | null }[];
    const abonos = movs.filter((m) => m.tipo === "ABONO_CLIENTE");
    const entregas = movs.filter((m) => m.tipo === "ENTREGA_COBRADOR");
    for (const m of [...abonos, ...entregas]) sumar(m.formaPago ?? "EFECTIVO", m.monto);
    const total = Object.values(formas).reduce((a, x) => a.plus(x), new Decimal(0));
    return {
      facturas: Number((r.ventas as { facturas: string | number }).facturas ?? 0), abonos: abonos.length, entregas: entregas.length,
      porForma: Object.fromEntries(Object.entries(formas).map(([k, v]) => [k, v.toFixed(2)])), total: total.toFixed(2),
      salidas: (r.efectivo as { salidas: string }).salidas,
    };
  });
}

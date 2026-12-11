import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7, codigoApartado, saldoApartado } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { contextoCaja } from "../contexto.js";
import { encolarFilas } from "../sync/outbox.js";
import { tienePermiso, type SesionCaja } from "../sesion.js";
import { reporteTurno } from "./cierre.js";
import { emitirRecibo } from "./venta-plazos.js";
import { cotizar, resumen } from "./ventas.js";

/**
 * Caja de cobros (mueblería), lo que no es cobrar una factura ni un abono:
 *  - Entrega de los cobradores de calle: lo que cobraron con sus recibos y lo que traen en efectivo; entra a la gaveta y al cuadre
 *    (movimiento ENTREGA_COBRADOR) y queda como entrega del cobrador (cobranza_entregas), igual que si se anotara en la oficina.
 *  - Recibos de pago de la sucursal para reimprimir (cualquier día o cliente).
 *  - Resumen del turno abierto: lo cobrado por forma de pago, sin cerrar el turno.
 *  - Apartados de la sucursal: recibir abonos (con recibo, entran al cuadre) y, cuando el cliente se lo lleva, pasarlo a «Por cobrar»
 *    de contado para facturarlo (lo abonado entra como pago previo). Con productos de serie o a plazos, lo completa el vendedor.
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
  // Abono a un apartado: no hay facturas afectadas, sino el apartado
  const aps = (r.aplicaciones ?? []) as { concepto?: string }[];
  if (r.tipo === "APARTADO") return { ...r, aplicaciones: [], concepto: aps[0]?.concepto ?? "Abono a un apartado", cambio: "0.00", copia: true };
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

  // ------------------------------------------------------------------ Apartados
  const SQL_APARTADO = `SELECT a.id, a.numero, cl.id AS "clienteId", cl.nombre AS cliente, cl.documento, cl.telefono, a.total::text, a.pagado::text,
        GREATEST(a.total - a.pagado, 0)::text AS saldo, to_char(a.vence, 'YYYY-MM-DD') AS vence, (a.vence < (now() AT TIME ZONE 'America/Santo_Domingo')::date) AS vencido,
        (a.venta_por_cobrar_id IS NOT NULL) AS "enCaja", a.items,
        EXISTS (SELECT 1 FROM jsonb_array_elements(a.items) i JOIN presentaciones pr ON pr.id = (i->>'presentacionId')::uuid
                 JOIN productos p ON p.id = pr.producto_id WHERE p.usa_series) AS "conSeries"
      FROM apartados a JOIN clientes cl ON cl.id = a.cliente_id`;

  /** Apartados activos de la sucursal de la caja (por cliente, cédula, teléfono o número) */
  app.get("/cajas/:cajaId/apartados", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const { q } = z.object({ q: z.string().trim().max(60).optional() }).parse(req.query);
    const ctx = await contextoCaja(cajaId);
    const texto = q?.trim() || null;
    const rows = (await pool.query(
      `${SQL_APARTADO}
        WHERE a.sucursal_id = $1 AND a.estado = 'ACTIVO'
          AND ($2::text IS NULL OR cl.nombre ILIKE '%' || $2 || '%' OR cl.documento LIKE $2 || '%'
               OR (length(regexp_replace($2, '\\D', '', 'g')) >= 7 AND regexp_replace(COALESCE(cl.telefono, ''), '\\D', '', 'g') LIKE '%' || regexp_replace($2, '\\D', '', 'g') || '%')
               OR ($2 ~* '^(apa-?)?[0-9]{1,6}$' AND a.numero = regexp_replace($2, '\\D', '', 'g')::int))
        ORDER BY a.vence, a.numero LIMIT 60`, [ctx.sucursalId, texto])).rows;
    const ids = [...new Set(rows.flatMap((r) => (r.items as { presentacionId: string }[]).map((i) => i.presentacionId)))];
    const nombres = new Map((await pool.query<{ id: string; nombre: string }>(
      "SELECT pr.id, p.nombre FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE pr.id = ANY($1::uuid[])", [ids])).rows.map((x) => [x.id, x.nombre]));
    return rows.map(({ items, ...r }) => ({ ...r, codigo: codigoApartado(r.numero),
      productos: (items as { presentacionId: string; cantidad: string }[]).map((i) => `${Number(i.cantidad)} × ${nombres.get(i.presentacionId) ?? "producto"}`) }));
  });

  /** Abono a un apartado en la caja: recibo numerado y entra al cuadre del turno como abono de cliente */
  app.post("/cajas/:cajaId/apartados/:id/abonos", async (req, rep) => {
    const { cajaId, id } = z.object({ cajaId: uuid, id: uuid }).parse(req.params);
    const b = z.object({
      usuarioId: uuid, monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido"), formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "MIXTO"]),
      referencia: z.string().trim().max(40).optional(), recibido: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
      pagos: z.array(z.object({ formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA"]), monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido"),
        referencia: z.string().trim().max(40).optional() })).min(2).max(3).optional(),
    }).parse(req.body);
    const s = sesionCaja(req);
    if (!tienePermiso(s.p, "cxc.abono")) throw new ErrorNegocio("Su usuario no puede cobrar abonos", 403);
    const valor = new Decimal(b.monto);
    const formas = b.formaPago === "MIXTO" ? (b.pagos ?? []) : [{ formaPago: b.formaPago, monto: b.monto, referencia: b.referencia }];
    if (b.formaPago === "MIXTO") {
      if (formas.length < 2) throw new ErrorNegocio("En un pago mixto indique lo que se paga con cada forma");
      if (new Set(formas.map((f) => f.formaPago)).size !== formas.length) throw new ErrorNegocio("No repita la misma forma de pago");
      if (!formas.reduce((a, f) => a.plus(f.monto), new Decimal(0)).eq(valor) || formas.some((f) => new Decimal(f.monto).lte(0))) throw new ErrorNegocio("Las partes del pago mixto no suman el monto");
    }
    if (formas.some((f) => f.formaPago === "TARJETA" && !/^[A-Za-z0-9-]{4,}$/.test(f.referencia ?? ""))) throw new ErrorNegocio("Escriba el número de aprobación de la tarjeta");
    const efectivo = formas.find((f) => f.formaPago === "EFECTIVO");
    if (efectivo && b.recibido && new Decimal(b.recibido).lt(efectivo.monto)) throw new ErrorNegocio("Lo recibido es menos que lo que se paga en efectivo");
    const ctx = await contextoCaja(cajaId);
    const res = await enTransaccion(async (c) => {
      const t = await c.query<{ id: string }>("SELECT id FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO'", [cajaId]);
      if (!t.rowCount) throw new ErrorNegocio("La caja no tiene un turno abierto", 409);
      const turnoId = t.rows[0]!.id;
      const a = (await c.query<{ numero: number; estado: string; total: string; pagado: string; venta_por_cobrar_id: string | null; cliente_id: string; nombre: string; documento: string | null }>(
        `SELECT a.numero, a.estado, a.total::text, a.pagado::text, a.venta_por_cobrar_id, a.cliente_id, cl.nombre, cl.documento
           FROM apartados a JOIN clientes cl ON cl.id = a.cliente_id WHERE a.id = $1 AND a.sucursal_id = $2 FOR UPDATE OF a`, [id, ctx.sucursalId])).rows[0];
      if (!a) throw new ErrorNegocio("Ese apartado no es de esta sucursal", 404);
      if (a.estado !== "ACTIVO") throw new ErrorNegocio("Este apartado ya no está activo");
      if (a.venta_por_cobrar_id) throw new ErrorNegocio("Este apartado ya está en «Por cobrar»: cóbrelo desde ahí");
      const saldo = new Decimal(saldoApartado(a.total, a.pagado));
      if (valor.lte(0) || valor.gt(saldo)) throw new ErrorNegocio(`El abono debe ser mayor que cero y no pasar de lo que falta (RD$ ${saldo.toFixed(2)})`);
      const concepto = `Abono al apartado ${codigoApartado(a.numero)}`;
      const nombreForma: Record<string, string> = { EFECTIVO: "Efectivo", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia" };
      const referencia = formas.length > 1
        ? formas.filter((f) => f.referencia).map((f) => `${nombreForma[f.formaPago]} ${f.referencia}`).join(" · ").slice(0, 60) || null
        : (b.referencia ?? null);
      const rec = await emitirRecibo(c, {
        sucursalId: ctx.sucursalId, tipo: "APARTADO", clienteId: a.cliente_id, monto: valor, formaPago: b.formaPago, referencia,
        saldoAnterior: saldo, saldoNuevo: saldo.minus(valor), usuarioId: b.usuarioId, turnoId, aplicaciones: [{ concepto, aplicado: valor.toFixed(2) }],
      });
      const movIds: string[] = [];
      for (const f of formas) {
        const parte = new Decimal(f.monto).toFixed(2);
        await c.query("INSERT INTO apartados_pagos (id, apartado_id, tipo, monto, forma_pago, referencia, recibo_id, usuario_id) VALUES ($1,$2,'ABONO',$3,$4,$5,$6,$7)",
          [uuidv7(), id, parte, f.formaPago, f.referencia ?? null, rec.id, b.usuarioId]);
        const movId = uuidv7();
        await c.query(
          `INSERT INTO movimientos_caja (id, sucursal_id, turno_id, tipo, monto, concepto, usuario_id, forma_pago, referencia, cliente_id)
           VALUES ($1,$2,$3,'ABONO_CLIENTE',$4,$5,$6,$7,$8,$9)`,
          [movId, ctx.sucursalId, turnoId, parte, concepto, b.usuarioId, f.formaPago, f.referencia ?? null, a.cliente_id]);
        movIds.push(movId);
      }
      await c.query("UPDATE apartados SET pagado = pagado + $2 WHERE id = $1", [id, valor.toFixed(2)]);
      await encolarFilas(c, "movimientos_caja", movIds);
      return {
        recibo: rec.codigo, reciboId: rec.id, concepto, cliente: { nombre: a.nombre, documento: a.documento },
        saldoAnterior: saldo.toFixed(2), abono: valor.toFixed(2), saldoNuevo: saldo.minus(valor).toFixed(2), formaPago: b.formaPago, referencia,
        pagos: formas.length > 1 ? formas.map((f) => ({ formaPago: f.formaPago, monto: new Decimal(f.monto).toFixed(2), referencia: f.referencia ?? null })) : undefined,
        cambio: efectivo && b.recibido ? new Decimal(b.recibido).minus(efectivo.monto).toFixed(2) : "0.00", cajero: s.n, fecha: new Date().toISOString(),
        aplicaciones: [], completo: saldo.minus(valor).lte(0),
      };
    });
    rep.code(201);
    return res;
  });

  /**
   * El cliente se lleva lo apartado: pasa a «Por cobrar» de contado en esta caja. Lo abonado entra como pago previo y la caja cobra
   * lo que falte (nada, si ya está pagado). Con productos de serie o a plazos lo completa el vendedor en Apartados.
   */
  app.post("/cajas/:cajaId/apartados/:id/facturar", async (req, rep) => {
    const { cajaId, id } = z.object({ cajaId: uuid, id: uuid }).parse(req.params);
    const b = z.object({ usuarioId: uuid }).parse(req.body);
    const ctx = await contextoCaja(cajaId);
    const a = (await pool.query<{ numero: number; cliente_id: string; items: { presentacionId: string; cantidad: string }[]; pagado: string; conSeries: boolean }>(
      `SELECT a.numero, a.cliente_id, a.items, a.pagado::text,
              EXISTS (SELECT 1 FROM jsonb_array_elements(a.items) i JOIN presentaciones pr ON pr.id = (i->>'presentacionId')::uuid
                       JOIN productos p ON p.id = pr.producto_id WHERE p.usa_series) AS "conSeries"
         FROM apartados a WHERE a.id = $1 AND a.sucursal_id = $2 AND a.estado = 'ACTIVO' AND a.venta_por_cobrar_id IS NULL`, [id, ctx.sucursalId])).rows[0];
    if (!a) throw new ErrorNegocio("Ese apartado ya no está activo, ya está en «Por cobrar», o es de otra sucursal", 409);
    if (a.conSeries) throw new ErrorNegocio("Tiene productos con número de serie: el vendedor lo completa en Apartados para anotar las series.");
    const items = a.items.map((i) => ({ presentacionId: i.presentacionId, cantidad: i.cantidad }));
    const q = resumen(await cotizar(pool, ctx, { clienteId: a.cliente_id, items, excluirApartado: id }, false)) as { total: string };
    if (new Decimal(a.pagado).gt(q.total)) {
      throw new ErrorNegocio(`Lo abonado (RD$ ${new Decimal(a.pagado).toFixed(2)}) es mayor que el total de hoy (RD$ ${q.total}): que el vendedor revise los precios en Apartados.`);
    }
    const porCobrarId = uuidv7();
    const numero = await enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('por_cobrar:' || $1))", [ctx.sucursalId]);
      const r = await c.query<{ numero: string }>(
        `INSERT INTO ventas_por_cobrar (id, sucursal_id, numero, caja_id, cliente_id, items, total, notas, creada_por, apartado_id, pago_previo, tipo_documento)
         VALUES ($1,$2,(SELECT COALESCE(MAX(numero),0)+1 FROM ventas_por_cobrar WHERE sucursal_id = $2),$3,$4,$5::jsonb,$6,$7,$8,$9,$10,'E32') RETURNING numero::text`,
        [porCobrarId, ctx.sucursalId, cajaId, a.cliente_id, JSON.stringify(items), q.total, `Apartado ${codigoApartado(a.numero)}`, b.usuarioId, id, a.pagado]);
      const u = await c.query("UPDATE apartados SET venta_por_cobrar_id = $2 WHERE id = $1 AND venta_por_cobrar_id IS NULL", [id, porCobrarId]);
      if (!u.rowCount) throw new ErrorNegocio("Ese apartado ya está en «Por cobrar»", 409);
      return r.rows[0]!.numero;
    });
    rep.code(201);
    return { id: porCobrarId, numero, total: q.total, pagado: a.pagado };
  });
}

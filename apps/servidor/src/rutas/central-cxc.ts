import { sucursalesDe } from "../sesion.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { SQL_MOVIMIENTO } from "./caja-movimientos.js";
import { aplicarAbono } from "./cxc-aplicar.js";
import { emitirRecibo } from "./venta-plazos.js";

/**
 * Cuentas por cobrar (clientes a crédito / fiado) y movimientos de caja, vistos
 * desde la oficina. Lo que se registra aquí (abonos en la oficina, ajustes,
 * límites de crédito) baja a todas las sucursales por la sincronización.
 */
const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");

export async function rutasCentralCxc(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  const clienteDe = async (empresaId: string, clienteId: string) => {
    const r = await pool.query("SELECT id, nombre FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
    return r.rows[0] as { id: string; nombre: string };
  };

  /** Recibos de ingreso (inicial de una venta a plazos y abonos): buscar y reimprimir. */
  const SQL_RECIBO = `SELECT r.id, 'REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0') AS recibo, r.tipo, r.monto::text, r.forma_pago AS "formaPago", r.referencia,
        r.saldo_anterior::text AS "saldoAnterior", r.saldo_nuevo::text AS "saldoNuevo", r.aplicaciones, r.creado_en AS fecha, s.nombre AS sucursal,
        cl.id AS "clienteId", cl.nombre AS cliente, cl.documento, u.nombre AS cajero
      FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id JOIN clientes cl ON cl.id = r.cliente_id LEFT JOIN usuarios u ON u.id = r.usuario_id`;
  app.get("/central/cxc/recibos-ingreso", async (req) => {
    const f = z.object({ q: z.string().trim().max(60).optional(), desde: fecha.optional(), hasta: fecha.optional(), clienteId: uuid.optional() }).parse(req.query);
    const permitidas = sucursalesDe(req);
    const r = await pool.query(
      `${SQL_RECIBO} WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[]))
          AND ($3::text IS NULL OR cl.nombre ILIKE '%' || $3 || '%' OR cl.documento LIKE $3 || '%' OR ('REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0')) ILIKE '%' || $3 || '%')
          AND ($4::date IS NULL OR r.creado_en >= $4::date) AND ($5::date IS NULL OR r.creado_en < $5::date + 1) AND ($6::uuid IS NULL OR r.cliente_id = $6)
        ORDER BY r.creado_en DESC LIMIT 200`, [empresaDe(req), permitidas, f.q ?? null, f.desde ?? null, f.hasta ?? null, f.clienteId ?? null]);
    return r.rows;
  });
  app.get("/central/cxc/recibos-ingreso/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const permitidas = sucursalesDe(req);
    const r = await pool.query(`${SQL_RECIBO} WHERE r.id = $1 AND s.empresa_id = $2 AND ($3::uuid[] IS NULL OR s.id = ANY($3::uuid[]))`, [id, empresaDe(req), permitidas]);
    if (!r.rowCount) throw new ErrorNegocio("Recibo no encontrado", 404);
    return { ...r.rows[0], empresa: (await pool.query("SELECT COALESCE(nombre_comercial, razon_social) AS nombre, rnc FROM empresas WHERE id = $1", [empresaDe(req)])).rows[0] ?? null };
  });

  /** Clientes con saldo y antigüedad de la deuda. */
  app.get("/central/cxc", async (req) => {
    const f = z.object({ q: z.string().trim().max(60).optional(), vencidos: z.enum(["1"]).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT cliente_id AS "clienteId", nombre, documento, telefono, limite_credito AS "limiteCredito", dias_credito AS "diasCredito",
              saldo, al_dia AS "alDia", vencido_30 AS "vencido30", vencido_60 AS "vencido60", vencido_mas AS "vencidoMas",
              deuda_desde AS "deudaDesde", ultimo_abono AS "ultimoAbono",
              saldo > limite_credito AND limite_credito > 0 AS "excedido"
         FROM rpt_cxc_antiguedad
        WHERE empresa_id = $1 AND saldo <> 0
          AND ($2::text IS NULL OR nombre ILIKE '%' || $2 || '%' OR documento LIKE $2 || '%')
          AND ($3::boolean IS NOT TRUE OR vencido_30 + vencido_60 + vencido_mas > 0)
        ORDER BY (vencido_30 + vencido_60 + vencido_mas) DESC, saldo DESC LIMIT 500`,
      [empresaDe(req), f.q || null, f.vencidos === "1"],
    );
    const t = r.rows.reduce((a, x) => ({
      saldo: a.saldo.plus(x.saldo), alDia: a.alDia.plus(x.alDia),
      vencido: a.vencido.plus(x.vencido30).plus(x.vencido60).plus(x.vencidoMas),
    }), { saldo: new Decimal(0), alDia: new Decimal(0), vencido: new Decimal(0) });
    return { clientes: r.rows, totales: { saldo: t.saldo.toFixed(2), alDia: t.alDia.toFixed(2), vencido: t.vencido.toFixed(2), clientes: r.rowCount } };
  });

  /** Buscar cualquier cliente (para darle crédito aunque todavía no deba nada). */
  app.get("/central/cxc/buscar", async (req) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query);
    const r = await pool.query(
      `SELECT id AS "clienteId", nombre, documento, telefono, limite_credito AS "limiteCredito", dias_credito AS "diasCredito"
         FROM clientes WHERE empresa_id = $1 AND activo AND (nombre ILIKE '%' || $2 || '%' OR documento LIKE $2 || '%'
              OR (regexp_replace($2, '\\D', '', 'g') <> '' AND regexp_replace(documento, '\\D', '', 'g') LIKE regexp_replace($2, '\\D', '', 'g') || '%'))
        ORDER BY nombre LIMIT 20`,
      [empresaDe(req), q],
    );
    return r.rows;
  });

  /** Estado de cuenta: todos los movimientos con el saldo corrido. */
  app.get("/central/cxc/:clienteId", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const c = await pool.query(
      `SELECT c.id, c.nombre, c.documento, c.tipo_documento AS "tipoDocumento", c.telefono, c.correo, c.direccion,
              c.limite_credito AS "limiteCredito", c.dias_credito AS "diasCredito",
              a.saldo, a.al_dia AS "alDia", a.vencido_30 AS "vencido30", a.vencido_60 AS "vencido60", a.vencido_mas AS "vencidoMas",
              e.nombre_comercial AS empresa, e.rnc AS "rncEmpresa"
         FROM clientes c JOIN empresas e ON e.id = c.empresa_id
         LEFT JOIN rpt_cxc_antiguedad a ON a.cliente_id = c.id
        WHERE c.id = $1 AND c.empresa_id = $2`,
      [clienteId, empresaId],
    );
    if (!c.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
    const m = await pool.query(
      `SELECT m.id, m.tipo, m.monto, m.creado_en AS fecha, m.forma_pago AS "formaPago", m.referencia, m.notas,
              m.venta_id AS "ventaId", (m.turno_id IS NOT NULL) AS "enCaja",
              EXISTS (SELECT 1 FROM cxc_movimientos a WHERE a.cliente_id = m.cliente_id AND a.tipo = 'AJUSTE' AND a.notas LIKE 'Anulación del abono ' || m.id::text || '%') AS anulado,
              v.numero_interno AS factura, d.encf, s.nombre AS sucursal, u.nombre AS usuario,
              SUM(m.monto) OVER (ORDER BY m.creado_en, m.id) AS saldo
         FROM cxc_movimientos m
         LEFT JOIN ventas v ON v.id = m.venta_id
         LEFT JOIN ecf_documentos d ON d.venta_id = m.venta_id
         JOIN sucursales s ON s.id = m.sucursal_id
         JOIN usuarios u ON u.id = m.usuario_id
        WHERE m.cliente_id = $1
        ORDER BY m.creado_en, m.id`,
      [clienteId],
    );
    return { ...c.rows[0], saldo: c.rows[0].saldo ?? "0.00", movimientos: m.rows };
  });

  /** Facturas a crédito pendientes de un cliente (lo que debe cada una y cuándo vence). */
  app.get("/central/cxc/:clienteId/facturas", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const r = await pool.query(
      `SELECT f.venta_id AS "ventaId", v.numero_interno AS factura, COALESCE(d.encf, v.numero_documento) AS documento, s.nombre AS sucursal,
              f.creado_en AS fecha, (f.creado_en + make_interval(days => cl.dias_credito)) AS vence,
              f.cargo, f.cargo - f.pendiente AS pagado, f.pendiente,
              (SELECT 'CON-' || lpad(p.numero::text, 4, '0') FROM cxc_planes p WHERE p.estado = 'ACTIVO'
                  AND (p.venta_id = f.venta_id OR p.id IN (SELECT plan_id FROM cxc_plan_facturas WHERE venta_id = f.venta_id)) ORDER BY p.numero LIMIT 1) AS contrato
         FROM rpt_cxc_facturas f
         JOIN clientes cl ON cl.id = f.cliente_id
         JOIN ventas v ON v.id = f.venta_id
         JOIN sucursales s ON s.id = f.sucursal_id
         LEFT JOIN ecf_documentos d ON d.venta_id = f.venta_id
        WHERE f.cliente_id = $1 AND f.pendiente > 0
        ORDER BY f.creado_en, f.venta_id`, [clienteId]);
    return r.rows;
  });

  /** Abono recibido en la oficina (transferencia, cheque, efectivo en la oficina). */
  app.post("/central/cxc/:clienteId/abonos", async (req, rep) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const b = z.object({
      monto, formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CHEQUE"]),
      referencia: z.string().trim().max(40).optional(), notas: z.string().trim().max(200).optional(), sucursalId: uuid.optional(),
      modo: z.enum(["CUENTA", "FACTURA"]).default("CUENTA"), ventaId: uuid.optional(),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const valor = new Decimal(b.monto);
    if (valor.lte(0)) throw new ErrorNegocio("El monto debe ser mayor que cero");
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      const saldo = new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [clienteId])).rows[0].s);
      if (valor.gt(saldo)) throw new ErrorNegocio(`El cliente debe ${saldo.toFixed(2)}: el abono no puede ser mayor`);
      const suc = b.sucursalId ?? (await c.query("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId])).rows[0]?.id;
      const partes = await aplicarAbono(c, {
        clienteId, sucursalId: suc, usuarioId: usuarioDe(req), monto: valor, formaPago: b.formaPago, referencia: b.referencia ?? null,
        notas: b.notas ?? "Abono en la oficina", modo: b.modo, ventaId: b.ventaId ?? null,
      });
      const rec = await emitirRecibo(c, {
        sucursalId: suc, tipo: "ABONO", clienteId, ventaId: partes.find((x) => x.ventaId)?.ventaId ?? null, monto: valor, formaPago: b.formaPago, referencia: b.referencia ?? null,
        saldoAnterior: saldo, saldoNuevo: saldo.minus(valor), aplicaciones: partes, usuarioId: usuarioDe(req),
      });
      return { id: partes[0]!.id, partes, saldoNuevo: saldo.minus(valor).toFixed(2), recibo: rec.codigo, reciboId: rec.id };
    });
    rep.code(201);
    return r;
  });

  /**
   * Anular un abono registrado por error. Los movimientos no se borran ni se editan: se agrega un ajuste contrario ligado a la misma
   * factura, con el motivo, y queda en el historial. Solo abonos de la oficina que apliquen a una factura (los cobrados en una caja
   * están en el cuadre de su turno; los «a la cuenta» sin factura se corrigen con un ajuste).
   */
  app.post("/central/cxc/:clienteId/abonos/:id/anular", async (req, rep) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const b = z.object({ motivo: z.string().trim().min(5, "Explique el motivo").max(160) }).parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      const m = (await c.query<{ sucursal_id: string; tipo: string; monto: string; venta_id: string | null; turno_id: string | null; plan_id: string | null }>(
        "SELECT sucursal_id, tipo, monto, venta_id, turno_id, plan_id FROM cxc_movimientos WHERE id = $1 AND cliente_id = $2", [id, clienteId])).rows[0];
      if (!m || m.tipo !== "ABONO") throw new ErrorNegocio("Ese movimiento no es un abono de este cliente", 404);
      // Un abono a capital ya rebajó las cuotas del contrato: anularlo dejaría el calendario mal. Se corrige con un ajuste.
      if (m.plan_id) throw new ErrorNegocio("Este abono fue a capital y cambió las cuotas del contrato: corríjalo con Ajuste › Aumentar la deuda");
      if (m.turno_id) throw new ErrorNegocio("Este abono se cobró en una caja y forma parte del cuadre de su turno: no se puede anular desde aquí");
      if (!m.venta_id) throw new ErrorNegocio("Este abono no está ligado a una factura: para corregirlo use Ajuste › Aumentar la deuda");
      const marca = `Anulación del abono ${id}`;
      const ya = await c.query("SELECT 1 FROM cxc_movimientos WHERE cliente_id = $1 AND tipo = 'AJUSTE' AND notas LIKE $2", [clienteId, marca + "%"]);
      if (ya.rowCount) throw new ErrorNegocio("Este abono ya fue anulado");
      const nuevo = uuidv7();
      const valor = new Decimal(m.monto).neg();
      await c.query(
        `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, venta_id, usuario_id, notas, autorizado_por)
         VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$7,$6)`,
        [nuevo, m.sucursal_id, clienteId, valor.toFixed(2), m.venta_id, usuarioDe(req), `${marca}: ${b.motivo}`],
      );
      const saldo = new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [clienteId])).rows[0].s);
      return { id: nuevo, saldoNuevo: saldo.toFixed(2) };
    });
    rep.code(201);
    return r;
  });

  /** Ajuste (perdonar una deuda, corregir un error): con motivo. Positivo suma, negativo resta. */
  app.post("/central/cxc/:clienteId/ajustes", async (req, rep) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const b = z.object({ monto: z.string().regex(/^-?\d+(\.\d{1,2})?$/, "Monto inválido"), motivo: z.string().trim().min(5, "Explique el motivo").max(200) }).parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const valor = new Decimal(b.monto);
    if (valor.isZero()) throw new ErrorNegocio("El ajuste no puede ser cero");
    const suc = (await pool.query("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId])).rows[0].id;
    const id = uuidv7();
    await pool.query(
      `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por)
       VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5)`,
      [id, suc, clienteId, valor.toFixed(2), usuarioDe(req), b.motivo],
    );
    rep.code(201);
    return { id };
  });

  /**
   * Saldos iniciales al migrar de otro sistema: un movimiento por documento pendiente (CARGO) con su fecha original, para que la antigüedad
   * (al día, vencido a 30, 60…) salga bien; los créditos a favor entran con monto negativo (AJUSTE). Se puede volver a enviar: lo que ya
   * existe con la misma referencia para ese cliente se salta.
   */
  app.post("/central/cxc/saldos-iniciales", async (req, rep) => {
    const b = z.object({
      sucursalId: uuid.optional(), origen: z.string().trim().min(2).max(30),
      items: z.array(z.object({
        clienteId: uuid, monto: z.string().regex(/^-?\d+(\.\d{1,2})?$/, "Monto inválido"), fecha: z.string().datetime({ offset: true }).nullable().default(null),
        referencia: z.string().trim().min(3).max(40), notas: z.string().trim().max(200).default(""),
      })).min(1).max(500),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const usuarioId = usuarioDe(req);
    const r = await enTransaccion(async (c) => {
      const suc = b.sucursalId
        ? (await c.query("SELECT id FROM sucursales WHERE id = $1 AND empresa_id = $2", [b.sucursalId, empresaId])).rows[0]?.id
        : (await c.query("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId])).rows[0]?.id;
      if (!suc) throw new ErrorNegocio("Sucursal no encontrada", 404);
      const ids = [...new Set(b.items.map((i) => i.clienteId))];
      const ok = await c.query("SELECT 1 FROM clientes WHERE empresa_id = $1 AND id = ANY($2::uuid[])", [empresaId, ids]);
      if (ok.rowCount !== ids.length) throw new ErrorNegocio("Algún cliente no existe en esta empresa");
      if (b.items.some((i) => new Decimal(i.monto).isZero())) throw new ErrorNegocio("Hay un saldo en cero");
      const ins = await c.query(
        `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, creado_en, referencia, notas)
         SELECT x.id, $1, x.cliente_id, CASE WHEN x.monto > 0 THEN 'CARGO' ELSE 'AJUSTE' END, x.monto, $2, COALESCE(x.fecha, now()), x.referencia, x.notas
           FROM jsonb_to_recordset($3::jsonb) AS x(id uuid, cliente_id uuid, monto numeric, fecha timestamptz, referencia text, notas text)
          WHERE NOT EXISTS (SELECT 1 FROM cxc_movimientos m WHERE m.cliente_id = x.cliente_id AND m.referencia = x.referencia)`,
        [suc, usuarioId, JSON.stringify(b.items.map((i) => ({ id: uuidv7(), cliente_id: i.clienteId, monto: i.monto, fecha: i.fecha, referencia: i.referencia, notas: i.notas || `Saldo inicial de ${b.origen}` })))],
      );
      return { nuevos: ins.rowCount ?? 0, existentes: b.items.length - (ins.rowCount ?? 0) };
    });
    rep.code(201);
    return r;
  });

  /** Límite y días de crédito: bajan a las cajas de todas las sucursales. */
  app.put("/central/cxc/:clienteId/credito", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const b = z.object({ limiteCredito: monto, diasCredito: z.number().int().min(0).max(365) }).parse(req.body);
    const r = await pool.query(
      "UPDATE clientes SET limite_credito = $3, dias_credito = $4 WHERE id = $1 AND empresa_id = $2 RETURNING id",
      [clienteId, empresaDe(req), b.limiteCredito, b.diasCredito],
    );
    if (!r.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
    return { ok: true };
  });

  // ------------------------------------------------------------- Movimientos de caja
  /** Retiros, gastos, sencillo y abonos de todas las cajas, con totales. */
  app.get("/central/caja/movimientos", async (req) => {
    const f = z.object({
      desde: fecha, hasta: fecha, sucursalId: uuid.optional(),
      tipo: z.enum(["RETIRO", "GASTO", "DEPOSITO", "ABONO_CLIENTE"]).optional(),
    }).parse(req.query);
    const filtro = `WHERE s.empresa_id = $1 AND (m.creado_en AT TIME ZONE 'America/Santo_Domingo')::date BETWEEN $2 AND $3
                      AND ($4::uuid IS NULL OR m.sucursal_id = $4) AND ($5::text IS NULL OR m.tipo = $5)
                      AND ($6::uuid[] IS NULL OR m.sucursal_id = ANY($6))`;
    const params = [empresaDe(req), f.desde, f.hasta, f.sucursalId ?? null, f.tipo ?? null, sucursalesDe(req)];
    const [filas, porTipo, porCategoria] = await Promise.all([
      pool.query(`${SQL_MOVIMIENTO} ${filtro} ORDER BY m.creado_en DESC LIMIT 1000`, params),
      pool.query(`SELECT m.tipo, COUNT(*)::int AS cantidad, SUM(m.monto) AS monto FROM movimientos_caja m JOIN sucursales s ON s.id = m.sucursal_id ${filtro} GROUP BY m.tipo`, params),
      pool.query(`SELECT COALESCE(m.categoria, 'Sin categoría') AS categoria, COUNT(*)::int AS cantidad, SUM(m.monto) AS monto,
                         SUM(m.monto) FILTER (WHERE m.comprobante IS NOT NULL) AS "conComprobante"
                    FROM movimientos_caja m JOIN sucursales s ON s.id = m.sucursal_id ${filtro} AND m.tipo = 'GASTO'
                   GROUP BY 1 ORDER BY 3 DESC`, params),
    ]);
    return { movimientos: filas.rows, porTipo: porTipo.rows, porCategoria: porCategoria.rows };
  });
}

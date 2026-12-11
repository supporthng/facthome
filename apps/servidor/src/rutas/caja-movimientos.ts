import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { contextoCaja } from "../contexto.js";
import { verificarAutorizacion } from "../autorizacion.js";
import { encolarFilas } from "../sync/outbox.js";
import { tienePermiso, type SesionCaja } from "../sesion.js";
import { reporteTurno } from "./cierre.js";
import { aplicarAbono } from "./cxc-aplicar.js";
import { emitirRecibo } from "./venta-plazos.js";
import { cargarMoraContrato, codigoContrato, estadoContrato, facturasContrato, hoyRD, type ContratoBase } from "./contrato.js";
import { repartirACuenta } from "./cxc-reparto.js";

/** Contratos activos de un cliente con lo que tiene atrasado, la mora y la próxima cuota (lo que la caja ofrece cobrar) */
async function contratosCliente(c: Pick<typeof pool, "query">, clienteId: string) {
  const ps = (await c.query<ContratoBase & { numero: number; nombre: string; frecuencia: string }>(
    `SELECT id, numero, nombre, frecuencia, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text
       FROM cxc_planes WHERE cliente_id = $1 AND estado = 'ACTIVO' ORDER BY numero`, [clienteId])).rows;
  const hoy = hoyRD();
  const out = [];
  for (const p of ps) {
    const e = await estadoContrato(c, p, hoy);
    if (e.pagadoCompleto) continue;
    const proxima = e.calendario.find((x) => new Decimal(x.pendiente).gt(0) && x.estado !== "VENCIDA") ?? null;
    out.push({
      id: p.id, contrato: codigoContrato(p.numero), nombre: p.nombre, frecuencia: p.frecuencia,
      vencidas: e.vencidas, vencido: e.vencido, mora: e.moraPorCobrar, pendiente: e.pendiente,
      diasAtraso: Math.max(0, ...e.calendario.filter((x) => x.estado === "VENCIDA").map((x) => x.diasAtraso)),
      proxima: proxima ? { numero: proxima.numero, vence: proxima.vence, monto: proxima.pendiente } : null,
      calendario: e.calendario,
    });
  }
  return out;
}

/**
 * Entradas y salidas de dinero en la caja, fuera de las ventas:
 *  - RETIRO: se saca efectivo de la gaveta (para el banco, para la oficina).
 *  - GASTO: se paga algo con dinero de la gaveta (transporte, hielo, limpieza).
 *    Si trae factura con NCF, queda para el 606.
 *  - DEPOSITO: entra sencillo o cambio a la gaveta.
 *  - ABONO_CLIENTE: un cliente a crédito paga parte de su deuda.
 * Retiros y gastos llevan la aprobación de un supervisor (PIN) y salen
 * impresos con firma. Todo cuadra en el cierre del turno.
 */
const uuid = z.string().uuid();
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
export const CATEGORIAS_GASTO = ["Transporte", "Hielo y agua", "Limpieza", "Comida del personal", "Mantenimiento", "Mercancía", "Propinas y servicios", "Otros"] as const;

const sesionCaja = (req: FastifyRequest) => (req as FastifyRequest & { sesionCaja: SesionCaja }).sesionCaja;

async function turnoAbierto(c: { query: typeof pool.query }, cajaId: string, bloquear = false) {
  const t = await c.query<{ id: string }>(`SELECT id FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO' ${bloquear ? "FOR UPDATE" : ""}`, [cajaId]);
  if (!t.rowCount) throw new ErrorNegocio("La caja no tiene un turno abierto", 409);
  return t.rows[0].id;
}

const SQL_MOVIMIENTO = `
  SELECT m.id, m.tipo, m.monto, m.forma_pago AS "formaPago", m.referencia, m.concepto, m.categoria, m.comprobante,
         m.beneficiario, m.creado_en AS "creadoEn", u.nombre AS usuario, a.nombre AS "autorizadoPor", cl.nombre AS cliente,
         ca.nombre AS caja, s.nombre AS sucursal
    FROM movimientos_caja m
    JOIN usuarios u ON u.id = m.usuario_id
    LEFT JOIN usuarios a ON a.id = m.autorizado_por
    LEFT JOIN clientes cl ON cl.id = m.cliente_id
    JOIN turnos t ON t.id = m.turno_id JOIN cajas ca ON ca.id = t.caja_id JOIN sucursales s ON s.id = m.sucursal_id`;

export async function rutasCajaMovimientos(app: FastifyInstance) {
  /**
   * Abrir la gaveta sin venta: con PIN del supervisor y queda en la auditoría.
   * La gaveta la abre la impresora (la caja imprime un ticket mínimo).
   */
  app.post("/cajas/:cajaId/gaveta", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const b = z.object({
      usuarioId: uuid,
      motivo: z.string().trim().min(3, "Escriba el motivo").max(200),
      autorizacion: z.string().max(2000),
    }).parse(req.body);
    const aprob = verificarAutorizacion(b.autorizacion, "caja.retiro", cajaId);
    const ctx = await contextoCaja(cajaId);
    const id = uuidv7();
    await enTransaccion(async (c) => {
      await c.query(
        `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
         VALUES ($1,$2,$3,$4,'caja.gaveta','caja',$5,$6)`,
        [id, ctx.sucursalId, b.usuarioId, aprob.supervisorId, cajaId, JSON.stringify({ motivo: b.motivo })],
      );
      await encolarFilas(c, "auditoria", [id]);
    });
    rep.code(201);
    return { ok: true, supervisor: aprob.supervisor };
  });

  app.get("/cajas/:cajaId/movimientos", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const turnoId = await turnoAbierto(pool, cajaId);
    const r = await pool.query(`${SQL_MOVIMIENTO} WHERE m.turno_id = $1 ORDER BY m.creado_en DESC`, [turnoId]);
    return { categorias: CATEGORIAS_GASTO, movimientos: r.rows };
  });

  app.post("/cajas/:cajaId/movimientos", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const b = z.object({
      usuarioId: uuid,
      tipo: z.enum(["RETIRO", "GASTO", "DEPOSITO"]),
      monto,
      concepto: z.string().trim().min(3, "Escriba el motivo").max(200),
      categoria: z.enum(CATEGORIAS_GASTO).optional(),
      comprobante: z.string().trim().toUpperCase().regex(/^(B\d{10}|E\d{12})$/, "NCF inválido (B0100000001 o E310000000001)").optional(),
      beneficiario: z.string().trim().max(80).optional(),
      autorizacion: z.string().max(2000).optional(),
    }).parse(req.body);
    if (new Decimal(b.monto).lte(0)) throw new ErrorNegocio("El monto debe ser mayor que cero");
    if (b.tipo === "GASTO" && !b.categoria) throw new ErrorNegocio("Elija la categoría del gasto");

    // Sacar dinero necesita la aprobación de un supervisor; meter sencillo no
    const aprob = b.tipo === "DEPOSITO" ? null : verificarAutorizacion(b.autorizacion, b.tipo === "RETIRO" ? "caja.retiro" : "caja.gasto", cajaId);
    const ctx = await contextoCaja(cajaId);
    const id = uuidv7();
    await enTransaccion(async (c) => {
      const turnoId = await turnoAbierto(c, cajaId, true);
      if (b.tipo !== "DEPOSITO") {
        const r = await reporteTurno(c, turnoId);
        if (new Decimal(b.monto).gt(r.efectivo.esperado)) {
          throw new ErrorNegocio(`En la gaveta debe haber ${r.efectivo.esperado}: no se puede sacar más que eso`);
        }
      }
      await c.query(
        `INSERT INTO movimientos_caja (id, sucursal_id, turno_id, tipo, monto, concepto, usuario_id, autorizado_por,
                                       categoria, comprobante, beneficiario)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, ctx.sucursalId, turnoId, b.tipo, new Decimal(b.monto).toFixed(2), b.concepto, b.usuarioId, aprob?.supervisorId ?? null,
         b.tipo === "GASTO" ? b.categoria : null, b.comprobante ?? null, b.beneficiario ?? null],
      );
      await encolarFilas(c, "movimientos_caja", [id]);
    });
    rep.code(201);
    return (await pool.query(`${SQL_MOVIMIENTO} WHERE m.id = $1`, [id])).rows[0];
  });

  // ------------------------------------------------------------- Cuentas por cobrar en la caja
  /** Estado de cuenta corto de un cliente (lo que se muestra antes de cobrar). */
  app.get("/cajas/:cajaId/clientes/:clienteId/cuenta", async (req) => {
    const { cajaId, clienteId } = z.object({ cajaId: uuid, clienteId: uuid }).parse(req.params);
    const ctx = await contextoCaja(cajaId);
    const c = await pool.query(
      `SELECT a.cliente_id AS id, a.nombre, a.limite_credito AS "limiteCredito", a.dias_credito AS "diasCredito", a.saldo,
              a.al_dia AS "alDia", (a.vencido_30 + a.vencido_60 + a.vencido_mas) AS vencido, a.deuda_desde AS "deudaDesde"
         FROM rpt_cxc_antiguedad a WHERE a.cliente_id = $1 AND a.empresa_id = $2`,
      [clienteId, ctx.empresaId],
    );
    if (!c.rowCount) return { id: clienteId, saldo: "0", movimientos: [] };
    const m = await pool.query(
      `SELECT m.tipo, m.monto, m.creado_en AS fecha, v.numero_interno AS factura, s.nombre AS sucursal, m.forma_pago AS "formaPago"
         FROM cxc_movimientos m LEFT JOIN ventas v ON v.id = m.venta_id JOIN sucursales s ON s.id = m.sucursal_id
        WHERE m.cliente_id = $1 ORDER BY m.creado_en DESC LIMIT 10`,
      [clienteId],
    );
    const f = await pool.query(
      `SELECT f.venta_id AS "ventaId", v.numero_interno AS factura, COALESCE(d.encf, v.numero_documento) AS documento, s.nombre AS sucursal,
              f.creado_en AS fecha, (f.creado_en + make_interval(days => a.dias_credito)) AS vence, f.cargo, f.cargo - f.pendiente AS pagado, f.pendiente
         FROM rpt_cxc_facturas f
         JOIN rpt_cxc_antiguedad a ON a.cliente_id = f.cliente_id
         JOIN ventas v ON v.id = f.venta_id JOIN sucursales s ON s.id = f.sucursal_id
         LEFT JOIN ecf_documentos d ON d.venta_id = f.venta_id
        WHERE f.cliente_id = $1 AND f.pendiente > 0 ORDER BY f.creado_en, f.venta_id`, [clienteId]);
    return { ...c.rows[0], movimientos: m.rows, facturas: f.rows };
  });

  /** Busca clientes con facturas a crédito pendientes: por nombre, documento o número de factura / comprobante. */
  app.get("/cajas/:cajaId/cxc/buscar", async (req) => {
    const { cajaId } = z.object({ cajaId: uuid }).parse(req.params);
    const { q } = z.object({ q: z.string().trim().min(1).max(40) }).parse(req.query);
    const ctx = await contextoCaja(cajaId);
    const r = await pool.query(
      `SELECT cl.id AS "clienteId", cl.nombre, cl.documento,
              (SELECT COALESCE(SUM(x.monto), 0) FROM cxc_movimientos x WHERE x.cliente_id = cl.id) AS saldo,
              COALESCE(jsonb_agg(jsonb_build_object('ventaId', f.venta_id, 'factura', v.numero_interno, 'documento', COALESCE(d.encf, v.numero_documento),
                        'fecha', f.creado_en, 'pendiente', f.pendiente,
                        'coincide', (v.numero_interno::text = $2 OR COALESCE(d.encf, v.numero_documento, '') ILIKE '%' || $2))
                        ORDER BY f.creado_en) FILTER (WHERE v.id IS NOT NULL), '[]'::jsonb) AS facturas
         FROM clientes cl
         -- también los que deben sin factura (saldos traídos de otro sistema o deuda general de un contrato)
         LEFT JOIN rpt_cxc_facturas f ON f.cliente_id = cl.id AND f.pendiente > 0
         LEFT JOIN ventas v ON v.id = f.venta_id
         LEFT JOIN ecf_documentos d ON d.venta_id = f.venta_id
        WHERE cl.empresa_id = $1
          AND (cl.nombre ILIKE '%' || $2 || '%' OR cl.documento LIKE $2 || '%'
               OR (regexp_replace($2, '\\D', '', 'g') <> '' AND regexp_replace(cl.documento, '\\D', '', 'g') LIKE regexp_replace($2, '\\D', '', 'g') || '%')
               -- teléfono (desde 7 dígitos, con o sin guiones)
               OR (length(regexp_replace($2, '\\D', '', 'g')) >= 7 AND regexp_replace(COALESCE(cl.telefono, ''), '\\D', '', 'g') LIKE '%' || regexp_replace($2, '\\D', '', 'g') || '%')
               -- número de contrato: CON-0012, con-12 o 12
               OR ($2 ~* '^(con-?)?[0-9]{1,6}$' AND cl.id IN (SELECT cliente_id FROM cxc_planes WHERE empresa_id = $1 AND numero = regexp_replace($2, '\\D', '', 'g')::int))
               OR v.numero_interno::text = $2 OR COALESCE(d.encf, v.numero_documento, '') ILIKE '%' || $2)
        GROUP BY cl.id
       HAVING (SELECT COALESCE(SUM(x.monto), 0) FROM cxc_movimientos x WHERE x.cliente_id = cl.id) > 0
        ORDER BY cl.nombre LIMIT 15`,
      [ctx.empresaId, q],
    );
    const out = [];
    for (const x of r.rows) out.push({ ...x, contratos: (await contratosCliente(pool, x.clienteId)).map(({ calendario: _c, ...resto }) => resto) });
    return out;
  });

  /** Estado de cuenta para imprimirle al cliente: contratos con su tabla de cuotas, facturas pendientes y los últimos pagos */
  app.get("/cajas/:cajaId/clientes/:clienteId/estado-cuenta", async (req) => {
    const { cajaId, clienteId } = z.object({ cajaId: uuid, clienteId: uuid }).parse(req.params);
    const ctx = await contextoCaja(cajaId);
    const cl = (await pool.query(
      `SELECT c.id, c.nombre, c.documento, c.telefono, c.direccion,
              COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = c.id), 0)::text AS saldo
         FROM clientes c WHERE c.id = $1 AND c.empresa_id = $2`, [clienteId, ctx.empresaId])).rows[0];
    if (!cl) throw new ErrorNegocio("Cliente no encontrado", 404);
    const facturas = (await pool.query(
      `SELECT v.numero_interno AS factura, COALESCE(d.encf, v.numero_documento) AS documento, to_char(f.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS fecha,
              f.cargo::text, (f.cargo - f.pendiente)::text AS pagado, f.pendiente::text
         FROM rpt_cxc_facturas f JOIN ventas v ON v.id = f.venta_id LEFT JOIN ecf_documentos d ON d.venta_id = f.venta_id
        WHERE f.cliente_id = $1 AND f.pendiente > 0 ORDER BY f.creado_en`, [clienteId])).rows;
    const pagos = (await pool.query(
      `SELECT to_char(m.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS fecha, (-m.monto)::text AS monto, m.forma_pago AS "formaPago", v.numero_interno AS factura
         FROM cxc_movimientos m LEFT JOIN ventas v ON v.id = m.venta_id WHERE m.cliente_id = $1 AND m.tipo = 'ABONO' ORDER BY m.creado_en DESC LIMIT 12`, [clienteId])).rows;
    return { cliente: cl, contratos: await contratosCliente(pool, clienteId), facturas, pagos, fecha: new Date().toISOString() };
  });

  /** Abono de un cliente a crédito. Entra al cuadre del turno según cómo pagó. */
  app.post("/cajas/:cajaId/clientes/:clienteId/abonos", async (req, rep) => {
    const { cajaId, clienteId } = z.object({ cajaId: uuid, clienteId: uuid }).parse(req.params);
    const b = z.object({
      usuarioId: uuid,
      monto,
      formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "MIXTO"]),
      referencia: z.string().trim().max(40).optional(),
      recibido: monto.optional(),
      /** Mixto: lo que se paga con cada forma (2 o 3, sin repetir); suman el monto */
      pagos: z.array(z.object({ formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA"]), monto, referencia: z.string().trim().max(40).optional() })).min(2).max(3).optional(),
      modo: z.enum(["CUENTA", "FACTURA", "CONTRATO"]).default("CUENTA"), ventaId: uuid.optional(),
      /** Pago a un contrato: se reparte entre sus facturas; con `cargarMora` primero se carga la mora acumulada (se cobra en el mismo pago) */
      planId: uuid.optional(), cargarMora: z.boolean().optional(),
    }).parse(req.body);
    if (b.modo === "CONTRATO" && !b.planId) throw new ErrorNegocio("Elija el contrato");
    const s = sesionCaja(req);
    if (!tienePermiso(s.p, "cxc.abono")) throw new ErrorNegocio("Su usuario no puede cobrar abonos", 403);
    const valor = new Decimal(b.monto);
    if (valor.lte(0)) throw new ErrorNegocio("El monto debe ser mayor que cero");
    // Cómo se paga: una sola forma, o mixto (cada forma con su parte)
    const formas = b.formaPago === "MIXTO" ? (b.pagos ?? []) : [{ formaPago: b.formaPago, monto: b.monto, referencia: b.referencia }];
    if (b.formaPago === "MIXTO") {
      if (formas.length < 2) throw new ErrorNegocio("En un pago mixto indique lo que se paga con cada forma");
      if (new Set(formas.map((f) => f.formaPago)).size !== formas.length) throw new ErrorNegocio("No repita la misma forma de pago");
      if (!formas.reduce((a, f) => a.plus(f.monto), new Decimal(0)).eq(valor)) throw new ErrorNegocio("Las partes del pago mixto no suman el monto");
      if (formas.some((f) => new Decimal(f.monto).lte(0))) throw new ErrorNegocio("Cada parte del pago mixto debe ser mayor que cero");
    }
    if (formas.some((f) => f.formaPago === "TARJETA" && !/^[A-Za-z0-9-]{4,}$/.test(f.referencia ?? ""))) throw new ErrorNegocio("Escriba el número de aprobación de la tarjeta");
    const efectivo = formas.find((f) => f.formaPago === "EFECTIVO");
    if (efectivo && b.recibido && new Decimal(b.recibido).lt(efectivo.monto)) throw new ErrorNegocio("Lo recibido es menos que lo que se paga en efectivo");
    const ctx = await contextoCaja(cajaId);

    const res = await enTransaccion(async (c) => {
      const turnoId = await turnoAbierto(c, cajaId);
      const cl = await c.query<{ nombre: string; saldo: string; documento: string | null }>(
        `SELECT c.nombre, c.documento, COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = c.id), 0) AS saldo
           FROM clientes c WHERE c.id = $1 AND c.empresa_id = $2 FOR UPDATE OF c`,
        [clienteId, ctx.empresaId],
      );
      if (!cl.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
      let saldoActual = new Decimal(cl.rows[0].saldo);
      let contrato: (ContratoBase & { numero: number }) | null = null;
      let mora = new Decimal(0);
      if (b.modo === "CONTRATO") {
        contrato = (await c.query<ContratoBase & { numero: number }>(
          `SELECT id, numero, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text FROM cxc_planes
            WHERE id = $1 AND cliente_id = $2 AND estado = 'ACTIVO' FOR UPDATE`, [b.planId, clienteId])).rows[0] ?? null;
        if (!contrato) throw new ErrorNegocio("Ese contrato no existe o ya no está activo", 404);
        if (b.cargarMora) {
          mora = await cargarMoraContrato(c, contrato, ctx.sucursalId, b.usuarioId);
          saldoActual = saldoActual.plus(mora);
        }
      }
      const saldo = saldoActual;
      if (saldo.lte(0)) throw new ErrorNegocio(`${cl.rows[0].nombre} no tiene deuda`);
      if (valor.gt(saldo)) throw new ErrorNegocio(`El cliente debe ${saldo.toFixed(2)}: el abono no puede ser mayor`);
      // Cada forma de pago se aplica por su lado (cada movimiento lleva su forma), una tras otra
      const partes: { id: string; ventaId: string | null; monto: string }[] = [];
      const movIds: string[] = [];
      for (const f of formas) {
        const parteValor = new Decimal(f.monto);
        if (contrato) {
          // A las facturas del contrato (la más vieja primero); lo que no quepa queda a la cuenta del cliente
          const fs = await facturasContrato(c, contrato);
          for (const parte of repartirACuenta(fs.map((x) => ({ ventaId: x.ventaId, pendiente: x.pendiente })), parteValor)) {
            const id = uuidv7();
            await c.query(
              `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, venta_id, turno_id, usuario_id, forma_pago, referencia, notas)
               VALUES ($1,$2,$3,'ABONO',$4,$5,$6,$7,$8,$9,$10)`,
              [id, ctx.sucursalId, clienteId, parte.monto.neg().toFixed(2), parte.ventaId, turnoId, b.usuarioId, f.formaPago, f.referencia ?? null,
                `Pago al contrato ${codigoContrato(contrato.numero)}${mora.gt(0) ? ` (incluye mora ${mora.toFixed(2)})` : ""}`]);
            partes.push({ id, ventaId: parte.ventaId, monto: parte.monto.toFixed(2) });
          }
        } else {
          partes.push(...await aplicarAbono(c, {
            clienteId, sucursalId: ctx.sucursalId, usuarioId: b.usuarioId, turnoId, monto: parteValor, formaPago: f.formaPago, referencia: f.referencia ?? null,
            modo: b.modo === "FACTURA" ? "FACTURA" : "CUENTA", ventaId: b.ventaId ?? null,
          }));
        }
        const movId = uuidv7();
        await c.query(
          `INSERT INTO movimientos_caja (id, sucursal_id, turno_id, tipo, monto, concepto, usuario_id, forma_pago, referencia, cliente_id)
           VALUES ($1,$2,$3,'ABONO_CLIENTE',$4,$5,$6,$7,$8,$9)`,
          [movId, ctx.sucursalId, turnoId, parteValor.toFixed(2), `Abono de ${cl.rows[0].nombre}${formas.length > 1 ? " (pago mixto)" : ""}`, b.usuarioId, f.formaPago, f.referencia ?? null, clienteId],
        );
        movIds.push(movId);
      }
      const ids = partes.filter((x) => x.ventaId).map((x) => x.ventaId);
      const det = ids.length ? (await c.query<{ id: string; factura: number; documento: string | null; pendiente: string }>(
        `SELECT v.id, v.numero_interno AS factura, COALESCE(d.encf, v.numero_documento) AS documento, COALESCE(f.pendiente, 0) AS pendiente
           FROM ventas v LEFT JOIN ecf_documentos d ON d.venta_id = v.id LEFT JOIN rpt_cxc_facturas f ON f.venta_id = v.id
          WHERE v.id = ANY($1::uuid[])`, [ids])).rows : [];
      // Lo aplicado a cada factura (en un pago mixto, una factura puede recibir de varias formas)
      const porFactura = new Map<string, Decimal>();
      for (const x of partes) porFactura.set(x.ventaId ?? "", (porFactura.get(x.ventaId ?? "") ?? new Decimal(0)).plus(x.monto));
      const aplicaciones = [...porFactura.entries()].map(([ventaId, aplicado]) => {
        const f = det.find((y) => y.id === ventaId);
        return { ventaId: ventaId || null, factura: f?.factura ?? null, documento: f?.documento ?? null, aplicado: aplicado.toFixed(2), pendiente: f ? new Decimal(f.pendiente).toFixed(2) : null };
      });
      await encolarFilas(c, "cxc_movimientos", partes.map((x) => x.id));
      await encolarFilas(c, "movimientos_caja", movIds);
      const nombreForma: Record<string, string> = { EFECTIVO: "Efectivo", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia" };
      const referencia = formas.length > 1
        ? formas.filter((f) => f.referencia).map((f) => `${nombreForma[f.formaPago]} ${f.referencia}`).join(" · ").slice(0, 60) || null
        : (b.referencia ?? null);
      const rec = await emitirRecibo(c, {
        sucursalId: ctx.sucursalId, tipo: "ABONO", clienteId, ventaId: aplicaciones.find((a) => a.ventaId)?.ventaId ?? null, monto: valor, formaPago: b.formaPago, referencia,
        saldoAnterior: saldo, saldoNuevo: saldo.minus(valor), aplicaciones, usuarioId: b.usuarioId, turnoId,
      });
      return {
        aplicaciones,
        recibo: rec.codigo, reciboId: rec.id,
        cliente: { id: clienteId, nombre: cl.rows[0].nombre, documento: cl.rows[0].documento },
        saldoAnterior: saldo.toFixed(2),
        abono: valor.toFixed(2),
        saldoNuevo: saldo.minus(valor).toFixed(2),
        formaPago: b.formaPago,
        referencia,
        pagos: formas.length > 1 ? formas.map((f) => ({ formaPago: f.formaPago, monto: new Decimal(f.monto).toFixed(2), referencia: f.referencia ?? null })) : undefined,
        cambio: efectivo && b.recibido ? new Decimal(b.recibido).minus(efectivo.monto).toFixed(2) : "0.00",
        cajero: s.n,
        fecha: new Date().toISOString(),
        contrato: contrato ? codigoContrato(contrato.numero) : null,
        mora: mora.toFixed(2),
      };
    });
    rep.code(201);
    return res;
  });
}

export { SQL_MOVIMIENTO };

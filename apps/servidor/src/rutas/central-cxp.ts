import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { anularMovimientosDe, cuentaDe, registrarMovimiento } from "./central-bancos.js";
import { anularAsientosDe, contabilizar } from "../asientos-auto.js";

/**
 * Cuentas por pagar (permiso «admin.cxp», también para leer): lo que se debe a cada proveedor por las compras a crédito.
 *  · Resumen: total por pagar, vencido, lo que vence en los próximos 7 días, antigüedad (al día, 1-30, 31-60, 61-90, más de 90) y por proveedor.
 *  · Detalle del proveedor: sus facturas pendientes (la más vieja primero) y sus pagos.
 *  · Pago: con número consecutivo (comprobante), forma y referencia; se aplica a las facturas que se indiquen o, si no, a la más vieja primero.
 *    No puede pasar de lo pendiente. Un pago se anula con su motivo (no se borra) y lo pendiente vuelve.
 * Respeta las sucursales del usuario: solo ve y paga las facturas de sus sucursales.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const masDias = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86400e3).toISOString().slice(0, 10);

/** Reparte un monto entre facturas pendientes, la más vieja primero. Devuelve lo aplicado a cada una (sin pasar de lo pendiente). */
export function repartirPago(facturas: { compraId: string; pendiente: string }[], monto: Decimal.Value) {
  let resto = new Decimal(monto);
  const out: { compraId: string; monto: string }[] = [];
  for (const f of facturas) {
    if (resto.lte(0)) break;
    const toma = Decimal.min(resto, f.pendiente);
    if (toma.gt(0)) { out.push({ compraId: f.compraId, monto: toma.toFixed(2) }); resto = resto.minus(toma); }
  }
  if (resto.gt(0)) throw new ErrorNegocio(`El pago pasa de lo que se le debe al proveedor por RD$ ${resto.toFixed(2)}`);
  return out;
}

export async function rutasCentralCxp(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const FACT = `SELECT f.compra_id AS "compraId", f.numero_factura AS "numeroFactura", f.ncf_proveedor AS ncf, to_char(f.fecha_factura,'YYYY-MM-DD') AS fecha,
                       to_char(f.vence,'YYYY-MM-DD') AS vence, f.total::text, f.pagado::text, f.pendiente::text, f.dias_atraso AS "diasAtraso", s.nombre AS sucursal
                  FROM rpt_cxp_facturas f JOIN sucursales s ON s.id = f.sucursal_id
                 WHERE f.empresa_id = $1 AND ($2::uuid[] IS NULL OR f.sucursal_id = ANY($2))`;

  /** Resumen: totales, antigüedad, lo que vence pronto y cada proveedor con lo que se le debe */
  app.get("/central/cxp", async (req) => {
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req), hoy = hoyRD(), semana = masDias(hoy, 7);
    const facturas = (await pool.query<{ compraId: string; proveedorId: string; proveedor: string; numeroFactura: string | null; vence: string; pendiente: string; diasAtraso: number; sucursal: string }>(
      `SELECT f.compra_id AS "compraId", f.proveedor_id AS "proveedorId", pv.nombre AS proveedor, f.numero_factura AS "numeroFactura", to_char(f.vence,'YYYY-MM-DD') AS vence,
              f.pendiente::text, f.dias_atraso AS "diasAtraso", s.nombre AS sucursal
         FROM rpt_cxp_facturas f JOIN proveedores pv ON pv.id = f.proveedor_id JOIN sucursales s ON s.id = f.sucursal_id
        WHERE f.empresa_id = $1 AND ($2::uuid[] IS NULL OR f.sucursal_id = ANY($2)) AND f.pendiente > 0
        ORDER BY f.vence, f.fecha_factura`, [empresaId, permitidas])).rows;
    const d = (x: Decimal.Value) => new Decimal(x);
    const tramo = (n: number) => (n <= 0 ? "alDia" : n <= 30 ? "d30" : n <= 60 ? "d60" : n <= 90 ? "d90" : "dMas") as "alDia" | "d30" | "d60" | "d90" | "dMas";
    const antiguedad = { alDia: d(0), d30: d(0), d60: d(0), d90: d(0), dMas: d(0) };
    const prov = new Map<string, { proveedorId: string; proveedor: string; facturas: number; pendiente: Decimal; vencido: Decimal; proximoVence: string | null; diasMax: number }>();
    let total = d(0), vencido = d(0), semanaMonto = d(0);
    for (const f of facturas) {
      const p = d(f.pendiente);
      total = total.plus(p);
      antiguedad[tramo(f.diasAtraso)] = antiguedad[tramo(f.diasAtraso)].plus(p);
      if (f.diasAtraso > 0) vencido = vencido.plus(p);
      if (f.vence >= hoy && f.vence <= semana) semanaMonto = semanaMonto.plus(p);
      const x = prov.get(f.proveedorId) ?? { proveedorId: f.proveedorId, proveedor: f.proveedor, facturas: 0, pendiente: d(0), vencido: d(0), proximoVence: null, diasMax: 0 };
      x.facturas++; x.pendiente = x.pendiente.plus(p);
      if (f.diasAtraso > 0) x.vencido = x.vencido.plus(p);
      if (!x.proximoVence || f.vence < x.proximoVence) x.proximoVence = f.vence;
      x.diasMax = Math.max(x.diasMax, f.diasAtraso);
      prov.set(f.proveedorId, x);
    }
    const proveedores = [...prov.values()].sort((a, b) => b.diasMax - a.diasMax || b.pendiente.comparedTo(a.pendiente))
      .map((x) => ({ ...x, pendiente: x.pendiente.toFixed(2), vencido: x.vencido.toFixed(2) }));
    return {
      hoy, totales: { porPagar: total.toFixed(2), vencido: vencido.toFixed(2), venceSemana: semanaMonto.toFixed(2), proveedores: proveedores.length, facturas: facturas.length },
      antiguedad: Object.fromEntries(Object.entries(antiguedad).map(([k, v]) => [k, v.toFixed(2)])),
      proximas: facturas.filter((f) => f.vence <= semana).slice(0, 50),
      proveedores,
    };
  });

  /** Detalle de un proveedor: facturas pendientes (la más vieja primero), las que terminó de pagar en los últimos 90 días y sus pagos */
  app.get("/central/cxp/proveedores/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    const pv = (await pool.query("SELECT id, nombre, rnc, telefono, dias_credito AS \"diasCredito\" FROM proveedores WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!pv) throw new ErrorNegocio("No existe ese proveedor", 404);
    const pendientes = (await pool.query(`${FACT} AND f.proveedor_id = $3 AND f.pendiente > 0 ORDER BY f.vence, f.fecha_factura`, [empresaId, permitidas, id])).rows;
    const pagadas = (await pool.query(`${FACT} AND f.proveedor_id = $3 AND f.pendiente <= 0
         AND EXISTS (SELECT 1 FROM cxp_aplicaciones a JOIN cxp_pagos p ON p.id = a.pago_id WHERE a.compra_id = f.compra_id AND NOT p.anulado AND p.fecha >= CURRENT_DATE - 90)
       ORDER BY f.fecha_factura DESC LIMIT 50`, [empresaId, permitidas, id])).rows;
    const pagos = (await pool.query(
      `SELECT p.id, p.numero, to_char(p.fecha,'YYYY-MM-DD') AS fecha, p.monto::text, p.forma, p.referencia, p.notas, p.anulado, p.motivo_anulacion AS "motivoAnulacion",
              (SELECT bc.banco || ' · ' || bc.nombre FROM bancos_cuentas bc WHERE bc.id = p.cuenta_id) AS cuenta,
              u.nombre AS usuario, p.creado_en AS "creadoEn",
              COALESCE((SELECT json_agg(json_build_object('compraId', a.compra_id, 'numeroFactura', c.numero_factura, 'ncf', c.ncf_proveedor, 'monto', a.monto::text) ORDER BY c.fecha_factura)
                          FROM cxp_aplicaciones a JOIN compras c ON c.id = a.compra_id WHERE a.pago_id = p.id), '[]') AS aplicaciones
         FROM cxp_pagos p LEFT JOIN usuarios u ON u.id = p.usuario_id
        WHERE p.proveedor_id = $1 AND p.empresa_id = $2 ORDER BY p.fecha DESC, p.numero DESC LIMIT 100`, [id, empresaId])).rows;
    const pendiente = pendientes.reduce<Decimal>((a, f) => a.plus(f.pendiente as string), new Decimal(0));
    return { proveedor: pv, pendiente: pendiente.toFixed(2), pendientes, pagadas, pagos };
  });

  /** Plazo habitual del proveedor (días de crédito) */
  app.put("/central/cxp/proveedores/:id/dias-credito", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { dias } = z.object({ dias: z.number().int().min(0).max(365) }).parse(req.body);
    const r = await pool.query("UPDATE proveedores SET dias_credito = $3, version = version + 1, actualizado_en = now() WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req), dias]);
    if (!r.rowCount) throw new ErrorNegocio("No existe ese proveedor", 404);
    return { ok: true };
  });

  /** Registrar un pago: a las facturas indicadas, o repartido de la más vieja a la más nueva */
  app.post("/central/cxp/pagos", async (req, rep) => {
    const b = z.object({
      proveedorId: uuid, fecha: fechaZ.optional(), forma: z.enum(["EFECTIVO", "TRANSFERENCIA", "CHEQUE", "TARJETA", "OTRO"]),
      referencia: z.string().trim().max(60).optional(), notas: z.string().trim().max(300).optional(),
      monto: montoZ.optional(), aplicaciones: z.array(z.object({ compraId: uuid, monto: montoZ })).max(200).optional(),
      /** Cuenta bancaria de la que sale (registra la salida en Bancos) */
      cuentaId: uuid.optional(),
    }).parse(req.body);
    if (!b.monto && !b.aplicaciones?.length) throw new ErrorNegocio("Indique el monto del pago o a qué facturas se aplica");
    if ((b.forma === "TRANSFERENCIA" || b.forma === "CHEQUE") && !b.referencia) throw new ErrorNegocio(b.forma === "CHEQUE" ? "Indique el número del cheque" : "Indique la referencia de la transferencia");
    const fecha = b.fecha ?? hoyRD();
    if (fecha > hoyRD()) throw new ErrorNegocio("La fecha del pago no puede ser futura");
    const empresaId = empresaDe(req), permitidas = sucursalesDe(req);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const pv = (await c.query<{ nombre: string }>("SELECT nombre FROM proveedores WHERE id = $1 AND empresa_id = $2", [b.proveedorId, empresaId])).rows[0];
      if (!pv) throw new ErrorNegocio("No existe ese proveedor", 404);
      if (b.cuentaId && (await cuentaDe(c, empresaId, b.cuentaId)).moneda !== "DOP") throw new ErrorNegocio("Los pagos a proveedores salen de una cuenta en pesos");
      // Bloquea las compras del proveedor para que dos pagos a la vez no pasen de lo pendiente
      await c.query("SELECT id FROM compras WHERE proveedor_id = $1 AND condicion = 'CREDITO' FOR UPDATE", [b.proveedorId]);
      const pend = (await c.query<{ compraId: string; pendiente: string }>(
        `SELECT f.compra_id AS "compraId", f.pendiente::text FROM rpt_cxp_facturas f
          WHERE f.empresa_id = $1 AND ($2::uuid[] IS NULL OR f.sucursal_id = ANY($2)) AND f.proveedor_id = $3 AND f.pendiente > 0
          ORDER BY f.vence, f.fecha_factura`, [empresaId, permitidas, b.proveedorId])).rows;
      let aplic: { compraId: string; monto: string }[];
      if (b.aplicaciones?.length) {
        const mapa = new Map<string, Decimal>(pend.map((f) => [f.compraId, new Decimal(f.pendiente)]));
        const vistos = new Set<string>();
        aplic = b.aplicaciones.filter((a) => Number(a.monto) > 0).map((a) => {
          const p = mapa.get(a.compraId);
          if (!p) throw new ErrorNegocio("Una de las facturas no está pendiente o no es de este proveedor");
          if (vistos.has(a.compraId)) throw new ErrorNegocio("Una factura aparece dos veces en el pago");
          vistos.add(a.compraId);
          if (new Decimal(a.monto).gt(p)) throw new ErrorNegocio(`A una factura se le aplica más de lo que se debe (RD$ ${p.toFixed(2)})`);
          return { compraId: a.compraId, monto: new Decimal(a.monto).toFixed(2) };
        });
        if (b.monto && !aplic.reduce((s, a) => s.plus(a.monto), new Decimal(0)).eq(b.monto)) throw new ErrorNegocio("Lo aplicado a las facturas no suma el monto del pago");
      } else aplic = repartirPago(pend, b.monto!);
      const total = aplic.reduce((s, a) => s.plus(a.monto), new Decimal(0));
      if (total.lte(0)) throw new ErrorNegocio("El pago debe ser mayor que cero");
      await c.query("SELECT pg_advisory_xact_lock(hashtext('cxp-pago:' || $1))", [empresaId]);
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM cxp_pagos WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      const id = uuidv7();
      await c.query(
        `INSERT INTO cxp_pagos (id, empresa_id, proveedor_id, numero, fecha, monto, forma, referencia, notas, usuario_id, cuenta_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [id, empresaId, b.proveedorId, numero, fecha, total.toFixed(2), b.forma, b.referencia || null, b.notas || null, usuarioDe(req), b.cuentaId ?? null]);
      for (const a of aplic) await c.query("INSERT INTO cxp_aplicaciones (pago_id, compra_id, monto) VALUES ($1,$2,$3)", [id, a.compraId, a.monto]);
      if (b.cuentaId) await registrarMovimiento(c, { empresaId, cuentaId: b.cuentaId, fecha, tipo: "PAGO_PROVEEDOR", monto: total.neg(), descripcion: `Pago a ${pv.nombre}`,
        referencia: b.referencia, cxpPagoId: id, usuarioId: usuarioDe(req) });
      await contabilizar(c, empresaId, "PAGO", id, usuarioDe(req));
      await c.query("COMMIT");
      rep.code(201);
      return { id, numero, monto: total.toFixed(2), aplicaciones: aplic };
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  });

  /** Anular un pago: lo pendiente de sus facturas vuelve. Queda en el historial con el motivo. */
  app.post("/central/cxp/pagos/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const r = await c.query(
        "UPDATE cxp_pagos SET anulado = true, anulado_por = $3, anulado_en = now(), motivo_anulacion = $4 WHERE id = $1 AND empresa_id = $2 AND NOT anulado",
        [id, empresaDe(req), usuarioDe(req), motivo]);
      if (!r.rowCount) throw new ErrorNegocio("Ese pago no existe o ya está anulado", 404);
      await anularMovimientosDe(c, { cxpPagoId: id }, usuarioDe(req), `Pago anulado: ${motivo}`);
      await anularAsientosDe(c, "PAGO", [id], `Pago anulado: ${motivo}`, usuarioDe(req));
      await c.query("COMMIT");
      return { ok: true };
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  });
}

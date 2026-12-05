import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7, liquidarCancelacion, codigoApartado, saldoApartado, DIAS_APARTADO, PENALIDAD_APARTADO_PCT } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { contextoCaja } from "../contexto.js";
import { cotizar, resumen } from "./ventas.js";
import { emitirRecibo } from "./venta-plazos.js";

/**
 * Apartados (mueblería): el cliente aparta mercancía y la va pagando, SIN factura. Mientras está activo, la mercancía queda reservada
 * en la sucursal (no se puede vender a otro). Termina de dos maneras:
 *  - Completar: pasa a la caja como una venta por cobrar (de contado o a plazos). Ahí se factura y lo ya abonado entra como pago
 *    previo (o como parte de la inicial): no se cobra otra vez.
 *  - Cancelar: la tienda retiene una penalidad (porcentaje de lo abonado, definido por el dueño) y devuelve el resto.
 * Cada abono lleva su recibo numerado. Es operación de la sucursal (no se sincroniza). Pide el permiso «admin.apartados» (también para leer).
 */
const uuid = z.string().uuid();
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const FORMAS = z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CHEQUE"]);

export async function rutasCentralApartados(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  const config = async (empresaId: string) => {
    const r = (await pool.query<{ dias: number; penalidad_pct: string }>("SELECT dias, penalidad_pct::text FROM apartados_config WHERE empresa_id = $1", [empresaId])).rows[0];
    return { dias: r?.dias ?? DIAS_APARTADO, penalidadPct: Number(r?.penalidad_pct ?? PENALIDAD_APARTADO_PCT) };
  };

  const sucursalPermitida = async (req: { headers: Record<string, unknown> }, sucursalId: string) => {
    if (!(await pool.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2 AND activo", [sucursalId, empresaDe(req)])).rowCount) throw new ErrorNegocio("Sucursal no encontrada", 404);
    const permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(sucursalId)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
  };

  const SQL_LISTA = `SELECT a.id, a.numero, a.sucursal_id AS "sucursalId", s.nombre AS sucursal, cl.id AS "clienteId", cl.nombre AS cliente, cl.telefono, a.estado,
        a.total::text, a.pagado::text, GREATEST(a.total - a.pagado, 0)::text AS saldo, to_char(a.vence,'YYYY-MM-DD') AS vence, a.creado_en AS "creadoEn",
        (a.estado = 'ACTIVO' AND a.vence < CURRENT_DATE) AS vencido, (a.venta_por_cobrar_id IS NOT NULL) AS "enCaja", jsonb_array_length(a.items) AS lineas
      FROM apartados a JOIN sucursales s ON s.id = a.sucursal_id JOIN clientes cl ON cl.id = a.cliente_id`;

  app.get("/central/apartados/config", async (req) => config(empresaDe(req)));
  app.put("/central/apartados/config", async (req) => {
    const b = z.object({ dias: z.coerce.number().int().min(1).max(365), penalidadPct: z.coerce.number().min(0).max(100) }).parse(req.body);
    await pool.query(
      `INSERT INTO apartados_config (empresa_id, dias, penalidad_pct) VALUES ($1,$2,$3)
       ON CONFLICT (empresa_id) DO UPDATE SET dias = EXCLUDED.dias, penalidad_pct = EXCLUDED.penalidad_pct`, [empresaDe(req), b.dias, b.penalidadPct]);
    return { ok: true };
  });

  app.get("/central/apartados", async (req) => {
    const q = z.object({ estado: z.enum(["ACTIVO", "COMPLETADO", "CANCELADO"]).optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
    const r = await pool.query(
      `${SQL_LISTA}
        WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[])) AND ($3::text IS NULL OR a.estado = $3)
          AND ($4::text IS NULL OR cl.nombre ILIKE '%' || $4 || '%' OR a.numero::text = $4 OR cl.documento LIKE $4 || '%')
        ORDER BY (a.estado = 'ACTIVO') DESC, a.creado_en DESC LIMIT 300`, [empresaDe(req), sucursalesDe(req), q.estado ?? null, q.q || null]);
    return r.rows;
  });

  const cargar = async (req: { headers: Record<string, unknown> }, id: string) => {
    const a = (await pool.query(
      `${SQL_LISTA} WHERE a.id = $1 AND s.empresa_id = $2 AND ($3::uuid[] IS NULL OR s.id = ANY($3::uuid[]))`, [id, empresaDe(req), sucursalesDe(req)])).rows[0];
    if (!a) throw new ErrorNegocio("Apartado no encontrado", 404);
    const x = (await pool.query(
      "SELECT items, notas, motivo_cancelacion AS \"motivoCancelacion\", penalidad::text, devuelto::text, venta_id AS \"ventaId\" FROM apartados WHERE id = $1", [id])).rows[0];
    const ids = (x.items as { presentacionId: string }[]).map((i) => i.presentacionId);
    const nombres = new Map((await pool.query<{ id: string; nombre: string }>(
      "SELECT pr.id, p.nombre || CASE WHEN pr.es_principal THEN '' ELSE ' · ' || pr.nombre END AS nombre FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE pr.id = ANY($1::uuid[])", [ids])).rows.map((r) => [r.id, r.nombre]));
    const pagos = (await pool.query(
      `SELECT p.id, p.tipo, p.monto::text, p.forma_pago AS "formaPago", p.referencia, p.creado_en AS fecha, u.nombre AS por,
              CASE WHEN r.id IS NULL THEN NULL ELSE 'REC-' || s.codigo || '-' || lpad(r.numero::text, 6, '0') END AS recibo
         FROM apartados_pagos p LEFT JOIN usuarios u ON u.id = p.usuario_id LEFT JOIN recibos_ingreso r ON r.id = p.recibo_id LEFT JOIN sucursales s ON s.id = r.sucursal_id
        WHERE p.apartado_id = $1 ORDER BY p.creado_en`, [id])).rows;
    return { ...a, codigo: codigoApartado(a.numero), notas: x.notas, motivoCancelacion: x.motivoCancelacion, penalidad: x.penalidad, devuelto: x.devuelto, ventaId: x.ventaId,
      items: (x.items as { presentacionId: string; cantidad: string }[]).map((i) => ({ ...i, nombre: nombres.get(i.presentacionId) ?? "(producto eliminado)" })), pagos };
  };
  app.get("/central/apartados/:id", async (req) => cargar(req, uuid.parse((req.params as { id: string }).id)));

  /** Caja de la sucursal que se usa solo para poner precio y comprobar existencia (no se factura nada) */
  const cajaDePrecios = async (sucursalId: string) => {
    const r = (await pool.query<{ id: string }>("SELECT id FROM cajas WHERE sucursal_id = $1 AND activo AND NOT eliminada ORDER BY (tipo = 'FACTURACION') DESC, nombre LIMIT 1", [sucursalId])).rows[0];
    if (!r) throw new ErrorNegocio("La sucursal no tiene una caja activa para poner los precios");
    return contextoCaja(r.id);
  };

  app.post("/central/apartados", async (req, rep) => {
    const b = z.object({
      sucursalId: uuid, clienteId: uuid, notas: z.string().trim().max(300).optional(), vence: fechaZ.optional(),
      items: z.array(z.object({ presentacionId: uuid, cantidad: z.string().regex(/^\d+(\.\d{1,3})?$/, "Cantidad inválida") })).min(1, "Agregue al menos un producto").max(100),
      abono: z.object({ monto, formaPago: FORMAS, referencia: z.string().trim().max(60).optional() }).optional(),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    await sucursalPermitida(req, b.sucursalId);
    if (!(await pool.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 AND activo", [b.clienteId, empresaId])).rowCount) throw new ErrorNegocio("Elija el cliente: un apartado siempre es de un cliente registrado", 404);
    // Precio y existencia disponible (ya descontado lo apartado por otros) con las mismas reglas de la caja
    const ctx = await cajaDePrecios(b.sucursalId);
    const q = resumen(await cotizar(pool, ctx, { clienteId: b.clienteId, items: b.items }, false));
    const total = new Decimal((q as { total: string }).total);
    const cfg = await config(empresaId);
    const vence = b.vence ?? new Date(Date.parse(hoyRD()) + cfg.dias * 86400e3).toISOString().slice(0, 10);
    if (vence < hoyRD()) throw new ErrorNegocio("La fecha límite ya pasó");
    const abono = b.abono ? new Decimal(b.abono.monto) : null;
    if (abono && (abono.lte(0) || abono.gt(total))) throw new ErrorNegocio(`El abono debe ser mayor que cero y no pasar del total (RD$ ${total.toFixed(2)})`);
    const id = uuidv7();
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('apartados:' || $1))", [b.sucursalId]);
      const numero = (await c.query<{ n: string }>("SELECT COALESCE(MAX(numero),0)+1 AS n FROM apartados WHERE sucursal_id = $1", [b.sucursalId])).rows[0]!.n;
      await c.query(
        `INSERT INTO apartados (id, empresa_id, sucursal_id, numero, cliente_id, items, total, vence, notas, creado_por) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10)`,
        [id, empresaId, b.sucursalId, numero, b.clienteId, JSON.stringify(b.items), total.toFixed(2), vence, b.notas ?? null, usuarioDe(req)]);
      const rec = abono ? await abonar(c, { id, numero, sucursalId: b.sucursalId, clienteId: b.clienteId, saldo: total, monto: abono, formaPago: b.abono!.formaPago, referencia: b.abono!.referencia, usuarioId: usuarioDe(req) }) : null;
      return { numero, recibo: rec };
    });
    rep.code(201);
    return { id, numero: r.numero, codigo: codigoApartado(r.numero), total: total.toFixed(2), vence, recibo: r.recibo };
  });

  /** Registra un abono y su recibo numerado (el saldo de un apartado es lo que falta para su total) */
  async function abonar(c: Parameters<Parameters<typeof enTransaccion>[0]>[0], p: { id: string; numero: number | string; sucursalId: string; clienteId: string; saldo: Decimal; monto: Decimal; formaPago: string; referencia?: string; usuarioId: string }) {
    const rec = await emitirRecibo(c, {
      sucursalId: p.sucursalId, tipo: "APARTADO", clienteId: p.clienteId, monto: p.monto, formaPago: p.formaPago, referencia: p.referencia ?? null,
      saldoAnterior: p.saldo, saldoNuevo: p.saldo.minus(p.monto), usuarioId: p.usuarioId,
      aplicaciones: [{ concepto: `Abono al apartado ${codigoApartado(p.numero)}`, aplicado: p.monto.toFixed(2) }],
    });
    await c.query("INSERT INTO apartados_pagos (id, apartado_id, tipo, monto, forma_pago, referencia, recibo_id, usuario_id) VALUES ($1,$2,'ABONO',$3,$4,$5,$6,$7)",
      [uuidv7(), p.id, p.monto.toFixed(2), p.formaPago, p.referencia ?? null, rec.id, p.usuarioId]);
    await c.query("UPDATE apartados SET pagado = pagado + $2 WHERE id = $1", [p.id, p.monto.toFixed(2)]);
    return rec.codigo;
  }

  app.post("/central/apartados/:id/abonos", async (req, rep) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = z.object({ monto, formaPago: FORMAS, referencia: z.string().trim().max(60).optional() }).parse(req.body);
    const valor = new Decimal(b.monto);
    const a = await cargar(req, id); // también comprueba empresa y sucursal permitida
    const rec = await enTransaccion(async (c) => {
      const f = (await c.query<{ estado: string; total: string; pagado: string; venta_por_cobrar_id: string | null }>("SELECT estado, total::text, pagado::text, venta_por_cobrar_id FROM apartados WHERE id = $1 FOR UPDATE", [id])).rows[0]!;
      if (f.estado !== "ACTIVO") throw new ErrorNegocio("Este apartado ya no está activo");
      if (f.venta_por_cobrar_id) throw new ErrorNegocio("Este apartado ya está en la caja para cobrarse: no se le pueden registrar más abonos");
      const saldo = new Decimal(saldoApartado(f.total, f.pagado));
      if (valor.lte(0) || valor.gt(saldo)) throw new ErrorNegocio(`El abono debe ser mayor que cero y no pasar de lo que falta (RD$ ${saldo.toFixed(2)})`);
      return abonar(c, { id, numero: a.numero, sucursalId: a.sucursalId, clienteId: a.clienteId, saldo, monto: valor, formaPago: b.formaPago, referencia: b.referencia, usuarioId: usuarioDe(req) });
    });
    rep.code(201);
    return { recibo: rec };
  });

  app.post("/central/apartados/:id/prorrogar", async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = z.object({ vence: fechaZ }).parse(req.body);
    await cargar(req, id);
    if (b.vence < hoyRD()) throw new ErrorNegocio("La nueva fecha ya pasó");
    const r = await pool.query("UPDATE apartados SET vence = $2 WHERE id = $1 AND estado = 'ACTIVO'", [id, b.vence]);
    if (!r.rowCount) throw new ErrorNegocio("Este apartado ya no está activo");
    return { ok: true };
  });

  /** Cancelar: la mercancía vuelve a estar disponible; la tienda retiene la penalidad y devuelve el resto (queda anotado, el dinero se entrega fuera del sistema) */
  app.post("/central/apartados/:id/cancelar", async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = z.object({ motivo: z.string().trim().min(3, "Anote el motivo").max(200), penalidadPct: z.coerce.number().min(0).max(100).optional(), formaDevolucion: FORMAS.default("EFECTIVO") }).parse(req.body);
    await cargar(req, id);
    const cfg = await config(empresaDe(req));
    return enTransaccion(async (c) => {
      const f = (await c.query<{ estado: string; pagado: string; venta_por_cobrar_id: string | null }>("SELECT estado, pagado::text, venta_por_cobrar_id FROM apartados WHERE id = $1 FOR UPDATE", [id])).rows[0]!;
      if (f.estado !== "ACTIVO") throw new ErrorNegocio("Este apartado ya no está activo");
      if (f.venta_por_cobrar_id) throw new ErrorNegocio("Este apartado ya está en la caja: devuélvalo de la caja primero (Ventas por cobrar) y luego cancélelo");
      const liq = liquidarCancelacion(f.pagado, b.penalidadPct ?? cfg.penalidadPct);
      await c.query("UPDATE apartados SET estado = 'CANCELADO', cerrado_en = now(), cerrado_por = $2, motivo_cancelacion = $3, penalidad = $4, devuelto = $5 WHERE id = $1",
        [id, usuarioDe(req), b.motivo, liq.penalidad, liq.devuelto]);
      if (new Decimal(liq.devuelto).gt(0)) {
        await c.query("INSERT INTO apartados_pagos (id, apartado_id, tipo, monto, forma_pago, usuario_id) VALUES ($1,$2,'DEVOLUCION',$3,$4,$5)", [uuidv7(), id, liq.devuelto, b.formaDevolucion, usuarioDe(req)]);
      }
      return { ok: true, ...liq };
    });
  });

  /**
   * Completar: se crea la venta por cobrar en la caja elegida (de contado, o a plazos con el plan elegido). La caja factura y cobra solo lo que falta.
   * Se reutiliza la creación de ventas por cobrar de la administración, con el apartado como origen.
   */
  app.post("/central/apartados/:id/completar", async (req, rep) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = z.object({
      cajaId: uuid, notas: z.string().trim().max(200).optional(),
      series: z.record(uuid, z.array(z.string().trim().min(1).max(60)).max(500)).optional(),
      financiamiento: z.unknown().optional(),
    }).parse(req.body);
    const a = await cargar(req, id);
    if (a.estado !== "ACTIVO") throw new ErrorNegocio("Este apartado ya no está activo");
    if (a.enCaja) throw new ErrorNegocio("Este apartado ya está en la caja para cobrarse");
    const items = (a.items as { presentacionId: string; cantidad: string }[]).map((i) => ({ presentacionId: i.presentacionId, cantidad: i.cantidad, ...(b.series?.[i.presentacionId]?.length ? { series: b.series[i.presentacionId] } : {}) }));
    const r = await app.inject({
      method: "POST", url: "/central/por-cobrar",
      headers: { authorization: String(req.headers.authorization ?? ""), "content-type": "application/json" },
      payload: { cajaId: b.cajaId, clienteId: a.clienteId, items, apartadoId: id, ...(b.notas ? { notas: b.notas } : {}), ...(b.financiamiento ? { financiamiento: b.financiamiento } : {}) },
    });
    rep.code(r.statusCode);
    return r.json();
  });
}

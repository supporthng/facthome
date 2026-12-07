import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { tienePermiso, sucursalesDe, type SesionAdmin } from "../sesion.js";
import { estadoContrato, codigoContrato, facturasContrato, type ContratoBase } from "./contrato.js";
import { encolarFilas } from "../sync/outbox.js";

/**
 * Mora y recuperación de mercancía (mueblería).
 *  - Mora: los planes de cuotas con cuotas vencidas, con lo que debe y la mora por cobrar.
 *  - Recuperación: el acta de lo que se recoge a un cliente que no paga. Un supervisor (permiso de anular ventas) la aplica:
 *    lo valorado se descuenta de la deuda (ajuste de cuenta) y la mercancía entra al almacén «Recuperada», aparte del piso de venta,
 *    con su serie libre para poder revenderse. No devuelve dinero. (La nota de crédito fiscal y la reventa como USADO van aparte.)
 *    Con un contrato, en cada acta se escoge qué pasa si lo reconocido no cubre lo que se debe del contrato: el cliente sigue debiendo
 *    el resto con sus cuotas (SIGUE) o el contrato se cierra como RECUPERADO y el resto se da por perdido (RECUPERADO).
 * (El permiso de las rutas lo da el prefijo /central/cxc: admin.cxc.)
 */
type Db = Pick<PoolClient, "query">;
const uuid = z.string().uuid();
const monto = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

export async function rutasCentralRecuperaciones(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);
  const permisos = (req: unknown) => ((req as { sesion?: SesionAdmin }).sesion?.p ?? []) as string[];
  const clienteDe = async (empresaId: string, clienteId: string) => {
    const r = await pool.query("SELECT id, nombre FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
    return r.rows[0] as { id: string; nombre: string };
  };
  const saldoDe = async (c: Db, clienteId: string) =>
    new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [clienteId])).rows[0].s);
  const sucursalDe = async (c: Db, empresaId: string, sucursalId?: string | null): Promise<string> => {
    if (sucursalId) return sucursalId;
    const r = await c.query("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("No hay sucursal activa");
    return r.rows[0].id;
  };

  // ------------------------------------------------------------------------------------------------ Mora
  app.get("/central/cxc/mora", async (req) => {
    const empresaId = empresaDe(req);
    const permitidas = sucursalesDe(req);
    const ps = await pool.query<{ id: string; numero: number; cliente_id: string; creado_en: Date; mora_pct: string; dias_gracia: number; total: string; nombre: string; cliente: string; telefono: string | null;
      documento: string | null; garante_nombre: string | null; garante_telefono: string | null; venta_id: string | null; factura: number | null; saldo: string }>(
      `SELECT p.id, p.numero, p.cliente_id, p.creado_en, p.mora_pct::text, p.dias_gracia, p.total::text, p.nombre, cl.nombre AS cliente, cl.telefono, cl.documento,
              p.garante_nombre, p.garante_telefono, p.venta_id, v.numero_interno AS factura,
              COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = p.cliente_id), 0)::text AS saldo
         FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id LEFT JOIN ventas v ON v.id = p.venta_id
        WHERE p.empresa_id = $1 AND p.estado = 'ACTIVO'
          AND ($2::uuid[] IS NULL OR v.sucursal_id IS NULL OR v.sucursal_id = ANY($2::uuid[]))`, [empresaId, permitidas]);
    const hoy = hoyRD();
    const filas = [];
    for (const p of ps.rows) {
      const est = await estadoContrato(pool, p, hoy);
      const e = est.calendario;
      const vencidas = e.filter((x) => x.estado === "VENCIDA");
      if (!vencidas.length) continue;
      const suma = (arr: typeof e, k: "pendiente" | "moraPorCobrar") => arr.reduce((a, x) => a.plus(x[k]), new Decimal(0)).toFixed(2);
      filas.push({
        planId: p.id, clienteId: p.cliente_id, cliente: p.cliente, telefono: p.telefono, documento: p.documento, plan: `${codigoContrato(p.numero)} · ${p.nombre}`,
        garante: p.garante_nombre, garanteTelefono: p.garante_telefono, ventaId: p.venta_id, factura: p.factura, saldo: est.pendiente,
        cuotasVencidas: vencidas.length, cuotas: e.length, diasAtraso: Math.max(...vencidas.map((x) => x.diasAtraso)),
        vencido: suma(vencidas, "pendiente"), moraPorCobrar: suma(e, "moraPorCobrar"),
      });
    }
    filas.sort((a, b) => b.diasAtraso - a.diasAtraso);
    return filas;
  });

  // ------------------------------------------------------------------------------------------------ Actas
  /** Qué se le puede recoger al cliente: lo de la factura financiada (con sus series vigentes) */
  app.get("/central/cxc/:clienteId/recuperables", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const { planId } = z.object({ planId: uuid.optional() }).parse(req.query);
    await clienteDe(empresaDe(req), clienteId);
    // Con varios contratos abiertos, se elige cuál (si no, el más reciente que tenga factura)
    const plan = (await pool.query<ContratoBase>(
      `SELECT id, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text FROM cxc_planes
        WHERE cliente_id = $1 AND estado = 'ACTIVO' AND ($2::uuid IS NULL OR id = $2)
        ORDER BY venta_id IS NULL, creado_en DESC LIMIT 1`, [clienteId, planId ?? null])).rows[0];
    if (!plan?.venta_id) return { planId: plan?.id ?? null, ventaId: null, deuda: null, lineas: [] };
    const deuda = (await estadoContrato(pool, plan, hoyRD(), false)).pendiente;
    const l = await pool.query(
      `SELECT i.id AS "itemId", i.presentacion_id AS "presentacionId", pr.producto_id AS "productoId", i.descripcion, i.cantidad::text, i.factor::text, i.total::text, p.usa_series AS "usaSeries",
              COALESCE((SELECT jsonb_agg(s.serie ORDER BY s.serie) FROM series_producto s WHERE s.venta_item_id = i.id AND s.devuelta_en IS NULL), '[]'::jsonb) AS series
         FROM venta_items i JOIN presentaciones pr ON pr.id = i.presentacion_id JOIN productos p ON p.id = pr.producto_id
        WHERE (i.venta_id = $1 OR i.venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $2)) AND p.tipo = 'INVENTARIABLE'
        ORDER BY i.venta_id = $1 DESC, i.venta_id, i.linea`, [plan.venta_id, plan.id]);
    return { planId: plan.id, ventaId: plan.venta_id, deuda, lineas: l.rows };
  });

  const Item = z.object({
    presentacionId: uuid, serie: z.string().trim().max(60).optional(), cantidad: z.string().regex(/^\d+(\.\d{1,3})?$/).default("1"),
    estadoFisico: z.enum(["BUENO", "REGULAR", "DANADO"]), valoracion: monto, nota: z.string().trim().max(200).optional(),
  });
  const NuevaActa = z.object({
    planId: uuid.optional(), ventaId: uuid.optional(), motivo: z.string().trim().min(5, "Explique el motivo").max(300),
    fechaRecogida: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), items: z.array(Item).min(1, "Agregue al menos un artículo").max(50),
    /** si lo reconocido no cubre lo que se debe del contrato: el cliente sigue debiendo el resto, o se cierra el contrato y el resto se pierde */
    cierre: z.enum(["SIGUE", "RECUPERADO"]).default("SIGUE"),
  });

  app.post("/central/cxc/:clienteId/recuperaciones", async (req, rep) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const b = NuevaActa.parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const id = uuidv7();
    const r = await enTransaccion(async (c) => {
      const plan = b.planId ? (await c.query<{ venta_id: string | null }>("SELECT venta_id FROM cxc_planes WHERE id = $1 AND cliente_id = $2 AND estado = 'ACTIVO'", [b.planId, clienteId])).rows[0] : null;
      if (b.planId && !plan) throw new ErrorNegocio("El plan ya no está activo", 404);
      const ventaId = plan?.venta_id ?? b.ventaId ?? null;
      const sucursalId = ventaId ? ((await c.query("SELECT sucursal_id FROM ventas WHERE id = $1", [ventaId])).rows[0]?.sucursal_id ?? await sucursalDe(c, empresaId)) : await sucursalDe(c, empresaId);
      await c.query("SELECT pg_advisory_xact_lock(hashtext('recuperacion:' || $1))", [sucursalId]);
      let valor = new Decimal(0);
      const filas = [];
      for (const it of b.items) {
        const p = (await c.query<{ producto_id: string; nombre: string; factor: string; tipo: string; usa_series: boolean }>(
          `SELECT pr.producto_id, p.nombre, pr.factor::text, p.tipo, p.usa_series FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE pr.id = $1 AND p.empresa_id = $2`, [it.presentacionId, empresaId])).rows[0];
        if (!p) throw new ErrorNegocio("Un artículo no existe", 404);
        if (p.tipo !== "INVENTARIABLE") throw new ErrorNegocio(`${p.nombre} no es inventariable: no se recupera`);
        const serie = it.serie ? it.serie.toUpperCase().replace(/\s+/g, "") : null;
        if (p.usa_series) {
          if (!serie) throw new ErrorNegocio(`${p.nombre}: escriba el número de serie que se recoge`);
          const s = await c.query("SELECT 1 FROM series_producto WHERE producto_id = $1 AND serie = $2 AND cliente_id = $3 AND devuelta_en IS NULL", [p.producto_id, serie, clienteId]);
          if (!s.rowCount) throw new ErrorNegocio(`La serie ${serie} no está vendida a este cliente`);
        }
        if (ventaId) {
          const enFactura = await c.query(
            `SELECT 1 FROM venta_items WHERE presentacion_id = $2 AND (venta_id = $1 OR venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $3))`,
            [ventaId, it.presentacionId, b.planId ?? null]);
          if (!enFactura.rowCount) throw new ErrorNegocio(`${p.nombre} no está en la factura financiada`);
        }
        const cantidad = new Decimal(it.cantidad).mul(p.factor);
        valor = valor.plus(it.valoracion);
        filas.push({ it, p, serie, cantidad });
      }
      const numero = (await c.query<{ numero: string }>(
        `INSERT INTO recuperaciones (id, sucursal_id, numero, cliente_id, plan_id, venta_id, motivo, fecha_recogida, valor_total, creada_por, cierre)
         VALUES ($1,$2,(SELECT COALESCE(MAX(numero),0)+1 FROM recuperaciones WHERE sucursal_id = $2),$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),$8,$9,$10) RETURNING numero::text`,
        [id, sucursalId, clienteId, b.planId ?? null, ventaId, b.motivo, b.fechaRecogida ?? null, valor.toFixed(2), usuarioDe(req), b.planId ? b.cierre : "SIGUE"])).rows[0].numero;
      for (const f of filas) {
        await c.query(
          `INSERT INTO recuperacion_items (id, recuperacion_id, producto_id, presentacion_id, descripcion, serie, cantidad, estado_fisico, valoracion, nota)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [uuidv7(), id, f.p.producto_id, f.it.presentacionId, f.p.nombre, f.serie, f.cantidad.toFixed(3), f.it.estadoFisico, f.it.valoracion, f.it.nota ?? null]);
      }
      return numero;
    });
    rep.code(201);
    return { id, numero: r };
  });

  const SQL_ACTA = `SELECT r.id, 'RM-' || lpad(r.numero::text, 6, '0') AS acta, r.estado, r.motivo, to_char(r.fecha_recogida,'YYYY-MM-DD') AS "fechaRecogida", r.valor_total::text AS "valorTotal",
        r.saldo_antes::text AS "saldoAntes", r.saldo_despues::text AS "saldoDespues", r.creada_en AS "creadaEn", r.aplicada_en AS "aplicadaEn",
        cl.id AS "clienteId", cl.nombre AS cliente, cl.documento, s.nombre AS sucursal, u.nombre AS "creadaPor", ua.nombre AS "aplicadaPor", v.numero_interno AS factura,
        r.cierre, r.deuda_contrato::text AS "deudaContrato", r.perdida::text, r.plan_id AS "planId",
        (SELECT 'CON-' || lpad(cp.numero::text, 4, '0') FROM cxc_planes cp WHERE cp.id = r.plan_id) AS contrato,
        (SELECT COALESCE(SUM(i.costo_reparacion), 0) FROM recuperacion_items i WHERE i.recuperacion_id = r.id)::text AS reparacion,
        -- lo que ya se cobró al revender como USADO (sin ITBIS; las notas de crédito restan)
        (SELECT COALESCE(SUM(CASE WHEN rv.tipo_documento IN ('E34','ANU') THEN -1 ELSE 1 END * (vi.total - vi.itbis)), 0)
           FROM recuperacion_items i JOIN presentaciones pu ON pu.producto_id = i.producto_usado_id
           JOIN venta_items vi ON vi.presentacion_id = pu.id JOIN ventas rv ON rv.id = vi.venta_id
          WHERE i.recuperacion_id = r.id)::text AS revendido,
        (SELECT COUNT(*) FROM recuperacion_items i WHERE i.recuperacion_id = r.id AND NOT (i.proceso = 'VENDIDA' OR (i.producto_usado_id IS NOT NULL
           AND EXISTS (SELECT 1 FROM kardex_movimientos k WHERE k.producto_id = i.producto_usado_id AND k.tipo = 'VENTA'))))::int AS "porVender",
        (SELECT jsonb_agg(jsonb_build_object('id', i.id, 'descripcion', i.descripcion, 'serie', i.serie, 'cantidad', i.cantidad, 'estadoFisico', i.estado_fisico, 'valoracion', i.valoracion) ORDER BY i.descripcion)
           FROM recuperacion_items i WHERE i.recuperacion_id = r.id) AS items
      FROM recuperaciones r JOIN clientes cl ON cl.id = r.cliente_id JOIN sucursales s ON s.id = r.sucursal_id
      LEFT JOIN usuarios u ON u.id = r.creada_por LEFT JOIN usuarios ua ON ua.id = r.aplicada_por LEFT JOIN ventas v ON v.id = r.venta_id`;

  app.get("/central/cxc/recuperaciones", async (req) => {
    const r = await pool.query(`${SQL_ACTA} WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[])) ORDER BY r.creada_en DESC LIMIT 200`, [empresaDe(req), sucursalesDe(req)]);
    return r.rows;
  });

  const cargarActa = async (c: Db, id: string, empresaId: string) => {
    const r = await c.query(`${SQL_ACTA} WHERE r.id = $1 AND s.empresa_id = $2`, [id, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Acta no encontrada", 404);
    return r.rows[0];
  };
  app.get("/central/cxc/recuperaciones/:id", async (req) => cargarActa(pool, z.object({ id: uuid }).parse((req.params as object)).id, empresaDe(req)));

  app.post("/central/cxc/recuperaciones/:id/cancelar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query(
      `UPDATE recuperaciones r SET estado = 'CANCELADA' FROM sucursales s WHERE r.id = $1 AND s.id = r.sucursal_id AND s.empresa_id = $2 AND r.estado = 'ABIERTA'`, [id, empresaDe(req)]);
    if (!r.rowCount) throw new ErrorNegocio("El acta no existe o ya no está abierta", 404);
    return { ok: true };
  });

  /** Almacén «Recuperada» de la sucursal (se crea la primera vez) */
  const almacenRecuperada = async (c: Db, sucursalId: string): Promise<string> => {
    const e = await c.query("SELECT id FROM almacenes WHERE sucursal_id = $1 AND nombre = 'Recuperada' LIMIT 1", [sucursalId]);
    if (e.rowCount) return e.rows[0].id;
    const id = uuidv7();
    await c.query("INSERT INTO almacenes (id, sucursal_id, nombre, es_principal) VALUES ($1,$2,'Recuperada',false)", [id, sucursalId]);
    return id;
  };

  /**
   * Aplicar el acta (supervisor): descuenta lo valorado de la deuda y manda la mercancía al almacén «Recuperada».
   * Lo valorado no puede pasar de lo que se debe (del contrato, si el acta tiene uno; si no, del cliente): no se le devuelve dinero.
   * Con contrato, el supervisor confirma el cierre (puede cambiar el que trae el acta):
   *  · SIGUE: el cliente sigue debiendo el resto con sus cuotas; si no queda nada, el contrato se cierra como RECUPERADO.
   *  · RECUPERADO: el contrato se cierra y lo que falte se da por perdido (ajuste de cuenta autorizado por el supervisor).
   */
  app.post("/central/cxc/recuperaciones/:id/aplicar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ cierre: z.enum(["SIGUE", "RECUPERADO"]).optional() }).parse(req.body ?? {});
    if (!tienePermiso(permisos(req), "venta.anular")) throw new ErrorNegocio("Aplicar una recuperación lo decide un supervisor (permiso de anular ventas).", 403);
    const empresaId = empresaDe(req);
    const usuarioId = usuarioDe(req);
    return enTransaccion(async (c) => {
      const a = (await c.query<{ id: string; numero: string; sucursal_id: string; cliente_id: string; plan_id: string | null; venta_id: string | null; estado: string; valor_total: string; cierre: "SIGUE" | "RECUPERADO" }>(
        `SELECT r.id, r.numero::text, r.sucursal_id, r.cliente_id, r.plan_id, r.venta_id, r.estado, r.valor_total::text, r.cierre
           FROM recuperaciones r JOIN sucursales s ON s.id = r.sucursal_id WHERE r.id = $1 AND s.empresa_id = $2 FOR UPDATE OF r`, [id, empresaId])).rows[0];
      if (!a) throw new ErrorNegocio("Acta no encontrada", 404);
      if (a.estado !== "ABIERTA") throw new ErrorNegocio("Esta acta ya no está abierta", 409);
      await c.query("SELECT 1 FROM clientes WHERE id = $1 FOR UPDATE", [a.cliente_id]);
      const saldo = await saldoDe(c, a.cliente_id);
      const valor = new Decimal(a.valor_total);
      if (valor.lte(0)) throw new ErrorNegocio("La valoración total debe ser mayor que cero");
      const acta = `RM-${a.numero.padStart(6, "0")}`;
      const cierre = a.plan_id ? (b.cierre ?? a.cierre) : "SIGUE";

      // El contrato: lo que se debe de él hoy (sin la mora que no se ha cargado)
      const plan = a.plan_id ? (await c.query<ContratoBase & { numero: number }>(
        `SELECT id, numero, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text FROM cxc_planes WHERE id = $1 FOR UPDATE`, [a.plan_id])).rows[0] : undefined;
      if (a.plan_id && plan?.estado !== "ACTIVO") throw new ErrorNegocio("El contrato de esta acta ya no está activo: cancele el acta", 409);
      const deuda = plan ? new Decimal((await estadoContrato(c, plan, hoyRD(), false)).pendiente) : saldo;
      if (valor.gt(deuda)) throw new ErrorNegocio(`Lo valorado (RD$ ${valor.toFixed(2)}) pasa de lo que se debe${plan ? " del contrato" : ""} (RD$ ${deuda.toFixed(2)}): baje la valoración`);
      if (valor.gt(saldo)) throw new ErrorNegocio(`Lo valorado (RD$ ${valor.toFixed(2)}) pasa de lo que el cliente debe (RD$ ${saldo.toFixed(2)}): baje la valoración`);

      const items = (await c.query<{ id: string; producto_id: string; presentacion_id: string | null; descripcion: string; serie: string | null; cantidad: string; valoracion: string }>(
        "SELECT id, producto_id, presentacion_id, descripcion, serie, cantidad::text, valoracion::text FROM recuperacion_items WHERE recuperacion_id = $1", [id])).rows;
      const almacenId = await almacenRecuperada(c, a.sucursal_id);
      for (const it of items) {
        // Entra a «Recuperada» al costo reconocido al cliente (lo que le costó recuperarla)
        const costo = new Decimal(it.valoracion).div(it.cantidad).toDecimalPlaces(4);
        await c.query(
          `INSERT INTO kardex_movimientos (id, sucursal_id, almacen_id, producto_id, tipo, cantidad, costo_unitario, documento_tipo, documento_id, motivo, usuario_id)
           VALUES ($1,$2,$3,$4,'AJUSTE_ENTRADA',$5,$6,'recuperacion',$7,$8,$9)`,
          [uuidv7(), a.sucursal_id, almacenId, it.producto_id, it.cantidad, costo.toFixed(4), id, `Mercancía recuperada ${acta}${it.serie ? ` · serie ${it.serie}` : ""}`, usuarioId]);
        if (it.serie) await c.query("UPDATE series_producto SET devuelta_en = now() WHERE producto_id = $1 AND serie = $2 AND cliente_id = $3 AND devuelta_en IS NULL", [it.producto_id, it.serie, a.cliente_id]);
      }

      /** Ajuste de cuenta por un monto: con contrato se reparte entre sus facturas (de la más vieja a la más nueva); sin él, a la factura del acta si cabe */
      const ajustar = async (monto: Decimal, nota: string): Promise<string[]> => {
        const partes: { ventaId: string | null; monto: Decimal }[] = [];
        if (plan) {
          let resta = monto;
          for (const f of await facturasContrato(c, plan)) {
            const toca = Decimal.min(resta, f.pendiente);
            if (toca.gt(0)) { partes.push({ ventaId: f.ventaId, monto: toca }); resta = resta.minus(toca); }
          }
          if (resta.gt(0)) partes.push({ ventaId: plan.venta_id, monto: resta }); // por redondeos, a la factura principal (cuenta para el contrato)
        } else {
          let ventaMov: string | null = null;
          if (a.venta_id) {
            const f = (await c.query<{ pendiente: string }>("SELECT pendiente FROM rpt_cxc_facturas WHERE cliente_id = $1 AND venta_id = $2", [a.cliente_id, a.venta_id])).rows[0];
            if (f && new Decimal(f.pendiente).gte(monto)) ventaMov = a.venta_id;
          }
          partes.push({ ventaId: ventaMov, monto });
        }
        const ids: string[] = [];
        for (const x of partes) {
          const mov = uuidv7();
          await c.query(
            `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, venta_id, usuario_id, notas, autorizado_por)
             VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$7,$6)`,
            [mov, a.sucursal_id, a.cliente_id, x.monto.neg().toFixed(2), x.ventaId, usuarioId, nota]);
          ids.push(mov);
        }
        await encolarFilas(c as PoolClient, "cxc_movimientos", ids);
        return ids;
      };
      const movs = await ajustar(valor, `Mercancía recuperada ${acta}: se descuenta de la deuda`);
      const resto = deuda.minus(valor);
      let perdida = new Decimal(0);
      if (plan && cierre === "RECUPERADO" && resto.gt(0)) {
        perdida = resto;
        await ajustar(perdida, `Pérdida por la recuperación ${acta}: se cierra el contrato ${codigoContrato(plan.numero)} y no se cobra el resto`);
      }
      const contratoCerrado = !!plan && (cierre === "RECUPERADO" || resto.lte(0));
      if (plan && contratoCerrado) await c.query(
        "UPDATE cxc_planes SET estado = 'RECUPERADO', cerrado_en = now(), notas = COALESCE(notas || ' · ', '') || $2 WHERE id = $1",
        [plan.id, `Cerrado con la recuperación ${acta}${perdida.gt(0) ? ` (pérdida RD$ ${perdida.toFixed(2)})` : ""}`]);
      const despues = saldo.minus(valor).minus(perdida);
      await c.query(
        `UPDATE recuperaciones SET estado = 'APLICADA', saldo_antes = $2, saldo_despues = $3, ajuste_id = $4, aplicada_por = $5, aplicada_en = now(),
                cierre = $6, deuda_contrato = $7, perdida = $8 WHERE id = $1`,
        [id, saldo.toFixed(2), despues.toFixed(2), movs[0], usuarioId, cierre, plan ? deuda.toFixed(2) : null, perdida.toFixed(2)]);
      await c.query(
        `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
         VALUES ($1,$2,$3,$3,'cxc.recuperacion','recuperacion',$4,$5)`,
        [uuidv7(), a.sucursal_id, usuarioId, id, JSON.stringify({ acta, valor: valor.toFixed(2), deudaContrato: plan ? deuda.toFixed(2) : null, cierre, perdida: perdida.toFixed(2),
          saldoAntes: saldo.toFixed(2), saldoDespues: despues.toFixed(2), articulos: items.length })]);
      return { acta, saldoAntes: saldo.toFixed(2), saldoDespues: despues.toFixed(2), deudaContrato: plan ? deuda.toFixed(2) : null,
        restaContrato: plan && !contratoCerrado ? resto.toFixed(2) : "0.00", perdida: perdida.toFixed(2), contratoCerrado, planSaldado: contratoCerrado };
    });
  });

  // ------------------------------------------------------------------------------------------------ Mercancía recuperada
  app.get("/central/cxc/recuperada", async (req) => {
    const r = await pool.query(
      `SELECT i.id, i.descripcion, i.serie, i.cantidad::text, i.estado_fisico AS "estadoFisico", i.valoracion::text, i.costo_reparacion::text AS "costoReparacion",
              i.precio_usado::text AS "precioUsado", i.garantia_meses AS "garantiaMeses", i.producto_usado_id AS "productoUsadoId", pu.sku AS "skuUsado",
              CASE WHEN i.proceso = 'VENDIDA' OR (i.producto_usado_id IS NOT NULL AND EXISTS (SELECT 1 FROM kardex_movimientos k WHERE k.producto_id = i.producto_usado_id AND k.tipo = 'VENTA')) THEN 'VENDIDA' ELSE i.proceso END AS proceso, i.nota, 'RM-' || lpad(r.numero::text, 6, '0') AS acta, to_char(r.fecha_recogida,'YYYY-MM-DD') AS "fechaRecogida",
              cl.nombre AS cliente, s.nombre AS sucursal
         FROM recuperacion_items i JOIN recuperaciones r ON r.id = i.recuperacion_id JOIN clientes cl ON cl.id = r.cliente_id JOIN sucursales s ON s.id = r.sucursal_id
         LEFT JOIN productos pu ON pu.id = i.producto_usado_id
        WHERE r.estado = 'APLICADA' AND s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[]))
        ORDER BY (i.proceso = 'VENDIDA'), r.aplicada_en DESC, i.descripcion LIMIT 500`, [empresaDe(req), sucursalesDe(req)]);
    return r.rows;
  });
  /**
   * Cambiar un artículo recuperado. Al pasarlo a «Lista» se publica como producto USADO: sale de «Recuperada», entra al piso de venta
   * con su precio de usado y garantía reducida, y se factura como cualquier artículo (con su serie).
   */
  app.put("/central/cxc/recuperada/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      proceso: z.enum(["EN_REVISION", "EN_REPARACION", "LISTA"]).optional(), estadoFisico: z.enum(["BUENO", "REGULAR", "DANADO"]).optional(),
      costoReparacion: monto.optional(), precioUsado: monto.nullable().optional(), garantiaMeses: z.number().int().min(0).max(60).optional(), nota: z.string().trim().max(200).optional(),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const usuarioId = usuarioDe(req);
    return enTransaccion(async (c) => {
      const it = (await c.query<{ id: string; recuperacion_id: string; producto_id: string; descripcion: string; serie: string | null; cantidad: string; valoracion: string; costo_reparacion: string;
        precio_usado: string | null; proceso: string; producto_usado_id: string | null; sucursal_id: string; numero: string; garantia_meses: number }>(
        `SELECT i.id, i.recuperacion_id, i.producto_id, i.descripcion, i.serie, i.cantidad::text, i.valoracion::text, i.costo_reparacion::text, i.precio_usado::text, i.proceso, i.producto_usado_id,
                r.sucursal_id, r.numero::text, i.garantia_meses
           FROM recuperacion_items i JOIN recuperaciones r ON r.id = i.recuperacion_id JOIN sucursales s ON s.id = r.sucursal_id
          WHERE i.id = $1 AND s.empresa_id = $2 AND r.estado = 'APLICADA' FOR UPDATE OF i`, [id, empresaId])).rows[0];
      if (!it) throw new ErrorNegocio("El artículo no existe", 404);
      const vendida = it.proceso === "VENDIDA" || (it.producto_usado_id && (await c.query("SELECT 1 FROM kardex_movimientos WHERE producto_id = $1 AND tipo = 'VENTA' LIMIT 1", [it.producto_usado_id])).rowCount);
      if (vendida) throw new ErrorNegocio("Ese artículo ya se vendió", 409);
      const precio = b.precioUsado === undefined ? it.precio_usado : b.precioUsado;
      const repar = b.costoReparacion ?? it.costo_reparacion;
      const garantia = b.garantiaMeses ?? it.garantia_meses;
      const proceso = b.proceso ?? it.proceso;
      if (it.producto_usado_id && b.proceso && b.proceso !== "LISTA") throw new ErrorNegocio("Ya está en el piso de venta: no se puede regresar a revisión. Si no se va a vender, ajuste su existencia en inventario.", 409);
      let productoUsadoId = it.producto_usado_id;
      if (proceso === "LISTA" && !productoUsadoId) {
        if (!precio || Number(precio) <= 0) throw new ErrorNegocio("Para marcarla lista ponga el precio de usado");
        productoUsadoId = uuidv7();
        const sku = `USADO-${it.id.slice(-8).toUpperCase()}`;
        const nombre = `${it.descripcion} (USADO)${it.serie ? ` · ${it.serie}` : ""}`.slice(0, 200);
        const ins = await c.query(
          `INSERT INTO productos (id, empresa_id, categoria_id, sku, nombre, unidad_base, controla_stock, impuesto_id, isc_id, precio_incluye_impuesto, tipo, nombre_corto, marca,
                                  permite_sin_existencia, usa_series, garantia_meses)
           SELECT $1, empresa_id, categoria_id, $2, $3, unidad_base, true, impuesto_id, isc_id, precio_incluye_impuesto, 'INVENTARIABLE', LEFT($3, 32), marca, false, (SELECT $6::text IS NOT NULL), $5
             FROM productos WHERE id = $4 AND empresa_id = $7`,
          [productoUsadoId, sku, nombre, it.producto_id, garantia, it.serie, empresaId]);
        if (!ins.rowCount) throw new ErrorNegocio("El producto original ya no existe", 404);
        const presId = uuidv7();
        await c.query("INSERT INTO presentaciones (id, producto_id, nombre, factor, es_principal) VALUES ($1,$2,'Unidad',1,true)", [presId, productoUsadoId]);
        await c.query(
          "INSERT INTO precios (id, lista_precio_id, presentacion_id, sucursal_id, precio) SELECT gen_random_uuid(), l.id, $1, NULL, $2 FROM listas_precio l WHERE l.empresa_id = $3",
          [presId, precio, empresaId]);
        // La mercancía sale de «Recuperada» y entra al piso de venta con su costo (lo reconocido al cliente más la reparación)
        const costo = new Decimal(it.valoracion).plus(repar).div(it.cantidad).toDecimalPlaces(4);
        const rec = await almacenRecuperada(c, it.sucursal_id);
        const piso = (await c.query<{ id: string }>("SELECT id FROM almacenes WHERE sucursal_id = $1 AND es_principal ORDER BY nombre LIMIT 1", [it.sucursal_id])).rows[0]?.id;
        if (!piso) throw new ErrorNegocio("La sucursal no tiene almacén principal");
        const doc = `Reventa como USADO · acta RM-${it.numero.padStart(6, "0")}`;
        await c.query(
          `INSERT INTO kardex_movimientos (id, sucursal_id, almacen_id, producto_id, tipo, cantidad, costo_unitario, documento_tipo, documento_id, motivo, usuario_id)
           VALUES ($1,$2,$3,$4,'AJUSTE_SALIDA',$5,0,'recuperacion',$6,$7,$8)`,
          [uuidv7(), it.sucursal_id, rec, it.producto_id, new Decimal(it.cantidad).neg().toFixed(3), it.recuperacion_id, doc, usuarioId]);
        await c.query(
          `INSERT INTO kardex_movimientos (id, sucursal_id, almacen_id, producto_id, tipo, cantidad, costo_unitario, documento_tipo, documento_id, motivo, usuario_id)
           VALUES ($1,$2,$3,$4,'AJUSTE_ENTRADA',$5,$6,'recuperacion',$7,$8,$9)`,
          [uuidv7(), it.sucursal_id, piso, productoUsadoId, it.cantidad, costo.toFixed(4), it.recuperacion_id, doc, usuarioId]);
      } else if (productoUsadoId && b.precioUsado && Number(b.precioUsado) > 0) {
        // Ya publicado: cambiar el precio de usado actualiza el precio de venta
        await c.query("UPDATE precios SET precio = $2 WHERE presentacion_id IN (SELECT id FROM presentaciones WHERE producto_id = $1)", [productoUsadoId, b.precioUsado]);
      }
      await c.query(
        `UPDATE recuperacion_items SET proceso = $2, estado_fisico = COALESCE($3, estado_fisico), costo_reparacion = $4, precio_usado = $5, garantia_meses = $6, nota = COALESCE($7, nota), producto_usado_id = $8 WHERE id = $1`,
        [id, proceso, b.estadoFisico ?? null, repar, precio ?? null, garantia, b.nota ?? null, productoUsadoId]);
      return { ok: true, publicado: !!productoUsadoId && !it.producto_usado_id };
    });
  });
}

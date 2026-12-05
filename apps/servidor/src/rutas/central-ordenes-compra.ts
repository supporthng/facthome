import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { apartadoDe } from "./ventas.js";

/**
 * Órdenes de compra a proveedores (mueblería): lo que se le pide al proveedor, con la fecha en que se espera.
 * Estados: BORRADOR → ENVIADA → PARCIAL → RECIBIDA (o CANCELADA). La orden NO mueve inventario ni costos: la mercancía entra por
 * Compras (la factura del proveedor, como siempre) y esa compra se VINCULA a la orden para ir marcando lo recibido.
 * Es operación de la sucursal (no se sincroniza). Crear y cambiar piden el permiso «admin.compras» (leer basta con la sesión, como Compras).
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const cant = z.string().regex(/^\d+(\.\d{1,3})?$/, "Cantidad inválida").refine((v) => Number(v) > 0, "La cantidad debe ser mayor que cero");
const costo = z.string().regex(/^\d+(\.\d{1,4})?$/, "Costo inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

const OrdenZ = z.object({
  sucursalId: uuid,
  proveedorId: uuid,
  fechaEstimada: fechaZ.nullable().default(null),
  notas: z.string().trim().max(500).nullable().default(null),
  items: z.array(z.object({ presentacionId: uuid, cantidad: cant, costoEstimado: costo.default("0") })).min(1, "Agregue al menos una pieza").max(200),
}).refine((o) => new Set(o.items.map((i) => i.presentacionId)).size === o.items.length, "Una pieza aparece repetida: sume las cantidades en una sola línea");

export async function rutasCentralOrdenesCompra(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);

  const sucursalPermitida = async (req: { headers: Record<string, unknown> }, sucursalId: string) => {
    if (!(await pool.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2 AND activo", [sucursalId, empresaDe(req)])).rowCount) throw new ErrorNegocio("Sucursal no encontrada");
    const permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(sucursalId)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
  };
  const cargar = async (req: { headers: Record<string, unknown> }, id: string) => {
    const o = (await pool.query<{ id: string; sucursal_id: string; proveedor_id: string; estado: string }>(
      "SELECT id, sucursal_id, proveedor_id, estado FROM ordenes_compra WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req)])).rows[0];
    if (!o) throw new ErrorNegocio("Orden de compra no encontrada", 404);
    await sucursalPermitida(req, o.sucursal_id);
    return o;
  };
  /** Solo piezas con inventario se compran (igual que en Compras) */
  const revisarPiezas = async (empresaId: string, ids: string[]) => {
    const r = await pool.query<{ id: string; tipo: string; nombre: string }>(
      `SELECT pr.id, p.tipo, p.nombre FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE pr.id = ANY($1::uuid[]) AND p.empresa_id = $2`, [ids, empresaId]);
    if (r.rowCount !== ids.length) throw new ErrorNegocio("Una de las piezas no existe");
    const mal = r.rows.find((x) => x.tipo !== "INVENTARIABLE");
    if (mal) throw new ErrorNegocio(`${mal.nombre} no lleva inventario; no se compra`);
  };

  app.get("/central/ordenes-compra", async (req) => {
    const f = z.object({ estado: z.enum(["BORRADOR", "ENVIADA", "PARCIAL", "RECIBIDA", "CANCELADA", "ABIERTAS"]).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT o.id, o.numero, o.sucursal_id AS "sucursalId", s.nombre AS sucursal, pv.nombre AS proveedor, o.estado,
              to_char(o.fecha_pedido,'YYYY-MM-DD') AS "fechaPedido", to_char(o.fecha_estimada,'YYYY-MM-DD') AS "fechaEstimada",
              (o.estado IN ('ENVIADA','PARCIAL') AND o.fecha_estimada IS NOT NULL AND o.fecha_estimada < $4::date) AS atrasada,
              COALESCE((SELECT SUM(i.cantidad * i.costo_estimado) FROM ordenes_compra_items i WHERE i.orden_id = o.id), 0)::numeric(14,2) AS total,
              (SELECT COUNT(*) FROM ordenes_compra_items i WHERE i.orden_id = o.id AND i.recibido < i.cantidad)::int AS pendientes
         FROM ordenes_compra o JOIN sucursales s ON s.id = o.sucursal_id JOIN proveedores pv ON pv.id = o.proveedor_id
        WHERE o.empresa_id = $1 AND ($3::uuid[] IS NULL OR o.sucursal_id = ANY($3))
          AND ($2::text IS NULL OR ($2 = 'ABIERTAS' AND o.estado IN ('BORRADOR','ENVIADA','PARCIAL')) OR o.estado = $2)
        ORDER BY (o.estado IN ('BORRADOR','ENVIADA','PARCIAL')) DESC, o.fecha_estimada NULLS LAST, o.creado_en DESC LIMIT 300`,
      [empresaDe(req), f.estado ?? null, sucursalesDe(req) ?? null, hoyRD()]);
    return r.rows.map((x: { numero: string }) => ({ ...x, codigo: `OC-${String(x.numero).padStart(4, "0")}` }));
  });

  /**
   * Lo que falta pedir para los clientes: piezas de apartados activos que no alcanzan con la existencia ni con lo ya pedido en órdenes abiertas.
   * (Un apartado de una pieza sin existencia es un pedido especial: el producto tiene activo «Permitir facturar sin existencia».)
   * Solo lee: no cambia apartados, inventario ni órdenes.
   */
  app.get("/central/ordenes-compra/por-pedir", async (req) => {
    const q = z.object({ sucursalId: uuid, excluirOrden: uuid.optional() }).parse(req.query);
    await sucursalPermitida(req, q.sucursalId);
    const r = await pool.query(
      `WITH dem AS (
         SELECT pr.producto_id, SUM((it->>'cantidad')::numeric * pr.factor) AS base
           FROM apartados a CROSS JOIN LATERAL jsonb_array_elements(a.items) it
           JOIN presentaciones pr ON pr.id = (it->>'presentacionId')::uuid
          WHERE a.sucursal_id = $1 AND a.estado = 'ACTIVO' GROUP BY pr.producto_id),
       stock AS (
         SELECT x.producto_id, SUM(x.cantidad) AS cant FROM existencias x JOIN almacenes al ON al.id = x.almacen_id WHERE al.sucursal_id = $1 GROUP BY x.producto_id),
       pedido AS (
         SELECT pr.producto_id, SUM((i.cantidad - i.recibido) * pr.factor) AS base
           FROM ordenes_compra o JOIN ordenes_compra_items i ON i.orden_id = o.id JOIN presentaciones pr ON pr.id = i.presentacion_id
          WHERE o.sucursal_id = $1 AND o.estado IN ('BORRADOR','ENVIADA','PARCIAL') AND i.recibido < i.cantidad AND ($3::uuid IS NULL OR o.id <> $3::uuid)
          GROUP BY pr.producto_id)
       SELECT pp.id AS "presentacionId",
              p.nombre || CASE WHEN pp.nombre <> 'Unidad' THEN ' · ' || pp.nombre ELSE '' END AS descripcion,
              CEIL((d.base - COALESCE(s.cant, 0) - COALESCE(o.base, 0)) / pp.factor)::float AS faltante
         FROM dem d JOIN productos p ON p.id = d.producto_id AND p.empresa_id = $2 AND p.tipo = 'INVENTARIABLE'
         JOIN LATERAL (SELECT x.id, x.nombre, x.factor FROM presentaciones x WHERE x.producto_id = p.id ORDER BY x.es_principal DESC, x.factor LIMIT 1) pp ON TRUE
         LEFT JOIN stock s ON s.producto_id = d.producto_id LEFT JOIN pedido o ON o.producto_id = d.producto_id
        WHERE d.base - COALESCE(s.cant, 0) - COALESCE(o.base, 0) > 0
        ORDER BY p.nombre`,
      [q.sucursalId, empresaDe(req), q.excluirOrden ?? null]);
    return r.rows;
  });

  /**
   * ¿Cuándo se puede entregar? Por pieza: «EXISTENCIA» si alcanza con lo disponible (existencia menos lo apartado), «EN_CAMINO» con la fecha
   * estimada de la orden abierta con que alcanzaría, o «SIN_PEDIR» si ni con lo que viene en órdenes abiertas alcanza.
   * `items` = presentacionId:cantidad separados por coma. Solo lee.
   */
  app.get("/central/ordenes-compra/disponibilidad", async (req) => {
    const q = z.object({ sucursalId: uuid, items: z.string().max(3000) }).parse(req.query);
    await sucursalPermitida(req, q.sucursalId);
    const pedidos = q.items.split(",").slice(0, 50).map((s) => s.split(":")).filter((p) => p.length === 2)
      .map(([id, c]) => ({ presentacionId: uuid.parse(id), cantidad: Number(c) })).filter((x) => x.cantidad > 0);
    if (!pedidos.length) return [];
    const info = await pool.query<{ presentacionId: string; productoId: string; factor: number; tipo: string; existencia: number }>(
      `SELECT pr.id AS "presentacionId", p.id AS "productoId", pr.factor::float AS factor, p.tipo,
              COALESCE((SELECT SUM(x.cantidad) FROM existencias x JOIN almacenes a ON a.id = x.almacen_id WHERE x.producto_id = p.id AND a.sucursal_id = $2), 0)::float AS existencia
         FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE pr.id = ANY($1::uuid[]) AND p.empresa_id = $3`,
      [pedidos.map((p) => p.presentacionId), q.sucursalId, empresaDe(req)]);
    const porPres = new Map(info.rows.map((x) => [x.presentacionId, x]));
    const productos = [...new Set(info.rows.map((x) => x.productoId))];
    const venidas = await pool.query<{ productoId: string; base: number; fecha: string | null; numero: string }>(
      `SELECT pr.producto_id AS "productoId", ((i.cantidad - i.recibido) * pr.factor)::float AS base, to_char(o.fecha_estimada,'YYYY-MM-DD') AS fecha, o.numero
         FROM ordenes_compra o JOIN ordenes_compra_items i ON i.orden_id = o.id JOIN presentaciones pr ON pr.id = i.presentacion_id
        WHERE o.sucursal_id = $1 AND o.estado IN ('ENVIADA','PARCIAL') AND i.recibido < i.cantidad AND pr.producto_id = ANY($2::uuid[])
        ORDER BY o.fecha_estimada NULLS LAST, o.numero`, [q.sucursalId, productos]);
    const reservado = new Map<string, number>();
    for (const pid of productos) reservado.set(pid, (await apartadoDe(pool, q.sucursalId, pid)).toNumber());
    const usado = new Map<string, number>(); // varias líneas del mismo producto comparten lo disponible
    return pedidos.map((p) => {
      const i = porPres.get(p.presentacionId);
      if (!i || i.tipo !== "INVENTARIABLE") return { presentacionId: p.presentacionId, estado: "EXISTENCIA" as const, fecha: null, orden: null, faltante: 0 };
      const necesita = p.cantidad * i.factor + (usado.get(i.productoId) ?? 0);
      usado.set(i.productoId, necesita);
      const libre = Math.max(0, i.existencia - (reservado.get(i.productoId) ?? 0));
      if (libre >= necesita) return { presentacionId: p.presentacionId, estado: "EXISTENCIA" as const, fecha: null, orden: null, faltante: 0 };
      let acumulado = libre;
      for (const v of venidas.rows.filter((x) => x.productoId === i.productoId)) {
        acumulado += v.base;
        if (acumulado >= necesita) return { presentacionId: p.presentacionId, estado: "EN_CAMINO" as const, fecha: v.fecha, orden: `OC-${String(v.numero).padStart(4, "0")}`, faltante: 0 };
      }
      return { presentacionId: p.presentacionId, estado: "SIN_PEDIR" as const, fecha: null, orden: null, faltante: Math.ceil((necesita - acumulado) / i.factor) };
    });
  });

  app.get("/central/ordenes-compra/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const o = await cargar(req, id);
    const cab = (await pool.query(
      `SELECT o.id, o.numero, o.sucursal_id AS "sucursalId", o.proveedor_id AS "proveedorId", pv.nombre AS proveedor, o.estado, o.notas,
              to_char(o.fecha_pedido,'YYYY-MM-DD') AS "fechaPedido", to_char(o.fecha_estimada,'YYYY-MM-DD') AS "fechaEstimada"
         FROM ordenes_compra o JOIN proveedores pv ON pv.id = o.proveedor_id WHERE o.id = $1`, [o.id])).rows[0];
    const items = await pool.query(
      `SELECT i.presentacion_id AS "presentacionId", p.nombre || CASE WHEN pr.nombre <> 'Unidad' THEN ' · ' || pr.nombre ELSE '' END AS descripcion,
              i.cantidad::float AS cantidad, i.costo_estimado::float AS "costoEstimado", i.recibido::float AS recibido
         FROM ordenes_compra_items i JOIN presentaciones pr ON pr.id = i.presentacion_id JOIN productos p ON p.id = pr.producto_id
        WHERE i.orden_id = $1 ORDER BY i.linea`, [o.id]);
    const compras = await pool.query(
      `SELECT c.id, c.numero_factura AS "numeroFactura", to_char(c.fecha_factura,'YYYY-MM-DD') AS fecha, c.total::float AS total
         FROM ordenes_compra_compras oc JOIN compras c ON c.id = oc.compra_id WHERE oc.orden_id = $1 ORDER BY oc.creado_en`, [o.id]);
    return { ...cab, codigo: `OC-${String(cab.numero).padStart(4, "0")}`, items: items.rows, compras: compras.rows };
  });

  app.post("/central/ordenes-compra", async (req, rep) => {
    const b = OrdenZ.parse(req.body);
    const empresaId = empresaDe(req);
    await sucursalPermitida(req, b.sucursalId);
    if (!(await pool.query("SELECT 1 FROM proveedores WHERE id = $1 AND empresa_id = $2", [b.proveedorId, empresaId])).rowCount) throw new ErrorNegocio("Proveedor no encontrado");
    await revisarPiezas(empresaId, b.items.map((i) => i.presentacionId));
    const id = uuidv7();
    await enTransaccion(async (c) => {
      const numero = (await c.query<{ n: string }>("SELECT COALESCE(MAX(numero),0)+1 AS n FROM ordenes_compra WHERE sucursal_id = $1", [b.sucursalId])).rows[0]!.n;
      await c.query(
        `INSERT INTO ordenes_compra (id, empresa_id, sucursal_id, numero, proveedor_id, fecha_pedido, fecha_estimada, notas, creado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, empresaId, b.sucursalId, numero, b.proveedorId, hoyRD(), b.fechaEstimada, b.notas, usuarioDe(req)]);
      for (const [n, it] of b.items.entries())
        await c.query("INSERT INTO ordenes_compra_items (id, orden_id, linea, presentacion_id, cantidad, costo_estimado) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), id, n + 1, it.presentacionId, it.cantidad, it.costoEstimado]);
    });
    rep.code(201);
    return { id };
  });

  /** Cambiar fecha y notas mientras la orden esté abierta; las piezas solo en borrador. */
  app.put("/central/ordenes-compra/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const o = await cargar(req, id);
    if (["RECIBIDA", "CANCELADA"].includes(o.estado)) throw new ErrorNegocio("La orden ya está cerrada");
    const b = OrdenZ.parse(req.body);
    if (b.proveedorId !== o.proveedor_id && o.estado !== "BORRADOR") throw new ErrorNegocio("El proveedor solo se cambia en borrador");
    await enTransaccion(async (c) => {
      await c.query("UPDATE ordenes_compra SET fecha_estimada = $2, notas = $3, proveedor_id = $4 WHERE id = $1", [id, b.fechaEstimada, b.notas, b.proveedorId]);
      if (o.estado === "BORRADOR") {
        await revisarPiezas(empresaDe(req), b.items.map((i) => i.presentacionId));
        await c.query("DELETE FROM ordenes_compra_items WHERE orden_id = $1", [id]);
        for (const [n, it] of b.items.entries())
          await c.query("INSERT INTO ordenes_compra_items (id, orden_id, linea, presentacion_id, cantidad, costo_estimado) VALUES ($1,$2,$3,$4,$5,$6)", [uuidv7(), id, n + 1, it.presentacionId, it.cantidad, it.costoEstimado]);
      }
    });
    return { ok: true };
  });

  app.post("/central/ordenes-compra/:id/estado", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { estado } = z.object({ estado: z.enum(["ENVIADA", "CANCELADA"]) }).parse(req.body);
    const o = await cargar(req, id);
    if (estado === "ENVIADA" && o.estado !== "BORRADOR") throw new ErrorNegocio("Solo un borrador se marca como enviado");
    if (estado === "CANCELADA" && !["BORRADOR", "ENVIADA", "PARCIAL"].includes(o.estado)) throw new ErrorNegocio("La orden ya está cerrada");
    await pool.query("UPDATE ordenes_compra SET estado = $2 WHERE id = $1", [id, estado]);
    return { ok: true };
  });

  /** Vincula una compra ya registrada (factura del proveedor) y suma lo recibido pieza por pieza. */
  app.post("/central/ordenes-compra/:id/recibir", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { compraId } = z.object({ compraId: uuid }).parse(req.body);
    const o = await cargar(req, id);
    if (!["ENVIADA", "PARCIAL"].includes(o.estado)) throw new ErrorNegocio("Solo se recibe una orden enviada o parcial");
    const compra = (await pool.query<{ proveedor_id: string }>(
      "SELECT c.proveedor_id FROM compras c JOIN sucursales s ON s.id = c.sucursal_id WHERE c.id = $1 AND s.empresa_id = $2", [compraId, empresaDe(req)])).rows[0];
    if (!compra) throw new ErrorNegocio("Compra no encontrada", 404);
    if (compra.proveedor_id !== o.proveedor_id) throw new ErrorNegocio("La compra es de otro proveedor");
    const estado = await enTransaccion(async (c) => {
      if ((await c.query("SELECT 1 FROM ordenes_compra_compras WHERE compra_id = $1", [compraId])).rowCount) throw new ErrorNegocio("Esa compra ya está vinculada a una orden", 409);
      await c.query("INSERT INTO ordenes_compra_compras (orden_id, compra_id) VALUES ($1,$2)", [id, compraId]);
      await c.query(
        `UPDATE ordenes_compra_items i SET recibido = i.recibido + x.cant
           FROM (SELECT presentacion_id, SUM(cantidad) AS cant FROM compra_items WHERE compra_id = $2 GROUP BY presentacion_id) x
          WHERE i.orden_id = $1 AND i.presentacion_id = x.presentacion_id`, [id, compraId]);
      const t = (await c.query<{ todo: boolean; algo: boolean }>(
        "SELECT bool_and(recibido >= cantidad) AS todo, bool_or(recibido > 0) AS algo FROM ordenes_compra_items WHERE orden_id = $1", [id])).rows[0]!;
      const nuevo = t.todo ? "RECIBIDA" : t.algo ? "PARCIAL" : o.estado;
      await c.query("UPDATE ordenes_compra SET estado = $2 WHERE id = $1", [id, nuevo]);
      return nuevo;
    });
    return { estado };
  });
}

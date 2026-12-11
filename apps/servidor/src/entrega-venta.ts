import { z } from "zod";
import { Decimal } from "decimal.js";
import type { PoolClient } from "pg";
import { uuidv7 } from "@facthome/compartido";
import { ErrorNegocio } from "./db.js";

/**
 * Entrega a domicilio pedida en la misma venta: al facturar (aquí o en la caja) queda programada en Entregas
 * con todos los artículos de la factura que se llevan (los servicios, como el flete o el armado, no van).
 * Luego, en Entregas, se le asigna el chofer y se cambia la fecha o lo que haga falta.
 */
export const EntregaVentaSchema = z.object({
  fechaProgramada: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha de entrega inválida"),
  franja: z.enum(["MANANA", "TARDE", "DIA"]).default("DIA"),
  direccion: z.string().trim().min(5, "Escriba la dirección de entrega").max(300),
  referencia: z.string().trim().max(200).optional(),
  telefono: z.string().trim().max(30).optional(),
  instrucciones: z.string().trim().max(500).optional(),
});
export type EntregaVenta = z.infer<typeof EntregaVentaSchema>;

const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
export function validarEntregaVenta(e: EntregaVenta | undefined | null) {
  if (e && e.fechaProgramada < hoyRD()) throw new ErrorNegocio("La fecha de entrega no puede estar en el pasado");
}

/** Programa la entrega de la factura recién hecha. Devuelve el número de la entrega, o null si no hay nada que llevar. */
export async function programarEntregaDeVenta(c: Pick<PoolClient, "query">, ventaId: string, e: EntregaVenta, usuarioId: string | null): Promise<string | null> {
  const v = (await c.query<{ sucursal_id: string; cliente_id: string | null }>("SELECT sucursal_id, cliente_id FROM ventas WHERE id = $1", [ventaId])).rows[0];
  if (!v) return null;
  const lineas = (await c.query<{ id: string; descripcion: string; cantidad: string; series: string[] }>(
    `SELECT i.id, i.descripcion, i.cantidad::text,
            COALESCE((SELECT array_agg(s.serie ORDER BY s.serie) FROM series_producto s WHERE s.venta_item_id = i.id AND s.devuelta_en IS NULL), '{}') AS series
       FROM venta_items i JOIN presentaciones pr ON pr.id = i.presentacion_id JOIN productos p ON p.id = pr.producto_id
      WHERE i.venta_id = $1 AND p.tipo <> 'SERVICIO' ORDER BY i.linea`, [ventaId])).rows.filter((l) => new Decimal(l.cantidad).gt(0));
  if (!lineas.length) return null;
  await c.query("SELECT pg_advisory_xact_lock(hashtext('entrega:' || $1))", [v.sucursal_id]);
  const id = uuidv7();
  const numero = (await c.query<{ numero: string }>(
    `INSERT INTO entregas (id, sucursal_id, numero, venta_id, cliente_id, fecha_programada, franja, direccion, referencia, telefono, instrucciones, creada_por, orden)
     VALUES ($1,$2,(SELECT COALESCE(MAX(numero),0)+1 FROM entregas WHERE sucursal_id = $2),$3,$4,$5,$6,$7,$8,$9,$10,$11,
             (SELECT COALESCE(MAX(orden),0)+1 FROM entregas WHERE sucursal_id = $2 AND fecha_programada = $5 AND estado <> 'CANCELADA')) RETURNING numero::text`,
    [id, v.sucursal_id, ventaId, v.cliente_id, e.fechaProgramada, e.franja, e.direccion, e.referencia || null, e.telefono || null, e.instrucciones || null, usuarioId])).rows[0].numero;
  for (const l of lineas) {
    await c.query("INSERT INTO entrega_items (id, entrega_id, venta_item_id, descripcion, cantidad, series) VALUES ($1,$2,$3,$4,$5,$6)",
      [uuidv7(), id, l.id, l.descripcion, new Decimal(l.cantidad).toFixed(3), l.series]);
  }
  return numero;
}

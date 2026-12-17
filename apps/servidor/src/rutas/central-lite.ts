import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool } from "../db.js";
import { codigoContrato, estadoContrato, type ContratoBase } from "./contrato.js";

/**
 * Inicio de FactHome Lite (plan Básico): lo que mueve a la mueblería pequeña en un día.
 *  · Ventas de hoy (y cuántas fueron financiadas), cuotas y abonos cobrados hoy, cartera atrasada.
 *  · Requiere atención: contratos con cuotas vencidas, cuotas que vencen hoy, entregas de mañana y productos bajo el mínimo.
 * (Permiso: admin.reportes, en sesion.ts.)
 */
const uuid = z.string().uuid();
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const HOY = "(now() AT TIME ZONE 'America/Santo_Domingo')::date";

export async function rutasCentralLite(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  app.get("/central/lite/inicio", async (req) => {
    const e = empresaDe(req);
    const hoy = hoyRD();
    const [ventas, financiadas, cobros, entregas, bajos, contratos] = await Promise.all([
      pool.query<{ total: string; facturas: number }>(
        `SELECT COALESCE(SUM(v.venta_total), 0)::text AS total, COALESCE(SUM(v.transacciones), 0)::int AS facturas
           FROM rpt_ventas_sucursal v JOIN sucursales s ON s.id = v.sucursal_id WHERE s.empresa_id = $1 AND v.fecha = ${HOY}`, [e]),
      pool.query<{ n: number }>(
        `SELECT COUNT(*)::int AS n FROM cxc_planes WHERE empresa_id = $1 AND (creado_en AT TIME ZONE 'America/Santo_Domingo')::date = ${HOY}`, [e]),
      pool.query<{ total: string; recibos: number }>(
        `SELECT COALESCE(SUM(r.monto), 0)::text AS total, COUNT(*)::int AS recibos
           FROM recibos_ingreso r JOIN sucursales s ON s.id = r.sucursal_id
          WHERE s.empresa_id = $1 AND (r.creado_en AT TIME ZONE 'America/Santo_Domingo')::date = ${HOY}`, [e]),
      pool.query<{ cliente: string; franja: string; articulos: string | null }>(
        `SELECT COALESCE(cl.nombre, 'Cliente') AS cliente, en.franja,
                (SELECT string_agg(i.descripcion, ', ' ORDER BY i.descripcion) FROM entrega_items i WHERE i.entrega_id = en.id) AS articulos
           FROM entregas en JOIN sucursales s ON s.id = en.sucursal_id LEFT JOIN clientes cl ON cl.id = en.cliente_id
          WHERE s.empresa_id = $1 AND en.fecha_programada = ${HOY} + 1 AND en.estado NOT IN ('CANCELADA', 'ENTREGADA')
          ORDER BY en.orden, en.numero LIMIT 50`, [e]),
      pool.query<{ nombre: string; existencia: string; minimo: string }>(
        `SELECT r.nombre, r.existencia::text, r.minimo::text FROM rpt_reposicion r JOIN sucursales s ON s.id = r.sucursal_id
          WHERE s.empresa_id = $1 AND r.minimo IS NOT NULL AND r.minimo > 0 AND r.existencia <= r.minimo
          ORDER BY r.existencia, r.nombre LIMIT 5`, [e]),
      pool.query<ContratoBase & { numero: number; cliente: string; telefono: string | null; cuotas: number }>(
        `SELECT p.id, p.numero, p.cliente_id, p.venta_id, p.creado_en, p.mora_pct::text, p.dias_gracia, p.estado, p.total::text, p.cuotas,
                cl.nombre AS cliente, cl.telefono
           FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id WHERE p.empresa_id = $1 AND p.estado = 'ACTIVO'`, [e]),
    ]);

    // Cartera: lo vencido de cada contrato activo y lo que vence hoy
    let atrasado = new Decimal(0), venceHoy = new Decimal(0), cuotasHoy = 0, conAtraso = 0;
    const atrasados: { contratoId: string; contrato: string; cliente: string; telefono: string | null; cuota: number; de: number; debe: string; dias: number }[] = [];
    for (const p of contratos.rows) {
      const est = await estadoContrato(pool, p, hoy);
      const vencidas = est.calendario.filter((x) => x.vence < hoy && new Decimal(x.pendiente).gt(0));
      for (const c of est.calendario) if (c.vence === hoy && new Decimal(c.pendiente).gt(0)) { venceHoy = venceHoy.plus(c.pendiente); cuotasHoy++; }
      if (!vencidas.length) continue;
      conAtraso++;
      const debe = vencidas.reduce((a, x) => a.plus(x.pendiente).plus(x.moraPorCobrar), new Decimal(0));
      atrasado = atrasado.plus(debe);
      atrasados.push({
        contratoId: p.id, contrato: codigoContrato(p.numero), cliente: p.cliente, telefono: p.telefono,
        cuota: vencidas[0]!.numero, de: p.cuotas, debe: debe.toFixed(2), dias: vencidas.reduce((m, x) => Math.max(m, x.diasAtraso), 0),
      });
    }
    atrasados.sort((a, b) => b.dias - a.dias || Number(b.debe) - Number(a.debe));

    return {
      hoy,
      ventas: { total: ventas.rows[0]?.total ?? "0", facturas: ventas.rows[0]?.facturas ?? 0, financiadas: financiadas.rows[0]?.n ?? 0 },
      cobros: { total: cobros.rows[0]?.total ?? "0", recibos: cobros.rows[0]?.recibos ?? 0 },
      cartera: { contratos: contratos.rows.length, conAtraso, atrasado: atrasado.toFixed(2), venceHoy: venceHoy.toFixed(2), cuotasHoy },
      atrasados: atrasados.slice(0, 5),
      entregasManana: entregas.rows,
      bajoMinimo: bajos.rows,
    };
  });
}

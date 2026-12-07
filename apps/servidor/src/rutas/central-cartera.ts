import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool } from "../db.js";
import { codigoContrato, estadoContrato, type ContratoBase } from "./contrato.js";

/**
 * Cartera de contratos de financiamiento: lo que el dueño mira cada semana.
 *  · Resumen: contratos activos, lo que deben, cuánto está al día y cuánto atrasado (1-30, 31-60, 61-90 y más de 90 días), mora por cobrar.
 *  · Lo que se espera cobrar: las cuotas que faltan agrupadas por semana (8 semanas) y por mes (6 meses); lo vencido va aparte.
 *  · Movimiento de los últimos 30 días: contratos nuevos, pagados, refinanciados y cancelados.
 *  · La lista de contratos activos con su atraso y su próxima cuota.
 * (El permiso lo da el prefijo /central/cxc: admin.cxc.)
 */
const uuid = z.string().uuid();
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const sumarDias = (f: string, n: number) => new Date(Date.parse(f + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
/** Lunes de la semana de una fecha (las semanas van de lunes a domingo) */
const lunes = (f: string) => { const d = new Date(f + "T12:00:00Z"); return sumarDias(f, -((d.getUTCDay() + 6) % 7)); };

export async function rutasCentralCartera(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  app.get("/central/cxc/cartera-contratos", async (req) => {
    const empresaId = empresaDe(req);
    const hoy = hoyRD();
    const ps = (await pool.query<ContratoBase & { numero: number; nombre: string; cliente: string; telefono: string | null; factura: string | null; total: string; inicio: string }>(
      `SELECT p.id, p.numero, p.cliente_id, p.venta_id, p.creado_en, p.mora_pct::text, p.dias_gracia, p.estado, p.total::text, p.nombre,
              cl.nombre AS cliente, cl.telefono, COALESCE(d.encf, v.numero_documento) AS factura,
              to_char(p.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS inicio
         FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id
         LEFT JOIN ventas v ON v.id = p.venta_id LEFT JOIN ecf_documentos d ON d.venta_id = v.id
        WHERE p.empresa_id = $1 AND p.estado = 'ACTIVO' ORDER BY p.numero`, [empresaId])).rows;

    const semanas = Array.from({ length: 8 }, (_, i) => ({ desde: sumarDias(lunes(hoy), i * 7), monto: new Decimal(0), cuotas: 0 }));
    const meses = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(hoy + "T12:00:00Z"); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + i);
      return { mes: d.toISOString().slice(0, 7), monto: new Decimal(0), cuotas: 0 };
    });
    const tramos = { alDia: new Decimal(0), d30: new Decimal(0), d60: new Decimal(0), d90: new Decimal(0), dMas: new Decimal(0) };
    const cuenta = { alDia: 0, d30: 0, d60: 0, d90: 0, dMas: 0 };
    let pendiente = new Decimal(0), mora = new Decimal(0), vencido = new Decimal(0), masAdelante = new Decimal(0);
    const lista = [];
    for (const p of ps) {
      const e = await estadoContrato(pool, p, hoy);
      const vencidas = e.calendario.filter((x) => x.estado === "VENCIDA" || (x.estado === "PARCIAL" && x.vence < hoy));
      const dias = vencidas.reduce((m, x) => Math.max(m, x.diasAtraso), 0);
      const tramo = dias === 0 ? "alDia" : dias <= 30 ? "d30" : dias <= 60 ? "d60" : dias <= 90 ? "d90" : "dMas";
      tramos[tramo] = tramos[tramo].plus(e.pendiente);
      cuenta[tramo]++;
      pendiente = pendiente.plus(e.pendiente);
      mora = mora.plus(e.moraPorCobrar);
      for (const c of e.calendario) {
        const debe = new Decimal(c.pendiente);
        if (debe.lte(0)) continue;
        if (c.vence < hoy) { vencido = vencido.plus(debe); continue; }
        const s = semanas.find((x) => c.vence >= x.desde && c.vence < sumarDias(x.desde, 7));
        if (s) { s.monto = s.monto.plus(debe); s.cuotas++; }
        const m = meses.find((x) => c.vence.startsWith(x.mes));
        if (m) { m.monto = m.monto.plus(debe); m.cuotas++; } else masAdelante = masAdelante.plus(debe);
      }
      const proxima = e.calendario.find((x) => new Decimal(x.pendiente).gt(0) && x.vence >= hoy);
      lista.push({
        id: p.id, clienteId: p.cliente_id, contrato: codigoContrato(p.numero), plan: p.nombre, cliente: p.cliente, telefono: p.telefono, factura: p.factura,
        inicio: p.inicio, total: p.total, pagado: e.pagado, pendiente: e.pendiente, cuotasVencidas: vencidas.length, vencido: e.vencido, diasAtraso: dias,
        moraPorCobrar: e.moraPorCobrar, proxima: proxima ? { vence: proxima.vence, monto: proxima.pendiente } : null,
      });
    }
    const mov = (await pool.query<{ estado: string; n: number; monto: string }>(
      `SELECT 'NUEVO' AS estado, count(*)::int AS n, COALESCE(SUM(total),0)::text AS monto FROM cxc_planes
        WHERE empresa_id = $1 AND creado_en >= now() - interval '30 days'
       UNION ALL
       SELECT estado, count(*)::int, COALESCE(SUM(total),0)::text FROM cxc_planes
        WHERE empresa_id = $1 AND estado <> 'ACTIVO' AND cerrado_en >= now() - interval '30 days' GROUP BY estado`, [empresaId])).rows;
    const f = (d: Decimal) => d.toFixed(2);
    const empresa = (await pool.query<{ n: string }>("SELECT COALESCE(nombre_comercial, razon_social) AS n FROM empresas WHERE id = $1", [empresaId])).rows[0]?.n ?? "";
    return {
      hoy, empresa,
      resumen: {
        contratos: ps.length, pendiente: f(pendiente), moraPorCobrar: f(mora), vencido: f(vencido),
        tramos: Object.fromEntries(Object.entries(tramos).map(([k, v]) => [k, { monto: f(v), contratos: cuenta[k as keyof typeof cuenta] }])),
      },
      semanas: semanas.map((s) => ({ desde: s.desde, hasta: sumarDias(s.desde, 6), monto: f(s.monto), cuotas: s.cuotas })),
      meses: meses.map((m) => ({ mes: m.mes, monto: f(m.monto), cuotas: m.cuotas })),
      masAdelante: f(masAdelante),
      ultimos30: Object.fromEntries(mov.map((x) => [x.estado, { contratos: x.n, monto: x.monto }])),
      contratos: lista.sort((a, b) => b.diasAtraso - a.diasAtraso || a.contrato.localeCompare(b.contrato)),
    };
  });
}

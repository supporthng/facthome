import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool, ErrorNegocio } from "../db.js";
import { sucursalesDe } from "../sesion.js";
import { estadoContrato, type ContratoBase } from "./contrato.js";

/**
 * Ventas por vendedor (permiso admin.reportes, por el prefijo /central/estadisticas):
 *  · En el período: lo vendido de contado, a crédito (fiado) y con contrato de financiamiento, menos lo devuelto o anulado.
 *    Cada línea cuenta para su vendedor; sin él, para quien armó la venta y, si se facturó directo, para quien la facturó.
 *  · Contratos: los que originó en el período y su cartera de hoy (activos, al día, atrasados, más de 30 días y lo vencido).
 *    Un contrato es del vendedor que vendió la mayor parte de sus facturas. También, cuántos de sus contratos terminaron con la mercancía recuperada.
 *  · La comisión que generó en el período y la que tiene por cobrar.
 * Todo respeta las sucursales del usuario.
 */
const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const RD = "America/Santo_Domingo";
const NC = "('E34','ANU')";
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const VENDEDOR = "COALESCE(i.vendedor_id, f.creada_por, o.usuario_id)";
const ANULADA = `EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = c.venta_id AND NOT n.parcial AND n.tipo_documento IN ${NC})`;

type Tipo = "CONTADO" | "CREDITO" | "CONTRATO";
interface Fila {
  vendedorId: string; vendedor: string; facturas: number;
  vendido: Record<Tipo, Decimal>; devuelto: Decimal;
  contratosNuevos: number; financiadoNuevo: Decimal;
  activos: number; alDia: number; atrasados: number; mas30: number; recuperados: number; vencido: Decimal; pendiente: Decimal;
  comision: Decimal; comisionPorPagar: Decimal;
}

export async function rutasCentralVendedores(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const ENSUC = (col: string) =>
    `${col} IN (SELECT id FROM sucursales WHERE empresa_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2)) AND ($3::uuid IS NULL OR id = $3))`;

  app.get("/central/estadisticas/vendedores", async (req) => {
    const q = z.object({ desde: fecha, hasta: fecha, sucursalId: uuid.optional() }).parse(req.query);
    if (q.desde > q.hasta) throw new ErrorNegocio("La fecha «desde» va después de «hasta»");
    const empresaId = empresaDe(req);
    const p = [empresaId, sucursalesDe(req), q.sucursalId ?? null, q.desde, q.hasta];
    const enRango = (col: string) => `(${col} AT TIME ZONE '${RD}')::date BETWEEN $4::date AND $5::date`;

    const filas = new Map<string, Fila>();
    const fila = (id: string, nombre = "") => {
      let f = filas.get(id);
      if (!f) {
        f = { vendedorId: id, vendedor: nombre, facturas: 0, vendido: { CONTADO: new Decimal(0), CREDITO: new Decimal(0), CONTRATO: new Decimal(0) }, devuelto: new Decimal(0),
          contratosNuevos: 0, financiadoNuevo: new Decimal(0), activos: 0, alDia: 0, atrasados: 0, mas30: 0, recuperados: 0, vencido: new Decimal(0), pendiente: new Decimal(0),
          comision: new Decimal(0), comisionPorPagar: new Decimal(0) };
        filas.set(id, f);
      }
      if (nombre && !f.vendedor) f.vendedor = nombre;
      return f;
    };

    // 1) Lo vendido y lo devuelto en el período, línea por línea. El tipo de venta es el de la factura original.
    const lineas = (await pool.query<{ vendedor: string; nombre: string; tipo: Tipo; nc: boolean; facturas: number; total: string }>(
      `WITH l AS (
         SELECT ${VENDEDOR} AS vendedor, v.id AS venta_id, (v.tipo_documento IN ${NC}) AS nc, o.id AS origen, o.condicion, i.total
           FROM ventas v
           JOIN venta_items i ON i.venta_id = v.id
           JOIN ventas o ON o.id = CASE WHEN v.tipo_documento IN ${NC} AND v.venta_origen_id IS NOT NULL THEN v.venta_origen_id ELSE v.id END
           LEFT JOIN ventas_por_cobrar f ON f.venta_id = o.id
          WHERE ${ENSUC("v.sucursal_id")} AND ${enRango("v.creado_en")}
       )
       SELECT l.vendedor, u.nombre,
              CASE WHEN EXISTS (SELECT 1 FROM cxc_planes cp WHERE cp.venta_id = l.origen)
                     OR EXISTS (SELECT 1 FROM cxc_plan_facturas pf WHERE pf.venta_id = l.origen) THEN 'CONTRATO'
                   WHEN l.condicion = 'CREDITO' THEN 'CREDITO' ELSE 'CONTADO' END AS tipo,
              l.nc, COUNT(DISTINCT l.venta_id)::int AS facturas, SUM(l.total)::text AS total
         FROM l JOIN usuarios u ON u.id = l.vendedor
        GROUP BY 1, 2, 3, 4`, p)).rows;
    for (const x of lineas) {
      const f = fila(x.vendedor, x.nombre);
      if (x.nc) f.devuelto = f.devuelto.plus(x.total);
      else { f.vendido[x.tipo] = f.vendido[x.tipo].plus(x.total); f.facturas += x.facturas; }
    }

    // 2) Contratos: el vendedor de cada uno es el que vendió la mayor parte de sus facturas
    const contratos = (await pool.query<ContratoBase & { vendedor: string | null; nombre: string | null; capital: string; nuevo: boolean }>(
      `WITH c AS (
         SELECT p.id, p.cliente_id, p.venta_id, p.creado_en, p.mora_pct::text, p.dias_gracia, p.estado, p.total::text, p.capital::text,
                ${enRango("p.creado_en")} AS nuevo
           FROM cxc_planes p JOIN ventas pv ON pv.id = p.venta_id
          WHERE p.empresa_id = $1 AND ${ENSUC("pv.sucursal_id")} AND p.estado <> 'CANCELADO'
            AND (p.estado IN ('ACTIVO','RECUPERADO') OR ${enRango("p.creado_en")})
       ), quien AS (
         SELECT DISTINCT ON (c.id) c.id, ${VENDEDOR} AS vendedor, SUM(i.total) AS parte
           FROM c
           JOIN ventas o ON o.id = c.venta_id OR o.id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = c.id)
           JOIN venta_items i ON i.venta_id = o.id
           LEFT JOIN ventas_por_cobrar f ON f.venta_id = o.id
          GROUP BY c.id, 2 ORDER BY c.id, parte DESC
       )
       SELECT c.*, q.vendedor, u.nombre FROM c LEFT JOIN quien q ON q.id = c.id LEFT JOIN usuarios u ON u.id = q.vendedor`, p)).rows;
    const hoy = hoyRD();
    for (const c of contratos) {
      if (!c.vendedor) continue;
      const f = fila(c.vendedor, c.nombre ?? "");
      if (c.nuevo) { f.contratosNuevos++; f.financiadoNuevo = f.financiadoNuevo.plus(c.capital); }
      if (c.estado === "RECUPERADO") f.recuperados++;
      if (c.estado !== "ACTIVO") continue;
      const e = await estadoContrato(pool, c, hoy);
      const dias = e.calendario.filter((x) => x.estado === "VENCIDA" || (x.estado === "PARCIAL" && x.vence < hoy)).reduce((m, x) => Math.max(m, x.diasAtraso), 0);
      f.activos++;
      f.pendiente = f.pendiente.plus(e.pendiente);
      if (dias === 0) f.alDia++;
      else { f.atrasados++; f.vencido = f.vencido.plus(e.vencido); if (dias > 30) f.mas30++; }
    }

    // 3) Comisión: la generada en el período y la que falta por pagar (sin las de facturas anuladas)
    const com = (await pool.query<{ vendedor: string; nombre: string; periodo: string; pendiente: string }>(
      `SELECT c.vendedor_id AS vendedor, u.nombre,
              COALESCE(SUM(c.monto) FILTER (WHERE ${enRango("c.creado_en")}), 0)::text AS periodo,
              COALESCE(SUM(c.monto) FILTER (WHERE c.liquidacion_id IS NULL), 0)::text AS pendiente
         FROM comisiones c JOIN usuarios u ON u.id = c.vendedor_id
        WHERE c.empresa_id = $1 AND ${ENSUC("c.sucursal_id")} AND NOT ${ANULADA}
        GROUP BY 1, 2`, p)).rows;
    for (const x of com) {
      if (new Decimal(x.periodo).isZero() && new Decimal(x.pendiente).isZero()) continue;
      const f = fila(x.vendedor, x.nombre);
      f.comision = new Decimal(x.periodo);
      f.comisionPorPagar = new Decimal(x.pendiente);
    }

    const s = (d: Decimal) => d.toFixed(2);
    const vendedores = [...filas.values()].map((f) => {
      const bruto = f.vendido.CONTADO.plus(f.vendido.CREDITO).plus(f.vendido.CONTRATO);
      return {
        vendedorId: f.vendedorId, vendedor: f.vendedor, facturas: f.facturas,
        contado: s(f.vendido.CONTADO), credito: s(f.vendido.CREDITO), contrato: s(f.vendido.CONTRATO), devuelto: s(f.devuelto), neto: s(bruto.minus(f.devuelto)),
        /** parte de lo vendido que fue financiado con contrato (0-100) */
        pctFinanciado: bruto.gt(0) ? f.vendido.CONTRATO.div(bruto).times(100).toDecimalPlaces(1).toNumber() : 0,
        contratosNuevos: f.contratosNuevos, financiadoNuevo: s(f.financiadoNuevo),
        cartera: { activos: f.activos, alDia: f.alDia, atrasados: f.atrasados, mas30: f.mas30, recuperados: f.recuperados, vencido: s(f.vencido), pendiente: s(f.pendiente),
          /** contratos activos atrasados (0-100) */
          pctAtrasados: f.activos ? Math.round((f.atrasados / f.activos) * 1000) / 10 : 0 },
        comision: s(f.comision), comisionPorPagar: s(f.comisionPorPagar),
      };
    }).sort((a, b) => Number(b.neto) - Number(a.neto) || a.vendedor.localeCompare(b.vendedor));
    return { desde: q.desde, hasta: q.hasta, hoy, vendedores };
  });
}

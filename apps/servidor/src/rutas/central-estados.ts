import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool } from "../db.js";
import { contabilizarEmpresa } from "../asientos-auto.js";
import { arbolDeSaldos, movimientoDeTipo, netoDeTipo, type CuentaE, type FilaE, type Sumas } from "../estados.js";

/**
 * Contabilidad › Balanza de comprobación, Estado de resultados y Balance general (permiso «admin.contabilidad»).
 * Salen de los asientos no anulados. El resultado de los años que no se han cerrado se muestra dentro del capital del balance.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

/** Saldos de todas las cuentas: lo de antes de «desde» y lo del período hasta «hasta» */
async function saldos(empresaId: string, desde: string, hasta: string) {
  const cuentas = (await pool.query<CuentaE>(
    `SELECT id, codigo, nombre, tipo, naturaleza, padre_id AS "padreId", detalle, activa FROM cont_cuentas WHERE empresa_id = $1`, [empresaId])).rows;
  const filas = (await pool.query<{ cuenta_id: string; da: string; ha: string; d: string; h: string }>(
    `SELECT l.cuenta_id,
            COALESCE(SUM(l.debe) FILTER (WHERE a.fecha < $2), 0)::text AS da, COALESCE(SUM(l.haber) FILTER (WHERE a.fecha < $2), 0)::text AS ha,
            COALESCE(SUM(l.debe) FILTER (WHERE a.fecha >= $2), 0)::text AS d, COALESCE(SUM(l.haber) FILTER (WHERE a.fecha >= $2), 0)::text AS h
       FROM cont_lineas l JOIN cont_asientos a ON a.id = l.asiento_id
      WHERE a.empresa_id = $1 AND NOT a.anulado AND a.fecha <= $3 GROUP BY l.cuenta_id`, [empresaId, desde, hasta])).rows;
  const sumas = new Map<string, Sumas>(filas.map((r) => [r.cuenta_id, { antes: { debe: r.da, haber: r.ha }, periodo: { debe: r.d, haber: r.h } }]));
  return arbolDeSaldos(cuentas, sumas);
}
const limpia = (f: FilaE) => ({ id: f.id, codigo: f.codigo, nombre: f.nombre, tipo: f.tipo, naturaleza: f.naturaleza, nivel: f.nivel, detalle: f.detalle,
  saldoAntes: f.saldoAntes, debe: f.debe, haber: f.haber, saldo: f.saldo, movimiento: (f.naturaleza === "DEUDORA" ? f.neto.minus(f.netoAntes) : f.netoAntes.minus(f.neto)).toFixed(2) });
const conMovimiento = (f: FilaE) => !f.neto.isZero() || !f.netoAntes.isZero() || Number(f.debe) !== 0 || Number(f.haber) !== 0;

export async function rutasCentralEstados(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const periodo = (q: unknown) => {
    const p = z.object({ desde: fechaZ.optional(), hasta: fechaZ.optional() }).parse(q);
    const hasta = p.hasta ?? hoyRD();
    return { desde: p.desde ?? hasta.slice(0, 5) + "01-01", hasta };
  };

  /** Balanza de comprobación: saldo anterior, debe, haber y saldo final de cada cuenta */
  app.get("/central/contabilidad/balanza", async (req) => {
    const empresaId = empresaDe(req);
    const { desde, hasta } = periodo(req.query);
    await contabilizarEmpresa(empresaId, 100);
    const filas = await saldos(empresaId, desde, hasta);
    const det = filas.filter((f) => f.detalle);
    const suma = (k: "debe" | "haber") => det.reduce((s, f) => s.plus(f[k]), new Decimal(0));
    // saldos finales del lado que les toca: deudor (neto > 0) o acreedor
    const deudor = det.reduce((s, f) => (f.neto.gt(0) ? s.plus(f.neto) : s), new Decimal(0)), acreedor = det.reduce((s, f) => (f.neto.lt(0) ? s.minus(f.neto) : s), new Decimal(0));
    return { desde, hasta, cuentas: filas.filter(conMovimiento).map(limpia),
      totales: { debe: suma("debe").toFixed(2), haber: suma("haber").toFixed(2), saldoDeudor: deudor.toFixed(2), saldoAcreedor: acreedor.toFixed(2) } };
  });

  /** Estado de resultados del período: ingresos − costos − gastos */
  app.get("/central/contabilidad/resultados", async (req) => {
    const empresaId = empresaDe(req);
    const { desde, hasta } = periodo(req.query);
    await contabilizarEmpresa(empresaId, 100);
    const filas = await saldos(empresaId, desde, hasta);
    const ingresos = movimientoDeTipo(filas, "INGRESO").neg(), costos = movimientoDeTipo(filas, "COSTO"), gastos = movimientoDeTipo(filas, "GASTO");
    const enPeriodo = (f: FilaE) => !f.neto.minus(f.netoAntes).isZero();
    return {
      desde, hasta,
      cuentas: filas.filter((f) => ["INGRESO", "COSTO", "GASTO"].includes(f.tipo) && enPeriodo(f)).map(limpia),
      ingresos: ingresos.toFixed(2), costos: costos.toFixed(2), utilidadBruta: ingresos.minus(costos).toFixed(2), gastos: gastos.toFixed(2),
      utilidad: ingresos.minus(costos).minus(gastos).toFixed(2),
    };
  });

  /** Balance general a una fecha: activos = pasivos + capital (con el resultado no cerrado: el del año y el de años anteriores) */
  app.get("/central/contabilidad/balance", async (req) => {
    const empresaId = empresaDe(req);
    const { hasta } = periodo(req.query);
    await contabilizarEmpresa(empresaId, 100);
    // «desde» = 1 de enero del año del corte: lo de antes es el resultado de años anteriores, lo de después el del año
    const filas = await saldos(empresaId, hasta.slice(0, 5) + "01-01", hasta);
    const resAnterior = netoDeTipo(filas, "INGRESO").plus(netoDeTipo(filas, "COSTO")).plus(netoDeTipo(filas, "GASTO"))
      .minus(movimientoDeTipo(filas, "INGRESO")).minus(movimientoDeTipo(filas, "COSTO")).minus(movimientoDeTipo(filas, "GASTO")).neg();
    const resAnio = movimientoDeTipo(filas, "INGRESO").plus(movimientoDeTipo(filas, "COSTO")).plus(movimientoDeTipo(filas, "GASTO")).neg();
    const activos = netoDeTipo(filas, "ACTIVO"), pasivos = netoDeTipo(filas, "PASIVO").neg(), capital = netoDeTipo(filas, "CAPITAL").neg();
    const pasivoYCapital = pasivos.plus(capital).plus(resAnterior).plus(resAnio);
    return {
      hasta,
      cuentas: filas.filter((f) => ["ACTIVO", "PASIVO", "CAPITAL"].includes(f.tipo) && !f.neto.isZero()).map(limpia),
      activos: activos.toFixed(2), pasivos: pasivos.toFixed(2), capital: capital.toFixed(2),
      resultadoAnterior: resAnterior.toFixed(2), resultadoDelAnio: resAnio.toFixed(2), pasivoYCapital: pasivoYCapital.toFixed(2),
      cuadra: activos.equals(pasivoYCapital),
    };
  });
}

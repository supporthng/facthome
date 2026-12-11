import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { pool, ErrorNegocio } from "../db.js";
import { USOS } from "../catalogo-fabrica.js";
import { ORIGENES, ORIGENES_SUCURSAL, contabilizar, contabilizarAparte, contabilizarEmpresa, sinAsiento, type Origen } from "../asientos-auto.js";

/**
 * Contabilidad › Asientos automáticos (permiso «admin.contabilidad»): la fecha de inicio, qué falta para que salgan solos, cuántas operaciones
 * no tienen asiento todavía (y generarlos), la cuenta contable de cada cuenta bancaria y la contrapartida de los
 * depósitos, retiros y ajustes de banco anotados a mano.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");

export async function rutasCentralAsientosAuto(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;

  const cuentaDetalle = async (empresaId: string, id: string) => {
    const k = (await pool.query<{ detalle: boolean; activa: boolean; codigo: string; nombre: string }>(
      "SELECT detalle, activa, codigo, nombre FROM cont_cuentas WHERE id = $1 AND empresa_id = $2", [id, empresaId])).rows[0];
    if (!k) throw new ErrorNegocio("No existe esa cuenta contable", 404);
    if (!k.detalle) throw new ErrorNegocio(`«${k.codigo} ${k.nombre}» es de grupo: escoja una cuenta de detalle`);
    if (!k.activa) throw new ErrorNegocio(`«${k.codigo} ${k.nombre}» está desactivada`);
    return k;
  };

  app.get("/central/contabilidad/automaticos", async (req) => {
    const empresaId = empresaDe(req);
    await contabilizarEmpresa(empresaId, 200); // lo que haya llegado de las sucursales (en Vercel no hay tarea de fondo)
    const inicio = (await pool.query<{ desde: string | null }>("SELECT to_char(contabilidad_desde,'YYYY-MM-DD') AS desde FROM empresas WHERE id = $1", [empresaId])).rows[0]?.desde ?? null;
    const { desde } = z.object({ desde: fechaZ.default(inicio ?? "2000-01-01") }).parse(req.query);
    const asignados = new Set((await pool.query<{ uso: string }>("SELECT uso FROM cont_cuentas WHERE empresa_id = $1 AND uso IS NOT NULL", [empresaId])).rows.map((r) => r.uso));
    const hayCatalogo = !!(await pool.query("SELECT 1 FROM cont_cuentas WHERE empresa_id = $1 LIMIT 1", [empresaId])).rowCount;
    const pendientes: Record<string, number> = {};
    for (const o of ORIGENES) pendientes[o] = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${sinAsiento(o)}) p`, [empresaId, desde])).rows[0]!.n;
    const bancos = (await pool.query(
      `SELECT b.id, b.banco, b.nombre, b.moneda, b.activa, k.id AS "cuentaId", k.codigo, k.nombre AS cuenta
         FROM bancos_cuentas b LEFT JOIN cont_cuentas k ON k.id = b.cont_cuenta_id WHERE b.empresa_id = $1 ORDER BY b.activa DESC, b.banco, b.nombre`, [empresaId])).rows;
    const sinContrapartida = (await pool.query(
      `SELECT m.id, to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.descripcion, m.referencia, b.banco || ' · ' || b.nombre AS banco
         FROM bancos_movimientos m JOIN bancos_cuentas b ON b.id = m.cuenta_id
        WHERE m.empresa_id = $1 AND m.fecha >= $2 AND NOT m.anulado AND m.tipo IN ('DEPOSITO','RETIRO','AJUSTE')
          AND m.turno_id IS NULL AND m.cxp_pago_id IS NULL AND m.caja_chica_mov_id IS NULL AND m.contrapartida_id IS NULL
        ORDER BY m.fecha DESC, m.creado_en DESC LIMIT 200`, [empresaId, desde])).rows;
    return { hayCatalogo, inicio, origenesSucursal: ORIGENES_SUCURSAL, usosFaltantes: USOS.filter((u) => !asignados.has(u.uso)).map((u) => u.nombre), pendientes, bancos, sinContrapartida };
  });

  /**
   * Fecha de inicio de la contabilidad: desde ella se contabilizan solas las ventas, cobros, gastos de caja y cierres que llegan de las
   * sucursales (null: no se contabilizan). Lo de antes se registra con el asiento de apertura.
   */
  app.put("/central/contabilidad/inicio", async (req) => {
    const { desde } = z.object({ desde: fechaZ.nullable() }).parse(req.body);
    const empresaId = empresaDe(req);
    if (desde && !(await pool.query("SELECT 1 FROM cont_cuentas WHERE empresa_id = $1 LIMIT 1", [empresaId])).rowCount) throw new ErrorNegocio("Primero cargue el catálogo de cuentas");
    await pool.query("UPDATE empresas SET contabilidad_desde = $2 WHERE id = $1", [empresaId, desde]);
    return { ok: true, asientos: desde ? await contabilizarEmpresa(empresaId, 300) : 0 };
  });

  /** Genera los asientos que faltan (desde una fecha), cada operación en su propia transacción */
  app.post("/central/contabilidad/automaticos/generar", async (req) => {
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    const inicio = (await pool.query<{ desde: string | null }>("SELECT to_char(contabilidad_desde,'YYYY-MM-DD') AS desde FROM empresas WHERE id = $1", [empresaId])).rows[0]?.desde ?? null;
    const { desde } = z.object({ desde: fechaZ.default(inicio ?? "2000-01-01") }).parse(req.body ?? {});
    let creados = 0;
    const fallidos: { origen: Origen; id: string; fecha: string; motivo: string }[] = [];
    for (const o of ORIGENES) {
      const ids = (await pool.query<{ id: string; fecha: string }>(`SELECT p.id, to_char(p.fecha,'YYYY-MM-DD') AS fecha FROM (${sinAsiento(o)}) p ORDER BY p.fecha LIMIT 3000`, [empresaId, desde])).rows;
      for (const x of ids) {
        const r = await contabilizarAparte(empresaId, o, x.id, usuarioId);
        if (r.estado === "creado") creados++;
        else if (r.estado === "pendiente" || r.estado === "error") fallidos.push({ origen: o, id: x.id, fecha: x.fecha, motivo: r.motivo });
      }
    }
    return { creados, fallidos: fallidos.slice(0, 50), cantidadFallidos: fallidos.length };
  });

  /** Cuenta contable de una cuenta bancaria (null: la del uso BANCOS) */
  app.put("/central/contabilidad/bancos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { cuentaId } = z.object({ cuentaId: uuid.nullable() }).parse(req.body);
    const empresaId = empresaDe(req);
    if (cuentaId) {
      await cuentaDetalle(empresaId, cuentaId);
      const t = (await pool.query<{ tipo: string }>("SELECT tipo FROM cont_cuentas WHERE id = $1", [cuentaId])).rows[0]!;
      if (t.tipo !== "ACTIVO") throw new ErrorNegocio("La cuenta de un banco debe ser de activo");
    }
    const r = await pool.query("UPDATE bancos_cuentas SET cont_cuenta_id = $3 WHERE id = $1 AND empresa_id = $2", [id, empresaId, cuentaId]);
    if (!r.rowCount) throw new ErrorNegocio("No existe esa cuenta bancaria", 404);
    return { ok: true };
  });

  /** Contrapartida de un depósito, retiro o ajuste de banco anotado a mano: se guarda y se genera su asiento */
  app.put("/central/contabilidad/bancos/movimientos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { cuentaId } = z.object({ cuentaId: uuid }).parse(req.body);
    const empresaId = empresaDe(req);
    await cuentaDetalle(empresaId, cuentaId);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const m = (await c.query<{ tipo: string; anulado: boolean; manual: boolean }>(
        `SELECT tipo, anulado, (turno_id IS NULL AND cxp_pago_id IS NULL AND caja_chica_mov_id IS NULL) AS manual
           FROM bancos_movimientos WHERE id = $1 AND empresa_id = $2 FOR UPDATE`, [id, empresaId])).rows[0];
      if (!m) throw new ErrorNegocio("No existe ese movimiento", 404);
      if (m.anulado) throw new ErrorNegocio("Ese movimiento está anulado");
      if (!m.manual || !["DEPOSITO", "RETIRO", "AJUSTE"].includes(m.tipo)) throw new ErrorNegocio("Ese movimiento se contabiliza solo");
      if ((await c.query("SELECT 1 FROM cont_asientos WHERE origen = 'BANCO' AND origen_id = $1 AND NOT anulado", [id])).rowCount) throw new ErrorNegocio("Ya tiene su asiento");
      await c.query("UPDATE bancos_movimientos SET contrapartida_id = $2 WHERE id = $1", [id, cuentaId]);
      const r = await contabilizar(c, empresaId, "BANCO", id, usuarioDe(req));
      await c.query("COMMIT");
      return r;
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  });
}

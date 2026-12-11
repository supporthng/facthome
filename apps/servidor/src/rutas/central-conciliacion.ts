import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";

/**
 * Conciliación bancaria (permiso «admin.bancos»): cuadrar una cuenta con el estado que manda el banco.
 *  1. Se abre con la fecha de corte y el saldo final del estado del banco.
 *  2. Se marcan los movimientos que aparecen en el estado (los que faltan quedan «en tránsito»: depósitos que el banco
 *     todavía no acredita, cheques o pagos que no ha cobrado). Lo que el banco cobró y aquí no está (cargos, intereses)
 *     se anota desde la misma conciliación y queda marcado.
 *  3. Se cierra solo cuando la diferencia es cero: el saldo del banco = saldo inicial + lo conciliado antes + lo marcado.
 *     Entonces esos movimientos quedan «conciliados» y ya no se pueden anular.
 *  La última conciliación cerrada se puede reabrir si hubo un error (si no hay otra abierta).
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const saldoZ = z.string().regex(/^-?\d+(\.\d{1,2})?$/, "Saldo inválido");
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

interface FilaConc { id: string; cuenta_id: string; fecha_corte: string; saldo_banco: string; estado: "ABIERTA" | "CERRADA"; notas: string | null }

/** Cuadre de una conciliación: lo que dice el banco contra lo que dicen los libros */
export function cuadre(p: { saldoInicial: Decimal.Value; conciliadoAntes: Decimal.Value; marcado: Decimal.Value; saldoBanco: Decimal.Value; libros: Decimal.Value }) {
  const conciliado = new Decimal(p.saldoInicial).plus(p.conciliadoAntes).plus(p.marcado);
  return {
    saldoConciliado: conciliado.toFixed(2),
    diferencia: new Decimal(p.saldoBanco).minus(conciliado).toFixed(2),
    enTransito: new Decimal(p.libros).minus(conciliado).toFixed(2),
  };
}

export async function rutasCentralConciliacion(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;

  const cuentaDe = async (empresaId: string, cuentaId: string) => {
    const c = (await pool.query<{ id: string; nombre: string; banco: string; numero: string | null; moneda: string; saldo_inicial: string; fecha_saldo_inicial: string }>(
      `SELECT id, nombre, banco, numero, moneda, saldo_inicial::text, to_char(fecha_saldo_inicial,'YYYY-MM-DD') AS fecha_saldo_inicial
         FROM bancos_cuentas WHERE id = $1 AND empresa_id = $2`, [cuentaId, empresaId])).rows[0];
    if (!c) throw new ErrorNegocio("No existe esa cuenta bancaria", 404);
    return c;
  };
  const conciliacionDe = async (empresaId: string, id: string) => {
    const c = (await pool.query<FilaConc>(
      `SELECT id, cuenta_id, to_char(fecha_corte,'YYYY-MM-DD') AS fecha_corte, saldo_banco::text, estado, notas
         FROM bancos_conciliaciones WHERE id = $1 AND empresa_id = $2`, [id, empresaId])).rows[0];
    if (!c) throw new ErrorNegocio("No existe esa conciliación", 404);
    return c;
  };
  const abiertaDe = async (empresaId: string, id: string) => {
    const c = await conciliacionDe(empresaId, id);
    if (c.estado !== "ABIERTA") throw new ErrorNegocio("Esa conciliación ya está cerrada");
    return c;
  };
  const ultimaCerrada = async (cuentaId: string) => (await pool.query<{ id: string; fecha_corte: string }>(
    `SELECT id, to_char(fecha_corte,'YYYY-MM-DD') AS fecha_corte FROM bancos_conciliaciones
      WHERE cuenta_id = $1 AND estado = 'CERRADA' ORDER BY fecha_corte DESC, cerrada_en DESC LIMIT 1`, [cuentaId])).rows[0] ?? null;

  /** Estado de la conciliación de la cuenta: la abierta (con sus movimientos por conciliar y el cuadre) y la última cerrada */
  app.get("/central/bancos/cuentas/:id/conciliacion", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const cu = await cuentaDe(empresaId, id);
    const ultima = await ultimaCerrada(id);
    const abierta = (await pool.query<FilaConc>(
      `SELECT id, cuenta_id, to_char(fecha_corte,'YYYY-MM-DD') AS fecha_corte, saldo_banco::text, estado, notas
         FROM bancos_conciliaciones WHERE cuenta_id = $1 AND estado = 'ABIERTA'`, [id])).rows[0];
    const cuenta = { id, nombre: cu.nombre, banco: cu.banco, numero: cu.numero, moneda: cu.moneda, saldoInicial: cu.saldo_inicial, fechaSaldoInicial: cu.fecha_saldo_inicial };
    const sinConciliar = (await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM bancos_movimientos WHERE cuenta_id = $1 AND NOT anulado AND NOT conciliado", [id])).rows[0]!.n;
    if (!abierta) return { cuenta, ultimaCerrada: ultima && { id: ultima.id, fechaCorte: ultima.fecha_corte }, sinConciliar, abierta: null };

    const sumas = (await pool.query<{ antes: string; marcado: string; libros: string }>(
      `SELECT COALESCE(SUM(monto) FILTER (WHERE conciliado), 0)::text AS antes,
              COALESCE(SUM(monto) FILTER (WHERE NOT conciliado AND conciliacion_id = $2), 0)::text AS marcado,
              COALESCE(SUM(monto) FILTER (WHERE fecha <= $3), 0)::text AS libros
         FROM bancos_movimientos WHERE cuenta_id = $1 AND NOT anulado`, [id, abierta.id, abierta.fecha_corte])).rows[0]!;
    const libros = new Decimal(cu.saldo_inicial).plus(sumas.libros);
    const movimientos = (await pool.query<{ id: string; fecha: string; tipo: string; monto: string; descripcion: string | null; referencia: string | null; marcado: boolean; contraparte: string | null }>(
      `SELECT m.id, to_char(m.fecha,'YYYY-MM-DD') AS fecha, m.tipo, m.monto::text, m.descripcion, m.referencia, (m.conciliacion_id IS NOT DISTINCT FROM $2::uuid) AS marcado,
              CASE WHEN m.transferencia_id IS NOT NULL THEN (SELECT b2.nombre FROM bancos_movimientos o JOIN bancos_cuentas b2 ON b2.id = o.cuenta_id
                                                            WHERE o.transferencia_id = m.transferencia_id AND o.id <> m.id LIMIT 1)
                   WHEN m.cxp_pago_id IS NOT NULL THEN (SELECT pv.nombre || ' · PP-' || lpad(p.numero::text, 5, '0') FROM cxp_pagos p JOIN proveedores pv ON pv.id = p.proveedor_id WHERE p.id = m.cxp_pago_id)
                   WHEN m.nomina_id IS NOT NULL THEN (SELECT 'Nómina N-' || lpad(nn.numero::text, 4, '0') FROM nominas nn WHERE nn.id = m.nomina_id)
                   WHEN m.caja_chica_mov_id IS NOT NULL THEN (SELECT 'Caja chica «' || k.nombre || '»' FROM caja_chica_movimientos cm JOIN cajas_chicas k ON k.id = cm.caja_chica_id WHERE cm.id = m.caja_chica_mov_id)
                   WHEN m.turno_id IS NOT NULL THEN (SELECT 'Cierre de ' || s.nombre FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id WHERE t.id = m.turno_id) END AS contraparte
         FROM bancos_movimientos m
        WHERE m.cuenta_id = $1 AND NOT m.anulado AND NOT m.conciliado AND m.fecha <= $3
        ORDER BY m.fecha, m.creado_en`, [id, abierta.id, abierta.fecha_corte])).rows;
    const despues = (await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM bancos_movimientos WHERE cuenta_id = $1 AND NOT anulado AND NOT conciliado AND fecha > $2", [id, abierta.fecha_corte])).rows[0]!.n;
    return {
      cuenta, ultimaCerrada: ultima && { id: ultima.id, fechaCorte: ultima.fecha_corte }, sinConciliar,
      abierta: {
        id: abierta.id, fechaCorte: abierta.fecha_corte, saldoBanco: abierta.saldo_banco, notas: abierta.notas,
        saldoLibros: libros.toFixed(2), conciliadoAntes: sumas.antes, marcado: sumas.marcado,
        ...cuadre({ saldoInicial: cu.saldo_inicial, conciliadoAntes: sumas.antes, marcado: sumas.marcado, saldoBanco: abierta.saldo_banco, libros }),
        movimientos, despuesDelCorte: despues,
      },
    };
  });

  /** Conciliaciones cerradas de la cuenta (las más recientes primero) */
  app.get("/central/bancos/cuentas/:id/conciliaciones", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    await cuentaDe(empresaDe(req), id);
    return (await pool.query(
      `SELECT c.id, to_char(c.fecha_corte,'YYYY-MM-DD') AS "fechaCorte", c.saldo_banco::text AS "saldoBanco", c.notas,
              (SELECT count(*)::int FROM bancos_movimientos m WHERE m.conciliacion_id = c.id AND m.conciliado) AS movimientos,
              u.nombre AS "cerradaPor", to_char(c.cerrada_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD HH24:MI') AS "cerradaEn"
         FROM bancos_conciliaciones c LEFT JOIN usuarios u ON u.id = c.cerrada_por
        WHERE c.cuenta_id = $1 AND c.estado = 'CERRADA' ORDER BY c.fecha_corte DESC, c.cerrada_en DESC LIMIT 60`, [id])).rows;
  });

  /** Detalle de una conciliación cerrada (para volver a imprimirla) */
  app.get("/central/bancos/conciliaciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const c = await conciliacionDe(empresaId, id);
    const movimientos = (await pool.query(
      `SELECT id, to_char(fecha,'YYYY-MM-DD') AS fecha, tipo, monto::text, descripcion, referencia
         FROM bancos_movimientos WHERE conciliacion_id = $1 AND NOT anulado ORDER BY fecha, creado_en`, [id])).rows;
    return { id: c.id, cuentaId: c.cuenta_id, estado: c.estado, fechaCorte: c.fecha_corte, saldoBanco: c.saldo_banco, notas: c.notas, movimientos };
  });

  const DatosZ = z.object({ fechaCorte: fechaZ, saldoBanco: saldoZ, notas: z.string().trim().max(300).optional() });
  const validarCorte = async (cu: { fecha_saldo_inicial: string }, cuentaId: string, fechaCorte: string) => {
    if (fechaCorte > hoyRD()) throw new ErrorNegocio("La fecha de corte no puede ser futura");
    if (fechaCorte < cu.fecha_saldo_inicial) throw new ErrorNegocio("La fecha de corte es anterior al saldo inicial de la cuenta");
    const ult = await ultimaCerrada(cuentaId);
    if (ult && fechaCorte <= ult.fecha_corte) throw new ErrorNegocio(`La cuenta ya está conciliada hasta el ${ult.fecha_corte.split("-").reverse().join("/")}: escoja un corte posterior`);
  };

  /** Abrir la conciliación de la cuenta con el corte y el saldo del estado del banco */
  app.post("/central/bancos/cuentas/:id/conciliacion", async (req, rep) => {
    const { id: cuentaId } = z.object({ id: uuid }).parse(req.params);
    const b = DatosZ.parse(req.body);
    const empresaId = empresaDe(req);
    const cu = await cuentaDe(empresaId, cuentaId);
    await validarCorte(cu, cuentaId, b.fechaCorte);
    const id = uuidv7();
    try {
      await pool.query(
        `INSERT INTO bancos_conciliaciones (id, empresa_id, cuenta_id, fecha_corte, saldo_banco, notas, creada_por) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [id, empresaId, cuentaId, b.fechaCorte, b.saldoBanco, b.notas || null, usuarioDe(req)]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio("Esa cuenta ya tiene una conciliación abierta"); throw e; }
    rep.code(201);
    return { id };
  });

  /** Corregir el corte o el saldo del banco de la abierta (si el corte se adelanta, se desmarca lo que quede después) */
  app.put("/central/bancos/conciliaciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = DatosZ.parse(req.body);
    const empresaId = empresaDe(req);
    const c = await abiertaDe(empresaId, id);
    await validarCorte(await cuentaDe(empresaId, c.cuenta_id), c.cuenta_id, b.fechaCorte);
    const cx = await pool.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("UPDATE bancos_conciliaciones SET fecha_corte = $2, saldo_banco = $3, notas = $4 WHERE id = $1 AND estado = 'ABIERTA'", [id, b.fechaCorte, b.saldoBanco, b.notas || null]);
      await cx.query("UPDATE bancos_movimientos SET conciliacion_id = NULL WHERE conciliacion_id = $1 AND NOT conciliado AND fecha > $2", [id, b.fechaCorte]);
      await cx.query("COMMIT");
    } catch (e) { await cx.query("ROLLBACK"); throw e; } finally { cx.release(); }
    return { ok: true };
  });

  /** Marcar o desmarcar movimientos como «aparece en el estado del banco» */
  app.post("/central/bancos/conciliaciones/:id/marcar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ ids: z.array(uuid).min(1).max(1000), marcado: z.boolean() }).parse(req.body);
    const c = await abiertaDe(empresaDe(req), id);
    const r = b.marcado
      ? await pool.query(
        `UPDATE bancos_movimientos SET conciliacion_id = $1
          WHERE id = ANY($2::uuid[]) AND cuenta_id = $3 AND NOT anulado AND NOT conciliado AND fecha <= $4`, [id, b.ids, c.cuenta_id, c.fecha_corte])
      : await pool.query("UPDATE bancos_movimientos SET conciliacion_id = NULL WHERE id = ANY($2::uuid[]) AND conciliacion_id = $1 AND NOT conciliado", [id, b.ids]);
    return { cambiados: r.rowCount ?? 0 };
  });

  /** Cerrar: solo si la diferencia es cero. Lo marcado queda conciliado. */
  app.post("/central/bancos/conciliaciones/:id/cerrar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const cx = await pool.connect();
    try {
      await cx.query("BEGIN");
      const c = (await cx.query<{ cuenta_id: string; saldo_banco: string; estado: string; saldo_inicial: string }>(
        `SELECT c.cuenta_id, c.saldo_banco::text, c.estado, b.saldo_inicial::text FROM bancos_conciliaciones c JOIN bancos_cuentas b ON b.id = c.cuenta_id
          WHERE c.id = $1 AND c.empresa_id = $2 FOR UPDATE OF c, b`, [id, empresaId])).rows[0];
      if (!c) throw new ErrorNegocio("No existe esa conciliación", 404);
      if (c.estado !== "ABIERTA") throw new ErrorNegocio("Esa conciliación ya está cerrada");
      const s = (await cx.query<{ antes: string; marcado: string }>(
        `SELECT COALESCE(SUM(monto) FILTER (WHERE conciliado), 0)::text AS antes,
                COALESCE(SUM(monto) FILTER (WHERE NOT conciliado AND conciliacion_id = $2), 0)::text AS marcado
           FROM bancos_movimientos WHERE cuenta_id = $1 AND NOT anulado`, [c.cuenta_id, id])).rows[0]!;
      const { diferencia } = cuadre({ saldoInicial: c.saldo_inicial, conciliadoAntes: s.antes, marcado: s.marcado, saldoBanco: c.saldo_banco, libros: 0 });
      if (!new Decimal(diferencia).isZero()) throw new ErrorNegocio(`Todavía hay una diferencia de ${diferencia} con el banco: revise lo marcado o anote lo que falta`);
      await cx.query("UPDATE bancos_movimientos SET conciliado = true WHERE conciliacion_id = $1 AND NOT anulado", [id]);
      await cx.query("UPDATE bancos_movimientos SET conciliacion_id = NULL WHERE conciliacion_id = $1 AND anulado", [id]);
      await cx.query("UPDATE bancos_conciliaciones SET estado = 'CERRADA', cerrada_por = $2, cerrada_en = now() WHERE id = $1", [id, usuarioDe(req)]);
      await cx.query("COMMIT");
    } catch (e) { await cx.query("ROLLBACK"); throw e; } finally { cx.release(); }
    return { ok: true };
  });

  /** Descartar la abierta: se desmarca todo y se borra (no dejó nada conciliado) */
  app.post("/central/bancos/conciliaciones/:id/descartar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    await abiertaDe(empresaDe(req), id);
    const cx = await pool.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("UPDATE bancos_movimientos SET conciliacion_id = NULL WHERE conciliacion_id = $1 AND NOT conciliado", [id]);
      await cx.query("DELETE FROM bancos_conciliaciones WHERE id = $1 AND estado = 'ABIERTA'", [id]);
      await cx.query("COMMIT");
    } catch (e) { await cx.query("ROLLBACK"); throw e; } finally { cx.release(); }
    return { ok: true };
  });

  /** Reabrir la última conciliación cerrada de la cuenta (para corregir un error), si no hay otra abierta */
  app.post("/central/bancos/conciliaciones/:id/reabrir", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const c = await conciliacionDe(empresaDe(req), id);
    if (c.estado !== "CERRADA") throw new ErrorNegocio("Esa conciliación está abierta");
    const ult = await ultimaCerrada(c.cuenta_id);
    if (ult?.id !== id) throw new ErrorNegocio("Solo se puede reabrir la última conciliación de la cuenta");
    const cx = await pool.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("UPDATE bancos_conciliaciones SET estado = 'ABIERTA', cerrada_por = NULL, cerrada_en = NULL WHERE id = $1", [id]);
      await cx.query("UPDATE bancos_movimientos SET conciliado = false WHERE conciliacion_id = $1", [id]);
      await cx.query("COMMIT");
    } catch (e) {
      await cx.query("ROLLBACK");
      if ((e as { code?: string }).code === "23505") throw new ErrorNegocio("La cuenta ya tiene otra conciliación abierta: ciérrela o descártela primero");
      throw e;
    } finally { cx.release(); }
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { CATALOGO_FABRICA, USOS, compararCodigos, padreDe } from "../catalogo-fabrica.js";

/**
 * Contabilidad › Catálogo de cuentas (permiso «admin.contabilidad», también para leer).
 *  · Árbol con código jerárquico. Una cuenta nueva cuelga de una de grupo y hereda su tipo (y su naturaleza, salvo que se diga otra).
 *  · Solo las cuentas de detalle reciben asientos; las de grupo suman a sus hijas.
 *  · «Usos»: a qué cuenta de detalle va cada parte de los asientos automáticos (caja, bancos, ventas, ITBIS…).
 *  · No se borra una cuenta con hijas, con un uso asignado o con asientos; una con asientos tampoco pasa a ser de grupo.
 */
const uuid = z.string().uuid();
const codigoZ = z.string().trim().regex(/^\d{1,4}(\.\d{1,4}){0,5}$/, "Código inválido: use números separados por punto (1.1.10)");

interface Fila { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; padre_id: string | null; detalle: boolean; uso: string | null; activa: boolean; hijas: number }

export async function rutasCentralContabilidad(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const cuentaDe = async (empresaId: string, id: string) => {
    const c = (await pool.query<Fila>(
      `SELECT c.id, c.codigo, c.nombre, c.tipo, c.naturaleza, c.padre_id, c.detalle, c.uso, c.activa,
              (SELECT count(*)::int FROM cont_cuentas h WHERE h.padre_id = c.id) AS hijas
         FROM cont_cuentas c WHERE c.id = $1 AND c.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!c) throw new ErrorNegocio("No existe esa cuenta", 404);
    return c;
  };

  app.get("/central/contabilidad/cuentas", async (req) => {
    const filas = (await pool.query<Fila>(
      `SELECT c.id, c.codigo, c.nombre, c.tipo, c.naturaleza, c.padre_id, c.detalle, c.uso, c.activa,
              (SELECT count(*)::int FROM cont_cuentas h WHERE h.padre_id = c.id) AS hijas
         FROM cont_cuentas c WHERE c.empresa_id = $1`, [empresaDe(req)])).rows;
    return filas.sort((a, b) => compararCodigos(a.codigo, b.codigo)).map((c) => ({
      id: c.id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, naturaleza: c.naturaleza, padreId: c.padre_id,
      nivel: c.codigo.split(".").length, detalle: c.detalle, uso: c.uso, activa: c.activa, hijas: c.hijas,
    }));
  });

  /** Cargar el catálogo de fábrica (solo si la empresa todavía no tiene cuentas) */
  app.post("/central/contabilidad/cuentas/fabrica", async (req, rep) => {
    const empresaId = empresaDe(req);
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT id FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);
      if ((await c.query("SELECT 1 FROM cont_cuentas WHERE empresa_id = $1 LIMIT 1", [empresaId])).rowCount) throw new ErrorNegocio("La empresa ya tiene catálogo de cuentas");
      const ids = new Map<string, string>();
      for (const k of CATALOGO_FABRICA) {
        const id = uuidv7();
        ids.set(k.codigo, id);
        await c.query(
          `INSERT INTO cont_cuentas (id, empresa_id, codigo, nombre, tipo, naturaleza, padre_id, detalle, uso) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, empresaId, k.codigo, k.nombre, k.tipo, k.naturaleza, k.padre ? ids.get(k.padre) : null, k.detalle, k.uso]);
      }
      await c.query("COMMIT");
    } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
    rep.code(201);
    return { cuentas: CATALOGO_FABRICA.length };
  });

  /** Cuenta nueva: cuelga de la cuenta de grupo cuyo código es el suyo sin el último tramo (1.1.10 → 1.1) */
  app.post("/central/contabilidad/cuentas", async (req, rep) => {
    const b = z.object({
      codigo: codigoZ, nombre: z.string().trim().min(2).max(100), detalle: z.boolean().default(true),
      naturaleza: z.enum(["DEUDORA", "ACREEDORA"]).optional(),
    }).parse(req.body);
    const empresaId = empresaDe(req);
    const codPadre = padreDe(b.codigo);
    if (!codPadre) throw new ErrorNegocio("Las cuentas de primer nivel (1 Activos … 6 Gastos) ya existen: la cuenta nueva debe colgar de una de ellas");
    const padre = (await pool.query<{ id: string; tipo: string; naturaleza: string; detalle: boolean; nombre: string }>(
      "SELECT id, tipo, naturaleza, detalle, nombre FROM cont_cuentas WHERE empresa_id = $1 AND codigo = $2", [empresaId, codPadre])).rows[0];
    if (!padre) throw new ErrorNegocio(`No existe la cuenta ${codPadre}: créela primero como cuenta de grupo`);
    if (padre.detalle) throw new ErrorNegocio(`«${codPadre} ${padre.nombre}» es de detalle: márquela como de grupo para colgarle cuentas`);
    const id = uuidv7();
    try {
      await pool.query(
        `INSERT INTO cont_cuentas (id, empresa_id, codigo, nombre, tipo, naturaleza, padre_id, detalle) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, empresaId, b.codigo, b.nombre, padre.tipo, b.naturaleza ?? padre.naturaleza, padre.id, b.detalle]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw new ErrorNegocio(`Ya existe la cuenta ${b.codigo}`); throw e; }
    rep.code(201);
    return { id };
  });

  /** Cambiar nombre, naturaleza, si es de detalle o de grupo, o desactivarla */
  app.put("/central/contabilidad/cuentas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ nombre: z.string().trim().min(2).max(100), naturaleza: z.enum(["DEUDORA", "ACREEDORA"]), detalle: z.boolean(), activa: z.boolean() }).parse(req.body);
    const empresaId = empresaDe(req);
    const c = await cuentaDe(empresaId, id);
    if (!c.padre_id && (b.detalle || !b.activa)) throw new ErrorNegocio("Las cuentas de primer nivel son de grupo y siempre están activas");
    if (b.detalle && c.hijas > 0) throw new ErrorNegocio("Tiene cuentas debajo: no puede ser de detalle");
    const conAsientos = async () => !!(await pool.query("SELECT 1 FROM cont_lineas WHERE cuenta_id = $1 LIMIT 1", [id])).rowCount;
    if (!b.detalle && c.detalle && await conAsientos()) throw new ErrorNegocio("Ya tiene asientos: no puede volverse de grupo (cree una cuenta nueva)");
    if (!b.detalle && c.uso) throw new ErrorNegocio("Los asientos automáticos la usan: asigne ese uso a otra cuenta antes de volverla de grupo");
    if (!b.activa && c.uso) throw new ErrorNegocio("Los asientos automáticos la usan: asigne ese uso a otra cuenta antes de desactivarla");
    if (!b.activa && (await pool.query("SELECT 1 FROM cont_cuentas WHERE padre_id = $1 AND activa", [id])).rowCount) throw new ErrorNegocio("Tiene cuentas activas debajo: desactívelas primero");
    await pool.query("UPDATE cont_cuentas SET nombre = $3, naturaleza = $4, detalle = $5, activa = $6 WHERE id = $1 AND empresa_id = $2", [id, empresaId, b.nombre, b.naturaleza, b.detalle, b.activa]);
    return { ok: true };
  });

  app.delete("/central/contabilidad/cuentas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const c = await cuentaDe(empresaId, id);
    if (!c.padre_id) throw new ErrorNegocio("Las cuentas de primer nivel no se borran");
    if (c.hijas > 0) throw new ErrorNegocio("Tiene cuentas debajo: bórrelas primero");
    if (c.uso) throw new ErrorNegocio("Los asientos automáticos la usan: asigne ese uso a otra cuenta antes de borrarla");
    if ((await pool.query("SELECT 1 FROM cont_lineas WHERE cuenta_id = $1 LIMIT 1", [id])).rowCount) throw new ErrorNegocio("Ya tiene asientos: desactívela en vez de borrarla");
    await pool.query("DELETE FROM cont_cuentas WHERE id = $1 AND empresa_id = $2", [id, empresaId]);
    return { ok: true };
  });

  /** Los usos de los asientos automáticos y la cuenta asignada a cada uno */
  app.get("/central/contabilidad/usos", async (req) => {
    const asignadas = new Map((await pool.query<{ uso: string; id: string; codigo: string; nombre: string }>(
      "SELECT uso, id, codigo, nombre FROM cont_cuentas WHERE empresa_id = $1 AND uso IS NOT NULL", [empresaDe(req)])).rows.map((r) => [r.uso, r]));
    return USOS.map((u) => {
      const c = asignadas.get(u.uso);
      return { ...u, cuenta: c ? { id: c.id, codigo: c.codigo, nombre: c.nombre } : null };
    });
  });

  /** Asignar (o quitar, con cuentaId null) la cuenta de un uso: una de detalle, activa y del tipo que pide el uso */
  app.put("/central/contabilidad/usos/:uso", async (req) => {
    const { uso } = z.object({ uso: z.string() }).parse(req.params);
    const def = USOS.find((u) => u.uso === uso);
    if (!def) throw new ErrorNegocio("No existe ese uso", 404);
    const { cuentaId } = z.object({ cuentaId: uuid.nullable() }).parse(req.body);
    const empresaId = empresaDe(req);
    if (cuentaId) {
      const c = await cuentaDe(empresaId, cuentaId);
      if (!c.detalle) throw new ErrorNegocio("Escoja una cuenta de detalle");
      if (!c.activa) throw new ErrorNegocio("Esa cuenta está desactivada");
      if (c.tipo !== def.tipo) throw new ErrorNegocio(`Para «${def.nombre}» la cuenta debe ser de ${def.tipo.toLowerCase()}`);
      if (c.uso && c.uso !== uso) throw new ErrorNegocio(`Esa cuenta ya se usa para «${USOS.find((u) => u.uso === c.uso)?.nombre ?? c.uso}»`);
    }
    const cx = await pool.connect();
    try {
      await cx.query("BEGIN");
      await cx.query("UPDATE cont_cuentas SET uso = NULL WHERE empresa_id = $1 AND uso = $2", [empresaId, uso]);
      if (cuentaId) await cx.query("UPDATE cont_cuentas SET uso = $3 WHERE id = $1 AND empresa_id = $2", [cuentaId, empresaId, uso]);
      await cx.query("COMMIT");
    } catch (e) { await cx.query("ROLLBACK"); throw e; } finally { cx.release(); }
    return { ok: true };
  });
}

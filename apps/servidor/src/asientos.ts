import type { PoolClient } from "pg";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { ErrorNegocio } from "./db.js";

/**
 * Asientos contables: la regla de partida doble y el registro, para los asientos a mano y (después) los automáticos.
 * Cada línea va al debe o al haber de una cuenta de detalle activa de la empresa; la suma del debe es igual a la del haber.
 */
export interface LineaAsiento { cuentaId: string; debe?: Decimal.Value; haber?: Decimal.Value; descripcion?: string | null }

/** Revisa la partida doble; devuelve las líneas limpias (con dos decimales) y el total */
export function cuadrarAsiento(lineas: LineaAsiento[]) {
  if (lineas.length < 2) throw new ErrorNegocio("Un asiento necesita al menos dos líneas");
  let debe = new Decimal(0), haber = new Decimal(0);
  const limpias = lineas.map((l, i) => {
    const d = new Decimal(l.debe || 0).toDecimalPlaces(2), h = new Decimal(l.haber || 0).toDecimalPlaces(2);
    if (d.isNegative() || h.isNegative()) throw new ErrorNegocio(`Línea ${i + 1}: los montos no pueden ser negativos`);
    if (d.isZero() === h.isZero()) throw new ErrorNegocio(`Línea ${i + 1}: ponga el monto en el debe o en el haber (uno solo)`);
    debe = debe.plus(d); haber = haber.plus(h);
    return { cuentaId: l.cuentaId, debe: d.toFixed(2), haber: h.toFixed(2), descripcion: l.descripcion?.trim() || null };
  });
  if (!debe.equals(haber)) throw new ErrorNegocio(`El asiento no cuadra: debe ${debe.toFixed(2)} y haber ${haber.toFixed(2)} (diferencia ${debe.minus(haber).toFixed(2)})`);
  return { lineas: limpias, total: debe.toFixed(2) };
}

type Db = Pick<PoolClient, "query">;

/** Revisa que las cuentas sean de la empresa, de detalle y estén activas */
async function revisarCuentas(c: Db, empresaId: string, ids: string[]) {
  const r = (await c.query<{ id: string; codigo: string; nombre: string; detalle: boolean; activa: boolean }>(
    "SELECT id, codigo, nombre, detalle, activa FROM cont_cuentas WHERE empresa_id = $1 AND id = ANY($2::uuid[])", [empresaId, [...new Set(ids)]])).rows;
  const porId = new Map(r.map((x) => [x.id, x]));
  for (const id of ids) {
    const k = porId.get(id);
    if (!k) throw new ErrorNegocio("Una de las cuentas no existe");
    if (!k.detalle) throw new ErrorNegocio(`«${k.codigo} ${k.nombre}» es de grupo: escoja una cuenta de detalle`);
    if (!k.activa) throw new ErrorNegocio(`«${k.codigo} ${k.nombre}» está desactivada`);
  }
}

/** Registra un asiento (dentro de la transacción del que llama) y devuelve su id y número */
export async function crearAsiento(c: Db, a: {
  empresaId: string; fecha: string; concepto: string; lineas: LineaAsiento[]; origen?: string; origenId?: string | null; sucursalId?: string | null; usuarioId: string | null;
}) {
  const { lineas, total } = cuadrarAsiento(a.lineas);
  await revisarCuentas(c, a.empresaId, lineas.map((l) => l.cuentaId));
  // el consecutivo se toma con la empresa bloqueada, para que dos asientos a la vez no saquen el mismo número
  await c.query("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [a.empresaId]);
  const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM cont_asientos WHERE empresa_id = $1", [a.empresaId])).rows[0]!.n;
  const id = uuidv7();
  await c.query(
    `INSERT INTO cont_asientos (id, empresa_id, numero, fecha, concepto, origen, origen_id, sucursal_id, total, usuario_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [id, a.empresaId, numero, a.fecha, a.concepto.trim(), a.origen ?? "MANUAL", a.origenId ?? null, a.sucursalId ?? null, total, a.usuarioId]);
  await insertarLineas(c, id, lineas);
  return { id, numero };
}

/** Cambia fecha, concepto y líneas de un asiento hecho a mano */
export async function reemplazarAsiento(c: Db, empresaId: string, id: string, a: { fecha: string; concepto: string; lineas: LineaAsiento[] }) {
  const { lineas, total } = cuadrarAsiento(a.lineas);
  await revisarCuentas(c, empresaId, lineas.map((l) => l.cuentaId));
  await c.query("UPDATE cont_asientos SET fecha = $3, concepto = $4, total = $5, editado_en = now() WHERE id = $1 AND empresa_id = $2", [id, empresaId, a.fecha, a.concepto.trim(), total]);
  await c.query("DELETE FROM cont_lineas WHERE asiento_id = $1", [id]);
  await insertarLineas(c, id, lineas);
}

async function insertarLineas(c: Db, asientoId: string, lineas: { cuentaId: string; debe: string; haber: string; descripcion: string | null }[]) {
  let orden = 0;
  for (const l of lineas) {
    await c.query("INSERT INTO cont_lineas (id, asiento_id, cuenta_id, orden, debe, haber, descripcion) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [uuidv7(), asientoId, l.cuentaId, ++orden, l.debe, l.haber, l.descripcion]);
  }
}

/** Saldo según la naturaleza de la cuenta: deudora = debe − haber; acreedora = haber − debe */
export const saldoSegun = (naturaleza: string, debe: Decimal.Value, haber: Decimal.Value) =>
  naturaleza === "DEUDORA" ? new Decimal(debe).minus(haber) : new Decimal(haber).minus(debe);

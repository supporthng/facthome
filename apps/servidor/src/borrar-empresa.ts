import type { PoolClient } from "pg";
import { ErrorNegocio } from "./db.js";

const id = (s: string) => `"${s.replace(/"/g, '""')}"`;

/**
 * Borra una empresa completa con todo lo suyo, en la transacción que recibe. Hoy solo se usa para la empresa de prueba.
 *
 * Cómo sabe qué es «suyo», sin una lista de tablas que se quede vieja:
 *   1. la fila de la empresa y toda fila con empresa_id de esa empresa;
 *   2. y, repitiendo hasta que no aparezca nada nuevo, toda fila que apunte (llave foránea) a una fila ya marcada.
 * Solo baja por las llaves (de la empresa a sus sucursales, de la venta a sus líneas…), nunca sube: lo compartido y lo de
 * otras empresas no se toca. Luego borra tabla por tabla, en el orden que piden las llaves.
 * Las tablas inmutables lo permiten solo con facthome.borrando_empresa_prueba (migración 0233), puesto aquí con SET LOCAL.
 */
export async function borrarEmpresaCompleta(c: PoolClient, empresaId: string): Promise<{ filas: number; tablas: number }> {
  await c.query("SET LOCAL facthome.borrando_empresa_prueba = 'si'");
  await c.query("CREATE TEMP TABLE _borrar (tabla oid NOT NULL, fila tid NOT NULL, PRIMARY KEY (tabla, fila)) ON COMMIT DROP");

  // Llaves foráneas del esquema (las de cada partición vienen de la del padre: se toma solo la del padre)
  const fks = (await c.query<{ hijo: string; padre: string; ch: string[]; cp: string[]; nulable: boolean }>(`
    SELECT con.conrelid::regclass::text AS hijo, con.confrelid::regclass::text AS padre,
           NOT EXISTS (SELECT 1 FROM unnest(con.conkey) k(n) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n WHERE a.attnotnull) AS nulable,
           array(SELECT a.attname::text FROM unnest(con.conkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.o) AS ch,
           array(SELECT a.attname::text FROM unnest(con.confkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.o) AS cp
      FROM pg_constraint con JOIN pg_namespace ns ON ns.oid = con.connamespace
     WHERE con.contype = 'f' AND ns.nspname = 'public' AND con.conparentid = 0`)).rows;
  const conEmpresa = (await c.query<{ t: string }>(`
    SELECT c.oid::regclass::text AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'empresa_id' AND NOT a.attisdropped
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition`)).rows.map((r) => r.t);

  // 1 y 2. Marcar lo que es de la empresa (se repite si un borrado cambió filas: un disparador que actualiza otra tabla
  // mueve la fila y su marca deja de servir)
  const marcar = async () => {
    await c.query("TRUNCATE _borrar");
    // 1. Semillas (tableoid: en una tabla particionada, la fila es de su partición)
    await c.query("INSERT INTO _borrar SELECT tableoid, ctid FROM empresas WHERE id = $1", [empresaId]);
    for (const t of conEmpresa) {
      await c.query(`INSERT INTO _borrar SELECT tableoid, ctid FROM ${t} WHERE empresa_id = $1 ON CONFLICT DO NOTHING`, [empresaId]);
    }
    // 2. Cierre: lo que apunta a algo marcado también se va
    for (let vuelta = 0; ; vuelta++) {
      if (vuelta > 50) throw new ErrorNegocio("No se pudo calcular lo que hay que borrar de la empresa");
      let nuevas = 0;
      for (const f of fks) {
        const on = f.ch.map((col, i) => `h.${id(col)} = p.${id(f.cp[i])}`).join(" AND ");
        const r = await c.query(`
          INSERT INTO _borrar SELECT h.tableoid, h.ctid FROM ${f.hijo} h JOIN ${f.padre} p ON ${on}
            JOIN _borrar b ON b.tabla = p.tableoid AND b.fila = p.ctid
          ON CONFLICT DO NOTHING`);
        nuevas += r.rowCount ?? 0;
      }
      if (!nuevas) break;
    }
  };
  await marcar();

  // 3. Borrar tabla por tabla; la que todavía tiene filas que le apuntan espera a la siguiente vuelta
  const marcadas = async (): Promise<Set<string>> => new Set<string>((await c.query<{ t: string }>("SELECT DISTINCT tabla::regclass::text AS t FROM _borrar")).rows.map((r) => r.t));
  let pendientes: Set<string> = await marcadas();
  const tablas = pendientes.size;
  let filas = 0;
  let remarcar = 0;
  const trabas = new Map<string, string>();
  while (pendientes.size) {
    let avance = false;
    // Primero las tablas a las que ya no les apunta ninguna otra pendiente (hijos antes que padres)
    const libres = [...pendientes].filter((t) => !fks.some((f) => f.padre === t && f.hijo !== t && pendientes.has(f.hijo)));
    for (const t of libres.length ? libres : [...pendientes]) {
      await c.query("SAVEPOINT borrar_tabla");
      try {
        const r = await c.query(`DELETE FROM ${t} WHERE ctid IN (SELECT fila FROM _borrar WHERE tabla = '${t.replace(/'/g, "''")}'::regclass)`);
        await c.query("RELEASE SAVEPOINT borrar_tabla");
        filas += r.rowCount ?? 0;
        pendientes.delete(t);
        avance = true;
      } catch (e) {
        await c.query("ROLLBACK TO SAVEPOINT borrar_tabla");
        if ((e as { code?: string }).code !== "23503") throw e; // solo se espera por llaves foráneas
        const x = e as { constraint?: string; detail?: string };
        trabas.set(t, `${x.constraint ?? "?"}: ${x.detail ?? ""}`);
      }
    }
    if (!avance) {
      // Trabado: algún borrado actualizó filas (disparadores). Se vuelve a marcar lo que queda de la empresa y se sigue.
      if (++remarcar > 5) throw new ErrorNegocio(`No se pudo borrar la empresa: quedan datos enlazados en ${[...pendientes].map((t) => `${t} (${trabas.get(t) ?? "?"})`).join("; ")}`);
      // Ciclos (la empresa apunta a su producto «flete» y el producto a la empresa): se sueltan las llaves opcionales
      // entre filas que se van a borrar de todos modos
      for (const f of fks.filter((x) => x.nulable && pendientes.has(x.hijo) && pendientes.has(x.padre))) {
        await c.query("SAVEPOINT soltar");
        try {
          await c.query(`UPDATE ${f.hijo} SET ${f.ch.map((col) => `${id(col)} = NULL`).join(", ")}
            WHERE ctid IN (SELECT fila FROM _borrar WHERE tabla = '${f.hijo.replace(/'/g, "''")}'::regclass) AND ${f.ch.map((col) => `${id(col)} IS NOT NULL`).join(" AND ")}`);
          await c.query("RELEASE SAVEPOINT soltar");
        } catch { await c.query("ROLLBACK TO SAVEPOINT soltar"); } // tabla inmutable o con regla propia: se deja
      }
      await marcar();
      pendientes = await marcadas();
    }
  }
  return { filas, tablas };
}

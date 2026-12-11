import { uuidv7 } from "@facthome/compartido";

/**
 * Roles que trae de fábrica cada empresa nueva, además de Administrador, Supervisor y Cajero. Se pueden cambiar o borrar en
 * Usuarios y roles; el servidor central se los agrega una vez a las empresas que ya existían (asegurarRolesFabrica).
 */
export const ROLES_FABRICA: { nombre: string; permisos: string[] }[] = [
  { nombre: "Gerente de tienda", permisos: [
    "venta.crear", "venta.descuento", "venta.precio", "venta.anular", "venta.corregir", "venta.bajo_minimo", "venta.credito", "cliente.precio",
    "caja.retiro", "caja.salir", "caja.gasto", "cxc.abono",
    "admin.productos", "admin.precios", "admin.compras", "admin.inventario", "admin.traspasos", "admin.recibir", "admin.clientes", "admin.crm", "admin.cotizaciones",
    "admin.cierres", "admin.pedidos", "admin.vender", "admin.comisiones", "admin.apartados", "admin.servicio", "admin.entregas", "admin.facturas",
    "admin.reportes", "admin.cobros", "admin.cajachica"] },
  { nombre: "Encargado de cobros", permisos: ["cxc.abono", "admin.cxc", "admin.cobros", "admin.cobranza", "admin.clientes", "admin.reportes"] },
  { nombre: "Cobrador", permisos: ["cxc.abono", "admin.cobranza"] },
  { nombre: "Vendedor", permisos: ["venta.crear", "admin.vender", "admin.cotizaciones", "admin.clientes", "admin.crm", "admin.apartados", "admin.pedidos"] },
  { nombre: "Contabilidad y finanzas", permisos: ["admin.contabilidad", "admin.cxp", "admin.bancos", "admin.cajachica", "admin.cierres", "admin.fiscal", "admin.reportes", "admin.facturas", "admin.compras"] },
];

/** Crea los roles de fábrica en una empresa nueva */
export async function crearRolesFabrica(q: (sql: string, p: unknown[]) => Promise<unknown>, empresaId: string) {
  for (const r of ROLES_FABRICA) await q("INSERT INTO roles (id, empresa_id, nombre, permisos) VALUES ($1,$2,$3,$4)", [uuidv7(), empresaId, r.nombre, r.permisos]);
  await q("UPDATE empresas SET roles_fabrica = true WHERE id = $1", [empresaId]);
}

/**
 * En el servidor central, al arrancar: a cada empresa que todavía no los recibió le agrega los roles de fábrica que no tenga
 * (por nombre, sin tocar los que ya existen) y la marca, para no volver a crear un rol que el dueño borró después.
 */
export async function asegurarRolesFabrica(pool: { query: (sql: string, p?: unknown[]) => Promise<{ rows: { id: string }[] }> }) {
  const empresas = (await pool.query("SELECT id FROM empresas WHERE NOT roles_fabrica")).rows;
  for (const e of empresas) {
    for (const r of ROLES_FABRICA) {
      await pool.query(
        `INSERT INTO roles (id, empresa_id, nombre, permisos) SELECT $1, $2, $3::text, $4
          WHERE NOT EXISTS (SELECT 1 FROM roles WHERE empresa_id = $2 AND lower(nombre) = lower($3::text))`, [uuidv7(), e.id, r.nombre, r.permisos]);
    }
    await pool.query("UPDATE empresas SET roles_fabrica = true WHERE id = $1", [e.id]);
  }
  return empresas.length;
}

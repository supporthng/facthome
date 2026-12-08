import type { FastifyInstance } from "fastify";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { config } from "../config.js";
import { DEMO, cargarDemostracion } from "../semilla.js";

/**
 * Empresa de prueba: «Mueblería Demo», con sus sucursales, cajas, usuarios, productos, clientes, planes de financiamiento y
 * facturación electrónica simulada (datos inventados). Es una empresa aparte de la real: sus ventas y movimientos no se mezclan.
 * Se entra con su propio usuario (admin / admin1234) y, en la caja, con los PIN de prueba. Se puede apagar y volver a encender.
 * Crearla o apagarla pide el permiso de administrador completo («*», el que corresponde por defecto a lo que no tiene permiso propio).
 */
export async function rutasCentralEmpresaPrueba(app: FastifyInstance) {
  const estado = async () => (await pool.query<{ activo: boolean }>("SELECT activo FROM empresas WHERE id = $1", [DEMO.empresa])).rows[0] ?? null;
  const acceso = { usuario: "admin", clave: "admin1234", pinCaja: { "María (cajera)": "1111", "Carlos (supervisor)": "4321", Administrador: "1234" } };

  app.get("/central/empresa-prueba", async () => {
    const e = await estado();
    return { existe: !!e, activa: !!e?.activo, permitida: config.modo === "central", ...(e ? { acceso } : {}) };
  });

  app.post("/central/empresa-prueba", async () => {
    if (config.modo !== "central") throw new ErrorNegocio("La empresa de prueba se crea en el servidor principal");
    const creada = await enTransaccion((c) => cargarDemostracion(c));
    if (!creada) await pool.query("UPDATE empresas SET activo = true WHERE id = $1", [DEMO.empresa]);
    return { creada, activa: true, acceso };
  });

  /** Apagar la empresa de prueba: no se puede entrar a ella ni aparece al elegir empresa (sus datos se conservan) */
  app.post("/central/empresa-prueba/apagar", async () => {
    const r = await pool.query("UPDATE empresas SET activo = false WHERE id = $1 AND activo", [DEMO.empresa]);
    if (!r.rowCount) throw new ErrorNegocio("La empresa de prueba no está encendida", 404);
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { config } from "../config.js";
import { DEMO, cargarDemostracion } from "../semilla.js";
import { cargarHistoriaPrueba } from "./datos-prueba.js";
import { borrarEmpresaCompleta } from "../borrar-empresa.js";

/**
 * Empresa de prueba: «Mueblería Demo», con sus sucursales, cajas, usuarios, productos, clientes, planes de financiamiento,
 * facturación electrónica simulada y una historia de tienda que ya trabaja: contratos al día y atrasados, cobrador, ventas por
 * cobrar, apartados e interesados (datos inventados). Al volver a encenderla, la historia se agrega si le faltaba. Es una empresa aparte de la real: sus ventas y movimientos no se mezclan.
 * Se entra con su propio usuario (admin / admin1234) y, en la caja, con los PIN de prueba. Se puede apagar y volver a encender,
 * o borrar del todo cuando ya no hace falta (para empezar solo con los datos reales); se puede volver a crear.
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
    // La demostración y, encima, su historia (más productos, 40 clientes, contratos al día y atrasados, cobrador, caja, apartados y CRM)
    const r = await enTransaccion(async (c) => {
      const creada = await cargarDemostracion(c);
      const historia = await cargarHistoriaPrueba(c, DEMO.empresa, DEMO.admin);
      return { creada, historia };
    });
    if (!r.creada) await pool.query("UPDATE empresas SET activo = true WHERE id = $1", [DEMO.empresa]);
    return { ...r, activa: true, acceso };
  });

  /** Apagar la empresa de prueba: no se puede entrar a ella ni aparece al elegir empresa (sus datos se conservan) */
  app.post("/central/empresa-prueba/apagar", async () => {
    const r = await pool.query("UPDATE empresas SET activo = false WHERE id = $1 AND activo", [DEMO.empresa]);
    if (!r.rowCount) throw new ErrorNegocio("La empresa de prueba no está encendida", 404);
    return { ok: true };
  });

  /** Borrar la empresa de prueba con todos sus datos (ventas, contratos, clientes, productos, usuarios…). La real no se toca. */
  app.post("/central/empresa-prueba/borrar", async (req) => {
    if (req.headers["x-empresa-id"] === DEMO.empresa) throw new ErrorNegocio("Para borrar la empresa de prueba, entre con su empresa real.");
    if (!(await estado())) throw new ErrorNegocio("No hay empresa de prueba que borrar", 404);
    const r = await enTransaccion((c) => borrarEmpresaCompleta(c, DEMO.empresa));
    return { ok: true, ...r };
  });
}

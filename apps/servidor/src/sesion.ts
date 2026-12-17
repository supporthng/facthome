import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

/**
 * Inicio de sesión y permisos.
 *
 *  - Administración: usuario + contraseña → sesión firmada (12 horas).
 *  - Caja: el cajero elige su nombre y teclea su PIN → sesión de esa caja (16 horas).
 *  - Servidor de sucursal → nube: clave de conexión propia de cada sucursal.
 *
 * Las sesiones son textos firmados con HMAC (no se guardan en la base): así
 * funcionan igual en Vercel (muchas instancias) y en el servidor local.
 */
const scrypt = promisify(scryptCb) as (clave: string, sal: Buffer, largo: number) => Promise<Buffer>;
const secreto = () => process.env.SESION_SECRETO ?? process.env.PIN_SECRETO ?? "facthome-desarrollo-cambiar-en-produccion";

// --------------------------------------------------------------- Contraseñas
export async function hashClave(clave: string) {
  const sal = randomBytes(16);
  const h = await scrypt(clave, sal, 32);
  return `scrypt$${sal.toString("base64url")}$${h.toString("base64url")}`;
}

export async function verificarClave(clave: string, guardado: string | null | undefined) {
  if (!guardado?.startsWith("scrypt$")) return false;
  const [, sal, h] = guardado.split("$");
  const calc = await scrypt(clave, Buffer.from(sal, "base64url"), 32);
  const esperado = Buffer.from(h, "base64url");
  return esperado.length === calc.length && timingSafeEqual(esperado, calc);
}

/** Contraseñas de la administración (las que entran por internet): 8 caracteres o más y nada obvio. Los PIN de caja son otra cosa. */
const CLAVES_OBVIAS = new Set(["12345678", "123456789", "1234567890", "password", "contrasena", "contraseña", "admin1234", "qwertyui", "qwerty123", "11111111", "00000000", "abcd1234", "facthome1", "facthome123"]);
export function claveSegura(clave: string) {
  if (clave.length < 8) return "La contraseña debe tener al menos 8 caracteres";
  if (/^(.)\1+$/.test(clave) || CLAVES_OBVIAS.has(clave.toLowerCase())) return "Esa contraseña es demasiado fácil de adivinar: elija otra";
  return null;
}

// --------------------------------------------------------------- Sesiones
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const firmar = (cuerpo: string) => createHmac("sha256", secreto()).update(`sesion:${cuerpo}`).digest("base64url");

export interface SesionAdmin { t: "admin"; u: string; e: string; n: string; p: string[]; exp: number }
export interface SesionCaja { t: "caja"; u: string; e: string; c: string; n: string; p: string[]; exp: number }
export type Sesion = SesionAdmin | SesionCaja;

/**
 * Sucursales que puede ver/operar el usuario de la administración (null = todas).
 * Lo pone el gancho de sesiones en la cabecera x-sucursales, nunca el navegador.
 */
export function sucursalesDe(req: { headers: Record<string, unknown> }): string[] | null {
  const h = req.headers["x-sucursales"];
  return typeof h === "string" && h ? h.split(",") : null;
}

export function crearToken(s: Omit<SesionAdmin, "exp"> | Omit<SesionCaja, "exp">, horas: number) {
  const cuerpo = b64(JSON.stringify({ ...s, exp: Date.now() + horas * 3600_000 }));
  return `${cuerpo}.${firmar(cuerpo)}`;
}

export function leerToken(token: string | undefined | null): Sesion | null {
  if (!token) return null;
  const [cuerpo, firma] = token.split(".");
  if (!cuerpo || !firma) return null;
  const esperada = firmar(cuerpo);
  if (firma.length !== esperada.length || !timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  try {
    const s = JSON.parse(Buffer.from(cuerpo, "base64url").toString()) as Sesion;
    return s.exp > Date.now() ? s : null;
  } catch {
    return null;
  }
}

// «admin.cxc» (cuentas por cobrar completas) incluye «admin.cobros» (solo cobrar y dar seguimiento): los roles que ya lo tenían siguen igual.
export const tienePermiso = (permisos: string[], p: string) =>
  permisos.includes("*") || permisos.includes(p) || (p === "admin.cobros" && permisos.includes("admin.cxc"));

// --------------------------------------------------------------- Catálogo de permisos
/** Lo que se puede marcar en cada rol (pantalla Usuarios y roles). */
export const PERMISOS: { id: string; grupo: "Caja" | "Administración"; nombre: string }[] = [
  { id: "venta.crear", grupo: "Caja", nombre: "Vender y abrir/cerrar su turno" },
  { id: "venta.descuento", grupo: "Caja", nombre: "Aprobar descuentos" },
  { id: "venta.precio", grupo: "Caja", nombre: "Aprobar cambio de precio (los 3 precios definidos)" },
  { id: "venta.anular", grupo: "Caja", nombre: "Aprobar anulaciones" },
  { id: "venta.corregir", grupo: "Caja", nombre: "Aprobar correcciones de factura" },
  { id: "venta.bajo_minimo", grupo: "Caja", nombre: "Autorizar vender bajo el precio mínimo o pasar el descuento máximo" },
  { id: "cliente.precio", grupo: "Caja", nombre: "Cambiar el nivel de precio de un cliente" },
  { id: "caja.retiro", grupo: "Caja", nombre: "Aprobar retiros de efectivo" },
  { id: "caja.salir", grupo: "Caja", nombre: "Aprobar que se cierre la caja con el turno abierto" },
  { id: "caja.cambiar_servidor", grupo: "Caja", nombre: "Cambiar la caja de servidor (solo administradores)" },
  { id: "caja.gasto", grupo: "Caja", nombre: "Aprobar gastos pagados desde la caja" },
  { id: "venta.credito", grupo: "Caja", nombre: "Vender a crédito (sin este permiso la caja pide el PIN de un supervisor)" },
  { id: "cxc.abono", grupo: "Caja", nombre: "Cobrar abonos de clientes a crédito" },
  { id: "admin.productos", grupo: "Administración", nombre: "Productos, categorías y proveedores" },
  { id: "admin.precios", grupo: "Administración", nombre: "Precios" },
  { id: "admin.compras", grupo: "Administración", nombre: "Registrar compras" },
  { id: "admin.inventario", grupo: "Administración", nombre: "Ajustes, conteos y mínimos" },
  { id: "admin.traspasos", grupo: "Administración", nombre: "Pedidos y despacho de traspasos" },
  { id: "admin.recibir", grupo: "Administración", nombre: "Recibir traspasos en su tienda" },
  { id: "admin.cxc", grupo: "Administración", nombre: "Cuentas por cobrar" },
  { id: "admin.cxp", grupo: "Administración", nombre: "Cuentas por pagar: lo que se debe a proveedores, pagos y anulaciones" },
  { id: "admin.bancos", grupo: "Administración", nombre: "Bancos: cuentas, saldos, depósitos, retiros y transferencias; crear y reponer la caja chica" },
  { id: "admin.cajachica", grupo: "Administración", nombre: "Caja chica: anotar gastos, arqueo y anular gastos sin reponer" },
  { id: "admin.contabilidad", grupo: "Administración", nombre: "Contabilidad: catálogo de cuentas, asientos y estados financieros" },
  { id: "admin.crm", grupo: "Administración", nombre: "Interesados (CRM): registrar, dar seguimiento y ver el embudo de ventas" },
  { id: "admin.nomina", grupo: "Administración", nombre: "Recursos humanos: empleados, salarios y nómina" },
  { id: "admin.cobros", grupo: "Administración", nombre: "Cobros y mora: ver las cuentas de los clientes, cobrar abonos y dar seguimiento (sin anular, ajustar, cambiar planes ni recuperar mercancía)" },
  { id: "admin.clientes", grupo: "Administración", nombre: "Clientes y su nivel de precio" },
  { id: "admin.cotizaciones", grupo: "Administración", nombre: "Cotizaciones: preparar y enviar por correo" },
  { id: "admin.cierres", grupo: "Administración", nombre: "Cierres de caja: ver cuadres de todos, revisar diferencias y registrar depósitos" },
  { id: "admin.pedidos", grupo: "Administración", nombre: "Pedidos de clientes" },
  { id: "admin.vender", grupo: "Administración", nombre: "Vender: armar la venta y enviarla a una caja para cobrar (vendedor: sin acceso a compras, precios ni reportes)" },
  { id: "admin.comisiones", grupo: "Administración", nombre: "Comisiones de vendedores: configurar porcentajes, ver y liquidar" },
  { id: "admin.cobranza", grupo: "Administración", nombre: "Cobranza: ruta de cobro, asignar cobradores y registrar gestiones" },
  { id: "admin.apartados", grupo: "Administración", nombre: "Apartados: apartar mercancía, recibir abonos, completar o cancelar" },
  { id: "admin.servicio", grupo: "Administración", nombre: "Servicio técnico: órdenes de servicio y garantías" },
  { id: "admin.entregas", grupo: "Administración", nombre: "Entregas: programar, asignar chofer y registrar la entrega de mercancía a clientes" },
  { id: "admin.facturas", grupo: "Administración", nombre: "Facturas: buscar, reimprimir, modificar (la anulación pide permiso de supervisor)" },
  { id: "admin.reportes", grupo: "Administración", nombre: "Ver reportes y resumen" },
  { id: "admin.fiscal", grupo: "Administración", nombre: "Facturación electrónica y padrón" },
  { id: "admin.config", grupo: "Administración", nombre: "Sucursales, terminales y marca" },
  { id: "admin.usuarios", grupo: "Administración", nombre: "Usuarios, roles y contraseñas" },
];

/**
 * Permiso que exige cada ruta de la administración.
 * Lectura (GET): basta con tener sesión, salvo usuarios/roles.
 * Escritura: el permiso de la sección. null = cualquier usuario con sesión.
 */
export function permisoDeRuta(metodo: string, ruta: string): string | null {
  const escribe = metodo !== "GET" && metodo !== "HEAD";
  if (ruta.startsWith("/central/sesion")) return null; // cada usuario maneja su propia contraseña y verificación
  // Entregan secretos (clave de los respaldos en la nube, archivo de licencia): solo el administrador principal, también para leer
  if (/^\/central\/(restaurar-respaldo|licencia\/archivo)(\/|$)/.test(ruta)) return "*";
  if (/^\/central\/portal\/videos(\/|$)/.test(ruta)) return "*"; // generar voz con IA gasta crédito del proveedor: solo el administrador principal
  if (ruta.startsWith("/central/usuarios") || ruta.startsWith("/central/roles")) return "admin.usuarios";
  if (/^\/central\/por-cobrar-todas(\/|$)/.test(ruta)) return "admin.facturas"; // supervisión: ve y anula lo pendiente de todos los vendedores
  if (/^\/central\/(ventas|por-cobrar)(\/|$)/.test(ruta)) return "admin.vender"; // el vendedor: arma la venta y la envía a caja
  if (/^\/central\/mi-turno(\/|$)/.test(ruta)) return "venta.crear"; // modo «una sola persona»: abrir y cerrar su turno desde la administración
  if (/^\/central\/(facturas|series)(\/|$)/.test(ruta)) return "admin.facturas";
  if (/^\/central\/impuestos(\/|$)/.test(ruta) && escribe) return "admin.fiscal"; // los impuestos se editan con el permiso fiscal; leerlos basta con sesión
  if (/^\/central\/cierres(\/|$)/.test(ruta)) return "admin.cierres"; // también leer: muestra el cuadre de todos los cajeros
  if (/^\/central\/estadisticas(\/|$)/.test(ruta)) return "admin.reportes"; // las estadísticas muestran ventas y márgenes de todo el negocio
  if (/^\/central\/apartados(\/|$)/.test(ruta)) return "admin.apartados"; // también leer: muestra lo abonado por cada cliente
  if (/^\/central\/bancos(\/|$)/.test(ruta)) return "admin.bancos"; // saldos y movimientos de las cuentas de la empresa (también leer)
  if (/^\/central\/crm(\/|$)/.test(ruta)) return "admin.crm"; // interesados y su seguimiento (también leer)
  if (/^\/central\/nomina(\/|$)/.test(ruta)) return "admin.nomina"; // empleados y salarios (también leer)
  if (/^\/central\/dgii(\/|$)/.test(ruta)) return "admin.fiscal"; // formatos 606, 607 y 608 (también leer)
  if (/^\/central\/contabilidad(\/|$)/.test(ruta)) return "admin.contabilidad"; // catálogo, asientos y estados (también leer)
  if (/^\/central\/caja-chica(\/|$)/.test(ruta)) return "admin.cajachica"; // el responsable de la caja chica (también leer)
  if (/^\/central\/cxp(\/|$)/.test(ruta)) return "admin.cxp"; // lo que se debe a proveedores y sus pagos (también leer)
  if (/^\/central\/cobrador(\/|$)/.test(ruta)) return "admin.cobranza"; // la app del cobrador: su ruta y sus cobros (también leer)
  if (/^\/central\/cxc\/solicitudes\/[^/]+\/cedula$/.test(ruta)) return "admin.cxc"; // fotos de la cédula del cliente: solo quien revisa el crédito, también para verlas
  if (/^\/central\/cxc\/solicitudes\/[^/]+\/evaluacion$/.test(ruta)) return "admin.cxc"; // puntaje e historial de pagos del cliente: solo quien revisa el crédito
  if (!escribe) return null;
  if (/^\/central\/traspasos\/[^/]+\/recibir$/.test(ruta)) return "admin.recibir";
  const mapa: [RegExp, string][] = [
    [/^\/central\/(productos|categorias|proveedores|colecciones)/, "admin.productos"],
    [/^\/central\/(precios|niveles-precio|empresa\/precios-por-sucursal)/, "admin.precios"],
    [/^\/central\/(compras|ordenes-compra)/, "admin.compras"],
    [/^\/central\/(inventario|ajustes|conteos|productos-existencia|ubicaciones)/, "admin.inventario"],
    [/^\/central\/(traspasos|pedidos-sucursal)/, "admin.traspasos"],
    // Cajero de cobros: cobra abonos y da seguimiento a la mora. Anular abonos, ajustes, límites, planes, mora, recuperaciones y la configuración siguen en admin.cxc.
    [/^\/central\/cxc\/[^/]+\/(abonos|promesas|enviar-estado|planes\/previsualizar)$/, "admin.cobros"],
    [/^\/central\/cxc-promesas\/[^/]+$/, "admin.cobros"],
    [/^\/central\/cxc/, "admin.cxc"],
    [/^\/central\/entregas/, "admin.entregas"],
    [/^\/central\/servicio/, "admin.servicio"],
    [/^\/central\/comisiones/, "admin.comisiones"],
    [/^\/central\/cobranza/, "admin.cobranza"],
    [/^\/central\/clientes/, "admin.clientes"],
    [/^\/central\/lite\//, "admin.reportes"], // Inicio de FactHome Lite: ventas, cobros y cartera del día
    [/^\/central\/rnc\//, "admin.clientes"], // buscar en el padrón de la DGII al crear un cliente (también desde la factura)
    [/^\/central\/cotizaciones/, "admin.cotizaciones"],
    [/^\/central\/cierres/, "admin.cierres"],
    [/^\/central\/pedidos(\/|$)/, "admin.pedidos"],
    [/^\/central\/(fiscal|padron)/, "admin.fiscal"],
    [/^\/central\/(sucursales|terminales|marca|incidentes|correo|alta|respaldos)/, "admin.config"],
  ];
  return mapa.find(([re]) => re.test(ruta))?.[1] ?? "*";
}

/** Puede entrar a la administración quien tenga al menos un permiso de administración. */
export const puedeAdministrar = (permisos: string[]) => permisos.includes("*") || permisos.some((p) => p.startsWith("admin."));

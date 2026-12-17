import { contextoCaja } from "./contexto.js";
import { protegerWeb } from "./seguridad-web.js";
import { rutaConsultaMovil } from "./rutas/verificador.js";
import { soloEnLaNube } from "./solo-en-la-nube.js";
import { rutasActualizacion } from "./actualizacion.js";
import { permitidoPorTunel, tunelActivo, vieneDelTunel } from "./tunel.js";
import { rutasCentralCorreo } from "./rutas/central-correo.js";
import { rutasRecuperarClave } from "./rutas/recuperar-clave.js";
import { rutasCentralAlta } from "./rutas/central-alta.js";
import { rutasPortal } from "./licencia/portal.js";
import { rutasPortalRespaldo } from "./respaldo/portal.js";
import { rutasCentralCotizaciones } from "./rutas/central-cotizaciones.js";
import { rutasCentralCierres } from "./rutas/central-cierres.js";
import { rutasCentralEmpresas } from "./rutas/central-empresas.js";
import { rutasDgiiPublico } from "./rutas/dgii-publico.js";
import { rutasPortalLector } from "./lector/portal.js";
import { rutasPortalGastos } from "./licencia/gastos.js";
import { rutasPortalVideos } from "./licencia/videos.js";
import { rutasLectorFacturas } from "./lector/central.js";
import { rutasComprasBorradores } from "./rutas/central-compras-borradores.js";
import { rutasRespaldos, rutasRestaurarRespaldo } from "./respaldo/respaldo.js";
import { rutasInicio } from "./rutas/inicio.js";
import { rutasLicenciaCentral, rutasLicenciaSucursal, estadoLicencia } from "./licencia/cliente.js";
import { moduloQueFalta } from "@facthome/compartido";
import { rutasAltaLocal } from "./sync/alta.js";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import { ZodError } from "zod";
import { pool, ErrorNegocio } from "./db.js";
import { rutasProductos } from "./rutas/productos.js";
import { rutasCajaColecciones } from "./rutas/caja-colecciones.js";
import { rutasTurnos } from "./rutas/turnos.js";
import { rutasVentas } from "./rutas/ventas.js";
import { rutasReportes } from "./rutas/reportes.js";
import { rutasTraspasos } from "./rutas/traspasos.js";
import { rutasVerificador } from "./rutas/verificador.js";
import { rutasEquiposRed } from "./rutas/equipos-red.js";
import { rutasFacturas } from "./rutas/facturas.js";
import { rutasCierre } from "./rutas/cierre.js";
import { rutasMiTurno } from "./rutas/central-turno.js";
import { rutasPadronCaja, rutasPadronCentral } from "./rutas/padron.js";
import { rutasCentral } from "./rutas/central.js";
import { rutasCentralInventario } from "./rutas/central-inventario.js";
import { rutasCentralMovil } from "./rutas/central-movil.js";
import { rutasCentralSeguridad, accesoWebPermitido } from "./rutas/central-seguridad.js";
import { reportarError } from "./incidentes.js";
import { rutasDispositivos, dispositivoExigido, estadoDispositivo, rutaDeAltaDispositivo, rutaDeServidor } from "./rutas/dispositivos.js";
import { rutasCentralFiscal } from "./rutas/central-fiscal.js";
import { rutasEnsayoFiscal } from "./rutas/central-fiscal-ensayo.js";
import { rutasSetPruebasFiscal } from "./rutas/central-fiscal-set-pruebas.js";
import { rutasCentralOrganizacion } from "./rutas/central-organizacion.js";
import { rutasCentralProductos } from "./rutas/central-productos.js";
import { rutasCentralCompras } from "./rutas/central-compras.js";
import { rutasCentralSync } from "./rutas/central-sync.js";
import { rutasCentralTraspasos } from "./rutas/central-traspasos.js";
import { estadoSincronizacion, sincronizarAhora, syncActiva } from "./sync/sucursal.js";
import { config } from "./config.js";
import { datosDescubrimiento } from "./red.js";
import fastifyStatic from "@fastify/static";
import { existsSync, readFileSync } from "node:fs";
import { timingSafeEqual, createHash } from "node:crypto";
import { leerToken, permisoDeRuta, tienePermiso } from "./sesion.js";
import { rutasCajaMovimientos } from "./rutas/caja-movimientos.js";
import { rutasCajaCobros } from "./rutas/caja-cobros.js";
import { rutasCentralCxc } from "./rutas/central-cxc.js";
import { rutasCentralCxcSeguimiento } from "./rutas/central-cxc-seguimiento.js";
import { rutasCentralCxcPlanes } from "./rutas/central-cxc-planes.js";
import { rutasCentralRecordatorios } from "./rutas/central-recordatorios.js";
import { rutasCentralRegistroContratos } from "./rutas/central-registro-contratos.js";
import { rutasCentralRecuperaciones } from "./rutas/central-recuperaciones.js";
import { rutasCentralEntregas } from "./rutas/central-entregas.js";
import { rutasCentralAtrasados } from "./rutas/central-atrasados.js";
import { rutasCentralCartera } from "./rutas/central-cartera.js";
import { rutasCentralLite } from "./rutas/central-lite.js";
import { rutasCentralVendedores } from "./rutas/central-vendedores.js";
import { rutasCentralComercial } from "./rutas/central-comercial.js";
import { rutasCentralCxp } from "./rutas/central-cxp.js";
import { rutasCentralBancos } from "./rutas/central-bancos.js";
import { rutasCentralConciliacion } from "./rutas/central-conciliacion.js";
import { rutasCentralContabilidad } from "./rutas/central-contabilidad.js";
import { rutasCentralAsientos } from "./rutas/central-asientos.js";
import { rutasCentralAsientosAuto } from "./rutas/central-asientos-auto.js";
import { rutasCentralEstados } from "./rutas/central-estados.js";
import { rutasCentralDgii } from "./rutas/central-dgii.js";
import { rutasCentralEmpleados } from "./rutas/central-empleados.js";
import { rutasCentralVacaciones } from "./rutas/central-vacaciones.js";
import { rutasCentralNomina } from "./rutas/central-nomina.js";
import { rutasCentralCrm } from "./rutas/central-crm.js";
import { rutasCentralCrmCampanas } from "./rutas/central-crm-campanas.js";
import { rutasCentralCajaChica } from "./rutas/central-caja-chica.js";
import { rutasCentralEmpresaPrueba } from "./rutas/central-empresa-prueba.js";
import { rutasCentralSolicitudes } from "./rutas/central-solicitudes.js";
import { rutasCentralExhibicion } from "./rutas/central-exhibicion.js";
import { rutasCentralServicio } from "./rutas/central-servicio.js";
import { rutasServicioPublico } from "./rutas/servicio-publico.js";
import { rutasCentralUbicaciones } from "./rutas/central-ubicaciones.js";
import { rutasComisiones } from "./rutas/comision.js";
import { rutasCentralCobranza } from "./rutas/central-cobranza.js";
import { rutasCentralApartados } from "./rutas/central-apartados.js";
import { rutasCentralOrdenesCompra } from "./rutas/central-ordenes-compra.js";
import { rutasCentralColecciones } from "./rutas/central-colecciones.js";
import { rutasCentralProductoMueble } from "./rutas/central-producto-mueble.js";
import { rutasCentralCobrador } from "./rutas/central-cobrador.js";
import { rutasCentralRutasCobro } from "./rutas/central-rutas-cobro.js";
import { rutasCentralImpuestos } from "./rutas/central-impuestos.js";
import { rutasCentralClientes } from "./rutas/central-clientes.js";
import { rutasPedidos } from "./rutas/pedidos.js";
import { rutasPorCobrar } from "./rutas/por-cobrar.js";
import { rutasCentralFacturas } from "./rutas/central-facturas.js";
import { rutasCentralEstadisticas } from "./rutas/central-estadisticas.js";
import { rutasCentralSeries } from "./rutas/central-series.js";
import { rutasContingencia } from "./rutas/contingencia.js";
import { rutasCentralIncidentes } from "./rutas/central-incidentes.js";
import { leerSesionAdmin, rutasSesionCaja, rutasSesionCentral, usuarioVigente } from "./rutas/sesion.js";
import { fileURLToPath } from "node:url";
import path from "node:path";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export async function crearApp() {
  const app = Fastify({
    logger: { level: process.env.NODE_ENV === "test" ? "warn" : "info" },
    // La DGII escribe sus rutas con mayúsculas (/fe/autenticacion/api/ValidacionCertificado, /fe/Recepcion/api/ecf…):
    // las rutas /fe/ se pasan a minúsculas antes de buscarlas, conservando la consulta (?x=Y).
    rewriteUrl: (req) => {
      const u = req.url ?? "/";
      if (!/^\/fe\//i.test(u)) return u;
      const i = u.indexOf("?");
      return i < 0 ? u.toLowerCase() : u.slice(0, i).toLowerCase() + u.slice(i);
    },
  });

  await app.register(cors, { origin: true });
  // Cabeceras de seguridad y límite de peticiones por dirección (solo donde llega internet)
  protegerWeb(app, { limitar: () => config.modo === "portal" || tunelActivo() });

  // Compresión de las respuestas (JSON, texto): el catálogo de una tienda pasa de megabytes a unos cientos de KB
  // y la caja lo recibe mucho antes, aunque la red sea lenta o esté ocupada.
  const comprimir = promisify(gzip);
  app.addHook("onSend", async (req, reply, payload) => {
    if (typeof payload !== "string" && !Buffer.isBuffer(payload)) return payload; // archivos en flujo: sin tocar
    if (reply.getHeader("content-encoding") || !/\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) return payload;
    if (!/json|text|javascript|css|svg|xml/.test(String(reply.getHeader("content-type") ?? ""))) return payload;
    const buf = typeof payload === "string" ? Buffer.from(payload) : payload;
    if (buf.length < 1024) return payload;
    const z = await comprimir(buf, { level: 5 });
    reply.header("content-encoding", "gzip");
    reply.header("vary", "accept-encoding");
    reply.removeHeader("content-length");
    return z;
  });

  // Clave de acceso de la nube (CLAVE_ACCESO): protege las rutas de caja y de
  // diagnóstico. La administración (/central/...) tiene su propio inicio de sesión
  // y la sincronización usa la clave de conexión de cada sucursal.
  const clave = process.env.CLAVE_ACCESO;
  if (clave && config.modo !== "portal") { // el portal no tiene rutas de caja
    const huella = (t: string) => createHash("sha256").update(t).digest();
    const esperada = huella(clave);
    app.addHook("onRequest", async (req, rep) => {
      const ruta = req.url.split("?")[0];
      if (ruta === "/salud" || ruta === "/actualizacion/estado" || ruta === "/descubrir" || ruta === "/alta" || ruta === "/alta.json" || ruta === "/licencia/estado" || ruta.startsWith("/licencias/") || ruta.startsWith("/verificador/descarga/") || ruta.startsWith("/admin") || ruta.startsWith("/imagenes/") || ruta.startsWith("/terminal") || ruta.startsWith("/escritorio-codigo/") || ruta.startsWith("/fe/") || ruta.startsWith("/aprobar/") || ruta.startsWith("/central/") || rutaConsultaMovil(req.url)) return;
      const dada = req.headers["x-clave-acceso"];
      if (typeof dada !== "string" || !timingSafeEqual(huella(dada), esperada)) {
        return rep.code(401).send({ error: "Clave de acceso incorrecta" });
      }
    });
  }

  // Servidor MASTER con túnel: desde internet solo entra la administración (las cajas, en la red local)
  if (tunelActivo()) {
    app.addHook("onRequest", async (req, rep) => {
      if (!vieneDelTunel(req.headers)) return;
      const ruta = req.url.split("?")[0];
      if (rutaConsultaMovil(req.url)) return; // consulta de precios del celular (la activa el dueño; límite de consultas)
      if (/^\/aprobar\/[\w-]{20,64}$/.test(ruta)) return; // el cliente aprueba o rechaza la cotización de su reparación (enlace de WhatsApp)
      if (ruta.startsWith("/fe/")) return; // la DGII llama aquí (recepción, aprobación comercial y autenticación)
      if (!permitidoPorTunel(ruta) || ruta === "/central/inicio") return rep.code(404).send({ error: "No disponible desde internet" });
      if (ruta !== "/salud" && !(await accesoWebPermitido())) return rep.code(403).send({ error: "El acceso web está desactivado. Un administrador puede activarlo en Sistema › Acceso remoto, desde la red local." });
      // Con «Exigir dispositivo autorizado» solo entran los equipos que un administrador autorizó (la web de la app sí carga: pide el acceso)
      if (ruta !== "/salud" && ruta !== "/actualizacion/estado" && !ruta.startsWith("/admin") && !rutaDeAltaDispositivo(ruta) && !rutaDeServidor(ruta) && (await dispositivoExigido())) {
        const est = await estadoDispositivo(req.headers["x-dispositivo"]);
        if (est !== "AUTORIZADO") return rep.code(403).send({ error: "Este dispositivo no está autorizado", dispositivo: est });
      }
    });
  }

  // Sesiones y permisos (después de leer el cuerpo de la petición)
  app.addHook("preHandler", async (req, rep) => {
    const ruta = req.url.split("?")[0];
    const metodo = req.method;

    // Administración: sesión de usuario con permiso para la sección
    if (ruta.startsWith("/central/")) {
      // Administración LOCAL (servidor de sucursal): lo que necesita a todas las sucursales o a la nube se hace allá
      // (una tienda que trabaja sola, sin CENTRAL_URL, lo hace todo aquí)
      // Se hace en la nube: el servidor la reenvía solo (después de revisar la sesión y los permisos de aquí)
      const reenviar = config.modo === "sucursal" && syncActiva() && metodo !== "GET" && metodo !== "HEAD" && soloEnLaNube(metodo, ruta);
      if (reenviar && ruta.startsWith("/central/alta/")) return rep.code(409).send({ error: "El alta de equipos se hace en la Administración en la nube." });
      if (ruta === "/central/entrar" || ruta === "/central/recuperar/solicitar" || ruta === "/central/recuperar/confirmar" || ruta === "/central/sync/subir" || ruta === "/central/sync/admin" || ruta === "/central/sync/equipo" || ruta === "/central/sync/cambios" || ruta === "/central/sync/certificado" || ruta === "/central/vigilancia"
        || ruta === "/central/dispositivo/solicitar" || ruta === "/central/dispositivo/estado" || ruta === "/central/alta/solicitar" || ruta === "/central/alta/estado" || ruta === "/central/alta/canjear" || ruta === "/central/alta/verificar" || ruta === "/central/inicio") return;
      const s = leerSesionAdmin(req);
      if (!s) return rep.code(401).send({ error: "Inicie sesión en la administración", sesion: true });
      // Si lo desactivaron o le cambiaron el rol, aplica de inmediato (no espera a que venza la sesión)
      const v = await usuarioVigente(s.u);
      if (!v.activo) return rep.code(401).send({ error: "Su usuario fue desactivado", sesion: true });
      // Con la contraseña inicial solo puede cambiarla: nada más hasta entonces
      if (v.temporal && ruta !== "/central/sesion" && ruta !== "/central/sesion/clave") return rep.code(403).send({ error: "Debe cambiar su contraseña antes de continuar", cambiarClave: true });
      s.p = v.permisos;
      // Sucursales a las que tiene acceso: se revisa toda sucursal que venga en la petición
      delete req.headers["x-sucursales"];
      // En la administración local solo se ve y se toca ESTA sucursal
      const propia = config.modo === "sucursal" ? process.env.SUCURSAL_ID || null : null;
      if (propia && v.sucursales && !v.sucursales.includes(propia)) return rep.code(403).send({ error: "Su usuario no tiene acceso a esta sucursal" });
      const permitidas = propia ? [propia] : v.sucursales;
      if (permitidas) {
        const fuera = sucursalesPedidas(req).filter((id) => !permitidas.includes(id));
        if (fuera.length) return rep.code(403).send({ error: propia ? "Desde aquí solo se administra esta sucursal" : "Su usuario no tiene acceso a esa sucursal" });
        req.headers["x-sucursales"] = permitidas.join(",");
      }
      const p = permisoDeRuta(metodo, ruta);
      if (p && !tienePermiso(s.p, p)) {
        return rep.code(403).send({ error: "Su usuario no tiene permiso para esta acción" });
      }
      // Plan básico: lo que viene en el plan siguiente no se puede usar (ver compartido/planes.ts)
      const falta = moduloQueFalta(ruta, (await estadoLicencia().catch(() => null))?.datos?.modulos);
      if (falta) return rep.code(403).send({ error: `«${falta.nombre}» no viene en el plan Básico: está en el plan siguiente. Pídalo a su proveedor de FactHome.`, modulo: falta.id });
      // La empresa y el usuario salen de la sesión, nunca de lo que mande el navegador
      req.headers["x-empresa-id"] = s.e;
      req.headers["x-usuario-id"] = s.u;
      if (req.body && typeof req.body === "object" && !Array.isArray(req.body) && "usuarioId" in req.body) {
        (req.body as Record<string, unknown>).usuarioId = s.u;
      }
      (req as typeof req & { sesion: unknown }).sesion = s;
      if (reenviar) {
        const { reenviarALaNube } = await import("./sync/sucursal.js");
        const r = await reenviarALaNube(metodo, req.url, req.body, s.u);
        return rep.code(r.estado).send(r.cuerpo);
      }
      return;
    }

    // Caja: toda operación que cambia algo necesita la sesión del cajero en ESA caja
    const esCaja = ruta.startsWith("/cajas/");
    // Cerrar FactHome desde la pantalla del PIN (nadie ha entrado todavía): el PIN del supervisor o administrador es la prueba
    const permisoPedido = (req.body as { permiso?: unknown } | null | undefined)?.permiso;
    const salirSinSesion = metodo === "POST" && /^\/cajas\/[^/]+\/autorizar$/.test(ruta)
      && (permisoPedido === "caja.salir" || permisoPedido === "caja.cambiar_servidor");
    if (esCaja && metodo !== "GET" && metodo !== "HEAD" && !/^\/cajas\/[^/]+\/(entrar|cotizar)$/.test(ruta) && !salirSinSesion
      && ruta !== "/cajas/asignar") { // asignar: la primera vez que se enciende una PC todavía no hay cajero ni sesión
      const s = leerToken(req.headers["x-sesion-caja"] as string | undefined);
      if (!s || s.t !== "caja") return rep.code(401).send({ error: "Su sesión en la caja terminó: vuelva a entrar con su PIN", sesion: true });
      const v = await usuarioVigente(s.u);
      if (!v.activo) return rep.code(401).send({ error: "Su usuario fue desactivado", sesion: true });
      const cajaId = ruta.startsWith("/cajas/") ? ruta.split("/")[2] : null;
      if (cajaId && cajaId !== s.c) return rep.code(403).send({ error: "La sesión es de otra caja" });
      if (v.sucursales && cajaId && !v.sucursales.includes((await contextoCaja(cajaId)).sucursalId)) {
        return rep.code(401).send({ error: "Su usuario ya no tiene acceso a esta sucursal", sesion: true });
      }
      (req as typeof req & { sesionCaja: unknown }).sesionCaja = { ...s, p: v.permisos };
      // Quien hace la operación es quien entró con su PIN
      if (req.body && typeof req.body === "object" && !Array.isArray(req.body)) (req.body as Record<string, unknown>).usuarioId = s.u;
    }
  });

  app.setErrorHandler((err, req, rep) => {
    if (err instanceof ZodError) {
      return rep.code(400).send({ error: err.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ") });
    }
    if (err instanceof ErrorNegocio) return rep.code(err.estado).send({ error: err.message });
    app.log.error(err);
    void reportarError(err, { ruta: req.routeOptions?.url ?? req.url.split("?")[0], metodo: req.method, empresaId: req.headers["x-empresa-id"] }); // se reporta solo a soporte
    return rep.code(500).send({ error: "Error interno del servidor" });
  });

  /** Para que las cajas (y quien instala) confirmen que esto es un servidor FactHome y vean sus direcciones. */
  app.get("/descubrir", async () => datosDescubrimiento(config.puerto));

  app.get("/salud", async (req, rep) => {
    try {
      const r = await pool.query("SELECT now() AS hora");
      return { estado: "ok", modo: config.modo, ...r.rows[0] };
    } catch (e) {
      const err = e as Error & { code?: string };
      req.log.error(err);
      return rep.code(503).send({ estado: "sin_base_de_datos", modo: config.modo, codigo: err.code ?? null, causa: causaBase(err) });
    }
  });

  /** Estado de la sincronización con la central (servidor de sucursal). */
  app.get("/sync/estado", async () => estadoSincronizacion());
  app.post("/sync/ahora", async (_req, rep) => {
    if (!syncActiva()) return rep.code(409).send({ error: "Esta sucursal no tiene CENTRAL_URL configurada" });
    try {
      return await sincronizarAhora();
    } catch (e) {
      return rep.code(502).send({ error: (e as Error).message });
    }
  });

  // PORTAL del proveedor: solo inicio de sesión, clientes y licencias (y las páginas)
  if (config.modo === "portal") {
    await app.register(rutasInicio);
    await app.register(rutasSesionCentral);
    await app.register(rutasRecuperarClave); // «¿Olvidó su contraseña?» (código por correo)
    await app.register(rutasCentralCorreo); // la cuenta de correo del portal (Correo del portal)
    await app.register(rutasPortal);
    await app.register(rutasPortalRespaldo);
    await app.register(rutasPortalLector);
    await app.register(rutasPortalGastos);
    await app.register(rutasPortalVideos);
    return app;
  }

  await app.register(rutasSesionCaja);
  await app.register(rutasTurnos);
  await app.register(rutasCajaMovimientos);
  await app.register(rutasCajaCobros);
  await app.register(rutasContingencia);
  await app.register(rutasProductos);
  await app.register(rutasCajaColecciones);
  await app.register(rutasVentas);
  await app.register(rutasReportes);
  await app.register(rutasTraspasos);
  await app.register(rutasVerificador);
  await app.register(rutasEquiposRed);
  await app.register(rutasPedidos);
  await app.register(rutasPorCobrar);
  await app.register(rutasCentralFacturas);
  await app.register(rutasCentralEstadisticas);
  await app.register(rutasCentralSeries);
  await app.register(rutasFacturas);
  await app.register(rutasCierre);
  await app.register(rutasMiTurno);
  await app.register(rutasPadronCaja);

  // Administración: en la nube (central) y también LOCAL en el servidor de cada tienda,
  // para trabajar sin internet. Lo hecho localmente sube solo (migración 0030).
  if (config.modo === "central" || config.modo === "sucursal") {
    // Configuración inicial: en la nube, o en una tienda que trabaja sola (sin nube)
    if (config.modo === "central" || !syncActiva()) await app.register(rutasInicio);
    await app.register(rutasSesionCentral);
    await app.register(rutasCentral);
    await app.register(rutasCentralInventario);
    await app.register(rutasCentralSeguridad);
    await app.register(rutasDispositivos);
  await app.register(rutasCentralMovil);
    await app.register(rutasCentralFiscal);
    await app.register(rutasEnsayoFiscal);
    await app.register(rutasSetPruebasFiscal);
    await app.register(rutasCentralOrganizacion);
    await app.register(rutasCentralProductos);
    await app.register(rutasCentralCompras);
    await app.register(rutasLectorFacturas);
    await app.register(rutasComprasBorradores);
    if (config.modo === "central") await app.register(rutasCentralSync);
    await app.register(rutasCentralTraspasos);
    await app.register(rutasCentralCxc);
    await app.register(rutasCentralCxcSeguimiento);
    await app.register(rutasCentralCxcPlanes);
    await app.register(rutasCentralRecordatorios);
    await app.register(rutasCentralRegistroContratos);
    await app.register(rutasCentralCartera);
    await app.register(rutasCentralLite);
    await app.register(rutasCentralVendedores);
    await app.register(rutasCentralComercial);
    await app.register(rutasCentralCxp);
    await app.register(rutasCentralBancos);
    await app.register(rutasCentralConciliacion);
    await app.register(rutasCentralContabilidad);
    await app.register(rutasCentralAsientos);
    await app.register(rutasCentralAsientosAuto);
    await app.register(rutasCentralEstados);
    await app.register(rutasCentralDgii);
    await app.register(rutasCentralEmpleados);
    await app.register(rutasCentralVacaciones);
    await app.register(rutasCentralNomina);
    await app.register(rutasCentralCrm);
    await app.register(rutasCentralCrmCampanas);
    await app.register(rutasCentralCajaChica);
    await app.register(rutasCentralEmpresaPrueba);
    await app.register(rutasCentralSolicitudes);
    await app.register(rutasCentralExhibicion);
    await app.register(rutasCentralRecuperaciones);
    await app.register(rutasCentralEntregas);
    await app.register(rutasCentralAtrasados);
    await app.register(rutasCentralServicio);
    await app.register(rutasServicioPublico);
    await app.register(rutasCentralUbicaciones);
    await app.register(rutasComisiones);
    await app.register(rutasCentralCobranza);
    await app.register(rutasCentralApartados);
    await app.register(rutasCentralOrdenesCompra);
    await app.register(rutasCentralColecciones);
    await app.register(rutasCentralProductoMueble);
    await app.register(rutasCentralCobrador);
    await app.register(rutasCentralRutasCobro);
    await app.register(rutasCentralImpuestos);
    await app.register(rutasCentralClientes);
    await app.register(rutasCentralCotizaciones);
    await app.register(rutasCentralCierres);
    await app.register(rutasCentralEmpresas);
    await app.register(rutasCentralIncidentes);
    await app.register(rutasCentralCorreo);
    await app.register(rutasRecuperarClave);
    if (config.modo === "central") await app.register(rutasCentralAlta);
    if (config.modo === "central") await app.register(rutasDgiiPublico);
    // La licencia se activa en la nube; una tienda que trabaja sola la activa aquí mismo
    if (config.modo === "central" || !syncActiva()) { await app.register(rutasLicenciaCentral); await app.register(rutasRespaldos); await app.register(rutasRestaurarRespaldo); }
    await app.register(rutasPadronCentral);
  }
  await app.register(rutasActualizacion); // el portal ya volvió antes
  if (config.modo === "sucursal") {
    await app.register(rutasAltaLocal); // http://<servidor>:3000/alta → código para darlo de alta
    await app.register(rutasLicenciaSucursal);
  }

  // Código de la ventana de escritorio (caja): las cajas con la aplicación instalada lo descargan y se actualizan solas.
  // Solo archivos de una lista fija; la huella de cada uno va en manifest.json y la caja la verifica antes de usarlo.
  const carpetaEscritorio = path.join(raiz, "../instalador/escritorio-codigo");
  const ARCHIVOS_ESCRITORIO = ["app.cjs", "preload.cjs", "actualizando.html"];
  app.get("/escritorio-codigo/manifest.json", async (_req, rep) => {
    try {
      const archivos: Record<string, string> = {};
      for (const n of ARCHIVOS_ESCRITORIO) archivos[n] = createHash("sha256").update(readFileSync(path.join(carpetaEscritorio, n))).digest("hex");
      const version = JSON.parse(readFileSync(path.join(raiz, "../package.json"), "utf8")).version as string;
      rep.header("cache-control", "no-store");
      return { version, archivos };
    } catch { return rep.code(404).send({ error: "No disponible" }); }
  });
  app.get<{ Params: { archivo: string } }>("/escritorio-codigo/:archivo", async (req, rep) => {
    if (!ARCHIVOS_ESCRITORIO.includes(req.params.archivo)) return rep.code(404).send({ error: "No disponible" });
    try {
      rep.header("cache-control", "no-store").type("application/octet-stream");
      return readFileSync(path.join(carpetaEscritorio, req.params.archivo));
    } catch { return rep.code(404).send({ error: "No disponible" }); }
  });

  // Apps web servidas por este mismo servidor (si están compiladas):
  //   sucursal → http://<servidor>:3000/terminal/   (las cajas abren esta dirección)
  //   central  → https://<central>/admin/
  //   sucursal → http://<servidor>:3000/admin/      (administración local, sin internet)
  const apps: [string, string][] = [["admin", path.join(raiz, "admin/dist")], ["terminal", path.join(raiz, "terminal/dist")]];
  let primera = true;
  for (const [nombre, dir] of apps) {
    if (!existsSync(dir)) continue;
    await app.register(fastifyStatic, { root: dir, prefix: `/${nombre}/`, decorateReply: primera });
    app.get(`/${nombre}`, (_req, rep) => rep.redirect(`/${nombre}/`));
    primera = false;
  }
  return app;
}

/** Explica en palabras simples por qué no conecta la base (sin mostrar la contraseña). */
function causaBase(e: Error & { code?: string }): string {
  switch (e.code) {
    case "28P01": return "Contraseña o usuario de la base incorrectos: revise DATABASE_URL.";
    case "3D000": return "La base indicada en DATABASE_URL no existe (debe terminar en /postgres).";
    case "ENOTFOUND": return "No se encuentra el servidor de la base: revise el host de DATABASE_URL.";
    case "ENETUNREACH": case "EHOSTUNREACH":
      return "No hay ruta al servidor de la base. En Vercel use la conexión 'Transaction pooler' de Supabase (puerto 6543), no la 'Direct connection'.";
    case "ECONNREFUSED": return "El servidor de la base rechazó la conexión: revise host y puerto.";
    case "42P01": return "Faltan las tablas: corra las migraciones (GitHub › Actions › Base de datos en Supabase).";
    default:
      return /timeout/i.test(e.message)
        ? "La base no respondió a tiempo. En Vercel use la conexión 'Transaction pooler' de Supabase (puerto 6543)."
        : e.message;
  }
}


/** Toda sucursal que menciona una petición de la administración (para revisar el acceso). */
function sucursalesPedidas(req: { query: unknown; body: unknown; params: unknown; url: string }): string[] {
  const ids: string[] = [];
  const clave = /^(sucursal|origen|destino|surte)(Sucursal)?(Id|Ids)$|^sucursal(Origen|Destino)Id$|^sucursalIds$/i;
  const revisar = (o: unknown, nivel: number) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (clave.test(k)) {
        for (const x of Array.isArray(v) ? v : [v]) if (typeof x === "string" && /^[0-9a-f-]{36}$/i.test(x)) ids.push(x.toLowerCase());
      } else if (nivel < 1 && Array.isArray(v)) v.forEach((x) => revisar(x, nivel + 1));
    }
  };
  revisar(req.query, 0);
  revisar(req.body, 0);
  // /central/sucursales/:id/...
  const m = /^\/central\/sucursales\/([0-9a-f-]{36})/i.exec(req.url);
  if (m) ids.push(m[1].toLowerCase());
  return ids;
}

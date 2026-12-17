import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { config } from "../config.js";
import { sucursalesDe, tienePermiso, type SesionAdmin } from "../sesion.js";
import { frenar, fallo } from "./sesion.js";
import { anularVenta, devolverParcial, datosTicket } from "./facturas.js";
import { AVISO_MINIMO, revisarMinimos, registrarVenta, cotizar, resumen, exigirSinComprobante, exigirSeriesPresentes } from "./ventas.js";
import { contextoCaja, sucursalPropia, SQL_PRESENTACION, type PresentacionVenta } from "../contexto.js";
import { exigirLicenciaParaVender } from "../licencia/cliente.js";
import { autorizacionDirecta, autorizarConPin, verificarAutorizacion } from "../autorizacion.js";
import { FinanciamientoSchema, evaluarFinanciamiento, crearPlanDeVenta, emitirRecibo, type LineaVenta } from "./venta-plazos.js";
import { Decimal } from "decimal.js";
import { devengarComision } from "./comision.js";
import { enviarCorreo, correoListo } from "../correo/transporte.js";
import { marcaDe } from "../correo/envios.js";
import { correoFactura } from "../correo/plantillas.js";
import { EntregaVentaSchema, validarEntregaVenta, programarEntregaDeVenta } from "../entrega-venta.js";

/**
 * Facturas (administración): buscar cualquier factura, reimprimirla, modificarla o anularla.
 *  - Ver / reimprimir / modificar: permiso «admin.facturas».
 *  - Anular: además el permiso de supervisor «venta.anular». Deja nota de crédito (e-CF) o anulación interna,
 *    regresa la mercancía al inventario y registra la devolución en un turno abierto de la sucursal.
 *  - Modificar: una factura con comprobante fiscal no se edita (la DGII ya la conoce): solo se le puede cambiar la nota.
 *    En una factura interna (sin comprobante) también se puede cambiar el cliente.
 */
const uuid = z.string().uuid();
const TIPOS_FACTURA = ["E31", "E32", "B01", "B02", "B14", "B15", "B16", "SIN"];

export async function rutasCentralFacturas(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);
  const permisos = (req: unknown) => ((req as { sesion?: SesionAdmin }).sesion?.p ?? []) as string[];

  /** La factura debe ser de esta empresa y de una sucursal a la que el usuario tiene acceso. */
  const cargar = async (req: { headers: Record<string, unknown> }, id: string) => {
    const r = await pool.query(
      `SELECT v.id, v.sucursal_id, v.caja_id, v.tipo_documento, v.cliente_id FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id
        WHERE v.id = $1 AND s.empresa_id = $2 AND v.tipo_documento = ANY($3::text[])`,
      [id, empresaDe(req), TIPOS_FACTURA],
    );
    if (!r.rowCount) throw new ErrorNegocio("Factura no encontrada", 404);
    const permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(r.rows[0].sucursal_id)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
    return r.rows[0] as { id: string; sucursal_id: string; caja_id: string; tipo_documento: string; cliente_id: string | null };
  };

  app.get("/central/facturas", async (req) => {
    const f = z.object({
      desde: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), hasta: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      sucursalId: uuid.optional(), familia: z.enum(["E", "B", "SIN"]).optional(), estado: z.enum(["EMITIDA", "ANULADA"]).optional(),
      q: z.string().trim().max(60).optional(),
    }).parse(req.query);
    const params: unknown[] = [empresaDe(req), TIPOS_FACTURA];
    const cond = ["s.empresa_id = $1", "v.tipo_documento = ANY($2::text[])"];
    const add = (sql: string, v: unknown) => { params.push(v); cond.push(sql.replace("?", `$${params.length}`)); };
    const permitidas = sucursalesDe(req);
    if (permitidas) add("v.sucursal_id = ANY(?::uuid[])", permitidas);
    if (f.sucursalId) add("v.sucursal_id = ?", f.sucursalId);
    if (f.desde) add("(v.creado_en AT TIME ZONE 'America/Santo_Domingo')::date >= ?::date", f.desde);
    if (f.hasta) add("(v.creado_en AT TIME ZONE 'America/Santo_Domingo')::date <= ?::date", f.hasta);
    if (f.familia === "E") cond.push("v.tipo_documento LIKE 'E%'");
    if (f.familia === "B") cond.push("v.tipo_documento LIKE 'B%'");
    if (f.familia === "SIN") cond.push("v.tipo_documento = 'SIN'");
    if (f.estado === "ANULADA") cond.push("EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = v.id AND NOT n.parcial AND n.tipo_documento IN ('E34','ANU'))");
    if (f.estado === "EMITIDA") cond.push("NOT EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = v.id AND NOT n.parcial AND n.tipo_documento IN ('E34','ANU'))");
    if (f.q) {
      params.push(`%${f.q}%`);
      const n = params.length;
      cond.push(`(v.numero_documento ILIKE $${n} OR d.encf ILIKE $${n} OR cl.nombre ILIKE $${n} OR cl.documento ILIKE $${n} OR v.numero_interno::text = trim(both '%' from $${n}))`);
    }
    const r = await pool.query(
      `SELECT v.id, v.numero_interno AS numero, v.tipo_documento AS tipo, COALESCE(d.encf, v.numero_documento) AS comprobante,
              v.total, v.creado_en AS fecha, s.nombre AS sucursal, c.nombre AS caja, u.nombre AS cajero, cl.nombre AS cliente,
              EXISTS (SELECT 1 FROM ventas n WHERE n.venta_origen_id = v.id AND NOT n.parcial AND n.tipo_documento IN ('E34','ANU')) AS anulada
         FROM ventas v
         JOIN sucursales s ON s.id = v.sucursal_id
         LEFT JOIN cajas c ON c.id = v.caja_id
         LEFT JOIN usuarios u ON u.id = v.usuario_id
         LEFT JOIN ecf_documentos d ON d.venta_id = v.id
         LEFT JOIN clientes cl ON cl.id = v.cliente_id
        WHERE ${cond.join(" AND ")}
        ORDER BY v.creado_en DESC LIMIT 300`,
      params,
    );
    return r.rows;
  });

  app.get("/central/facturas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    await cargar(req, id);
    const t = await datosTicket(pool, id);
    const x = await pool.query(
      `SELECT s.nombre AS sucursal, s.id AS "sucursalId", c.nombre AS caja, u.nombre AS cajero, cl.correo AS "clienteCorreo", cl.telefono AS "clienteTelefono",
              COALESCE((SELECT to_jsonb(ce.correos) FROM cliente_correos_envio ce WHERE ce.cliente_id = v.cliente_id), '[]'::jsonb) AS "clienteCorreosEnvio",
              (SELECT jsonb_agg(jsonb_build_object('linea', i.linea, 'cantidad', i.cantidad, 'devuelta',
                  COALESCE((SELECT SUM(ni.cantidad) FROM venta_items ni JOIN ventas n ON n.id = ni.venta_id WHERE n.venta_origen_id = v.id AND n.parcial AND ni.linea = i.linea), 0)) ORDER BY i.linea)
                 FROM venta_items i WHERE i.venta_id = v.id) AS "lineasDevolucion",
              (SELECT COUNT(*)::int FROM ventas n WHERE n.venta_origen_id = v.id AND n.parcial) AS "devolucionesParciales",
              -- Venta a plazos: el contrato que nació de esta factura (para imprimirlo en la factura)
              (SELECT jsonb_build_object('contrato', p.numero, 'plan', p.nombre, 'cuotas', p.cuotas, 'frecuencia', p.frecuencia,
                      'financiado', p.capital::text, 'interes', p.interes::text, 'interesPct', p.interes_pct::text, 'totalAPagar', p.total::text,
                      'moraPct', p.mora_pct::text, 'diasGracia', p.dias_gracia,
                      'cuota', (SELECT q.monto::text FROM cxc_cuotas q WHERE q.plan_id = p.id ORDER BY q.numero LIMIT 1),
                      'ultimaCuota', (SELECT q.monto::text FROM cxc_cuotas q WHERE q.plan_id = p.id ORDER BY q.numero DESC LIMIT 1),
                      'primera', (SELECT to_char(MIN(q.vence), 'YYYY-MM-DD') FROM cxc_cuotas q WHERE q.plan_id = p.id),
                      'ultima', (SELECT to_char(MAX(q.vence), 'YYYY-MM-DD') FROM cxc_cuotas q WHERE q.plan_id = p.id))
                 FROM cxc_planes p WHERE p.venta_id = v.id ORDER BY p.creado_en LIMIT 1) AS plazos,
              (SELECT jsonb_build_object('numero', n.numero_interno, 'fecha', n.creado_en, 'motivo', n.motivo, 'por', ua.nombre)
                 FROM ventas n LEFT JOIN usuarios ua ON ua.id = n.usuario_id
                WHERE n.venta_origen_id = v.id AND NOT n.parcial AND n.tipo_documento IN ('E34','ANU') LIMIT 1) AS anulacion
         FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id LEFT JOIN cajas c ON c.id = v.caja_id LEFT JOIN usuarios u ON u.id = v.usuario_id
         LEFT JOIN clientes cl ON cl.id = v.cliente_id
        WHERE v.id = $1`, [id]);
    return { ...t, ...x.rows[0], anulada: !!x.rows[0].anulacion };
  });

  /** Envía la factura al cliente por correo (detalle de la factura; el PDF se obtiene con «Imprimir carta» › Guardar como PDF) */
  app.post("/central/facturas/:id/enviar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ para: z.array(z.string().trim().toLowerCase().email("Correo inválido").max(120)).min(1, "Escriba el correo del cliente").max(5), mensaje: z.string().trim().max(1000).optional() }).parse(req.body);
    await cargar(req, id);
    const empresaId = empresaDe(req);
    if (!(await correoListo(empresaId))) throw new ErrorNegocio("Falta configurar el correo: Negocio › Correo y envíos.");
    const t = (await datosTicket(pool, id)) as Record<string, any>;
    const NOMBRES: Record<string, string> = { E31: "Factura de crédito fiscal", E32: "Factura de consumo", B01: "Factura de crédito fiscal", B02: "Factura de consumo", B14: "Factura", B15: "Factura", B16: "Factura de exportación", SIN: "Factura" };
    const mail = correoFactura(await marcaDe(empresaId), {
      titulo: NOMBRES[t.tipoDocumento] ?? "Factura", numero: t.fiscal?.encf ?? t.numeroDocumento ?? `Nº ${t.numero}`,
      fecha: new Date(t.fecha).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", dateStyle: "medium", timeStyle: "short" }),
      cliente: t.cliente?.nombre ?? null, subtotal: Number(t.subtotal), descuento: Number(t.descuento ?? 0), itbis: Number(t.itbis), total: Number(t.total),
      notas: t.notas ?? null, pagos: (t.pagos ?? []).map((p: { formaPago: string; monto: string }) => `${p.formaPago} ${Number(p.monto).toFixed(2)}`).join(" · ") || null,
      fiscal: t.fiscal ? { encf: t.fiscal.encf, codigoSeguridad: t.fiscal.codigoSeguridad ?? null } : null,
      lineas: (t.lineas ?? []).map((l: { descripcion: string; cantidad: string; precio: string; total: string }) => ({ descripcion: l.descripcion, cantidad: Number(l.cantidad), precio: Number(l.precio), total: Number(l.total) })),
    }, b.mensaje);
    try { await enviarCorreo(empresaId, { para: b.para, asunto: mail.asunto, html: mail.html, texto: mail.texto }); }
    catch (e) { throw new ErrorNegocio(`No se pudo enviar: ${(e as Error).message}`, 502); }
    // Los correos usados quedan guardados para el cliente: el próximo envío ofrece los mismos
    const clienteId = (await pool.query<{ c: string | null }>("SELECT cliente_id AS c FROM ventas WHERE id = $1", [id])).rows[0]?.c;
    if (clienteId) {
      await pool.query(
        `INSERT INTO cliente_correos_envio (cliente_id, correos) VALUES ($1, $2::text[])
         ON CONFLICT (cliente_id) DO UPDATE SET correos = EXCLUDED.correos, actualizado_en = now()`, [clienteId, [...new Set(b.para)]]);
    }
    return { ok: true, correos: [...new Set(b.para)] };
  });

  /** Modificar: solo la nota y, en facturas internas, el cliente. Siempre con motivo y en auditoría. */
  app.put("/central/facturas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      motivo: z.string().trim().min(10, "Explique el motivo (mínimo 10 caracteres)").max(200),
      notas: z.string().trim().max(300).nullable().optional(),
      clienteId: uuid.nullable().optional(),
    }).parse(req.body);
    const v = await cargar(req, id);
    if (b.notas === undefined && b.clienteId === undefined) throw new ErrorNegocio("No hay nada que modificar");
    if (b.clienteId !== undefined && v.tipo_documento !== "SIN") {
      throw new ErrorNegocio("El cliente de una factura con comprobante fiscal no se cambia: anule la factura y emita otra.", 409);
    }
    await enTransaccion(async (c) => {
      const ant = (await c.query("SELECT notas, cliente_id FROM ventas WHERE id = $1 FOR UPDATE", [id])).rows[0];
      const ya = await c.query("SELECT 1 FROM ventas WHERE venta_origen_id = $1 AND NOT parcial AND tipo_documento IN ('E34','ANU')", [id]);
      if (ya.rowCount) throw new ErrorNegocio("La factura está anulada y no se puede modificar", 409);
      if (b.clienteId) {
        const ok = await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2", [b.clienteId, empresaDe(req)]);
        if (!ok.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
      }
      await c.query(
        "UPDATE ventas SET notas = CASE WHEN $2::boolean THEN $3 ELSE notas END, cliente_id = CASE WHEN $4::boolean THEN $5::uuid ELSE cliente_id END WHERE id = $1",
        [id, b.notas !== undefined, b.notas ?? null, b.clienteId !== undefined, b.clienteId ?? null],
      );
      await c.query(
        `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
         VALUES ($1,$2,$3,$3,'venta.modificar','venta',$4,$5)`,
        [uuidv7(), v.sucursal_id, usuarioDe(req), id, JSON.stringify({ motivo: b.motivo, antes: ant, despues: { notas: b.notas, clienteId: b.clienteId } })],
      );
    });
    return datosTicket(pool, id);
  });

  /** Productos que se pueden agregar al corregir una factura. */
  app.get("/central/facturas/buscar-producto", async (req) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query);
    return (await pool.query(
      `SELECT pr.id AS "presentacionId", TRIM(p.nombre || ' ' || pr.nombre) AS nombre,
              (SELECT x.precio FROM precios x JOIN listas_precio lp ON lp.id = x.lista_precio_id AND lp.es_predeterminada
                WHERE x.presentacion_id = pr.id AND x.activo AND x.sucursal_id IS NULL LIMIT 1) AS precio
         FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id
        WHERE p.empresa_id = $1 AND p.activo AND (p.nombre ILIKE '%' || $2 || '%' OR p.sku ILIKE $2 || '%'
              OR EXISTS (SELECT 1 FROM codigos_barra cb WHERE cb.presentacion_id = pr.id AND cb.codigo = $2))
        ORDER BY p.nombre LIMIT 15`, [empresaDe(req), q])).rows;
  });

  /**
   * Corregir una factura sin comprobante (líneas, cantidades, descuentos, cliente, nota).
   * Por el diseño inmutable del sistema se hace así, todo en una sola transacción: la factura original queda anulada
   * («Corregida») con su devolución al inventario y la nueva sale con los cambios y un número nuevo.
   * Solo mientras el turno de la factura siga abierto (el cuadre de un turno cerrado no se toca).
   */
  app.post("/central/facturas/:id/corregir", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      motivo: z.string().trim().min(10, "Explique el motivo (mínimo 10 caracteres)").max(200),
      items: z.array(z.object({
        presentacionId: uuid, cantidad: z.string().regex(/^\d+(\.\d{1,3})?$/), descuentoManual: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
      })).min(1, "La factura necesita al menos un producto").max(200),
      clienteId: uuid.nullable().optional(),
      notas: z.string().trim().max(300).nullable().optional(),
    }).parse(req.body);
    if (!tienePermiso(permisos(req), "venta.anular")) throw new ErrorNegocio("Corregir una factura requiere permiso de supervisor", 403);
    const v = await cargar(req, id);
    // El servidor principal que además atiende las cajas de una tienda (SUCURSAL_LOCAL) opera las facturas de ESA sucursal
    if (config.modo !== "sucursal" && v.sucursal_id !== sucursalPropia()) throw new ErrorNegocio("La corrección se hace en la administración de la sucursal (su servidor): allí están la caja y el inventario de esa factura.", 409);
    if (v.tipo_documento !== "SIN") throw new ErrorNegocio("Solo se corrigen las facturas sin comprobante. Las fiscales se anulan y se emite una nueva.", 409);
    const usuarioId = usuarioDe(req);
    return enTransaccion(async (c) => {
      const o = (await c.query(
        `SELECT v.*, t.estado AS turno_estado, u.nombre AS supervisor FROM ventas v JOIN turnos t ON t.id = v.turno_id, usuarios u
          WHERE v.id = $1 AND u.id = $2 FOR UPDATE OF v`, [id, usuarioId])).rows[0];
      if (o.turno_estado !== "ABIERTO") throw new ErrorNegocio("El turno de esta factura ya está cerrado: su cuadre no se modifica. Anule la factura y emita una nueva en un turno abierto.", 409);
      const pagos = (await c.query("SELECT forma_pago, monto, referencia FROM venta_pagos WHERE venta_id = $1", [id])).rows;
      if (pagos.length !== 1) throw new ErrorNegocio("Esta factura tiene varios pagos: anúlela y emita una nueva con las formas de pago correctas.", 409);
      const clienteId = b.clienteId === undefined ? o.cliente_id : b.clienteId;
      const hayDescuento = b.items.some((i) => Number(i.descuentoManual ?? 0) > 0);

      await anularVenta(c, { cajaId: o.caja_id, ventaId: id, usuarioId, supervisorId: usuarioId, motivo: `Corregida: ${b.motivo}`, corregir: true });

      const nueva = await registrarVenta(c, o.caja_id, {
        usuarioId: o.usuario_id, tipoDocumento: "SIN", clienteId: clienteId ?? undefined,
        notas: (b.notas === undefined ? o.notas : b.notas) ?? undefined,
        items: b.items.map((i) => ({ presentacionId: i.presentacionId, cantidad: i.cantidad, descuentoManual: i.descuentoManual })),
        ...(hayDescuento ? { autorizacionDescuento: autorizacionDirecta(usuarioId, o.supervisor, "venta.descuento", o.caja_id), motivoDescuento: b.motivo,
          autorizacionMinimo: autorizacionDirecta(usuarioId, o.supervisor, "venta.bajo_minimo", o.caja_id) } : {}), // la corrección ya la aprobó el supervisor
        // El mismo medio de pago, por el nuevo total
        pagos: [{ formaPago: pagos[0].forma_pago, monto: "0", referencia: pagos[0].referencia ?? undefined }],
      } as never, { pagarTodoCon: pagos[0].forma_pago });

      await c.query(
        `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
         VALUES ($1,$2,$3,$3,'venta.corregir.nueva','venta',$4,$5)`,
        [uuidv7(), v.sucursal_id, usuarioId, id, JSON.stringify({ motivo: b.motivo, reemplazadaPor: (nueva as { id?: string }).id ?? null })],
      );
      return nueva;
    });
  });

  /** Anular desde la administración de la sucursal (donde están las cajas y el inventario). */
  app.post("/central/facturas/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ motivo: z.string().trim().min(10, "Explique el motivo (mínimo 10 caracteres)").max(200) }).parse(req.body);
    if (!tienePermiso(permisos(req), "venta.anular")) throw new ErrorNegocio("Anular una factura requiere permiso de supervisor", 403);
    const v = await cargar(req, id);
    if (config.modo !== "sucursal" && v.sucursal_id !== sucursalPropia()) {
      throw new ErrorNegocio("La anulación se hace en la administración de la sucursal (su servidor): allí están la caja y el inventario de esa factura.", 409);
    }
    const usuarioId = usuarioDe(req);
    return enTransaccion(async (c) => {
      // La devolución del dinero se registra en un turno abierto: el de la caja de la factura o, si no, el de otra caja de la sucursal
      const t = await c.query<{ caja_id: string }>(
        `SELECT caja_id FROM turnos WHERE sucursal_id = $1 AND estado = 'ABIERTO' ORDER BY (caja_id = $2) DESC, abierto_en LIMIT 1`,
        [v.sucursal_id, v.caja_id],
      );
      if (!t.rowCount) throw new ErrorNegocio("No hay un turno abierto en la sucursal para registrar la devolución: abra una caja e intente de nuevo.", 409);
      const r = await anularVenta(c, { cajaId: t.rows[0].caja_id, ventaId: id, usuarioId, supervisorId: usuarioId, motivo: b.motivo, corregir: false });
      return r;
    });
  });
  /** Devolución parcial: una nota de crédito por las líneas y cantidades indicadas; la factura sigue vigente. */
  app.post("/central/facturas/:id/devolver", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({
      motivo: z.string().trim().min(10, "Explique el motivo (mínimo 10 caracteres)").max(200),
      lineas: z.array(z.object({ linea: z.number().int().positive(), cantidad: z.string().regex(/^\d+(\.\d{1,3})?$/, "Cantidad inválida") })).min(1, "Indique qué se devuelve").max(200),
    }).parse(req.body);
    if (!tienePermiso(permisos(req), "venta.anular")) throw new ErrorNegocio("Una devolución requiere permiso de supervisor", 403);
    const v = await cargar(req, id);
    if (config.modo !== "sucursal" && v.sucursal_id !== sucursalPropia()) {
      throw new ErrorNegocio("La devolución se hace en la administración de la sucursal (su servidor): allí están la caja y el inventario de esa factura.", 409);
    }
    const usuarioId = usuarioDe(req);
    return enTransaccion(async (c) => {
      const t = await c.query<{ caja_id: string }>(
        `SELECT caja_id FROM turnos WHERE sucursal_id = $1 AND estado = 'ABIERTO' ORDER BY (caja_id = $2) DESC, abierto_en LIMIT 1`, [v.sucursal_id, v.caja_id]);
      if (!t.rowCount) throw new ErrorNegocio("No hay un turno abierto en la sucursal para registrar la devolución: abra una caja e intente de nuevo.", 409);
      return devolverParcial(c, { cajaId: t.rows[0].caja_id, ventaId: id, usuarioId, supervisorId: usuarioId, motivo: b.motivo, lineas: b.lineas });
    });
  });

  // ================= Crear facturas desde la administración =================
  // Se factura contra una caja con el turno abierto (ahí entran el dinero y el cuadre); el inventario sale de su almacén.
  const soloSucursal = () => {
    if (config.modo !== "sucursal" && !sucursalPropia()) throw new ErrorNegocio("Las facturas se crean en la administración de la sucursal (su servidor): allí están la caja, el inventario y la firma del e-CF.", 409);
  };
  /** La caja debe ser de esta empresa y de una sucursal permitida al usuario */
  const cajaPermitida = async (req: { headers: Record<string, unknown> }, cajaId: string) => {
    const ctx = await contextoCaja(cajaId);
    if (ctx.empresaId !== empresaDe(req)) throw new ErrorNegocio("Caja no encontrada", 404);
    const permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(ctx.sucursalId)) throw new ErrorNegocio("No tiene acceso a esa sucursal", 403);
    return ctx;
  };
  const ItemsSchema = z.array(z.object({ presentacionId: uuid, cantidad: z.string().regex(/^\d+(\.\d{1,3})?$/, "Cantidad inválida"), descuentoManual: z.string().regex(/^\d+(\.\d{1,2})?$/, "Descuento inválido").optional(), precioVariable: z.string().regex(/^\d+(\.\d{1,2})?$/, "Precio inválido").optional(), precioLibre: z.string().regex(/^\d+(\.\d{1,2})?$/, "Precio inválido").optional(), series: z.array(z.string().trim().min(1).max(60)).max(500).optional(), vendedorId: uuid.optional(), exhibicionId: uuid.optional() })).min(1, "La factura necesita al menos un producto").max(200);

  /**
   * Venta que viene de una cotización: mientras la cotización esté vigente (no rechazada y sin pasar su fecha de validez), sus productos se
   * cobran al precio cotizado, con el descuento de la cotización ya incluido en ese precio. Esos precios no piden el permiso de precio libre:
   * los fijó la cotización. Vencida, se cobra el precio de hoy.
   */
  const aplicarCotizacion = async (empresaId: string, cotizacionId: string | undefined, items: z.infer<typeof ItemsSchema>) => {
    const cotizadas = new Set<string>();
    if (!cotizacionId) return { items, cotizadas, numero: null as string | null };
    const c = (await pool.query<{ numero: string; vigente: boolean; usada: boolean }>(
      `SELECT 'COT-' || lpad(c.numero::text, 4, '0') AS numero, c.estado <> 'RECHAZADA' AND c.vence >= (now() AT TIME ZONE 'America/Santo_Domingo')::date AS vigente,
              (c.venta_id IS NOT NULL OR EXISTS (SELECT 1 FROM ventas_por_cobrar f WHERE f.id = c.por_cobrar_id AND f.estado <> 'ANULADA')) AS usada
         FROM cotizaciones c WHERE c.id = $1 AND c.empresa_id = $2`, [cotizacionId, empresaId])).rows[0];
    if (!c) throw new ErrorNegocio("No existe esa cotización", 404);
    // Se factura una sola vez: lo vendido queda en el historial del cliente. Para venderlo otra vez, se duplica.
    if (c.usada) throw new ErrorNegocio(`La cotización ${c.numero} ya se facturó. Duplíquela como cotización nueva o como factura nueva.`, 409);
    if (!c.vigente) return { items, cotizadas, numero: c.numero };
    const lineas = (await pool.query<{ presentacionId: string; cantidad: string; precio: string; incluye: boolean; tasa: string; descuento: string; prodIncluye: boolean }>(
      `SELECT cl.presentacion_id AS "presentacionId", cl.cantidad::text, cl.precio::text, cl.incluye_itbis AS incluye, cl.tasa_itbis::text AS tasa, cl.descuento::text,
              p.precio_incluye_impuesto AS "prodIncluye"
         FROM cotizacion_lineas cl JOIN presentaciones pr ON pr.id = cl.presentacion_id JOIN productos p ON p.id = pr.producto_id
        WHERE cl.cotizacion_id = $1 ORDER BY cl.orden`, [cotizacionId])).rows;
    const porPres = new Map<string, (typeof lineas)[number]>();
    for (const l of lineas) if (!porPres.has(l.presentacionId)) porPres.set(l.presentacionId, l);
    const nuevos = items.map((i) => {
      const l = porPres.get(i.presentacionId);
      if (!l || i.precioVariable || new Decimal(l.cantidad).lte(0)) return i;
      let unidad = new Decimal(l.precio).minus(new Decimal(l.descuento).div(l.cantidad)); // el descuento cotizado, repartido por unidad
      if (l.incluye && !l.prodIncluye) unidad = unidad.div(new Decimal(1).plus(l.tasa)); // la cotización y el producto expresan el ITBIS distinto
      else if (!l.incluye && l.prodIncluye) unidad = unidad.mul(new Decimal(1).plus(l.tasa));
      if (unidad.lte(0)) return i;
      cotizadas.add(i.presentacionId);
      const { descuentoManual: _d, ...resto } = i;
      return { ...resto, precioLibre: unidad.toDecimalPlaces(2).toFixed(2) };
    });
    return { items: nuevos, cotizadas, numero: c.numero };
  };

  /** La cotización quedó facturada (o enviada a caja): queda aceptada y enlazada a su venta, en el historial del cliente */
  const marcarCotizacion = async (cotizacionId: string, empresaId: string, v: { ventaId?: string; porCobrarId?: string }) => {
    await pool.query(
      `UPDATE cotizaciones SET estado = 'ACEPTADA', venta_id = COALESCE($3, venta_id), por_cobrar_id = COALESCE($4, por_cobrar_id), facturada_en = now(), actualizado_en = now()
        WHERE id = $1 AND empresa_id = $2`, [cotizacionId, empresaId, v.ventaId ?? null, v.porCobrarId ?? null]).catch(() => undefined); // la venta ya está hecha
  };

  /**
   * Precio mínimo / descuento máximo: quién lo autoriza. Quien tiene «venta.bajo_minimo» se autoriza solo; si no, debe traer la
   * autorización del supervisor (su PIN en la pantalla de venta). Devuelve el token para la venta y el id de quien autorizó (o null si no hizo falta).
   */
  const autorizarMinimos = async (req: { headers: Record<string, unknown> }, cajaId: string, fuera: string[], token: string | undefined) => {
    if (!fuera.length) return { token: undefined as string | undefined, por: null as string | null };
    if (tienePermiso(permisos(req), "venta.bajo_minimo")) {
      const yo = (await pool.query<{ nombre: string }>("SELECT nombre FROM usuarios WHERE id = $1", [usuarioDe(req)])).rows[0];
      return { token: autorizacionDirecta(usuarioDe(req), yo?.nombre ?? "Administración", "venta.bajo_minimo", cajaId), por: usuarioDe(req) };
    }
    if (!token) throw new ErrorNegocio(`${AVISO_MINIMO}: ${fuera.join("; ")}. Pida el PIN de un supervisor.`, 403);
    return { token, por: verificarAutorizacion(token, "venta.bajo_minimo", cajaId).supervisorId };
  };
  /** El supervisor teclea su PIN en la pantalla de venta para autorizar vender bajo el mínimo */
  for (const u of ["/central/facturas/autorizar-minimo", "/central/ventas/autorizar-minimo"]) app.post(u, async (req) => {
    const b = z.object({ cajaId: uuid, pin: z.string().regex(/^\d{4,8}$/, "PIN de 4 a 8 dígitos") }).parse(req.body);
    await cajaPermitida(req, b.cajaId);
    const llave = `autorizar-minimo:${usuarioDe(req)}`;
    frenar(llave);
    try { return await autorizarConPin(pool, empresaDe(req), b.cajaId, b.pin, "venta.bajo_minimo"); }
    catch (e) { fallo(llave, 1); throw e; }
  });

  /** Verifica descuentos y precios libres de una venta (permiso + motivo) y devuelve la autorización de descuento si hace falta */
  const exigirPermisosItems = async (req: { headers: Record<string, unknown> }, cajaId: string, items: z.infer<typeof ItemsSchema>, motivoDescuento?: string, motivoPrecio?: string, descuentoGeneral?: string, cotizadas = new Set<string>()) => {
    let autorizacion: string | undefined;
    if (items.some((i) => Number(i.descuentoManual ?? 0) > 0) || Number(descuentoGeneral ?? 0) > 0) {
      if (!tienePermiso(permisos(req), "venta.descuento")) throw new ErrorNegocio("Los descuentos requieren el permiso de aprobar descuentos (supervisor).", 403);
      if (!motivoDescuento || motivoDescuento.length < 5) throw new ErrorNegocio("Indique el motivo del descuento (mínimo 5 caracteres).");
      const yo = (await pool.query<{ nombre: string }>("SELECT nombre FROM usuarios WHERE id = $1", [usuarioDe(req)])).rows[0];
      autorizacion = autorizacionDirecta(usuarioDe(req), yo?.nombre ?? "Administración", "venta.descuento", cajaId);
    }
    if (items.some((i) => i.precioLibre && !cotizadas.has(i.presentacionId))) {
      if (!tienePermiso(permisos(req), "venta.precio_libre")) throw new ErrorNegocio("Cambiar el precio de una línea requiere el permiso «Facturar con precio libre».", 403);
      if (!motivoPrecio || motivoPrecio.length < 5) throw new ErrorNegocio("Indique el motivo del cambio de precio (mínimo 5 caracteres).");
    }
    return autorizacion;
  };

  /** Ventas por cobrar: se arman aquí y se envían a una caja, que las cobra (el e-CF sale al cobrar) */
  app.post("/central/por-cobrar", async (req, rep) => {
    soloSucursal();
    const b = z.object({
      cajaId: uuid, clienteId: uuid.optional(), items: ItemsSchema, notas: z.string().trim().max(300).optional(), descuentoGeneral: z.string().regex(/^\d+(\.\d{1,2})?$/, "Descuento inválido").optional(),
      /** Mueblería: la venta nace de un apartado. Lo ya abonado entra como pago previo; los productos son los del apartado. */
      apartadoId: uuid.optional(),
      /** La venta viene de una cotización: si sigue vigente, se cobra a sus precios */
      cotizacionId: uuid.optional(),
      /** PIN del supervisor convertido en autorización: vender bajo el precio mínimo o pasar el descuento máximo */
      autorizacionMinimo: z.string().max(2000).optional(),
      motivoDescuento: z.string().trim().max(200).optional(), motivoPrecio: z.string().trim().max(200).optional(),
      financiamiento: FinanciamientoSchema.optional(),
      /** El comprobante lo escoge quien arma la venta; la caja solo cobra */
      tipoDocumento: z.enum(["E32", "E31", "B01", "B02", "B14", "B15", "B16", "SIN"]).default("E32"),
      /** Entrega a domicilio: queda programada cuando la caja cobre la venta */
      entrega: EntregaVentaSchema.optional(),
    }).parse(req.body);
    const ctx = await cajaPermitida(req, b.cajaId);
    await exigirLicenciaParaVender();
    validarEntregaVenta(b.entrega);
    if (b.tipoDocumento === "SIN") await exigirSinComprobante(b.cajaId);
    // Apartado: el cliente y los productos son los del apartado (las series sí se anotan ahora)
    let pagoPrevio = "0";
    if (b.apartadoId) {
      const ap = (await pool.query<{ cliente_id: string; items: { presentacionId: string; cantidad: string }[]; pagado: string; numero: string }>(
        "SELECT cliente_id, items, pagado::text, numero::text FROM apartados WHERE id = $1 AND empresa_id = $2 AND sucursal_id = $3 AND estado = 'ACTIVO' AND venta_por_cobrar_id IS NULL",
        [b.apartadoId, empresaDe(req), ctx.sucursalId])).rows[0];
      if (!ap) throw new ErrorNegocio("Ese apartado ya no está activo, ya va a caja, o es de otra sucursal", 409);
      b.clienteId = ap.cliente_id;
      const series = new Map(b.items.map((i) => [i.presentacionId, i.series]));
      b.items = ap.items.map((i) => ({ presentacionId: i.presentacionId, cantidad: i.cantidad, ...(series.get(i.presentacionId)?.length ? { series: series.get(i.presentacionId) } : {}) }));
      pagoPrevio = ap.pagado;
      b.notas = `Apartado APA-${ap.numero.padStart(4, "0")}${b.notas ? ` · ${b.notas}` : ""}`.slice(0, 300);
    }
    if (["E31", "B01", "B14", "B15", "B16"].includes(b.tipoDocumento)) {
      const cl = b.clienteId ? (await pool.query<{ t: string | null; d: string | null }>("SELECT tipo_documento AS t, documento AS d FROM clientes WHERE id = $1", [b.clienteId])).rows[0] : null;
      if (!cl?.d || !["RNC", "CEDULA"].includes(cl.t ?? "")) throw new ErrorNegocio("Ese comprobante requiere un cliente con RNC o cédula: elija el cliente o use factura de consumo.");
    }
    const cz = await aplicarCotizacion(empresaDe(req), b.cotizacionId, b.items);
    b.items = cz.items;
    if (cz.numero) b.notas = `Cotización ${cz.numero}${b.notas ? ` · ${b.notas}` : ""}`.slice(0, 300);
    if (cz.cotizadas.size && !b.motivoPrecio) b.motivoPrecio = `Precio de la cotización ${cz.numero}`;
    await exigirPermisosItems(req, b.cajaId, b.items, b.motivoDescuento, b.motivoPrecio, b.descuentoGeneral, cz.cotizadas);
    await exigirSeriesPresentes(pool, b.items);
    const crudo = await cotizar(pool, ctx, { clienteId: b.clienteId, items: b.items, descuentoGeneral: b.descuentoGeneral, ...(b.apartadoId ? { excluirApartado: b.apartadoId } : {}) }, false); // valida precios, existencia y cliente
    const q = resumen(crudo);
    const minimo = await autorizarMinimos(req, b.cajaId, await revisarMinimos(pool, crudo, b.items), b.autorizacionMinimo);
    if (b.apartadoId && new Decimal(pagoPrevio).gt((q as { total: string }).total)) {
      throw new ErrorNegocio(`Lo abonado en el apartado (RD$ ${new Decimal(pagoPrevio).toFixed(2)}) es mayor que el total de hoy (RD$ ${(q as { total: string }).total}): revise los precios antes de completarlo.`);
    }
    const id = uuidv7();
    // Venta a plazos: plan, inicial y garante. Si el cliente no cumple, solo un supervisor con «Vender a crédito» la puede enviar.
    let fin: { planId: string; inicial: string; lineas: number[] | null; primera: string | null; garante: { nombre: string; documento: string; telefono: string | null } | null; excepciones: string[]; motivo: string | null; por: string | null } | null = null;
    if (b.financiamiento) {
      const ev = await evaluarFinanciamiento(pool, { empresaId: empresaDe(req), clienteId: b.clienteId, total: (q as { total: string }).total, f: b.financiamiento, lineas: (q as { lineas: LineaVenta[] }).lineas });
      if (new Decimal(pagoPrevio).gt(ev.inicial)) throw new ErrorNegocio(`Lo que se paga hoy no puede ser menor que lo ya abonado en el apartado (RD$ ${new Decimal(pagoPrevio).toFixed(2)}).`);
      let motivo: string | null = null, por: string | null = null;
      if (ev.excepciones.length) {
        if (!tienePermiso(permisos(req), "venta.credito")) throw new ErrorNegocio(`El crédito necesita la decisión de un supervisor: ${ev.excepciones.join("; ")}.`, 403);
        motivo = b.financiamiento.motivoExcepcion ?? null;
        if (!motivo || motivo.length < 5) throw new ErrorNegocio(`Indique el motivo para aprobar el crédito (mínimo 5 caracteres): ${ev.excepciones.join("; ")}.`);
        por = usuarioDe(req);
      }
      const g = b.financiamiento.garante;
      fin = { planId: ev.plan.id, inicial: ev.inicial, lineas: b.financiamiento.lineas?.length && ev.productos ? b.financiamiento.lineas : null, primera: b.financiamiento.primeraCuota ?? null, garante: g && g.nombre ? { nombre: g.nombre, documento: g.documento, telefono: g.telefono ?? null } : null, excepciones: ev.excepciones, motivo, por };
    }
    const numero = await enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('por_cobrar:' || $1))", [ctx.sucursalId]);
      const r = await c.query<{ numero: string }>(
        `INSERT INTO ventas_por_cobrar (id, sucursal_id, numero, caja_id, cliente_id, items, total, notas, motivo_descuento, motivo_precio, creada_por,
                                        plan_id, inicial, primera_cuota, garante_nombre, garante_documento, garante_telefono, excepciones, excepcion_motivo, excepcion_por, apartado_id, pago_previo,
                                        descuento_general, financiar_lineas, minimo_autorizado_por, tipo_documento, entrega)
         VALUES ($1,$2,(SELECT COALESCE(MAX(numero),0)+1 FROM ventas_por_cobrar WHERE sucursal_id = $2),$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb) RETURNING numero::text`,
        [id, ctx.sucursalId, b.cajaId, b.clienteId ?? null, JSON.stringify(b.items), (q as { total: string }).total, b.notas ?? null, b.motivoDescuento ?? null, b.motivoPrecio ?? null, usuarioDe(req),
         fin?.planId ?? null, fin?.inicial ?? "0", fin?.primera ?? null, fin?.garante?.nombre ?? null, fin?.garante?.documento ?? null, fin?.garante?.telefono ?? null, fin?.excepciones ?? [], fin?.motivo ?? null, fin?.por ?? null, b.apartadoId ?? null, pagoPrevio, b.descuentoGeneral ?? "0", fin?.lineas ?? null, minimo.por, b.tipoDocumento, b.entrega ? JSON.stringify(b.entrega) : null]);
      if (b.apartadoId) await c.query("UPDATE apartados SET venta_por_cobrar_id = $2 WHERE id = $1 AND venta_por_cobrar_id IS NULL", [b.apartadoId, id]);
      return r.rows[0].numero;
    });
    if (b.cotizacionId) await marcarCotizacion(b.cotizacionId, empresaDe(req), { porCobrarId: id });
    rep.code(201);
    return { id, numero, total: (q as { total: string }).total };
  });

  /** Planes de financiamiento activos: el vendedor los elige (solo el administrador los crea y cambia el interés) */
  app.get("/central/por-cobrar/planes", async (req) => {
    const r = await pool.query(
      `SELECT id, nombre, cuotas, frecuencia, interes_pct::text AS "interesPct", inicial_min_pct::text AS "inicialMinPct", monto_minimo::text AS "montoMinimo",
              inicial_tipo AS "inicialTipo", inicial_min_monto::text AS "inicialMinMonto"
         FROM cxc_planes_catalogo WHERE empresa_id = $1 AND activo ORDER BY cuotas, nombre`, [empresaDe(req)]);
    return r.rows;
  });

  /** Vista previa del crédito mientras el vendedor arma la venta: cuota, interés, total y qué requisitos faltan (sin guardar nada) */
  app.post("/central/por-cobrar/plazos/previsualizar", async (req) => {
    const b = z.object({
      clienteId: uuid.optional(), total: z.string().regex(/^\d+(\.\d{1,2})?$/), financiamiento: FinanciamientoSchema,
      lineas: z.array(z.object({ total: z.string().regex(/^-?\d+(\.\d{1,2})?$/), descripcion: z.string().max(200).optional() })).max(500).optional(),
    }).parse(req.body);
    const ev = await evaluarFinanciamiento(pool, { empresaId: empresaDe(req), clienteId: b.clienteId, total: b.total, f: b.financiamiento, lineas: b.lineas });
    return { ...ev, puedeAprobar: tienePermiso(permisos(req), "venta.credito") };
  });

  const listarPorCobrar = async (req: any, soloMias: boolean) => {
    const permitidas = sucursalesDe(req);
    const mias = soloMias;
    const r = await pool.query(
      `SELECT v.id, v.numero::text, v.total::text, v.estado, v.creada_en AS "creadaEn", ca.nombre AS caja, s.nombre AS sucursal,
              cl.nombre AS cliente, u.nombre AS vendedor, jsonb_array_length(v.items) AS lineas, ed.encf, v.inicial::text AS inicial, (v.plan_id IS NOT NULL) AS "aPlazos"
         FROM ventas_por_cobrar v JOIN cajas ca ON ca.id = v.caja_id JOIN sucursales s ON s.id = v.sucursal_id
         LEFT JOIN clientes cl ON cl.id = v.cliente_id LEFT JOIN usuarios u ON u.id = v.creada_por
         LEFT JOIN ecf_documentos ed ON ed.venta_id = v.venta_id
        WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[])) AND (v.estado = 'PENDIENTE' OR v.cerrada_en > now() - interval '2 days')
          AND ($3::uuid IS NULL OR v.creada_por = $3)
        ORDER BY (v.estado = 'PENDIENTE') DESC, v.creada_en DESC LIMIT 200`, [empresaDe(req), permitidas, mias ? usuarioDe(req) : null]);
    return r.rows;
  };
  // El vendedor solo ve las suyas; la supervisión (admin.facturas) ve todas en su propia pantalla
  app.get("/central/por-cobrar", async (req) => listarPorCobrar(req, true));
  app.get("/central/por-cobrar-todas", async (req) => listarPorCobrar(req, false));

  const anularPorCobrar = async (req: any) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const permitidas = sucursalesDe(req);
    const r = await pool.query(
      `UPDATE ventas_por_cobrar v SET estado = 'ANULADA', cerrada_en = now(), cerrada_por = $4
        FROM sucursales s WHERE v.id = $1 AND s.id = v.sucursal_id AND s.empresa_id = $2 AND ($3::uuid[] IS NULL OR s.id = ANY($3::uuid[])) AND v.estado = 'PENDIENTE'
         AND ($5::boolean OR v.creada_por = $4)`,
      [id, empresaDe(req), permitidas, usuarioDe(req), tienePermiso(permisos(req), "admin.facturas")]);
    if (!r.rowCount) throw new ErrorNegocio("La venta no existe o ya no está pendiente", 404);
    await pool.query("UPDATE apartados SET venta_por_cobrar_id = NULL WHERE venta_por_cobrar_id = $1 AND estado = 'ACTIVO'", [id]); // el apartado sigue activo
    return { ok: true };
  };
  for (const u of ["/central/por-cobrar/:id/anular", "/central/por-cobrar-todas/:id/anular"]) app.post(u, anularPorCobrar);

  /** Cajas con turno abierto: dónde se puede facturar */
  const cajasAbiertas = async (req: any) => {
    const permitidas = sucursalesDe(req);
    const r = await pool.query(
      `SELECT ca.id AS "cajaId", ca.nombre AS caja, ca.tipo, s.id AS "sucursalId", s.nombre AS sucursal, u.nombre AS cajero, t.abierto_en AS "abiertoEn"
         FROM cajas ca JOIN sucursales s ON s.id = ca.sucursal_id
         LEFT JOIN turnos t ON t.caja_id = ca.id AND t.estado = 'ABIERTO' LEFT JOIN usuarios u ON u.id = t.usuario_id
        WHERE ca.activo AND NOT ca.eliminada AND s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2::uuid[]))
          AND (t.id IS NOT NULL OR ca.tipo = 'FACTURACION')  -- la de facturación no necesita turno abierto: se abre sola al facturar
        ORDER BY (ca.tipo = 'FACTURACION') DESC, s.nombre, ca.nombre`, [empresaDe(req), permitidas]);
    return r.rows;
  };
  for (const u of ["/central/facturas/cajas-abiertas", "/central/ventas/cajas-abiertas"]) app.get(u, cajasAbiertas);

  /** Vendedores que se pueden poner en una línea: usuarios activos que venden o facturan */
  const vendedores = async (req: any) => (await pool.query(
    `SELECT u.id, u.nombre FROM usuarios u JOIN roles r ON r.id = u.rol_id
      WHERE u.empresa_id = $1 AND u.activo AND r.permisos && ARRAY['*','admin.vender','admin.facturas']::text[] ORDER BY u.nombre`, [empresaDe(req)])).rows;
  for (const u of ["/central/facturas/vendedores", "/central/ventas/vendedores"]) app.get(u, vendedores);

  /** Cargos que se agregan a la factura con un botón (flete, armado): el servicio, su precio de lista y, si es de precio libre, su rango */
  const cargos = async (req: any) => (await pool.query(
    `SELECT c.tipo, pr.id AS "presentacionId", p.nombre, p.precio_variable AS "precioVariable",
            p.precio_variable_min::text AS "precioMin", p.precio_variable_max::text AS "precioMax",
            (SELECT x.precio::text FROM precios x JOIN listas_precio lp ON lp.id = x.lista_precio_id AND lp.es_predeterminada
              WHERE x.presentacion_id = pr.id AND x.activo AND x.sucursal_id IS NULL LIMIT 1) AS precio
       FROM empresas e
       CROSS JOIN LATERAL (VALUES ('FLETE', e.cargo_flete_id), ('ARMADO', e.cargo_armado_id)) c(tipo, producto_id)
       JOIN productos p ON p.id = c.producto_id AND p.activo
       JOIN presentaciones pr ON pr.producto_id = p.id AND pr.es_principal
      WHERE e.id = $1 ORDER BY c.tipo DESC`, [empresaDe(req)])).rows;
  for (const u of ["/central/facturas/cargos", "/central/ventas/cargos"]) app.get(u, cargos);

  /**
   * Vitrina: el catálogo con fotos para enseñarle al cliente desde la tableta del vendedor (o la PC). Cada producto con su foto, su precio
   * de lista, lo que hay en el almacén de la caja y su ficha de mueblería (modelo, color, material, medidas). Tocar uno lo agrega a la venta.
   */
  const vitrina = async (req: { headers: Record<string, unknown>; query: unknown }) => {
    const f = z.object({ cajaId: uuid, categoriaId: uuid.optional(), q: z.string().trim().max(60).optional(), conExistencia: z.enum(["1"]).optional() }).parse(req.query);
    const ctx = await cajaPermitida(req, f.cajaId);
    const base = (await pool.query<{ presentacionId: string; imagen: string | null; categoria: string | null; modelo: string | null; color: string | null; material: string | null;
      ancho: string | null; alto: string | null; fondo: string | null; seArma: boolean | null; garantiaMeses: number }>(
      `SELECT DISTINCT ON (p.id) pr.id AS "presentacionId", p.imagen, c.nombre AS categoria, m.modelo, m.color, m.material,
              m.ancho_cm::text AS ancho, m.alto_cm::text AS alto, m.fondo_cm::text AS fondo, m.se_arma AS "seArma", p.garantia_meses AS "garantiaMeses"
         FROM productos p JOIN presentaciones pr ON pr.producto_id = p.id
         LEFT JOIN categorias c ON c.id = p.categoria_id LEFT JOIN producto_mueble m ON m.producto_id = p.id
        WHERE p.empresa_id = $1 AND p.activo AND p.tipo <> 'SERVICIO'
          AND ($2::uuid IS NULL OR p.categoria_id = $2)
          AND ($3::text IS NULL OR p.nombre ILIKE $3 OR p.sku ILIKE $3 OR COALESCE(m.modelo,'') ILIKE $3 OR COALESCE(m.color,'') ILIKE $3)
        ORDER BY p.id, pr.factor
        LIMIT 300`, [ctx.empresaId, f.categoriaId ?? null, f.q ? `%${f.q}%` : null])).rows;
    if (!base.length) return [];
    const pres = new Map<string, PresentacionVenta>((await pool.query<PresentacionVenta>(`${SQL_PRESENTACION} AND pr.id = ANY($5::uuid[])`,
      [ctx.empresaId, ctx.sucursalId, ctx.almacenId, null, base.map((b) => b.presentacionId)])).rows.map((x) => [x.presentacionId, x]));
    // Piezas de exhibición o con detalle de esta sucursal, con su precio especial
    const exh = (await pool.query<{ id: string; productoId: string; condicion: string; nota: string | null; precio: string; disponible: string }>(
      `SELECT id, producto_id AS "productoId", condicion, nota, precio::text, disponible::text FROM piezas_exhibicion
        WHERE sucursal_id = $1 AND activo AND disponible > 0 ORDER BY precio`, [ctx.sucursalId])).rows;
    return base.flatMap((b) => {
      const p = pres.get(b.presentacionId);
      if (!p || (f.conExistencia && Number(p.existencia) <= 0 && p.tipo !== "COMBO")) return [];
      return [{ ...b, nombre: p.nombre, sku: p.sku, precio: p.precio, precioVariable: p.precioVariable, existencia: p.existencia, combo: p.tipo === "COMBO",
        exhibicion: exh.filter((x) => x.productoId === p.productoId).map(({ productoId: _p, ...x }) => x) }];
    }).sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
  };
  for (const u of ["/central/facturas/vitrina", "/central/ventas/vitrina"]) app.get(u, vitrina);

  /** Borradores de venta: cada usuario ve, guarda y borra solo los suyos (máximo 30; al pasar, se borran los más viejos) */
  const Borrador = z.object({ datos: z.record(z.unknown()), clienteNombre: z.string().trim().max(150).nullable().default(null), lineas: z.number().int().min(0).max(500), total: z.number().min(0).max(1e10) });
  for (const b of ["/central/facturas", "/central/ventas"]) {
    app.get(`${b}/borradores`, async (req) => (await pool.query(
      `SELECT id, cliente_nombre AS "clienteNombre", lineas, total::text, datos, actualizado_en AS "actualizadoEn"
         FROM ventas_borradores WHERE empresa_id = $1 AND usuario_id = $2 ORDER BY actualizado_en DESC LIMIT 30`, [empresaDe(req), usuarioDe(req)])).rows);
    app.put(`${b}/borradores/:id`, async (req) => {
      const { id } = z.object({ id: uuid }).parse(req.params);
      const d = Borrador.parse(req.body);
      if (JSON.stringify(d.datos).length > 200_000) throw new ErrorNegocio("El borrador es demasiado grande");
      const r = await pool.query(
        `INSERT INTO ventas_borradores (id, empresa_id, usuario_id, cliente_nombre, lineas, total, datos) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)
         ON CONFLICT (id) DO UPDATE SET cliente_nombre = $4, lineas = $5, total = $6, datos = $7::jsonb, actualizado_en = now()
          WHERE ventas_borradores.empresa_id = $2 AND ventas_borradores.usuario_id = $3`,
        [id, empresaDe(req), usuarioDe(req), d.clienteNombre, d.lineas, d.total.toFixed(2), JSON.stringify(d.datos)]);
      if (!r.rowCount) throw new ErrorNegocio("Ese borrador es de otro usuario", 403);
      await pool.query(
        `DELETE FROM ventas_borradores WHERE usuario_id = $1 AND id IN (SELECT id FROM ventas_borradores WHERE usuario_id = $1 ORDER BY actualizado_en DESC OFFSET 30)`, [usuarioDe(req)]);
      return { id };
    });
    app.delete(`${b}/borradores/:id`, async (req) => {
      const { id } = z.object({ id: uuid }).parse(req.params);
      await pool.query("DELETE FROM ventas_borradores WHERE id = $1 AND empresa_id = $2 AND usuario_id = $3", [id, empresaDe(req), usuarioDe(req)]);
      return { id };
    });
  }

  /** Precios e ITBIS de lo que se va a facturar (con los precios del nivel del cliente) */
  const cotizarFactura = async (req: any) => {
    const b = z.object({ cajaId: uuid, clienteId: uuid.optional(), items: ItemsSchema, descuentoGeneral: z.string().regex(/^\d+(\.\d{1,2})?$/, "Descuento inválido").optional(), cotizacionId: uuid.optional() }).parse(req.body);
    const ctx = await cajaPermitida(req, b.cajaId);
    const cz = await aplicarCotizacion(empresaDe(req), b.cotizacionId, b.items);
    b.items = cz.items;
    if (b.items.some((i) => i.precioLibre && !cz.cotizadas.has(i.presentacionId)) && !tienePermiso(permisos(req), "venta.precio_libre")) throw new ErrorNegocio("Cambiar el precio de una línea requiere el permiso «Facturar con precio libre».", 403);
    const crudo = await cotizar(pool, ctx, { clienteId: b.clienteId, items: b.items, descuentoGeneral: b.descuentoGeneral }, false);
    const q = resumen(crudo);
    // Avisa en pantalla qué líneas pasan del precio mínimo o del descuento máximo, y si el usuario puede autorizarlo él mismo
    const bajoMinimo = await revisarMinimos(pool, crudo, b.items);
    // Para la pantalla: cuánto hay de cada producto en la sucursal que cobra y con qué lista de precios se está vendiendo
    const ids = [...new Set(b.items.map((i) => i.presentacionId))];
    const existencias = Object.fromEntries((await pool.query<{ presentacionId: string; existencia: string; factor: string; tipo: string; controlaStock: boolean }>(
      `${SQL_PRESENTACION} AND pr.id = ANY($5::uuid[])`, [ctx.empresaId, ctx.sucursalId, ctx.almacenId, null, ids])).rows
      .map((x) => [x.presentacionId, x.tipo === "SERVICIO" || !x.controlaStock ? null : String(Math.floor(Number(x.existencia) / (Number(x.factor) || 1)))])) as Record<string, string | null>;
    const lista = crudo.nivelVenta
      ? (await pool.query<{ nombre: string; nivel: number | null }>("SELECT nombre, nivel FROM listas_precio WHERE id = $1", [crudo.nivelVenta])).rows[0] ?? null
      : null;
    return { ...q, existencias, listaPrecio: lista, ...(bajoMinimo.length ? { bajoMinimo, puedeAutorizarMinimo: tienePermiso(permisos(req), "venta.bajo_minimo") } : {}), ...(cz.numero ? { cotizacion: { numero: cz.numero, vigente: cz.cotizadas.size > 0, presentaciones: [...cz.cotizadas] } } : {}) };
  };
  for (const u of ["/central/facturas/cotizar", "/central/ventas/cotizar"]) app.post(u, cotizarFactura);

  app.post("/central/facturas", async (req, rep) => {
    soloSucursal();
    const b = z.object({
      cajaId: uuid, clienteId: uuid.optional(), tipoDocumento: z.enum(["E32", "E31", "B01", "B02", "B14", "B15", "B16", "SIN"]),
      notas: z.string().trim().max(300).optional(), ventaId: uuid.optional(), items: ItemsSchema, motivoPrecio: z.string().trim().max(200).optional(),
      motivoDescuento: z.string().trim().max(200).optional(), descuentoGeneral: z.string().regex(/^\d+(\.\d{1,2})?$/, "Descuento inválido").optional(),
      cotizacionId: uuid.optional(),
      autorizacionMinimo: z.string().max(2000).optional(),
      /** Venta a plazos en una sola operación (modo «una sola persona»): `pagos` es solo la inicial; el resto queda a crédito con su plan de cuotas */
      financiamiento: FinanciamientoSchema.optional(),
      /** Entrega a domicilio: al facturar queda programada en Entregas con los artículos de la factura */
      entrega: EntregaVentaSchema.optional(),
      pagos: z.array(z.object({
        formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CREDITO", "OTRO"]),
        monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido"), recibido: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(), referencia: z.string().max(60).optional(),
      })).min(1, "Falta la forma de pago"),
    }).parse(req.body);
    const ctxCaja = await cajaPermitida(req, b.cajaId);
    await exigirLicenciaParaVender();
    validarEntregaVenta(b.entrega);
    const usuarioId = usuarioDe(req);
    const cz = await aplicarCotizacion(empresaDe(req), b.cotizacionId, b.items);
    b.items = cz.items;
    if (cz.numero) b.notas = `Cotización ${cz.numero}${b.notas ? ` · ${b.notas}` : ""}`.slice(0, 300);
    if (b.tipoDocumento === "SIN") await exigirSinComprobante(b.cajaId);
    // Venta a plazos cobrada aquí (la inicial): se valida el plan y quién puede aprobar las excepciones del cliente
    let plazos: { ev: Awaited<ReturnType<typeof evaluarFinanciamiento>>; motivo: string | null; por: string | null } | null = null;
    if (b.financiamiento) {
      if (b.pagos.some((p) => p.formaPago === "CREDITO")) throw new ErrorNegocio("En una venta a plazos se cobra solo la inicial; el resto queda a crédito solo");
      const rq = resumen(await cotizar(pool, ctxCaja, { clienteId: b.clienteId, items: b.items, descuentoGeneral: b.descuentoGeneral }, false));
      const ev = await evaluarFinanciamiento(pool, { empresaId: empresaDe(req), clienteId: b.clienteId, total: rq.total, f: b.financiamiento, lineas: rq.lineas as LineaVenta[] });
      if (!b.pagos.reduce((a, x) => a.plus(x.monto), new Decimal(0)).eq(ev.inicial)) throw new ErrorNegocio(Number(ev.contado) > 0
        ? `Hoy se cobran RD$ ${new Decimal(ev.inicial).toFixed(2)} (RD$ ${ev.contado} de contado + RD$ ${ev.inicialFinanciado} de inicial): cobre exactamente ese monto`
        : `La inicial acordada es RD$ ${new Decimal(ev.inicial).toFixed(2)}: cobre exactamente ese monto`);
      let motivo: string | null = null, por: string | null = null;
      if (ev.excepciones.length) {
        if (!tienePermiso(permisos(req), "venta.credito")) throw new ErrorNegocio(`El crédito necesita la decisión de un supervisor: ${ev.excepciones.join("; ")}.`, 403);
        motivo = b.financiamiento.motivoExcepcion ?? null;
        if (!motivo || motivo.length < 5) throw new ErrorNegocio(`Indique el motivo para aprobar el crédito (mínimo 5 caracteres): ${ev.excepciones.join("; ")}.`);
        por = usuarioDe(req);
      }
      plazos = { ev, motivo, por };
    }
    // Descuentos manuales: solo con el permiso de aprobar descuentos (la persona que factura es quien los autoriza) y con motivo
    const hayDescuento = b.items.some((i) => Number(i.descuentoManual ?? 0) > 0) || Number(b.descuentoGeneral ?? 0) > 0;
    let autorizacion: string | undefined;
    if (hayDescuento) {
      if (!tienePermiso(permisos(req), "venta.descuento")) throw new ErrorNegocio("Los descuentos requieren el permiso de aprobar descuentos (supervisor).", 403);
      if (!b.motivoDescuento || b.motivoDescuento.length < 5) throw new ErrorNegocio("Indique el motivo del descuento (mínimo 5 caracteres).");
      const yo = (await pool.query<{ nombre: string }>("SELECT nombre FROM usuarios WHERE id = $1", [usuarioId])).rows[0];
      autorizacion = autorizacionDirecta(usuarioId, yo?.nombre ?? "Administración", "venta.descuento", b.cajaId);
    }
    // Precio libre: solo con el permiso y con motivo; queda en la auditoría
    const libres = b.items.filter((i) => i.precioLibre && !cz.cotizadas.has(i.presentacionId));
    if (libres.length) {
      if (!tienePermiso(permisos(req), "venta.precio_libre")) throw new ErrorNegocio("Cambiar el precio de una línea requiere el permiso «Facturar con precio libre».", 403);
      if (!b.motivoPrecio || b.motivoPrecio.length < 5) throw new ErrorNegocio("Indique el motivo del cambio de precio (mínimo 5 caracteres).");
    }
    const r = await enTransaccion(async (c) => {
      // Para cobrar hay que tener el turno de caja abierto por quien cobra (apertura y cierre, como en la caja)
      const miTurno = await c.query("SELECT 1 FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO' AND usuario_id = $2", [b.cajaId, usuarioId]);
      if (!miTurno.rowCount) throw new ErrorNegocio("Para cobrar abra su turno de caja (y ciérrelo al terminar). Si no, envíe la venta a caja.", 409);
      const pagosVenta = plazos ? [...b.pagos, { formaPago: "CREDITO" as const, monto: plazos.ev.financiado }] : b.pagos;
      const saldoAntes = plazos ? new Decimal((await c.query("SELECT COALESCE(SUM(monto),0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [b.clienteId])).rows[0].s) : new Decimal(0);
      const venta = await registrarVenta(c, b.cajaId, {
      usuarioId, ventaId: b.ventaId, clienteId: b.clienteId, tipoDocumento: b.tipoDocumento, notas: b.notas, items: b.items, descuentoGeneral: b.descuentoGeneral, pagos: pagosVenta,
      ...(plazos ? { autorizacionCredito: autorizacionDirecta(plazos.por ?? usuarioId, "Administración", "venta.credito", b.cajaId) } : {}),
      ...(hayDescuento ? { autorizacionDescuento: autorizacion, motivoDescuento: b.motivoDescuento } : {}),
      ...(tienePermiso(permisos(req), "venta.bajo_minimo")
        ? { autorizacionMinimo: autorizacionDirecta(usuarioId, "Administración", "venta.bajo_minimo", b.cajaId) }
        : b.autorizacionMinimo ? { autorizacionMinimo: b.autorizacionMinimo } : {}),
      }, { exigirSeries: true, omitirLimiteCredito: !!plazos?.por });
      if (b.entrega && !(venta as { duplicada?: boolean }).duplicada) await programarEntregaDeVenta(c, (venta as { id: string }).id, b.entrega, usuarioId);
      if (!plazos) {
        // Comisión de los vendedores de las líneas sobre lo que entró (lo que queda a crédito se comisiona al cobrarlo)
        if (!(venta as { duplicada?: boolean }).duplicada) {
          await devengarComision(c, { ventaId: (venta as { id: string }).id, cobrado: b.pagos.filter((p) => p.formaPago !== "CREDITO").reduce((a, p) => a.plus(p.monto), new Decimal(0)), concepto: "CONTADO" });
        }
        return venta;
      }
      const ventaId = (venta as { id: string }).id;
      const plan = await crearPlanDeVenta(c, {
        empresaId: ctxCaja.empresaId, sucursalId: ctxCaja.sucursalId, clienteId: b.clienteId!, ventaId, usuarioId, planId: plazos.ev.plan.id, financiado: plazos.ev.financiado, inicial: plazos.ev.inicial,
        primeraCuota: b.financiamiento!.primeraCuota ?? null, garante: b.financiamiento!.garante?.nombre ? { nombre: b.financiamiento!.garante.nombre, documento: b.financiamiento!.garante.documento, telefono: b.financiamiento!.garante.telefono ?? null } : null,
        excepciones: plazos.ev.excepciones, excepcionMotivo: plazos.motivo, excepcionPor: plazos.por, notas: "Venta a plazos desde la administración",
        contado: plazos.ev.contado, productos: plazos.ev.productos,
      });
      const turno = (await c.query<{ id: string }>("SELECT id FROM turnos WHERE caja_id = $1 AND estado = 'ABIERTO'", [b.cajaId])).rows[0];
      const saldoDespues = new Decimal((await c.query("SELECT COALESCE(SUM(monto),0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [b.clienteId])).rows[0].s);
      const formas = [...new Set(b.pagos.map((p) => p.formaPago))];
      const inicial = new Decimal(plazos.ev.inicial);
      const recibo = await emitirRecibo(c, {
        sucursalId: ctxCaja.sucursalId, tipo: "INICIAL", clienteId: b.clienteId!, ventaId, monto: inicial, formaPago: formas.length === 1 ? formas[0] : "MIXTO", referencia: b.pagos.find((x) => x.referencia)?.referencia ?? null,
        saldoAnterior: saldoAntes, saldoNuevo: saldoDespues, usuarioId, turnoId: turno?.id ?? null,
        aplicaciones: [{ ventaId, factura: (venta as { numero?: number }).numero ?? null, aplicado: inicial.toFixed(2), concepto: "Inicial" }],
      });
      return { ...venta, recibo, plazos: { plan: plan.nombre, cuotas: plan.cuotas.length, financiado: plan.capital, interes: plan.interes, totalAPagar: plan.total, inicial: plazos.ev.inicial } };
    });
    await pool.query(
      `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
       VALUES ($1,(SELECT sucursal_id FROM cajas WHERE id = $2),$3,$3,'venta.admin','venta',$4,$5)`,
      [uuidv7(), b.cajaId, usuarioId, (r as { id: string }).id, JSON.stringify({ origen: "administración", tipo: b.tipoDocumento, ...(libres.length ? { precioLibre: libres.map((i) => ({ presentacionId: i.presentacionId, precio: i.precioLibre })), motivoPrecio: b.motivoPrecio } : {}),
        ...(cz.cotizadas.size ? { cotizacion: cz.numero, precioCotizado: b.items.filter((i) => cz.cotizadas.has(i.presentacionId)).map((i) => ({ presentacionId: i.presentacionId, precio: i.precioLibre })) } : {}) })]).catch(() => undefined);
    if (b.cotizacionId) await marcarCotizacion(b.cotizacionId, empresaDe(req), { ventaId: (r as { id: string }).id });
    rep.code(201);
    return r;
  });
}

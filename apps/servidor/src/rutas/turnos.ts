import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7, rncValido, cedulaValida, formatoRD } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { contextoCaja, sucursalPropia } from "../contexto.js";
import { verificarAutorizacion } from "../autorizacion.js";
import { encolarFilas } from "../sync/outbox.js";
import { funcionHabilitada } from "./central-seguridad.js";

const decimal2 = z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido");

export async function rutasTurnos(app: FastifyInstance) {
  /** Cajas de esta sucursal. Con ?equipo=<id de la PC>: cuáles están libres y cuál es la de esa PC (para elegirla al instalar). */
  app.get("/cajas", async (req) => {
    const equipo = String((req.query as { equipo?: string }).equipo ?? "").slice(0, 80) || null;
    const r = await pool.query(
      `SELECT ca.id, ca.numero, ca.nombre, s.nombre AS sucursal,
              NOT EXISTS (SELECT 1 FROM cajas_equipos ce WHERE ce.caja_id = ca.id) AS libre,
              EXISTS (SELECT 1 FROM cajas_equipos ce WHERE ce.caja_id = ca.id AND ce.equipo_id = $2) AS mia
         FROM cajas ca JOIN sucursales s ON s.id = ca.sucursal_id
        WHERE ca.activo AND ca.tipo = 'CAJA' AND ($1::uuid IS NULL OR ca.sucursal_id = $1) ORDER BY s.nombre, ca.numero`,
      [sucursalPropia(), equipo],
    );
    return r.rows;
  });

  /**
   * Primera vez que una PC abre FactHome: el servidor le asigna la primera caja libre y queda ligada a esa PC
   * de forma definitiva (si vuelve a preguntar, recibe la misma caja). El administrador puede liberarla.
   */
  app.post("/cajas/asignar", async (req) => {
    const { equipoId, cajaId } = z.object({ equipoId: z.string().min(8).max(80), cajaId: z.string().uuid().optional() }).parse(req.body);
    return enTransaccion(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('cajas_equipos'))");
      const ya = (await c.query(
        `SELECT ca.id, ca.nombre, s.nombre AS sucursal FROM cajas_equipos ce JOIN cajas ca ON ca.id = ce.caja_id JOIN sucursales s ON s.id = ca.sucursal_id
          WHERE ce.equipo_id = $1 AND ca.activo AND ($2::uuid IS NULL OR ca.sucursal_id = $2)`, [equipoId, sucursalPropia()])).rows[0];
      if (ya) {
        // Definitiva: la PC no cambia de caja por su cuenta; solo el administrador la libera (Sucursales y terminales › Liberar PC)
        if (cajaId && cajaId !== ya.id) throw new ErrorNegocio(`Esta PC ya está asignada a la ${ya.nombre}. Solo el administrador puede cambiarla: debe liberarla en Sucursales y terminales.`, 409);
        return ya;
      }
      if (cajaId) {
        // La persona eligió la caja: debe ser de esta sucursal y estar libre
        const elegida = (await c.query(
          `SELECT ca.id, ca.nombre, s.nombre AS sucursal FROM cajas ca JOIN sucursales s ON s.id = ca.sucursal_id
            WHERE ca.id = $1 AND ca.activo AND ca.tipo = 'CAJA' AND ($2::uuid IS NULL OR ca.sucursal_id = $2) AND NOT EXISTS (SELECT 1 FROM cajas_equipos ce WHERE ce.caja_id = ca.id AND ce.equipo_id <> $3)`, [cajaId, sucursalPropia(), equipoId])).rows[0];
        if (!elegida) throw new ErrorNegocio("Esa caja ya está en uso por otra PC o no es de esta sucursal.", 409);
        await c.query("DELETE FROM cajas_equipos WHERE equipo_id = $1", [equipoId]);
        await c.query("INSERT INTO cajas_equipos (caja_id, equipo_id) VALUES ($1,$2)", [elegida.id, equipoId]);
        return elegida;
      }
      const libre = (await c.query(
        `SELECT ca.id, ca.nombre, s.nombre AS sucursal FROM cajas ca JOIN sucursales s ON s.id = ca.sucursal_id
          WHERE ca.activo AND ca.tipo = 'CAJA' AND ($1::uuid IS NULL OR ca.sucursal_id = $1) AND NOT EXISTS (SELECT 1 FROM cajas_equipos ce WHERE ce.caja_id = ca.id)
          ORDER BY s.nombre, ca.numero LIMIT 1`, [sucursalPropia()])).rows[0];
      if (!libre) throw new ErrorNegocio("Todas las cajas de este servidor ya están asignadas a otra PC. Pida al administrador que libere una (Sucursales y terminales) o que agregue una terminal.", 409);
      await c.query("DELETE FROM cajas_equipos WHERE equipo_id = $1", [equipoId]);
      await c.query("INSERT INTO cajas_equipos (caja_id, equipo_id) VALUES ($1,$2)", [libre.id, equipoId]);
      return libre;
    });
  });

  /** Configuración que la terminal necesita al arrancar (incluye qué módulos están activos). */
  app.get("/cajas/:cajaId/config", async (req) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    const r = await pool.query(
      `SELECT ca.id, ca.numero, ca.nombre, s.id AS "sucursalId", s.nombre AS sucursal,
              e.nombre_comercial AS empresa, e.rnc, e.tipo_negocio AS "tipoNegocio", e.modulos_extra AS "modulosExtra", e.aforo_activo AS "aforoActivo",
              COALESCE(cs.modulos, '{}'::jsonb) AS modulos,
              jsonb_build_object('logo', m.logo, 'primario', COALESCE(m.color_primario, '#b44d27'),
                                 'secundario', CASE WHEN m.empresa_id IS NULL THEN '#231b16' ELSE m.color_secundario END, 'logoEnTicket', COALESCE(m.logo_en_ticket, true), 'usarColores', COALESCE(m.usar_colores_logo, true),
                                 'formato', COALESCE(m.formato_ticket, '{}'::jsonb),
                                 'pantallaCliente', COALESCE(m.pantalla_cliente, '{}'::jsonb)) AS marca,
              COALESCE(NULLIF(btrim(s.direccion), ''), NULLIF(btrim(e.direccion), '')) AS direccion,
              COALESCE(NULLIF(btrim(s.telefono), ''), NULLIF(btrim(e.telefono), '')) AS telefono, e.id AS "empresaId",
              COALESCE((SELECT i.tasa * 100 FROM impuestos i WHERE i.empresa_id = e.id AND i.tipo = 'PROPINA' AND i.activo ORDER BY i.actualizado_en DESC LIMIT 1), 10)::float AS "propinaPct"
         FROM cajas ca JOIN sucursales s ON s.id = ca.sucursal_id JOIN empresas e ON e.id = s.empresa_id
         LEFT JOIN configuracion_sucursal cs ON cs.sucursal_id = s.id
         LEFT JOIN configuracion_marca m ON m.empresa_id = e.id
        WHERE ca.id = $1`,
      [cajaId],
    );
    if (!r.rowCount) throw new ErrorNegocio("Caja no encontrada", 404);
    const c = r.rows[0];
    const propia = sucursalPropia();
    if (propia && c.sucursalId !== propia) throw new ErrorNegocio("Esa caja es de otra sucursal: esta PC está conectada al servidor equivocado.", 409);
    // La pantalla del cliente también presenta las ofertas creadas en Ofertas (las vigentes de esta sucursal), tras las que armó a mano
    const creadas = await pool.query(
      `SELECT o.id, o.nombre, o.tipo, o.valor::text, o.lleva, o.paga, o.cantidad_minima::text AS "cantidadMinima",
              to_char(o.inicia_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS desde,
              to_char((o.termina_en - interval '1 second') AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS hasta
         FROM ofertas o
        WHERE o.empresa_id = $1 AND o.activo AND now() >= o.inicia_en AND now() < o.termina_en
          AND (o.sucursales IS NULL OR $2::uuid = ANY(o.sucursales))
          AND (o.dias_semana IS NULL OR extract(dow FROM now() AT TIME ZONE 'America/Santo_Domingo')::int = ANY(o.dias_semana))
          AND (o.hora_desde IS NULL OR o.hora_hasta IS NULL OR (CASE WHEN o.hora_desde <= o.hora_hasta
                 THEN (now() AT TIME ZONE 'America/Santo_Domingo')::time >= o.hora_desde AND (now() AT TIME ZONE 'America/Santo_Domingo')::time < o.hora_hasta
                 ELSE (now() AT TIME ZONE 'America/Santo_Domingo')::time >= o.hora_desde OR (now() AT TIME ZONE 'America/Santo_Domingo')::time < o.hora_hasta END))
        ORDER BY o.prioridad DESC, o.termina_en LIMIT 10`, [c.empresaId, c.sucursalId]);
    const texto = (o: any) =>
      o.tipo === "PORCENTAJE" ? `${Number(o.valor)}% de descuento`
      : o.tipo === "PRECIO_ESPECIAL" ? `Precio especial ${formatoRD(o.valor)}`
      : o.tipo === "LLEVA_PAGA" ? `Lleve ${o.lleva}, pague ${o.paga}`
      : o.tipo === "PAQUETE" ? `${o.lleva} por ${formatoRD(o.valor)}`
      : `Desde ${Number(o.cantidadMinima)} unidades a ${formatoRD(o.valor)} c/u`;
    const pc = c.marca?.pantallaCliente ?? {};
    const marca = { ...c.marca, pantallaCliente: { ...pc, ofertas: [
      ...(pc.ofertas ?? []),
      ...creadas.rows.map((o) => ({ id: o.id, titulo: o.nombre, texto: texto(o), precio: "", imagen: null, activa: true, desde: o.desde, hasta: o.hasta })),
    ] } };
    return { ...c, marca, modulos: { delivery: { activo: Boolean(c.modulos?.delivery?.activo) } },
      funciones: { sinComprobante: await funcionHabilitada(c.empresaId, "venta_sin_comprobante") } };
  });

  app.get("/cajas/:cajaId/usuarios", async (req) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    const r = await pool.query(
      `SELECT u.id, u.nombre, u.pin_hash IS NOT NULL AS "tienePin" FROM usuarios u
         JOIN roles ro ON ro.id = u.rol_id
         JOIN cajas ca ON ca.id = $1 JOIN sucursales s ON s.id = ca.sucursal_id
        WHERE u.empresa_id = s.empresa_id AND u.activo
          AND ('*' = ANY(ro.permisos) OR 'venta.crear' = ANY(ro.permisos) OR 'salon.mesero' = ANY(ro.permisos))
          AND (u.sucursales IS NULL OR s.id = ANY(u.sucursales))
        ORDER BY u.nombre`,
      [cajaId],
    );
    return r.rows;
  });

  /** Búsqueda de clientes desde la terminal: nombre, teléfono, cédula o RNC. */
  app.get("/cajas/:cajaId/clientes", async (req) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    // Sin texto (o con una sola letra) devuelve la lista de clientes para que la caja los muestre todos.
    const { q } = z.object({ q: z.string().trim().max(60).default("") }).parse(req.query);
    const filtro = q.length >= 2 ? q : "";
    const r = await pool.query(
      `SELECT c.id, c.nombre, c.tipo_documento AS "tipoDocumento", c.documento, c.telefono,
              lp.nivel, lp.nombre AS lista, c.limite_credito AS "limiteCredito", c.dias_credito AS "diasCredito",
              COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = c.id), 0) AS saldo
         FROM clientes c
         JOIN cajas ca ON ca.id = $1 JOIN sucursales s ON s.id = ca.sucursal_id AND s.empresa_id = c.empresa_id
         LEFT JOIN listas_precio lp ON lp.id = c.lista_precio_id
        WHERE c.activo AND ($2::text = '' OR c.nombre ILIKE '%' || $2::text || '%' OR c.documento LIKE $2::text || '%'
                            OR regexp_replace(c.telefono, '\D', '', 'g') LIKE regexp_replace($2::text, '\D', '', 'g') || '%')
        ORDER BY c.nombre LIMIT 100`,
      [cajaId, filtro],
    );
    return r.rows;
  });

  app.get("/cajas/:cajaId/clientes/:clienteId", async (req) => {
    const { cajaId, clienteId } = z.object({ cajaId: z.string().uuid(), clienteId: z.string().uuid() }).parse(req.params);
    return clientePorId(cajaId, clienteId);
  });

  /**
   * Cliente nuevo desde la caja. Siempre entra con Precio 1: los precios 2 y 3
   * se asignan con permiso (abajo) o desde la Administración.
   */
  app.post("/cajas/:cajaId/clientes", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    // Con comprobante fiscal (lo normal): RNC o cédula obligatorios. Sin comprobante: documento opcional.
    const b = z.object({
      usuarioId: z.string().uuid(),
      nombre: z.string().trim().min(3, "Escriba el nombre o la razón social").max(120),
      paraComprobante: z.boolean().default(true),
      tipoDocumento: z.enum(["RNC", "CEDULA", "PASAPORTE", "NINGUNO"]).default("NINGUNO"),
      documento: z.string().trim().max(20).nullable().default(null),
      telefono: z.string().trim().max(20).nullable().default(null),
      /** La cédula no pasó el dígito verificador pero el cajero confirmó que está bien escrita */
      confirmarDocumento: z.boolean().default(false),
    }).parse(req.body);
    if (b.paraComprobante && !(["RNC", "CEDULA"].includes(b.tipoDocumento) && b.documento)) {
      throw new ErrorNegocio("Para factura con comprobante fiscal el RNC o la cédula es obligatorio");
    }
    const doc = !b.documento || b.tipoDocumento === "NINGUNO" ? null
      : b.tipoDocumento === "PASAPORTE" ? b.documento.toUpperCase().replace(/\s/g, "") : b.documento.replace(/\D/g, "");
    if (b.tipoDocumento !== "NINGUNO" && !doc) throw new ErrorNegocio("Escriba el número del documento");
    if (b.tipoDocumento === "RNC" && !rncValido(doc!)) throw new ErrorNegocio("RNC inválido: revise los 9 dígitos (el último no coincide con el verificador de la DGII)");
    if (b.tipoDocumento === "CEDULA") {
      if (!/^\d{11}$/.test(doc!)) throw new ErrorNegocio("La cédula debe tener 11 dígitos");
      if (!cedulaValida(doc!) && !b.confirmarDocumento) throw new ErrorNegocio("El último dígito de la cédula no coincide: verifíquela con el documento");
    }
    if (b.tipoDocumento === "PASAPORTE" && !/^[A-Z0-9]{5,20}$/.test(doc!)) throw new ErrorNegocio("Pasaporte inválido");
    const ctx = await contextoCaja(cajaId);
    const id = uuidv7();
    try {
      await enTransaccion(async (c) => {
        await c.query(
          `INSERT INTO clientes (id, empresa_id, tipo_documento, documento, nombre, telefono, lista_precio_id, limite_credito, creado_por)
           VALUES ($1, $2, $3, $4, $5, $6, (SELECT id FROM listas_precio WHERE empresa_id = $2 AND nivel = 1), 0, $7)`,
          [id, ctx.empresaId, b.tipoDocumento, doc, b.nombre, b.telefono, b.usuarioId],
        );
        await encolarFilas(c, "clientes", [id]);
      });
    } catch (e: any) {
      if (e.code === "23505") throw new ErrorNegocio("Ya existe un cliente con ese documento: búsquelo con F4", 409);
      throw e;
    }
    rep.code(201);
    return clientePorId(cajaId, id);
  });

  /** Cambiar el nivel de precio de un cliente: requiere el PIN de un supervisor con el permiso cliente.precio. */
  app.put("/cajas/:cajaId/clientes/:clienteId/precio", async (req) => {
    const { cajaId, clienteId } = z.object({ cajaId: z.string().uuid(), clienteId: z.string().uuid() }).parse(req.params);
    const b = z.object({ usuarioId: z.string().uuid(), nivel: z.number().int().min(1).max(3), autorizacion: z.string().max(2000) }).parse(req.body);
    const a = verificarAutorizacion(b.autorizacion, "cliente.precio", cajaId);
    const ctx = await contextoCaja(cajaId);
    await enTransaccion(async (c) => {
      const antes = (await c.query(
        `SELECT lp.nivel FROM clientes cl LEFT JOIN listas_precio lp ON lp.id = cl.lista_precio_id WHERE cl.id = $1 AND cl.empresa_id = $2 FOR UPDATE OF cl`,
        [clienteId, ctx.empresaId],
      )).rows[0];
      if (!antes) throw new ErrorNegocio("Cliente no encontrado", 404);
      await c.query("UPDATE clientes SET lista_precio_id = (SELECT id FROM listas_precio WHERE empresa_id = $2 AND nivel = $3) WHERE id = $1",
        [clienteId, ctx.empresaId, b.nivel]);
      const audId = uuidv7();
      await c.query(
        `INSERT INTO auditoria (id, sucursal_id, usuario_id, autorizado_por, accion, entidad, entidad_id, detalle)
         VALUES ($1, $2, $3, $4, 'cliente.precio', 'cliente', $5, $6)`,
        [audId, ctx.sucursalId, b.usuarioId, a.supervisorId, clienteId, JSON.stringify({ antes: antes.nivel ?? 1, ahora: b.nivel })],
      );
      await encolarFilas(c, "clientes", [clienteId]);
      await encolarFilas(c, "auditoria", [audId]);
    });
    return { ...(await clientePorId(cajaId, clienteId)), autorizadoPor: a.supervisor };
  });

  app.get("/cajas/:cajaId/turno", async (req) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    const r = await pool.query(
      `SELECT t.id, t.abierto_en AS "abiertoEn", t.fondo_inicial AS "fondoInicial",
              u.id AS "usuarioId", u.nombre AS usuario
         FROM turnos t JOIN usuarios u ON u.id = t.usuario_id
        WHERE t.caja_id = $1 AND t.estado = 'ABIERTO'`,
      [cajaId],
    );
    return r.rows[0] ?? null;
  });

  app.post("/cajas/:cajaId/turno/abrir", async (req, rep) => {
    const { cajaId } = z.object({ cajaId: z.string().uuid() }).parse(req.params);
    const body = z.object({
      usuarioId: z.string().uuid(), fondoInicial: decimal2,
      /** Billetes y monedas con que se abre: {"1000": 2, "500": 4} (opcional) */
      conteoApertura: z.record(z.enum(["2000", "1000", "500", "200", "100", "50", "25", "10", "5", "1"]), z.number().int().min(0).max(100000)).optional(),
    }).parse(req.body);
    const turno = await abrirTurno(cajaId, body);
    rep.code(201);
    return turno;
  });
}

/** Abre el turno de una caja (lo usan la Caja y, en el modo de una sola persona, la Administración). */
export async function abrirTurno(cajaId: string, body: { usuarioId: string; fondoInicial: string; conteoApertura?: Record<string, number> }) {
  return await enTransaccion(async (c) => {
    const ctx = await contextoCaja(cajaId, c);
    const id = uuidv7();
    try {
      await c.query(
        `INSERT INTO turnos (id, sucursal_id, caja_id, usuario_id, abierto_en, fondo_inicial, conteo_apertura)
         VALUES ($1, $2, $3, $4, now(), $5, $6)`,
        [id, ctx.sucursalId, cajaId, body.usuarioId, body.fondoInicial,
          body.conteoApertura && Object.values(body.conteoApertura).some((n) => n > 0) ? JSON.stringify(Object.fromEntries(Object.entries(body.conteoApertura).filter(([, n]) => n > 0))) : null],
      );
    } catch (e: any) {
      if (e.code === "23505") throw new ErrorNegocio("Esta caja ya tiene un turno abierto", 409);
      throw e;
    }
    await c.query(
      `INSERT INTO sync_outbox (tabla, registro_id, operacion, payload)
       SELECT 'turnos', id, 'UPSERT', to_jsonb(t) FROM turnos t WHERE id = $1`,
      [id],
    );
    return { id };
  });
}

async function clientePorId(cajaId: string, clienteId: string) {
  const r = await pool.query(
    `SELECT c.id, c.nombre, c.tipo_documento AS "tipoDocumento", c.documento, c.telefono,
            COALESCE(lp.nivel, 1) AS nivel, lp.nombre AS lista, c.limite_credito AS "limiteCredito", c.dias_credito AS "diasCredito",
            COALESCE((SELECT SUM(m.monto) FROM cxc_movimientos m WHERE m.cliente_id = c.id), 0) AS saldo
       FROM clientes c
       JOIN cajas ca ON ca.id = $1 JOIN sucursales s ON s.id = ca.sucursal_id AND s.empresa_id = c.empresa_id
       LEFT JOIN listas_precio lp ON lp.id = c.lista_precio_id
      WHERE c.id = $2`,
    [cajaId, clienteId],
  );
  if (!r.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
  return r.rows[0];
}

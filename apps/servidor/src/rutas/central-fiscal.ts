import { sucursalesDe } from "../sesion.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { guardarCertificado, huellaEnUso, cifrarTexto, descifrarTexto } from "../fiscal/certificado-guardado.js";
import { usarCertificado, quitarCertificado, certificado, rncDelCertificado } from "../fiscal/firma.js";
import { dgii, transmisorPse, leerCredencialesMseller } from "../fiscal/transmisor.js";
import { rncValido } from "@facthome/compartido";
import { construirAcecf, construirAnecf } from "../fiscal/servicios-dgii.js";
import { firmarXml } from "../fiscal/firma.js";
import { PORTAL_URL } from "../licencia/cliente.js";
import { estadoTunel, tunelActivo } from "../tunel.js";

/** Estado de la certificación del software en el portal de FactHome (caché de 10 min). */
let cacheCert: { t: number; v: { autorizado: boolean; fecha: string | null; software: string; pasosHechos: number; totalPasos: number } | null } | null = null;
async function certificacionSoftware() {
  if (cacheCert && Date.now() - cacheCert.t < 600_000) return cacheCert.v;
  let v = null;
  try {
    const r = await fetch(`${PORTAL_URL()}/licencias/certificacion-dgii`, { signal: AbortSignal.timeout(5000) });
    if (r.ok) v = await r.json();
  } catch { /* sin internet */ }
  cacheCert = { t: Date.now(), v };
  return v;
}

/**
 * Administración de la facturación electrónica (central):
 * configuración fiscal, rangos autorizados por la DGII, bloques por
 * sucursal y monitoreo de los envíos.
 */
const uuid = z.string().uuid();
const TIPOS = ["E31", "E32", "E33", "E34", "E41", "E43", "E44", "E45", "E46", "E47"] as const;

export async function rutasCentralFiscal(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);

  app.get("/central/fiscal/config", async (req) => {
    const e = empresaDe(req);
    const r = await pool.query(
      `SELECT e.rnc, e.razon_social AS "razonSocial", e.nombre_comercial AS "nombreComercial",
              COALESCE(cf.direccion_emisor, '') AS "direccionEmisor", COALESCE(cf.ambiente, 'SIMULADO') AS ambiente,
              COALESCE(cf.transmisor, 'SIMULADO') AS transmisor, cf.pse_url AS "pseUrl", cf.pse_nombre AS "pseNombre",
              (cf.pse_token IS NOT NULL) AS "pseTokenConfigurado", COALESCE(cf.alerta_restantes, 500) AS "alertaRestantes"
         FROM empresas e LEFT JOIN configuracion_fiscal cf ON cf.empresa_id = e.id WHERE e.id = $1`,
      [e],
    );
    // De la cuenta de MSeller solo se muestra el correo y el final de la API Key; la clave nunca sale del servidor
    let pseCuenta: { email: string; claveFin: string } | null = null;
    const t = (await pool.query<{ t: string | null }>("SELECT pse_token AS t FROM configuracion_fiscal WHERE empresa_id = $1", [e])).rows[0]?.t;
    if (t) { try { const c = leerCredencialesMseller(descifrarTexto(t)); if (c) pseCuenta = { email: c.email, claveFin: c.apiKey.slice(-4) }; } catch { /* no se pudo leer: se pedirá de nuevo */ } }
    return { ...r.rows[0], pseCuenta };
  });

  app.put("/central/fiscal/config", async (req) => {
    const b = z
      .object({
        direccionEmisor: z.string().trim().min(5).max(200),
        ambiente: z.enum(["SIMULADO", "TESTECF", "CERTECF", "ECF"]),
        transmisor: z.enum(["SIMULADO", "DGII", "PSE"]),
        pseUrl: z.string().url().nullable().optional(),
        pseNombre: z.string().trim().max(40).nullable().optional(),
        pseToken: z.string().trim().max(2000).nullable().optional(), // undefined = no cambia; null o vacío = quitar
        alertaRestantes: z.number().int().min(0).default(500),
      })
      .refine((x) => x.transmisor !== "PSE" || !!x.pseUrl || /mseller/i.test(x.pseNombre ?? ""), "Indique la dirección del PSE")
      .refine((x) => (x.ambiente === "SIMULADO") === (x.transmisor === "SIMULADO"), "El transmisor simulado solo se usa en el ambiente simulado")
      .parse(req.body);
    const cambiaToken = b.pseToken !== undefined;
    const tokenCifrado = b.pseToken ? cifrarTexto(b.pseToken) : null;
    await pool.query(
      `INSERT INTO configuracion_fiscal (empresa_id, direccion_emisor, ambiente, transmisor, pse_url, alerta_restantes, pse_nombre, pse_token)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (empresa_id) DO UPDATE SET direccion_emisor = $2, ambiente = $3, transmisor = $4, pse_url = $5, alerta_restantes = $6,
         pse_nombre = $7, pse_token = CASE WHEN $9::boolean THEN $8 ELSE configuracion_fiscal.pse_token END`,
      [empresaDe(req), b.direccionEmisor, b.ambiente, b.transmisor, b.pseUrl ?? null, b.alertaRestantes, b.pseNombre || null, tokenCifrado, cambiaToken],
    );
    return { ok: true };
  });

  /** Prueba básica del proveedor e-CF de la empresa: se llega a su dirección y no rechaza la llave. */
  app.post("/central/fiscal/pse/probar", async (req) => {
    const cf = (await pool.query<{ transmisor: string; pse_url: string | null; pse_token: string | null; pse_nombre: string | null; ambiente: string }>(
      "SELECT transmisor, pse_url, pse_token, pse_nombre, ambiente FROM configuracion_fiscal WHERE empresa_id = $1", [empresaDe(req)])).rows[0];
    const esMseller = /mseller/i.test(cf?.pse_nombre ?? "");
    if (!cf || cf.transmisor !== "PSE" || (!esMseller && !(cf.pse_url || process.env.PSE_URL))) throw new ErrorNegocio("Elija «Proveedor de servicios (PSE)», escriba su dirección y guarde antes de probar");
    try {
      const t = transmisorPse(cf, cf.pse_token ? descifrarTexto(cf.pse_token) : null);
      if (!t) throw new Error("Falta la dirección del proveedor");
      await t.probar!();
      return { ok: true, mensaje: esMseller ? "MSeller aceptó el correo, la clave y la API Key de esta empresa. Esta prueba no envía ningún e-CF." : `Se llegó al proveedor y no rechazó la llave. Esta prueba no valida un envío de e-CF: pruebe en el sandbox del proveedor.` };
    } catch (e) {
      return { ok: false, mensaje: (e as Error).message };
    }
  });

  // ---- Rangos autorizados por la DGII ----
  app.get("/central/fiscal/autorizaciones", async (req) => {
    const r = await pool.query(
      `SELECT a.id, a.tipo_ecf AS tipo, a.desde, a.hasta, a.vence_en AS "venceEn",
              COALESCE((SELECT MAX(r.hasta) FROM ecf_rangos r WHERE r.autorizacion_id = a.id), a.desde - 1) AS "asignadoHasta"
         FROM ecf_autorizaciones a WHERE a.empresa_id = $1 ORDER BY a.tipo_ecf, a.desde`,
      [empresaDe(req)],
    );
    return r.rows.map((a) => ({ ...a, sinAsignar: String(Number(a.hasta) - Number(a.asignadoHasta)) }));
  });

  app.post("/central/fiscal/autorizaciones", async (req, rep) => {
    const b = z
      .object({ tipo: z.enum(TIPOS), desde: z.number().int().min(1), hasta: z.number().int().max(9999999999), venceEn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) })
      .refine((x) => x.hasta >= x.desde, "El rango es inválido")
      .parse(req.body);
    const id = uuidv7();
    await pool.query(
      "INSERT INTO ecf_autorizaciones (id, empresa_id, tipo_ecf, desde, hasta, vence_en) VALUES ($1,$2,$3,$4,$5,$6)",
      [id, empresaDe(req), b.tipo, b.desde, b.hasta, b.venceEn],
    );
    rep.code(201);
    return { id };
  });



  /** e-CF que otros contribuyentes nos enviaron, con el estado de nuestra aprobación comercial. */
  app.get("/central/fiscal/recibidos", async (req) => (await pool.query(
    `SELECT id, rnc_emisor, encf, monto_total::text, fecha_emision, recibido_en, acuse_estado, aprobacion_estado, aprobacion_motivo, aprobacion_resultado, aprobacion_respuesta, aprobacion_en
       FROM ecf_recibidos WHERE empresa_id = $1 ORDER BY recibido_en DESC LIMIT 200`, [empresaDe(req)])).rows);

  /** Acepta o rechaza comercialmente un e-CF recibido: arma el ACECF, lo firma y lo envía a la DGII. */
  app.post("/central/fiscal/recibidos/:id/aprobacion", async (req) => {
    const e = empresaDe(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ aceptado: z.boolean(), motivo: z.string().trim().max(250).optional() }).parse(req.body);
    if (!b.aceptado && !b.motivo) throw new ErrorNegocio("Para rechazar indique el motivo");
    const f = (await pool.query(
      `SELECT r.*, e.rnc AS rnc_comprador, cf.transmisor, cf.ambiente FROM ecf_recibidos r JOIN empresas e ON e.id = r.empresa_id
         LEFT JOIN configuracion_fiscal cf ON cf.empresa_id = e.id WHERE r.id = $1 AND r.empresa_id = $2`, [id, e])).rows[0];
    if (!f) throw new ErrorNegocio("Comprobante recibido no encontrado", 404);
    if (f.aprobacion_resultado === "ENVIADA") throw new ErrorNegocio("Este comprobante ya tiene su aprobación comercial enviada.");
    const xml = construirAcecf({
      rncEmisor: f.rnc_emisor, encf: f.encf, fechaEmision: f.fecha_emision, montoTotal: Number(f.monto_total).toFixed(2),
      rncComprador: f.rnc_comprador, aceptado: b.aceptado, motivoRechazo: b.motivo,
    });
    const real = f.transmisor === "DGII" && f.ambiente && f.ambiente !== "SIMULADO";
    let resultado: "ENVIADA" | "RECHAZADA" | "SIMULADA" = "SIMULADA";
    let respuesta = "Modo simulado: no se envió a la DGII.";
    if (real) {
      const r = await dgii(f.ambiente).aprobarComercial!(firmarXml(xml).xmlFirmado, f.rnc_comprador);
      resultado = r.aceptada ? "ENVIADA" : "RECHAZADA";
      respuesta = r.respuesta;
    }
    await pool.query(
      `UPDATE ecf_recibidos SET aprobacion_estado = $2, aprobacion_motivo = $3, aprobacion_resultado = $4, aprobacion_respuesta = $5, aprobacion_en = now() WHERE id = $1`,
      [id, b.aceptado ? 1 : 2, b.motivo ?? null, resultado, respuesta]);
    return { resultado, respuesta };
  });

  /** Números asignados y sin usar (desde el siguiente hasta el final de cada bloque): lo que se puede anular. */
  app.get("/central/fiscal/anulaciones", async (req) => {
    const e = empresaDe(req);
    const libres = (await pool.query(
      `SELECT r.id, r.tipo_ecf, r.siguiente::text AS desde, r.hasta::text AS hasta, s.nombre AS sucursal, r.vence_en
         FROM ecf_rangos r JOIN sucursales s ON s.id = r.sucursal_id
        WHERE s.empresa_id = $1 AND r.siguiente <= r.hasta ORDER BY r.tipo_ecf, r.desde`, [e])).rows;
    const hechas = (await pool.query(
      `SELECT id, tipo_ecf, desde::text, hasta::text, cantidad::text, estado, respuesta, creado_en
         FROM ecf_anulaciones WHERE empresa_id = $1 ORDER BY creado_en DESC LIMIT 50`, [e])).rows;
    const ambiente = (await pool.query<{ ambiente: string | null }>("SELECT ambiente FROM configuracion_fiscal WHERE empresa_id = $1", [e])).rows[0]?.ambiente ?? "SIMULADO";
    return { libres, hechas, ambiente };
  });

  /**
   * Retira un bloque que se registró con números de PRUEBA (TesteCF/CerteCF o simulado): deja de usarse en esta empresa sin avisar a la DGII.
   * Así la sucursal no sigue numerando con esos números cuando se pase a producción y se registren los rangos reales.
   * No se permite en producción: ahí lo que no se usa se anula ante la DGII.
   */
  app.post("/central/fiscal/rangos/:id/retirar", async (req) => {
    const e = empresaDe(req);
    const { id } = z.object({ id: uuid }).parse(req.params);
    return enTransaccion(async (c) => {
      const amb = (await c.query<{ ambiente: string | null }>("SELECT ambiente FROM configuracion_fiscal WHERE empresa_id = $1", [e])).rows[0]?.ambiente ?? "SIMULADO";
      if (amb === "ECF") throw new ErrorNegocio("En producción los números sin usar se anulan ante la DGII: use «Anular ante la DGII». Para retirar un bloque de prueba, cambie antes el ambiente a Certificación o Pruebas.", 409);
      const rg = (await c.query(
        `SELECT r.* FROM ecf_rangos r JOIN sucursales s ON s.id = r.sucursal_id WHERE r.id = $1 AND s.empresa_id = $2 FOR UPDATE OF r`, [id, e])).rows[0];
      if (!rg) throw new ErrorNegocio("Bloque no encontrado", 404);
      if (Number(rg.siguiente) > Number(rg.hasta)) throw new ErrorNegocio("Este bloque ya se usó completo: no queda nada por retirar.");
      const cantidad = Number(rg.hasta) - Number(rg.siguiente) + 1;
      await c.query("UPDATE ecf_rangos SET siguiente = hasta + 1 WHERE id = $1", [id]);
      return { retirados: cantidad };
    });
  });

  /** Anula ante la DGII lo que queda sin usar de un bloque. Esos números no se vuelven a usar. */
  app.post("/central/fiscal/anulaciones", async (req, rep) => {
    const e = empresaDe(req);
    const b = z.object({ rangoId: uuid }).parse(req.body);
    const r = await enTransaccion(async (c) => {
      const rg = (await c.query(
        `SELECT r.* FROM ecf_rangos r JOIN sucursales s ON s.id = r.sucursal_id
          WHERE r.id = $1 AND s.empresa_id = $2 FOR UPDATE OF r`, [b.rangoId, e])).rows[0];
      if (!rg) throw new ErrorNegocio("Bloque no encontrado", 404);
      if (Number(rg.siguiente) > Number(rg.hasta)) throw new ErrorNegocio("Este bloque ya se usó completo: no queda nada por anular.");
      const emp = (await c.query(
        `SELECT e.rnc, cf.transmisor, cf.ambiente FROM empresas e LEFT JOIN configuracion_fiscal cf ON cf.empresa_id = e.id WHERE e.id = $1`, [e])).rows[0];
      const fmt = (n: number) => `${rg.tipo_ecf}${String(n).padStart(10, "0")}`;
      const desde = Number(rg.siguiente), hasta = Number(rg.hasta);
      const xml = construirAnecf({ rncEmisor: emp.rnc, rangos: [{ tipo: rg.tipo_ecf, desde: fmt(desde), hasta: fmt(hasta) }] });
      const real = emp.transmisor === "DGII" && emp.ambiente && emp.ambiente !== "SIMULADO";
      let estado: "ENVIADA" | "RECHAZADA" | "SIMULADA" = "SIMULADA";
      let respuesta = "Modo simulado: no se envió a la DGII.";
      if (real) {
        const t = dgii(emp.ambiente);
        const res = await t.anularRango!(firmarXml(xml).xmlFirmado, emp.rnc);
        estado = res.aceptada ? "ENVIADA" : "RECHAZADA";
        respuesta = res.respuesta;
      }
      await c.query(
        `INSERT INTO ecf_anulaciones (id, empresa_id, tipo_ecf, desde, hasta, cantidad, estado, respuesta, xml) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [uuidv7(), e, rg.tipo_ecf, desde, hasta, hasta - desde + 1, estado, respuesta, xml]);
      // Aceptada (o simulada): se consumen los números para que nadie los vuelva a emitir
      if (estado !== "RECHAZADA") await c.query("UPDATE ecf_rangos SET siguiente = hasta + 1 WHERE id = $1", [rg.id]);
      return { estado, respuesta, cantidad: hasta - desde + 1 };
    });
    rep.code(201);
    return r;
  });

  /** Asigna a una sucursal el siguiente bloque libre de una autorización. */
  app.post("/central/fiscal/rangos", async (req, rep) => {
    const b = z.object({ autorizacionId: uuid, sucursalId: uuid, cantidad: z.number().int().min(1).max(10_000_000) }).parse(req.body);
    const r = await enTransaccion(async (c) => {
      const a = (await c.query("SELECT * FROM ecf_autorizaciones WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [b.autorizacionId, empresaDe(req)])).rows[0];
      if (!a) throw new ErrorNegocio("Autorización no encontrada", 404);
      const ult = (await c.query("SELECT MAX(hasta) AS h FROM ecf_rangos WHERE autorizacion_id = $1", [a.id])).rows[0].h;
      const desde = ult ? Number(ult) + 1 : Number(a.desde);
      const hasta = Math.min(desde + b.cantidad - 1, Number(a.hasta));
      if (desde > Number(a.hasta)) throw new ErrorNegocio("Esta autorización ya está asignada completa. Solicite un nuevo rango a la DGII.");
      const id = uuidv7();
      try {
        await c.query(
          `INSERT INTO ecf_rangos (id, autorizacion_id, sucursal_id, tipo_ecf, desde, hasta, siguiente, vence_en)
           VALUES ($1,$2,$3,$4,$5,$6,$5,$7)`,
          [id, a.id, b.sucursalId, a.tipo_ecf, desde, hasta, a.vence_en],
        );
      } catch (e) {
        // Restricción «ningún número en dos bloques del mismo tipo»: esos números ya están asignados (p. ej. un rango registrado dos veces)
        if ((e as { code?: string }).code === "23P01") throw new ErrorNegocio(`Los números ${a.tipo_ecf} ${desde}–${hasta} ya pertenecen a un bloque asignado. Probablemente este rango está registrado dos veces: asigne otra autorización de la DGII.`, 409);
        throw e;
      }
      return { id, tipo: a.tipo_ecf, desde, hasta, cantidad: hasta - desde + 1 };
    });
    rep.code(201);
    return r;
  });

  // ---- Editar o eliminar lo ya registrado (sin tocar números que ya se usaron) ----
  const solapado = (e: unknown, msg: string) => { if ((e as { code?: string }).code === "23P01") throw new ErrorNegocio(msg, 409); throw e; };

  /** Autorizaciones con sus bloques asignados, para poder editarlos. */
  app.get("/central/fiscal/rangos", async (req) => {
    const e = empresaDe(req);
    const aut = (await pool.query(
      `SELECT id, tipo_ecf AS tipo, desde::text, hasta::text, vence_en AS "venceEn" FROM ecf_autorizaciones WHERE empresa_id = $1 ORDER BY tipo_ecf, desde`, [e])).rows;
    const bloques = (await pool.query(
      `SELECT r.id, r.autorizacion_id AS "autorizacionId", r.sucursal_id AS "sucursalId", s.nombre AS sucursal, r.tipo_ecf AS tipo,
              r.desde::text, r.hasta::text, r.siguiente::text, r.vence_en AS "venceEn",
              EXISTS (SELECT 1 FROM ecf_documentos d WHERE d.rango_id = r.id) OR EXISTS (SELECT 1 FROM ecf_reservas v WHERE v.rango_id = r.id) AS "enUso"
         FROM ecf_rangos r JOIN sucursales s ON s.id = r.sucursal_id JOIN ecf_autorizaciones a ON a.id = r.autorizacion_id
        WHERE a.empresa_id = $1 ORDER BY r.tipo_ecf, r.desde`, [e])).rows;
    return aut.map((a) => ({ ...a, bloques: bloques.filter((b) => b.autorizacionId === a.id) }));
  });

  /** Corrige una autorización: el fin del rango y su vencimiento; el inicio solo si todavía no tiene bloques asignados. */
  app.put("/central/fiscal/autorizaciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ desde: z.number().int().min(1).optional(), hasta: z.number().int().max(9999999999).optional(), venceEn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body);
    return enTransaccion(async (c) => {
      const a = (await c.query("SELECT * FROM ecf_autorizaciones WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [id, empresaDe(req)])).rows[0];
      if (!a) throw new ErrorNegocio("Autorización no encontrada", 404);
      const rg = (await c.query("SELECT MIN(desde) AS d, MAX(hasta) AS h, COUNT(*)::int AS n FROM ecf_rangos WHERE autorizacion_id = $1", [id])).rows[0];
      const desde = b.desde ?? Number(a.desde), hasta = b.hasta ?? Number(a.hasta);
      if (hasta < desde) throw new ErrorNegocio("El rango es inválido: «Hasta» no puede ser menor que «Desde».");
      if (rg.n > 0) {
        if (desde !== Number(a.desde)) throw new ErrorNegocio("Este rango ya tiene bloques asignados a sucursales: el inicio no se puede cambiar. Retire o elimine los bloques primero.");
        if (hasta < Number(rg.h)) throw new ErrorNegocio(`«Hasta» no puede ser menor que ${rg.h}, donde termina el último bloque asignado.`);
      }
      try {
        await c.query("UPDATE ecf_autorizaciones SET desde = $2, hasta = $3, vence_en = COALESCE($4::date, vence_en) WHERE id = $1", [id, desde, hasta, b.venceEn ?? null]);
      } catch (e) { solapado(e, "Ese rango se cruza con otro ya registrado."); }
      if (b.venceEn) await c.query("UPDATE ecf_rangos SET vence_en = $2 WHERE autorizacion_id = $1", [id, b.venceEn]);
      return { ok: true };
    });
  });

  /** Elimina una autorización que no tiene bloques asignados. */
  app.delete("/central/fiscal/autorizaciones/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    return enTransaccion(async (c) => {
      const a = (await c.query("SELECT id FROM ecf_autorizaciones WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [id, empresaDe(req)])).rows[0];
      if (!a) throw new ErrorNegocio("Autorización no encontrada", 404);
      const n = (await c.query("SELECT COUNT(*)::int AS n FROM ecf_rangos WHERE autorizacion_id = $1", [id])).rows[0].n;
      if (n > 0) throw new ErrorNegocio("Esta autorización tiene bloques asignados a sucursales: elimine o retire primero esos bloques.", 409);
      await c.query("DELETE FROM ecf_autorizaciones WHERE id = $1", [id]);
      return { ok: true };
    });
  });

  /** Corrige un bloque asignado: dónde termina, su vencimiento y —si todavía no se usó— la sucursal. Los números ya usados no se tocan. */
  app.put("/central/fiscal/rangos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ hasta: z.number().int().max(9999999999).optional(), sucursalId: uuid.optional(), venceEn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body);
    return enTransaccion(async (c) => {
      const rg = (await c.query(
        `SELECT r.*, a.hasta AS aut_hasta FROM ecf_rangos r JOIN ecf_autorizaciones a ON a.id = r.autorizacion_id
          WHERE r.id = $1 AND a.empresa_id = $2 FOR UPDATE OF r`, [id, empresaDe(req)])).rows[0];
      if (!rg) throw new ErrorNegocio("Bloque no encontrado", 404);
      const reservado = (await c.query("SELECT COALESCE(MAX(hasta), 0) AS h FROM ecf_reservas WHERE rango_id = $1", [id])).rows[0].h;
      const documentos = (await c.query("SELECT 1 FROM ecf_documentos WHERE rango_id = $1 LIMIT 1", [id])).rowCount;
      const hasta = b.hasta ?? Number(rg.hasta);
      const minimo = Math.max(Number(rg.siguiente) - 1, Number(rg.desde), Number(reservado));
      if (hasta < minimo) throw new ErrorNegocio(`El bloque no puede terminar antes del ${minimo}: esos números ya se usaron o están reservados por una caja.`);
      if (hasta > Number(rg.aut_hasta)) throw new ErrorNegocio(`El bloque no puede pasar de ${rg.aut_hasta}, donde termina el rango autorizado por la DGII.`);
      const sucursal = b.sucursalId ?? rg.sucursal_id;
      if (sucursal !== rg.sucursal_id) {
        if (documentos || Number(reservado) > 0 || Number(rg.siguiente) !== Number(rg.desde)) throw new ErrorNegocio("Este bloque ya se empezó a usar: no se puede pasar a otra sucursal.", 409);
        const ok = (await c.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2", [sucursal, empresaDe(req)])).rowCount;
        if (!ok) throw new ErrorNegocio("Sucursal no encontrada", 404);
      }
      try {
        await c.query("UPDATE ecf_rangos SET hasta = $2, sucursal_id = $3, vence_en = COALESCE($4::date, vence_en) WHERE id = $1", [id, hasta, sucursal, b.venceEn ?? null]);
      } catch (e) { solapado(e, "Esos números se cruzan con otro bloque ya asignado de ese tipo."); }
      return { ok: true };
    });
  });

  /** Elimina un bloque asignado que todavía no se ha usado ni está reservado por una caja. */
  app.delete("/central/fiscal/rangos/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    return enTransaccion(async (c) => {
      const rg = (await c.query(
        `SELECT r.* FROM ecf_rangos r JOIN ecf_autorizaciones a ON a.id = r.autorizacion_id WHERE r.id = $1 AND a.empresa_id = $2 FOR UPDATE OF r`, [id, empresaDe(req)])).rows[0];
      if (!rg) throw new ErrorNegocio("Bloque no encontrado", 404);
      const usado = Number(rg.siguiente) !== Number(rg.desde)
        || (await c.query("SELECT 1 FROM ecf_documentos WHERE rango_id = $1 LIMIT 1", [id])).rowCount
        || (await c.query("SELECT 1 FROM ecf_reservas WHERE rango_id = $1 LIMIT 1", [id])).rowCount;
      if (usado) throw new ErrorNegocio("Este bloque ya se usó o está reservado por una caja: no se puede eliminar. Si es de prueba, use «Retirar bloque de prueba»; si es real, use «Anular ante la DGII».", 409);
      await c.query("DELETE FROM ecf_rangos WHERE id = $1", [id]);
      return { ok: true };
    });
  });

  app.get("/central/fiscal/secuencias", async (req) => {
    const r = await pool.query(
      `SELECT s.*, COALESCE(cf.alerta_restantes, 500) AS alerta
         FROM rpt_ecf_secuencias s LEFT JOIN configuracion_fiscal cf ON cf.empresa_id = s.empresa_id
        WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.sucursal_id = ANY($2)) ORDER BY s.sucursal, s.tipo_ecf`,
      [empresaDe(req), sucursalesDe(req)],
    );
    return r.rows;
  });

  // ---- NCF serie B: rangos autorizados (no altera e-CF) ----
  app.get("/central/fiscal/ncf/rangos", async (req) => {
    const r = await pool.query(
      `SELECT r.id, r.sucursal_id AS "sucursalId", s.nombre AS sucursal, r.tipo,
              r.desde::text, r.hasta::text, r.siguiente::text,
              to_char(r.vence_en, 'YYYY-MM-DD') AS "venceEn", r.activo,
              GREATEST(0, r.hasta - r.siguiente + 1)::text AS disponibles
         FROM facturacion_rangos_ncf r
         JOIN sucursales s ON s.id = r.sucursal_id
        WHERE s.empresa_id = $1 AND ($2::uuid[] IS NULL OR s.id = ANY($2))
        ORDER BY s.nombre, r.tipo, r.desde`,
      [empresaDe(req), sucursalesDe(req)],
    );
    return r.rows;
  });

  app.post("/central/fiscal/ncf/rangos", async (req, rep) => {
    const b = z.object({
      sucursalId: uuid, tipo: z.enum(["B01", "B02", "B14", "B15", "B16"]),
      desde: z.number().int().min(1).max(99999999),
      hasta: z.number().int().min(1).max(99999999),
      venceEn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }).refine(x => x.hasta >= x.desde, "Rango inválido").parse(req.body);
    const permitidas = sucursalesDe(req);
    if (permitidas && !permitidas.includes(b.sucursalId)) throw new ErrorNegocio("Sucursal no autorizada", 403);
    const resultado = await enTransaccion(async c => {
      // Serializa altas por empresa/tipo para impedir rangos superpuestos.
      await c.query("SELECT id FROM empresas WHERE id=$1 FOR UPDATE", [empresaDe(req)]);
      const suc = await c.query("SELECT id FROM sucursales WHERE id=$1 AND empresa_id=$2", [b.sucursalId, empresaDe(req)]);
      if (!suc.rowCount) throw new ErrorNegocio("Sucursal no encontrada", 404);
      // to_date acepta 2026-02-30 (lo pasa a marzo): la fecha es válida solo si vuelve igual
      const fecha = await c.query(
        "SELECT to_char(to_date($1::text, 'YYYY-MM-DD'), 'YYYY-MM-DD') = $1::text AS valida, to_date($1::text, 'YYYY-MM-DD') >= CURRENT_DATE AS vigente",
        [b.venceEn]);
      if (!fecha.rows[0]?.valida || !fecha.rows[0]?.vigente) throw new ErrorNegocio("Fecha de vencimiento inválida o vencida", 400);
      const choque = await c.query(
        `SELECT r.id FROM facturacion_rangos_ncf r JOIN sucursales s ON s.id=r.sucursal_id
          WHERE s.empresa_id=$1 AND r.tipo=$2 AND r.desde <= $4 AND r.hasta >= $3 LIMIT 1`,
        [empresaDe(req), b.tipo, b.desde, b.hasta],
      );
      if (choque.rowCount) throw new ErrorNegocio("El rango se superpone con uno ya registrado", 409);
      const id = uuidv7();
      await c.query(`INSERT INTO facturacion_rangos_ncf(id,sucursal_id,tipo,desde,hasta,siguiente,vence_en)
                     VALUES($1,$2,$3,$4,$5,$4,$6)`, [id,b.sucursalId,b.tipo,b.desde,b.hasta,b.venceEn]);
      return { id };
    });
    rep.code(201);
    return resultado;
  });

  app.patch("/central/fiscal/ncf/rangos/:id/estado", async (req) => {
    const id = uuid.parse((req.params as { id: string }).id);
    const b = z.object({ activo: z.boolean() }).parse(req.body);
    const r = await pool.query(
      `UPDATE facturacion_rangos_ncf r SET activo=$3
        FROM sucursales s WHERE r.id=$1 AND r.sucursal_id=s.id AND s.empresa_id=$2
          AND ($4::uuid[] IS NULL OR s.id=ANY($4)) RETURNING r.id`,
      [id, empresaDe(req), b.activo, sucursalesDe(req)],
    );
    if (!r.rowCount) throw new ErrorNegocio("Rango no encontrado", 404);
    return { ok: true };
  });

  // ---- Documentos y envíos ----


  /**
   * ¿Puede esta empresa emitir comprobantes electrónicos con la DGII? Revisa cada requisito y, si falta algo, dice qué.
   * Lo que solo la DGII puede dar (autorización de emisor, e-NCF) se comprueba por sus efectos:
   * una autenticación exitosa con su certificado y un rango vigente.
   */
  app.get("/central/fiscal/verificacion", async (req) => {
    const e = empresaDe(req);
    type Estado = "ok" | "falta" | "aviso" | "info";
    const items: { id: string; titulo: string; estado: Estado; detalle: string; accion?: string }[] = [];
    const poner = (id: string, titulo: string, estado: Estado, detalle: string, accion?: string) => items.push({ id, titulo, estado, detalle, accion });

    const emp = (await pool.query(
      `SELECT e.rnc, e.razon_social, COALESCE(cf.direccion_emisor, '') AS direccion, COALESCE(cf.ambiente, 'SIMULADO') AS ambiente,
              COALESCE(cf.transmisor, 'SIMULADO') AS transmisor, cf.pse_url, COALESCE(cf.alerta_restantes, 500) AS alerta,
              cf.autenticacion_ok_en AS "autOk"
         FROM empresas e LEFT JOIN configuracion_fiscal cf ON cf.empresa_id = e.id WHERE e.id = $1`, [e])).rows[0];
    let autenticadoProduccion = false;

    // 0. ¿Puede esta empresa emitir ya con la DGII? Se confirma con la autenticación en producción (abajo).
    const idxAut = items.length;
    poner("autorizacion", "Autorización de la DGII para emitir e-CF", "falta", "", "");

    // 0b. Certificación del software (FactHome) ante la DGII: la lleva el proveedor en su portal
    const sw = await certificacionSoftware();
    if (!sw) poner("software", "Certificación de FactHome ante la DGII", "info", "No se pudo consultar el portal de FactHome (sin internet).");
    else if (sw.autorizado) poner("software", "Certificación de FactHome ante la DGII", "ok", `${sw.software} está autorizado por la DGII${sw.fecha ? ` desde el ${new Date(sw.fecha + "T12:00:00").toLocaleDateString("es-DO")}` : ""}.`);
    else poner("software", "Certificación de FactHome ante la DGII", "aviso", `${sw.software} está en proceso de certificación: ${sw.pasosHechos} de ${sw.totalPasos} pasos completados.`, "Lo gestiona FactHome; no necesita hacer nada. Hasta entonces no se garantiza la emisión de e-CF en producción.");

    // 1. Datos del emisor
    const rnc = String(emp.rnc ?? "").replace(/\D/g, "");
    if (!rnc || !rncValido(rnc)) poner("rnc", "RNC del emisor", "falta", rnc ? `El RNC «${emp.rnc}» no es válido.` : "La empresa no tiene RNC.", "Corrija el RNC de la empresa (Negocio › Apariencia / datos de la empresa).");
    else poner("rnc", "RNC del emisor", "ok", `RNC ${rnc} · ${emp.razon_social}`);
    if (String(emp.direccion).trim().length < 5) poner("direccion", "Dirección del emisor", "falta", "Falta la dirección fiscal que sale en el comprobante.", "Escríbala en Fiscal › Configuración.");
    else poner("direccion", "Dirección del emisor", "ok", String(emp.direccion));

    // 2. Ambiente y forma de envío
    const real = emp.transmisor !== "SIMULADO" && emp.ambiente !== "SIMULADO";
    if (!real) poner("ambiente", "Envío a la DGII", "falta", "Está en modo SIMULADO: los comprobantes NO se envían a la DGII y no tienen validez fiscal.", "En Fiscal › Configuración elija el ambiente (TesteCF / CerteCF / producción) y el envío «DGII» cuando ya esté autorizado.");
    else if (emp.ambiente !== "ECF") poner("ambiente", "Envío a la DGII", "aviso", `Ambiente de ${emp.ambiente === "TESTECF" ? "pruebas (TesteCF)" : "certificación (CerteCF)"}: sirve para las pruebas, no para facturar de verdad.`, "Cuando la DGII le autorice como emisor, cambie el ambiente a producción (ECF).");
    else poner("ambiente", "Envío a la DGII", "ok", emp.transmisor === "PSE" ? "Producción, a través de un proveedor (PSE)." : "Producción, envío directo a la DGII.");
    if (emp.transmisor === "PSE" && !emp.pse_url) poner("pse", "Proveedor de servicios (PSE)", "falta", "Eligió enviar por un PSE pero no indicó su dirección.", "Escríbala en Fiscal › Configuración.");

    // 3. Certificado digital
    const cert = (await pool.query("SELECT titular, vence, huella FROM certificados_digitales WHERE empresa_id = $1 AND activo", [e])).rows[0];
    if (!cert) poner("certificado", "Certificado digital", "falta", "No hay un certificado digital cargado: sin él no se pueden firmar los comprobantes.", "Cargue el archivo .p12 en Fiscal › Certificado digital.");
    else {
      const dias = Math.floor((new Date(cert.vence).getTime() - Date.now()) / 86400000);
      if (dias < 0) poner("certificado", "Certificado digital", "falta", `El certificado de ${cert.titular} venció hace ${-dias} día(s).`, "Renueve el certificado con la prestadora y cárguelo de nuevo.");
      else if (dias <= 30) poner("certificado", "Certificado digital", "aviso", `Vigente, pero vence en ${dias} día(s) (${cert.titular}).`, "Renuévelo antes de que venza para no dejar de facturar.");
      else poner("certificado", "Certificado digital", "ok", `Vigente hasta el ${new Date(cert.vence).toLocaleDateString("es-DO")} · ${cert.titular}`);
      const suc = (await pool.query(
        `SELECT s.nombre, s.certificado_habilitado AS hab, x.certificado_huella AS huella, x.certificado_error AS error, x.ultima_bajada AS ultima
           FROM sucursales s LEFT JOIN sync_sucursales x ON x.sucursal_id = s.id WHERE s.empresa_id = $1 AND s.activo`, [e])).rows;
      const sinCert = suc.filter((s) => s.hab && (s.error || (s.ultima && s.huella !== cert.huella)));
      if (suc.some((s) => !s.hab)) poner("cert-sucursales", "Certificado en las sucursales", "aviso", `El certificado no está habilitado en: ${suc.filter((s) => !s.hab).map((s) => s.nombre).join(", ")}.`, "Habilítelo en Fiscal › Certificado digital.");
      else if (sinCert.length) poner("cert-sucursales", "Certificado en las sucursales", "aviso", `Aún no llega o falló en: ${sinCert.map((s) => s.nombre).join(", ")}.`, "Espere a que la sucursal se conecte y sincronice, o revise su error en Certificado digital.");
      else poner("cert-sucursales", "Certificado en las sucursales", "ok", "Todas las sucursales activas lo tienen habilitado.");
    }

    // 4. Secuencias e-NCF (por sucursal y tipo)
    const sucs = (await pool.query("SELECT id, nombre FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY nombre", [e])).rows;
    const disp = (await pool.query(
      `SELECT sucursal_id, tipo_ecf, SUM(hasta - siguiente + 1)::bigint AS disponibles
         FROM ecf_rangos WHERE activo AND siguiente <= hasta AND vence_en >= CURRENT_DATE AND sucursal_id = ANY($1::uuid[])
        GROUP BY 1, 2`, [sucs.map((s) => s.id)])).rows;
    for (const tipo of ["E32", "E31"]) {
      const faltan: string[] = [], pocas: string[] = [];
      for (const s of sucs) {
        const d = Number(disp.find((x) => x.sucursal_id === s.id && x.tipo_ecf === tipo)?.disponibles ?? 0);
        if (d <= 0) faltan.push(s.nombre); else if (d < Number(emp.alerta)) pocas.push(`${s.nombre} (${d})`);
      }
      const nombre = tipo === "E32" ? "e-NCF de consumo (E32)" : "e-NCF de crédito fiscal (E31)";
      if (faltan.length) poner("sec-" + tipo, nombre, "falta", `Sin números vigentes en: ${faltan.join(", ")}.`, "Solicite los e-NCF en la Oficina Virtual de la DGII y regístrelos en Fiscal › Secuencias e-NCF.");
      else if (pocas.length) poner("sec-" + tipo, nombre, "aviso", `Quedan pocos en: ${pocas.join(", ")}.`, "Solicite un rango nuevo a la DGII.");
      else poner("sec-" + tipo, nombre, "ok", "Hay números vigentes en todas las sucursales.");
    }

    {
      // Notas de crédito (E34): no es obligatoria, pero si hay rangos registrados y ninguno vigente, se avisa
      const hay34 = (await pool.query("SELECT 1 FROM ecf_rangos WHERE tipo_ecf = 'E34' AND sucursal_id = ANY($1::uuid[]) LIMIT 1", [sucs.map((s) => s.id)])).rowCount;
      const sin34 = sucs.filter((s) => !disp.some((x) => x.sucursal_id === s.id && x.tipo_ecf === "E34" && Number(x.disponibles) > 0)).map((s) => s.nombre);
      if (hay34 && sin34.length) poner("sec-E34", "e-NCF de notas de crédito (E34)", "aviso", `Sin números vigentes en: ${sin34.join(", ")}. Sin ellos no se pueden anular ni devolver facturas.`, "Solicítelos en la Oficina Virtual y regístrelos en Fiscal › Secuencias e-NCF.");
      else if (hay34) poner("sec-E34", "e-NCF de notas de crédito (E34)", "ok", "Hay números vigentes en todas las sucursales.");
      else poner("sec-E34", "e-NCF de notas de crédito (E34)", "aviso", "No hay secuencia de notas de crédito: sin ella no se pueden anular ni devolver facturas.", "Solicite el rango E34 en la Oficina Virtual y regístrelo en Fiscal › Secuencias e-NCF.");
    }

    // 5. Conexión y autenticación con la DGII (la prueba real de que está autorizado)
    if (real && emp.transmisor === "DGII") {
      let certCargado = true;
      try { certificado(); } catch { certCargado = false; }
      if (!certCargado) poner("dgii", "Conexión con la DGII", "aviso", "Este servidor no tiene el certificado en memoria, por eso no se pudo probar la autenticación con la DGII.", "Pruebe desde el servidor de la sucursal, o cargue el certificado de nuevo.");
      else {
        try {
          await dgii(emp.ambiente).probar!();
          if (emp.ambiente === "ECF") {
            autenticadoProduccion = true;
            // Autenticar en producción solo es posible siendo emisor autorizado: queda constancia
            await pool.query(
              `INSERT INTO configuracion_fiscal (empresa_id, etapa_dgii, autenticacion_ok_en) VALUES ($1,'AUTORIZADO', now())
               ON CONFLICT (empresa_id) DO UPDATE SET etapa_dgii = 'AUTORIZADO', autenticacion_ok_en = now()`, [e]);
          }
          poner("dgii", "Conexión con la DGII", "ok", `La DGII aceptó la autenticación con su certificado (${emp.ambiente}).`);

          // Registro de la empresa en el directorio de la DGII y direcciones públicas (recepción de e-CF y aprobaciones de los proveedores)
          const baseTunel = tunelActivo() ? (estadoTunel().url ?? "").replace(/\/$/, "") : "";
          const responde = async (url: string) => {
            try { return (await fetch(`${new URL(url).origin}/fe/autenticacion/api/semilla`, { signal: AbortSignal.timeout(10_000), cache: "no-store" })).ok; } catch { return false; }
          };
          try {
            const dir = (await dgii(emp.ambiente).directorio!(rnc)) ?? [];
            const yo = dir.find((x) => x.rnc.replace(/\D/g, "") === rnc) ?? dir[0];
            if (!yo) poner("directorio", "Registro en la DGII", "falta", "La DGII todavía no tiene a la empresa en su directorio de facturadores electrónicos.", "Complete la certificación y espere a que la DGII la habilite.");
            else {
              poner("directorio", "Registro en la DGII", "ok", `Habilitada como facturador electrónico${yo.nombre ? ` (${yo.nombre})` : ""}.`);
              const recep = yo.urlRecepcion;
              if (recep && baseTunel && !recep.toLowerCase().startsWith(baseTunel.toLowerCase())) {
                poner("recepcion", "Dirección de recepción", await responde(recep) ? "ok" : "aviso",
                  await responde(recep) ? `${recep} · responde.` : `La DGII tiene registrada ${recep}, que no responde (esta empresa usa ${baseTunel}). Los proveedores no podrán enviarle e-CF.`,
                  "Corrija la dirección en la Oficina Virtual de la DGII.");
              } else if (recep) poner("recepcion", "Dirección de recepción", "ok", recep);
              else poner("recepcion", "Dirección de recepción", "aviso", "La DGII no tiene registrada una dirección de recepción: los proveedores no podrán enviarle e-CF.", "Regístrela en la Oficina Virtual de la DGII.");
            }
          } catch (err) {
            poner("directorio", "Registro en la DGII", "aviso", `No se pudo consultar el directorio de la DGII: ${(err as Error).message}`);
          }
          if (tunelActivo()) {
            if (!baseTunel) poner("publica", "Acceso por internet", "falta", "No está activo: la DGII y los proveedores no pueden llegar a este servidor.", "Revise que el servidor tenga internet y que el túnel esté activo (Configuración › Acceso por internet).");
            else poner("publica", "Direcciones públicas", await responde(baseTunel) ? "ok" : "falta", await responde(baseTunel) ? `${baseTunel} responde.` : `${baseTunel} no responde desde internet.`, "Revise el túnel y que el servidor esté encendido.");
          }
        } catch (err) {
          poner("dgii", "Conexión con la DGII", "falta", `No se pudo autenticar: ${(err as Error).message}`,
            "Si es un error de conexión, revise el internet. Si la DGII rechazó el certificado, confirme en la Oficina Virtual que su solicitud de emisor electrónico fue aprobada y que el certificado es el mismo.");
        }
      }
    } else if (real) {
      poner("dgii", "Conexión con la DGII", "info", "Se envía por un proveedor (PSE): su autorización se confirma con el proveedor.");
    } else {
      poner("dgii", "Conexión con la DGII", "falta", "No se puede probar mientras esté en modo simulado.", "Primero pase la configuración a TesteCF/CerteCF o producción.");
    }

    {
      const it = items[idxAut];
      if (autenticadoProduccion) {
        it.estado = "ok"; it.detalle = "La DGII aceptó la autenticación en producción con su certificado: puede emitir e-CF."; it.accion = undefined;
      } else {
        const cuando = emp.autOk ? ` Última autenticación exitosa en producción: ${new Date(emp.autOk).toLocaleString("es-DO")}.` : "";
        it.detalle = `Todavía no se confirma con la DGII.${cuando} Se confirma cuando la autenticación en producción funciona.`;
        it.accion = "Pase la configuración a producción (ECF) con envío «DGII» y revise la conexión con la DGII más abajo. El avance de la certificación del software lo lleva FactHome.";
      }
    }

    // 6. Estado de los envíos recientes
    const env = (await pool.query(
      `SELECT d.estado, COUNT(*)::int AS n FROM ecf_documentos d JOIN sucursales s ON s.id = d.sucursal_id AND s.empresa_id = $1
        WHERE d.creado_en > now() - interval '7 days' GROUP BY d.estado`, [e])).rows;
    const n = (st: string[]) => env.filter((x) => st.includes(x.estado)).reduce((a, x) => a + x.n, 0);
    if (n(["RECHAZADO"]) > 0) poner("envios", "Comprobantes de los últimos 7 días", "aviso", `${n(["RECHAZADO"])} rechazado(s) por la DGII.`, "Revíselos en Fiscal › Envíos a la DGII.");
    else if (n(["CONTINGENCIA", "SIN_FIRMA"]) > 0) poner("envios", "Comprobantes de los últimos 7 días", "aviso", `${n(["CONTINGENCIA", "SIN_FIRMA"])} sin enviar (contingencia o sin firma).`, "Revíselos en Fiscal › Envíos a la DGII y reintente.");
    else poner("envios", "Comprobantes de los últimos 7 días", "ok", n(["ACEPTADO", "ACEPTADO_COND"]) ? `${n(["ACEPTADO", "ACEPTADO_COND"])} aceptado(s), sin rechazos.` : "Sin envíos recientes.");

    poner("tipos", "Tipos de e-CF que emite FactHome", "info", "FactHome genera los 10 tipos (E31, E32, E33, E34, E41, E43, E44, E45, E46, E47) según los esquemas oficiales de la DGII. En caja hoy se emiten E31, E32 y E34; los demás tipos se habilitan al conectarlos a su módulo.");

    const faltas = items.filter((i) => i.estado === "falta");
    const avisos = items.filter((i) => i.estado === "aviso");
    return {
      puedeFacturar: faltas.length === 0,
      resultado: faltas.length ? "NO_LISTO" : avisos.length ? "LISTO_CON_AVISOS" : "LISTO",
      resumen: faltas.length ? `Falta ${faltas.length} requisito(s) para facturar con la DGII.` : avisos.length ? "Puede facturar, pero hay avisos que revisar." : "Todo en orden para facturar con la DGII.",
      items, revisadoEn: new Date().toISOString(),
    };
  });

  app.get("/central/fiscal/documentos", async (req) => {
    const f = z.object({ estado: z.string().optional(), sucursalId: uuid.optional(), encf: z.string().optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT d.id, d.encf, d.tipo_ecf AS tipo, d.modo_envio AS modo, d.estado, d.monto_total AS total,
              d.codigo_seguridad AS "codigoSeguridad", d.fecha_firma AS "fechaFirma", d.intentos,
              d.track_id AS "trackId", d.mensajes, d.url_qr AS "urlQr", s.nombre AS sucursal
         FROM ecf_documentos d JOIN sucursales s ON s.id = d.sucursal_id AND s.empresa_id = $1
        WHERE ($2::text IS NULL OR d.estado = $2) AND ($3::uuid IS NULL OR d.sucursal_id = $3)
          AND ($4::text IS NULL OR d.encf = upper($4)) AND ($5::uuid[] IS NULL OR d.sucursal_id = ANY($5))
        ORDER BY d.creado_en DESC LIMIT 300`,
      [empresaDe(req), f.estado ?? null, f.sucursalId ?? null, f.encf ?? null, sucursalesDe(req)],
    );
    return r.rows;
  });

  app.get("/central/fiscal/resumen", async (req) => {
    const r = await pool.query(
      `SELECT d.estado, COUNT(*) AS documentos, COALESCE(SUM(d.monto_total), 0) AS monto
         FROM ecf_documentos d JOIN sucursales s ON s.id = d.sucursal_id AND s.empresa_id = $1
        WHERE ($2::uuid[] IS NULL OR d.sucursal_id = ANY($2))
        GROUP BY d.estado`,
      [empresaDe(req), sucursalesDe(req)],
    );
    return r.rows;
  });

  /** Descargar el XML firmado (archivo legal del e-CF). */
  app.get("/central/fiscal/documentos/:id/xml", async (req, rep) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query(
      "SELECT d.encf, d.xml FROM ecf_documentos d JOIN sucursales s ON s.id = d.sucursal_id AND s.empresa_id = $2 WHERE d.id = $1",
      [id, empresaDe(req)],
    );
    if (!r.rowCount) throw new ErrorNegocio("Documento no encontrado", 404);
    rep.header("content-type", "application/xml; charset=utf-8");
    rep.header("content-disposition", `attachment; filename="${r.rows[0].encf}.xml"`);
    return r.rows[0].xml;
  });

  /** Reintentar ya (no espera al siguiente ciclo). */
  app.post("/central/fiscal/documentos/:id/reintentar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query(
      `UPDATE ecf_documentos SET proximo_intento = now()
        WHERE id = $1 AND estado IN ('PENDIENTE','CONTINGENCIA','EN_PROCESO','ENVIADO') RETURNING encf, estado`,
      [id],
    );
    if (!r.rowCount) throw new ErrorNegocio("Este documento no está pendiente de envío", 409);
    return r.rows[0];
  });
  // ---- Certificado digital (.p12) ----
  /** El certificado activo y si cada sucursal ya lo tiene cargado. */
  app.get("/central/fiscal/certificado", async (req) => {
    const e = empresaDe(req);
    const c = (await pool.query(
      `SELECT c.id, c.titular, c.emisor, c.numero_serie AS "numeroSerie", c.valido_desde AS "validoDesde", c.vence,
              c.huella, c.subido_en AS "subidoEn", u.nombre AS "subidoPor"
         FROM certificados_digitales c LEFT JOIN usuarios u ON u.id = c.subido_por
        WHERE c.empresa_id = $1 AND c.activo`,
      [e],
    )).rows[0] ?? null;
    const sucursales = (await pool.query(
      `SELECT s.id, s.nombre, s.tipo, s.certificado_habilitado AS habilitado, x.certificado_huella AS huella, x.certificado_error AS error,
              x.certificado_en AS "revisadoEn", x.ultima_bajada AS "ultimaConexion"
         FROM sucursales s LEFT JOIN sync_sucursales x ON x.sucursal_id = s.id
        WHERE s.empresa_id = $1 AND s.activo AND ($2::uuid[] IS NULL OR s.id = ANY($2)) ORDER BY s.nombre`,
      [e, sucursalesDe(req)],
    )).rows.map((s) => ({
      ...s,
      estado: !s.habilitado ? (s.huella ? "QUITANDO" : "DESACTIVADO")
        : !s.ultimaConexion ? "SIN_SERVIDOR" : s.error ? "ERROR" : c && s.huella === c.huella ? "CARGADO" : "PENDIENTE",
    }));
    // Central instalada en una PC (no en Vercel): también firma, se informa su propio estado
    const propio = process.env.VERCEL ? null : { huella: huellaEnUso() };
    return { certificado: c, sucursales, servidorPropio: propio };
  });

  /** Activar o desactivar el uso del certificado en una o varias sucursales. */
  app.put("/central/fiscal/certificado/sucursales", async (req) => {
    const b = z.object({ sucursalIds: z.array(uuid).min(1).max(500), habilitado: z.boolean() }).parse(req.body);
    const r = await pool.query(
      `UPDATE sucursales SET certificado_habilitado = $3
        WHERE empresa_id = $1 AND id = ANY($2::uuid[]) AND certificado_habilitado <> $3 RETURNING id`,
      [empresaDe(req), b.sucursalIds, b.habilitado],
    );
    return { cambiadas: r.rowCount };
  });

  /** Quitar el certificado de la empresa (se borra el archivo cifrado). En Producción exige confirmación expresa. */
  app.delete("/central/fiscal/certificado", async (req) => {
    const e = empresaDe(req);
    const amb = (await pool.query("SELECT ambiente FROM configuracion_fiscal WHERE empresa_id = $1", [e])).rows[0]?.ambiente as string | undefined;
    const q = z.object({ confirmar: z.string().optional() }).parse(req.query);
    if (amb === "ECF" && q.confirmar !== "si") throw new ErrorNegocio("El ambiente es Producción: sin certificado no se podrá facturar. Confirme que desea quitarlo.", 409);
    const r = await pool.query("DELETE FROM certificados_digitales WHERE empresa_id = $1", [e]);
    quitarCertificado(); // esta central en una PC deja de firmar con él
    return { quitados: r.rowCount };
  });

  /** Subir (o reemplazar) el certificado. Se revisa la contraseña y la vigencia antes de guardarlo. */
  app.post("/central/fiscal/certificado", { bodyLimit: 2 * 1024 * 1024 }, async (req, rep) => {
    const b = z.object({
      archivo: z.string().min(100).max(1_500_000), // .p12 en base64
      clave: z.string().max(200),
      confirmarRnc: z.boolean().optional(), // el usuario aceptó usar un certificado que no trae el RNC de la empresa
    }).parse(req.body);
    const p12 = Buffer.from(b.archivo.replace(/^data:[^,]*,/, ""), "base64");
    const usuario = uuid.safeParse(req.headers["x-usuario-id"]);
    const r = await enTransaccion(async (c) => {
      const cert = await guardarCertificado(c, empresaDe(req), { p12, clave: b.clave }, usuario.success ? usuario.data : null);
      const emp = (await c.query<{ rnc: string; nombre: string }>("SELECT rnc, COALESCE(nombre_comercial, razon_social) AS nombre FROM empresas WHERE id = $1", [empresaDe(req)])).rows[0];
      const rnc = emp ? rncDelCertificado(cert.sujeto, emp.rnc) : { coincide: null, encontrados: [] as string[] };
      if (rnc.coincide === false && !b.confirmarRnc) {
        throw new ErrorNegocio(`RNC_DISTINTO|Este certificado no parece ser del RNC ${emp!.rnc} de «${emp!.nombre}»: trae ${rnc.encontrados.join(" y ")} (titular: ${cert.titular}). Si es el certificado de otra empresa, firmaría con el RNC equivocado.`, 409);
      }
      (cert as unknown as { rncVerificado: boolean | null }).rncVerificado = rnc.coincide;
      if (cert.vence.getTime() < Date.now()) throw new ErrorNegocio(`Este certificado venció el ${cert.vence.toISOString().slice(0, 10)}: pida la renovación a la entidad certificadora`);
      if (cert.validoDesde && cert.validoDesde.getTime() > Date.now() + 86400e3) throw new ErrorNegocio("Este certificado todavía no es válido (revise la fecha de la computadora o espere a que empiece su vigencia)");
      // El cliente solo sube su certificado: queda activo en todas sus sucursales (sin configurar nada más)
      const n = (await c.query("UPDATE sucursales SET certificado_habilitado = TRUE WHERE empresa_id = $1 AND activo AND NOT certificado_habilitado", [empresaDe(req)])).rowCount ?? 0;
      return Object.assign(cert, { sucursalesActivadas: n });
    }).catch((e: Error) => {
      if (e instanceof ErrorNegocio) throw e;
      throw new ErrorNegocio(e.message);
    });
    if (!process.env.VERCEL) usarCertificado(r); // central en una PC: lo usa de una vez
    rep.code(201);
    return { id: r.id, titular: r.titular, emisor: r.emisor, vence: r.vence, huella: r.huella, sucursalesActivadas: r.sucursalesActivadas, rncVerificado: (r as unknown as { rncVerificado: boolean | null }).rncVerificado ?? null };
  });
}

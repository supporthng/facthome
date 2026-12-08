import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7, llenarPlantilla, montoEnLetras, CONTRATO_MODELO, PAGARE_MODELO } from "@facthome/compartido";
import { pool, enTransaccion, ErrorNegocio } from "../db.js";
import { enviarCorreo, correoListo } from "../correo/transporte.js";
import { marcaDe } from "../correo/envios.js";
import { correoEstadoContrato } from "../correo/plantillas.js";
import { armarCuotas, rebajarCuotas, type Frecuencia } from "./credito-plan.js";
import { aplicarAbono } from "./cxc-aplicar.js";
import { emitirRecibo } from "./venta-plazos.js";
import { codigoContrato, estadoContrato, facturasContrato, ligarFacturas, pagadoContrato, siguienteNumeroContrato, type ContratoBase } from "./contrato.js";

/**
 * Crédito a plazos: planes predefinidos, plan de cuotas de un cliente (de una factura o de su deuda actual), interés fijo y mora.
 * El interés y la mora entran al estado de cuenta como ajustes positivos; los abonos del cliente se aplican a las cuotas por orden.
 * (El permiso lo da el prefijo /central/cxc: admin.cxc.)
 */
const uuid = z.string().uuid();
const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const FRECUENCIA = z.enum(["SEMANAL", "QUINCENAL", "MENSUAL"]);
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

export async function rutasCentralCxcPlanes(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-usuario-id"]);
  const clienteDe = async (empresaId: string, clienteId: string) => {
    const r = await pool.query("SELECT id, nombre FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId]);
    if (!r.rowCount) throw new ErrorNegocio("Cliente no encontrado", 404);
    return r.rows[0] as { id: string; nombre: string };
  };
  const config = async (c: Pick<PoolClient, "query">, empresaId: string) => {
    const r = await c.query<{ mora_pct: string; dias_gracia: number; abono_capital_modo: "PLAZO" | "CUOTA" | "ELEGIR" }>(
      "SELECT mora_pct::text, dias_gracia, abono_capital_modo FROM credito_config WHERE empresa_id = $1", [empresaId]);
    return { moraPct: r.rows[0]?.mora_pct ?? "0.00", diasGracia: r.rows[0]?.dias_gracia ?? 0, abonoCapitalModo: r.rows[0]?.abono_capital_modo ?? "PLAZO" };
  };
  const sucursalDe = async (c: Pick<PoolClient, "query">, empresaId: string): Promise<string> =>
    (await c.query("SELECT id FROM sucursales WHERE empresa_id = $1 AND activo ORDER BY tipo = 'ALMACEN', codigo LIMIT 1", [empresaId])).rows[0].id;

  // ---------------------------------------------------------- Configuración y catálogo
  app.get("/central/cxc/config/credito", async (req) => config(pool, empresaDe(req)));
  /**
   * Estado de cuenta de un contrato, para el cliente: lo que se le financió, lo pagado, lo que falta, lo vencido, la mora, la próxima
   * cuota, el calendario y la lista de pagos (abonos a sus facturas desde que se hizo el contrato, con los anulados y devoluciones).
   */
  const estadoCuentaContrato = async (empresaId: string, clienteId: string, id: string) => {
    await clienteDe(empresaId, clienteId);
    const p = (await pool.query<ContratoBase & { numero: number; nombre: string; capital: string; interes: string; total: string; inicial: string;
      cliente: string; documento: string | null; telefono: string | null; inicio: string }>(
      `SELECT ${COLS.split(", ").map((x) => `p.${x}`).join(", ")}, p.nombre, p.capital::text, p.interes::text, p.inicial::text, cl.nombre AS cliente, cl.documento, cl.telefono,
              to_char(p.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS inicio
         FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id WHERE p.id = $1 AND p.cliente_id = $2`, [id, clienteId])).rows[0];
    if (!p) throw new ErrorNegocio("No existe ese contrato", 404);
    const hoy = hoyRD();
    const e = await estadoContrato(pool, p, hoy);
    const pagos = (await pool.query<{ fecha: string; concepto: string | null; forma: string | null; monto: string; tipo: string }>(
      `SELECT to_char(m.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS fecha, m.notas AS concepto, m.forma_pago AS forma, (-m.monto)::text AS monto, m.tipo
         FROM cxc_movimientos m
        WHERE m.creado_en > $2 AND m.tipo <> 'CARGO' AND (m.plan_id IS NULL OR m.plan_id <> $3 OR m.tipo = 'ABONO' OR m.monto < 0)
          AND (m.venta_id = $1 OR m.venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $3)
               OR m.venta_id IN (SELECT n.id FROM ventas n WHERE n.tipo_documento IN ('E34','ANU')
                                   AND (n.venta_origen_id = $1 OR n.venta_origen_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $3))))
        ORDER BY m.creado_en`, [p.venta_id, p.creado_en, id])).rows;
    const empresa = (await pool.query<{ n: string; rnc: string | null; tel: string | null }>(
      "SELECT COALESCE(nombre_comercial, razon_social) AS n, rnc, telefono AS tel FROM empresas WHERE id = $1", [empresaId])).rows[0]!;
    const proxima = e.calendario.find((x) => new Decimal(x.pendiente).gt(0) && x.vence >= hoy) ?? null;
    return {
      hoy, empresa: { nombre: empresa.n, rnc: empresa.rnc, telefono: empresa.tel },
      cliente: { nombre: p.cliente, documento: p.documento, telefono: p.telefono },
      contrato: codigoContrato(p.numero), plan: p.nombre, inicio: p.inicio, estado: p.estado,
      capital: p.capital, interes: p.interes, total: p.total, inicial: p.inicial,
      pagado: e.pagado, pendiente: e.pendiente, vencido: e.vencido, cuotasVencidas: e.vencidas, moraPorCobrar: e.moraPorCobrar,
      diasAtraso: e.calendario.reduce((m, x) => Math.max(m, x.estado === "VENCIDA" ? x.diasAtraso : 0), 0),
      proxima: proxima ? { numero: proxima.numero, vence: proxima.vence, monto: proxima.pendiente } : null,
      calendario: e.calendario, pagos,
    };
  };
  app.get("/central/cxc/:clienteId/planes/:id/estado-cuenta", async (req) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    return estadoCuentaContrato(empresaDe(req), clienteId, id);
  });
  /** El mismo estado de cuenta, por correo al cliente (con su calendario de cuotas). Guarda el correo en el cliente si no lo tenía. */
  app.post("/central/cxc/:clienteId/planes/:id/estado-cuenta/correo", async (req) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const b = z.object({
      para: z.string().trim().toLowerCase().email("Correo inválido").max(120).optional(),
      mensaje: z.string().trim().max(1000).optional(),
    }).parse(req.body ?? {});
    const empresaId = empresaDe(req);
    const correo = (await pool.query<{ c: string | null }>("SELECT correo AS c FROM clientes WHERE id = $1 AND empresa_id = $2", [clienteId, empresaId])).rows[0]?.c ?? null;
    const para = b.para ?? correo;
    if (!para) throw new ErrorNegocio("Escriba el correo del cliente");
    if (!(await correoListo(empresaId))) throw new ErrorNegocio("Falta configurar el correo: Negocio › Correo y envíos.");
    const d = await estadoCuentaContrato(empresaId, clienteId, id);
    const mail = correoEstadoContrato(await marcaDe(empresaId), d, b.mensaje);
    try {
      await enviarCorreo(empresaId, { para: [para], asunto: mail.asunto, html: mail.html, texto: mail.texto });
    } catch (e) { throw new ErrorNegocio(`No se pudo enviar: ${(e as Error).message}`, 502); }
    if (!correo) await pool.query("UPDATE clientes SET correo = $2 WHERE id = $1 AND correo IS NULL", [clienteId, para]);
    return { ok: true, para };
  });

  // ---------------------------------------------------------- Contrato legal y pagaré
  /** Textos del contrato y del pagaré de la empresa (o los modelos del sistema si no los ha escrito) */
  app.get("/central/cxc/config/contrato", async (req) => {
    const r = (await pool.query<{ contrato: string | null; pagare: string | null }>(
      "SELECT contrato_texto AS contrato, pagare_texto AS pagare FROM credito_config WHERE empresa_id = $1", [empresaDe(req)])).rows[0];
    return { contrato: r?.contrato ?? CONTRATO_MODELO, pagare: r?.pagare ?? PAGARE_MODELO, propio: { contrato: !!r?.contrato, pagare: !!r?.pagare }, modelos: { contrato: CONTRATO_MODELO, pagare: PAGARE_MODELO } };
  });
  app.put("/central/cxc/config/contrato", async (req) => {
    const b = z.object({ contrato: z.string().max(30000).nullable(), pagare: z.string().max(15000).nullable() }).parse(req.body);
    // el modelo sin cambios se guarda como «sin texto propio», así recibe las mejoras del modelo
    const contrato = b.contrato?.trim() && b.contrato.trim() !== CONTRATO_MODELO.trim() ? b.contrato : null;
    const pagare = b.pagare?.trim() && b.pagare.trim() !== PAGARE_MODELO.trim() ? b.pagare : null;
    await pool.query(
      `INSERT INTO credito_config (empresa_id, contrato_texto, pagare_texto) VALUES ($1,$2,$3)
       ON CONFLICT (empresa_id) DO UPDATE SET contrato_texto = EXCLUDED.contrato_texto, pagare_texto = EXCLUDED.pagare_texto`, [empresaDe(req), contrato, pagare]);
    return { ok: true };
  });
  /** Contrato y pagaré de un contrato, ya llenos con sus datos, para imprimir y firmar */
  app.get("/central/cxc/:clienteId/planes/:id/documento", async (req) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const p = (await pool.query<{ id: string; numero: number; venta_id: string | null; capital: string; interes: string; interes_pct: string; total: string; inicial: string;
      cuotas: number; frecuencia: string; mora_pct: string; dias_gracia: number; garante_nombre: string | null; garante_documento: string | null; garante_telefono: string | null;
      creado: string; productos: { presentacionId: string | null; descripcion: string; cantidad: string }[] | null; cliente: string; cedula: string | null; direccion: string | null; telefono: string | null }>(
      `SELECT p.id, p.numero, p.venta_id, p.capital::text, p.interes::text, p.interes_pct::text, p.total::text, p.inicial::text, p.cuotas, p.frecuencia,
              p.mora_pct::text, p.dias_gracia, p.garante_nombre, p.garante_documento, p.garante_telefono,
              to_char(p.creado_en AT TIME ZONE 'America/Santo_Domingo', 'YYYY-MM-DD') AS creado, p.productos,
              cl.nombre AS cliente, cl.documento AS cedula, cl.direccion, cl.telefono
         FROM cxc_planes p JOIN clientes cl ON cl.id = p.cliente_id WHERE p.id = $1 AND p.cliente_id = $2`, [id, clienteId])).rows[0];
    if (!p) throw new ErrorNegocio("No existe ese contrato", 404);
    const e = (await pool.query<{ nombre: string; rnc: string | null; direccion: string | null; provincia: string | null }>(
      "SELECT COALESCE(razon_social, nombre_comercial) AS nombre, rnc, direccion, provincia FROM empresas WHERE id = $1", [empresaId])).rows[0]!;
    const cu = (await pool.query<{ primera: string; ultima: string; monto: string }>(
      `SELECT to_char(MIN(vence),'YYYY-MM-DD') AS primera, to_char(MAX(vence),'YYYY-MM-DD') AS ultima,
              (SELECT monto::text FROM cxc_cuotas WHERE plan_id = $1 ORDER BY numero LIMIT 1) AS monto FROM cxc_cuotas WHERE plan_id = $1`, [id])).rows[0]!;
    const fac = (await pool.query<{ f: string }>(
      `SELECT string_agg(COALESCE(d.encf, v.numero_documento, v.numero_interno::text), ', ' ORDER BY v.creado_en) AS f
         FROM ventas v LEFT JOIN ecf_documentos d ON d.venta_id = v.id
        WHERE v.id = $1 OR v.id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $2)`, [p.venta_id, id])).rows[0]?.f ?? null;
    const piezas = await piezasContrato(p);
    const lista = piezas.length
      ? piezas.map((x) => `  - ${x.producto} (${Number(x.cantidad)})${x.series.length ? `, serie ${x.series.map((sr) => sr.serie).join(", ")}` : ""}`).join("\n")
      : (p.productos ?? []).map((x) => `  - ${x.descripcion} (${Number(x.cantidad)})`).join("\n") || `  Los detallados en la factura ${fac ?? ""}`;
    const largo = (f: string | null) => f ? new Date(f + "T12:00:00").toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;
    const m = (v: string) => new Decimal(v).toNumber().toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const datos = {
      empresa: e.nombre, rnc: e.rnc, direccion_empresa: e.direccion, ciudad: e.provincia ?? "Santo Domingo",
      contrato: codigoContrato(p.numero), fecha: largo(p.creado), factura: fac,
      cliente: p.cliente, cedula: p.cedula, direccion: p.direccion, telefono: p.telefono,
      garante: p.garante_nombre, garante_cedula: p.garante_documento, garante_telefono: p.garante_telefono,
      piezas: lista, precio: m(new Decimal(p.capital).plus(p.inicial).toFixed(2)), inicial: m(p.inicial), capital: m(p.capital), interes: m(p.interes),
      interes_pct: new Decimal(p.interes_pct).toString(), total: m(p.total), total_letras: montoEnLetras(p.total),
      cuotas: p.cuotas, frecuencia: ({ SEMANAL: "semanales", QUINCENAL: "quincenales", MENSUAL: "mensuales" } as Record<string, string>)[p.frecuencia] ?? p.frecuencia.toLowerCase(),
      monto_cuota: m(cu.monto ?? "0"), primera_cuota: largo(cu.primera), ultima_cuota: largo(cu.ultima),
      mora_pct: new Decimal(p.mora_pct).toString(), dias_gracia: p.dias_gracia,
    };
    const t = (await pool.query<{ contrato: string | null; pagare: string | null }>(
      "SELECT contrato_texto AS contrato, pagare_texto AS pagare FROM credito_config WHERE empresa_id = $1", [empresaId])).rows[0];
    return {
      contrato: codigoContrato(p.numero),
      textoContrato: llenarPlantilla(t?.contrato ?? CONTRATO_MODELO, datos),
      textoPagare: llenarPlantilla(t?.pagare ?? PAGARE_MODELO, datos),
      firmas: { cliente: p.cliente, garante: p.garante_nombre, empresa: e.nombre },
    };
  });

  app.put("/central/cxc/config/credito", async (req) => {
    const b = z.object({ moraPct: z.number().min(0).max(100), diasGracia: z.number().int().min(0).max(60), abonoCapitalModo: z.enum(["PLAZO", "CUOTA", "ELEGIR"]).optional() }).parse(req.body);
    await pool.query(
      `INSERT INTO credito_config (empresa_id, mora_pct, dias_gracia, abono_capital_modo) VALUES ($1,$2,$3,COALESCE($4,'PLAZO'))
       ON CONFLICT (empresa_id) DO UPDATE SET mora_pct = EXCLUDED.mora_pct, dias_gracia = EXCLUDED.dias_gracia,
              abono_capital_modo = COALESCE($4, credito_config.abono_capital_modo)`, [empresaDe(req), b.moraPct, b.diasGracia, b.abonoCapitalModo ?? null]);
    return { ok: true };
  });

  app.get("/central/cxc/config/planes", async (req) => {
    const r = await pool.query(
      `SELECT id, nombre, cuotas, frecuencia, interes_pct::text AS "interesPct", inicial_min_pct::text AS "inicialMinPct", monto_minimo::text AS "montoMinimo", inicial_tipo AS "inicialTipo", inicial_min_monto::text AS "inicialMinMonto", activo FROM cxc_planes_catalogo WHERE empresa_id = $1 ORDER BY activo DESC, cuotas, nombre`, [empresaDe(req)]);
    return r.rows;
  });
  const PlanCatalogo = z.object({ nombre: z.string().trim().min(2).max(60), cuotas: z.number().int().min(1).max(60), frecuencia: FRECUENCIA, interesPct: z.number().min(0).max(300), inicialMinPct: z.number().min(0).max(100).optional(), montoMinimo: z.number().min(0).max(100000000).optional(), activo: z.boolean().default(true),
    /** Inicial mínima: % de lo financiado (PCT) o monto fijo (FIJA) */
    inicialTipo: z.enum(["PCT", "FIJA"]).optional(), inicialMinMonto: z.number().min(0).max(100000000).optional() });
  app.post("/central/cxc/config/planes", async (req, rep) => {
    const b = PlanCatalogo.parse(req.body);
    const id = uuidv7();
    await pool.query("INSERT INTO cxc_planes_catalogo (id, empresa_id, nombre, cuotas, frecuencia, interes_pct, activo, inicial_min_pct, monto_minimo, inicial_tipo, inicial_min_monto) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
      [id, empresaDe(req), b.nombre, b.cuotas, b.frecuencia, b.interesPct, b.activo, b.inicialMinPct ?? 0, b.montoMinimo ?? 0, b.inicialTipo ?? "PCT", b.inicialMinMonto ?? 0]);
    rep.code(201);
    return { id };
  });
  app.put("/central/cxc/config/planes/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = PlanCatalogo.parse(req.body);
    const r = await pool.query("UPDATE cxc_planes_catalogo SET nombre=$3, cuotas=$4, frecuencia=$5, interes_pct=$6, activo=$7, inicial_min_pct=COALESCE($8, inicial_min_pct), monto_minimo=COALESCE($9, monto_minimo), inicial_tipo=COALESCE($10, inicial_tipo), inicial_min_monto=COALESCE($11, inicial_min_monto) WHERE id=$1 AND empresa_id=$2",
      [id, empresaDe(req), b.nombre, b.cuotas, b.frecuencia, b.interesPct, b.activo, b.inicialMinPct ?? null, b.montoMinimo ?? null, b.inicialTipo ?? null, b.inicialMinMonto ?? null]);
    if (!r.rowCount) throw new ErrorNegocio("Plan no encontrado", 404);
    return { ok: true };
  });

  // ---------------------------------------------------------- Plan de un cliente
  /** Vista previa del calendario (sin guardar) */
  const Entrada = z.object({
    planId: uuid.optional(), cuotas: z.number().int().min(1).max(60).optional(), frecuencia: FRECUENCIA.optional(), interesPct: z.number().min(0).max(300).optional(),
    capital: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(), ventaId: uuid.optional(),
    /** Refinanciar / consolidar: todo lo que se debe de estas facturas pasa a un contrato nuevo (la primera es la principal) */
    ventaIds: z.array(uuid).min(1).max(50).optional(), primeraCuota: fecha.optional(), notas: z.string().trim().max(200).optional(),
  });
  /**
   * Contratos activos que cubren alguna de estas facturas (los que se refinancian). Cada uno debe entrar completo: si tiene otra factura
   * con saldo que no se eligió, se pide elegirla también.
   */
  const contratosDeFacturas = async (c: Pick<PoolClient, "query">, clienteId: string, ventaIds: string[]) => {
    const ps = (await c.query<ContratoBase & { numero: number }>(
      `SELECT ${COLS} FROM cxc_planes p WHERE p.cliente_id = $1 AND p.estado = 'ACTIVO'
          AND (p.venta_id = ANY($2::uuid[]) OR p.id IN (SELECT plan_id FROM cxc_plan_facturas WHERE venta_id = ANY($2::uuid[])))
        ORDER BY p.numero`, [clienteId, ventaIds])).rows;
    for (const p of ps) {
      const falta = (await facturasContrato(c, p)).filter((f) => new Decimal(f.pendiente).gt(0) && !ventaIds.includes(f.ventaId));
      if (falta.length) throw new ErrorNegocio(`El contrato ${codigoContrato(p.numero)} tiene otra factura con saldo: elíjala también para refinanciarlo completo`);
    }
    return ps;
  };

  /** Resuelve plan del catálogo + ajustes + capital a financiar */
  const resolver = async (c: Pick<PoolClient, "query">, empresaId: string, clienteId: string, b: z.infer<typeof Entrada>, moraSinCargar = true) => {
    let nombre = "Plan a medida", cuotas = b.cuotas, frecuencia: Frecuencia | undefined = b.frecuencia, interesPct = b.interesPct;
    if (b.planId) {
      const p = (await c.query<{ nombre: string; cuotas: number; frecuencia: Frecuencia; interes_pct: string }>(
        "SELECT nombre, cuotas, frecuencia, interes_pct::text FROM cxc_planes_catalogo WHERE id = $1 AND empresa_id = $2 AND activo", [b.planId, empresaId])).rows[0];
      if (!p) throw new ErrorNegocio("Ese plan no existe o está inactivo", 404);
      nombre = p.nombre; cuotas ??= p.cuotas; frecuencia ??= p.frecuencia; interesPct ??= Number(p.interes_pct);
    }
    if (!cuotas || !frecuencia || interesPct === undefined) throw new ErrorNegocio("Elija un plan o indique cuotas, frecuencia e interés");
    const hoy0 = hoyRD();
    if (b.ventaIds?.length) {
      // Refinanciar / consolidar: se financia todo lo que se debe de esas facturas (con el interés pendiente de sus contratos y su mora)
      const ids: string[] = [...new Set<string>(b.ventaIds)];
      const fs = (await c.query<{ pendiente: string }>(
        "SELECT pendiente::text FROM rpt_cxc_facturas WHERE cliente_id = $1 AND venta_id = ANY($2::uuid[]) AND pendiente > 0", [clienteId, ids])).rows;
      if (fs.length !== ids.length) throw new ErrorNegocio("Alguna de las facturas elegidas no es de este cliente o ya no tiene saldo");
      const refinancia = await contratosDeFacturas(c, clienteId, ids);
      let capital = fs.reduce((a, f) => a.plus(f.pendiente), new Decimal(0));
      // El interés nuevo se cobra solo sobre el capital que se debía: lo pendiente de las facturas menos el interés que faltaba de sus
      // contratos (la parte de interés de cada cuota que falta) y su mora. Una factura sin contrato es todo capital.
      let sinInteres = new Decimal(0);
      for (const p of refinancia) {
        const e = await estadoContrato(c, p, hoy0);
        const t = (await c.query<{ capital: string; total: string }>("SELECT capital::text, total::text FROM cxc_planes WHERE id = $1", [p.id])).rows[0]!;
        const interesFalta = new Decimal(t.total).gt(0) ? new Decimal(e.pendiente).mul(new Decimal(t.total).minus(t.capital)).div(t.total).toDecimalPlaces(2) : new Decimal(0);
        // mora ya cargada que no se ha pagado (lo que se abona paga primero la mora)
        const moraCargada = new Decimal((await c.query<{ m: string }>("SELECT COALESCE(SUM(mora_cobrada),0)::text AS m FROM cxc_cuotas WHERE plan_id = $1", [p.id])).rows[0]!.m);
        const moraSinPagar = Decimal.max(0, moraCargada.minus(await pagadoContrato(c, p)));
        sinInteres = sinInteres.plus(interesFalta).plus(moraSinPagar);
        if (moraSinCargar) { capital = capital.plus(e.moraPorCobrar); sinInteres = sinInteres.plus(e.moraPorCobrar); }
      }
      const baseInteres = Decimal.max(0, capital.minus(sinInteres));
      if (b.primeraCuota && b.primeraCuota < hoy0) throw new ErrorNegocio("La primera cuota no puede estar en el pasado");
      return { nombre: refinancia.length ? "Refinanciamiento" : ids.length > 1 ? "Consolidación" : nombre, sinSincronizar: false,
        ...armarCuotas({ capital, interesPct, cuotas, frecuencia, desde: hoy0, primera: b.primeraCuota, baseInteres }), interesPct, nCuotas: cuotas, frecuencia,
        baseInteres: baseInteres.toFixed(2), ventaIds: ids, refinancia };
    }
    const saldo = new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [clienteId])).rows[0].s);
    let maximo = saldo, sinSincronizar = false;
    if (b.ventaId) {
      const existe = (await c.query("SELECT 1 FROM ventas WHERE id = $1", [b.ventaId])).rowCount;
      if (existe) {
        const f = (await c.query<{ pendiente: string }>("SELECT pendiente FROM rpt_cxc_facturas WHERE cliente_id = $1 AND venta_id = $2", [clienteId, b.ventaId])).rows[0];
        if (!f || new Decimal(f.pendiente).lte(0)) throw new ErrorNegocio("Esa factura no tiene saldo pendiente a crédito");
        maximo = Decimal.min(saldo, new Decimal(f.pendiente));
      } else {
        // Factura recién hecha en una sucursal: todavía no llegó a la nube. Se confía en el monto a crédito de la factura (se pide explícito).
        if (!b.capital) throw new ErrorNegocio("Indique el monto a crédito de la factura");
        sinSincronizar = true; maximo = new Decimal(b.capital);
      }
    }
    const capital = b.capital ? new Decimal(b.capital) : maximo;
    if (capital.lte(0)) throw new ErrorNegocio("El cliente no tiene deuda que financiar");
    if (capital.gt(maximo)) throw new ErrorNegocio(`Solo se puede financiar hasta ${maximo.toFixed(2)}`);
    const hoy = hoyRD();
    if (b.primeraCuota && b.primeraCuota < hoy) throw new ErrorNegocio("La primera cuota no puede estar en el pasado");
    return { nombre, sinSincronizar, ...armarCuotas({ capital, interesPct, cuotas, frecuencia, desde: hoy, primera: b.primeraCuota }), interesPct, nCuotas: cuotas, frecuencia,
      ventaIds: b.ventaId && !sinSincronizar ? [b.ventaId] : [], refinancia: [] as (ContratoBase & { numero: number })[], baseInteres: undefined as string | undefined };
  };

  app.post("/central/cxc/:clienteId/planes/previsualizar", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const r = await resolver(pool, empresaId, clienteId, Entrada.parse(req.body));
    return { nombre: r.nombre, capital: r.capital, interes: r.interes, total: r.total, cuotas: r.cuotas, refinancia: r.refinancia.map((p) => codigoContrato(p.numero)), baseInteres: r.baseInteres ?? null };
  });

  app.post("/central/cxc/:clienteId/planes", async (req, rep) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const b = Entrada.parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const id = uuidv7();
    await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      await refrescarEstado(c, clienteId); // los contratos ya pagados se cierran antes de crear otro
      // Puede tener varios contratos, pero no dos sobre la misma deuda: uno por factura, y uno solo «de la deuda general»
      if (b.ventaIds?.length) {
        // Refinanciar: la mora de los contratos anteriores se carga primero, para que entre en lo que se financia
        for (const p of await contratosDeFacturas(c, clienteId, b.ventaIds)) await cargarMora(c, p, empresaId, usuarioDe(req));
      }
      const choque = b.ventaIds?.length ? undefined : (await c.query<{ numero: number }>(
        `SELECT numero FROM cxc_planes WHERE cliente_id = $1 AND estado = 'ACTIVO'
            AND (venta_id IS NOT DISTINCT FROM $2::uuid OR ($2::uuid IS NOT NULL AND id IN (SELECT plan_id FROM cxc_plan_facturas WHERE venta_id = $2))) LIMIT 1`,
        [clienteId, b.ventaId ?? null])).rows[0];
      if (choque) throw new ErrorNegocio(`${b.ventaId ? "Esa factura" : "La deuda general del cliente"} ya está financiada en el contrato ${codigoContrato(choque.numero)}: termínelo o cancélelo primero`);
      const r = await resolver(c, empresaId, clienteId, b, false);
      const cfg = await config(c, empresaId);
      const principal = r.ventaIds[0] ?? (r.sinSincronizar ? null : (b.ventaId ?? null));
      const numero = await siguienteNumeroContrato(c, empresaId);
      await c.query(
        `INSERT INTO cxc_planes (id, empresa_id, cliente_id, venta_id, nombre, capital, interes_pct, interes, total, cuotas, frecuencia, mora_pct, dias_gracia, notas, usuario_id, numero)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
        [id, empresaId, clienteId, principal, r.nombre, r.capital, r.interesPct, r.interes, r.total, r.nCuotas, r.frecuencia, cfg.moraPct, cfg.diasGracia, [b.notas, r.sinSincronizar ? `Factura ${b.ventaId} (aún sincronizando)` : null].filter(Boolean).join(" · ") || null, usuarioDe(req), numero]);
      for (const q of r.cuotas) await c.query("INSERT INTO cxc_cuotas (id, plan_id, numero, vence, monto) VALUES ($1,$2,$3,$4,$5)", [uuidv7(), id, q.numero, q.vence, q.monto]);
      await ligarFacturas(c, id, r.ventaIds);
      for (const p of r.refinancia) {
        await c.query("UPDATE cxc_planes SET estado = 'REFINANCIADO', cerrado_en = now(), refinanciado_por = $2, notas = COALESCE(notas || ' · ', '') || $3 WHERE id = $1",
          [p.id, id, `Refinanciado en ${codigoContrato(numero)} el ${hoyRD()}`]);
      }
      if (new Decimal(r.interes).gt(0)) {
        await c.query(
          `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por, venta_id, plan_id)
           VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5,$7,$8)`,
          [uuidv7(), await sucursalDe(c, empresaId), clienteId, r.interes, usuarioDe(req), `Interés del plan «${r.nombre}» (${r.interesPct}% sobre ${r.baseInteres ?? r.capital}${r.baseInteres ? " de capital" : ""}) · ${codigoContrato(numero)}`,
           principal, id]);
      }
    });
    rep.code(201);
    return { id };
  });

  /**
   * Piezas del contrato: los productos financiados de sus facturas con su garantía (meses del producto desde la venta) y sus números de serie
   * (cada serie con su garantía, que ya incluye las extensiones). Si el contrato financia solo algunos productos, solo esos.
   */
  const piezasContrato = async (p: { id: string; venta_id: string | null; productos?: { presentacionId: string | null }[] | null }) => {
    if (!p.venta_id) return [];
    const solo = p.productos?.map((x) => x.presentacionId).filter((x): x is string => !!x) ?? null;
    return (await pool.query(
      `SELECT vi.id, vi.descripcion AS producto, vi.cantidad::text,
              CASE WHEN pr.garantia_meses > 0 THEN to_char((v.creado_en AT TIME ZONE 'America/Santo_Domingo')::date + make_interval(months => pr.garantia_meses), 'YYYY-MM-DD') END AS "garantiaHasta",
              COALESCE((SELECT json_agg(json_build_object('serie', sp.serie, 'garantiaHasta', sp.garantia_hasta::text) ORDER BY sp.serie)
                          FROM series_producto sp WHERE sp.venta_item_id = vi.id AND sp.devuelta_en IS NULL), '[]'::json) AS series
         FROM venta_items vi JOIN ventas v ON v.id = vi.venta_id
         JOIN presentaciones pp ON pp.id = vi.presentacion_id JOIN productos pr ON pr.id = pp.producto_id
        WHERE (vi.venta_id = $1 OR vi.venta_id IN (SELECT venta_id FROM cxc_plan_facturas WHERE plan_id = $2))
          AND pr.tipo <> 'SERVICIO' AND ($3::uuid[] IS NULL OR vi.presentacion_id = ANY($3::uuid[]))
        ORDER BY v.creado_en, vi.linea`, [p.venta_id, p.id, solo])).rows as { id: string; producto: string; cantidad: string; garantiaHasta: string | null; series: { serie: string; garantiaHasta: string | null }[] }[];
  };

  const COLS = `id, numero, cliente_id, venta_id, creado_en, mora_pct::text, dias_gracia, estado, total::text`;
  /** Cierra como PAGADO cada contrato activo del cliente que ya no tenga nada pendiente en sus cuotas */
  const refrescarEstado = async (c: Pick<PoolClient, "query">, clienteId: string) => {
    const ps = (await c.query<ContratoBase>(`SELECT ${COLS} FROM cxc_planes WHERE cliente_id = $1 AND estado = 'ACTIVO'`, [clienteId])).rows;
    for (const p of ps) {
      if ((await estadoContrato(c, p, hoyRD(), false)).pagadoCompleto) await c.query("UPDATE cxc_planes SET estado = 'PAGADO', cerrado_en = now() WHERE id = $1", [p.id]);
    }
  };

  /** Planes del cliente (el activo primero) con el estado de cada cuota y la mora acumulada */
  app.get("/central/cxc/:clienteId/planes", async (req) => {
    const { clienteId } = z.object({ clienteId: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    await refrescarEstado(pool, clienteId);
    const ps = await pool.query(
      `SELECT p.id, p.numero, p.cliente_id, p.venta_id, p.nombre, p.capital::text, p.interes_pct::text AS "interesPct", p.interes::text, p.total::text, p.cuotas, p.frecuencia,
              p.mora_pct::text, p.mora_pct::text AS "moraPct", p.dias_gracia, p.dias_gracia AS "diasGracia", p.inicial::text, p.contado::text, p.productos,
              p.estado, p.notas, p.creado_en, p.creado_en AS "creadoEn", p.venta_id AS "ventaId", p.garante_nombre AS "garanteNombre", p.garante_documento AS "garanteDocumento",
              p.garante_telefono AS "garanteTelefono", COALESCE(d.encf, v.numero_documento) AS factura, to_char(v.creado_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD') AS "facturaFecha",
              (SELECT array_agg(COALESCE(d2.encf, v2.numero_documento, v2.numero_interno::text) ORDER BY v2.creado_en) FROM cxc_plan_facturas pf JOIN ventas v2 ON v2.id = pf.venta_id
                 LEFT JOIN ecf_documentos d2 ON d2.venta_id = v2.id WHERE pf.plan_id = p.id) AS facturas,
              (SELECT array_agg(pf.venta_id) FROM cxc_plan_facturas pf WHERE pf.plan_id = p.id) AS "ventaIds",
              (SELECT 'CON-' || lpad(n.numero::text, 4, '0') FROM cxc_planes n WHERE n.id = p.refinanciado_por) AS "refinanciadoEn"
         FROM cxc_planes p LEFT JOIN ventas v ON v.id = p.venta_id LEFT JOIN ecf_documentos d ON d.venta_id = v.id
        WHERE p.cliente_id = $1 ORDER BY (p.estado = 'ACTIVO') DESC, p.creado_en DESC LIMIT 40`, [clienteId]);
    const hoy = hoyRD();
    const out = [];
    for (const p of ps.rows) {
      const e = await estadoContrato(pool, p, hoy);
      const piezas = await piezasContrato(p);
      const { cliente_id: _c, venta_id: _v, mora_pct: _m, dias_gracia: _d, creado_en: _e, ...resto } = p;
      out.push({ ...resto, contrato: codigoContrato(p.numero), piezas, calendario: e.calendario, pagado: e.pagado, pendiente: e.pendiente, moraPorCobrar: e.moraPorCobrar, vencidas: e.vencidas });
    }
    return out;
  });

  type Tx = Pick<PoolClient, "query">;
  const contratoActivo = async (c: Tx, id: string, clienteId: string) => {
    const p = (await c.query<ContratoBase & { numero: number }>(`SELECT ${COLS} FROM cxc_planes WHERE id = $1 AND cliente_id = $2 AND estado = 'ACTIVO'`, [id, clienteId])).rows[0];
    if (!p) throw new ErrorNegocio("El contrato no existe o ya no está activo", 404);
    return p;
  };
  /** Carga la mora acumulada del contrato a su factura (queda registrada por cuota para no cobrarla dos veces). Devuelve lo cargado. */
  const cargarMora = async (c: Tx, p: ContratoBase & { numero: number }, empresaId: string, usuarioId: string) => {
    const e = (await estadoContrato(c, p, hoyRD())).calendario.filter((y) => new Decimal(y.moraPorCobrar).gt(0));
    const total = e.reduce((a, x) => a.plus(x.moraPorCobrar), new Decimal(0));
    if (total.lte(0)) return total;
    for (const x of e) await c.query("UPDATE cxc_cuotas SET mora_cobrada = mora_cobrada + $3 WHERE plan_id = $1 AND numero = $2", [p.id, x.numero, x.moraPorCobrar]);
    await c.query(
      `INSERT INTO cxc_movimientos (id, sucursal_id, cliente_id, tipo, monto, usuario_id, notas, autorizado_por, venta_id, plan_id)
       VALUES ($1,$2,$3,'AJUSTE',$4,$5,$6,$5,$7,$8)`,
      [uuidv7(), await sucursalDe(c, empresaId), p.cliente_id, total.toFixed(2), usuarioId, `Mora del contrato ${codigoContrato(p.numero)} (${e.map((y) => `cuota ${y.numero}`).join(", ")})`, p.venta_id, p.id]);
    return total;
  };

  app.post("/central/cxc/:clienteId/planes/:id/mora", async (req, rep) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      const total = await cargarMora(c, await contratoActivo(c, id, clienteId), empresaId, usuarioDe(req));
      if (total.lte(0)) throw new ErrorNegocio("No hay mora por cobrar");
      return { mora: total.toFixed(2) };
    });
    rep.code(201);
    return r;
  });

  // ---------------------------------------------------------- Pagos al contrato
  const Pago = z.object({
    formaPago: z.enum(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CHEQUE"]), referencia: z.string().trim().max(40).optional(), sucursalId: uuid.optional(),
  });
  /** Registra el pago a la factura del contrato y emite su recibo. `marcar`: el abono queda marcado con el contrato (no se aplica a cuotas por orden). */
  const pagarFactura = async (c: PoolClient, p: ContratoBase & { numero: number }, empresaId: string, usuarioId: string, monto: Decimal, b: z.infer<typeof Pago>, notas: string, marcar: boolean) => {
    if (!p.venta_id) throw new ErrorNegocio("Este contrato es de la deuda general del cliente: registre el pago con «Abono»");
    const saldo = new Decimal((await c.query("SELECT COALESCE(SUM(monto), 0) AS s FROM cxc_movimientos WHERE cliente_id = $1", [p.cliente_id])).rows[0].s);
    const suc = b.sucursalId ?? await sucursalDe(c, empresaId);
    // Contrato de varias facturas: el pago va a ellas de la más vieja a la más nueva
    const partes: Awaited<ReturnType<typeof aplicarAbono>> = [];
    let resto = monto;
    for (const f of (await facturasContrato(c, p)).filter((x) => new Decimal(x.pendiente).gt(0))) {
      if (resto.lte(0)) break;
      const va = Decimal.min(resto, f.pendiente);
      partes.push(...await aplicarAbono(c, { clienteId: p.cliente_id, sucursalId: suc, usuarioId, monto: va, formaPago: b.formaPago, referencia: b.referencia ?? null, notas, modo: "FACTURA", ventaId: f.ventaId, planId: marcar ? p.id : null }));
      resto = resto.minus(va);
    }
    if (resto.gt(0)) throw new ErrorNegocio("El pago es mayor que lo que deben las facturas del contrato");
    const rec = await emitirRecibo(c, {
      sucursalId: suc, tipo: "ABONO", clienteId: p.cliente_id, ventaId: p.venta_id, monto, formaPago: b.formaPago, referencia: b.referencia ?? null,
      saldoAnterior: saldo, saldoNuevo: saldo.minus(monto), aplicaciones: partes.map((x) => ({ ...x, aplicado: x.monto, concepto: notas })), usuarioId,
    });
    return { recibo: rec.codigo, reciboId: rec.id, saldoNuevo: saldo.minus(monto).toFixed(2) };
  };

  /**
   * Abono a capital: el cliente adelanta dinero y se rebajan las cuotas que aún no tienen nada pagado. El interés se cobra completo
   * (no hay descuento por pagar antes). «PLAZO» acorta el contrato; «CUOTA» deja el mismo plazo con cuotas más bajas.
   * Pide el contrato al día (sin cuotas vencidas ni mora por cobrar).
   */
  app.post("/central/cxc/:clienteId/planes/:id/abono-capital", async (req, rep) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const b = Pago.extend({ monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido"), modo: z.enum(["PLAZO", "CUOTA"]).optional() }).parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    // La empresa decide cómo se aplica (lo normal: cuota fija y se acorta el plazo); solo con «ELEGIR» vale lo que se pida en el abono
    const cfgModo = (await config(pool, empresaId)).abonoCapitalModo;
    b.modo = cfgModo === "ELEGIR" ? (b.modo ?? "PLAZO") : cfgModo;
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      const p = await contratoActivo(c, id, clienteId);
      const e = await estadoContrato(c, p, hoyRD());
      if (e.vencidas > 0 || new Decimal(e.moraPorCobrar).gt(0)) throw new ErrorNegocio("Ponga el contrato al día (cuotas vencidas y mora) antes de abonar a capital");
      const libres = e.calendario.filter((x) => new Decimal(x.pagado).isZero());
      if (!libres.length) throw new ErrorNegocio("No quedan cuotas sin pagar: lo que falta se paga como abono normal");
      let nuevas: { numero: number; monto: string }[];
      const modo = b.modo!;
      try { nuevas = rebajarCuotas(libres, b.monto, modo); } catch (err) { throw new ErrorNegocio((err as Error).message); }
      for (const q of nuevas) {
        if (new Decimal(q.monto).isZero()) await c.query("DELETE FROM cxc_cuotas WHERE plan_id = $1 AND numero = $2", [id, q.numero]);
        else await c.query("UPDATE cxc_cuotas SET monto = $3 WHERE plan_id = $1 AND numero = $2", [id, q.numero, q.monto]);
      }
      const quedan = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM cxc_cuotas WHERE plan_id = $1", [id])).rows[0].n;
      const monto = new Decimal(b.monto);
      const nota = `Abono a capital ${codigoContrato(p.numero)} (${modo === "PLAZO" ? "acorta el plazo" : "baja la cuota"})`;
      await c.query("UPDATE cxc_planes SET cuotas = GREATEST($2::int, 1), notas = COALESCE(notas || ' · ', '') || $3 WHERE id = $1", [id, quedan, `${nota}: RD$ ${monto.toFixed(2)} el ${hoyRD()}`]);
      const pago = await pagarFactura(c, p, empresaId, usuarioDe(req), monto, b, nota, true);
      if (quedan === 0 || (await estadoContrato(c, p, hoyRD(), false)).pagadoCompleto) await c.query("UPDATE cxc_planes SET estado = 'PAGADO', cerrado_en = now() WHERE id = $1", [id]);
      return { ...pago, cuotasQuedan: quedan, modo };
    });
    rep.code(201);
    return r;
  });

  /** Cancelación anticipada: cuánto hay que pagar hoy para saldar el contrato (lo que falta de las cuotas, con su interés completo, y la mora) */
  const montoSaldar = async (c: Tx, p: ContratoBase) => {
    const e = await estadoContrato(c, p, hoyRD());
    // Lo pendiente de la factura ya incluye lo que falta de las cuotas (con el interés) y la mora cargada sin pagar; se suma la mora por cargar
    const fs = p.venta_id ? await facturasContrato(c, p) : [];
    const pendienteFactura = fs.length ? fs.reduce((a, f) => a.plus(f.pendiente), new Decimal(0)) : new Decimal(e.pendiente);
    return { cuotas: e.pendiente, moraPorCargar: e.moraPorCobrar, total: pendienteFactura.plus(e.moraPorCobrar).toFixed(2) };
  };
  app.get("/central/cxc/:clienteId/planes/:id/saldar", async (req) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    await clienteDe(empresaDe(req), clienteId);
    return montoSaldar(pool, await contratoActivo(pool, id, clienteId));
  });
  app.post("/central/cxc/:clienteId/planes/:id/saldar", async (req, rep) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const b = Pago.extend({ monto: z.string().regex(/^\d+(\.\d{1,2})?$/, "Monto inválido") }).parse(req.body);
    const empresaId = empresaDe(req);
    await clienteDe(empresaId, clienteId);
    const r = await enTransaccion(async (c) => {
      await c.query("SELECT 1 FROM clientes WHERE id = $1 AND empresa_id = $2 FOR UPDATE", [clienteId, empresaId]);
      const p = await contratoActivo(c, id, clienteId);
      const m = await montoSaldar(c, p);
      if (!new Decimal(m.total).eq(b.monto)) throw new ErrorNegocio(`El monto para saldar cambió: ahora es RD$ ${m.total}. Revíselo y vuelva a intentar.`);
      await cargarMora(c, p, empresaId, usuarioDe(req));
      const pago = await pagarFactura(c, p, empresaId, usuarioDe(req), new Decimal(m.total), b, `Cancelación anticipada ${codigoContrato(p.numero)}`, false);
      await c.query("UPDATE cxc_planes SET estado = 'PAGADO', cerrado_en = now(), notas = COALESCE(notas || ' · ', '') || $2 WHERE id = $1",
        [id, `Saldado por adelantado el ${hoyRD()} (RD$ ${m.total}, interés completo)`]);
      return pago;
    });
    rep.code(201);
    return r;
  });

  /** Cancela el plan (la deuda y lo cargado en el estado de cuenta se quedan; solo se quita el calendario) */
  app.post("/central/cxc/:clienteId/planes/:id/cancelar", async (req) => {
    const { clienteId, id } = z.object({ clienteId: uuid, id: uuid }).parse(req.params);
    const b = z.object({ motivo: z.string().trim().min(5, "Explique el motivo").max(160) }).parse(req.body);
    await clienteDe(empresaDe(req), clienteId);
    const r = await pool.query("UPDATE cxc_planes SET estado = 'CANCELADO', cerrado_en = now(), notas = COALESCE(notas || ' · ', '') || $3 WHERE id = $1 AND cliente_id = $2 AND estado = 'ACTIVO'", [id, clienteId, `Cancelado: ${b.motivo}`]);
    if (!r.rowCount) throw new ErrorNegocio("El plan no existe o ya no está activo", 404);
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { calcularPeriodo, type Parametros } from "../nomina-calculo.js";
import { parametrosDe } from "./central-empleados.js";
import { cuentaDe, registrarMovimiento } from "./central-bancos.js";
import { anularAsientosDe, contabilizar } from "../asientos-auto.js";

/**
 * Recursos humanos › Nómina (permiso «admin.nomina»).
 *  · Se crea para una quincena o un mes con los empleados activos de esa frecuencia (de toda la empresa o de una sucursal); el salario
 *    es proporcional a los días si el empleado entró o salió en el período. Un empleado no puede estar en dos nóminas vivas que se crucen.
 *  · En BORRADOR se ajusta cada empleado (días, horas extra, comisiones, bonos, préstamos y otros descuentos): la TSS, el ISR y el neto se
 *    recalculan con los parámetros del año. Luego se APRUEBA (se puede reabrir) y se PAGA: sale de la cuenta del banco (o en efectivo) y
 *    hace su asiento. Al ANULAR una nómina pagada se anulan su salida del banco (si no está conciliada) y su asiento.
 *  · La REGALÍA pascual (art. 219 del Código de Trabajo) es una nómina aparte, una por año: la doceava parte del salario ordinario del año
 *    (salario y comisiones de las nóminas pagadas, más lo estimado con el salario de la ficha para los días que no cubre ninguna nómina),
 *    con el tope de cinco salarios mínimos si se pide. No paga TSS ni ISR (art. 222) ni lleva descuentos; se puede pagar más.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "Monto inválido");
const N = (n: number) => `N-${String(n).padStart(4, "0")}`;
const dia = (f: string) => Date.UTC(Number(f.slice(0, 4)), Number(f.slice(5, 7)) - 1, Number(f.slice(8, 10))) / 864e5;

interface Ajustes { dias: Decimal.Value; horasExtra: Decimal.Value; comisiones: Decimal.Value; bonos: Decimal.Value; otrosIngresos: Decimal.Value; prestamos: Decimal.Value; otrosDescuentos: Decimal.Value }
/** Salario del período según los días y los descuentos y aportes de ley */
export function calcularLinea(salarioMensual: Decimal.Value, diasPeriodo: number, periodos: 1 | 2, a: Ajustes, p: Parametros, exentoIsr: boolean) {
  const salario = new Decimal(salarioMensual).div(periodos).mul(a.dias).div(diasPeriodo).toDecimalPlaces(2);
  const r = calcularPeriodo({ salario, horasExtra: a.horasExtra, comisiones: a.comisiones, bonos: a.bonos, otros: a.otrosIngresos }, p, periodos,
    { exentoIsr, otrosDescuentos: new Decimal(a.prestamos).plus(a.otrosDescuentos) });
  if (new Decimal(r.neto).lt(0)) throw new ErrorNegocio("Los descuentos pasan de lo que se le paga al empleado");
  return { salario: salario.toFixed(2), ...r };
}

export async function rutasCentralNomina(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const usuarioDe = (req: { headers: Record<string, unknown> }) => uuid.safeParse(req.headers["x-usuario-id"]).data ?? null;
  const enTx = async <T>(f: (c: PoolClient) => Promise<T>) => {
    const c = await pool.connect();
    try { await c.query("BEGIN"); const r = await f(c); await c.query("COMMIT"); return r; } catch (e) { await c.query("ROLLBACK"); throw e; } finally { c.release(); }
  };
  const nominaDe = async (c: Pick<PoolClient, "query">, empresaId: string, id: string, bloquear = false) => {
    const n = (await c.query<{ id: string; numero: number; tipo: string; frecuencia: "QUINCENAL" | "MENSUAL"; desde: string; hasta: string; fecha_pago: string; estado: string; cuenta_id: string | null }>(
      `SELECT id, numero, tipo, frecuencia, to_char(desde,'YYYY-MM-DD') AS desde, to_char(hasta,'YYYY-MM-DD') AS hasta, to_char(fecha_pago,'YYYY-MM-DD') AS fecha_pago, estado, cuenta_id
         FROM nominas WHERE id = $1 AND empresa_id = $2${bloquear ? " FOR UPDATE" : ""}`, [id, empresaId])).rows[0];
    if (!n) throw new ErrorNegocio("No existe esa nómina", 404);
    return n;
  };
  const enBorrador = (n: { estado: string }) => { if (n.estado !== "BORRADOR") throw new ErrorNegocio("Solo se cambia una nómina en borrador (reábrala si está aprobada)"); };
  const periodosDe = (f: string) => (f === "QUINCENAL" ? 2 : 1) as 1 | 2;
  const diasPeriodoDe = (f: string) => (f === "QUINCENAL" ? 15 : 30);

  /** Recalcula una línea con sus ajustes; devuelve los valores para guardar */
  const recalcular = async (c: Pick<PoolClient, "query">, empresaId: string, n: { frecuencia: string; hasta: string }, lineaId: string, a: Ajustes & { salarioMensual?: string }) => {
    const l = (await c.query<{ salario_mensual: string; dias_periodo: string; exento: boolean }>(
      "SELECT l.salario_mensual::text, l.dias_periodo::text, e.exento_isr AS exento FROM nomina_lineas l JOIN empleados e ON e.id = l.empleado_id WHERE l.id = $1", [lineaId])).rows[0]!;
    const { p } = await parametrosDe(empresaId, Number(n.hasta.slice(0, 4)));
    const sm = a.salarioMensual ?? l.salario_mensual;
    const r = calcularLinea(sm, Number(l.dias_periodo), periodosDe(n.frecuencia), a, p, l.exento);
    await c.query(
      `UPDATE nomina_lineas SET salario_mensual = $2, dias = $3, salario = $4, horas_extra = $5, comisiones = $6, bonos = $7, otros_ingresos = $8, prestamos = $9, otros_descuentos = $10,
              bruto = $11, sfs = $12, afp = $13, isr = $14, neto = $15, sfs_empleador = $16, afp_empleador = $17, srl = $18, infotep = $19 WHERE id = $1`,
      [lineaId, sm, new Decimal(a.dias).toFixed(2), r.salario, new Decimal(a.horasExtra).toFixed(2), new Decimal(a.comisiones).toFixed(2), new Decimal(a.bonos).toFixed(2),
        new Decimal(a.otrosIngresos).toFixed(2), new Decimal(a.prestamos).toFixed(2), new Decimal(a.otrosDescuentos).toFixed(2), r.bruto, r.sfs, r.afp, r.isr, r.neto,
        r.sfsEmpleador, r.afpEmpleador, r.srl, r.infotep]);
  };

  app.get("/central/nomina/nominas", async (req) => {
    const { anio } = z.object({ anio: z.coerce.number().int().optional() }).parse(req.query);
    return (await pool.query(
      `SELECT n.id, n.numero, n.tipo, n.frecuencia, to_char(n.desde,'YYYY-MM-DD') AS desde, to_char(n.hasta,'YYYY-MM-DD') AS hasta, to_char(n.fecha_pago,'YYYY-MM-DD') AS "fechaPago",
              n.estado, s.nombre AS sucursal, count(l.id)::int AS empleados, COALESCE(SUM(l.bruto), 0)::text AS bruto, COALESCE(SUM(l.neto), 0)::text AS neto,
              COALESCE(SUM(l.sfs_empleador + l.afp_empleador + l.srl + l.infotep), 0)::text AS aportes
         FROM nominas n LEFT JOIN sucursales s ON s.id = n.sucursal_id LEFT JOIN nomina_lineas l ON l.nomina_id = n.id
        WHERE n.empresa_id = $1 AND ($2::int IS NULL OR extract(year FROM n.hasta) = $2) GROUP BY n.id, s.nombre ORDER BY n.hasta DESC, n.numero DESC LIMIT 200`,
      [empresaDe(req), anio ?? null])).rows;
  });

  app.get("/central/nomina/nominas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    const n = (await pool.query(
      `SELECT n.id, n.numero, n.tipo, n.frecuencia, to_char(n.desde,'YYYY-MM-DD') AS desde, to_char(n.hasta,'YYYY-MM-DD') AS hasta, to_char(n.fecha_pago,'YYYY-MM-DD') AS "fechaPago",
              n.estado, n.sucursal_id AS "sucursalId", s.nombre AS sucursal, n.notas, n.cuenta_id AS "cuentaId", b.banco || ' · ' || b.nombre AS cuenta, n.motivo_anulacion AS "motivoAnulacion",
              uc.nombre AS "creadaPor", ua.nombre AS "aprobadaPor", up.nombre AS "pagadaPor", COALESCE(e.nombre_comercial, e.razon_social) AS empresa, e.rnc
         FROM nominas n JOIN empresas e ON e.id = n.empresa_id LEFT JOIN sucursales s ON s.id = n.sucursal_id LEFT JOIN bancos_cuentas b ON b.id = n.cuenta_id
              LEFT JOIN usuarios uc ON uc.id = n.creada_por LEFT JOIN usuarios ua ON ua.id = n.aprobada_por LEFT JOIN usuarios up ON up.id = n.pagada_por
        WHERE n.id = $1 AND n.empresa_id = $2`, [id, empresaId])).rows[0];
    if (!n) throw new ErrorNegocio("No existe esa nómina", 404);
    const lineas = (await pool.query(
      `SELECT l.id, l.empleado_id AS "empleadoId", e.numero, e.nombres || ' ' || e.apellidos AS empleado, e.cedula, e.cargo, e.forma_pago AS "formaPago", e.banco, e.cuenta_banco AS "cuentaBanco",
              e.afp AS "afpNombre", e.ars AS "arsNombre", l.salario_mensual::text AS "salarioMensual", l.dias::text, l.dias_periodo::text AS "diasPeriodo", l.salario::text,
              l.horas_extra::text AS "horasExtra", l.comisiones::text, l.bonos::text, l.otros_ingresos::text AS "otrosIngresos", l.prestamos::text, l.otros_descuentos::text AS "otrosDescuentos",
              l.bruto::text, l.sfs::text, l.afp::text, l.isr::text, l.neto::text, l.sfs_empleador::text AS "sfsEmpleador", l.afp_empleador::text AS "afpEmpleador", l.srl::text,
              l.infotep::text, l.notas, l.base_regalia::text AS "baseRegalia"
         FROM nomina_lineas l JOIN empleados e ON e.id = l.empleado_id WHERE l.nomina_id = $1 ORDER BY e.apellidos, e.nombres`, [id])).rows;
    const campos = ["salario", "horasExtra", "comisiones", "bonos", "otrosIngresos", "bruto", "sfs", "afp", "isr", "prestamos", "otrosDescuentos", "neto", "sfsEmpleador", "afpEmpleador", "srl", "infotep"] as const;
    const totales = Object.fromEntries(campos.map((k) => [k, lineas.reduce((s, l) => s.plus(l[k]), new Decimal(0)).toFixed(2)]));
    return { ...n, lineas, totales };
  });

  /** Nueva nómina en borrador con los empleados que trabajaron en el período */
  app.post("/central/nomina/nominas", async (req, rep) => {
    const b = z.object({ frecuencia: z.enum(["QUINCENAL", "MENSUAL"]), desde: fechaZ, hasta: fechaZ, fechaPago: fechaZ, sucursalId: uuid.nullable().default(null),
      notas: z.string().trim().max(300).optional() }).parse(req.body);
    if (b.hasta < b.desde) throw new ErrorNegocio("El período termina antes de empezar");
    const largo = dia(b.hasta) - dia(b.desde) + 1;
    if (largo > (b.frecuencia === "QUINCENAL" ? 16 : 31)) throw new ErrorNegocio(`Una nómina ${b.frecuencia === "QUINCENAL" ? "quincenal" : "mensual"} no puede durar ${largo} días`);
    const empresaId = empresaDe(req);
    const { p } = await parametrosDe(empresaId, Number(b.hasta.slice(0, 4)));
    const periodos = periodosDe(b.frecuencia), diasPeriodo = diasPeriodoDe(b.frecuencia);
    return enTx(async (c) => {
      await c.query("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);
      const empleados = (await c.query<{ id: string; salario: string; ingreso: string; salida: string | null; exento: boolean; nombre: string; otra: number | null }>(
        `SELECT e.id, e.salario::text, to_char(e.fecha_ingreso,'YYYY-MM-DD') AS ingreso, to_char(e.fecha_salida,'YYYY-MM-DD') AS salida, e.exento_isr AS exento,
                e.nombres || ' ' || e.apellidos AS nombre,
                (SELECT n.numero FROM nomina_lineas l JOIN nominas n ON n.id = l.nomina_id
                  WHERE l.empleado_id = e.id AND n.estado <> 'ANULADA' AND n.tipo = 'ORDINARIA' AND n.desde <= $4 AND n.hasta >= $3 LIMIT 1) AS otra
           FROM empleados e WHERE e.empresa_id = $1 AND e.frecuencia_pago = $2 AND e.fecha_ingreso <= $4 AND (e.fecha_salida IS NULL OR e.fecha_salida >= $3)
            AND ($5::uuid IS NULL OR e.sucursal_id = $5) ORDER BY e.apellidos, e.nombres`, [empresaId, b.frecuencia, b.desde, b.hasta, b.sucursalId])).rows;
      const fuera = empleados.filter((e) => e.otra).map((e) => `${e.nombre} (ya está en la nómina ${N(e.otra!)})`);
      const entran = empleados.filter((e) => !e.otra);
      if (!entran.length) throw new ErrorNegocio(fuera.length ? `Todos los empleados ya están en otra nómina de esas fechas: ${fuera.join(", ")}` : "No hay empleados activos con esa frecuencia de pago en esas fechas");
      const id = uuidv7();
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM nominas WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      await c.query(`INSERT INTO nominas (id, empresa_id, numero, frecuencia, desde, hasta, fecha_pago, sucursal_id, notas, creada_por) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [id, empresaId, numero, b.frecuencia, b.desde, b.hasta, b.fechaPago, b.sucursalId, b.notas || null, usuarioDe(req)]);
      for (const e of entran) {
        // días: los del período, menos los que no estuvo empleado (entró o salió en el período)
        const ini = e.ingreso > b.desde ? e.ingreso : b.desde, fin = e.salida && e.salida < b.hasta ? e.salida : b.hasta;
        const trabajados = dia(fin) - dia(ini) + 1;
        const dias = trabajados >= largo ? new Decimal(diasPeriodo) : new Decimal(diasPeriodo).mul(trabajados).div(largo).toDecimalPlaces(2);
        const a: Ajustes = { dias, horasExtra: 0, comisiones: 0, bonos: 0, otrosIngresos: 0, prestamos: 0, otrosDescuentos: 0 };
        const r = calcularLinea(e.salario, diasPeriodo, periodos, a, p, e.exento);
        await c.query(
          `INSERT INTO nomina_lineas (id, nomina_id, empleado_id, salario_mensual, dias, dias_periodo, salario, bruto, sfs, afp, isr, neto, sfs_empleador, afp_empleador, srl, infotep)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
          [uuidv7(), id, e.id, e.salario, dias.toFixed(2), diasPeriodo, r.salario, r.bruto, r.sfs, r.afp, r.isr, r.neto, r.sfsEmpleador, r.afpEmpleador, r.srl, r.infotep]);
      }
      rep.code(201);
      return { id, numero, empleados: entran.length, fuera };
    });
  });

  /** Ajustar un empleado de la nómina en borrador */
  app.put("/central/nomina/nominas/:id/lineas/:lineaId", async (req) => {
    const { id, lineaId } = z.object({ id: uuid, lineaId: uuid }).parse(req.params);
    const empresaId0 = empresaDe(req);
    const tipo = (await pool.query<{ tipo: string }>("SELECT tipo FROM nominas WHERE id = $1 AND empresa_id = $2", [id, empresaId0])).rows[0]?.tipo;
    if (tipo === "REGALIA") {
      // en la regalía solo se cambia el monto (la empresa puede pagar más; no lleva descuentos)
      const { monto, notas } = z.object({ monto: montoZ, notas: z.string().trim().max(300).optional() }).parse(req.body);
      return enTx(async (c) => {
        enBorrador(await nominaDe(c, empresaId0, id, true));
        const r = await c.query("UPDATE nomina_lineas SET salario = $3, bruto = $3, neto = $3, notas = COALESCE($4, notas) WHERE id = $1 AND nomina_id = $2", [lineaId, id, monto, notas || null]);
        if (!r.rowCount) throw new ErrorNegocio("Ese empleado no está en la nómina", 404);
        return { ok: true };
      });
    }
    const b = z.object({ dias: z.number().min(0).max(31), horasExtra: montoZ.default("0"), comisiones: montoZ.default("0"), bonos: montoZ.default("0"), otrosIngresos: montoZ.default("0"),
      prestamos: montoZ.default("0"), otrosDescuentos: montoZ.default("0"), notas: z.string().trim().max(300).optional() }).parse(req.body);
    const empresaId = empresaDe(req);
    return enTx(async (c) => {
      const n = await nominaDe(c, empresaId, id, true);
      enBorrador(n);
      const l = (await c.query<{ dias_periodo: string }>("SELECT dias_periodo::text FROM nomina_lineas WHERE id = $1 AND nomina_id = $2", [lineaId, id])).rows[0];
      if (!l) throw new ErrorNegocio("Ese empleado no está en la nómina", 404);
      if (b.dias > Number(l.dias_periodo)) throw new ErrorNegocio(`El período tiene ${Number(l.dias_periodo)} días`);
      await recalcular(c, empresaId, n, lineaId, b);
      await c.query("UPDATE nomina_lineas SET notas = $2 WHERE id = $1", [lineaId, b.notas || null]);
      return { ok: true };
    });
  });

  app.delete("/central/nomina/nominas/:id/lineas/:lineaId", async (req) => {
    const { id, lineaId } = z.object({ id: uuid, lineaId: uuid }).parse(req.params);
    return enTx(async (c) => {
      enBorrador(await nominaDe(c, empresaDe(req), id, true));
      if ((await c.query<{ n: number }>("SELECT count(*)::int AS n FROM nomina_lineas WHERE nomina_id = $1", [id])).rows[0]!.n <= 1) throw new ErrorNegocio("Es el único empleado: borre la nómina");
      await c.query("DELETE FROM nomina_lineas WHERE id = $1 AND nomina_id = $2", [lineaId, id]);
      return { ok: true };
    });
  });

  /** Volver a calcular con el salario actual de cada empleado y los parámetros del año (los ajustes se quedan) */
  app.post("/central/nomina/nominas/:id/recalcular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const empresaId = empresaDe(req);
    return enTx(async (c) => {
      const n = await nominaDe(c, empresaId, id, true);
      enBorrador(n);
      if (n.tipo === "REGALIA") throw new ErrorNegocio("La regalía no se recalcula: bórrela y créela otra vez");
      const ls = (await c.query<{ id: string; dias: string; horas_extra: string; comisiones: string; bonos: string; otros_ingresos: string; prestamos: string; otros_descuentos: string; salario: string }>(
        `SELECT l.id, l.dias::text, l.horas_extra::text, l.comisiones::text, l.bonos::text, l.otros_ingresos::text, l.prestamos::text, l.otros_descuentos::text, e.salario::text
           FROM nomina_lineas l JOIN empleados e ON e.id = l.empleado_id WHERE l.nomina_id = $1`, [id])).rows;
      for (const l of ls) await recalcular(c, empresaId, n, l.id, { dias: l.dias, horasExtra: l.horas_extra, comisiones: l.comisiones, bonos: l.bonos, otrosIngresos: l.otros_ingresos,
        prestamos: l.prestamos, otrosDescuentos: l.otros_descuentos, salarioMensual: l.salario });
      return { ok: true, empleados: ls.length };
    });
  });

  const cambiarEstado = (ruta: string, de: string, a: string, extra: string) =>
    app.post(`/central/nomina/nominas/:id/${ruta}`, async (req) => {
      const { id } = z.object({ id: uuid }).parse(req.params);
      const params: unknown[] = [id, empresaDe(req), a];
      if (extra.includes("$4")) params.push(usuarioDe(req));
      const r = await pool.query(`UPDATE nominas SET estado = $3${extra} WHERE id = $1 AND empresa_id = $2 AND estado = '${de}'`, params);
      if (!r.rowCount) throw new ErrorNegocio(`La nómina no está ${de === "BORRADOR" ? "en borrador" : "aprobada"}`);
      return { ok: true };
    });
  cambiarEstado("aprobar", "BORRADOR", "APROBADA", ", aprobada_por = $4, aprobada_en = now()");
  cambiarEstado("reabrir", "APROBADA", "BORRADOR", ", aprobada_por = NULL, aprobada_en = NULL");

  /** Regalía pascual del año en borrador, para los empleados que trabajaron en el año (también los que ya salieron) */
  app.post("/central/nomina/regalia", async (req, rep) => {
    const b = z.object({ anio: z.number().int().min(2000).max(2100), fechaPago: fechaZ, sucursalId: uuid.nullable().default(null),
      tope: z.object({ salarioMinimo: z.number().positive() }).nullable().default(null) }).parse(req.body);
    const empresaId = empresaDe(req);
    const desde = `${b.anio}-01-01`, hasta = `${b.anio}-12-31`;
    return enTx(async (c) => {
      await c.query("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);
      const emps = (await c.query<{ id: string; nombre: string; salario: string; ingreso: string; salida: string | null; otra: number | null; pagado: string;
        cubiertos: number }>(
        `SELECT e.id, e.nombres || ' ' || e.apellidos AS nombre, e.salario::text, to_char(GREATEST(e.fecha_ingreso, $2::date),'YYYY-MM-DD') AS ingreso,
                to_char(LEAST(e.fecha_salida, $3::date),'YYYY-MM-DD') AS salida,
                (SELECT n.numero FROM nomina_lineas l JOIN nominas n ON n.id = l.nomina_id WHERE l.empleado_id = e.id AND n.tipo = 'REGALIA' AND n.estado <> 'ANULADA'
                  AND extract(year FROM n.hasta) = $5 LIMIT 1) AS otra,
                COALESCE((SELECT SUM(l.salario + l.comisiones) FROM nomina_lineas l JOIN nominas n ON n.id = l.nomina_id
                           WHERE l.empleado_id = e.id AND n.tipo = 'ORDINARIA' AND n.estado = 'PAGADA' AND n.hasta BETWEEN $2 AND $3), 0)::text AS pagado,
                COALESCE((SELECT SUM(LEAST(n.hasta, $3::date) - GREATEST(n.desde, $2::date) + 1) FROM nomina_lineas l JOIN nominas n ON n.id = l.nomina_id
                           WHERE l.empleado_id = e.id AND n.tipo = 'ORDINARIA' AND n.estado = 'PAGADA' AND n.hasta BETWEEN $2 AND $3), 0)::int AS cubiertos
           FROM empleados e WHERE e.empresa_id = $1 AND e.fecha_ingreso <= $3 AND (e.fecha_salida IS NULL OR e.fecha_salida >= $2) AND ($4::uuid IS NULL OR e.sucursal_id = $4)
          ORDER BY e.apellidos, e.nombres`, [empresaId, desde, hasta, b.sucursalId, b.anio])).rows;
      const fuera = emps.filter((e) => e.otra).map((e) => `${e.nombre} (ya está en la regalía ${N(e.otra!)})`);
      const entran = emps.filter((e) => !e.otra);
      if (!entran.length) throw new ErrorNegocio(fuera.length ? `Todos ya están en otra regalía de ${b.anio}: ${fuera.join(", ")}` : `No hay empleados que hayan trabajado en ${b.anio}`);
      const tope = b.tope ? new Decimal(b.tope.salarioMinimo).mul(5) : null;
      const id = uuidv7();
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM nominas WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      await c.query(`INSERT INTO nominas (id, empresa_id, numero, tipo, frecuencia, desde, hasta, fecha_pago, sucursal_id, notas, creada_por) VALUES ($1,$2,$3,'REGALIA','MENSUAL',$4,$5,$6,$7,$8,$9)`,
        [id, empresaId, numero, desde, hasta, b.fechaPago, b.sucursalId, tope ? `Con el tope de cinco salarios mínimos (${tope.toFixed(2)})` : null, usuarioDe(req)]);
      for (const e of entran) {
        // días del año que trabajó y que no cubre ninguna nómina pagada: se estiman con el salario de la ficha
        const fin = e.salida ?? hasta;
        const trabajados = dia(fin) - dia(e.ingreso) + 1;
        const sinNomina = Math.max(0, trabajados - e.cubiertos);
        const estimado = new Decimal(e.salario).mul(12).mul(sinNomina).div(365).toDecimalPlaces(2);
        const base = new Decimal(e.pagado).plus(estimado);
        let monto = base.div(12).toDecimalPlaces(2);
        if (tope && monto.gt(tope)) monto = tope;
        const nota = `Salario ordinario del año ${base.toFixed(2)}${Number(e.pagado) ? ` (en nóminas ${new Decimal(e.pagado).toFixed(2)}` : " (estimado con el salario de la ficha"}`
          + `${Number(e.pagado) && sinNomina ? ` + estimado ${estimado.toFixed(2)} por ${sinNomina} días` : ""})${tope && base.div(12).gt(tope) ? " · con tope" : ""}`;
        await c.query(
          `INSERT INTO nomina_lineas (id, nomina_id, empleado_id, salario_mensual, dias, dias_periodo, salario, bruto, sfs, afp, isr, neto, sfs_empleador, afp_empleador, srl, infotep, notas, base_regalia)
           VALUES ($1,$2,$3,$4,$5,365,$6,$6,0,0,0,$6,0,0,0,0,$7,$8)`,
          [uuidv7(), id, e.id, e.salario, Math.min(trabajados, 365), monto.toFixed(2), nota.slice(0, 300), base.toFixed(2)]);
      }
      rep.code(201);
      return { id, numero, empleados: entran.length, fuera };
    });
  });

  /** Pagar la nómina aprobada: sale de la cuenta del banco por el neto (o en efectivo) y se hace su asiento */
  app.post("/central/nomina/nominas/:id/pagar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ cuentaId: uuid.nullable().default(null), referencia: z.string().trim().max(60).optional() }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    return enTx(async (c) => {
      const n = await nominaDe(c, empresaId, id, true);
      if (n.estado !== "APROBADA") throw new ErrorNegocio("Primero apruebe la nómina");
      const neto = (await c.query<{ neto: string }>("SELECT COALESCE(SUM(neto), 0)::text AS neto FROM nomina_lineas WHERE nomina_id = $1", [id])).rows[0]!.neto;
      if (b.cuentaId) {
        const cu = await cuentaDe(c, empresaId, b.cuentaId);
        if (cu.moneda !== "DOP") throw new ErrorNegocio("La nómina se paga desde una cuenta en pesos");
        const mov = await registrarMovimiento(c, { empresaId, cuentaId: b.cuentaId, fecha: n.fecha_pago, tipo: "NOMINA", monto: new Decimal(neto).neg(),
          descripcion: n.tipo === "REGALIA" ? `Regalía pascual ${n.hasta.slice(0, 4)} (${N(n.numero)})` : `Nómina ${N(n.numero)}`, referencia: b.referencia, usuarioId });
        await c.query("UPDATE bancos_movimientos SET nomina_id = $2 WHERE id = $1", [mov, id]);
      }
      await c.query("UPDATE nominas SET estado = 'PAGADA', cuenta_id = $2, pagada_por = $3, pagada_en = now() WHERE id = $1", [id, b.cuentaId, usuarioId]);
      const asiento = await contabilizar(c, empresaId, "NOMINA", id, usuarioId);
      return { ok: true, neto, asiento: asiento.estado === "creado" ? asiento.numero : null };
    });
  });

  app.post("/central/nomina/nominas/:id/anular", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const { motivo } = z.object({ motivo: z.string().trim().min(3, "Indique por qué se anula").max(300) }).parse(req.body);
    const empresaId = empresaDe(req), usuarioId = usuarioDe(req);
    return enTx(async (c) => {
      const n = await nominaDe(c, empresaId, id, true);
      if (n.estado === "ANULADA") throw new ErrorNegocio("Ya está anulada");
      if (n.estado === "PAGADA") {
        if ((await c.query("SELECT 1 FROM bancos_movimientos WHERE nomina_id = $1 AND NOT anulado AND conciliado", [id])).rowCount)
          throw new ErrorNegocio("El pago ya está conciliado con el estado del banco: no se puede anular");
        await c.query("UPDATE bancos_movimientos SET anulado = true, anulado_por = $2, anulado_en = now(), motivo_anulacion = $3 WHERE nomina_id = $1 AND NOT anulado",
          [id, usuarioId, `Nómina anulada: ${motivo}`]);
        await anularAsientosDe(c, "NOMINA", [id], `Nómina anulada: ${motivo}`, usuarioId);
      }
      await c.query("UPDATE nominas SET estado = 'ANULADA', anulada_por = $2, anulada_en = now(), motivo_anulacion = $3 WHERE id = $1", [id, usuarioId, motivo]);
      return { ok: true };
    });
  });

  app.delete("/central/nomina/nominas/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    return enTx(async (c) => {
      enBorrador(await nominaDe(c, empresaDe(req), id, true));
      await c.query("DELETE FROM nominas WHERE id = $1", [id]);
      return { ok: true };
    });
  });
}

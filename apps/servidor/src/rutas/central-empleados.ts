import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { uuidv7 } from "@facthome/compartido";
import { pool, ErrorNegocio } from "../db.js";
import { calcularPeriodo, parametrosDelSistema, type Parametros } from "../nomina-calculo.js";

/**
 * Recursos humanos › Empleados y parámetros de nómina (permiso «admin.nomina», también para leer: hay salarios).
 *  · La ficha no se borra: se le registra la salida (y se puede reactivar).
 *  · Los parámetros (TSS e ISR) son por año; si la empresa no los cambió, se usan los del sistema.
 */
const uuid = z.string().uuid();
const fechaZ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const montoZ = z.union([z.string(), z.number()]).transform(String).refine((v) => /^\d+(\.\d{1,2})?$/.test(v), "Monto inválido");
const vacio = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

const EmpleadoZ = z.object({
  nombres: z.string().trim().min(2).max(80), apellidos: z.string().trim().min(2).max(80),
  cedula: z.string().transform((v) => v.replace(/\D/g, "")).refine((v) => v.length === 11, "La cédula tiene 11 dígitos"),
  sexo: z.enum(["M", "F"]).nullable().default(null), fechaNacimiento: fechaZ.nullable().default(null),
  telefono: z.string().max(20).nullable().default(null), email: z.string().trim().max(120).nullable().default(null), direccion: z.string().max(200).nullable().default(null),
  sucursalId: uuid.nullable().default(null), cargo: z.string().trim().min(2).max(80), departamento: z.string().trim().max(60).nullable().default(null),
  fechaIngreso: fechaZ, salario: montoZ,
  frecuenciaPago: z.enum(["QUINCENAL", "MENSUAL"]).default("QUINCENAL"), formaPago: z.enum(["TRANSFERENCIA", "EFECTIVO", "CHEQUE"]).default("TRANSFERENCIA"),
  banco: z.string().max(60).nullable().default(null), cuentaBanco: z.string().max(30).nullable().default(null),
  afp: z.string().max(60).nullable().default(null), ars: z.string().max(60).nullable().default(null), exentoIsr: z.boolean().default(false),
  usuarioId: uuid.nullable().default(null), notas: z.string().max(500).nullable().default(null),
});
const COLS = `e.id, e.numero, e.sucursal_id AS "sucursalId", s.nombre AS sucursal, e.nombres, e.apellidos, e.cedula, e.sexo, to_char(e.fecha_nacimiento,'YYYY-MM-DD') AS "fechaNacimiento",
  e.telefono, e.email, e.direccion, e.cargo, e.departamento, to_char(e.fecha_ingreso,'YYYY-MM-DD') AS "fechaIngreso", e.salario::text, e.frecuencia_pago AS "frecuenciaPago",
  e.forma_pago AS "formaPago", e.banco, e.cuenta_banco AS "cuentaBanco", e.afp, e.ars, e.exento_isr AS "exentoIsr", e.usuario_id AS "usuarioId", u.nombre AS usuario,
  to_char(e.fecha_salida,'YYYY-MM-DD') AS "fechaSalida", e.motivo_salida AS "motivoSalida", e.nota_salida AS "notaSalida", e.notas`;

/** Parámetros del año: los de la empresa si los cambió, si no los del sistema */
export async function parametrosDe(empresaId: string, anio: number): Promise<{ propios: boolean; p: Parametros }> {
  const r = (await pool.query<{ salario_minimo: string; sfs_empleado: string; afp_empleado: string; sfs_empleador: string; afp_empleador: string; srl_empleador: string;
    infotep: string; tope_sfs: number; tope_afp: number; tope_srl: number; escala_isr: { desde: number; cuota: number; tasa: number }[] }>(
    "SELECT * FROM nomina_parametros WHERE empresa_id = $1 AND anio = $2", [empresaId, anio])).rows[0];
  if (!r) return { propios: false, p: parametrosDelSistema(anio) };
  return { propios: true, p: {
    salarioMinimo: Number(r.salario_minimo), sfsEmpleado: Number(r.sfs_empleado), afpEmpleado: Number(r.afp_empleado), sfsEmpleador: Number(r.sfs_empleador),
    afpEmpleador: Number(r.afp_empleador), srlEmpleador: Number(r.srl_empleador), infotep: Number(r.infotep), topeSfs: r.tope_sfs, topeAfp: r.tope_afp, topeSrl: r.tope_srl,
    escalaIsr: r.escala_isr } };
}

export async function rutasCentralEmpleados(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const revisar = async (empresaId: string, b: z.infer<typeof EmpleadoZ>) => {
    if (b.sucursalId && !(await pool.query("SELECT 1 FROM sucursales WHERE id = $1 AND empresa_id = $2", [b.sucursalId, empresaId])).rowCount) throw new ErrorNegocio("Esa sucursal no es de la empresa");
    if (b.usuarioId && !(await pool.query("SELECT 1 FROM usuarios WHERE id = $1 AND empresa_id = $2", [b.usuarioId, empresaId])).rowCount) throw new ErrorNegocio("Ese usuario no es de la empresa");
  };
  const duplicada = (e: unknown) => {
    if ((e as { code?: string }).code === "23505") throw new ErrorNegocio("Ya hay un empleado con esa cédula");
    throw e;
  };
  const valores = (b: z.infer<typeof EmpleadoZ>) => [b.sucursalId, b.nombres, b.apellidos, b.cedula, b.sexo, b.fechaNacimiento, vacio(b.telefono), vacio(b.email), vacio(b.direccion),
    b.cargo, vacio(b.departamento), b.fechaIngreso, b.salario, b.frecuenciaPago, b.formaPago, vacio(b.banco), vacio(b.cuentaBanco), vacio(b.afp), vacio(b.ars), b.exentoIsr,
    b.usuarioId, vacio(b.notas)];

  app.get("/central/nomina/empleados", async (req) => {
    const q = z.object({ todos: z.enum(["1"]).optional(), buscar: z.string().max(80).optional() }).parse(req.query);
    const b = q.buscar?.trim() || null;
    return (await pool.query(
      `SELECT ${COLS} FROM empleados e LEFT JOIN sucursales s ON s.id = e.sucursal_id LEFT JOIN usuarios u ON u.id = e.usuario_id
        WHERE e.empresa_id = $1 AND ($2::boolean OR e.fecha_salida IS NULL)
          AND ($3::text IS NULL OR e.nombres || ' ' || e.apellidos ILIKE '%' || $3 || '%' OR e.cedula LIKE '%' || regexp_replace($3, '\\D', '', 'g') || '%' AND regexp_replace($3, '\\D', '', 'g') <> ''
               OR e.cargo ILIKE '%' || $3 || '%' OR e.departamento ILIKE '%' || $3 || '%')
        ORDER BY e.fecha_salida IS NOT NULL, e.apellidos, e.nombres`, [empresaDe(req), !!q.todos, b])).rows;
  });

  app.get("/central/nomina/empleados/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const e = (await pool.query(`SELECT ${COLS} FROM empleados e LEFT JOIN sucursales s ON s.id = e.sucursal_id LEFT JOIN usuarios u ON u.id = e.usuario_id
      WHERE e.id = $1 AND e.empresa_id = $2`, [id, empresaDe(req)])).rows[0];
    if (!e) throw new ErrorNegocio("No existe ese empleado", 404);
    return e;
  });

  app.post("/central/nomina/empleados", async (req, rep) => {
    const b = EmpleadoZ.parse(req.body);
    const empresaId = empresaDe(req);
    await revisar(empresaId, b);
    const id = uuidv7();
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT 1 FROM empresas WHERE id = $1 FOR UPDATE", [empresaId]);
      const numero = (await c.query<{ n: number }>("SELECT COALESCE(MAX(numero), 0)::int + 1 AS n FROM empleados WHERE empresa_id = $1", [empresaId])).rows[0]!.n;
      await c.query(
        `INSERT INTO empleados (id, empresa_id, numero, sucursal_id, nombres, apellidos, cedula, sexo, fecha_nacimiento, telefono, email, direccion, cargo, departamento, fecha_ingreso,
                                salario, frecuencia_pago, forma_pago, banco, cuenta_banco, afp, ars, exento_isr, usuario_id, notas)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`, [id, empresaId, numero, ...valores(b)]);
      await c.query("COMMIT");
      rep.code(201);
      return { id, numero };
    } catch (e) { await c.query("ROLLBACK"); return duplicada(e); } finally { c.release(); }
  });

  app.put("/central/nomina/empleados/:id", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = EmpleadoZ.parse(req.body);
    const empresaId = empresaDe(req);
    await revisar(empresaId, b);
    try {
      const r = await pool.query(
        `UPDATE empleados SET sucursal_id = $3, nombres = $4, apellidos = $5, cedula = $6, sexo = $7, fecha_nacimiento = $8, telefono = $9, email = $10, direccion = $11, cargo = $12,
                departamento = $13, fecha_ingreso = $14, salario = $15, frecuencia_pago = $16, forma_pago = $17, banco = $18, cuenta_banco = $19, afp = $20, ars = $21, exento_isr = $22,
                usuario_id = $23, notas = $24
          WHERE id = $1 AND empresa_id = $2`, [id, empresaId, ...valores(b)]);
      if (!r.rowCount) throw new ErrorNegocio("No existe ese empleado", 404);
    } catch (e) { duplicada(e); }
    return { ok: true };
  });

  /** Salida del empleado (renuncia, desahucio, despido…): deja de entrar en la nómina desde esa fecha */
  app.post("/central/nomina/empleados/:id/salida", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const b = z.object({ fecha: fechaZ, motivo: z.enum(["RENUNCIA", "DESAHUCIO", "DESPIDO", "DIMISION", "MUTUO_ACUERDO", "FIN_CONTRATO", "OTRO"]), nota: z.string().trim().max(300).optional() }).parse(req.body);
    const e = (await pool.query<{ ingreso: string; salida: string | null }>(
      "SELECT to_char(fecha_ingreso,'YYYY-MM-DD') AS ingreso, fecha_salida::text AS salida FROM empleados WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req)])).rows[0];
    if (!e) throw new ErrorNegocio("No existe ese empleado", 404);
    if (e.salida) throw new ErrorNegocio("Ese empleado ya tiene su salida registrada");
    if (b.fecha < e.ingreso) throw new ErrorNegocio("La salida no puede ser antes del ingreso");
    await pool.query("UPDATE empleados SET fecha_salida = $2, motivo_salida = $3, nota_salida = $4 WHERE id = $1", [id, b.fecha, b.motivo, b.nota || null]);
    return { ok: true };
  });

  app.post("/central/nomina/empleados/:id/reactivar", async (req) => {
    const { id } = z.object({ id: uuid }).parse(req.params);
    const r = await pool.query("UPDATE empleados SET fecha_salida = NULL, motivo_salida = NULL, nota_salida = NULL WHERE id = $1 AND empresa_id = $2", [id, empresaDe(req)]);
    if (!r.rowCount) throw new ErrorNegocio("No existe ese empleado", 404);
    return { ok: true };
  });

  /** Cuánto le queda a un salario: TSS, ISR y lo que aporta la empresa (para la ficha) */
  app.get("/central/nomina/calcular", async (req) => {
    const q = z.object({ salario: montoZ, frecuencia: z.enum(["QUINCENAL", "MENSUAL"]).default("MENSUAL"), exentoIsr: z.enum(["1"]).optional(),
      anio: z.coerce.number().int().min(2000).max(2100).optional() }).parse(req.query);
    const anio = q.anio ?? new Date(Date.now() - 4 * 3600e3).getUTCFullYear();
    const { p } = await parametrosDe(empresaDe(req), anio);
    const periodos = q.frecuencia === "QUINCENAL" ? 2 : 1;
    return { anio, frecuencia: q.frecuencia, ...calcularPeriodo({ salario: Number(q.salario) / periodos }, p, periodos, { exentoIsr: !!q.exentoIsr }) };
  });

  app.get("/central/nomina/parametros", async (req) => {
    const { anio } = z.object({ anio: z.coerce.number().int().min(2000).max(2100).optional() }).parse(req.query);
    const a = anio ?? new Date(Date.now() - 4 * 3600e3).getUTCFullYear();
    const r = await parametrosDe(empresaDe(req), a);
    return { anio: a, propios: r.propios, ...r.p };
  });

  const ParamZ = z.object({
    salarioMinimo: z.number().positive(), sfsEmpleado: z.number().min(0).max(0.2), afpEmpleado: z.number().min(0).max(0.2), sfsEmpleador: z.number().min(0).max(0.2),
    afpEmpleador: z.number().min(0).max(0.2), srlEmpleador: z.number().min(0).max(0.05), infotep: z.number().min(0).max(0.05),
    topeSfs: z.number().int().min(1).max(50), topeAfp: z.number().int().min(1).max(50), topeSrl: z.number().int().min(1).max(50),
    escalaIsr: z.array(z.object({ desde: z.number().positive(), cuota: z.number().min(0), tasa: z.number().min(0).max(0.5) })).min(1).max(10),
  });
  app.put("/central/nomina/parametros/:anio", async (req) => {
    const { anio } = z.object({ anio: z.coerce.number().int().min(2000).max(2100) }).parse(req.params);
    const b = ParamZ.parse(req.body);
    const escala = [...b.escalaIsr].sort((x, y) => x.desde - y.desde);
    await pool.query(
      `INSERT INTO nomina_parametros (empresa_id, anio, salario_minimo, sfs_empleado, afp_empleado, sfs_empleador, afp_empleador, srl_empleador, infotep, tope_sfs, tope_afp, tope_srl, escala_isr)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (empresa_id, anio) DO UPDATE SET salario_minimo = EXCLUDED.salario_minimo, sfs_empleado = EXCLUDED.sfs_empleado, afp_empleado = EXCLUDED.afp_empleado,
         sfs_empleador = EXCLUDED.sfs_empleador, afp_empleador = EXCLUDED.afp_empleador, srl_empleador = EXCLUDED.srl_empleador, infotep = EXCLUDED.infotep,
         tope_sfs = EXCLUDED.tope_sfs, tope_afp = EXCLUDED.tope_afp, tope_srl = EXCLUDED.tope_srl, escala_isr = EXCLUDED.escala_isr, actualizado_en = now()`,
      [empresaDe(req), anio, b.salarioMinimo, b.sfsEmpleado, b.afpEmpleado, b.sfsEmpleador, b.afpEmpleador, b.srlEmpleador, b.infotep, b.topeSfs, b.topeAfp, b.topeSrl, JSON.stringify(escala)]);
    return { ok: true };
  });

  /** Volver a los parámetros del sistema para ese año */
  app.delete("/central/nomina/parametros/:anio", async (req) => {
    const { anio } = z.object({ anio: z.coerce.number().int().min(2000).max(2100) }).parse(req.params);
    await pool.query("DELETE FROM nomina_parametros WHERE empresa_id = $1 AND anio = $2", [empresaDe(req), anio]);
    return { ok: true };
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { Decimal } from "decimal.js";
import { pool, ErrorNegocio } from "../db.js";
import { NCF_VALIDO, archivo, linea606, linea607, linea608, nombreArchivo, soloDigitos } from "../formatos-dgii.js";

/**
 * Fiscal › Formatos 606, 607 y 608 (permiso «admin.fiscal»): lo del mes en pantalla, con avisos de lo que no se puede reportar,
 * y el archivo de texto para la Oficina Virtual de la DGII.
 *  · 606: compras con NCF del proveedor y gastos de caja chica y de las cajas con comprobante.
 *  · 607: facturas con comprobante (B01, B14, B15 y B16 siempre; B02 desde RD$250,000, salvo que se pidan todas; e-CF solo si se piden) y notas de
 *    crédito electrónicas. Las facturas de consumo menores van en el «Resumen general de facturas de consumo» de la Oficina Virtual.
 *  · 608: facturas serie B anuladas completas en el mes.
 */
const uuid = z.string().uuid();
const periodoZ = z.string().regex(/^\d{4}(0[1-9]|1[0-2])$/, "Período inválido (AAAAMM)");
const TOPE_CONSUMO = new Decimal(250000);
const rangoDe = (periodo: string) => {
  const y = Number(periodo.slice(0, 4)), mm = Number(periodo.slice(4));
  const desde = `${periodo.slice(0, 4)}-${periodo.slice(4)}-01`;
  const hasta = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
  return { desde, hasta };
};
const enMes = (col: string) => `(${col} AT TIME ZONE 'America/Santo_Domingo')::date BETWEEN $2 AND $3`;

export async function rutasCentralDgii(app: FastifyInstance) {
  const empresaDe = (req: { headers: Record<string, unknown> }) => uuid.parse(req.headers["x-empresa-id"]);
  const rncDe = async (empresaId: string) => {
    const e = (await pool.query<{ rnc: string }>("SELECT rnc FROM empresas WHERE id = $1", [empresaId])).rows[0];
    if (!e) throw new ErrorNegocio("Empresa no encontrada", 404);
    return soloDigitos(e.rnc);
  };

  app.get("/central/dgii/606", async (req) => {
    const { periodo } = z.object({ periodo: periodoZ }).parse(req.query);
    const empresaId = empresaDe(req), rnc = await rncDe(empresaId);
    const { desde, hasta } = rangoDe(periodo);
    const compras = (await pool.query<{ id: string; rnc: string | null; proveedor: string; ncf: string | null; fecha: string; condicion: string; total: string; itbis: string; isc: string;
      pendiente: string | null; ultimo_pago: string | null; factura: string | null }>(
      `SELECT c.id, p.rnc, p.nombre AS proveedor, c.ncf_proveedor AS ncf, to_char(c.fecha_factura,'YYYY-MM-DD') AS fecha, c.condicion, c.total::text, c.itbis::text, c.isc::text,
              r.pendiente::text, c.numero_factura AS factura,
              (SELECT to_char(max(pg.fecha),'YYYY-MM-DD') FROM cxp_aplicaciones a JOIN cxp_pagos pg ON pg.id = a.pago_id WHERE a.compra_id = c.id AND NOT pg.anulado) AS ultimo_pago
         FROM compras c JOIN sucursales s ON s.id = c.sucursal_id JOIN proveedores p ON p.id = c.proveedor_id LEFT JOIN rpt_cxp_facturas r ON r.compra_id = c.id
        WHERE s.empresa_id = $1 AND c.fecha_factura BETWEEN $2 AND $3 ORDER BY c.fecha_factura, p.nombre`, [empresaId, desde, hasta])).rows;
    const gastos = (await pool.query<{ id: string; rnc: string | null; beneficiario: string | null; ncf: string | null; fecha: string; monto: string; itbis: string; concepto: string | null; caja: string }>(
      `SELECT m.id, m.rnc_suplidor AS rnc, m.beneficiario, m.ncf, to_char(m.fecha,'YYYY-MM-DD') AS fecha, (-m.monto)::text AS monto, m.itbis::text, m.concepto, k.nombre AS caja
         FROM caja_chica_movimientos m JOIN cajas_chicas k ON k.id = m.caja_chica_id
        WHERE k.empresa_id = $1 AND m.tipo = 'GASTO' AND NOT m.anulado AND m.fecha BETWEEN $2 AND $3 AND COALESCE(m.ncf, '') <> '' ORDER BY m.fecha`, [empresaId, desde, hasta])).rows;
    const gastosCaja = (await pool.query<{ id: string; beneficiario: string | null; ncf: string; fecha: string; monto: string; concepto: string | null; sucursal: string }>(
      `SELECT m.id, m.beneficiario, m.comprobante AS ncf, to_char(m.creado_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD') AS fecha, m.monto::text, m.concepto, s.nombre AS sucursal
         FROM movimientos_caja m JOIN sucursales s ON s.id = m.sucursal_id
        WHERE s.empresa_id = $1 AND m.tipo = 'GASTO' AND ${enMes("m.creado_en")} AND COALESCE(m.comprobante, '') <> '' ORDER BY m.creado_en`, [empresaId, desde, hasta])).rows;

    type Fila = { origen: string; detalle: string; rnc: string; ncf: string; fecha: string; tipoBienes: string; bienes: string; servicios: string; itbis: string; formaPago: string; avisos: string[]; linea: string | null };
    const filas: Fila[] = [];
    const revisar = (rncX: string, ncf: string) => {
      const a: string[] = [];
      if (![9, 11].includes(rncX.length)) a.push("Falta el RNC o la cédula de quien emitió el comprobante");
      if (!NCF_VALIDO.test(ncf)) a.push("El NCF no tiene el formato de la DGII (B01… de 11 o E31… de 13)");
      return a;
    };
    for (const c of compras) {
      if (!c.ncf) { filas.push({ origen: "Compra", detalle: `${c.proveedor}${c.factura ? ` · factura ${c.factura}` : ""}`, rnc: soloDigitos(c.rnc), ncf: "", fecha: c.fecha, tipoBienes: "09",
        bienes: "0", servicios: "0", itbis: c.itbis, formaPago: "", avisos: ["La compra no tiene NCF del proveedor: no va en el 606"], linea: null }); continue; }
      const bienes = new Decimal(c.total).minus(c.itbis).minus(c.isc);
      const credito = c.condicion === "CREDITO";
      const pagada = credito && c.pendiente !== null && new Decimal(c.pendiente).lte(0);
      const formaPago = credito ? "04" : "01";
      const r = soloDigitos(c.rnc), avisos = revisar(r, c.ncf);
      filas.push({ origen: "Compra", detalle: `${c.proveedor}${c.factura ? ` · factura ${c.factura}` : ""}`, rnc: r, ncf: c.ncf, fecha: c.fecha, tipoBienes: "09",
        bienes: bienes.toFixed(2), servicios: "0.00", itbis: new Decimal(c.itbis).toFixed(2), formaPago, avisos,
        linea: avisos.length ? null : linea606({ rnc: r, tipoBienes: "09", ncf: c.ncf, fecha: c.fecha, fechaPago: credito ? (pagada ? c.ultimo_pago : null) : c.fecha,
          servicios: 0, bienes, itbis: c.itbis, isc: c.isc, formaPago }) });
    }
    for (const g of gastos) {
      const neto = new Decimal(g.monto).minus(g.itbis), r = soloDigitos(g.rnc), avisos = revisar(r, g.ncf ?? "");
      filas.push({ origen: "Caja chica", detalle: `${g.caja}: ${g.concepto ?? "gasto"}${g.beneficiario ? ` · ${g.beneficiario}` : ""}`, rnc: r, ncf: g.ncf ?? "", fecha: g.fecha, tipoBienes: "02",
        bienes: "0.00", servicios: neto.toFixed(2), itbis: new Decimal(g.itbis).toFixed(2), formaPago: "01", avisos,
        linea: avisos.length ? null : linea606({ rnc: r, tipoBienes: "02", ncf: g.ncf!, fecha: g.fecha, fechaPago: g.fecha, servicios: neto, bienes: 0, itbis: g.itbis, formaPago: "01" }) });
    }
    for (const g of gastosCaja) {
      // en la caja no se anota el RNC: si el beneficiario es un RNC o una cédula, se usa
      const r = [9, 11].includes(soloDigitos(g.beneficiario).length) ? soloDigitos(g.beneficiario) : "", avisos = revisar(r, g.ncf);
      if (!r) avisos.splice(0, 1, "En la caja no se anotó el RNC (escriba el RNC en «beneficiario» al registrar el gasto)");
      filas.push({ origen: "Gasto en caja", detalle: `${g.sucursal}: ${g.concepto ?? "gasto"}`, rnc: r, ncf: g.ncf, fecha: g.fecha, tipoBienes: "02",
        bienes: "0.00", servicios: new Decimal(g.monto).toFixed(2), itbis: "0.00", formaPago: "01", avisos,
        linea: avisos.length ? null : linea606({ rnc: r, tipoBienes: "02", ncf: g.ncf, fecha: g.fecha, fechaPago: g.fecha, servicios: g.monto, bienes: 0, itbis: 0, formaPago: "01" }) });
    }
    const vale = filas.filter((f) => f.linea);
    const suma = (k: "bienes" | "servicios" | "itbis") => vale.reduce((s, f) => s.plus(f[k]), new Decimal(0)).toFixed(2);
    return { periodo, rnc, filas: filas.map(({ linea: _l, ...f }) => ({ ...f, incluida: !!_l })),
      totales: { cantidad: vale.length, bienes: suma("bienes"), servicios: suma("servicios"), itbis: suma("itbis") },
      archivo: { nombre: nombreArchivo("606", rnc, periodo), contenido: archivo("606", rnc, periodo, vale.map((f) => f.linea!)) } };
  });

  app.get("/central/dgii/607", async (req) => {
    const q = z.object({ periodo: periodoZ, ecf: z.enum(["1"]).optional(), consumo: z.enum(["1"]).optional() }).parse(req.query);
    const empresaId = empresaDe(req), rnc = await rncDe(empresaId);
    const { desde, hasta } = rangoDe(q.periodo);
    const ventas = (await pool.query<{ id: string; tipo: string; documento: string | null; encf: string | null; fecha: string; total: string; itbis: string; isc: string;
      cliente: string | null; doc_cliente: string | null; origen_ncf: string | null; anulada: boolean; efectivo: string; transf: string; tarjeta: string; credito: string; otras: string }>(
      `SELECT v.id, v.tipo_documento AS tipo, v.numero_documento AS documento, e.encf, to_char(v.creado_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD') AS fecha,
              v.total::text, v.itbis::text, v.isc::text, cl.nombre AS cliente, cl.documento AS doc_cliente,
              (SELECT COALESCE(eo.encf, o.numero_documento) FROM ventas o LEFT JOIN ecf_documentos eo ON eo.venta_id = o.id WHERE o.id = v.venta_origen_id LIMIT 1) AS origen_ncf,
              EXISTS (SELECT 1 FROM ventas a WHERE a.venta_origen_id = v.id AND a.tipo_documento = 'ANU' AND a.total >= v.total AND ${enMes("a.creado_en")}) AS anulada,
              COALESCE(SUM(p.monto) FILTER (WHERE p.forma_pago = 'EFECTIVO'), 0)::text AS efectivo,
              COALESCE(SUM(p.monto) FILTER (WHERE p.forma_pago = 'TRANSFERENCIA'), 0)::text AS transf,
              COALESCE(SUM(p.monto) FILTER (WHERE p.forma_pago = 'TARJETA'), 0)::text AS tarjeta,
              COALESCE(SUM(p.monto) FILTER (WHERE p.forma_pago = 'CREDITO'), 0)::text AS credito,
              COALESCE(SUM(p.monto) FILTER (WHERE p.forma_pago NOT IN ('EFECTIVO','TRANSFERENCIA','TARJETA','CREDITO')), 0)::text AS otras
         FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id LEFT JOIN clientes cl ON cl.id = v.cliente_id
              LEFT JOIN LATERAL (SELECT encf FROM ecf_documentos WHERE venta_id = v.id AND encf IS NOT NULL ORDER BY creado_en DESC LIMIT 1) e ON TRUE
              LEFT JOIN venta_pagos p ON p.venta_id = v.id
        WHERE s.empresa_id = $1 AND ${enMes("v.creado_en")} AND v.tipo_documento IN ('B01','B02','B14','B15','B16','E31','E32','E34') AND v.total > 0
        GROUP BY v.id, e.encf, cl.nombre, cl.documento ORDER BY v.creado_en`, [empresaId, desde, hasta])).rows;
    type Fila = { tipo: string; ncf: string; ncfModificado: string | null; fecha: string; cliente: string | null; documento: string | null; monto: string; itbis: string; total: string;
      incluida: boolean; motivo: string | null; avisos: string[] };
    const filas: Fila[] = [], lineas: string[] = [];
    const resumen = { cantidad: 0, monto: new Decimal(0), itbis: new Decimal(0), isc: new Decimal(0), efectivo: new Decimal(0), transf: new Decimal(0), tarjeta: new Decimal(0), credito: new Decimal(0), otras: new Decimal(0) };
    for (const v of ventas) {
      const electronica = v.tipo.startsWith("E");
      const ncf = (electronica ? v.encf : v.documento) ?? "";
      const total = new Decimal(v.total), itbis = new Decimal(v.itbis), isc = new Decimal(v.isc), monto = total.minus(itbis).minus(isc);
      const pagado = [v.efectivo, v.transf, v.tarjeta, v.credito, v.otras].reduce((s, x) => s.plus(x), new Decimal(0));
      const credito = new Decimal(v.credito).plus(Decimal.max(0, total.minus(pagado))); // lo financiado sin pago anotado es venta a crédito
      const base = { tipo: v.tipo, ncf, ncfModificado: v.origen_ncf, fecha: v.fecha, cliente: v.cliente, documento: v.doc_cliente, monto: monto.toFixed(2), itbis: itbis.toFixed(2), total: total.toFixed(2) };
      let motivo: string | null = null;
      if (v.anulada) motivo = "Anulada completa en el mes: va en el 608";
      else if (electronica && !q.ecf) motivo = "e-CF: la DGII ya lo recibió (márquelo si su contador los quiere en el 607)";
      else if (v.tipo === "B02" && total.lt(TOPE_CONSUMO) && !q.consumo) motivo = "Consumo menor de RD$250,000: va en el resumen de facturas de consumo";
      if (v.tipo === "B02" && total.lt(TOPE_CONSUMO) && !v.anulada) {
        resumen.cantidad++; resumen.monto = resumen.monto.plus(monto); resumen.itbis = resumen.itbis.plus(itbis); resumen.isc = resumen.isc.plus(isc);
        resumen.efectivo = resumen.efectivo.plus(v.efectivo); resumen.transf = resumen.transf.plus(v.transf); resumen.tarjeta = resumen.tarjeta.plus(v.tarjeta);
        resumen.credito = resumen.credito.plus(credito); resumen.otras = resumen.otras.plus(v.otras);
      }
      const avisos: string[] = [];
      if (!motivo) {
        if (!NCF_VALIDO.test(ncf)) avisos.push("Sin número de comprobante válido");
        if (["B01", "B14", "B15", "E31"].includes(v.tipo) && ![9, 11].includes(soloDigitos(v.doc_cliente).length)) avisos.push("Crédito fiscal sin RNC o cédula del cliente");
        if (v.tipo === "E34" && !v.origen_ncf) avisos.push("Nota de crédito sin el comprobante que modifica");
      }
      const incluida = !motivo && !avisos.length;
      if (incluida) lineas.push(linea607({ documento: v.doc_cliente, ncf, ncfModificado: v.origen_ncf, tipoIngreso: "01", fecha: v.fecha, monto, itbis, isc,
        efectivo: v.efectivo, chequeTransferencia: v.transf, tarjeta: v.tarjeta, credito, otras: v.otras }));
      filas.push({ ...base, incluida, motivo, avisos });
    }
    const vale = filas.filter((f) => f.incluida);
    const s = (k: "monto" | "itbis") => vale.reduce((a, f) => a.plus(f[k]), new Decimal(0)).toFixed(2);
    const f2 = (d: Decimal) => d.toFixed(2);
    return { periodo: q.periodo, rnc, filas, totales: { cantidad: vale.length, monto: s("monto"), itbis: s("itbis") },
      resumenConsumo: { cantidad: resumen.cantidad, monto: f2(resumen.monto), itbis: f2(resumen.itbis), isc: f2(resumen.isc), efectivo: f2(resumen.efectivo), chequeTransferencia: f2(resumen.transf),
        tarjeta: f2(resumen.tarjeta), credito: f2(resumen.credito), otras: f2(resumen.otras) },
      archivo: { nombre: nombreArchivo("607", rnc, q.periodo), contenido: archivo("607", rnc, q.periodo, lineas) } };
  });

  app.get("/central/dgii/608", async (req) => {
    const { periodo } = z.object({ periodo: periodoZ }).parse(req.query);
    const empresaId = empresaDe(req), rnc = await rncDe(empresaId);
    const { desde, hasta } = rangoDe(periodo);
    const filas = (await pool.query<{ ncf: string | null; fecha: string; total: string; anulado: string; fecha_anulacion: string; motivo: string | null; cliente: string | null; completa: boolean }>(
      `SELECT o.numero_documento AS ncf, to_char(o.creado_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD') AS fecha, o.total::text, a.total::text AS anulado,
              to_char(a.creado_en AT TIME ZONE 'America/Santo_Domingo','YYYY-MM-DD') AS fecha_anulacion, a.motivo, cl.nombre AS cliente, a.total >= o.total AS completa
         FROM ventas a JOIN ventas o ON o.id = a.venta_origen_id JOIN sucursales s ON s.id = a.sucursal_id LEFT JOIN clientes cl ON cl.id = o.cliente_id
        WHERE s.empresa_id = $1 AND a.tipo_documento = 'ANU' AND o.tipo_documento IN ('B01','B02','B14','B15','B16') AND ${enMes("a.creado_en")} ORDER BY a.creado_en`, [empresaId, desde, hasta])).rows;
    const lineas: string[] = [];
    const salida = filas.map((f) => {
      const avisos: string[] = [];
      if (!f.completa) avisos.push("Devolución parcial: no es una anulación (la DGII pide una nota de crédito B04)");
      if (!NCF_VALIDO.test(f.ncf ?? "")) avisos.push("Sin NCF válido");
      // «Corrección de la información» si el motivo no dice otra cosa; devolución o cambio si lo menciona
      const t = /devoluci/i.test(f.motivo ?? "") ? "06" : /cambio/i.test(f.motivo ?? "") ? "05" : "04";
      if (!avisos.length) lineas.push(linea608({ ncf: f.ncf!, fecha: f.fecha, tipoAnulacion: t }));
      return { ncf: f.ncf, fecha: f.fecha, fechaAnulacion: f.fecha_anulacion, cliente: f.cliente, total: f.total, motivo: f.motivo, tipoAnulacion: t, incluida: !avisos.length, avisos };
    });
    return { periodo, rnc, filas: salida, totales: { cantidad: lineas.length },
      archivo: { nombre: nombreArchivo("608", rnc, periodo), contenido: archivo("608", rnc, periodo, lineas) } };
  });
}

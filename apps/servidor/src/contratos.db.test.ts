import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";

/**
 * Contratos de financiamiento de punta a punta, contra PostgreSQL de verdad (en CI corre después de aplicar las migraciones):
 * venta a plazos desde la administración → contrato → abono → abono a capital → saldar → otra venta → refinanciar.
 * Usa los datos de demostración (semilla) y las rutas reales con una sesión de administrador.
 * Sin PRUEBAS_DB=1 se salta (las pruebas de siempre no necesitan base).
 */
const conBase = process.env.PRUEBAS_DB === "1";

describe.skipIf(!conBase)("contratos de financiamiento (con base de datos)", () => {
  let app: FastifyInstance;
  let token = "";
  let D: typeof import("./semilla.js").DEMO;
  let q: <T = Record<string, unknown>>(sql: string, p?: unknown[]) => Promise<T[]>;
  let sofa = "", plan6 = "", plan3 = "", quincenas = "";
  const cliente = () => D.clienteFiado;

  const pedir = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: unknown) => {
    const r = await app.inject({ method, url, payload: payload as object | undefined, headers: { authorization: `Bearer ${token}` } });
    let cuerpo: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    try { cuerpo = r.json(); } catch { cuerpo = r.body; }
    return { estado: r.statusCode, cuerpo };
  };
  const ok = (r: { estado: number; cuerpo: unknown }) => {
    if (r.estado >= 300) throw new Error(`HTTP ${r.estado}: ${JSON.stringify(r.cuerpo)}`);
    return r.cuerpo as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const centavos = (v: unknown) => Math.round(Number(v) * 100);
  const saldoCliente = async () => (await q<{ s: string }>("SELECT COALESCE(SUM(monto),0)::text AS s FROM cxc_movimientos WHERE cliente_id = $1", [cliente()]))[0]!.s;
  const contratos = async () => ok(await pedir("GET", `/central/cxc/${cliente()}/planes`)) as {
    id: string; contrato: string; estado: string; capital: string; total: string; pendiente: string; cuotas: number; ventaId: string | null;
    calendario: { numero: number; monto: string; estado: string; pendiente: string }[]; refinanciadoEn?: string | null;
  }[];

  /** Vende un sofá a plazos desde la administración (modo «una sola persona»): la caja cobra la inicial y lo demás queda en el contrato */
  const venderAPlazos = async (planId: string, inicial: string, cantidad = "1", presentacionId = sofa) => {
    const items = [{ presentacionId, cantidad }];
    const cot = ok(await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, clienteId: cliente(), items }));
    const r = ok(await pedir("POST", "/central/facturas", {
      cajaId: D.caja1, clienteId: cliente(), tipoDocumento: "E32", items,
      pagos: [{ formaPago: "EFECTIVO", monto: inicial }],
      // La cédula de la demostración es inventada (no pasa la validación): el administrador aprueba la excepción con su motivo
      financiamiento: { planId, inicial, garante: { nombre: "Pedro Garante", documento: "00100000009" }, motivoExcepcion: "Cliente conocido de la tienda" },
    }));
    return { ventaId: r.id as string, total: cot.total as string };
  };

  beforeAll(async () => {
    const s = await import("./semilla.js");
    D = s.DEMO;
    await s.semilla();
    const { pool } = await import("./db.js");
    q = async (sql, p) => (await pool.query(sql, p as unknown[])).rows as never;
    sofa = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'SAL001'", [D.empresa]))[0]!.id;
    const planes = await q<{ id: string; nombre: string }>("SELECT id, nombre FROM cxc_planes_catalogo WHERE empresa_id = $1", [D.empresa]);
    plan6 = planes.find((p) => p.nombre === "6 meses")!.id;
    plan3 = planes.find((p) => p.nombre === "3 meses")!.id;
    quincenas = planes.find((p) => p.nombre === "12 quincenas")!.id;
    // La persona que factura y cobra tiene su turno abierto en la Caja 1
    await q(`INSERT INTO turnos (id, sucursal_id, caja_id, usuario_id, abierto_en, fondo_inicial)
             SELECT gen_random_uuid(), $1, $2, $3, now(), 0 WHERE NOT EXISTS (SELECT 1 FROM turnos WHERE caja_id = $2 AND estado = 'ABIERTO')`, [D.sucursal, D.caja1, D.admin]);
    const { crearApp } = await import("./aplicacion.js");
    const { crearToken } = await import("./sesion.js");
    app = await crearApp();
    await app.ready();
    token = crearToken({ t: "admin", u: D.admin, e: D.empresa, n: "Administrador", p: ["*"] }, 1);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    const { pool } = await import("./db.js");
    await pool.end().catch(() => undefined);
  });

  let venta1 = "";
  let totalContrato = 0, cuota = 0;

  it("la venta a plazos crea el contrato con su número, sus cuotas y el interés en la factura", async () => {
    const v = await venderAPlazos(plan6, "10000.00");
    venta1 = v.ventaId;
    const cs = await contratos();
    expect(cs).toHaveLength(1);
    const c = cs[0]!;
    expect(c.estado).toBe("ACTIVO");
    expect(c.contrato).toMatch(/^CON-\d{4}$/);
    expect(c.ventaId).toBe(venta1);
    expect(c.calendario).toHaveLength(6);
    const financiado = centavos(v.total) - 1_000_000;
    totalContrato = centavos(c.total);
    expect(totalContrato).toBe(financiado + Math.round(financiado * 0.12)); // 12 % fijo sobre lo financiado
    expect(centavos(c.pendiente)).toBe(totalContrato);
    expect(centavos(await saldoCliente())).toBe(totalContrato); // el cliente debe exactamente el contrato
    cuota = centavos(c.calendario[0]!.monto);
  });

  it("un abono a la factura paga la primera cuota", async () => {
    ok(await pedir("POST", `/central/cxc/${cliente()}/abonos`, { monto: (cuota / 100).toFixed(2), formaPago: "EFECTIVO", modo: "FACTURA", ventaId: venta1 }));
    const c = (await contratos())[0]!;
    expect(c.calendario[0]!.estado).toBe("PAGADA");
    expect(centavos(c.pendiente)).toBe(totalContrato - cuota);
  });

  it("el abono a capital deja la cuota fija y acorta el plazo (lo configurado por defecto)", async () => {
    const r = ok(await pedir("POST", `/central/cxc/${cliente()}/planes/${(await contratos())[0]!.id}/abono-capital`, { monto: "5000.00", formaPago: "EFECTIVO" }));
    expect(r.modo).toBe("PLAZO");
    const c = (await contratos())[0]!;
    expect(centavos(c.pendiente)).toBe(totalContrato - cuota - 500_000);
    expect(centavos(c.calendario[1]!.monto)).toBe(cuota); // la cuota siguiente no cambia
    expect(c.calendario.length).toBeLessThan(6); // terminó antes
    // lo que debe el contrato es lo que debe su factura
    const fac = (await q<{ p: string }>("SELECT pendiente::text AS p FROM rpt_cxc_facturas WHERE venta_id = $1", [venta1]))[0]!.p;
    expect(centavos(fac)).toBe(centavos(c.pendiente));
  });

  it("un abono a capital no se puede anular (ya cambió el calendario)", async () => {
    const m = (await q<{ id: string }>("SELECT id FROM cxc_movimientos WHERE venta_id = $1 AND tipo = 'ABONO' AND plan_id IS NOT NULL", [venta1]))[0]!;
    const r = await pedir("POST", `/central/cxc/${cliente()}/abonos/${m.id}/anular`, { motivo: "Prueba de anulación" });
    expect(r.estado).toBeGreaterThanOrEqual(400);
  });

  it("saldar cobra todas las cuotas que faltan, con su interés completo, y cierra el contrato", async () => {
    const c = (await contratos())[0]!;
    const s = ok(await pedir("GET", `/central/cxc/${cliente()}/planes/${c.id}/saldar`));
    expect(centavos(s.total)).toBe(centavos(c.pendiente));
    ok(await pedir("POST", `/central/cxc/${cliente()}/planes/${c.id}/saldar`, { monto: s.total, formaPago: "EFECTIVO" }));
    expect((await contratos())[0]!.estado).toBe("PAGADO");
    expect(centavos(await saldoCliente())).toBe(0);
  });

  it("el estado de cuenta del contrato lista sus pagos y cuadra con lo pagado", async () => {
    const c = (await contratos()).find((x) => x.ventaId === venta1)!;
    const e = ok(await pedir("GET", `/central/cxc/${cliente()}/planes/${c.id}/estado-cuenta`));
    expect(e.contrato).toBe(c.contrato);
    expect(e.pagos.length).toBe(3); // la cuota, el abono a capital y el saldo
    expect(e.pagos.reduce((a: number, g: { monto: string }) => a + centavos(g.monto), 0)).toBe(totalContrato);
    expect(centavos(e.pendiente)).toBe(0);
  });

  it("refinanciar pasa lo que se debe a un contrato nuevo y deja el anterior refinanciado", async () => {
    const v = await venderAPlazos(plan3, "8000.00");
    const antes = (await contratos()).find((x) => x.ventaId === v.ventaId)!;
    expect(antes.estado).toBe("ACTIVO");
    const debe = centavos(antes.pendiente);
    const r = ok(await pedir("POST", `/central/cxc/${cliente()}/planes`, { planId: quincenas, ventaIds: [v.ventaId] }));
    const cs = await contratos();
    const viejo = cs.find((x) => x.id === antes.id)!;
    const nuevo = cs.find((x) => x.id === r.id)!;
    expect(viejo.estado).toBe("REFINANCIADO");
    expect(viejo.refinanciadoEn).toBe(nuevo.contrato);
    expect(nuevo.estado).toBe("ACTIVO");
    expect(nuevo.calendario).toHaveLength(12);
    // se financia todo lo que se debía; el interés nuevo (10 %) se cobra solo sobre el capital (sin el interés que faltaba del contrato viejo)
    expect(centavos(nuevo.capital)).toBe(debe);
    expect(centavos(nuevo.total)).toBe(debe + Math.round(centavos(antes.capital) * 0.10));
    expect(centavos(nuevo.pendiente)).toBe(centavos(nuevo.total));
    expect(centavos(await saldoCliente())).toBe(centavos(nuevo.total));
  });

  it("el contrato legal y el pagaré salen llenos con los datos del contrato", async () => {
    const c = (await contratos()).find((x) => x.estado === "ACTIVO")!;
    const d = ok(await pedir("GET", `/central/cxc/${cliente()}/planes/${c.id}/documento`));
    expect(d.textoContrato).toContain(c.contrato);
    expect(d.textoContrato).toContain("Juan");
    expect(d.textoContrato).toContain("Sofá 3 plazas Lisboa"); // las piezas de sus facturas
    expect(d.textoContrato).toContain("________________"); // el contrato refinanciado no tiene garante: queda la raya para llenarlo a mano
    expect(d.textoPagare).toMatch(/PESOS DOMINICANOS CON \d{2}\/100/);
    expect(d.textoContrato + d.textoPagare).not.toContain("{{");
    // la empresa puede poner su propio texto
    ok(await pedir("PUT", "/central/cxc/config/contrato", { contrato: "Contrato {{contrato}} de {{cliente}} por RD$ {{total}}", pagare: null }));
    const d2 = ok(await pedir("GET", `/central/cxc/${cliente()}/planes/${c.id}/documento`));
    expect(d2.textoContrato.startsWith(`Contrato ${c.contrato} de `)).toBe(true);
  });

  it("la cartera de contratos cuadra con los contratos activos y espera cobrar todas sus cuotas", async () => {
    const activos = (await contratos()).filter((x) => x.estado === "ACTIVO");
    const k = ok(await pedir("GET", "/central/cxc/cartera-contratos"));
    expect(k.resumen.contratos).toBe(activos.length);
    const debe = activos.reduce((a, x) => a + centavos(x.pendiente), 0);
    expect(centavos(k.resumen.pendiente)).toBe(debe);
    expect(centavos(k.resumen.tramos.alDia.monto)).toBe(debe); // nada vencido todavía
    // lo que se espera cobrar (6 meses + lo de después) es todo lo que deben
    const esperado = k.meses.reduce((a: number, m: { monto: string }) => a + centavos(m.monto), 0) + centavos(k.masAdelante);
    expect(esperado).toBe(debe);
    expect(k.ultimos30.REFINANCIADO.contratos).toBe(1);
    expect(k.ultimos30.PAGADO.contratos).toBe(1);
  });

  it("si la empresa exige solicitud de crédito, no se vende a plazos hasta que el gerente la aprueba", async () => {
    ok(await pedir("PUT", "/central/cxc/config/solicitudes", { exigir: true, meses: 12 }));
    const sin = await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, clienteId: cliente(), items: [{ presentacionId: sofa, cantidad: "1" }] });
    expect(sin.estado).toBe(200);
    await expect(venderAPlazos(plan6, "10000.00")).rejects.toThrow(/solicitud de crédito/);
    const s = ok(await pedir("POST", "/central/ventas/solicitudes-credito", { clienteId: cliente(), limiteSolicitado: 90000, datos: {
      direccion: "C/ Primera 12", trabajo: { empresa: "Colmado La Fe", cargo: "Encargado" }, ingresos: 35000,
      referencias: [{ nombre: "María Pérez", telefono: "809-555-0199", relacion: "Hermana" }] }, cedula: { frente: "data:image/jpeg;base64,/9j/4AAQ" } }));
    const fotos = ok(await pedir("GET", `/central/cxc/solicitudes/${s.id}/cedula`));
    expect(fotos.frente).toBe("data:image/jpeg;base64,/9j/4AAQ");
    expect(fotos.dorso).toBeNull();
    await expect(venderAPlazos(plan6, "10000.00")).rejects.toThrow(/todavía no se ha aprobado/);
    const ev = ok(await pedir("GET", `/central/cxc/solicitudes/${s.id}/evaluacion`));
    expect(ev.evaluacion.criterios).toHaveLength(5);
    expect(ev.evaluacion.puntaje).toBe(ev.evaluacion.criterios.reduce((a: number, c: { puntos: number }) => a + c.puntos, 0));
    expect(ev.historial.tieneCedula).toBe(true);
    ok(await pedir("POST", `/central/cxc/solicitudes/${s.id}/revisar`, { aprobar: true, limite: 120000 }));
    const guardada = (await q<{ puntaje: number; e: { puntaje: number } }>("SELECT puntaje, evaluacion AS e FROM solicitudes_credito WHERE id = $1", [s.id]))[0]!;
    expect(guardada.puntaje).toBe(guardada.e.puntaje);
    const estado = ok(await pedir("GET", `/central/ventas/solicitudes-credito?clienteId=${cliente()}`));
    expect(estado.vigente).not.toBeNull();
    expect((await q<{ l: string }>("SELECT limite_credito::text AS l FROM clientes WHERE id = $1", [cliente()]))[0]!.l).toBe("120000.00");
    const v = await venderAPlazos(plan6, "10000.00");
    expect(v.ventaId).toBeTruthy();
    ok(await pedir("PUT", "/central/cxc/config/solicitudes", { exigir: false, meses: 12 }));
  });

  it("pedir revisión devuelve la solicitud al vendedor con su motivo, y deja enviar otra", async () => {
    const datos = { ingresos: 28000, gastos: 15000, tipoEmpleo: "INDEPENDIENTE", antiguedadMeses: 14, vivienda: "ALQUILADA",
      referencias: [{ nombre: "Pedro Gómez", telefono: "809-555-0177", relacion: "Vecino" }] };
    const s = ok(await pedir("POST", "/central/ventas/solicitudes-credito", { clienteId: cliente(), datos }));
    const sinMotivo = await pedir("POST", `/central/cxc/solicitudes/${s.id}/revisar`, { aprobar: false, revision: true });
    expect(sinMotivo.estado).toBe(400);
    ok(await pedir("POST", `/central/cxc/solicitudes/${s.id}/revisar`, { aprobar: false, revision: true, motivo: "Falta la carta de trabajo" }));
    const r = ok(await pedir("GET", `/central/ventas/solicitudes-credito?clienteId=${cliente()}`));
    expect(r.solicitudes[0].estado).toBe("REVISION");
    expect(r.solicitudes[0].motivo).toBe("Falta la carta de trabajo");
    expect(r.solicitudes[0].puntaje).toBeGreaterThan(0);
    const otra = ok(await pedir("POST", "/central/ventas/solicitudes-credito", { clienteId: cliente(), datos: { ...datos, documentos: { cartaTrabajo: true } } }));
    ok(await pedir("POST", `/central/cxc/solicitudes/${otra.id}/revisar`, { aprobar: false, motivo: "Prueba: se rechaza" }));
  });

  it("devolver una pieza financiada baja el contrato (lo devuelto y su interés) desde la última cuota", async () => {
    const v = await venderAPlazos(plan3, "20000.00", "2");
    const antes = (await contratos()).find((x) => x.ventaId === v.ventaId)!;
    const cuota1 = antes.calendario[0]!.monto;
    ok(await pedir("POST", `/central/facturas/${v.ventaId}/devolver`, { motivo: "El cliente devolvió un sofá por cambio de idea", lineas: [{ linea: 1, cantidad: "1" }] }));
    const despues = (await contratos()).find((x) => x.id === antes.id)!;
    expect(despues.estado).toBe("ACTIVO");
    expect(centavos(despues.pendiente)).toBeLessThan(centavos(antes.pendiente));
    expect(despues.calendario[0]!.monto).toBe(cuota1); // la cuota sigue igual
    // la factura y el contrato dicen lo mismo
    const fac = (await q<{ p: string }>("SELECT pendiente::text AS p FROM rpt_cxc_facturas WHERE venta_id = $1", [v.ventaId]))[0]!.p;
    expect(centavos(fac)).toBe(centavos(despues.pendiente));
    // se rebajó la mitad de lo financiado y la mitad de su interés (±1 centavo por redondeo)
    expect(Math.abs((centavos(antes.total) - centavos(despues.total)) - Math.round(centavos(antes.total) / 2))).toBeLessThanOrEqual(2);
  });

  it("anular una factura financiada cancela su contrato y quita el interés", async () => {
    const v = await venderAPlazos(plan3, "20000.00");
    const c = (await contratos()).find((x) => x.ventaId === v.ventaId)!;
    const debeAntes = centavos(await saldoCliente());
    ok(await pedir("POST", `/central/facturas/${v.ventaId}/anular`, { motivo: "Venta hecha por error, se anula completa" }));
    const d = (await contratos()).find((x) => x.id === c.id)!;
    expect(d.estado).toBe("CANCELADO");
    expect(centavos(await saldoCliente())).toBe(debeAntes - centavos(c.total)); // ni el capital ni el interés quedan debiéndose
  });

  it("una pieza de exhibición se vende a su precio especial y vuelve si se anula la venta", async () => {
    const prod = (await q<{ id: string }>("SELECT producto_id AS id FROM presentaciones WHERE id = $1", [sofa]))[0]!.id;
    const p = ok(await pedir("POST", "/central/precios/exhibicion", { sucursalId: D.sucursal, productoId: prod, condicion: "DETALLE", nota: "Rayón en el brazo derecho", precio: 19995, cantidad: 1 }));
    const items = [{ presentacionId: sofa, cantidad: "1", exhibicionId: p.id }];
    const cot = ok(await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, items }));
    expect(centavos(cot.lineas[0].precio)).toBe(1_999_500);
    // la pantalla de venta recibe la existencia de la sucursal y la lista de precios con que se vende
    expect(typeof cot.existencias[sofa]).toBe("string");
    expect(cot.listaPrecio?.nombre).toBeTruthy();
    const v = ok(await pedir("POST", "/central/facturas", { cajaId: D.caja1, tipoDocumento: "E32", items, pagos: [{ formaPago: "EFECTIVO", monto: cot.total }] }));
    const linea = (await q<{ e: string }>("SELECT pieza_exhibicion_id::text AS e FROM venta_items WHERE venta_id = $1", [v.id]))[0]!;
    expect(linea.e).toBe(p.id);
    const tras = (await q<{ d: string; a: boolean }>("SELECT disponible::text AS d, activo AS a FROM piezas_exhibicion WHERE id = $1", [p.id]))[0]!;
    expect(Number(tras.d)).toBe(0);
    expect(tras.a).toBe(false);
    // otra venta de la misma pieza ya no pasa
    expect((await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, items })).estado).toBeGreaterThanOrEqual(400);
    ok(await pedir("POST", `/central/facturas/${v.id}/anular`, { motivo: "Cliente se arrepintió de la compra" }));
    const vuelve = (await q<{ d: string; a: boolean }>("SELECT disponible::text AS d, activo AS a FROM piezas_exhibicion WHERE id = $1", [p.id]))[0]!;
    expect(Number(vuelve.d)).toBe(1);
    expect(vuelve.a).toBe(true);
  });

  it("el reporte por vendedor separa contado y contrato, resta lo devuelto y cuenta su cartera", async () => {
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const r = ok(await pedir("GET", `/central/estadisticas/vendedores?desde=${hoy}&hasta=${hoy}`));
    const yo = r.vendedores.find((x: { vendedorId: string }) => x.vendedorId === D.admin);
    expect(yo).toBeTruthy();
    expect(centavos(yo.contrato)).toBeGreaterThan(0); // las ventas a plazos de estas pruebas
    expect(centavos(yo.contado)).toBeGreaterThan(0); // la pieza de exhibición (aunque luego se anuló)
    expect(centavos(yo.devuelto)).toBeGreaterThan(0); // la devolución y las anulaciones
    expect(centavos(yo.neto)).toBe(centavos(yo.contado) + centavos(yo.credito) + centavos(yo.contrato) - centavos(yo.devuelto));
    expect(yo.contratosNuevos).toBeGreaterThan(0);
    expect(yo.cartera.activos).toBe(yo.cartera.alDia + yo.cartera.atrasados);
    expect(yo.cartera.activos).toBeGreaterThan(0);
    expect((await pedir("GET", `/central/estadisticas/vendedores?desde=${hoy}&hasta=2020-01-01`)).estado).toBeGreaterThanOrEqual(400);
  });

  it("recuperar la mercancía: en cada acta se escoge si el cliente sigue debiendo el resto o si se cierra el contrato con pérdida", async () => {
    const acta = async (cierre: "SIGUE" | "RECUPERADO") => {
      const v = await venderAPlazos(plan3, "20000.00");
      const c = (await contratos()).find((x) => x.ventaId === v.ventaId)!;
      const rec = ok(await pedir("GET", `/central/cxc/${cliente()}/recuperables?planId=${c.id}`));
      expect(rec.deuda).toBe(c.pendiente);
      expect(rec.lineas.length).toBeGreaterThan(0);
      const a = ok(await pedir("POST", `/central/cxc/${cliente()}/recuperaciones`, { planId: c.id, motivo: "Atraso sin respuesta del cliente", cierre,
        items: [{ presentacionId: sofa, estadoFisico: "REGULAR", valoracion: "5000.00" }] }));
      return { c, a };
    };
    // 1) Sigue debiendo el resto con sus cuotas
    const s = await acta("SIGUE");
    const r1 = ok(await pedir("POST", `/central/cxc/recuperaciones/${s.a.id}/aplicar`, {}));
    expect(r1.contratoCerrado).toBe(false);
    const c1 = (await contratos()).find((x) => x.id === s.c.id)!;
    expect(c1.estado).toBe("ACTIVO");
    expect(centavos(c1.pendiente)).toBe(centavos(s.c.pendiente) - 500_000);
    expect(centavos(r1.restaContrato)).toBe(centavos(c1.pendiente));
    // 2) Se cierra el contrato: lo que falta se da por perdido y la factura queda en cero
    const k = await acta("RECUPERADO");
    const debeAntes = centavos(await saldoCliente());
    const r2 = ok(await pedir("POST", `/central/cxc/recuperaciones/${k.a.id}/aplicar`, {}));
    expect(r2.contratoCerrado).toBe(true);
    expect(centavos(r2.perdida)).toBe(centavos(k.c.pendiente) - 500_000);
    const c2 = (await contratos()).find((x) => x.id === k.c.id)!;
    expect(c2.estado).toBe("RECUPERADO");
    expect(centavos(await saldoCliente())).toBe(debeAntes - centavos(k.c.pendiente));
    const fac = (await q<{ p: string }>("SELECT pendiente::text AS p FROM rpt_cxc_facturas WHERE venta_id = $1", [k.c.ventaId]))[0]!.p;
    expect(centavos(fac)).toBe(0);
    // la mercancía entró al almacén «Recuperada» y el acta guarda su resultado
    const ent = (await q<{ n: string }>("SELECT COUNT(*)::text AS n FROM kardex_movimientos k JOIN almacenes al ON al.id = k.almacen_id WHERE k.documento_id = $1 AND al.nombre = 'Recuperada'", [k.a.id]))[0]!.n;
    expect(Number(ent)).toBe(1);
    const lista = ok(await pedir("GET", "/central/cxc/recuperaciones")) as { id: string; cierre: string; perdida: string; deudaContrato: string; porVender: number }[];
    const fila = lista.find((x) => x.id === k.a.id)!;
    expect(fila.cierre).toBe("RECUPERADO");
    expect(fila.deudaContrato).toBe(k.c.pendiente);
    expect(fila.porVender).toBe(1);
    // el reporte por vendedor lo cuenta como recuperado
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const rep = ok(await pedir("GET", `/central/estadisticas/vendedores?desde=${hoy}&hasta=${hoy}`));
    expect(rep.vendedores.find((x: { vendedorId: string }) => x.vendedorId === D.admin).cartera.recuperados).toBeGreaterThanOrEqual(1);
  });

  it("enviar a caja no escoge caja: todas las de la sucursal la ven y queda en la que la cobra", async () => {
    // La Caja 2 también tiene turno abierto
    await q(`INSERT INTO turnos (id, sucursal_id, caja_id, usuario_id, abierto_en, fondo_inicial)
             SELECT gen_random_uuid(), $1, $2, $3, now(), 0 WHERE NOT EXISTS (SELECT 1 FROM turnos WHERE caja_id = $2 AND estado = 'ABIERTO')`, [D.sucursal, D.caja2, D.admin]);
    // (los sofás ya se vendieron en las pruebas anteriores: se usa la mesa de centro)
    const mesa = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'SAL004'", [D.empresa]))[0]!.id;
    const items = [{ presentacionId: mesa, cantidad: "1" }];
    // con entrega a domicilio: se programa sola cuando la caja la cobra (la fecha no puede estar en el pasado)
    const manana = new Date(Date.now() - 4 * 3600e3 + 86400e3).toISOString().slice(0, 10);
    const entrega = { fechaProgramada: manana, franja: "TARDE", direccion: "Calle Inventada 12, Sector Prueba", instrucciones: "Segundo piso" };
    expect((await pedir("POST", "/central/por-cobrar", { cajaId: D.caja1, items, entrega: { ...entrega, fechaProgramada: "2020-01-01" } })).estado).toBeGreaterThanOrEqual(400);
    const env = ok(await pedir("POST", "/central/por-cobrar", { cajaId: D.caja1, items, entrega }));
    const ve = async (caja: string) => (ok(await pedir("GET", `/cajas/${caja}/por-cobrar`)) as { id: string }[]).some((x) => x.id === env.id);
    expect(await ve(D.caja1)).toBe(true);
    expect(await ve(D.caja2)).toBe(true);
    const det = ok(await pedir("GET", `/cajas/${D.caja2}/por-cobrar/${env.id}`));
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja2, n: "Administrador", p: ["*"] }, 1);
    const r = await app.inject({ method: "POST", url: `/cajas/${D.caja2}/por-cobrar/${env.id}/cobrar`, headers: { "x-sesion-caja": sesion },
      payload: { tipoDocumento: "E32", pagos: [{ formaPago: "EFECTIVO", monto: det.total }] } });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const f = (await q<{ caja: string; venta: string }>("SELECT caja_id::text AS caja, venta_id::text AS venta FROM ventas_por_cobrar WHERE id = $1", [env.id]))[0]!;
    expect(f.caja).toBe(D.caja2);
    const ent = (await q<{ franja: string; direccion: string; fecha: string; n: string }>(
      `SELECT e.franja, e.direccion, to_char(e.fecha_programada,'YYYY-MM-DD') AS fecha, (SELECT COUNT(*)::text FROM entrega_items i WHERE i.entrega_id = e.id) AS n
         FROM entregas e WHERE e.venta_id = $1`, [f.venta]));
    expect(ent).toHaveLength(1);
    expect(ent[0]).toMatchObject({ franja: "TARDE", direccion: entrega.direccion, fecha: manana, n: "1" });
    expect((await q<{ c: string }>("SELECT caja_id::text AS c FROM ventas WHERE id = $1", [f.venta]))[0]!.c).toBe(D.caja2);
    // ya cobrada, la otra caja no la ve ni la puede cobrar
    expect(await ve(D.caja1)).toBe(false);
  });

  it("el comprobante lo escoge quien arma la venta: la caja solo cobra", async () => {
    const mesa = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'SAL004'", [D.empresa]))[0]!.id;
    const items = [{ presentacionId: mesa, cantidad: "1" }];
    // crédito fiscal sin cliente: no se puede enviar
    expect((await pedir("POST", "/central/por-cobrar", { cajaId: D.caja1, items, tipoDocumento: "E31" })).estado).toBeGreaterThanOrEqual(400);
    const env = ok(await pedir("POST", "/central/por-cobrar", { cajaId: D.caja1, items, tipoDocumento: "E32" }));
    expect((await q<{ t: string }>("SELECT tipo_documento AS t FROM ventas_por_cobrar WHERE id = $1", [env.id]))[0]!.t).toBe("E32");
    const det = ok(await pedir("GET", `/cajas/${D.caja1}/por-cobrar/${env.id}`));
    expect(det.tipoDocumento).toBe("E32");
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja1, n: "Administrador", p: ["*"] }, 1);
    const cobrar = (payload: object) => app.inject({ method: "POST", url: `/cajas/${D.caja1}/por-cobrar/${env.id}/cobrar`, headers: { "x-sesion-caja": sesion }, payload });
    // la caja no lo cambia
    expect((await cobrar({ tipoDocumento: "B02", pagos: [{ formaPago: "EFECTIVO", monto: det.total }] })).statusCode).toBe(409);
    const r = await cobrar({ pagos: [{ formaPago: "EFECTIVO", monto: det.total }] });
    expect(r.statusCode, r.body).toBeLessThan(300);
    const v = (await q<{ t: string }>("SELECT v.tipo_documento AS t FROM ventas v JOIN ventas_por_cobrar f ON f.venta_id = v.id WHERE f.id = $1", [env.id]))[0]!;
    expect(v.t).toBe("E32");
  });

  it("la pantalla de facturar cobra aquí aunque la empresa no tenga el modo «una sola persona»", async () => {
    await q("UPDATE empresas SET una_sola_persona = false WHERE id = $1", [D.empresa]);
    try {
      const turno = ok(await pedir("GET", "/central/mi-turno"));
      expect(turno.cajas.some((c: { cajaId: string; turno: { esMio: boolean } | null }) => c.cajaId === D.caja1 && c.turno?.esMio)).toBe(true);
      // (los sofás ya se vendieron en las pruebas anteriores: se usa el colchón)
      const colchon = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'COL001'", [D.empresa]))[0]!.id;
      const v = await venderAPlazos(plan3, "15000.00", "1", colchon); // cobra la inicial aquí y deja el contrato
      expect(v.ventaId).toBeTruthy();
    } finally {
      await q("UPDATE empresas SET una_sola_persona = true WHERE id = $1", [D.empresa]);
    }
  });

  it("el estado de cuenta del contrato se arma para el correo (y sin correo configurado lo dice)", async () => {
    const c = (await contratos()).find((x) => x.estado === "ACTIVO")!;
    const d = ok(await pedir("GET", `/central/cxc/${cliente()}/planes/${c.id}/estado-cuenta`));
    const { correoEstadoContrato } = await import("./correo/plantillas.js");
    const m = correoEstadoContrato({ empresa: "Mueblería de prueba", color: "#1559b5", logo: null }, d);
    expect(m.asunto).toContain(d.contrato);
    expect(m.html).toContain("Le falta por pagar");
    expect(m.texto).toContain(`Cuota 1 ·`);
    const r = await pedir("POST", `/central/cxc/${cliente()}/planes/${c.id}/estado-cuenta/correo`, { para: "cliente.prueba@ejemplo.com" });
    expect(r.estado).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(r.cuerpo)).toMatch(/Correo y envíos|correo/);
  });

  it("el resumen comercial mide el período contra el anterior, y el comparador da precio de contado y planes", async () => {
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    const r = ok(await pedir("GET", `/central/estadisticas/comercial?desde=${hoy.slice(0, 8)}01&hasta=${hoy}`));
    expect(r.ventas.facturas).toBeGreaterThan(0);
    expect(r.contratos.nuevos).toBeGreaterThan(0);
    expect(r.solicitudes.recibidas).toBeGreaterThanOrEqual(r.solicitudes.aprobadas);
    expect(r.anterior.hasta < r.desde).toBe(true);
    const mal = await pedir("GET", `/central/estadisticas/comercial?desde=${hoy}&hasta=2020-01-01`);
    expect(mal.estado).toBe(400);
    const c = ok(await pedir("GET", `/central/ventas/comparador?sucursalId=${D.sucursal}&q=SAL`));
    expect(c.productos.length).toBeGreaterThan(0);
    expect(Number(c.productos[0].precio)).toBeGreaterThan(0);
    expect(c.planes.length).toBeGreaterThan(0);
  });

  it("cuentas por pagar: la compra a crédito queda pendiente, el pago se reparte de la más vieja a la más nueva y anularlo la devuelve", async () => {
    const pv = ok(await pedir("POST", "/central/proveedores", { nombre: "Proveedor de prueba CxP", rnc: null, telefono: null }));
    ok(await pedir("PUT", `/central/cxp/proveedores/${pv.id}/dias-credito`, { dias: 30 }));
    const compra = async (fecha: string, vence: string, costo: string) => ok(await pedir("POST", "/central/compras", {
      sucursalId: D.sucursal, proveedorId: pv.id, numeroFactura: `F-${fecha}`, fechaFactura: fecha, condicion: "CREDITO", venceEn: vence,
      items: [{ presentacionId: sofa, cantidad: "1", costoUnitario: costo }] }));
    const vieja = await compra("2026-01-05", "2026-02-04", "10000.00");
    const nueva = await compra("2026-02-10", "2099-03-12", "5000.00");
    const det = ok(await pedir("GET", `/central/cxp/proveedores/${pv.id}`));
    expect(det.proveedor.diasCredito).toBe(30);
    expect(det.pendientes.map((f: { compraId: string }) => f.compraId)).toEqual([vieja.id, nueva.id]);
    const totalVieja = Number(det.pendientes[0].pendiente);
    expect(det.pendientes[0].diasAtraso).toBeGreaterThan(0);
    const resumen = ok(await pedir("GET", "/central/cxp"));
    expect(resumen.proveedores.some((p: { proveedorId: string }) => p.proveedorId === pv.id)).toBe(true);
    expect(Number(resumen.totales.vencido)).toBeGreaterThanOrEqual(totalVieja);
    // sin referencia no se acepta una transferencia; tampoco pagar más de lo que se debe
    expect((await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "TRANSFERENCIA", monto: "100.00" })).estado).toBe(400);
    expect((await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "EFECTIVO", monto: "999999.00" })).estado).toBe(400);
    const abono = (totalVieja + 1000).toFixed(2);
    const p1 = ok(await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "CHEQUE", referencia: "000123", monto: abono }));
    expect(p1.aplicaciones).toEqual([{ compraId: vieja.id, monto: totalVieja.toFixed(2) }, { compraId: nueva.id, monto: "1000.00" }]);
    const p2 = ok(await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "EFECTIVO", aplicaciones: [{ compraId: nueva.id, monto: "500.00" }] }));
    expect(p2.numero).toBe(p1.numero + 1);
    let d2 = ok(await pedir("GET", `/central/cxp/proveedores/${pv.id}`));
    expect(d2.pendientes.map((f: { compraId: string }) => f.compraId)).toEqual([nueva.id]);
    expect(d2.pagadas.map((f: { compraId: string }) => f.compraId)).toContain(vieja.id);
    ok(await pedir("POST", `/central/cxp/pagos/${p1.id}/anular`, { motivo: "Cheque devuelto" }));
    d2 = ok(await pedir("GET", `/central/cxp/proveedores/${pv.id}`));
    expect(d2.pendientes.map((f: { compraId: string }) => f.compraId)).toEqual([vieja.id, nueva.id]);
    expect(d2.pagos.find((x: { id: string }) => x.id === p1.id).anulado).toBe(true);
    expect((await pedir("POST", `/central/cxp/pagos/${p1.id}/anular`, { motivo: "otra vez" })).estado).toBe(404);
  });

  it("bancos: saldo con movimientos, transferencia entre cuentas, pago a proveedor desde una cuenta y anulaciones", async () => {
    const op = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco de prueba", nombre: "Operaciones prueba", tipo: "CORRIENTE", saldoInicial: "100000.00", fechaSaldoInicial: "2026-01-01" }));
    const ah = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco de prueba", nombre: "Ahorros prueba", tipo: "AHORROS", saldoInicial: "0" }));
    expect((await pedir("POST", "/central/bancos/cuentas", { banco: "Otro", nombre: "operaciones PRUEBA" })).estado).toBe(400);
    const usd = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco de prueba", nombre: "Dólares prueba", moneda: "USD" }));
    const saldo = async (id: string) => Number((ok(await pedir("GET", "/central/bancos/cuentas")) as { id: string; saldo: string }[]).find((c) => c.id === id)!.saldo);
    ok(await pedir("POST", "/central/bancos/movimientos", { cuentaId: op.id, tipo: "DEPOSITO", monto: "25000.00", referencia: "DEP-1" }));
    ok(await pedir("POST", "/central/bancos/movimientos", { cuentaId: op.id, tipo: "CARGO", monto: "350.00", descripcion: "Comisión" }));
    expect((await pedir("POST", "/central/bancos/movimientos", { cuentaId: op.id, tipo: "AJUSTE", monto: "10.00" })).estado).toBe(400);
    expect(await saldo(op.id)).toBe(124650);
    const t = ok(await pedir("POST", "/central/bancos/transferencias", { desdeId: op.id, haciaId: ah.id, monto: "20000.00" }));
    expect(await saldo(op.id)).toBe(104650);
    expect(await saldo(ah.id)).toBe(20000);
    expect((await pedir("POST", "/central/bancos/transferencias", { desdeId: op.id, haciaId: usd.id, monto: "1.00" })).estado).toBe(400);
    const movs = ok(await pedir("GET", `/central/bancos/cuentas/${op.id}/movimientos?desde=2026-01-01`));
    expect(movs.saldoAntes).toBe("100000.00");
    expect(movs.saldoDespues).toBe("104650.00");
    const pata = movs.movimientos.find((m: { transferenciaId: string | null }) => m.transferenciaId === t.transferenciaId);
    ok(await pedir("POST", `/central/bancos/movimientos/${pata.id}/anular`, { motivo: "Prueba: se anula la transferencia" }));
    expect(await saldo(op.id)).toBe(124650);
    expect(await saldo(ah.id)).toBe(0);
    // pago a proveedor que sale de la cuenta, y al anularlo vuelve
    const pv = ok(await pedir("POST", "/central/proveedores", { nombre: "Proveedor de prueba bancos", rnc: null, telefono: null }));
    ok(await pedir("POST", "/central/compras", { sucursalId: D.sucursal, proveedorId: pv.id, numeroFactura: "B-1", fechaFactura: "2026-03-01", condicion: "CREDITO", venceEn: "2026-04-01",
      items: [{ presentacionId: sofa, cantidad: "1", costoUnitario: "1000.00" }] }));
    expect((await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "TRANSFERENCIA", referencia: "T-9", monto: "500.00", cuentaId: usd.id })).estado).toBe(400);
    const pago = ok(await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "TRANSFERENCIA", referencia: "T-9", monto: "500.00", cuentaId: op.id }));
    expect(await saldo(op.id)).toBe(124150);
    const m2 = ok(await pedir("GET", `/central/bancos/cuentas/${op.id}/movimientos?desde=2026-01-01`));
    const delPago = m2.movimientos.find((m: { cxpPagoId: string | null }) => m.cxpPagoId === pago.id);
    expect(delPago.tipo).toBe("PAGO_PROVEEDOR");
    expect((await pedir("POST", `/central/bancos/movimientos/${delPago.id}/anular`, { motivo: "no se puede aquí" })).estado).toBe(400);
    ok(await pedir("POST", `/central/cxp/pagos/${pago.id}/anular`, { motivo: "Prueba" }));
    expect(await saldo(op.id)).toBe(124650);
    // depósito de un cierre de caja hacia la cuenta (si en la base de prueba hay un turno cerrado)
    const turno = (await q<{ id: string }>("SELECT t.id FROM turnos t JOIN sucursales s ON s.id = t.sucursal_id WHERE s.empresa_id = $1 AND t.estado = 'CERRADO' LIMIT 1", [D.empresa]))[0];
    if (turno) {
      ok(await pedir("PUT", `/central/cierres/${turno.id}/deposito`, { monto: 3000, referencia: "DEP-C", cuentaId: op.id }));
      expect(await saldo(op.id)).toBe(127650);
      ok(await pedir("PUT", `/central/cierres/${turno.id}/deposito`, { monto: 2500, referencia: "DEP-C2", cuentaId: op.id }));
      expect(await saldo(op.id)).toBe(127150);
    }
  });

  it("catálogo de cuentas: se carga el de fábrica una vez, se agregan cuentas bajo un grupo y los usos se asignan con su regla", async () => {
    const lista = async () => ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string; codigo: string; detalle: boolean; uso: string | null; tipo: string; naturaleza: string }[];
    if (!(await lista()).length) ok(await pedir("POST", "/central/contabilidad/cuentas/fabrica", {}));
    expect((await pedir("POST", "/central/contabilidad/cuentas/fabrica", {})).estado).toBe(400);
    const de = async (cod: string) => (await lista()).find((c) => c.codigo === cod)!;
    expect((await de("1.1.01")).uso).toBe("CAJA");
    expect((await lista()).map((c) => c.codigo).indexOf("6.2.10")).toBeGreaterThan((await lista()).map((c) => c.codigo).indexOf("6.2.09"));
    // cuenta nueva bajo 1.1.03 Bancos: primero hay que volver de grupo a Bancos, que es de detalle y tiene uso
    expect((await pedir("POST", "/central/contabilidad/cuentas", { codigo: "1.1.03.01", nombre: "Banco prueba operaciones" })).estado).toBe(400);
    const bancos = await de("1.1.03");
    expect((await pedir("PUT", `/central/contabilidad/cuentas/${bancos.id}`, { nombre: "Bancos", naturaleza: "DEUDORA", detalle: false, activa: true })).estado).toBe(400);
    const nueva = ok(await pedir("POST", "/central/contabilidad/cuentas", { codigo: "1.1.99", nombre: "Banco prueba operaciones" }));
    expect((await de("1.1.99")).tipo).toBe("ACTIVO");
    expect((await pedir("POST", "/central/contabilidad/cuentas", { codigo: "1.1.99", nombre: "Repetida" })).estado).toBe(400);
    expect((await pedir("POST", "/central/contabilidad/cuentas", { codigo: "7.1", nombre: "Sin padre" })).estado).toBe(400);
    // usos: del tipo correcto, de detalle y uno por cuenta
    expect((await pedir("PUT", "/central/contabilidad/usos/VENTAS", { cuentaId: nueva.id })).estado).toBe(400);
    expect((await pedir("PUT", "/central/contabilidad/usos/BANCOS", { cuentaId: (await de("1.1")).id })).estado).toBe(400);
    expect((await pedir("PUT", "/central/contabilidad/usos/BANCOS", { cuentaId: (await de("1.1.01")).id })).estado).toBe(400);
    ok(await pedir("PUT", "/central/contabilidad/usos/BANCOS", { cuentaId: nueva.id }));
    expect((await de("1.1.03")).uso).toBeNull();
    const usos = ok(await pedir("GET", "/central/contabilidad/usos")) as { uso: string; cuenta: { codigo: string } | null }[];
    expect(usos.find((u) => u.uso === "BANCOS")!.cuenta!.codigo).toBe("1.1.99");
    expect((await pedir("DELETE", `/central/contabilidad/cuentas/${nueva.id}`)).estado).toBe(400);
    ok(await pedir("PUT", "/central/contabilidad/usos/BANCOS", { cuentaId: bancos.id }));
    ok(await pedir("DELETE", `/central/contabilidad/cuentas/${nueva.id}`));
    expect((await pedir("DELETE", `/central/contabilidad/cuentas/${(await de("1")).id}`)).estado).toBe(400);
  });

  it("asientos: el debe igual al haber, número consecutivo, corregir, anular y libro mayor con saldo según la naturaleza", async () => {
    let cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string; codigo: string }[];
    if (!cuentas.length) { ok(await pedir("POST", "/central/contabilidad/cuentas/fabrica", {})); cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")); }
    const k = (cod: string) => cuentas.find((c) => c.codigo === cod)!.id;
    // una cuenta solo para esta prueba (a la de Bancos le caen los asientos automáticos de otras pruebas)
    const bancos = ok(await pedir("POST", "/central/contabilidad/cuentas", { codigo: "1.1.98", nombre: "Banco prueba asientos" })).id as string;
    const alquiler = k("6.2.01"), capital = k("3.1");
    expect((await pedir("POST", "/central/contabilidad/asientos", { fecha: "2026-05-02", concepto: "No cuadra",
      lineas: [{ cuentaId: alquiler, debe: "100.00" }, { cuentaId: bancos, haber: "90.00" }] })).estado).toBe(400);
    expect((await pedir("POST", "/central/contabilidad/asientos", { fecha: "2026-05-02", concepto: "Cuenta de grupo",
      lineas: [{ cuentaId: k("6.2"), debe: "100.00" }, { cuentaId: bancos, haber: "100.00" }] })).estado).toBe(400);
    const a1 = ok(await pedir("POST", "/central/contabilidad/asientos", { fecha: "2026-05-01", concepto: "Aporte de capital",
      lineas: [{ cuentaId: bancos, debe: "50000.00" }, { cuentaId: capital, haber: "50000.00" }] }));
    const a2 = ok(await pedir("POST", "/central/contabilidad/asientos", { fecha: "2026-05-02", concepto: "Alquiler de mayo",
      lineas: [{ cuentaId: alquiler, debe: "25000.00", descripcion: "Local principal" }, { cuentaId: bancos, haber: "25000.00" }] }));
    expect(a2.numero).toBe(a1.numero + 1);
    const mayor = async (id: string) => ok(await pedir("GET", `/central/contabilidad/mayor?cuentaId=${id}&desde=2026-05-01&hasta=2026-05-31`));
    expect((await mayor(bancos)).saldoDespues).toBe("25000.00");
    expect((await mayor(capital)).saldoDespues).toBe("50000.00"); // acreedora: crece en el haber
    ok(await pedir("PUT", `/central/contabilidad/asientos/${a2.id}`, { fecha: "2026-05-02", concepto: "Alquiler de mayo (corregido)",
      lineas: [{ cuentaId: alquiler, debe: "24000.00" }, { cuentaId: bancos, haber: "24000.00" }] }));
    expect((await mayor(bancos)).saldoDespues).toBe("26000.00");
    const diario = ok(await pedir("GET", "/central/contabilidad/asientos?desde=2026-05-01&hasta=2026-05-31&buscar=alquiler"));
    expect(diario.asientos).toHaveLength(1);
    expect(diario.asientos[0].editado).toBe(true);
    expect(diario.asientos[0].lineas).toHaveLength(2);
    ok(await pedir("POST", `/central/contabilidad/asientos/${a2.id}/anular`, { motivo: "Prueba" }));
    expect((await mayor(bancos)).saldoDespues).toBe("50000.00");
    expect((await pedir("PUT", `/central/contabilidad/asientos/${a2.id}`, { fecha: "2026-05-02", concepto: "Anulado",
      lineas: [{ cuentaId: alquiler, debe: "1.00" }, { cuentaId: bancos, haber: "1.00" }] })).estado).toBe(400);
    expect((ok(await pedir("GET", `/central/contabilidad/asientos/${a2.id}`))).anulado).toBe(true);
    // una cuenta con asientos no se borra ni pasa a ser de grupo
    expect((await pedir("DELETE", `/central/contabilidad/cuentas/${alquiler}`)).estado).toBe(400);
    expect((await pedir("PUT", `/central/contabilidad/cuentas/${alquiler}`, { nombre: "Alquiler", naturaleza: "DEUDORA", detalle: false, activa: true })).estado).toBe(400);
  });

  it("conciliación bancaria: se marca lo que trae el estado, se cierra solo sin diferencia y lo conciliado ya no se anula", async () => {
    const cu = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco de prueba", nombre: "Conciliación prueba", saldoInicial: "10000.00", fechaSaldoInicial: "2026-01-01" }));
    const mov = async (tipo: string, monto: string, fecha: string, extra = {}) => ok(await pedir("POST", "/central/bancos/movimientos", { cuentaId: cu.id, tipo, monto, fecha, ...extra })).id as string;
    const dep1 = await mov("DEPOSITO", "5000.00", "2026-02-03");
    const ret1 = await mov("RETIRO", "1200.00", "2026-02-10");
    const dep2 = await mov("DEPOSITO", "800.00", "2026-02-27"); // el banco lo acredita en marzo: queda en tránsito
    await mov("DEPOSITO", "300.00", "2026-03-05"); // después del corte: no entra
    const estado = async () => ok(await pedir("GET", `/central/bancos/cuentas/${cu.id}/conciliacion`));
    expect((await estado()).abierta).toBeNull();
    expect((await pedir("POST", `/central/bancos/cuentas/${cu.id}/conciliacion`, { fechaCorte: "2099-01-01", saldoBanco: "0" })).estado).toBe(400);
    // estado del banco al 28/02: 10,000 + 5,000 − 1,200 − 150 de comisión = 13,650
    const c = ok(await pedir("POST", `/central/bancos/cuentas/${cu.id}/conciliacion`, { fechaCorte: "2026-02-28", saldoBanco: "13650.00" }));
    expect((await pedir("POST", `/central/bancos/cuentas/${cu.id}/conciliacion`, { fechaCorte: "2026-02-28", saldoBanco: "1" })).estado).toBe(400);
    let e = await estado();
    expect(e.abierta.movimientos).toHaveLength(3);
    expect(e.abierta.despuesDelCorte).toBe(1);
    expect(e.abierta.saldoLibros).toBe("14600.00");
    expect(e.abierta.diferencia).toBe("3650.00");
    ok(await pedir("POST", `/central/bancos/conciliaciones/${c.id}/marcar`, { ids: [dep1, ret1], marcado: true }));
    e = await estado();
    expect(e.abierta.diferencia).toBe("-150.00");
    expect((await pedir("POST", `/central/bancos/conciliaciones/${c.id}/cerrar`, {})).estado).toBe(400);
    // la comisión que solo aparece en el banco se anota desde la conciliación y queda marcada
    await mov("CARGO", "150.00", "2026-02-28", { descripcion: "Comisión de manejo", conciliacionId: c.id });
    e = await estado();
    expect(e.abierta.diferencia).toBe("0.00");
    expect(e.abierta.enTransito).toBe("800.00");
    expect(e.abierta.movimientos.find((m: { id: string }) => m.id === dep2).marcado).toBe(false);
    ok(await pedir("POST", `/central/bancos/conciliaciones/${c.id}/cerrar`, {}));
    e = await estado();
    expect(e.abierta).toBeNull();
    expect(e.ultimaCerrada.fechaCorte).toBe("2026-02-28");
    expect((await pedir("POST", `/central/bancos/movimientos/${dep1}/anular`, { motivo: "no se puede: conciliado" })).estado).toBe(400);
    expect((await pedir("PUT", `/central/bancos/cuentas/${cu.id}`, { banco: "Banco de prueba", nombre: "Conciliación prueba", saldoInicial: "9000.00" })).estado).toBe(400);
    const hist = ok(await pedir("GET", `/central/bancos/cuentas/${cu.id}/conciliaciones`));
    expect(hist[0].movimientos).toBe(3);
    // el corte siguiente tiene que ir después, y el depósito en tránsito sale en él
    expect((await pedir("POST", `/central/bancos/cuentas/${cu.id}/conciliacion`, { fechaCorte: "2026-02-15", saldoBanco: "0" })).estado).toBe(400);
    const c2 = ok(await pedir("POST", `/central/bancos/cuentas/${cu.id}/conciliacion`, { fechaCorte: "2026-03-31", saldoBanco: "14750.00" }));
    e = await estado();
    expect(e.abierta.movimientos.map((m: { id: string }) => m.id)).toContain(dep2);
    expect((await pedir("POST", `/central/bancos/conciliaciones/${hist[0].id}/reabrir`, {})).estado).toBe(400); // hay otra abierta
    ok(await pedir("POST", `/central/bancos/conciliaciones/${c2.id}/marcar`, { ids: e.abierta.movimientos.map((m: { id: string }) => m.id), marcado: true }));
    expect((await estado()).abierta.diferencia).toBe("0.00");
    ok(await pedir("POST", `/central/bancos/conciliaciones/${c2.id}/descartar`, {}));
    expect((await estado()).abierta).toBeNull();
    // reabrir la última cerrada devuelve sus movimientos a «sin conciliar»
    ok(await pedir("POST", `/central/bancos/conciliaciones/${hist[0].id}/reabrir`, {}));
    e = await estado();
    expect(e.abierta.id).toBe(hist[0].id);
    expect(e.abierta.diferencia).toBe("0.00");
    ok(await pedir("POST", `/central/bancos/conciliaciones/${c.id}/cerrar`, {}));
  });

  it("caja chica: fondo desde el banco, gastos hasta lo que hay, reposición, arqueo y anulaciones", async () => {
    const cta = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco de prueba", nombre: "Cuenta caja chica prueba", saldoInicial: "50000.00" }));
    const saldoBanco = async () => Number((ok(await pedir("GET", "/central/bancos/cuentas")) as { id: string; saldo: string }[]).find((c) => c.id === cta.id)!.saldo);
    const k = ok(await pedir("POST", "/central/bancos/caja-chica", { sucursalId: D.sucursal, nombre: "Caja chica prueba", fondo: "5000.00", cuentaId: cta.id }));
    expect(await saldoBanco()).toBe(45000);
    const caja = async () => {
      const c = (ok(await pedir("GET", "/central/caja-chica")).cajas as { id: string; saldo: string; porReponer: string }[]).find((x) => x.id === k.id)!;
      return { saldo: Number(c.saldo), porReponer: Number(c.porReponer) };
    };
    expect((await pedir("POST", `/central/caja-chica/${k.id}/gastos`, { monto: "6000.00", concepto: "Más de lo que hay" })).estado).toBe(400);
    expect((await pedir("POST", `/central/caja-chica/${k.id}/gastos`, { monto: "100.00", concepto: "Con NCF malo", ncf: "X123" })).estado).toBe(400);
    const g1 = ok(await pedir("POST", `/central/caja-chica/${k.id}/gastos`, { monto: "1200.00", concepto: "Gasolina del camión", categoria: "Combustible", ncf: "B0100000123", itbis: "183.05" }));
    ok(await pedir("POST", `/central/caja-chica/${k.id}/gastos`, { monto: "300.00", concepto: "Agua y café", categoria: "Alimentos" }));
    expect(await caja()).toMatchObject({ saldo: 3500, porReponer: 1500 });
    const rep = ok(await pedir("POST", `/central/bancos/caja-chica/${k.id}/reponer`, { cuentaId: cta.id, referencia: "CHK-77" }));
    expect(rep).toMatchObject({ gastos: 2, monto: "1500.00" });
    expect(await caja()).toMatchObject({ saldo: 5000, porReponer: 0 });
    expect(await saldoBanco()).toBe(43500);
    expect((await pedir("POST", `/central/caja-chica/movimientos/${g1.id}/anular`, { motivo: "ya repuesto" })).estado).toBe(400);
    expect((await pedir("POST", `/central/bancos/caja-chica/${k.id}/reponer`, {})).estado).toBe(400);
    // anular la reposición: los gastos vuelven a quedar por reponer y el banco recupera la salida
    ok(await pedir("POST", `/central/bancos/caja-chica/movimientos/${rep.id}/anular`, { motivo: "Cheque mal hecho" }));
    expect(await caja()).toMatchObject({ saldo: 3500, porReponer: 1500 });
    expect(await saldoBanco()).toBe(45000);
    // arqueo: si falta, pide la explicación y queda el ajuste
    expect((await pedir("POST", `/central/caja-chica/${k.id}/arqueo`, { contado: "3450.00" })).estado).toBe(400);
    expect(ok(await pedir("POST", `/central/caja-chica/${k.id}/arqueo`, { contado: "3450.00", nota: "Vuelto mal dado" }))).toMatchObject({ cuadra: false, diferencia: "-50.00" });
    expect(ok(await pedir("POST", `/central/caja-chica/${k.id}/arqueo`, { contado: "3450.00" }))).toMatchObject({ cuadra: true });
    const det = ok(await pedir("GET", `/central/caja-chica/${k.id}/movimientos?desde=2026-01-01`));
    expect(det.porCategoria.map((c: { categoria: string }) => c.categoria)).toEqual(["Combustible", "Alimentos"]);
    expect(det.saldoDespues).toBe("3450.00");
  });

  it("asientos automáticos: compra, pago, cargo del banco, transferencia, contrapartida y caja chica; anular la operación anula su asiento", async () => {
    let cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string; codigo: string }[];
    if (!cuentas.length) { ok(await pedir("POST", "/central/contabilidad/cuentas/fabrica", {})); cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")); }
    const k = (cod: string) => cuentas.find((c) => c.codigo === cod)!.id;
    type L = { codigo: string; debe: string; haber: string };
    type A = { origen: string; concepto: string; anulado: boolean; total: string; lineas: L[] };
    const diario = async (buscar: string) => ok(await pedir("GET", `/central/contabilidad/asientos?desde=2026-01-01&buscar=${encodeURIComponent(buscar)}&anulados=1`)).asientos as A[];
    const lado = (a: A, codigo: string) => a.lineas.filter((l) => l.codigo === codigo).map((l) => (Number(l.debe) ? `D${l.debe}` : `H${l.haber}`)).join(",");
    // compra a crédito: inventario + ITBIS contra proveedores
    const pv = ok(await pedir("POST", "/central/proveedores", { nombre: "Proveedor asientos auto", rnc: null, telefono: null }));
    ok(await pedir("POST", "/central/compras", { sucursalId: D.sucursal, proveedorId: pv.id, numeroFactura: "AA-1", fechaFactura: "2026-06-01", condicion: "CREDITO", venceEn: "2026-07-01",
      items: [{ presentacionId: sofa, cantidad: "1", costoUnitario: "1000.00" }] }));
    let a = await diario("Proveedor asientos auto");
    const compra = a.find((x) => x.origen === "COMPRA")!;
    expect(lado(compra, "2.1.01")).toBe(`H${compra.total}`);
    expect(lado(compra, "1.1.06")).toBe("D1000.00");
    // pago en efectivo: proveedores contra caja; al anularlo, su asiento se anula
    const pago = ok(await pedir("POST", "/central/cxp/pagos", { proveedorId: pv.id, forma: "EFECTIVO", monto: "300.00" }));
    a = await diario("Proveedor asientos auto");
    const asPago = a.find((x) => x.origen === "PAGO")!;
    expect([lado(asPago, "2.1.01"), lado(asPago, "1.1.01")]).toEqual(["D300.00", "H300.00"]);
    ok(await pedir("POST", `/central/cxp/pagos/${pago.id}/anular`, { motivo: "Prueba" }));
    expect((await diario("Proveedor asientos auto")).find((x) => x.origen === "PAGO")!.anulado).toBe(true);
    // bancos: una cuenta con su propia cuenta contable y otra que usa la de Bancos
    const propia = ok(await pedir("POST", "/central/contabilidad/cuentas", { codigo: "1.1.97", nombre: "BancoAuto contable" })).id as string;
    const ba = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "BancoAuto", nombre: "Operaciones", saldoInicial: "0", fechaSaldoInicial: "2026-01-01" }));
    const bb = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "BancoAuto", nombre: "Nómina", saldoInicial: "0", fechaSaldoInicial: "2026-01-01" }));
    ok(await pedir("PUT", `/central/contabilidad/bancos/${ba.id}`, { cuentaId: propia }));
    expect((await pedir("PUT", `/central/contabilidad/bancos/${bb.id}`, { cuentaId: k("6.2.01") })).estado).toBe(400); // un banco va a una cuenta de activo
    const cargo = ok(await pedir("POST", "/central/bancos/movimientos", { cuentaId: ba.id, tipo: "CARGO", monto: "50.00", descripcion: "Comisión" }));
    ok(await pedir("POST", "/central/bancos/transferencias", { desdeId: bb.id, haciaId: ba.id, monto: "1000.00" }));
    a = await diario("BancoAuto");
    const asCargo = a.find((x) => x.concepto.startsWith("Cargo"))!;
    expect([lado(asCargo, "6.3.01"), lado(asCargo, "1.1.97")]).toEqual(["D50.00", "H50.00"]);
    const asTr = a.find((x) => x.concepto.startsWith("Transferencia"))!;
    expect([lado(asTr, "1.1.97"), lado(asTr, "1.1.03")]).toEqual(["D1000.00", "H1000.00"]);
    // depósito a mano: sin contrapartida no se contabiliza; al ponérsela, sí
    const dep = ok(await pedir("POST", "/central/bancos/movimientos", { cuentaId: ba.id, tipo: "DEPOSITO", monto: "200.00", descripcion: "Aporte del dueño" }));
    let est = ok(await pedir("GET", "/central/contabilidad/automaticos"));
    expect(est.sinContrapartida.map((m: { id: string }) => m.id)).toContain(dep.id);
    expect(ok(await pedir("PUT", `/central/contabilidad/bancos/movimientos/${dep.id}`, { cuentaId: k("3.1") })).estado).toBe("creado");
    a = await diario("BancoAuto");
    expect(lado(a.find((x) => x.concepto.startsWith("Depósito"))!, "3.1")).toBe("H200.00");
    ok(await pedir("POST", `/central/bancos/movimientos/${cargo.id}/anular`, { motivo: "Prueba" }));
    expect((await diario("BancoAuto")).find((x) => x.concepto.startsWith("Cargo"))!.anulado).toBe(true);
    // caja chica en efectivo: fondo contra caja, gasto con ITBIS contra caja chica
    const kc = ok(await pedir("POST", "/central/bancos/caja-chica", { sucursalId: D.sucursal, nombre: "Caja chica asientos", fondo: "2000.00" }));
    ok(await pedir("POST", `/central/caja-chica/${kc.id}/gastos`, { monto: "118.00", itbis: "18.00", concepto: "Café para clientes" }));
    a = await diario("Caja chica asientos");
    expect([lado(a.find((x) => x.concepto.startsWith("Fondo"))!, "1.1.02"), lado(a.find((x) => x.concepto.startsWith("Fondo"))!, "1.1.01")]).toEqual(["D2000.00", "H2000.00"]);
    const gasto = a.find((x) => x.concepto.includes("Café"))!;
    expect([lado(gasto, "6.2.08"), lado(gasto, "1.1.07"), lado(gasto, "1.1.02")]).toEqual(["D100.00", "D18.00", "H118.00"]);
    // sin pendientes de lo que se hizo aquí, y generar no repite
    est = ok(await pedir("GET", "/central/contabilidad/automaticos?desde=2026-12-31"));
    const gen = ok(await pedir("POST", "/central/contabilidad/automaticos/generar", { desde: "2099-01-01" }));
    expect(gen.creados).toBe(0);
    expect(Object.values(est.pendientes).every((n) => typeof n === "number")).toBe(true);
  });

  it("roles de fábrica: se agregan una vez a la empresa que no los tiene, sin duplicar ni volver a crear uno borrado", async () => {
    const { asegurarRolesFabrica, ROLES_FABRICA } = await import("./roles-fabrica.js");
    const { pool } = await import("./db.js");
    await q("UPDATE empresas SET roles_fabrica = false WHERE id = $1", [D.empresa]);
    await asegurarRolesFabrica(pool);
    const nombres = async () => (await q<{ nombre: string }>("SELECT nombre FROM roles WHERE empresa_id = $1", [D.empresa])).map((r) => r.nombre);
    for (const r of ROLES_FABRICA) expect((await nombres()).filter((n) => n === r.nombre)).toHaveLength(1);
    await q("DELETE FROM roles WHERE empresa_id = $1 AND nombre = 'Cobrador' AND NOT EXISTS (SELECT 1 FROM usuarios u WHERE u.rol_id = roles.id)", [D.empresa]);
    await asegurarRolesFabrica(pool);
    expect(await nombres()).not.toContain("Cobrador");
  });

  it("empresa de prueba: se ve que existe (la semilla es la misma) y solo se crea en el servidor principal", async () => {
    const e = ok(await pedir("GET", "/central/empresa-prueba"));
    expect(e.existe).toBe(true);
    expect(e.activa).toBe(true);
    expect(e.acceso.usuario).toBe("admin");
    if (!e.permitida) expect((await pedir("POST", "/central/empresa-prueba", {})).estado).toBe(400);
  });

  it("el centro de cobranzas cuenta la cartera activa completa y arma la cola de lo vencido", async () => {
    const r = ok(await pedir("GET", "/central/cobranza/centro"));
    const activos = (await contratos()).filter((x) => x.estado === "ACTIVO");
    const enCartera = r.cartera.alDia.contratos + r.cartera.enGestion.contratos + r.cartera.vencida.contratos;
    expect(enCartera).toBeGreaterThanOrEqual(activos.length);
    expect(r.proximos).toHaveLength(4);
    expect(r.proximos[0].fecha).toBe(r.hoy);
    for (const f of r.cola) {
      expect(["ALTA", "MEDIA", "BAJA"]).toContain(f.prioridad);
      expect(f.estado === "VENCIDO" || f.promesa?.fecha === r.hoy).toBe(true);
    }
  });

  it("asientos de ventas y cobros: la factura a plazos, su interés por devengar, el cobro con su interés ganado y la nota de crédito", async () => {
    let cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string }[];
    if (!cuentas.length) { ok(await pedir("POST", "/central/contabilidad/cuentas/fabrica", {})); cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")); }
    // los usos que la empresa de prueba no tenía porque cargó el catálogo antes (el de incobrables es nuevo)
    const todas = ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string; codigo: string }[];
    const usos = ok(await pedir("GET", "/central/contabilidad/usos")) as { uso: string; cuenta: unknown }[];
    if (!usos.find((u) => u.uso === "INCOBRABLES")!.cuenta) ok(await pedir("PUT", "/central/contabilidad/usos/INCOBRABLES", { cuentaId: todas.find((c) => c.codigo === "6.4.02")!.id }));
    ok(await pedir("PUT", "/central/contabilidad/inicio", { desde: "2026-01-01" }));
    const gen = ok(await pedir("POST", "/central/contabilidad/automaticos/generar", {}));
    expect(gen.fallidos).toEqual([]);
    const est = ok(await pedir("GET", "/central/contabilidad/automaticos"));
    expect(est.inicio).toBe("2026-01-01");
    for (const o of ["VENTA", "CXC", "CAJA", "CIERRE"]) expect(est.pendientes[o], o).toBe(0);
    type L = { codigo: string; debe: string; haber: string };
    const asientoDe = async (origen: string, id: string) => {
      const a = (await q<{ id: string }>("SELECT id FROM cont_asientos WHERE origen = $1 AND origen_id = $2 AND NOT anulado", [origen, id]))[0];
      return a ? ok(await pedir("GET", `/central/contabilidad/asientos/${a.id}`)) as { concepto: string; lineas: L[] } : null;
    };
    const suma = (ls: L[], codigo: string, lado: "debe" | "haber") => ls.filter((l) => l.codigo === codigo).reduce((s, l) => s + centavos(l[lado]), 0);
    // la factura a plazos: la inicial a caja, lo financiado a cuentas por cobrar, contra ventas e ITBIS, y su costo
    const fv = (await asientoDe("VENTA", venta1))!;
    expect(fv.concepto).toMatch(/^Factura/);
    expect(suma(fv.lineas, "1.1.01", "debe")).toBe(1_000_000);
    expect(suma(fv.lineas, "1.1.04", "debe")).toBeGreaterThan(0);
    expect(suma(fv.lineas, "4.1", "haber")).toBeGreaterThan(0);
    expect(suma(fv.lineas, "5.1", "debe")).toBe(suma(fv.lineas, "1.1.06", "haber"));
    // el interés del contrato: a cuentas por cobrar contra intereses por devengar
    const im = (await q<{ id: string; monto: string }>("SELECT id, monto::text FROM cxc_movimientos WHERE venta_id = $1 AND notas LIKE 'Interés del plan%'", [venta1]))[0]!;
    const ai = (await asientoDe("CXC", im.id))!;
    expect([suma(ai.lineas, "1.1.04", "debe"), suma(ai.lineas, "2.1.06", "haber")]).toEqual([centavos(im.monto), centavos(im.monto)]);
    // el primer cobro de esa factura: caja contra cuentas por cobrar, y su parte de interés pasa a ganada
    const ab = (await q<{ id: string; monto: string }>("SELECT id, monto::text FROM cxc_movimientos WHERE venta_id = $1 AND tipo = 'ABONO' ORDER BY creado_en LIMIT 1", [venta1]))[0]!;
    const aa = (await asientoDe("CXC", ab.id))!;
    expect(suma(aa.lineas, "1.1.01", "debe")).toBe(-centavos(ab.monto));
    expect(suma(aa.lineas, "1.1.04", "haber")).toBe(-centavos(ab.monto));
    expect(suma(aa.lineas, "4.3", "haber")).toBeGreaterThan(0);
    expect(suma(aa.lineas, "2.1.06", "debe")).toBe(suma(aa.lineas, "4.3", "haber"));
    // una nota de crédito: devoluciones en ventas al debe
    const nc = (await q<{ id: string }>("SELECT v.id FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id WHERE s.empresa_id = $1 AND v.venta_origen_id IS NOT NULL AND v.total > 0 LIMIT 1", [D.empresa]))[0];
    if (nc) {
      const an = (await asientoDe("VENTA", nc.id))!;
      expect(an.concepto).toMatch(/^Nota de crédito/);
      expect(suma(an.lineas, "4.2", "debe")).toBeGreaterThan(0);
    }
    // lo que revierte una nota de crédito y los cargos de las facturas no llevan asiento propio
    const cargo = (await q<{ id: string }>("SELECT id FROM cxc_movimientos WHERE venta_id = $1 AND tipo = 'CARGO'", [venta1]))[0];
    if (cargo) expect(await asientoDe("CXC", cargo.id)).toBeNull();
  });

  it("estados financieros: la balanza cuadra, el balance cuadra con el resultado y el estado de resultados suma bien", async () => {
    const bz = ok(await pedir("GET", "/central/contabilidad/balanza?desde=2026-01-01&hasta=2099-12-31"));
    expect(bz.cuentas.length).toBeGreaterThan(0);
    expect(bz.totales.debe).toBe(bz.totales.haber);
    expect(bz.totales.saldoDeudor).toBe(bz.totales.saldoAcreedor);
    const er = ok(await pedir("GET", "/central/contabilidad/resultados?desde=2026-01-01&hasta=2099-12-31"));
    expect(centavos(er.utilidad)).toBe(centavos(er.ingresos) - centavos(er.costos) - centavos(er.gastos));
    expect(centavos(er.ingresos)).toBeGreaterThan(0);
    const bg = ok(await pedir("GET", "/central/contabilidad/balance?hasta=2099-12-31"));
    expect(bg.cuadra).toBe(true);
    expect(bg.activos).toBe(bg.pasivoYCapital);
    // el grupo de activos es la suma de sus cuentas de detalle
    const raiz = bg.cuentas.find((c: { nivel: number; tipo: string }) => c.nivel === 1 && c.tipo === "ACTIVO");
    expect(raiz.saldo).toBe(bg.activos);
  });

  it("formatos 606, 607 y 608: la compra con NCF va en el 606 con su línea; los archivos llevan su encabezado", async () => {
    const pv = ok(await pedir("POST", "/central/proveedores", { nombre: "Proveedor 606", rnc: "101010101", telefono: null }));
    ok(await pedir("POST", "/central/compras", { sucursalId: D.sucursal, proveedorId: pv.id, numeroFactura: "606-1", ncfProveedor: "B0100000606", fechaFactura: "2026-08-10",
      condicion: "CONTADO", items: [{ presentacionId: sofa, cantidad: "1", costoUnitario: "1000.00" }] }));
    const f6 = ok(await pedir("GET", "/central/dgii/606?periodo=202608"));
    const fila = f6.filas.find((x: { ncf: string }) => x.ncf === "B0100000606");
    expect(fila.incluida).toBe(true);
    expect(fila.tipoBienes).toBe("09");
    const lineas = f6.archivo.contenido.split("\r\n");
    expect(lineas[0]).toMatch(/^606\|\d{9,11}\|202608\|\d+$/);
    expect(lineas.find((l: string) => l.includes("B0100000606"))).toMatch(/^101010101\|1\|09\|B0100000606\|\|20260810\|20260810\|0\.00\|1000\.00\|1000\.00\|/);
    expect(f6.archivo.nombre).toMatch(/^DGII_F_606_\d+_202608\.TXT$/);
    expect((await pedir("GET", "/central/dgii/606?periodo=2026-08")).estado).toBe(400);
    const mes = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 7).replace("-", "");
    const f7 = ok(await pedir("GET", `/central/dgii/607?periodo=${mes}&ecf=1`));
    expect(f7.archivo.contenido.split("\r\n")[0]).toBe(`607|${f7.rnc}|${mes}|${f7.totales.cantidad}`);
    expect(f7.filas.length).toBeGreaterThan(0);
    const f8 = ok(await pedir("GET", `/central/dgii/608?periodo=${mes}`));
    expect(f8.archivo.contenido.startsWith(`608|${f8.rnc}|${mes}|`)).toBe(true);
  });

  it("empleados y parámetros de nómina: ficha, cédula única, salida, cálculo con los parámetros del sistema o los de la empresa", async () => {
    const datos = { nombres: "Ana", apellidos: "Prueba Nómina", cedula: "001-0000001-1", cargo: "Vendedora", fechaIngreso: "2026-01-15", salario: "50000.00",
      sucursalId: D.sucursal, frecuenciaPago: "QUINCENAL" };
    const e = ok(await pedir("POST", "/central/nomina/empleados", datos));
    expect(e.numero).toBeGreaterThan(0);
    expect((await pedir("POST", "/central/nomina/empleados", { ...datos, nombres: "Otra" })).estado).toBe(400);
    expect((await pedir("POST", "/central/nomina/empleados", { ...datos, cedula: "123" })).estado).toBe(400);
    ok(await pedir("PUT", `/central/nomina/empleados/${e.id}`, { ...datos, cargo: "Encargada de tienda", salario: "55000" }));
    const ficha = ok(await pedir("GET", `/central/nomina/empleados/${e.id}`));
    expect([ficha.cargo, ficha.salario, ficha.cedula, ficha.sucursal !== null]).toEqual(["Encargada de tienda", "55000.00", "00100000011", true]);
    expect(ok(await pedir("GET", `/central/nomina/empleados?buscar=${encodeURIComponent("prueba nómina")}`)).length).toBe(1);
    // cálculo con los valores del sistema (2026)
    let c = ok(await pedir("GET", "/central/nomina/calcular?salario=50000&frecuencia=MENSUAL&anio=2026"));
    expect([c.sfs, c.afp, c.isr, c.neto]).toEqual(["1520.00", "1435.00", "1854.00", "45191.00"]);
    // la empresa cambia los riesgos laborales para su clase de riesgo
    const par = ok(await pedir("GET", "/central/nomina/parametros?anio=2026"));
    expect(par.propios).toBe(false);
    const { anio: _a, propios: _p, ...valores } = par;
    ok(await pedir("PUT", "/central/nomina/parametros/2026", { ...valores, srlEmpleador: 0.012 }));
    c = ok(await pedir("GET", "/central/nomina/calcular?salario=50000&frecuencia=MENSUAL&anio=2026"));
    expect(c.srl).toBe("600.00");
    expect(ok(await pedir("GET", "/central/nomina/parametros?anio=2026")).propios).toBe(true);
    ok(await pedir("DELETE", "/central/nomina/parametros/2026"));
    expect(ok(await pedir("GET", "/central/nomina/calcular?salario=50000&anio=2026")).srl).toBe("550.00");
    // salida y reactivación
    expect((await pedir("POST", `/central/nomina/empleados/${e.id}/salida`, { fecha: "2025-12-01", motivo: "RENUNCIA" })).estado).toBe(400);
    ok(await pedir("POST", `/central/nomina/empleados/${e.id}/salida`, { fecha: "2026-11-30", motivo: "RENUNCIA", nota: "Se muda" }));
    expect(ok(await pedir("GET", `/central/nomina/empleados?buscar=${encodeURIComponent("prueba nómina")}`)).length).toBe(0);
    expect(ok(await pedir("GET", `/central/nomina/empleados?buscar=${encodeURIComponent("prueba nómina")}&todos=1`))[0].motivoSalida).toBe("RENUNCIA");
    ok(await pedir("POST", `/central/nomina/empleados/${e.id}/reactivar`, {}));
  });

  it("nómina: se crea con los días de cada uno, se ajusta, se aprueba, se paga desde el banco con su asiento y se anula", async () => {
    // las cuentas de la nómina en los asientos automáticos (el catálogo de la prueba se cargó antes de que existieran)
    const cuentas = ok(await pedir("GET", "/central/contabilidad/cuentas")) as { id: string; codigo: string }[];
    const k = (cod: string) => cuentas.find((c) => c.codigo === cod)!.id;
    const usos = ok(await pedir("GET", "/central/contabilidad/usos")) as { uso: string; cuenta: unknown }[];
    for (const [uso, cod] of [["SUELDOS", "6.1.01"], ["CARGAS_SOCIALES", "6.1.02"], ["COMISIONES_PERSONAL", "6.1.03"], ["TSS_POR_PAGAR", "2.1.05"], ["RETENCIONES_POR_PAGAR", "2.1.03"], ["PRESTAMOS_EMPLEADOS", "1.1.05"]] as const)
      if (!usos.find((u) => u.uso === uso)?.cuenta) ok(await pedir("PUT", `/central/contabilidad/usos/${uso}`, { cuentaId: k(cod) }));
    const luis = ok(await pedir("POST", "/central/nomina/empleados", { nombres: "Luis", apellidos: "Prueba Quincena", cedula: "00200000022", cargo: "Cobrador",
      fechaIngreso: "2026-11-10", salario: "40000", frecuenciaPago: "QUINCENAL" }));
    const n = ok(await pedir("POST", "/central/nomina/nominas", { frecuencia: "QUINCENAL", desde: "2026-11-01", hasta: "2026-11-15", fechaPago: "2026-11-15" }));
    expect(n.empleados).toBeGreaterThanOrEqual(2);
    expect((await pedir("POST", "/central/nomina/nominas", { frecuencia: "QUINCENAL", desde: "2026-11-10", hasta: "2026-11-20", fechaPago: "2026-11-20" })).estado).toBe(400);
    let d = ok(await pedir("GET", `/central/nomina/nominas/${n.id}`));
    let l = d.lineas.find((x: { empleadoId: string }) => x.empleadoId === luis.id);
    expect([l.dias, l.salario]).toEqual(["6.00", "8000.00"]); // entró el 10: 6 de 15 días
    ok(await pedir("PUT", `/central/nomina/nominas/${n.id}/lineas/${l.id}`, { dias: 6, comisiones: "2000", prestamos: "500" }));
    d = ok(await pedir("GET", `/central/nomina/nominas/${n.id}`));
    l = d.lineas.find((x: { empleadoId: string }) => x.empleadoId === luis.id);
    expect([l.bruto, l.sfs, l.afp, l.isr, l.neto]).toEqual(["10000.00", "304.00", "287.00", "0.00", "8909.00"]);
    expect((await pedir("PUT", `/central/nomina/nominas/${n.id}/lineas/${l.id}`, { dias: 6, prestamos: "50000" })).estado).toBe(400);
    ok(await pedir("POST", `/central/nomina/nominas/${n.id}/aprobar`, {}));
    expect((await pedir("PUT", `/central/nomina/nominas/${n.id}/lineas/${l.id}`, { dias: 5 })).estado).toBe(400);
    ok(await pedir("POST", `/central/nomina/nominas/${n.id}/reabrir`, {}));
    ok(await pedir("POST", `/central/nomina/nominas/${n.id}/aprobar`, {}));
    // se paga desde el banco: sale el neto total y se hace el asiento
    const banco = ok(await pedir("POST", "/central/bancos/cuentas", { banco: "Banco nómina", nombre: "Pago de nómina prueba", saldoInicial: "500000", fechaSaldoInicial: "2026-01-01" }));
    const pago = ok(await pedir("POST", `/central/nomina/nominas/${n.id}/pagar`, { cuentaId: banco.id }));
    expect(pago.neto).toBe(d.totales.neto);
    expect(pago.asiento).toBeGreaterThan(0);
    const movs = ok(await pedir("GET", `/central/bancos/cuentas/${banco.id}/movimientos?desde=2026-11-01&hasta=2026-11-30`));
    const salida = (movs.movimientos ?? movs).find((m: { tipo: string }) => m.tipo === "NOMINA");
    expect(salida.monto).toBe(`-${d.totales.neto}`);
    const as = (await q<{ id: string }>("SELECT id FROM cont_asientos WHERE origen = 'NOMINA' AND origen_id = $1 AND NOT anulado", [n.id]))[0]!;
    const a = ok(await pedir("GET", `/central/contabilidad/asientos/${as.id}`));
    const lado = (cod: string, x: "debe" | "haber") => a.lineas.filter((y: { codigo: string }) => y.codigo === cod).reduce((s: number, y: Record<string, string>) => s + centavos(y[x]), 0);
    expect(lado("6.1.03", "debe")).toBe(200_000);
    expect(lado("1.1.05", "haber")).toBe(50_000);
    expect(lado("2.1.03", "haber")).toBe(centavos(d.totales.isr));
    // anular la nómina pagada: se anulan su salida del banco y su asiento
    ok(await pedir("POST", `/central/nomina/nominas/${n.id}/anular`, { motivo: "Prueba" }));
    expect((await q("SELECT 1 FROM cont_asientos WHERE id = $1 AND anulado", [as.id])).length).toBe(1);
    expect((await q("SELECT 1 FROM bancos_movimientos WHERE nomina_id = $1 AND NOT anulado", [n.id])).length).toBe(0);
    // ya anulada, los empleados pueden ir en otra nómina de esas fechas
    const n2 = ok(await pedir("POST", "/central/nomina/nominas", { frecuencia: "QUINCENAL", desde: "2026-11-01", hasta: "2026-11-15", fechaPago: "2026-11-15" }));
    ok(await pedir("DELETE", `/central/nomina/nominas/${n2.id}`));
  });

  it("regalía pascual: la doceava parte del año, sin TSS ni ISR, una por año, con tope si se pide, y se paga con su asiento", async () => {
    const r = ok(await pedir("POST", "/central/nomina/regalia", { anio: 2026, fechaPago: "2026-12-15" }));
    expect(r.empleados).toBeGreaterThanOrEqual(2);
    expect((await pedir("POST", "/central/nomina/regalia", { anio: 2026, fechaPago: "2026-12-15" })).estado).toBe(400);
    let d = ok(await pedir("GET", `/central/nomina/nominas/${r.id}`));
    expect(d.tipo).toBe("REGALIA");
    // Luis entró el 10 de noviembre y no tiene nóminas pagadas: 52 días con su salario de 40,000 → 68,383.56 del año → 5,698.63
    const l = d.lineas.find((x: { empleado: string }) => x.empleado === "Luis Prueba Quincena");
    expect([l.baseRegalia, l.salario, l.sfs, l.afp, l.isr, l.neto]).toEqual(["68383.56", "5698.63", "0.00", "0.00", "0.00", "5698.63"]);
    // la empresa puede pagar más
    ok(await pedir("PUT", `/central/nomina/nominas/${r.id}/lineas/${l.id}`, { monto: "6000" }));
    d = ok(await pedir("GET", `/central/nomina/nominas/${r.id}`));
    expect(d.lineas.find((x: { id: string }) => x.id === l.id).neto).toBe("6000.00");
    // las quincenas de diciembre no chocan con la regalía
    const qd = ok(await pedir("POST", "/central/nomina/nominas", { frecuencia: "QUINCENAL", desde: "2026-12-01", hasta: "2026-12-15", fechaPago: "2026-12-15" }));
    ok(await pedir("DELETE", `/central/nomina/nominas/${qd.id}`));
    ok(await pedir("POST", `/central/nomina/nominas/${r.id}/aprobar`, {}));
    const pago = ok(await pedir("POST", `/central/nomina/nominas/${r.id}/pagar`, { cuentaId: null }));
    expect(pago.asiento).toBeGreaterThan(0);
    const as = (await q<{ id: string }>("SELECT id FROM cont_asientos WHERE origen = 'NOMINA' AND origen_id = $1 AND NOT anulado", [r.id]))[0]!;
    const a = ok(await pedir("GET", `/central/contabilidad/asientos/${as.id}`));
    expect(a.concepto).toMatch(/^Regalía pascual 2026/);
    expect(a.lineas.map((x: { codigo: string }) => x.codigo).sort()).toEqual(["1.1.01", "6.1.01"]);
    // con tope: cinco salarios mínimos
    ok(await pedir("POST", `/central/nomina/nominas/${r.id}/anular`, { motivo: "Prueba del tope" }));
    const t = ok(await pedir("POST", "/central/nomina/regalia", { anio: 2026, fechaPago: "2026-12-15", tope: { salarioMinimo: 1000 } }));
    const dt = ok(await pedir("GET", `/central/nomina/nominas/${t.id}`));
    expect(dt.lineas.every((x: { salario: string }) => Number(x.salario) <= 5000)).toBe(true);
    ok(await pedir("DELETE", `/central/nomina/nominas/${t.id}`));
  });

  it("liquidación: desahucio con 3 años registra la salida, calcula preaviso y cesantía, se paga y su asiento lleva las prestaciones", async () => {
    const usos = ok(await pedir("GET", "/central/contabilidad/usos")) as { uso: string; cuenta: unknown }[];
    if (!usos.find((u) => u.uso === "PRESTACIONES")?.cuenta) {
      const c = ok(await pedir("POST", "/central/contabilidad/cuentas", { codigo: "6.1.05", nombre: "Prestaciones laborales" }));
      ok(await pedir("PUT", "/central/contabilidad/usos/PRESTACIONES", { cuentaId: c.id }));
    }
    const e = ok(await pedir("POST", "/central/nomina/empleados", { nombres: "Marta", apellidos: "Prueba Liquidación", cedula: "00300000033", cargo: "Cajera",
      fechaIngreso: "2023-12-15", salario: "50000", frecuenciaPago: "MENSUAL" }));
    const datos = { empleadoId: e.id, fecha: "2026-12-15", motivo: "DESAHUCIO", diasVacaciones: 0 };
    const c = ok(await pedir("POST", "/central/nomina/liquidaciones/calcular", datos));
    expect([c.salarioDiario, c.dias.preaviso, c.dias.cesantia, c.montos.preaviso, c.montos.cesantia]).toEqual(["2098.20", 28, 63, "58749.48", "132186.32"]);
    expect(Number(c.montos.regalia)).toBeGreaterThan(0);
    const l = ok(await pedir("POST", "/central/nomina/liquidaciones", { ...datos, fechaPago: "2026-12-20", nota: "Cierre del puesto" }));
    expect(l.total).toBe(c.total);
    const f = ok(await pedir("GET", `/central/nomina/empleados/${e.id}`));
    expect([f.fechaSalida, f.motivoSalida]).toEqual(["2026-12-15", "DESAHUCIO"]);
    expect((await pedir("POST", "/central/nomina/liquidaciones", { ...datos, fechaPago: "2026-12-20" })).estado).toBe(400);
    const d = ok(await pedir("GET", `/central/nomina/nominas/${l.id}`));
    expect(d.tipo).toBe("LIQUIDACION");
    expect((await pedir("PUT", `/central/nomina/nominas/${l.id}/lineas/${d.lineas[0].id}`, { monto: "1" })).estado).toBe(400);
    ok(await pedir("POST", `/central/nomina/nominas/${l.id}/aprobar`, {}));
    const pago = ok(await pedir("POST", `/central/nomina/nominas/${l.id}/pagar`, { cuentaId: null }));
    expect(pago.asiento).toBeGreaterThan(0);
    const as = (await q<{ id: string }>("SELECT id FROM cont_asientos WHERE origen = 'NOMINA' AND origen_id = $1 AND NOT anulado", [l.id]))[0]!;
    const a = ok(await pedir("GET", `/central/contabilidad/asientos/${as.id}`));
    expect(a.concepto).toMatch(/^Liquidación de Marta/);
    expect(a.lineas.find((x: { codigo: string }) => x.codigo === "6.1.05").debe).toBe("190935.80");
  });

  it("caja de cobros: busca por contrato o teléfono, cobra lo atrasado con su mora y da el estado de cuenta", async () => {
    const mesa = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'SAL004'", [D.empresa]))[0]!.id;
    const v = await venderAPlazos(plan3, "2000.00", "1", mesa);
    const plan = (await q<{ id: string; numero: number }>("SELECT id, numero FROM cxc_planes WHERE venta_id = $1", [v.ventaId]))[0]!;
    const codigo = `CON-${String(plan.numero).padStart(4, "0")}`;
    // la primera cuota venció hace 20 días (5 de gracia): ya lleva mora
    await q("UPDATE cxc_cuotas SET vence = (now() AT TIME ZONE 'America/Santo_Domingo')::date - 20 WHERE plan_id = $1 AND numero = 1", [plan.id]);
    type K = { id: string; contrato: string; vencidas: number; vencido: string; mora: string; proxima: { numero: number } | null };
    const buscar = async (texto: string) => ok(await pedir("GET", `/cajas/${D.caja1}/cxc/buscar?q=${encodeURIComponent(texto)}`)) as { clienteId: string; contratos: K[] }[];
    const k = (await buscar(codigo)).find((c) => c.clienteId === cliente())!.contratos.find((c) => c.id === plan.id)!;
    expect(k.contrato).toBe(codigo);
    expect(k.vencidas).toBe(1);
    expect(Number(k.mora)).toBeGreaterThan(0);
    expect((await buscar("809-555-0101")).some((c) => c.clienteId === cliente())).toBe(true);
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja1, n: "Administrador", p: ["*"] }, 1);
    const monto = (Number(k.vencido) + Number(k.mora)).toFixed(2);
    const r = await app.inject({ method: "POST", url: `/cajas/${D.caja1}/clientes/${cliente()}/abonos`, headers: { "x-sesion-caja": sesion },
      payload: { usuarioId: D.admin, monto, formaPago: "EFECTIVO", modo: "CONTRATO", planId: plan.id, cargarMora: true } });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ contrato: codigo, mora: k.mora, abono: monto });
    const despues = (await buscar(codigo)).find((c) => c.clienteId === cliente())!.contratos.find((c) => c.id === plan.id)!;
    expect(despues.vencidas).toBe(0);
    expect(despues.mora).toBe("0.00");
    expect(despues.proxima?.numero).toBe(2);
    const ec = ok(await pedir("GET", `/cajas/${D.caja1}/clientes/${cliente()}/estado-cuenta`));
    const enEstado = ec.contratos.find((c: { id: string }) => c.id === plan.id);
    expect(enEstado.calendario[0].estado).toBe("PAGADA");
    expect(ec.pagos.length).toBeGreaterThan(0);
  });

  it("caja de cobros: recibe la entrega del cobrador (con su diferencia), la suma al turno y reimprime recibos", async () => {
    const plan = (await q<{ id: string; cliente_id: string }>("SELECT id, cliente_id FROM cxc_planes WHERE empresa_id = $1 AND estado = 'ACTIVO' ORDER BY numero DESC LIMIT 1", [D.empresa]))[0]!;
    await q("INSERT INTO cobranza_asignaciones (plan_id, cobrador_id) VALUES ($1, $2) ON CONFLICT (plan_id) DO UPDATE SET cobrador_id = EXCLUDED.cobrador_id", [plan.id, D.supervisor]);
    // dos cobros de la calle (sin turno): 1,500 en efectivo y 700 por transferencia
    for (const [monto, forma] of [["1500.00", "EFECTIVO"], ["700.00", "TRANSFERENCIA"]]) {
      await q(`INSERT INTO recibos_ingreso (id, sucursal_id, numero, tipo, cliente_id, monto, forma_pago, saldo_anterior, saldo_nuevo, usuario_id)
               VALUES (gen_random_uuid(), $1, (SELECT COALESCE(MAX(numero),0)+1 FROM recibos_ingreso WHERE sucursal_id = $1), 'ABONO', $2, $3, $4, 0, 0, $5)`,
        [D.sucursal, plan.cliente_id, monto, forma, D.supervisor]);
    }
    const filas = ok(await pedir("GET", `/cajas/${D.caja1}/cobradores`)) as { cobradorId: string; efectivo: string; otros: string; pendiente: string; recibos: number; fecha: string }[];
    const f = filas.find((x) => x.cobradorId === D.supervisor)!;
    expect(f).toMatchObject({ efectivo: "1500.00", otros: "700.00", pendiente: "1500.00", recibos: 2 });
    expect((ok(await pedir("GET", `/cajas/${D.caja1}/cobradores/${D.supervisor}/recibos?fecha=${f.fecha}`)) as unknown[]).length).toBe(2);
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja1, n: "Administrador", p: ["*"] }, 1);
    const entregar = (payload: object) => app.inject({ method: "POST", url: `/cajas/${D.caja1}/cobradores/entregas`, headers: { "x-sesion-caja": sesion },
      payload: { usuarioId: D.admin, cobradorId: D.supervisor, fecha: f.fecha, ...payload } });
    const antes = ok(await pedir("GET", `/cajas/${D.caja1}/turno/resumen`));
    // trae 100 menos: sin explicación no se recibe
    expect((await entregar({ monto: "1400.00" })).statusCode).toBe(400);
    const r = await entregar({ monto: "1400.00", nota: "Entrega 100 mañana" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ esperado: "1500.00", entregado: "1400.00", diferencia: "-100.00" });
    const despues = ok(await pedir("GET", `/cajas/${D.caja1}/turno/resumen`));
    expect(Number(despues.porForma.EFECTIVO) - Number(antes.porForma.EFECTIVO)).toBe(1400);
    expect(despues.entregas).toBe(antes.entregas + 1);
    expect((ok(await pedir("GET", `/cajas/${D.caja1}/cobradores`)) as typeof filas).find((x) => x.cobradorId === D.supervisor)!.pendiente).toBe("100.00");
    // la oficina ve la entrega en el cierre de cobranza
    const cierre = ok(await pedir("GET", `/central/cobranza/cierre?fecha=${f.fecha}`));
    expect(cierre.cobradores.find((x: { cobradorId: string }) => x.cobradorId === D.supervisor).entregado).toBe("1400.00");
    // recibos de hoy para reimprimir
    const recibos = ok(await pedir("GET", `/cajas/${D.caja1}/recibos`)) as { id: string; recibo: string }[];
    expect(recibos.length).toBeGreaterThan(0);
    const uno = ok(await pedir("GET", `/cajas/${D.caja1}/recibos/${recibos[0]!.id}`));
    expect(uno).toMatchObject({ recibo: recibos[0]!.recibo, copia: true });
  });

  it("caja de cobros: abona a un apartado, lo pasa a «Por cobrar» y se factura sin cobrar otra vez lo abonado", async () => {
    const silla = (await q<{ id: string }>("SELECT pr.id FROM presentaciones pr JOIN productos p ON p.id = pr.producto_id WHERE p.empresa_id = $1 AND p.sku = 'COM002'", [D.empresa]))[0]!.id;
    const ap = ok(await pedir("POST", "/central/apartados", { sucursalId: D.sucursal, clienteId: cliente(), items: [{ presentacionId: silla, cantidad: "2" }],
      abono: { monto: "1000.00", formaPago: "EFECTIVO" } }));
    type Ap = { id: string; codigo: string; saldo: string; productos: string[]; conSeries: boolean };
    const lista = ok(await pedir("GET", `/cajas/${D.caja1}/apartados?q=${ap.codigo}`)) as Ap[];
    const a = lista.find((x) => x.id === ap.id)!;
    expect(a.conSeries).toBe(false);
    expect(a.productos[0]).toMatch(/^2 × Silla/);
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja1, n: "Administrador", p: ["*"] }, 1);
    const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers: { "x-sesion-caja": sesion }, payload: { usuarioId: D.admin, ...payload } });
    expect((await post(`/cajas/${D.caja1}/apartados/${ap.id}/abonos`, { monto: "999999.00", formaPago: "EFECTIVO" })).statusCode).toBe(400);
    const resto = a.saldo;
    const r = await post(`/cajas/${D.caja1}/apartados/${ap.id}/abonos`, { monto: resto, formaPago: "EFECTIVO", recibido: "20000.00" });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ saldoNuevo: "0.00", completo: true, concepto: `Abono al apartado ${ap.codigo}` });
    const rec = ok(await pedir("GET", `/cajas/${D.caja1}/recibos/${r.json().reciboId}`));
    expect(rec).toMatchObject({ tipo: "APARTADO", concepto: `Abono al apartado ${ap.codigo}` });
    const f = await post(`/cajas/${D.caja1}/apartados/${ap.id}/facturar`, {});
    expect(f.statusCode).toBe(201);
    expect((await post(`/cajas/${D.caja1}/apartados/${ap.id}/facturar`, {})).statusCode).toBe(409);
    const det = ok(await pedir("GET", `/cajas/${D.caja1}/por-cobrar/${f.json().id}`));
    expect(det.apartado.codigo).toBe(ap.codigo);
    expect(Number(det.apartado.pagado)).toBe(Number(det.total));
    const v = await app.inject({ method: "POST", url: `/cajas/${D.caja1}/por-cobrar/${f.json().id}/cobrar`, headers: { "x-sesion-caja": sesion }, payload: { pagos: [] } });
    expect(v.statusCode, v.body).toBeLessThan(300);
    expect((await q<{ estado: string }>("SELECT estado FROM apartados WHERE id = $1", [ap.id]))[0]!.estado).toBe("COMPLETADO");
  });

  it("caja de cobros: abono mixto (tarjeta y efectivo) con un solo recibo y cada forma en el cuadre", async () => {
    const { crearToken } = await import("./sesion.js");
    const sesion = crearToken({ t: "caja", u: D.admin, e: D.empresa, c: D.caja1, n: "Administrador", p: ["*"] }, 1);
    const abonar = (payload: object) => app.inject({ method: "POST", url: `/cajas/${D.caja1}/clientes/${cliente()}/abonos`, headers: { "x-sesion-caja": sesion },
      payload: { usuarioId: D.admin, monto: "150.00", formaPago: "MIXTO", modo: "CUENTA", ...payload } });
    expect((await abonar({ pagos: [{ formaPago: "TARJETA", monto: "100.00", referencia: "4321" }, { formaPago: "EFECTIVO", monto: "40.00" }] })).statusCode).toBe(400);
    expect((await abonar({ pagos: [{ formaPago: "TARJETA", monto: "100.00" }, { formaPago: "EFECTIVO", monto: "50.00" }] })).statusCode).toBe(400);
    const antes = ok(await pedir("GET", `/cajas/${D.caja1}/turno/resumen`));
    const r = await abonar({ pagos: [{ formaPago: "TARJETA", monto: "100.00", referencia: "4321" }, { formaPago: "EFECTIVO", monto: "50.00" }], recibido: "100.00" });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ formaPago: "MIXTO", abono: "150.00", cambio: "50.00", referencia: "Tarjeta 4321" });
    expect(r.json().pagos).toHaveLength(2);
    const despues = ok(await pedir("GET", `/cajas/${D.caja1}/turno/resumen`));
    expect(Number(despues.porForma.TARJETA) - Number(antes.porForma.TARJETA)).toBe(100);
    expect(Number(despues.porForma.EFECTIVO) - Number(antes.porForma.EFECTIVO)).toBe(50);
    expect(despues.abonos).toBe(antes.abonos + 2);
  });

  it("CRM: interesado con su seguimiento, etapas, «para hoy», enlace con el cliente y el embudo", async () => {
    const i = ok(await pedir("POST", "/central/crm/interesados", { nombre: "Rosa Prueba CRM", telefono: "809-555-0101", interes: "Juego de comedor de 6 sillas",
      montoEstimado: "45000", formaPago: "CREDITO", origen: "WHATSAPP", proximoContacto: new Date(Date.now() - 3600e3).toISOString() }));
    expect(i.numero).toBeGreaterThan(0);
    expect((await pedir("POST", "/central/crm/interesados", { nombre: "Sin interés", interes: "" })).estado).toBe(400);
    const hoy = ok(await pedir("GET", "/central/crm/interesados?hoy=1")) as { id: string }[];
    expect(hoy.map((x) => x.id)).toContain(i.id);
    // la primera llamada lo pasa a contactado
    ok(await pedir("POST", `/central/crm/interesados/${i.id}/actividades`, { tipo: "LLAMADA", texto: "Quiere verlo el sábado", proximoContacto: "2099-01-01T14:00:00Z" }));
    let d = ok(await pedir("GET", `/central/crm/interesados/${i.id}`));
    expect(d.etapa).toBe("CONTACTADO");
    expect(d.actividades.map((a: { tipo: string }) => a.tipo)).toEqual(expect.arrayContaining(["ETAPA", "LLAMADA"]));
    expect((ok(await pedir("GET", "/central/crm/interesados?hoy=1")) as { id: string }[]).map((x) => x.id)).not.toContain(i.id);
    ok(await pedir("POST", `/central/crm/interesados/${i.id}/etapa`, { etapa: "COTIZADO" }));
    expect((await pedir("POST", `/central/crm/interesados/${i.id}/etapa`, { etapa: "PERDIDO" })).estado).toBe(400);
    // otro con el mismo teléfono aparece como parecido
    const otro = ok(await pedir("POST", "/central/crm/interesados", { nombre: "Rosa P.", telefono: "8095550101", interes: "Sala" }));
    d = ok(await pedir("GET", `/central/crm/interesados/${i.id}`));
    expect(d.parecidos.map((p: { id: string }) => p.id)).toContain(otro.id);
    ok(await pedir("POST", `/central/crm/interesados/${otro.id}/etapa`, { etapa: "PERDIDO", motivo: "Es la misma persona" }));
    // compra: se crea el cliente y se enlaza; queda ganado
    const cli = ok(await pedir("POST", "/central/clientes", { nombre: "Rosa Prueba CRM", telefono: "809-555-0101" }));
    ok(await pedir("POST", `/central/crm/interesados/${i.id}/cliente`, { clienteId: cli.id }));
    d = ok(await pedir("GET", `/central/crm/interesados/${i.id}`));
    expect([d.etapa, d.cliente, d.proximoContacto]).toEqual(["GANADO", "Rosa Prueba CRM", null]);
    const r = ok(await pedir("GET", "/central/crm/resumen"));
    expect(r.ganados).toBeGreaterThanOrEqual(1);
    expect(r.perdidos).toBeGreaterThanOrEqual(1);
    expect(r.motivos.map((m: { motivo: string }) => m.motivo)).toContain("Es la misma persona");
  });

  it("empresa de prueba: carga su historia (productos, clientes, contratos atrasados, caja, apartados y CRM) una sola vez", async () => {
    const { cargarHistoriaPrueba } = await import("./rutas/datos-prueba.js");
    const { enTransaccion } = await import("./db.js");
    const r = await enTransaccion((c) => cargarHistoriaPrueba(c, D.empresa, D.admin));
    expect(r).toMatchObject({ clientes: 40, contratos: 14, porCobrar: 3, apartados: 3, interesados: 6, cobradores: 1 });
    expect(r!.atrasados).toBeGreaterThanOrEqual(5);
    expect(await enTransaccion((c) => cargarHistoriaPrueba(c, D.empresa, D.admin))).toBeNull();
    expect((await q<{ n: number }>("SELECT COUNT(*)::int AS n FROM productos WHERE empresa_id = $1 AND sku = 'TEC004'", [D.empresa]))[0]!.n).toBe(1);
    // un cliente con contrato atrasado aparece en la caja (debe sin factura) con su mora
    const atrasado = (await q<{ telefono: string }>(
      `SELECT c.telefono FROM cxc_planes p JOIN clientes c ON c.id = p.cliente_id JOIN cobranza_asignaciones a ON a.plan_id = p.id
        WHERE p.empresa_id = $1 AND p.notas = 'Datos de prueba' ORDER BY p.numero LIMIT 1`, [D.empresa]))[0]!;
    const res = ok(await pedir("GET", `/cajas/${D.caja1}/cxc/buscar?q=${encodeURIComponent(atrasado.telefono)}`)) as { facturas: unknown[]; contratos: { vencidas: number; mora: string }[] }[];
    expect(res[0]!.facturas).toEqual([]);
    expect(res[0]!.contratos[0]!.vencidas).toBeGreaterThan(0);
    expect(Number(res[0]!.contratos[0]!.mora)).toBeGreaterThan(0);
    const apartados = ok(await pedir("GET", `/cajas/${D.caja1}/apartados`)) as { vencido: boolean }[];
    expect(apartados.some((a) => a.vencido)).toBe(true);
    const crm = ok(await pedir("GET", "/central/crm/interesados?etapa=TODOS")) as { etapa: string }[];
    expect(new Set(crm.map((x) => x.etapa)).size).toBeGreaterThanOrEqual(5);
  });

  it("vacaciones: lo ganado por aniversario, saldo, no pasar del saldo ni cruzarse, y anular", async () => {
    const { cedulaPrueba } = await import("./rutas/datos-prueba.js");
    const e = ok(await pedir("POST", "/central/nomina/empleados", { nombres: "Luis", apellidos: "Vacaciones Prueba", cedula: cedulaPrueba(901), cargo: "Chofer",
      fechaIngreso: "2020-01-10", salario: "30000.00", sucursalId: D.sucursal, frecuenciaPago: "QUINCENAL" }));
    const nuevo = ok(await pedir("POST", "/central/nomina/empleados", { nombres: "Marta", apellidos: "Recién Llegada", cedula: cedulaPrueba(902), cargo: "Cajera",
      fechaIngreso: "2026-06-01", salario: "28000.00", sucursalId: D.sucursal, frecuenciaPago: "QUINCENAL" }));
    type F = { id: string; ganados: number; tomados: number; saldo: number; anios: number };
    const fila = async (id: string) => (ok(await pedir("GET", "/central/nomina/vacaciones")) as F[]).find((x) => x.id === id)!;
    const antes = await fila(e.id);
    expect(antes.anios).toBeGreaterThanOrEqual(6);
    expect(antes.ganados).toBe(antes.anios * 14 + (antes.anios - 4) * 4); // 14 los primeros cuatro años y 18 desde el quinto
    expect(ok(await pedir("GET", "/central/nomina/vacaciones-dias?desde=2026-12-14&hasta=2026-12-27&sabado=1")).dias).toBe(12);
    // la recién llegada todavía no tiene vacaciones
    expect((await pedir("POST", "/central/nomina/vacaciones", { empleadoId: nuevo.id, desde: "2026-12-14", hasta: "2026-12-15", dias: 2 })).estado).toBe(400);
    const v = ok(await pedir("POST", "/central/nomina/vacaciones", { empleadoId: e.id, desde: "2026-12-14", hasta: "2026-12-27", dias: 12, nota: "Navidad" }));
    expect(v.saldo).toBe(antes.saldo - 12);
    expect((await pedir("POST", "/central/nomina/vacaciones", { empleadoId: e.id, desde: "2026-12-20", hasta: "2026-12-30", dias: 7 })).estado).toBe(400);
    // otro período grande: el saldo baja y ya no alcanza para más días de los que quedan
    ok(await pedir("POST", "/central/nomina/vacaciones", { empleadoId: e.id, desde: "2027-02-01", hasta: "2027-04-30", dias: 60 }));
    const quedan = antes.saldo - 72;
    expect((await fila(e.id)).saldo).toBe(quedan);
    expect((await pedir("POST", "/central/nomina/vacaciones", { empleadoId: e.id, desde: "2027-07-01", hasta: "2027-08-31", dias: quedan + 1 })).estado).toBe(400);
    const det = ok(await pedir("GET", `/central/nomina/vacaciones/${e.id}`));
    expect(det.registros.find((r: { id: string }) => r.id === v.id)).toMatchObject({ dias: 12, nota: "Navidad", estado: "VIGENTE" });
    ok(await pedir("POST", `/central/nomina/vacaciones/${v.id}/anular`, { motivo: "Se pospusieron" }));
    expect((await fila(e.id)).saldo).toBe(antes.saldo - 60);
  });

  it("CRM campañas: grupo de atrasados por WhatsApp, mensaje personalizado, respuesta y paso a Interesados", async () => {
    const vista = ok(await pedir("POST", "/central/crm/campanas/vista", { segmento: "ATRASADOS", canal: "WHATSAPP", mensaje: "Hola {nombre}, debe {saldo} en {empresa}." }));
    expect(vista.alcanzables).toBeGreaterThan(0);
    expect(vista.muestra[0].mensaje).toMatch(/^Hola \S+, debe RD\$[\d,]+\.\d{2} en Mueblería Demo\.$/);
    expect((await pedir("POST", "/central/crm/campanas", { nombre: "x", segmento: "ATRASADOS", mensaje: "Hola {nombre}, gracias." })).estado).toBe(400);
    const k = ok(await pedir("POST", "/central/crm/campanas", { nombre: "Recordatorio de pago", segmento: "ATRASADOS", mensaje: "Hola {nombre}, su saldo es {saldo}." }));
    expect(k.destinos).toBe(vista.alcanzables);
    const d = ok(await pedir("GET", `/central/crm/campanas/${k.id}`));
    const x = d.destinos[0];
    expect(x.mensaje).toContain(x.nombre.split(" ")[0]);
    ok(await pedir("POST", `/central/crm/campanas/${k.id}/destinos/${x.id}`, { enviado: true, respuesta: "INTERESADO" }));
    const i = ok(await pedir("POST", `/central/crm/campanas/${k.id}/destinos/${x.id}/interesado`, { interes: "Otra nevera a plazos" }));
    expect((await pedir("POST", `/central/crm/campanas/${k.id}/destinos/${x.id}/interesado`, { interes: "Otra vez" })).estado).toBe(400);
    const lista = ok(await pedir("GET", "/central/crm/campanas")) as { id: string; enviados: number; interesados: number; compraron: number }[];
    expect(lista.find((c) => c.id === k.id)).toMatchObject({ enviados: 1, interesados: 1 });
    expect(ok(await pedir("GET", `/central/crm/interesados/${i.id}`)).notas).toBe("Respondió a la campaña «Recordatorio de pago»");
    // los demás grupos también arman su lista
    for (const segmento of ["AL_DIA", "POR_TERMINAR", "SIN_COMPRAR", "INTERESADOS", "TODOS"]) {
      expect(ok(await pedir("POST", "/central/crm/campanas/vista", { segmento, mensaje: "Hola {nombre}" })).total).toBeGreaterThanOrEqual(0);
    }
    expect(ok(await pedir("POST", "/central/crm/campanas/vista", { segmento: "TODOS", mensaje: "" })).alcanzables).toBeGreaterThan(40);
    ok(await pedir("POST", `/central/crm/campanas/${k.id}/cerrar`, {}));
  });

  it("recordatorios de cuotas: por vencer y atrasados, mensaje con sus datos, una sola vez por cuota y configuración", async () => {
    type R = { planId: string; cuota: number; tipo: string; mensaje: string; diasAtraso: number };
    const d = ok(await pedir("GET", "/central/cxc/recordatorios")) as { config: { diasAntes: number; diasDespues: number }; lista: R[] };
    expect(d.config).toMatchObject({ diasAntes: 2, diasDespues: 3 });
    const atraso = d.lista.find((r) => r.tipo === "ATRASO")!;
    expect(atraso.diasAtraso).toBeGreaterThanOrEqual(3);
    expect(atraso.mensaje).toMatch(/venció el \d{2}\/\d{2}\/\d{4} \(hace \d+ días\)/);
    ok(await pedir("POST", "/central/cxc/recordatorios/marcar", { planId: atraso.planId, cuota: atraso.cuota, tipo: "ATRASO", canal: "WHATSAPP" }));
    let despues = (ok(await pedir("GET", "/central/cxc/recordatorios")) as typeof d).lista;
    expect(despues.some((r) => r.planId === atraso.planId && r.cuota === atraso.cuota && r.tipo === "ATRASO")).toBe(false);
    // con 60 días antes, salen cuotas por vencer; el mensaje propio se usa
    ok(await pedir("PUT", "/central/cxc/recordatorios/config", { activos: true, diasAntes: 15, diasDespues: 3, mensajeAntes: "Hola {nombre}: cuota {cuota} de {contrato}, {monto}, vence {vence}.",
      mensajeAtraso: "Hola {nombre}, su cuota {cuota} está atrasada{mora}.", correoAutomatico: false }));
    despues = (ok(await pedir("GET", "/central/cxc/recordatorios")) as typeof d).lista;
    const antes = despues.find((r) => r.tipo === "ANTES");
    if (antes) expect(antes.mensaje).toMatch(/^Hola \S+: cuota \d+ de CON-\d{4}, RD\$[\d,]+\.\d{2}, vence \d{2}\/\d{2}\/\d{4}\.$/);
    expect(despues.filter((r) => r.tipo === "ATRASO").every((r) => r.mensaje.includes("está atrasada"))).toBe(true);
    expect((await pedir("POST", "/central/cxc/recordatorios/enviar-correos", {})).estado).toBe(400); // la demostración no tiene correo
    ok(await pedir("PUT", "/central/cxc/recordatorios/config", { activos: false, diasAntes: 2, diasDespues: 3, mensajeAntes: "Mensaje de prueba antes", mensajeAtraso: "Mensaje de prueba atraso", correoAutomatico: false }));
    expect((ok(await pedir("GET", "/central/cxc/recordatorios")) as typeof d).lista).toHaveLength(0);
  });

  it("registro de contratos (Ley 483): pendientes con su plazo, anotar, no antes del contrato ni futuro, y quitar", async () => {
    type C = { id: string; contrato: string; fecha: string; limite: string; diasRestantes: number };
    const pend = ok(await pedir("GET", "/central/cxc/registros")) as { resumen: { pendientes: number; vencidos: number }; contratos: C[] };
    expect(pend.resumen.pendientes).toBeGreaterThan(0);
    expect(pend.resumen.vencidos).toBeGreaterThan(0); // los contratos viejos de la empresa de prueba
    const c = pend.contratos[0]!;
    expect(c.diasRestantes).toBe(Math.round((Date.parse(c.limite) - Date.parse(new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10))) / 864e5));
    const hoy = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
    expect((await pedir("PUT", `/central/cxc/registros/${c.id}`, { fecha: "2001-01-01", numero: "1", oficina: "Registro de prueba" })).estado).toBe(400);
    expect((await pedir("PUT", `/central/cxc/registros/${c.id}`, { fecha: "2099-01-01", numero: "1", oficina: "Registro de prueba" })).estado).toBe(400);
    ok(await pedir("PUT", `/central/cxc/registros/${c.id}`, { fecha: hoy, numero: "Libro 3, folio 27", oficina: "Registro de Ventas Condicionales de prueba", costo: "350" }));
    const reg = ok(await pedir("GET", `/central/cxc/registros?vista=REGISTRADOS&buscar=${c.contrato}`)) as { contratos: (C & { registroNumero: string; registroCosto: string })[] };
    expect(reg.contratos[0]).toMatchObject({ id: c.id, registroNumero: "Libro 3, folio 27", registroCosto: "350.00" });
    expect((ok(await pedir("GET", "/central/cxc/registros")) as typeof pend).resumen.pendientes).toBe(pend.resumen.pendientes - 1);
    ok(await pedir("POST", `/central/cxc/registros/${c.id}/quitar`, { motivo: "Número equivocado" }));
    expect((await pedir("POST", `/central/cxc/registros/${c.id}/quitar`, { motivo: "Otra vez" })).estado).toBe(404);
  });

  it("la inicial se ajusta en la venta: menor que la del plan es una excepción del supervisor, no un rechazo", async () => {
    const items = [{ presentacionId: sofa, cantidad: "1" }];
    const cot = ok(await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, clienteId: cliente(), items }));
    const diez = (Math.round(Number(cot.total) * 10) / 100).toFixed(2); // 10 % de inicial en el plan de 6 meses, que pide 20 %
    const ev = ok(await pedir("POST", "/central/por-cobrar/plazos/previsualizar", { clienteId: cliente(), total: cot.total,
      financiamiento: { planId: plan6, inicial: diez, garante: { nombre: "Pedro Garante", documento: "00100000009" } } }));
    expect(ev.inicialFinanciado).toBe(diez);
    expect(ev.excepciones.some((x: string) => /^Inicial menor que la del plan «6 meses» \(20 % = RD\$ [\d.]+\)$/.test(x))).toBe(true);
    expect(ev.puedeAprobar).toBe(true);
    // sin inicial sigue sin poderse
    expect((await pedir("POST", "/central/por-cobrar/plazos/previsualizar", { clienteId: cliente(), total: cot.total,
      financiamiento: { planId: plan6, inicial: "0", garante: { nombre: "Pedro Garante", documento: "00100000009" } } })).estado).toBe(400);
  });

  it("la factura de una venta a plazos trae su contrato para imprimirlo (inicial, cuotas y fechas)", async () => {
    const v = await venderAPlazos(plan6, "10000.00");
    const f = ok(await pedir("GET", `/central/facturas/${v.ventaId}`));
    expect(f.plazos).toMatchObject({ cuotas: 6, frecuencia: "MENSUAL" });
    expect(f.plazos.contrato).toBeGreaterThan(0);
    expect(Number(f.plazos.financiado)).toBeCloseTo(Number(v.total) - 10000, 2);
    expect(Number(f.plazos.cuota)).toBeGreaterThan(0);
    expect(f.plazos.primera < f.plazos.ultima).toBe(true);
    // una factura de contado no trae contrato
    const items = [{ presentacionId: sofa, cantidad: "1" }];
    const cot = ok(await pedir("POST", "/central/facturas/cotizar", { cajaId: D.caja1, items }));
    const contado = ok(await pedir("POST", "/central/facturas", { cajaId: D.caja1, tipoDocumento: "E32", items, pagos: [{ formaPago: "EFECTIVO", monto: cot.total }] }));
    expect((ok(await pedir("GET", `/central/facturas/${contado.id}`))).plazos).toBeNull();
  });

  // Va al final: borra la empresa de prueba completa (con todo lo que las pruebas de arriba le hicieron) y la vuelve a crear
  it("borrar la empresa de prueba: se va todo lo suyo, lo de otras empresas no se toca y se puede volver a crear", async () => {
    expect((await pedir("POST", "/central/empresa-prueba/borrar", {})).estado).toBe(400); // desde la misma empresa de prueba, no
    const tablas = (await q<{ t: string }>(`SELECT c.oid::regclass::text AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'empresa_id' AND NOT a.attisdropped
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition`)).map((r) => r.t);
    const contar = async (cond: string) => {
      const r: Record<string, number> = {};
      for (const t of tablas) r[t] = (await q<{ n: number }>(`SELECT COUNT(*)::int AS n FROM ${t} WHERE ${cond}`, [D.empresa]))[0]!.n;
      return r;
    };
    const otrasAntes = await contar("empresa_id IS DISTINCT FROM $1");
    const ventaDemo = "SELECT v.id FROM ventas v JOIN sucursales s ON s.id = v.sucursal_id WHERE s.empresa_id = $1 LIMIT 1";
    expect(await q(ventaDemo, [D.empresa])).toHaveLength(1);
    // fuera del borrado de la empresa de prueba, las ventas siguen siendo inmutables
    await expect(q(`DELETE FROM ventas WHERE id = (${ventaDemo})`, [D.empresa])).rejects.toThrow(/inmutable/);
    const { enTransaccion } = await import("./db.js");
    const { borrarEmpresaCompleta } = await import("./borrar-empresa.js");
    const r = await enTransaccion((c) => borrarEmpresaCompleta(c, D.empresa));
    expect(r.filas).toBeGreaterThan(100);
    expect(Object.values(await contar("empresa_id = $1")).every((n) => n === 0)).toBe(true);
    expect(await contar("empresa_id IS DISTINCT FROM $1")).toEqual(otrasAntes);
    expect((await q("SELECT 1 FROM empresas WHERE id = $1", [D.empresa]))).toHaveLength(0);
    expect((await q("SELECT 1 FROM sucursales WHERE id = $1", [D.sucursal]))).toHaveLength(0);
    expect(await q(ventaDemo, [D.empresa])).toHaveLength(0);
    const { cargarDemostracion } = await import("./semilla.js");
    expect(await enTransaccion((c) => cargarDemostracion(c))).toBeTruthy();
    expect((await q("SELECT 1 FROM empresas WHERE id = $1", [D.empresa]))).toHaveLength(1);
  });
});

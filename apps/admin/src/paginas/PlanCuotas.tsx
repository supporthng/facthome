import { useState } from "react";
import { api, puede, rd } from "../api";
import { Aviso, useDatos } from "../ui";
import { VARIABLES_CONTRATO, enlaceWhatsApp, textoRecordatorio } from "@facthome/compartido";

/** Crédito a plazos: plan de cuotas de un cliente, su calendario con la mora, y la configuración de planes y mora. */
interface Cuota { numero: number; vence: string; monto: string; pagado: string; pendiente: string; estado: "PAGADA" | "PARCIAL" | "VENCIDA" | "PENDIENTE"; diasAtraso: number; moraDevengada: string; moraCobrada: string; moraPorCobrar: string }
interface Plan {
  id: string; numero: number; contrato: string; nombre: string; capital: string; interesPct: string; interes: string; total: string; inicial: string; cuotas: number; frecuencia: string;
  moraPct: string; diasGracia: number; estado: "ACTIVO" | "PAGADO" | "CANCELADO" | "REFINANCIADO" | "RECUPERADO"; facturas?: string[] | null; ventaIds?: string[] | null; refinanciadoEn?: string | null;
  /** solo algunos productos financiados: lo pagado de contado y cuáles entran en el contrato */
  contado?: string; productos?: { presentacionId: string | null; descripcion: string; cantidad: string; total: string }[] | null;
  /** piezas financiadas con su garantía y sus números de serie */
  piezas?: { id: string; producto: string; cantidad: string; garantiaHasta: string | null; series: { serie: string; garantiaHasta: string | null }[] }[]; notas: string | null; creadoEn: string; ventaId: string | null; factura: string | null;
  garanteNombre: string | null; garanteDocumento: string | null; garanteTelefono: string | null;
  calendario: Cuota[]; pagado: string; pendiente: string; moraPorCobrar: string; vencidas: number;
}
interface Catalogo { id: string; nombre: string; cuotas: number; frecuencia: "SEMANAL" | "QUINCENAL" | "MENSUAL"; interesPct: string; activo: boolean }
const FREC = { SEMANAL: "semanal", QUINCENAL: "quincenal", MENSUAL: "mensual" } as const;
const ESTADO: Record<Cuota["estado"], [string, string]> = { PAGADA: ["Pagada", "texto-ok"], PARCIAL: ["Pagada en parte", ""], VENCIDA: ["Vencida", "texto-alerta"], PENDIENTE: ["Pendiente", "suave"] };
const dia = (f: string) => new Date(f + "T12:00:00").toLocaleDateString("es-DO");

export function PlanCuotas({ clienteId, saldo, onCambio, empresa, cliente }: { clienteId: string; saldo: string; onCambio: () => void; empresa?: string; cliente?: { nombre: string; documento?: string | null; telefono?: string | null } }) {
  const r = useDatos<Plan[]>(`/central/cxc/${clienteId}/planes`);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [financiar, setFinanciar] = useState<false | "deuda" | { facturas: string[] }>(false);
  const [imprimir, setImprimir] = useState<Plan | null>(null);
  const [legal, setLegal] = useState<Plan | null>(null);
  const [cuenta, setCuenta] = useState<Plan | null>(null);
  const [pago, setPago] = useState<{ plan: Plan; tipo: "capital" | "saldar" } | null>(null);
  const activos = (r.datos ?? []).filter((p) => p.estado === "ACTIVO");
  const historial = (r.datos ?? []).filter((p) => p.estado !== "ACTIVO");
  const conDeudaGeneral = activos.some((p) => !p.ventaId);
  const cambio = () => { r.recargar(); onCambio(); };
  const mora = async (p: Plan) => {
    try { const x = await api(`/central/cxc/${clienteId}/planes/${p.id}/mora`, { cuerpo: {} }); setMsg({ t: `Se cargaron ${rd(x.mora)} de mora al contrato ${p.contrato}.`, tipo: "ok" }); cambio(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const cancelar = async (p: Plan) => {
    const motivo = prompt(`Motivo para cancelar el contrato ${p.contrato} (la deuda se mantiene):`);
    if (!motivo) return;
    try { await api(`/central/cxc/${clienteId}/planes/${p.id}/cancelar`, { cuerpo: { motivo } }); setMsg({ t: "Contrato cancelado.", tipo: "ok" }); cambio(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  if (!activos.length && !historial.length && !(puede("admin.cxc") && Number(saldo) > 0)) return null;
  return (
    <div>
      <h3 style={{ margin: "16px 0 6px" }}>Contratos de financiamiento{activos.length > 1 ? ` (${activos.length} abiertos)` : ""}</h3>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {activos.map((activo) => (
        <div key={activo.id} style={{ marginBottom: 14 }}>
          <p style={{ margin: "0 0 4px" }}><b>Contrato {activo.contrato}</b>{activo.facturas && activo.facturas.length > 1 ? <span className="suave"> · facturas {activo.facturas.join(", ")}</span> : activo.factura ? <span className="suave"> · factura {activo.factura}</span> : <span className="suave"> · deuda general</span>} · debe <b>{rd(activo.pendiente)}</b>{activo.vencidas > 0 && <span className="texto-alerta"> · {activo.vencidas} cuota{activo.vencidas > 1 ? "s" : ""} vencida{activo.vencidas > 1 ? "s" : ""}</span>}</p>
          <p className="suave pequeno" style={{ margin: "0 0 6px" }}>
            {activo.nombre} · {activo.cuotas} cuotas {FREC[activo.frecuencia as keyof typeof FREC]}es · financiado {rd(activo.capital)}{Number(activo.interes) > 0 ? ` + interés ${rd(activo.interes)} (${activo.interesPct}%)` : " sin interés"} = <b>{rd(activo.total)}</b>
            {Number(activo.moraPct) > 0 && <> · mora {activo.moraPct}% mensual{activo.diasGracia ? `, ${activo.diasGracia} días de gracia` : ""}</>}
          </p>
          <table className="tabla">
            <thead><tr><th>Cuota</th><th>Vence</th><th className="der">Monto</th><th className="der">Pagado</th><th className="der">Debe</th><th>Estado</th><th className="der">Mora</th></tr></thead>
            <tbody>{activo.calendario.map((c) => (
              <tr key={c.numero}>
                <td>{c.numero}</td><td>{dia(c.vence)}</td><td className="der">{rd(c.monto)}</td><td className="der">{Number(c.pagado) ? rd(c.pagado) : <span className="suave">—</span>}</td>
                <td className="der"><b>{Number(c.pendiente) ? rd(c.pendiente) : "—"}</b></td>
                <td className={ESTADO[c.estado][1]}>{ESTADO[c.estado][0]}{c.diasAtraso > 0 && ` · ${c.diasAtraso} d`}</td>
                <td className="der">{Number(c.moraDevengada) ? <>{rd(c.moraDevengada)}{Number(c.moraCobrada) > 0 && <div className="suave pequeno">cobrada {rd(c.moraCobrada)}</div>}</> : <span className="suave">—</span>}</td>
              </tr>
            ))}</tbody>
          </table>
          {(activo.piezas?.length ?? 0) > 0 && (
            <details style={{ marginTop: 6 }}>
              <summary className="pequeno">Piezas, series y garantía ({activo.piezas!.length})</summary>
              <PiezasContrato piezas={activo.piezas!} />
            </details>
          )}
          <div className="fila-acciones no-imprimir">
            <button className="boton chico" onClick={() => setImprimir(activo)}>Tabla de amortización</button>
            <button className="boton chico" onClick={() => setLegal(activo)}>Contrato y pagaré</button>
            <button className="boton chico" onClick={() => setCuenta(activo)}>Estado de cuenta</button>
            {puede("admin.cxc") && activo.ventaId && <button className="boton chico" onClick={() => setPago({ plan: activo, tipo: "capital" })}>Abono a capital</button>}
            {puede("admin.cxc") && activo.ventaId && <button className="boton chico" onClick={() => setPago({ plan: activo, tipo: "saldar" })}>Saldar contrato</button>}
            {puede("admin.cxc") && Number(activo.moraPorCobrar) > 0 && <button className="boton primario chico" onClick={() => mora(activo)}>Cobrar mora ({rd(activo.moraPorCobrar)})</button>}
            {puede("admin.cxc") && activo.ventaId && <button className="boton chico" onClick={() => setFinanciar({ facturas: activo.ventaIds?.length ? activo.ventaIds : [activo.ventaId!] })}>Refinanciar</button>}
            {puede("admin.cxc") && <button className="boton chico" onClick={() => cancelar(activo)}>Cancelar contrato</button>}
          </div>
        </div>
      ))}
      {activos.length > 0 && <p className="suave pequeno no-imprimir" style={{ margin: "0 0 6px" }}>Lo que se abona a la factura de un contrato se aplica a sus cuotas por orden (primero la mora cargada). Para perdonar mora use «Ajuste».</p>}
      {puede("admin.cxc") && Number(saldo) > 0 && !financiar && (
        <div className="fila-acciones no-imprimir">
          <button className="boton chico" onClick={() => setFinanciar({ facturas: [] })}>Refinanciar o consolidar facturas</button>
          {!conDeudaGeneral && <button className="boton chico" onClick={() => setFinanciar("deuda")}>Financiar la deuda general</button>}
        </div>
      )}
      {financiar && <FormFinanciar key={JSON.stringify(financiar)} clienteId={clienteId} saldo={saldo} facturas={financiar === "deuda" ? undefined : financiar.facturas} onCerrar={() => setFinanciar(false)} onListo={() => { setFinanciar(false); setMsg({ t: "Contrato creado. El interés ya está en el estado de cuenta.", tipo: "ok" }); cambio(); }} />}
      {historial.length > 0 && <p className="suave pequeno" style={{ marginTop: 6 }}>Contratos cerrados: {historial.map((p) => `${p.contrato} ${p.nombre} (${p.estado === "PAGADO" ? "pagado" : p.estado === "REFINANCIADO" ? `refinanciado en ${p.refinanciadoEn ?? "otro contrato"}` : p.estado === "RECUPERADO" ? "mercancía recuperada" : "cancelado"})`).join(", ")}</p>}
      {pago && <PagoContrato clienteId={clienteId} plan={pago.plan} tipo={pago.tipo} onCerrar={() => setPago(null)}
        onListo={(t) => { setPago(null); setMsg({ t, tipo: "ok" }); cambio(); }} />}
      {cuenta && <EstadoCuentaContrato clienteId={clienteId} plan={cuenta} onCerrar={() => setCuenta(null)} />}
      {legal && <DocumentoLegal clienteId={clienteId} plan={legal} onCerrar={() => setLegal(null)} />}
      {imprimir && <TablaAmortizacion plan={imprimir} empresa={empresa} cliente={cliente} onCerrar={() => setImprimir(null)} />}
    </div>
  );
}

/** Abono a capital (acorta el plazo o baja la cuota) o cancelación anticipada (salda todo, con el interés completo) */
function PagoContrato({ clienteId, plan, tipo, onCerrar, onListo }: { clienteId: string; plan: Plan; tipo: "capital" | "saldar"; onCerrar: () => void; onListo: (t: string) => void }) {
  const saldar = useDatos<{ cuotas: string; moraPorCargar: string; total: string }>(tipo === "saldar" ? `/central/cxc/${clienteId}/planes/${plan.id}/saldar` : null);
  const [monto, setMonto] = useState("");
  const [modo, setModo] = useState<"PLAZO" | "CUOTA">("PLAZO");
  const cfg = useDatos<{ abonoCapitalModo: "PLAZO" | "CUOTA" | "ELEGIR" }>(tipo === "capital" ? "/central/cxc/config/credito" : null);
  const modoCfg = cfg.datos?.abonoCapitalModo ?? "PLAZO";
  const [formaPago, setFormaPago] = useState("EFECTIVO");
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const libres = plan.calendario.filter((c) => Number(c.pagado) === 0);
  const maximo = libres.reduce((a, c) => a + Number(c.monto), 0);
  const alDia = plan.vencidas === 0 && Number(plan.moraPorCobrar) === 0;
  const pagar = async () => {
    setError(""); setEnviando(true);
    try {
      const cuerpo = { formaPago, ...(referencia.trim() ? { referencia: referencia.trim() } : {}) };
      const r = tipo === "capital"
        ? await api<{ recibo: string; cuotasQuedan: number; modo?: string }>(`/central/cxc/${clienteId}/planes/${plan.id}/abono-capital`, { cuerpo: { ...cuerpo, monto: Number(monto).toFixed(2), ...(modoCfg === "ELEGIR" ? { modo } : {}) } })
        : await api<{ recibo: string; cuotasQuedan?: number; modo?: string }>(`/central/cxc/${clienteId}/planes/${plan.id}/saldar`, { cuerpo: { ...cuerpo, monto: saldar.datos!.total } });
      onListo(tipo === "capital"
        ? `Abono a capital registrado (recibo ${r.recibo}). ${(r.modo ?? modo) === "PLAZO" ? `La cuota sigue igual; quedan ${r.cuotasQuedan ?? 0} cuotas.` : "Las cuotas que faltan bajaron."}`
        : `Contrato ${plan.contrato} saldado (recibo ${r.recibo}).`);
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 520 }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{tipo === "capital" ? "Abono a capital" : "Saldar contrato"} · {plan.contrato}</h3>
        {tipo === "capital" ? (
          !alDia ? <Aviso texto="El contrato tiene cuotas vencidas o mora por cobrar: póngalo al día antes de abonar a capital." /> : (
            <>
              <p className="suave pequeno" style={{ marginTop: 0 }}>El interés se cobra completo: el abono rebaja las cuotas que todavía no tienen nada pagado (hasta {rd(maximo)}).</p>
              <label className="campo"><span>Monto</span><input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} /></label>
              {modoCfg === "ELEGIR" ? (
                <div className="fila-acciones" style={{ marginTop: 4 }}>
                  <label className="interruptor"><input type="radio" checked={modo === "PLAZO"} onChange={() => setModo("PLAZO")} /><span>Cuota fija, acortar el plazo</span></label>
                  <label className="interruptor"><input type="radio" checked={modo === "CUOTA"} onChange={() => setModo("CUOTA")} /><span>Bajar la cuota (mismo plazo)</span></label>
                </div>
              ) : <p className="suave pequeno">{modoCfg === "PLAZO" ? "La cuota sigue igual: el abono rebaja desde la última cuota y el contrato termina antes." : "El plazo sigue igual: el abono baja las cuotas que faltan."}</p>}
            </>
          )
        ) : (
          saldar.datos ? (
            <p style={{ marginTop: 0 }}>Para saldar hoy: <b>{rd(saldar.datos.total)}</b>
              <span className="suave pequeno"><br />Todas las cuotas que faltan ({plan.calendario.filter((c) => Number(c.pendiente) > 0).length}), completas con su interés: pagar antes no da descuento{Number(saldar.datos.moraPorCargar) > 0 ? `, y ${rd(saldar.datos.moraPorCargar)} de mora` : ""}.</span></p>
          ) : <Aviso texto={saldar.error} />
        )}
        <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "end" }}>
          <label className="campo"><span>Forma de pago</span>
            <select value={formaPago} onChange={(e) => setFormaPago(e.target.value)}>
              <option value="EFECTIVO">Efectivo</option><option value="TARJETA">Tarjeta</option><option value="TRANSFERENCIA">Transferencia</option><option value="CHEQUE">Cheque</option>
            </select></label>
          {formaPago !== "EFECTIVO" && <label className="campo"><span>Referencia</span><input value={referencia} onChange={(e) => setReferencia(e.target.value)} /></label>}
        </div>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={enviando || (tipo === "capital" ? !alDia || !(Number(monto) > 0) || Number(monto) > maximo : !saldar.datos)} onClick={pagar}>
            {tipo === "capital" ? "Registrar abono" : "Saldar"}</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

/** Piezas del contrato: producto, series y hasta cuándo tiene garantía cada una */
function PiezasContrato({ piezas }: { piezas: NonNullable<Plan["piezas"]> }) {
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santo_Domingo" });
  const garantia = (h: string | null) => !h ? <span className="suave">Sin garantía</span>
    : <span className={h < hoy ? "texto-alerta" : undefined}>{dia(h)}{h < hoy ? " (vencida)" : ""}</span>;
  return (
    <table className="tabla" style={{ marginBottom: 10 }}>
      <thead><tr><th>Pieza</th><th className="der">Cant.</th><th>Serie</th><th>Garantía hasta</th></tr></thead>
      <tbody>{piezas.flatMap((x) => x.series.length
        ? x.series.map((sr, i) => <tr key={x.id + sr.serie}><td>{i === 0 ? x.producto : ""}</td><td className="der">{i === 0 ? Number(x.cantidad) : ""}</td><td>{sr.serie}</td><td>{garantia(sr.garantiaHasta ?? x.garantiaHasta)}</td></tr>)
        : [<tr key={x.id}><td>{x.producto}</td><td className="der">{Number(x.cantidad)}</td><td className="suave">—</td><td>{garantia(x.garantiaHasta)}</td></tr>])}</tbody>
    </table>
  );
}

/** Reparte un monto en n partes iguales; el centavo que sobra va en la última (igual que las cuotas) */
const repartir = (total: number, n: number) => {
  const cent = Math.round(total * 100), base = Math.floor(cent / n);
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? cent - base * (n - 1) : base) / 100);
};

/** Tabla de amortización del contrato, para imprimir y firmar: cada cuota con su parte de capital y de interés y el saldo que queda */
function TablaAmortizacion({ plan, empresa, cliente, onCerrar }: { plan: Plan; empresa?: string; cliente?: { nombre: string; documento?: string | null; telefono?: string | null }; onCerrar: () => void }) {
  const n = plan.calendario.length || 1;
  const caps = repartir(Number(plan.capital), n), ints = repartir(Number(plan.interes), n);
  let saldo = Number(plan.total);
  const filas = plan.calendario.map((c, i) => { saldo = Math.round((saldo - Number(c.monto)) * 100) / 100; return { ...c, capital: caps[i], interes: ints[i], saldo: Math.max(0, saldo) }; });
  const imprimir = () => {
    document.body.classList.add("imprimir-solo");
    const quitar = () => { document.body.classList.remove("imprimir-solo"); window.removeEventListener("afterprint", quitar); };
    window.addEventListener("afterprint", quitar);
    window.print();
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" onMouseDown={(e) => e.stopPropagation()}>
        <div className="tabla-contrato imprimible-solo">
          <div className="fila-acciones" style={{ marginTop: 0 }}>
            <div><div className="conduce-empresa">{empresa ?? ""}</div><h2 style={{ margin: "2px 0" }}>Contrato de financiamiento {plan.contrato}</h2></div>
          </div>
          <div className="datos">
            <div><span className="suave">Cliente:</span> <b>{cliente?.nombre ?? ""}</b>{cliente?.documento ? ` · ${cliente.documento}` : ""}</div>
            {cliente?.telefono && <div><span className="suave">Teléfono:</span> {cliente.telefono}</div>}
            <div><span className="suave">Fecha:</span> {new Date(plan.creadoEn).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" })}</div>
            {plan.facturas && plan.facturas.length > 1 ? <div><span className="suave">Facturas:</span> {plan.facturas.join(", ")}</div> : plan.factura && <div><span className="suave">Factura:</span> {plan.factura}</div>}
            {Number(plan.contado ?? 0) > 0 && <div><span className="suave">Pagado de contado (no financiado):</span> {rd(plan.contado!)}</div>}
            {Number(plan.inicial) > 0 && <div><span className="suave">Inicial pagada:</span> {rd(plan.inicial)}</div>}
            <div><span className="suave">Financiado:</span> {rd(plan.capital)}</div>
            <div><span className="suave">Interés fijo:</span> {plan.interesPct}% · {rd(plan.interes)}</div>
            <div><span className="suave">Total a pagar:</span> <b>{rd(plan.total)}</b></div>
            <div><span className="suave">Cuotas:</span> {plan.cuotas} {FREC[plan.frecuencia as keyof typeof FREC]}es de {rd(plan.calendario[0]?.monto ?? 0)}</div>
            {Number(plan.moraPct) > 0 && <div><span className="suave">Mora:</span> {plan.moraPct}% mensual sobre la cuota vencida{plan.diasGracia ? ` después de ${plan.diasGracia} días de gracia` : ""}</div>}
            {plan.garanteNombre && <div><span className="suave">Garante:</span> {plan.garanteNombre}{plan.garanteDocumento ? ` · ${plan.garanteDocumento}` : ""}{plan.garanteTelefono ? ` · ${plan.garanteTelefono}` : ""}</div>}
          </div>
          {(plan.piezas?.length ?? 0) > 0 && (
            <>
              <b>Piezas del contrato (series y garantía)</b>
              <PiezasContrato piezas={plan.piezas!} />
            </>
          )}
          {!(plan.piezas?.length) && plan.productos && plan.productos.length > 0 && (
            <>
              <b>Productos financiados</b>
              <table className="tabla" style={{ marginBottom: 10 }}>
                <thead><tr><th>Producto</th><th className="der">Cant.</th><th className="der">Total</th></tr></thead>
                <tbody>{plan.productos.map((x, i) => <tr key={i}><td>{x.descripcion}</td><td className="der">{Number(x.cantidad)}</td><td className="der">{rd(x.total)}</td></tr>)}</tbody>
              </table>
            </>
          )}
          <table className="tabla">
            <thead><tr><th>Cuota</th><th>Vence</th><th className="der">Capital</th><th className="der">Interés</th><th className="der">Cuota</th><th className="der">Saldo</th></tr></thead>
            <tbody>{filas.map((f) => (
              <tr key={f.numero}><td>{f.numero}</td><td>{dia(f.vence)}</td><td className="der">{rd(f.capital)}</td><td className="der">{rd(f.interes)}</td><td className="der"><b>{rd(f.monto)}</b></td><td className="der">{rd(f.saldo)}</td></tr>
            ))}</tbody>
            <tfoot><tr><th colSpan={2}>Total</th><th className="der">{rd(plan.capital)}</th><th className="der">{rd(plan.interes)}</th><th className="der">{rd(plan.total)}</th><th /></tr></tfoot>
          </table>
          <div className="firmas"><div>Cliente</div>{plan.garanteNombre ? <div>Garante</div> : <span />}<div>Por la empresa</div></div>
        </div>
        <div className="fila-acciones no-imprimir">
          <button className="boton primario" onClick={imprimir}>Imprimir</button>
          <button className="boton" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

interface FacturaPend { ventaId: string; factura: number; documento: string | null; fecha: string; pendiente: string; contrato: string | null }
/**
 * Financiar en un contrato. Sin `facturas`: la deuda general del cliente. Con `facturas` (refinanciar / consolidar): se eligen facturas y
 * todo lo que deben (con el interés pendiente de sus contratos y la mora) pasa a un contrato nuevo; los contratos anteriores quedan refinanciados.
 */
function FormFinanciar({ clienteId, saldo, onCerrar, onListo, facturas }: { clienteId: string; saldo: string; onCerrar: () => void; onListo: () => void; facturas?: string[] }) {
  const cat = useDatos<Catalogo[]>("/central/cxc/config/planes");
  const refi = !!facturas;
  const pend = useDatos<FacturaPend[]>(refi ? `/central/cxc/${clienteId}/facturas` : null);
  const [elegidas, setElegidas] = useState<string[]>(facturas ?? []);
  const alternar = (id: string) => { setVista(null); setElegidas((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id])); };
  const [planId, setPlanId] = useState("");
  const [cuotas, setCuotas] = useState("");
  const [frecuencia, setFrecuencia] = useState<Catalogo["frecuencia"]>("MENSUAL");
  const [interes, setInteres] = useState("");
  const [capital, setCapital] = useState(saldo);
  const [primera, setPrimera] = useState("");
  const [vista, setVista] = useState<{ capital: string; interes: string; total: string; cuotas: { numero: number; vence: string; monto: string }[]; refinancia?: string[]; baseInteres?: string | null } | null>(null);
  const [error, setError] = useState("");
  const elegido = cat.datos?.find((c) => c.id === planId);
  const cuerpo = () => ({
    ...(planId ? { planId } : {}), ...(cuotas ? { cuotas: Number(cuotas) } : {}), ...(!planId || elegido ? { frecuencia } : {}), ...(interes !== "" ? { interesPct: Number(interes) } : {}),
    ...(refi ? { ventaIds: elegidas } : { capital: Number(capital).toFixed(2) }), ...(primera ? { primeraCuota: primera } : {}),
  });
  const elegir = (id: string) => {
    setPlanId(id); setVista(null);
    const p = cat.datos?.find((c) => c.id === id);
    if (p) { setCuotas(String(p.cuotas)); setFrecuencia(p.frecuencia); setInteres(String(p.interesPct)); }
  };
  const ver = async () => { setError(""); try { setVista(await api(`/central/cxc/${clienteId}/planes/previsualizar`, { cuerpo: cuerpo() })); } catch (e) { setVista(null); setError((e as Error).message); } };
  const crear = async () => { setError(""); try { await api(`/central/cxc/${clienteId}/planes`, { cuerpo: cuerpo() }); onListo(); } catch (e) { setError((e as Error).message); } };
  return (
    <div className="panel no-imprimir" style={{ marginTop: 8 }}>
      <b>{refi ? "Refinanciar o consolidar" : "Financiar la deuda en cuotas"}</b>
      {refi && (
        <>
          <p className="suave pequeno" style={{ margin: "4px 0" }}>Elija las facturas. Todo lo que deben (incluido el interés que falta de sus contratos y la mora) pasa a un contrato nuevo; el interés nuevo se cobra solo sobre el capital. Los contratos anteriores quedan refinanciados.</p>
          <table className="tabla"><thead><tr><th /><th>Factura</th><th>Fecha</th><th>Contrato</th><th className="der">Debe</th></tr></thead>
            <tbody>{(pend.datos ?? []).map((f) => (
              <tr key={f.ventaId} onClick={() => alternar(f.ventaId)} style={{ cursor: "pointer" }}>
                <td><input type="checkbox" checked={elegidas.includes(f.ventaId)} readOnly /></td><td>{f.documento ?? `Nº ${f.factura}`}</td><td>{dia(f.fecha.slice(0, 10))}</td>
                <td>{f.contrato ?? <span className="suave">—</span>}</td><td className="der">{rd(f.pendiente)}</td>
              </tr>
            ))}</tbody></table>
          <p style={{ margin: "4px 0" }}>Deben: <b>{rd((pend.datos ?? []).filter((f) => elegidas.includes(f.ventaId)).reduce((a, f) => a + Number(f.pendiente), 0))}</b></p>
        </>
      )}
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "end" }}>
        <label className="campo"><span>Plan</span>
          <select value={planId} onChange={(e) => elegir(e.target.value)}>
            <option value="">A medida</option>
            {(cat.datos ?? []).filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
          </select></label>
        <label className="campo"><span>Cuotas</span><input inputMode="numeric" value={cuotas} onChange={(e) => { setCuotas(e.target.value.replace(/\D/g, "")); setVista(null); }} style={{ width: 80 }} /></label>
        <label className="campo"><span>Frecuencia</span>
          <select value={frecuencia} onChange={(e) => { setFrecuencia(e.target.value as Catalogo["frecuencia"]); setVista(null); }}>
            <option value="SEMANAL">Semanal</option><option value="QUINCENAL">Quincenal</option><option value="MENSUAL">Mensual</option>
          </select></label>
        <label className="campo"><span>Interés total %</span><input inputMode="decimal" value={interes} onChange={(e) => { setInteres(e.target.value.replace(/[^\d.]/g, "")); setVista(null); }} style={{ width: 90 }} /></label>
        {!refi && <label className="campo"><span>Monto a financiar</span><input inputMode="decimal" value={capital} onChange={(e) => { setCapital(e.target.value.replace(/[^\d.]/g, "")); setVista(null); }} style={{ width: 130 }} /></label>}
        <label className="campo"><span>Primera cuota (opcional)</span><input type="date" value={primera} onChange={(e) => { setPrimera(e.target.value); setVista(null); }} /></label>
      </div>
      <p className="suave pequeno" style={{ margin: "4px 0" }}>El interés es fijo sobre el monto financiado y se reparte en cuotas iguales.{refi ? "" : ` Hasta ${rd(saldo)} (lo que debe hoy).`}</p>
      {error && <Aviso texto={error} />}
      {vista && (
        <>
          <p style={{ margin: "6px 0" }}>Financia {rd(vista.capital)} + interés {rd(vista.interes)}{vista.baseInteres && Number(vista.baseInteres) !== Number(vista.capital) ? <span className="suave"> (solo sobre el capital que se debía: {rd(vista.baseInteres)})</span> : null} = <b>{rd(vista.total)}</b>{vista.refinancia?.length ? <span className="suave"> · cierra {vista.refinancia.join(", ")}</span> : null}</p>
          <table className="tabla"><thead><tr><th>Cuota</th><th>Vence</th><th className="der">Monto</th></tr></thead>
            <tbody>{vista.cuotas.map((c) => <tr key={c.numero}><td>{c.numero}</td><td>{dia(c.vence)}</td><td className="der">{rd(c.monto)}</td></tr>)}</tbody></table>
        </>
      )}
      <div className="fila-acciones">
        <button className="boton" disabled={(refi ? !elegidas.length : !(Number(capital) > 0)) || !(Number(cuotas) > 0) || interes === ""} onClick={ver}>Ver cuotas</button>
        <button className="boton primario" disabled={!vista} onClick={crear}>{refi ? "Crear contrato nuevo" : "Crear contrato"}</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

/** Configuración de la empresa: mora y planes predefinidos */
export function ConfigCredito({ onCerrar }: { onCerrar: () => void }) {
  const cfg = useDatos<{ moraPct: string; diasGracia: number; abonoCapitalModo: "PLAZO" | "CUOTA" | "ELEGIR" }>("/central/cxc/config/credito");
  const cat = useDatos<Catalogo[]>("/central/cxc/config/planes");
  const [mora, setMora] = useState<string | null>(null);
  const [gracia, setGracia] = useState<string | null>(null);
  const [modoCap, setModoCap] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState({ nombre: "", cuotas: "", frecuencia: "MENSUAL" as Catalogo["frecuencia"], interesPct: "" });
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const guardarMora = async () => {
    try { await api("/central/cxc/config/credito", { metodo: "PUT", cuerpo: { moraPct: Number(mora ?? cfg.datos?.moraPct ?? 0), diasGracia: Number(gracia ?? cfg.datos?.diasGracia ?? 0), abonoCapitalModo: modoCap ?? cfg.datos?.abonoCapitalModo ?? "PLAZO" } }); setMsg({ t: "Guardado. La mora aplica a los contratos nuevos; el abono a capital, desde ya.", tipo: "ok" }); cfg.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const agregar = async () => {
    try { await api("/central/cxc/config/planes", { cuerpo: { nombre: nuevo.nombre, cuotas: Number(nuevo.cuotas), frecuencia: nuevo.frecuencia, interesPct: Number(nuevo.interesPct || 0) } }); setNuevo({ nombre: "", cuotas: "", frecuencia: "MENSUAL", interesPct: "" }); setMsg(null); cat.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const alternar = async (p: Catalogo) => {
    try { await api(`/central/cxc/config/planes/${p.id}`, { metodo: "PUT", cuerpo: { nombre: p.nombre, cuotas: p.cuotas, frecuencia: p.frecuencia, interesPct: Number(p.interesPct), activo: !p.activo } }); cat.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" onMouseDown={(e) => e.stopPropagation()}>
        <div className="fila-acciones" style={{ marginTop: 0 }}><h2 style={{ margin: 0 }}>Planes de cuotas y mora</h2><span className="flex" /><button className="boton chico" onClick={onCerrar}>Cerrar</button></div>
        {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
        <h3 style={{ margin: "12px 0 6px" }}>Mora por atraso</h3>
        <div className="fila-acciones" style={{ alignItems: "end", flexWrap: "wrap" }}>
          <label className="campo"><span>% mensual sobre lo vencido</span><input inputMode="decimal" value={mora ?? cfg.datos?.moraPct ?? ""} onChange={(e) => setMora(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 120 }} /></label>
          <label className="campo"><span>Días de gracia</span><input inputMode="numeric" value={gracia ?? String(cfg.datos?.diasGracia ?? "")} onChange={(e) => setGracia(e.target.value.replace(/\D/g, ""))} style={{ width: 90 }} /></label>
          <label className="campo"><span>Abono a capital</span>
            <select value={modoCap ?? cfg.datos?.abonoCapitalModo ?? "PLAZO"} onChange={(e) => setModoCap(e.target.value)}>
              <option value="PLAZO">Cuota fija, se acorta el plazo</option>
              <option value="CUOTA">Mismo plazo, baja la cuota</option>
              <option value="ELEGIR">Se elige en cada abono</option>
            </select></label>
          <button className="boton primario" onClick={guardarMora}>Guardar</button>
        </div>
        <p className="suave pequeno">0 = no cobrar mora. Se calcula por día sobre la cuota vencida y se carga al estado de cuenta con «Cobrar mora». Aplica a los planes nuevos.</p>
        <h3 style={{ margin: "12px 0 6px" }}>Planes predefinidos</h3>
        <table className="tabla">
          <thead><tr><th>Plan</th><th className="der">Cuotas</th><th>Frecuencia</th><th className="der">Interés fijo</th><th /></tr></thead>
          <tbody>{(cat.datos ?? []).map((p) => (
            <tr key={p.id} style={p.activo ? undefined : { opacity: 0.55 }}>
              <td>{p.nombre}</td><td className="der">{p.cuotas}</td><td>{FREC[p.frecuencia]}</td><td className="der">{p.interesPct}%</td>
              <td className="der"><button className="boton chico" onClick={() => alternar(p)}>{p.activo ? "Desactivar" : "Activar"}</button></td>
            </tr>
          ))}</tbody>
        </table>
        <div className="fila-acciones" style={{ alignItems: "end", flexWrap: "wrap" }}>
          <label className="campo"><span>Nombre</span><input value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="Ej. 6 cuotas mensuales" /></label>
          <label className="campo"><span>Cuotas</span><input inputMode="numeric" value={nuevo.cuotas} onChange={(e) => setNuevo({ ...nuevo, cuotas: e.target.value.replace(/\D/g, "") })} style={{ width: 80 }} /></label>
          <label className="campo"><span>Frecuencia</span>
            <select value={nuevo.frecuencia} onChange={(e) => setNuevo({ ...nuevo, frecuencia: e.target.value as Catalogo["frecuencia"] })}><option value="SEMANAL">Semanal</option><option value="QUINCENAL">Quincenal</option><option value="MENSUAL">Mensual</option></select></label>
          <label className="campo"><span>Interés total %</span><input inputMode="decimal" value={nuevo.interesPct} onChange={(e) => setNuevo({ ...nuevo, interesPct: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 90 }} /></label>
          <button className="boton primario" disabled={nuevo.nombre.trim().length < 2 || !(Number(nuevo.cuotas) > 0)} onClick={agregar}>Agregar plan</button>
        </div>
        <TextosContrato />
      </div>
    </div>
  );
}

/** Textos del contrato de venta condicional y del pagaré: la empresa los ajusta con su abogado; el sistema llena las {{variables}} */
function TextosContrato() {
  const t = useDatos<{ contrato: string; pagare: string; propio: { contrato: boolean; pagare: boolean }; modelos: { contrato: string; pagare: string } }>("/central/cxc/config/contrato");
  const [abierto, setAbierto] = useState(false);
  const [contrato, setContrato] = useState<string | null>(null);
  const [pagare, setPagare] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const guardar = async () => {
    try {
      await api("/central/cxc/config/contrato", { metodo: "PUT", cuerpo: { contrato: contrato ?? t.datos!.contrato, pagare: pagare ?? t.datos!.pagare } });
      setMsg({ t: "Textos guardados. Se usan al imprimir cualquier contrato, también los ya hechos.", tipo: "ok" }); t.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  if (!t.datos) return null;
  return (
    <>
      <h3 style={{ margin: "16px 0 6px" }}>Contrato y pagaré</h3>
      <p className="suave pequeno" style={{ margin: "0 0 6px" }}>
        {t.datos.propio.contrato || t.datos.propio.pagare ? "Usa sus propios textos." : "Usa el modelo del sistema (venta condicional, Ley 483). Revíselo con su abogado y ajústelo a su tienda."}
      </p>
      {!abierto ? <button className="boton chico" onClick={() => setAbierto(true)}>Ver y editar los textos</button> : (
        <>
          {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
          <label className="campo"><span>Contrato</span>
            <textarea rows={14} value={contrato ?? t.datos.contrato} onChange={(e) => setContrato(e.target.value)} style={{ width: "100%", fontFamily: "inherit" }} /></label>
          <label className="campo"><span>Pagaré</span>
            <textarea rows={9} value={pagare ?? t.datos.pagare} onChange={(e) => setPagare(e.target.value)} style={{ width: "100%", fontFamily: "inherit" }} /></label>
          <details><summary className="pequeno">Variables que puede usar</summary>
            <p className="pequeno" style={{ columns: 2 }}>{VARIABLES_CONTRATO.map(([k, d]) => <span key={k} style={{ display: "block" }}><code>{`{{${k}}}`}</code> {d}</span>)}</p>
          </details>
          <div className="fila-acciones">
            <button className="boton primario" onClick={guardar}>Guardar textos</button>
            <button className="boton" onClick={() => { setContrato(t.datos!.modelos.contrato); setPagare(t.datos!.modelos.pagare); }}>Volver al modelo</button>
          </div>
        </>
      )}
    </>
  );
}

interface EstadoCuenta {
  hoy: string; empresa: { nombre: string; rnc: string | null; telefono: string | null }; cliente: { nombre: string; documento: string | null; telefono: string | null };
  contrato: string; plan: string; inicio: string; estado: string; capital: string; interes: string; total: string; inicial: string;
  pagado: string; pendiente: string; vencido: string; cuotasVencidas: number; moraPorCobrar: string; diasAtraso: number;
  proxima: { numero: number; vence: string; monto: string } | null; calendario: Cuota[];
  pagos: { fecha: string; concepto: string | null; forma: string | null; monto: string; tipo: string }[];
}
/** Estado de cuenta del contrato para el cliente: imprimir o mandar el resumen por WhatsApp */
function EstadoCuentaContrato({ clienteId, plan, onCerrar }: { clienteId: string; plan: Plan; onCerrar: () => void }) {
  const d = useDatos<EstadoCuenta>(`/central/cxc/${clienteId}/planes/${plan.id}/estado-cuenta`);
  const [correo, setCorreo] = useState<{ abierto: boolean; para: string; enviando: boolean; msg: string; ok: boolean }>({ abierto: false, para: "", enviando: false, msg: "", ok: false });
  const enviarCorreo = async () => {
    setCorreo((c) => ({ ...c, enviando: true, msg: "" }));
    try {
      const r = await api<{ para: string }>(`/central/cxc/${clienteId}/planes/${plan.id}/estado-cuenta/correo`, { cuerpo: correo.para.trim() ? { para: correo.para.trim() } : {} });
      setCorreo({ abierto: false, para: "", enviando: false, msg: `Estado de cuenta enviado a ${r.para}.`, ok: true });
    } catch (e) { setCorreo((c) => ({ ...c, enviando: false, msg: (e as Error).message, ok: false })); }
  };
  const imprimir = () => {
    document.body.classList.add("imprimir-solo");
    const quitar = () => { document.body.classList.remove("imprimir-solo"); window.removeEventListener("afterprint", quitar); };
    window.addEventListener("afterprint", quitar);
    window.print();
  };
  const x = d.datos;
  const resumenTexto = x ? [
    `Estado de cuenta ${x.contrato} · ${x.empresa.nombre}`,
    `${x.cliente.nombre}`,
    `Total del contrato: ${rd(x.total)}`, `Pagado: ${rd(x.pagado)}`, `Le falta: ${rd(x.pendiente)}`,
    Number(x.vencido) > 0 ? `Vencido: ${rd(x.vencido)} (${x.cuotasVencidas} cuota${x.cuotasVencidas === 1 ? "" : "s"})` : "Está al día. ¡Gracias!",
    Number(x.moraPorCobrar) > 0 ? `Recargo por atraso: ${rd(x.moraPorCobrar)}` : "",
    x.proxima ? `Próxima cuota: ${rd(x.proxima.monto)} el ${dia(x.proxima.vence)}` : "",
  ].filter(Boolean).join("\n") : "";
  const wa = x ? enlaceWhatsApp(x.cliente.telefono, resumenTexto) : null;
  const recordatorio = x ? enlaceWhatsApp(x.cliente.telefono, textoRecordatorio({ empresa: x.empresa.nombre, cliente: x.cliente.nombre, contrato: x.contrato,
    vencido: x.vencido, cuotasVencidas: x.cuotasVencidas, diasAtraso: x.diasAtraso, proxima: x.proxima, moraPorCobrar: x.moraPorCobrar })) : null;
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" onMouseDown={(e) => e.stopPropagation()}>
        <Aviso texto={d.error} />
        {x && (
          <div className="tabla-contrato imprimible-solo">
            <div className="conduce-empresa">{x.empresa.nombre}{x.empresa.rnc ? ` · RNC ${x.empresa.rnc}` : ""}{x.empresa.telefono ? ` · ${x.empresa.telefono}` : ""}</div>
            <h2 style={{ margin: "2px 0" }}>Estado de cuenta · {x.contrato}</h2>
            <div className="datos">
              <div><span className="suave">Cliente:</span> <b>{x.cliente.nombre}</b>{x.cliente.documento ? ` · ${x.cliente.documento}` : ""}</div>
              <div><span className="suave">Fecha:</span> {dia(x.hoy)}</div>
              <div><span className="suave">Contrato del:</span> {dia(x.inicio)} · {x.plan}</div>
              <div><span className="suave">Total del contrato:</span> {rd(x.total)}</div>
              <div><span className="suave">Pagado:</span> {rd(x.pagado)}</div>
              <div><span className="suave">Le falta:</span> <b>{rd(x.pendiente)}</b></div>
              {Number(x.vencido) > 0 && <div className="texto-alerta"><span>Vencido:</span> <b>{rd(x.vencido)}</b> ({x.cuotasVencidas} cuota{x.cuotasVencidas === 1 ? "" : "s"}, {x.diasAtraso} días)</div>}
              {Number(x.moraPorCobrar) > 0 && <div><span className="suave">Recargo por atraso:</span> {rd(x.moraPorCobrar)}</div>}
              {x.proxima && <div><span className="suave">Próxima cuota:</span> <b>{rd(x.proxima.monto)}</b> el {dia(x.proxima.vence)}</div>}
            </div>
            <table className="tabla">
              <thead><tr><th>Cuota</th><th>Vence</th><th className="der">Monto</th><th className="der">Pagado</th><th className="der">Falta</th><th>Estado</th></tr></thead>
              <tbody>{x.calendario.map((c) => (
                <tr key={c.numero}><td>{c.numero}</td><td>{dia(c.vence)}</td><td className="der">{rd(c.monto)}</td><td className="der">{Number(c.pagado) ? rd(c.pagado) : "—"}</td>
                  <td className="der">{Number(c.pendiente) ? rd(c.pendiente) : "—"}</td><td>{ESTADO[c.estado][0]}</td></tr>
              ))}</tbody>
            </table>
            {x.pagos.length > 0 && (
              <>
                <b style={{ display: "block", marginTop: 10 }}>Pagos recibidos</b>
                <table className="tabla">
                  <thead><tr><th>Fecha</th><th>Detalle</th><th className="der">Monto</th></tr></thead>
                  <tbody>{x.pagos.map((g, i) => (
                    <tr key={i}><td>{dia(g.fecha)}</td><td>{g.concepto ?? (g.tipo === "ABONO" ? "Abono" : Number(g.monto) > 0 ? "Devolución de mercancía" : "Ajuste")}{g.forma ? ` · ${g.forma.toLowerCase()}` : ""}</td>
                      <td className="der">{rd(g.monto)}</td></tr>
                  ))}</tbody>
                </table>
              </>
            )}
          </div>
        )}
        {correo.msg && <div className="no-imprimir"><Aviso texto={correo.msg} tipo={correo.ok ? "ok" : "error"} /></div>}
        {correo.abierto && (
          <div className="fila-acciones no-imprimir" style={{ alignItems: "end" }}>
            <label className="campo" style={{ flex: 1 }}><span>Correo del cliente (vacío: el que tiene guardado)</span>
              <input type="email" value={correo.para} onChange={(e) => setCorreo((c) => ({ ...c, para: e.target.value }))} placeholder="cliente@correo.com" /></label>
            <button className="boton primario" disabled={correo.enviando} onClick={enviarCorreo}>{correo.enviando ? "Enviando…" : "Enviar"}</button>
          </div>
        )}
        <div className="fila-acciones no-imprimir">
          <button className="boton primario" disabled={!x} onClick={imprimir}>Imprimir</button>
          <button className="boton" disabled={!x} onClick={() => setCorreo((c) => ({ ...c, abierto: !c.abierto, msg: "" }))}>Enviar por correo</button>
          {wa ? <a className="boton" href={wa} target="_blank" rel="noreferrer">Enviar resumen por WhatsApp</a> : x && <span className="suave pequeno">El cliente no tiene un teléfono válido para WhatsApp.</span>}
          {recordatorio && <a className="boton" href={recordatorio} target="_blank" rel="noreferrer">Recordatorio de cuota</a>}
          <button className="boton" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

/** Contrato de venta condicional y pagaré del contrato, llenos con sus datos, para imprimir y firmar */
function DocumentoLegal({ clienteId, plan, onCerrar }: { clienteId: string; plan: Plan; onCerrar: () => void }) {
  const d = useDatos<{ contrato: string; textoContrato: string; textoPagare: string; firmas: { cliente: string; garante: string | null; empresa: string } }>(
    `/central/cxc/${clienteId}/planes/${plan.id}/documento`);
  const imprimir = () => {
    document.body.classList.add("imprimir-solo");
    const quitar = () => { document.body.classList.remove("imprimir-solo"); window.removeEventListener("afterprint", quitar); };
    window.addEventListener("afterprint", quitar);
    window.print();
  };
  const firmas = (f: { cliente: string; garante: string | null; empresa: string }) => (
    <div className="firmas"><div>{f.cliente}<br /><span className="suave">El comprador</span></div>
      {f.garante ? <div>{f.garante}<br /><span className="suave">El garante</span></div> : <span />}
      <div>{f.empresa}<br /><span className="suave">La vendedora</span></div></div>
  );
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" onMouseDown={(e) => e.stopPropagation()}>
        <Aviso texto={d.error} />
        {d.datos && (
          <div className="tabla-contrato imprimible-solo" style={{ fontSize: 13.5, lineHeight: 1.5 }}>
            <div style={{ whiteSpace: "pre-wrap", textAlign: "justify" }}>{d.datos.textoContrato}</div>
            {firmas(d.datos.firmas)}
            <div style={{ breakBefore: "page", pageBreakBefore: "always", marginTop: 32, whiteSpace: "pre-wrap", textAlign: "justify" }}>{d.datos.textoPagare}</div>
            <div className="firmas"><div>{d.datos.firmas.cliente}<br /><span className="suave">El deudor</span></div>
              {d.datos.firmas.garante ? <div>{d.datos.firmas.garante}<br /><span className="suave">Garante solidario</span></div> : <span />}<span /></div>
          </div>
        )}
        <div className="fila-acciones no-imprimir">
          <button className="boton primario" disabled={!d.datos} onClick={imprimir}>Imprimir</button>
          <button className="boton" onClick={onCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}

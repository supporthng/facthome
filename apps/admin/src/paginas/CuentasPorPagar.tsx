import { useState } from "react";
import { api, hoy, num, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Cuentas por pagar: lo que se debe a cada proveedor por las compras a crédito, lo vencido y lo que vence esta semana.
 * Desde el proveedor se registran los pagos (repartidos de la factura más vieja a la más nueva, o a las facturas que se elijan),
 * se imprime el comprobante y se anula un pago con su motivo.
 */
interface Resumen {
  hoy: string;
  totales: { porPagar: string; vencido: string; venceSemana: string; proveedores: number; facturas: number };
  antiguedad: Record<"alDia" | "d30" | "d60" | "d90" | "dMas", string>;
  proximas: { compraId: string; proveedorId: string; proveedor: string; numeroFactura: string | null; vence: string; pendiente: string; diasAtraso: number; sucursal: string }[];
  proveedores: { proveedorId: string; proveedor: string; facturas: number; pendiente: string; vencido: string; proximoVence: string | null; diasMax: number }[];
}
interface Factura { compraId: string; numeroFactura: string | null; ncf: string | null; fecha: string; vence: string; total: string; pagado: string; pendiente: string; diasAtraso: number; sucursal: string }
interface Pago {
  id: string; numero: number; fecha: string; monto: string; forma: Forma; referencia: string | null; notas: string | null; anulado: boolean; motivoAnulacion: string | null; usuario: string | null; cuenta: string | null;
  aplicaciones: { compraId: string; numeroFactura: string | null; ncf: string | null; monto: string }[];
}
interface Detalle { proveedor: { id: string; nombre: string; rnc: string | null; telefono: string | null; diasCredito: number }; pendiente: string; pendientes: Factura[]; pagadas: Factura[]; pagos: Pago[] }
type Forma = "EFECTIVO" | "TRANSFERENCIA" | "CHEQUE" | "TARJETA" | "OTRO";
const FORMAS: Record<Forma, string> = { EFECTIVO: "Efectivo", TRANSFERENCIA: "Transferencia", CHEQUE: "Cheque", TARJETA: "Tarjeta", OTRO: "Otro" };
const fecha = (f: string | null) => (f ? f.slice(0, 10).split("-").reverse().join("/") : "—");
const comprobante = (n: number) => `PP-${String(n).padStart(5, "0")}`;
const factura = (f: { numeroFactura: string | null; ncf: string | null }) => [f.numeroFactura && `Fact. ${f.numeroFactura}`, f.ncf].filter(Boolean).join(" · ") || "Sin número";
const atraso = (d: number) => (d > 0 ? <span className={"cp-chip " + (d > 30 ? "rojo" : "ambar")}>{num(d)} días vencida</span> : <span className="cp-chip verde">Al día</span>);

export function CuentasPorPagar() {
  const r = useDatos<Resumen>("/central/cxp");
  const [ver, setVer] = useState<string | null>(null);
  const d = r.datos;
  const total = d ? Number(d.totales.porPagar) : 0;
  const ANT: [keyof Resumen["antiguedad"], string][] = [["alDia", "Al día"], ["d30", "1 a 30 días"], ["d60", "31 a 60"], ["d90", "61 a 90"], ["dMas", "Más de 90"]];
  return (
    <>
      <Encabezado titulo="Cuentas por pagar" descripcion="Lo que se debe a cada proveedor por las compras a crédito, sus vencimientos y los pagos." />
      <Aviso texto={r.error} />
      <div className="cp-indicadores">
        <div className="cp-ind"><span>Total por pagar</span><b>{rd(d?.totales.porPagar ?? 0)}</b><small>{num(d?.totales.facturas ?? 0)} facturas · {num(d?.totales.proveedores ?? 0)} proveedores</small></div>
        <div className="cp-ind rojo"><span>Vencido</span><b>{rd(d?.totales.vencido ?? 0)}</b><small>{total ? `${Math.round((Number(d!.totales.vencido) / total) * 100)} % de lo que se debe` : "—"}</small></div>
        <div className="cp-ind ambar"><span>Vence esta semana</span><b>{rd(d?.totales.venceSemana ?? 0)}</b><small>de hoy a 7 días</small></div>
      </div>
      {d && total > 0 && (
        <div className="tarjeta cp-antiguedad">
          <h2>Antigüedad de lo que se debe</h2>
          <div className="cp-barra-ant" role="img" aria-label={ANT.map(([k, t]) => `${t}: ${rd(d.antiguedad[k])}`).join(", ")}>
            {ANT.map(([k], i) => Number(d.antiguedad[k]) > 0 && <div key={k} className={"t" + i} style={{ width: `${(Number(d.antiguedad[k]) / total) * 100}%` }} />)}
          </div>
          <div className="cp-ant-leyenda">{ANT.map(([k, t], i) => <span key={k}><i className={"t" + i} />{t}<b>{rd(d.antiguedad[k])}</b></span>)}</div>
        </div>
      )}
      <div className="cp-cols">
        <section className="tarjeta" style={{ overflowX: "auto" }}>
          <h2>Proveedores</h2>
          <table className="tabla">
            <thead><tr><th>Proveedor</th><th className="der">Facturas</th><th className="der">Debe</th><th className="der">Vencido</th><th>Próximo vencimiento</th><th /></tr></thead>
            <tbody>
              {!d?.proveedores.length && <tr><td colSpan={6} className="suave">{r.cargando ? "Cargando…" : "No se le debe nada a ningún proveedor."}</td></tr>}
              {d?.proveedores.map((p) => (
                <tr key={p.proveedorId}>
                  <td><b>{p.proveedor}</b>{p.diasMax > 0 && <div>{atraso(p.diasMax)}</div>}</td>
                  <td className="der">{num(p.facturas)}</td>
                  <td className="der"><b>{rd(p.pendiente)}</b></td>
                  <td className="der">{Number(p.vencido) > 0 ? <span className="texto-alerta">{rd(p.vencido)}</span> : "—"}</td>
                  <td>{fecha(p.proximoVence)}</td>
                  <td className="der"><button className="boton chico primario" onClick={() => setVer(p.proveedorId)}>Ver y pagar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section className="tarjeta">
          <h2>Vencidas y por vencer (7 días)</h2>
          {!d?.proximas.length && <p className="suave">Nada vencido ni por vencer esta semana.</p>}
          <ul className="cp-proximas">
            {d?.proximas.map((f) => (
              <li key={f.compraId}>
                <button className="enlace" onClick={() => setVer(f.proveedorId)}><b>{f.proveedor}</b></button>
                <span className="suave pequeno">{f.numeroFactura ? `Fact. ${f.numeroFactura} · ` : ""}vence {fecha(f.vence)}</span>
                <b>{rd(f.pendiente)}</b>{atraso(f.diasAtraso)}
              </li>
            ))}
          </ul>
        </section>
      </div>
      {ver && <DetalleProveedor id={ver} onCerrar={() => setVer(null)} onCambio={() => r.recargar()} />}
    </>
  );
}

function DetalleProveedor({ id, onCerrar, onCambio }: { id: string; onCerrar: () => void; onCambio: () => void }) {
  const det = useDatos<Detalle>(`/central/cxp/proveedores/${id}`);
  const d = det.datos;
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [pagando, setPagando] = useState(false);
  const [imprimir, setImprimir] = useState<Pago | null>(null);
  const [dias, setDias] = useState<string | null>(null);
  const recargar = () => { det.recargar(); onCambio(); };
  const anular = async (p: Pago) => {
    const motivo = prompt(`¿Por qué se anula el pago ${comprobante(p.numero)} de ${rd(p.monto)}?`);
    if (!motivo || motivo.trim().length < 3) return;
    try { await api(`/central/cxp/pagos/${p.id}/anular`, { cuerpo: { motivo: motivo.trim() } }); setMsg({ t: `Pago ${comprobante(p.numero)} anulado: lo pendiente volvió a sus facturas.`, tipo: "ok" }); recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const guardarDias = async () => {
    try { await api(`/central/cxp/proveedores/${id}/dias-credito`, { metodo: "PUT", cuerpo: { dias: Number(dias) || 0 } }); setDias(null); det.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" style={{ maxHeight: "92vh", overflow: "auto", maxWidth: 980 }} onMouseDown={(e) => e.stopPropagation()}>
        {!d ? <p className="suave">{det.error || "Cargando…"}</p> : (<>
          <div className="cp-det-cab">
            <div><h3 style={{ margin: 0 }}>{d.proveedor.nombre}</h3>
              <span className="suave pequeno">{[d.proveedor.rnc && `RNC ${d.proveedor.rnc}`, d.proveedor.telefono].filter(Boolean).join(" · ")}</span></div>
            <div className="cp-det-total"><small>Se le debe</small><b>{rd(d.pendiente)}</b></div>
          </div>
          <p className="pequeno">
            Plazo habitual: {dias == null
              ? <><b>{d.proveedor.diasCredito ? `${d.proveedor.diasCredito} días` : "sin indicar"}</b> <button className="enlace pequeno" onClick={() => setDias(String(d.proveedor.diasCredito || ""))}>Cambiar</button></>
              : <><input inputMode="numeric" value={dias} onChange={(e) => setDias(e.target.value.replace(/\D/g, "").slice(0, 3))} style={{ width: 60 }} /> días <button className="boton chico" onClick={guardarDias}>Guardar</button></>}
            <span className="suave"> · Con él se calcula el vencimiento al registrar una compra a crédito.</span>
          </p>
          {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}

          <h4>Facturas pendientes</h4>
          <table className="tabla">
            <thead><tr><th>Factura</th><th>Fecha</th><th>Vence</th><th className="der">Total</th><th className="der">Pagado</th><th className="der">Pendiente</th><th /></tr></thead>
            <tbody>
              {!d.pendientes.length && <tr><td colSpan={7} className="suave">No hay facturas pendientes.</td></tr>}
              {d.pendientes.map((f) => (
                <tr key={f.compraId}><td>{factura(f)}<div className="suave pequeno">{f.sucursal}</div></td><td>{fecha(f.fecha)}</td><td>{fecha(f.vence)}</td>
                  <td className="der">{rd(f.total)}</td><td className="der">{rd(f.pagado)}</td><td className="der"><b>{rd(f.pendiente)}</b></td><td>{atraso(f.diasAtraso)}</td></tr>
              ))}
            </tbody>
          </table>
          {d.pendientes.length > 0 && !pagando && <div className="fila-acciones" style={{ marginTop: 8 }}><button className="boton primario" onClick={() => setPagando(true)}>Registrar pago</button></div>}
          {pagando && <FormPago proveedorId={id} facturas={d.pendientes} onCerrar={() => setPagando(false)}
            onListo={(p) => { setPagando(false); setMsg({ t: `Pago ${comprobante(p.numero)} registrado por ${rd(p.monto)}.`, tipo: "ok" }); recargar(); }} />}

          <h4>Pagos</h4>
          <table className="tabla">
            <thead><tr><th>Comprobante</th><th>Fecha</th><th>Forma</th><th>Aplicado a</th><th className="der">Monto</th><th /></tr></thead>
            <tbody>
              {!d.pagos.length && <tr><td colSpan={6} className="suave">Todavía no hay pagos.</td></tr>}
              {d.pagos.map((p) => (
                <tr key={p.id} className={p.anulado ? "cp-anulado" : ""}>
                  <td><b>{comprobante(p.numero)}</b>{p.anulado && <div className="texto-alerta pequeno">Anulado{p.motivoAnulacion ? `: ${p.motivoAnulacion}` : ""}</div>}</td>
                  <td>{fecha(p.fecha)}</td><td>{FORMAS[p.forma]}{p.referencia ? ` · ${p.referencia}` : ""}{p.cuenta && <div className="suave pequeno">De {p.cuenta}</div>}</td>
                  <td className="pequeno">{p.aplicaciones.map((a) => <div key={a.compraId}>{factura(a)}: {rd(a.monto)}</div>)}</td>
                  <td className="der"><b>{rd(p.monto)}</b></td>
                  <td className="der" style={{ whiteSpace: "nowrap" }}>
                    <button className="boton chico" onClick={() => setImprimir(p)}>Comprobante</button>{" "}
                    {!p.anulado && <button className="boton chico peligro" onClick={() => anular(p)}>Anular</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.pagadas.length > 0 && <p className="suave pequeno">Pagadas en los últimos 90 días: {d.pagadas.map(factura).join(", ")}.</p>}
          <div className="fila-acciones"><button className="boton" onClick={onCerrar}>Cerrar</button></div>
          {imprimir && <Comprobante pago={imprimir} proveedor={d.proveedor} onCerrar={() => setImprimir(null)} />}
        </>)}
      </div>
    </div>
  );
}

function FormPago({ proveedorId, facturas, onCerrar, onListo }: { proveedorId: string; facturas: Factura[]; onCerrar: () => void; onListo: (p: { numero: number; monto: string }) => void }) {
  const [forma, setForma] = useState<Forma>("TRANSFERENCIA");
  const [referencia, setReferencia] = useState("");
  const [f, setF] = useState(hoy());
  const [notas, setNotas] = useState("");
  const [cuenta, setCuenta] = useState("");
  const cuentas = useDatos<{ id: string; banco: string; nombre: string; moneda: string }[]>("/central/cxp/cuentas-bancarias");
  // Lo que se paga de cada factura: empieza vacío; «Pagar todo» y el monto total lo llenan de la más vieja a la más nueva
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const limpia = (v: string) => v.replace(/[^\d.]/g, "");
  const repartir = (total: number) => {
    let resto = Math.round(total * 100);
    const m: Record<string, string> = {};
    for (const x of facturas) {
      const p = Math.round(Number(x.pendiente) * 100);
      const toma = Math.min(resto, p);
      if (toma > 0) m[x.compraId] = (toma / 100).toFixed(2);
      resto -= toma;
    }
    setMontos(m);
  };
  const total: number = Object.values(montos).reduce<number>((a, v) => a + (Number(v) || 0), 0);
  const deuda = facturas.reduce((a, x) => a + Number(x.pendiente), 0);
  const pasa = facturas.some((x) => Number(montos[x.compraId] || 0) > Number(x.pendiente) + 0.001);
  const pedirRef = forma === "TRANSFERENCIA" || forma === "CHEQUE";
  const enviar = async () => {
    setError(""); setEnviando(true);
    try {
      const aplicaciones = facturas.filter((x) => Number(montos[x.compraId] || 0) > 0).map((x) => ({ compraId: x.compraId, monto: Number(montos[x.compraId]).toFixed(2) }));
      const r = await api<{ numero: number; monto: string }>("/central/cxp/pagos", { cuerpo: { proveedorId, forma, fecha: f, aplicaciones, ...(cuenta ? { cuentaId: cuenta } : {}), ...(referencia.trim() ? { referencia: referencia.trim() } : {}), ...(notas.trim() ? { notas: notas.trim() } : {}) } });
      onListo(r);
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  return (
    <div className="tarjeta cp-pago">
      <b>Registrar pago</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Monto total (se reparte de la más vieja a la más nueva)</span>
          <input inputMode="decimal" placeholder="0.00" onChange={(e) => repartir(Number(limpia(e.target.value)) || 0)} style={{ width: 160 }} /></label>
        <button className="boton chico" onClick={() => repartir(deuda)}>Pagar todo ({rd(deuda)})</button>
        <label className="campo"><span>Forma</span><select value={forma} onChange={(e) => setForma(e.target.value as Forma)}>{Object.entries(FORMAS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="campo"><span>{forma === "CHEQUE" ? "Número del cheque" : "Referencia"}{pedirRef ? "" : " (opcional)"}</span><input value={referencia} maxLength={60} onChange={(e) => setReferencia(e.target.value)} style={{ width: 150 }} /></label>
        <label className="campo"><span>Fecha</span><input type="date" value={f} max={hoy()} onChange={(e) => setF(e.target.value)} /></label>
        {(cuentas.datos ?? []).length > 0 && (
          <label className="campo"><span>Sale de la cuenta</span>
            <select value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
              <option value="">{forma === "EFECTIVO" ? "Efectivo (sin banco)" : "Sin anotar en Bancos"}</option>
              {(cuentas.datos ?? []).filter((c) => c.moneda === "DOP").map((c) => <option key={c.id} value={c.id}>{c.banco} · {c.nombre}</option>)}
            </select></label>)}
      </div>
      <table className="tabla">
        <thead><tr><th>Factura</th><th>Vence</th><th className="der">Pendiente</th><th className="der">Pagar</th></tr></thead>
        <tbody>
          {facturas.map((x) => (
            <tr key={x.compraId}><td>{factura(x)}</td><td>{fecha(x.vence)}</td><td className="der">{rd(x.pendiente)}</td>
              <td className="der"><input inputMode="decimal" value={montos[x.compraId] ?? ""} placeholder="0.00" onChange={(e) => setMontos({ ...montos, [x.compraId]: limpia(e.target.value) })}
                style={{ width: 120, textAlign: "right" }} aria-label={`Pagar de ${factura(x)}`} /></td></tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={3}><b>Total del pago</b></td><td className="der"><b>{rd(total)}</b></td></tr></tfoot>
      </table>
      <label className="campo"><span>Notas (opcional)</span><input value={notas} maxLength={300} onChange={(e) => setNotas(e.target.value)} /></label>
      {pasa && <Aviso texto="A una factura se le está pagando más de lo pendiente." />}
      <Aviso texto={error} />
      <div className="fila-acciones">
        <button className="boton primario" disabled={enviando || total <= 0 || pasa || (pedirRef && !referencia.trim())} onClick={enviar}>Guardar pago de {rd(total)}</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

/** Comprobante de pago al proveedor para imprimir o guardar en PDF */
function Comprobante({ pago, proveedor, onCerrar }: { pago: Pago; proveedor: Detalle["proveedor"]; onCerrar: () => void }) {
  return (
    <div className="fondo-modal cp-imprimible" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 560 }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="cp-comprobante">
          <h3>Comprobante de pago a proveedor</h3>
          <p><b>{comprobante(pago.numero)}</b> · {fecha(pago.fecha)}{pago.anulado ? " · ANULADO" : ""}</p>
          <p>Pagado a: <b>{proveedor.nombre}</b>{proveedor.rnc ? ` (RNC ${proveedor.rnc})` : ""}</p>
          <p>Forma: {FORMAS[pago.forma]}{pago.referencia ? ` · ${pago.referencia}` : ""}{pago.cuenta ? ` · de ${pago.cuenta}` : ""}</p>
          <table className="tabla"><thead><tr><th>Factura</th><th className="der">Monto</th></tr></thead>
            <tbody>{pago.aplicaciones.map((a) => <tr key={a.compraId}><td>{factura(a)}</td><td className="der">{rd(a.monto)}</td></tr>)}</tbody>
            <tfoot><tr><td><b>Total pagado</b></td><td className="der"><b>{rd(pago.monto)}</b></td></tr></tfoot></table>
          {pago.notas && <p>Notas: {pago.notas}</p>}
          <p className="suave pequeno">Registrado por {pago.usuario ?? "—"}.</p>
          <div className="cp-firmas"><div>Entregado por</div><div>Recibido por</div></div>
        </div>
        <div className="fila-acciones no-imprimir"><button className="boton primario" onClick={() => window.print()}>Imprimir</button><button className="boton" onClick={onCerrar}>Cerrar</button></div>
      </div>
    </div>
  );
}

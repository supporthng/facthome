import { useEffect, useState } from "react";
import { api, puede, rd } from "../api";
import { Aviso, Encabezado, Kpi, Tabla, useDatos } from "../ui";
import { ConfigCredito, PlanCuotas } from "./PlanCuotas";

/**
 * Cuentas por cobrar: quién debe, cuánto está vencido y su estado de cuenta.
 * Un solo saldo por cliente aunque compre en varias tiendas.
 */
interface FilaCxc {
  clienteId: string; nombre: string; documento: string | null; telefono: string | null; limiteCredito: string; diasCredito: number;
  saldo: string; alDia: string; vencido30: string; vencido60: string; vencidoMas: string; deudaDesde: string | null; ultimoAbono: string | null; excedido: boolean;
}
interface FacturaPend { ventaId: string; factura: number; documento: string | null; sucursal: string; fecha: string; vence: string; cargo: string; pagado: string; pendiente: string }
const fecha = (v: string | null) => (v ? new Date(v).toLocaleDateString("es-DO") : "—");
const nada = (v: string | number) => (Number(v) ? rd(v) : <span className="suave">—</span>);

export function Cxc() {
  const [q, setQ] = useState("");
  const [vencidos, setVencidos] = useState(false);
  // #cxc?cliente=<id> abre directo el estado de cuenta de ese cliente (p. ej. «Registrar pago» del centro de cobranzas)
  const [ver, setVer] = useState<string | null>(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("cliente"));
  const [nuevoCredito, setNuevoCredito] = useState(false);
  const [configCredito, setConfigCredito] = useState(false);
  const [recarga, setRecarga] = useState(0);
  const lista = useDatos<{ clientes: FilaCxc[]; totales: { saldo: string; alDia: string; vencido: string; clientes: number } }>(
    `/central/cxc?${new URLSearchParams({ ...(q.trim().length >= 2 ? { q: q.trim() } : {}), ...(vencidos ? { vencidos: "1" } : {}) })}`, [recarga]);
  const t = lista.datos?.totales;

  return (
    <>
      <Encabezado titulo="Cuentas por cobrar" descripcion="Clientes a crédito: lo que deben, lo vencido y cada factura y abono.">
        {puede("admin.cxc") && <button className="boton" onClick={() => setConfigCredito(true)}>Planes y mora</button>}
        {puede("admin.cxc") && <button className="boton" onClick={() => setNuevoCredito(true)}>Dar crédito a un cliente</button>}
      </Encabezado>
      <div className="kpis">
        <Kpi titulo="Por cobrar" valor={rd(t?.saldo ?? 0)} detalle={`${t?.clientes ?? 0} ${t?.clientes === 1 ? "cliente" : "clientes"}`} />
        <Kpi titulo="Al día" valor={rd(t?.alDia ?? 0)} tono="ok" />
        <Kpi titulo="Vencido" valor={rd(t?.vencido ?? 0)} tono={Number(t?.vencido) > 0 ? "alerta" : undefined} />
      </div>
      <Seguimiento onVer={setVer} recarga={recarga} />
      <div className="fila-acciones" style={{ marginBottom: 12 }}>
        <input placeholder="Buscar cliente o documento" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
        <label className="interruptor"><input type="checkbox" checked={vencidos} onChange={(e) => setVencidos(e.target.checked)} /><span>Solo con deuda vencida</span></label>
      </div>
      <Tabla
        filas={lista.datos?.clientes ?? []}
        clave={(f) => f.clienteId}
        vacio="Nadie debe nada"
        columnas={[
          { titulo: "Cliente", valor: (f) => <button className="enlace" onClick={() => setVer(f.clienteId)}><b>{f.nombre}</b></button> },
          { titulo: "Debe", valor: (f) => <b className={f.excedido ? "texto-alerta" : ""} title={f.excedido ? "Pasó su límite de crédito" : ""}>{rd(f.saldo)}</b>, der: true },
          { titulo: "Al día", valor: (f) => nada(f.alDia), der: true },
          { titulo: "1-30 días vencido", valor: (f) => nada(f.vencido30), der: true },
          { titulo: "31-60", valor: (f) => nada(f.vencido60), der: true },
          { titulo: "Más de 60", valor: (f) => (Number(f.vencidoMas) ? <span className="texto-alerta">{rd(f.vencidoMas)}</span> : nada(0)), der: true },
          { titulo: "Límite", valor: (f) => Number(f.limiteCredito) > 0 ? rd(f.limiteCredito) : "Sin límite", der: true },
          { titulo: "Último abono", valor: (f) => fecha(f.ultimoAbono) },
        ]}
      />
      {ver && <EstadoCuenta clienteId={ver} onCerrar={() => setVer(null)} onCambio={() => setRecarga((x) => x + 1)} />}
      {configCredito && <ConfigCredito onCerrar={() => setConfigCredito(false)} />}
      {nuevoCredito && <DarCredito onCerrar={() => setNuevoCredito(false)} onListo={(id) => { setNuevoCredito(false); setRecarga((x) => x + 1); setVer(id); }} />}
    </>
  );
}

function EstadoCuenta({ clienteId, onCerrar, onCambio }: { clienteId: string; onCerrar: () => void; onCambio: () => void }) {
  const { datos: d, recargar } = useDatos<any>(`/central/cxc/${clienteId}`);
  const fac = useDatos<FacturaPend[]>(`/central/cxc/${clienteId}/facturas`);
  const [accion, setAccion] = useState<"abono" | "ajuste" | "credito" | "enviar" | "promesa" | null>(null);
  const [facturaElegida, setFacturaElegida] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [anulando, setAnulando] = useState<{ id: string; monto: string } | null>(null);
  const [motivoAnular, setMotivoAnular] = useState("");
  const [errorAnular, setErrorAnular] = useState("");
  const anular = async () => {
    if (!anulando) return;
    try {
      const r = await api(`/central/cxc/${clienteId}/abonos/${anulando.id}/anular`, { cuerpo: { motivo: motivoAnular } });
      setAnulando(null); setMotivoAnular(""); setErrorAnular("");
      setMsg({ t: `Abono anulado. Ahora debe ${rd(r.saldoNuevo)}.`, tipo: "ok" }); recargar(); fac.recargar(); onCambio();
    } catch (e) { setErrorAnular((e as Error).message); }
  };
  const listo = (t: string) => { setAccion(null); setFacturaElegida(null); setMsg({ t, tipo: "ok" }); recargar(); fac.recargar(); onCambio(); };
  const TIPO: Record<string, string> = { CARGO: "Factura a crédito", ABONO: "Abono", AJUSTE: "Ajuste" };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" onMouseDown={(e) => e.stopPropagation()}>
        <div className="fila-acciones no-imprimir" style={{ marginTop: 0, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0 }}>Estado de cuenta</h2>
          <span className="flex" />
          {(puede("admin.cxc") || puede("admin.cobros")) && d && <>
            <button className="boton primario chico" onClick={() => setAccion("abono")}>Registrar abono</button>
            {puede("admin.cxc") && <button className="boton chico" onClick={() => setAccion("ajuste")}>Ajuste</button>}
            {puede("admin.cxc") && <button className="boton chico" onClick={() => setAccion("credito")}>Límite</button>}
            <button className="boton chico" onClick={() => setAccion("promesa")}>Promesa de pago</button>
            {Number(d.saldo) > 0 && <button className="boton chico" onClick={() => setAccion("enviar")}>Enviar</button>}
          </>}
          <button className="boton chico" disabled={!d} onClick={() => window.print()}>Imprimir</button>
          <button className="boton chico" onClick={onCerrar}>Cerrar</button>
        </div>
        {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
        {anulando && (
          <div className="panel no-imprimir" style={{ marginTop: 12 }}>
            <b>Anular el abono de {anulando.monto}</b>
            <p className="suave pequeno" style={{ margin: "4px 0 8px" }}>No se borra: se agrega un ajuste contrario y la factura vuelve a deber ese monto. Queda en el historial con el motivo.</p>
            <label className="campo"><span>Motivo</span><input autoFocus value={motivoAnular} onChange={(e) => setMotivoAnular(e.target.value)} placeholder="Ej. se registró por error" maxLength={160} /></label>
            {errorAnular && <Aviso texto={errorAnular} />}
            <div className="fila-acciones">
              <button className="boton primario" disabled={motivoAnular.trim().length < 5} onClick={anular}>Anular el abono</button>
              <button className="boton" onClick={() => { setAnulando(null); setMotivoAnular(""); setErrorAnular(""); }}>No anular</button>
            </div>
          </div>
        )}
        {accion && d && (
          <div className="panel no-imprimir" style={{ marginTop: 12 }}>
            {accion === "abono" && <FormAbono key={facturaElegida ?? "cuenta"} clienteId={clienteId} saldo={d.saldo} facturas={fac.datos ?? []} inicial={facturaElegida} onListo={listo} />}
            {accion === "ajuste" && <FormAjuste clienteId={clienteId} onListo={listo} />}
            {accion === "credito" && <FormCredito clienteId={clienteId} limite={d.limiteCredito} dias={d.diasCredito} onListo={listo} />}
            {accion === "enviar" && <FormEnviar clienteId={clienteId} d={d} onListo={listo} />}
            {accion === "promesa" && <FormPromesa clienteId={clienteId} onListo={listo} />}
          </div>
        )}
        {d && (
          <div className="estado-cuenta imprimible">
            <div className="encabezado-sub">
              <div>
                <div className="conduce-empresa">{d.empresa}</div>
                <div className="suave pequeno">RNC {d.rncEmpresa} · Estado de cuenta al {new Date().toLocaleDateString("es-DO")}</div>
              </div>
            </div>
            <div className="ec-cliente">
              <div><b>{d.nombre}</b><div className="suave pequeno">{[d.documento, d.telefono].filter(Boolean).join(" · ")}</div></div>
              <div className="ec-saldo"><span>Saldo</span><b>{rd(d.saldo)}</b></div>
            </div>
            <div className="ec-antiguedad">
              <div><span>Al día</span><b>{rd(d.alDia ?? 0)}</b></div>
              <div><span>1-30 vencido</span><b>{rd(d.vencido30 ?? 0)}</b></div>
              <div><span>31-60</span><b>{rd(d.vencido60 ?? 0)}</b></div>
              <div><span>Más de 60</span><b>{rd(d.vencidoMas ?? 0)}</b></div>
              <div><span>Límite · días</span><b>{Number(d.limiteCredito) > 0 ? rd(d.limiteCredito) : "Sin límite"} · {d.diasCredito}</b></div>
            </div>
            <PlanCuotas clienteId={clienteId} saldo={d.saldo} empresa={d.empresa} cliente={{ nombre: d.nombre, documento: d.documento, telefono: d.telefono }} onCambio={() => { recargar(); fac.recargar(); onCambio(); }} />
            <h3 style={{ margin: "16px 0 6px" }}>Facturas pendientes</h3>
            {(fac.datos ?? []).length === 0 ? <p className="suave pequeno">No hay facturas a crédito pendientes.</p> : (
              <table className="tabla">
                <thead><tr><th>Factura</th><th>Fecha</th><th>Vence</th><th className="der">Total</th><th className="der">Pagado</th><th className="der">Debe</th><th className="no-imprimir" /></tr></thead>
                <tbody>
                  {(fac.datos ?? []).map((f) => (
                    <tr key={f.ventaId}>
                      <td>{f.documento ?? `#${f.factura}`}<div className="suave pequeno">{f.sucursal}</div></td>
                      <td>{fecha(f.fecha)}</td>
                      <td className={new Date(f.vence) < new Date() ? "texto-alerta" : ""}>{fecha(f.vence)}{new Date(f.vence) < new Date() ? " · vencida" : ""}</td>
                      <td className="der">{rd(f.cargo)}</td>
                      <td className="der">{Number(f.pagado) ? rd(f.pagado) : <span className="suave">—</span>}</td>
                      <td className="der"><b>{rd(f.pendiente)}</b></td>
                      <td className="der no-imprimir">{(puede("admin.cxc") || puede("admin.cobros")) && <button className="boton chico" onClick={() => { setFacturaElegida(f.ventaId); setAccion("abono"); }}>Pagar</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <h3 style={{ margin: "16px 0 6px" }}>Movimientos</h3>
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Concepto</th><th>Sucursal</th><th className="der">Cargo</th><th className="der">Abono</th><th className="der">Saldo</th><th className="no-imprimir" /></tr></thead>
              <tbody>
                {d.movimientos.map((m: any) => (
                  <tr key={m.id}>
                    <td>{fecha(m.fecha)}</td>
                    <td>{TIPO[m.tipo] ?? m.tipo}{m.encf ? ` ${m.encf}` : m.factura ? ` #${m.factura}` : ""}{m.formaPago ? ` · ${m.formaPago.toLowerCase()}` : ""}{m.referencia ? ` ${m.referencia}` : ""}{m.notas ? <div className="suave pequeno">{m.notas}</div> : null}</td>
                    <td>{m.sucursal}</td>
                    <td className="der">{Number(m.monto) > 0 ? rd(m.monto) : ""}</td>
                    <td className="der">{Number(m.monto) < 0 ? rd(-m.monto) : ""}</td>
                    <td className="der"><b>{rd(m.saldo)}</b></td>
                    <td className="der no-imprimir">
                      {m.anulado ? <span className="suave pequeno">Anulado</span>
                        : m.tipo === "ABONO" && m.ventaId && !m.enCaja && puede("admin.cxc") ? <button className="boton chico" onClick={() => setAnulando({ id: m.id, monto: rd(-m.monto) })}>Anular</button> : null}
                    </td>
                  </tr>
                ))}
                {!d.movimientos.length && <tr><td colSpan={7} className="suave">Sin movimientos todavía.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function FormAbono({ clienteId, saldo, facturas, inicial, onListo }: { clienteId: string; saldo: string; facturas: FacturaPend[]; inicial: string | null; onListo: (t: string) => void }) {
  const [aplicar, setAplicar] = useState<"CUENTA" | "FACTURA">(inicial ? "FACTURA" : "CUENTA");
  const [ventaId, setVentaId] = useState(inicial ?? "");
  const elegida = facturas.find((f) => f.ventaId === ventaId);
  const [monto, setMonto] = useState(inicial ? (facturas.find((f) => f.ventaId === inicial)?.pendiente ?? "") : "");
  const [forma, setForma] = useState("TRANSFERENCIA");
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState("");
  // Un pago no se registra con un solo toque: primero se muestra el resumen y hay que confirmar
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const ok = async () => {
    if (enviando) return;
    setEnviando(true);
    try {
      const r = await api(`/central/cxc/${clienteId}/abonos`, { cuerpo: { monto: Number(monto).toFixed(2), formaPago: forma, referencia: referencia || undefined, modo: aplicar, ...(aplicar === "FACTURA" ? { ventaId } : {}) } });
      onListo(`Abono registrado. Ahora debe ${rd(r.saldoNuevo)}.`);
    } catch (e) { setError((e as Error).message); setConfirmar(false); }
    finally { setEnviando(false); }
  };
  return (
    <>
      <div className="campo"><span>Aplicar el pago a</span>
        <div className="rp-chips" role="radiogroup">
          <button type="button" className={aplicar === "CUENTA" ? "activo" : ""} onClick={() => setAplicar("CUENTA")}>La cuenta (la factura más antigua primero)</button>
          <button type="button" className={aplicar === "FACTURA" ? "activo" : ""} onClick={() => setAplicar("FACTURA")} disabled={!facturas.length}>Una factura</button>
        </div>
        <small className="suave">{aplicar === "CUENTA" ? "Si el pago cubre la factura más antigua, lo que sobre se aplica a la siguiente. Si no alcanza, queda como abono a esa factura." : "El pago se aplica solo a la factura elegida."}</small>
      </div>
      {aplicar === "FACTURA" && (
        <label className="campo"><span>Factura</span>
          <select value={ventaId} onChange={(e) => { setVentaId(e.target.value); const f = facturas.find((x) => x.ventaId === e.target.value); if (f) setMonto(f.pendiente); }}>
            <option value="">Elija la factura…</option>
            {facturas.map((f) => <option key={f.ventaId} value={f.ventaId}>{f.documento ?? `#${f.factura}`} · {fecha(f.fecha)} · debe {rd(f.pendiente)}</option>)}
          </select></label>
      )}
      <div className="tres-col">
        <label className="campo"><span>Monto ({aplicar === "FACTURA" && elegida ? `la factura debe ${rd(elegida.pendiente)}` : `debe ${rd(saldo)}`})</span><input className="numero" autoFocus inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Forma de pago</span>
          <select value={forma} onChange={(e) => setForma(e.target.value)}>
            <option value="TRANSFERENCIA">Transferencia</option><option value="CHEQUE">Cheque</option><option value="EFECTIVO">Efectivo en la oficina</option><option value="TARJETA">Tarjeta</option>
          </select>
        </label>
        <label className="campo"><span>Referencia</span><input value={referencia} onChange={(e) => setReferencia(e.target.value)} placeholder="No. de transferencia o cheque" /></label>
      </div>
      {error && <Aviso texto={error} />}
      {!confirmar ? (
        <button className="boton primario" disabled={!(Number(monto) > 0) || (aplicar === "FACTURA" && !ventaId)} onClick={() => setConfirmar(true)}>Continuar con el abono de {rd(monto || 0)}</button>
      ) : (
        <div className="aviso" role="alertdialog" style={{ marginTop: 8 }}>
          <b>¿Confirmar el pago?</b>
          <p style={{ margin: "6px 0" }}>Se registrará un abono de <b>{rd(monto || 0)}</b> {aplicar === "FACTURA" && elegida ? <>a la factura <b>{elegida.documento ?? `#${elegida.factura}`}</b></> : <>a la cuenta</>} por <b>{forma.toLowerCase()}</b>{referencia ? ` (${referencia})` : ""}. Queda en el historial; si fue un error, se anula desde Movimientos.</p>
          <div className="fila-acciones">
            <button className="boton primario" disabled={enviando} onClick={ok}>{enviando ? "Registrando…" : "Sí, registrar el pago"}</button>
            <button className="boton" disabled={enviando} onClick={() => setConfirmar(false)}>No, volver</button>
          </div>
        </div>
      )}
    </>
  );
}

function FormAjuste({ clienteId, onListo }: { clienteId: string; onListo: (t: string) => void }) {
  const [signo, setSigno] = useState<"-" | "+">("-");
  const [monto, setMonto] = useState("");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const ok = async () => {
    try {
      await api(`/central/cxc/${clienteId}/ajustes`, { cuerpo: { monto: `${signo === "-" ? "-" : ""}${Number(monto).toFixed(2)}`, motivo } });
      onListo("Ajuste registrado.");
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <div className="tres-col">
        <label className="campo"><span>Tipo</span>
          <select value={signo} onChange={(e) => setSigno(e.target.value as "-" | "+")}><option value="-">Rebajar la deuda</option><option value="+">Aumentar la deuda</option></select>
        </label>
        <label className="campo"><span>Monto</span><input className="numero" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Motivo</span><input value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. descuento por pronto pago" /></label>
      </div>
      {error && <Aviso texto={error} />}
      <button className="boton primario" disabled={!(Number(monto) > 0) || motivo.trim().length < 5} onClick={ok}>Registrar ajuste</button>
    </>
  );
}

function FormCredito({ clienteId, limite, dias, onListo }: { clienteId: string; limite: string; dias: number; onListo: (t: string) => void }) {
  const [l, setL] = useState(String(Number(limite)));
  const [d, setD] = useState(String(dias));
  const [error, setError] = useState("");
  const ok = async () => {
    try {
      await api(`/central/cxc/${clienteId}/credito`, { metodo: "PUT", cuerpo: { limiteCredito: Number(l || 0).toFixed(2), diasCredito: Number(d || 0) } });
      onListo("Crédito actualizado. Llega a las cajas de todas las sucursales en la próxima sincronización.");
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <>
      <div className="dos-col">
        <label className="campo"><span>Límite de crédito (RD$) · 0 = sin límite</span><input className="numero" inputMode="decimal" value={l} onChange={(e) => setL(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Días para pagar</span><input className="numero" inputMode="numeric" value={d} onChange={(e) => setD(e.target.value.replace(/\D/g, ""))} /></label>
      </div>
      {error && <Aviso texto={error} />}
      <button className="boton primario" onClick={ok}>Guardar</button>
    </>
  );
}

function DarCredito({ onCerrar, onListo }: { onCerrar: () => void; onListo: (clienteId: string) => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<any[]>([]);
  const [elegido, setElegido] = useState<any | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return setRes([]);
    const t = setTimeout(() => api<any[]>(`/central/cxc/buscar?q=${encodeURIComponent(q.trim())}`).then(setRes).catch(() => setRes([])), 200);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h2 style={{ marginTop: 0 }}>Dar crédito a un cliente</h2>
        {!elegido ? (
          <>
            <input autoFocus placeholder="Nombre, cédula o RNC" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%" }} />
            <div className="lista" style={{ marginTop: 10 }}>
              {res.map((c) => <button key={c.clienteId} className="opcion" onClick={() => setElegido(c)}>{c.nombre} <span className="suave">{c.documento ?? ""} · {Number(c.limiteCredito) > 0 ? `límite ${rd(c.limiteCredito)}` : "sin límite"}</span></button>)}
            </div>
          </>
        ) : (
          <>
            <p><b>{elegido.nombre}</b></p>
            <FormCredito clienteId={elegido.clienteId} limite={elegido.limiteCredito} dias={elegido.diasCredito} onListo={() => onListo(elegido.clienteId)} />
          </>
        )}
        <div className="acciones-modal"><button className="boton" onClick={onCerrar}>Cerrar</button></div>
      </div>
    </div>
  );
}


/** Promesas de pago pendientes y vencidas de todos los clientes: lo que hay que seguir. */
function Seguimiento({ onVer, recarga }: { onVer: (id: string) => void; recarga: number }) {
  const { datos, recargar } = useDatos<{ id: string; clienteId: string; cliente: string; telefono: string | null; monto: string; fecha: string; nota: string | null; estado: string }[]>("/central/cxc-promesas", [recarga]);
  if (!datos?.length) return null;
  const vencidas = datos.filter((p) => p.estado === "VENCIDA").length;
  const dia = (v: string) => new Date(`${v}T12:00:00`).toLocaleDateString("es-DO", { day: "2-digit", month: "2-digit" });
  return (
    <div className="panel" style={{ marginBottom: 14 }}>
      <h3 style={{ margin: "0 0 6px" }}>Promesas de pago {vencidas > 0 && <span className="texto-alerta">· {vencidas} sin cumplir</span>}</h3>
      <Tabla
        filas={datos}
        clave={(p) => p.id}
        vacio=""
        columnas={[
          { titulo: "Cliente", valor: (p) => <button className="enlace" onClick={() => onVer(p.clienteId)}><b>{p.cliente}</b></button> },
          { titulo: "Prometió", valor: (p) => rd(p.monto), der: true },
          { titulo: "Para el", valor: (p) => dia(p.fecha) },
          { titulo: "Estado", valor: (p) => (p.estado === "VENCIDA" ? <span className="texto-alerta">Sin cumplir</span> : "Pendiente") },
          { titulo: "Nota", valor: (p) => p.nota ?? "" },
          { titulo: "", valor: (p) => (puede("admin.cxc") || puede("admin.cobros")) && <button className="boton fantasma chico" aria-label="Cancelar promesa" title="Cancelar promesa" onClick={async () => { await api(`/central/cxc-promesas/${p.id}`, { metodo: "DELETE" }); recargar(); }}>✕</button> },
        ]}
      />
    </div>
  );
}

/** Enviar el estado de cuenta al cliente por correo, o abrir WhatsApp con el mensaje listo. */
function FormEnviar({ clienteId, d, onListo }: { clienteId: string; d: any; onListo: (t: string) => void }) {
  const [para, setPara] = useState<string>(d.correo ?? "");
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const vencido = Number(d.vencido30 ?? 0) + Number(d.vencido60 ?? 0) + Number(d.vencidoMas ?? 0);
  const texto = `Hola, ${d.nombre}. Le escribimos de ${d.empresa}: su saldo pendiente es ${rd(d.saldo)}${vencido > 0 ? ` (de los cuales ${rd(vencido)} están vencidos)` : ""}. ¿Cuándo podría realizar el pago? Gracias.`;
  const digitos = String(d.telefono ?? "").replace(/\D/g, "");
  const wa = digitos.length >= 10 ? `https://wa.me/${digitos.length === 10 ? "1" + digitos : digitos}?text=${encodeURIComponent(texto)}` : null;
  const enviar = async () => {
    setError(""); setEnviando(true);
    try { await api(`/central/cxc/${clienteId}/enviar-estado`, { cuerpo: { para: para.trim() } }); onListo(`Estado de cuenta enviado a ${para.trim()}.`); }
    catch (e) { setError((e as Error).message); } finally { setEnviando(false); }
  };
  return (
    <>
      <b>Enviar el estado de cuenta</b>
      <p className="suave pequeno" style={{ margin: "4px 0 8px" }}>Por correo va el detalle de lo que debe y sus facturas pendientes. Por WhatsApp se abre la conversación con un recordatorio ya escrito.</p>
      <label className="campo"><span>Correo del cliente</span><input type="email" value={para} onChange={(e) => setPara(e.target.value)} placeholder="cliente@correo.com" /></label>
      {error && <Aviso texto={error} />}
      <div className="fila-acciones">
        <button className="boton primario" disabled={enviando || !para.includes("@")} onClick={enviar}>{enviando ? "Enviando…" : "Enviar por correo"}</button>
        {wa ? <a className="boton" href={wa} target="_blank" rel="noreferrer">Abrir WhatsApp</a> : <span className="suave pequeno">Para WhatsApp el cliente necesita un teléfono.</span>}
      </div>
    </>
  );
}

/** Anotar cuándo y cuánto prometió pagar el cliente, y ver las anteriores. */
function FormPromesa({ clienteId, onListo }: { clienteId: string; onListo: (t: string) => void }) {
  const { datos, recargar } = useDatos<{ id: string; monto: string; fecha: string; nota: string | null; estado: string }[]>(`/central/cxc/${clienteId}/promesas`);
  const [monto, setMonto] = useState("");
  const [cuando, setCuando] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try { await api(`/central/cxc/${clienteId}/promesas`, { cuerpo: { monto: Number(monto).toFixed(2), fecha: cuando, nota: nota || undefined } }); onListo("Promesa de pago anotada."); }
    catch (e) { setError((e as Error).message); }
  };
  const ETQ: Record<string, string> = { PENDIENTE: "Pendiente", CUMPLIDA: "Cumplida", VENCIDA: "Sin cumplir", CANCELADA: "Cancelada" };
  return (
    <>
      <b>Promesa de pago</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Monto prometido</span><input className="numero" inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Para el día</span><input type="date" value={cuando} onChange={(e) => setCuando(e.target.value)} /></label>
        <label className="campo flex"><span>Nota (opcional)</span><input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Ej. paga cuando cobre el viernes" /></label>
        <button className="boton primario" disabled={!(Number(monto) > 0) || !cuando} onClick={guardar}>Anotar</button>
      </div>
      {error && <Aviso texto={error} />}
      {!!datos?.length && (
        <table className="tabla" style={{ marginTop: 10 }}>
          <thead><tr><th>Para el</th><th className="der">Monto</th><th>Estado</th><th>Nota</th><th /></tr></thead>
          <tbody>
            {datos.map((p) => (
              <tr key={p.id}>
                <td>{new Date(`${p.fecha}T12:00:00`).toLocaleDateString("es-DO")}</td>
                <td className="der">{rd(p.monto)}</td>
                <td>{p.estado === "VENCIDA" ? <span className="texto-alerta">{ETQ[p.estado]}</span> : ETQ[p.estado]}</td>
                <td className="suave">{p.nota ?? ""}</td>
                <td>{(p.estado === "PENDIENTE" || p.estado === "VENCIDA") && <button className="enlace" onClick={async () => { await api(`/central/cxc-promesas/${p.id}`, { metodo: "DELETE" }); recargar(); }}>Cancelar</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

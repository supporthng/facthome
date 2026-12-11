import { useMemo, useState } from "react";
import { api, hoy, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Conciliación bancaria: cuadrar cada cuenta con el estado que manda el banco.
 * Se abre con la fecha de corte y el saldo final del estado; se marcan los movimientos que aparecen en él; lo que el banco cobró
 * y aquí no está (comisiones, intereses) se anota desde aquí mismo. Se cierra cuando la diferencia es cero y lo marcado queda
 * conciliado. Lo que no se marcó queda «en tránsito» para el próximo corte.
 */
interface CuentaLista { id: string; banco: string; nombre: string; moneda: string; activa: boolean; saldo: string }
type TipoMov = "DEPOSITO" | "RETIRO" | "TRANSFERENCIA" | "PAGO_PROVEEDOR" | "CARGO" | "INTERES" | "AJUSTE" | "CAJA_CHICA" | "NOMINA";
interface MovConc { id: string; fecha: string; tipo: TipoMov; monto: string; descripcion: string | null; referencia: string | null; marcado: boolean; contraparte: string | null }
interface Abierta {
  id: string; fechaCorte: string; saldoBanco: string; notas: string | null; saldoLibros: string; conciliadoAntes: string; marcado: string;
  saldoConciliado: string; diferencia: string; enTransito: string; movimientos: MovConc[]; despuesDelCorte: number;
}
interface Estado {
  cuenta: { id: string; nombre: string; banco: string; numero: string | null; moneda: string; saldoInicial: string; fechaSaldoInicial: string };
  ultimaCerrada: { id: string; fechaCorte: string } | null; sinConciliar: number; abierta: Abierta | null;
}
interface Historial { id: string; fechaCorte: string; saldoBanco: string; notas: string | null; movimientos: number; cerradaPor: string | null; cerradaEn: string | null }
interface Cerrada { id: string; fechaCorte: string; saldoBanco: string; notas: string | null; movimientos: { id: string; fecha: string; tipo: TipoMov; monto: string; descripcion: string | null; referencia: string | null }[] }

const TIPOS: Record<TipoMov, string> = { DEPOSITO: "Depósito", RETIRO: "Retiro", TRANSFERENCIA: "Transferencia", PAGO_PROVEEDOR: "Pago a proveedor", CARGO: "Cargo del banco", INTERES: "Interés", AJUSTE: "Ajuste", CAJA_CHICA: "Caja chica", NOMINA: "Nómina" };
const SIMBOLO: Record<string, string> = { DOP: "RD$", USD: "US$", EUR: "€" };
const dinero = (v: string | number, moneda = "DOP") => (moneda === "DOP" ? rd(v) : `${SIMBOLO[moneda] ?? moneda} ${Number(v).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fecha = (f: string | null) => (f ? f.split("-").reverse().join("/") : "—");
const finDeMesAnterior = () => { const d = new Date(hoy() + "T12:00:00"); d.setDate(0); return d.toISOString().slice(0, 10); };

export function Conciliacion() {
  const cuentas = useDatos<CuentaLista[]>("/central/bancos/cuentas");
  const activas = (cuentas.datos ?? []).filter((c) => c.activa);
  // #conciliacion?cuenta=<id> abre directo esa cuenta (botón «Conciliar» de Bancos)
  const [sel, setSel] = useState<string | null>(() => new URLSearchParams(location.hash.split("?")[1] ?? "").get("cuenta"));
  const actual = activas.find((c) => c.id === sel) ?? activas[0] ?? null;
  return (
    <>
      <Encabezado titulo="Conciliación bancaria" descripcion="Cuadre cada cuenta con el estado del banco: marque lo que aparece en el estado y anote lo que el banco cobró y aquí no está." />
      <Aviso texto={cuentas.error} />
      {cuentas.datos && !activas.length && <div className="tarjeta"><p>No hay cuentas bancarias activas. Créelas en <a href="#bancos">Bancos</a>.</p></div>}
      {activas.length > 1 && (
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginBottom: 12 }}>
          {activas.map((c) => <button key={c.id} className={"boton chico" + (actual?.id === c.id ? " primario" : "")} onClick={() => setSel(c.id)}>{c.banco} · {c.nombre}</button>)}
        </div>
      )}
      {actual && <PanelConciliacion key={actual.id} cuentaId={actual.id} />}
    </>
  );
}

function PanelConciliacion({ cuentaId }: { cuentaId: string }) {
  const e = useDatos<Estado>(`/central/bancos/cuentas/${cuentaId}/conciliacion`, [cuentaId]);
  const hist = useDatos<Historial[]>(`/central/bancos/cuentas/${cuentaId}/conciliaciones`, [cuentaId]);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [imprimir, setImprimir] = useState<Cerrada | "abierta" | null>(null);
  const recargar = (t?: string) => { if (t) setMsg({ t, tipo: "ok" }); e.recargar(); hist.recargar(); };
  const fallo = (x: unknown) => setMsg({ t: (x as Error).message, tipo: "error" });
  const d = e.datos;
  const reabrir = async (h: Historial) => {
    if (!confirm(`¿Reabrir la conciliación al ${fecha(h.fechaCorte)}? Sus ${h.movimientos} movimiento(s) vuelven a quedar sin conciliar hasta que la cierre otra vez.`)) return;
    try { await api(`/central/bancos/conciliaciones/${h.id}/reabrir`, { cuerpo: {} }); recargar("Conciliación reabierta."); } catch (x) { fallo(x); }
  };
  const verCerrada = async (h: Historial) => { try { setImprimir(await api<Cerrada>(`/central/bancos/conciliaciones/${h.id}`)); } catch (x) { fallo(x); } };
  return (
    <section className="tarjeta">
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={e.error} />
      {d && (
        <>
          <div className="bc-det-cab">
            <div><h2 style={{ margin: 0 }}>{d.cuenta.banco} · {d.cuenta.nombre}</h2>
              <span className="suave pequeno">{d.ultimaCerrada ? `Conciliada hasta el ${fecha(d.ultimaCerrada.fechaCorte)}` : "Nunca se ha conciliado"} · {d.sinConciliar} movimiento(s) sin conciliar</span></div>
            <a className="boton chico" href="#bancos">Ver la cuenta en Bancos</a>
          </div>
          {d.abierta
            ? <Abierta est={d} a={d.abierta} onCambio={recargar} onError={fallo} onImprimir={() => setImprimir("abierta")} />
            : <Empezar est={d} onListo={() => recargar("Conciliación abierta: marque los movimientos que aparecen en el estado del banco.")} onError={fallo} />}
        </>
      )}
      {!!hist.datos?.length && (
        <>
          <h3>Conciliaciones cerradas</h3>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Corte</th><th className="der">Saldo del banco</th><th className="der">Movimientos</th><th>Cerrada</th><th /></tr></thead>
              <tbody>{hist.datos.map((h, i) => (
                <tr key={h.id}>
                  <td><b>{fecha(h.fechaCorte)}</b>{h.notas && <div className="suave pequeno">{h.notas}</div>}</td>
                  <td className="der">{dinero(h.saldoBanco, d?.cuenta.moneda)}</td>
                  <td className="der">{h.movimientos}</td>
                  <td className="pequeno">{h.cerradaEn ? fecha(h.cerradaEn.slice(0, 10)) + h.cerradaEn.slice(10) : "—"}{h.cerradaPor && <div className="suave">{h.cerradaPor}</div>}</td>
                  <td className="der"><div className="fila-acciones" style={{ justifyContent: "flex-end" }}>
                    <button className="boton chico" onClick={() => verCerrada(h)}>Imprimir</button>
                    {i === 0 && !d?.abierta && <button className="boton chico" onClick={() => reabrir(h)}>Reabrir</button>}
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      {imprimir && d && <Hoja est={d} cerrada={imprimir === "abierta" ? null : imprimir} onCerrar={() => setImprimir(null)} />}
    </section>
  );
}

function Empezar({ est, onListo, onError }: { est: Estado; onListo: () => void; onError: (x: unknown) => void }) {
  const [corte, setCorte] = useState(finDeMesAnterior);
  const [saldo, setSaldo] = useState("");
  const [notas, setNotas] = useState("");
  const minimo = est.ultimaCerrada?.fechaCorte ?? est.cuenta.fechaSaldoInicial;
  const empezar = async () => {
    try {
      await api(`/central/bancos/cuentas/${est.cuenta.id}/conciliacion`, { cuerpo: { fechaCorte: corte, saldoBanco: Number(saldo).toFixed(2), ...(notas.trim() ? { notas: notas.trim() } : {}) } });
      onListo();
    } catch (x) { onError(x); }
  };
  return (
    <div className="panel">
      <b>Nueva conciliación</b>
      <p className="suave pequeno" style={{ margin: "4px 0 8px" }}>Tome el estado de cuenta del banco y escriba su fecha de corte y el saldo final que trae.</p>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Fecha de corte</span><input type="date" value={corte} min={minimo} max={hoy()} onChange={(x) => setCorte(x.target.value)} /></label>
        <label className="campo"><span>Saldo final según el banco ({SIMBOLO[est.cuenta.moneda]})</span><input inputMode="decimal" value={saldo} onChange={(x) => setSaldo(x.target.value.replace(/[^\d.-]/g, ""))} style={{ width: 170 }} /></label>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Notas (opcional)</span><input value={notas} maxLength={300} placeholder="Estado de febrero…" onChange={(x) => setNotas(x.target.value)} /></label>
        <button className="boton primario" disabled={!corte || saldo.trim() === "" || isNaN(Number(saldo))} onClick={empezar}>Empezar</button>
      </div>
    </div>
  );
}

function Abierta({ est, a, onCambio, onError, onImprimir }: { est: Estado; a: Abierta; onCambio: (t?: string) => void; onError: (x: unknown) => void; onImprimir: () => void }) {
  const moneda = est.cuenta.moneda;
  const [buscar, setBuscar] = useState("");
  const [anotar, setAnotar] = useState(false);
  const [editar, setEditar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const filtro = buscar.trim().toLowerCase().replace(/,/g, "");
  const filas = useMemo(() => a.movimientos.filter((m) => !filtro
    || Math.abs(Number(m.monto)).toFixed(2).includes(filtro) || [m.referencia, m.descripcion, m.contraparte, TIPOS[m.tipo]].some((t) => t?.toLowerCase().includes(filtro))), [a.movimientos, filtro]);
  const marcar = async (ids: string[], marcado: boolean) => {
    if (!ids.length) return;
    setOcupado(true);
    try { await api(`/central/bancos/conciliaciones/${a.id}/marcar`, { cuerpo: { ids, marcado } }); onCambio(); } catch (x) { onError(x); } finally { setOcupado(false); }
  };
  const cerrar = async () => {
    try { await api(`/central/bancos/conciliaciones/${a.id}/cerrar`, { cuerpo: {} }); onCambio(`Cuenta conciliada al ${fecha(a.fechaCorte)}.`); } catch (x) { onError(x); }
  };
  const descartar = async () => {
    if (!confirm("¿Descartar esta conciliación? Se desmarca todo; los movimientos no cambian.")) return;
    try { await api(`/central/bancos/conciliaciones/${a.id}/descartar`, { cuerpo: {} }); onCambio("Conciliación descartada."); } catch (x) { onError(x); }
  };
  const cuadra = Number(a.diferencia) === 0;
  const marcados = a.movimientos.filter((m) => m.marcado).length;
  return (
    <>
      <div className="panel" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
        <span>Estado del banco al <b>{fecha(a.fechaCorte)}</b> con saldo de <b>{dinero(a.saldoBanco, moneda)}</b>{a.notas ? ` · ${a.notas}` : ""}</span>
        <div className="fila-acciones">
          <button className="boton chico" onClick={() => setEditar(!editar)}>Cambiar corte o saldo</button>
          <button className="boton chico" onClick={onImprimir}>Imprimir hoja</button>
          <button className="boton chico peligro" onClick={descartar}>Descartar</button>
        </div>
      </div>
      {editar && <EditarCorte est={est} a={a} onListo={() => { setEditar(false); onCambio("Conciliación actualizada."); }} onError={onError} />}
      <div className="bc-resumen">
        <div><span>Saldo según el banco</span><b>{dinero(a.saldoBanco, moneda)}</b></div>
        <div><span>Conciliado (inicial + marcado)</span><b>{dinero(a.saldoConciliado, moneda)}</b></div>
        <div className={cuadra ? "entra" : "sale"}><span>Diferencia</span><b>{dinero(a.diferencia, moneda)}</b></div>
        <div><span>En tránsito (sin marcar)</span><b>{dinero(a.enTransito, moneda)}</b></div>
        <div><span>Saldo en libros al corte</span><b>{dinero(a.saldoLibros, moneda)}</b></div>
      </div>
      {!cuadra && <p className="suave pequeno">Marque los movimientos que trae el estado del banco. Si el banco cobró algo que aquí no está (comisiones, impuestos, intereses), anótelo con <b>Anotar lo que trae el banco</b>.</p>}
      {a.despuesDelCorte > 0 && <p className="suave pequeno">{a.despuesDelCorte} movimiento(s) con fecha después del corte no se muestran: van en la próxima conciliación.</p>}
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end", margin: "8px 0" }}>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar por monto, referencia o detalle</span><input value={buscar} onChange={(x) => setBuscar(x.target.value)} /></label>
        <button className="boton chico" disabled={ocupado} onClick={() => marcar(filas.filter((m) => !m.marcado).map((m) => m.id), true)}>Marcar {filtro ? "los mostrados" : "todos"}</button>
        <button className="boton chico" disabled={ocupado || !marcados} onClick={() => marcar(filas.filter((m) => m.marcado).map((m) => m.id), false)}>Desmarcar {filtro ? "los mostrados" : "todos"}</button>
        <button className="boton chico" onClick={() => setAnotar(!anotar)}>Anotar lo que trae el banco</button>
      </div>
      {anotar && <AnotarDelBanco est={est} a={a} onCerrar={() => setAnotar(false)} onListo={(t) => { setAnotar(false); onCambio(t); }} onError={onError} />}
      <div style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th style={{ width: 36 }}>✓</th><th>Fecha</th><th>Movimiento</th><th>Detalle</th><th className="der">Entra</th><th className="der">Sale</th></tr></thead>
          <tbody>
            {!filas.length && <tr><td colSpan={6} className="suave">{a.movimientos.length ? "Nada coincide con la búsqueda." : "No hay movimientos sin conciliar hasta el corte."}</td></tr>}
            {filas.map((m) => {
              const v = Number(m.monto);
              return (
                <tr key={m.id} onClick={() => !ocupado && marcar([m.id], !m.marcado)} style={{ cursor: "pointer", background: m.marcado ? "color-mix(in srgb, var(--ok) 8%, transparent)" : undefined }}>
                  <td><input type="checkbox" checked={m.marcado} readOnly aria-label="Aparece en el estado del banco" /></td>
                  <td>{fecha(m.fecha)}</td>
                  <td><b>{TIPOS[m.tipo]}</b></td>
                  <td className="pequeno">{[m.contraparte, m.descripcion, m.referencia && `Ref. ${m.referencia}`].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="der bc-entra">{v > 0 ? dinero(v, moneda) : ""}</td>
                  <td className="der bc-sale">{v < 0 ? dinero(-v, moneda) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="fila-acciones" style={{ marginTop: 12, alignItems: "center" }}>
        <button className="boton primario" disabled={!cuadra} onClick={cerrar}>Cerrar conciliación</button>
        <span className="suave pequeno">{marcados} marcado(s). {cuadra ? "Cuadra con el banco: al cerrar, lo marcado queda conciliado y ya no se puede anular." : "Se puede cerrar cuando la diferencia sea cero."}</span>
      </div>
    </>
  );
}

function EditarCorte({ est, a, onListo, onError }: { est: Estado; a: Abierta; onListo: () => void; onError: (x: unknown) => void }) {
  const [corte, setCorte] = useState(a.fechaCorte);
  const [saldo, setSaldo] = useState(String(Number(a.saldoBanco)));
  const [notas, setNotas] = useState(a.notas ?? "");
  const guardar = async () => {
    try { await api(`/central/bancos/conciliaciones/${a.id}`, { metodo: "PUT", cuerpo: { fechaCorte: corte, saldoBanco: Number(saldo).toFixed(2), ...(notas.trim() ? { notas: notas.trim() } : {}) } }); onListo(); }
    catch (x) { onError(x); }
  };
  return (
    <div className="tarjeta cp-pago">
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Fecha de corte</span><input type="date" value={corte} min={est.ultimaCerrada?.fechaCorte ?? est.cuenta.fechaSaldoInicial} max={hoy()} onChange={(x) => setCorte(x.target.value)} /></label>
        <label className="campo"><span>Saldo según el banco</span><input inputMode="decimal" value={saldo} onChange={(x) => setSaldo(x.target.value.replace(/[^\d.-]/g, ""))} style={{ width: 160 }} /></label>
        <label className="campo" style={{ flex: "1 1 200px" }}><span>Notas</span><input value={notas} maxLength={300} onChange={(x) => setNotas(x.target.value)} /></label>
        <button className="boton primario" disabled={!corte || saldo.trim() === "" || isNaN(Number(saldo))} onClick={guardar}>Guardar</button>
      </div>
      <p className="suave pequeno">Si adelanta el corte, se desmarca lo que quede después de la nueva fecha.</p>
    </div>
  );
}

function AnotarDelBanco({ est, a, onCerrar, onListo, onError }: { est: Estado; a: Abierta; onCerrar: () => void; onListo: (t: string) => void; onError: (x: unknown) => void }) {
  const [tipo, setTipo] = useState<"CARGO" | "INTERES" | "DEPOSITO" | "RETIRO">("CARGO");
  const [monto, setMonto] = useState("");
  const [f, setF] = useState(a.fechaCorte);
  const [descripcion, setDescripcion] = useState("");
  const [referencia, setReferencia] = useState("");
  const guardar = async () => {
    try {
      await api("/central/bancos/movimientos", { cuerpo: { cuentaId: est.cuenta.id, tipo, fecha: f, monto: Number(monto).toFixed(2), conciliacionId: a.id,
        ...(descripcion.trim() ? { descripcion: descripcion.trim() } : {}), ...(referencia.trim() ? { referencia: referencia.trim() } : {}) } });
      onListo(`${TIPOS[tipo]} de ${dinero(monto, est.cuenta.moneda)} anotado y marcado.`);
    } catch (x) { onError(x); }
  };
  return (
    <div className="tarjeta cp-pago">
      <b>Anotar lo que trae el estado del banco</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Qué es</span><select value={tipo} onChange={(x) => setTipo(x.target.value as typeof tipo)}>
          <option value="CARGO">Cargo o comisión del banco</option><option value="INTERES">Interés ganado</option><option value="DEPOSITO">Depósito o transferencia recibida</option><option value="RETIRO">Retiro o débito</option></select></label>
        <label className="campo"><span>Monto</span><input inputMode="decimal" value={monto} onChange={(x) => setMonto(x.target.value.replace(/[^\d.]/g, ""))} style={{ width: 130 }} /></label>
        <label className="campo"><span>Fecha</span><input type="date" value={f} max={a.fechaCorte} onChange={(x) => setF(x.target.value)} /></label>
        <label className="campo"><span>Referencia</span><input value={referencia} maxLength={60} onChange={(x) => setReferencia(x.target.value)} style={{ width: 130 }} /></label>
        <label className="campo" style={{ flex: "1 1 200px" }}><span>Descripción</span><input value={descripcion} maxLength={200} placeholder="Comisión de manejo, impuesto 0.15 %…" onChange={(x) => setDescripcion(x.target.value)} /></label>
      </div>
      <div className="fila-acciones">
        <button className="boton primario" disabled={!(Number(monto) > 0) || !f} onClick={guardar}>Anotar y marcar</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

/** Hoja de conciliación para imprimir o guardar en PDF (la abierta con su cuadre, o una cerrada con lo que se concilió) */
function Hoja({ est, cerrada, onCerrar }: { est: Estado; cerrada: Cerrada | null; onCerrar: () => void }) {
  const moneda = est.cuenta.moneda;
  const a = est.abierta;
  const pendientes = cerrada || !a ? [] : a.movimientos.filter((m) => !m.marcado);
  const entra = pendientes.filter((m) => Number(m.monto) > 0), sale = pendientes.filter((m) => Number(m.monto) < 0);
  const suma = (l: { monto: string }[]) => l.reduce((s, m) => s + Number(m.monto), 0);
  const linea = (m: { id: string; fecha: string; tipo: TipoMov; monto: string; descripcion: string | null; referencia: string | null }) => (
    <tr key={m.id}><td>{fecha(m.fecha)}</td><td>{TIPOS[m.tipo]}{m.referencia ? ` · ${m.referencia}` : ""}{m.descripcion ? ` · ${m.descripcion}` : ""}</td><td className="der">{dinero(m.monto, moneda)}</td></tr>
  );
  return (
    <div className="fondo-modal cp-imprimible" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 720 }} onMouseDown={(x) => x.stopPropagation()}>
        <div className="cp-comprobante">
          <h3>Conciliación bancaria{cerrada ? "" : " (borrador)"}</h3>
          <p><b>{est.cuenta.banco} · {est.cuenta.nombre}</b>{est.cuenta.numero ? ` · Nº ${est.cuenta.numero}` : ""} · {moneda}</p>
          <p>Corte al <b>{fecha(cerrada?.fechaCorte ?? a?.fechaCorte ?? null)}</b>{(cerrada?.notas ?? a?.notas) ? ` · ${cerrada?.notas ?? a?.notas}` : ""}</p>
          {cerrada ? (
            <>
              <p>Saldo según el banco: <b>{dinero(cerrada.saldoBanco, moneda)}</b></p>
              <table className="tabla"><thead><tr><th>Fecha</th><th>Movimientos conciliados en este corte</th><th className="der">Monto</th></tr></thead>
                <tbody>{cerrada.movimientos.map(linea)}</tbody></table>
            </>
          ) : a && (
            <>
              <table className="tabla"><tbody>
                <tr><td>Saldo según el banco</td><td className="der">{dinero(a.saldoBanco, moneda)}</td></tr>
                <tr><td>(+) Entradas en tránsito (el banco todavía no las refleja)</td><td className="der">{dinero(suma(entra), moneda)}</td></tr>
                <tr><td>(−) Salidas en tránsito (cheques y pagos que el banco no ha cobrado)</td><td className="der">{dinero(-suma(sale), moneda)}</td></tr>
                {Number(a.diferencia) !== 0 && <tr><td>(−) Diferencia sin explicar</td><td className="der">{dinero(a.diferencia, moneda)}</td></tr>}
                <tr><td><b>Saldo en libros al corte</b></td><td className="der"><b>{dinero(a.saldoLibros, moneda)}</b></td></tr>
              </tbody></table>
              {pendientes.length > 0 && (
                <table className="tabla"><thead><tr><th>Fecha</th><th>En tránsito</th><th className="der">Monto</th></tr></thead><tbody>{pendientes.map(linea)}</tbody></table>
              )}
            </>
          )}
          <div className="cp-firmas"><div>Preparado por</div><div>Revisado por</div></div>
        </div>
        <div className="fila-acciones no-imprimir"><button className="boton primario" onClick={() => window.print()}>Imprimir</button><button className="boton" onClick={onCerrar}>Cerrar</button></div>
      </div>
    </div>
  );
}

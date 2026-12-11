import { useState } from "react";
import { api, hoy, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Bancos: las cuentas bancarias de la empresa con su saldo, y los movimientos de cada una con el saldo después de cada uno.
 * Aquí se anotan depósitos, retiros, cargos e intereses del banco, ajustes y transferencias entre cuentas.
 * Los depósitos de los cierres de caja y los pagos a proveedores llegan solos desde su pantalla.
 */
interface Cuenta {
  id: string; banco: string; nombre: string; numero: string | null; tipo: "CORRIENTE" | "AHORROS" | "OTRA"; moneda: "DOP" | "USD" | "EUR";
  saldoInicial: string; fechaSaldoInicial: string; activa: boolean; saldo: string; movimientos: number; ultimoMovimiento: string | null;
}
type TipoMov = "DEPOSITO" | "RETIRO" | "TRANSFERENCIA" | "PAGO_PROVEEDOR" | "CARGO" | "INTERES" | "AJUSTE" | "CAJA_CHICA" | "NOMINA";
interface Mov {
  id: string; fecha: string; tipo: TipoMov; monto: string; descripcion: string | null; referencia: string | null; anulado: boolean; motivoAnulacion: string | null;
  conciliado: boolean; transferenciaId: string | null; turnoId: string | null; cxpPagoId: string | null; cajaChicaMovId: string | null; usuario: string | null; contraparte: string | null; saldo: string | null;
}
interface Movimientos { cuenta: { id: string; nombre: string; moneda: string }; desde: string; hasta: string; saldoAntes: string; entradas: string; salidas: string; saldoDespues: string; movimientos: Mov[] }
const TIPOS: Record<TipoMov, string> = { DEPOSITO: "Depósito", RETIRO: "Retiro", TRANSFERENCIA: "Transferencia", PAGO_PROVEEDOR: "Pago a proveedor", CARGO: "Cargo del banco", INTERES: "Interés", AJUSTE: "Ajuste", CAJA_CHICA: "Caja chica", NOMINA: "Nómina" };
const TIPO_CUENTA = { CORRIENTE: "Corriente", AHORROS: "Ahorros", OTRA: "Otra" };
const SIMBOLO: Record<string, string> = { DOP: "RD$", USD: "US$", EUR: "€" };
const dinero = (v: string | number, moneda = "DOP") => (moneda === "DOP" ? rd(v) : `${SIMBOLO[moneda] ?? moneda} ${Number(v).toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const fecha = (f: string | null) => (f ? f.split("-").reverse().join("/") : "—");
const ultimos4 = (n: string | null) => (n ? `•••• ${n.replace(/\D/g, "").slice(-4)}` : "");

export function Bancos() {
  const cuentas = useDatos<Cuenta[]>("/central/bancos/cuentas");
  const [sel, setSel] = useState<string | null>(null);
  const [editar, setEditar] = useState<Cuenta | "nueva" | null>(null);
  const [transferir, setTransferir] = useState(false);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const lista = cuentas.datos ?? [];
  const activas = lista.filter((c) => c.activa);
  const actual = lista.find((c) => c.id === sel) ?? activas[0] ?? null;
  const totalPesos = activas.filter((c) => c.moneda === "DOP").reduce((a, c) => a + Number(c.saldo), 0);
  const listo = (t: string) => { setMsg({ t, tipo: "ok" }); cuentas.recargar(); };
  return (
    <>
      <Encabezado titulo="Bancos" descripcion="Las cuentas de la empresa, su saldo y sus movimientos: depósitos, retiros, transferencias, pagos y cargos del banco.">
        {activas.length > 1 && <button className="boton" onClick={() => setTransferir(true)}>Transferir entre cuentas</button>}
        <button className="boton primario" onClick={() => setEditar("nueva")}>Nueva cuenta</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={cuentas.error} />
      {cuentas.datos && !lista.length && <div className="tarjeta"><p>Todavía no hay cuentas bancarias. Agregue la primera con <b>Nueva cuenta</b>: el banco, un nombre para reconocerla y el saldo que tiene hoy.</p></div>}
      {lista.length > 0 && (
        <div className="bc-cuentas">
          {activas.length > 0 && <div className="bc-total"><span>Total en bancos (pesos)</span><b>{rd(totalPesos)}</b><small>{activas.length} cuenta(s) activa(s)</small></div>}
          {lista.map((c) => (
            <button key={c.id} type="button" className={"bc-cuenta" + (actual?.id === c.id ? " activa" : "") + (c.activa ? "" : " cerrada")} onClick={() => setSel(c.id)} aria-pressed={actual?.id === c.id}>
              <span className="bc-banco">{c.banco}</span>
              <b>{c.nombre}</b>
              <small>{TIPO_CUENTA[c.tipo]} · {c.moneda}{c.numero ? ` · ${ultimos4(c.numero)}` : ""}{c.activa ? "" : " · cerrada"}</small>
              <span className={"bc-saldo" + (Number(c.saldo) < 0 ? " negativo" : "")}>{dinero(c.saldo, c.moneda)}</span>
            </button>
          ))}
        </div>
      )}
      {actual && <DetalleCuenta key={actual.id} cuenta={actual} onEditar={() => setEditar(actual)} onCambio={(t) => listo(t)} onError={(t) => setMsg({ t, tipo: "error" })} />}
      {editar && <FormCuenta cuenta={editar === "nueva" ? null : editar} onCerrar={() => setEditar(null)} onListo={(t, id) => { setEditar(null); if (id) setSel(id); listo(t); }} />}
      {transferir && <FormTransferencia cuentas={activas} onCerrar={() => setTransferir(false)} onListo={(t) => { setTransferir(false); listo(t); }} />}
    </>
  );
}

function DetalleCuenta({ cuenta, onEditar, onCambio, onError }: { cuenta: Cuenta; onEditar: () => void; onCambio: (t: string) => void; onError: (t: string) => void }) {
  const h = hoy();
  const [desde, setDesde] = useState(h.slice(0, 8) + "01");
  const [hasta, setHasta] = useState(h);
  const [anulados, setAnulados] = useState(false);
  const [nuevo, setNuevo] = useState<TipoMov | null>(null);
  const m = useDatos<Movimientos>(`/central/bancos/cuentas/${cuenta.id}/movimientos?desde=${desde}&hasta=${hasta}${anulados ? "&anulados=1" : ""}`, [desde, hasta, anulados]);
  const d = m.datos;
  const anular = async (x: Mov) => {
    const motivo = prompt(`¿Por qué se anula este ${TIPOS[x.tipo].toLowerCase()} de ${dinero(Math.abs(Number(x.monto)), cuenta.moneda)}?`);
    if (!motivo || motivo.trim().length < 3) return;
    try { await api(`/central/bancos/movimientos/${x.id}/anular`, { cuerpo: { motivo: motivo.trim() } }); m.recargar(); onCambio("Movimiento anulado."); }
    catch (e) { onError((e as Error).message); }
  };
  const desdeOtra = (x: Mov) => (x.cxpPagoId ? "Se anula desde Cuentas por pagar" : x.turnoId ? "Se cambia desde Cierres de caja" : x.cajaChicaMovId ? "Se anula desde Caja chica" : null);
  return (
    <section className="tarjeta">
      <div className="bc-det-cab">
        <div><h2 style={{ margin: 0 }}>{cuenta.banco} · {cuenta.nombre}</h2>
          <span className="suave pequeno">{TIPO_CUENTA[cuenta.tipo]} en {cuenta.moneda}{cuenta.numero ? ` · Nº ${cuenta.numero}` : ""} · saldo inicial {dinero(cuenta.saldoInicial, cuenta.moneda)} al {fecha(cuenta.fechaSaldoInicial)}</span></div>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          {cuenta.activa && (["DEPOSITO", "RETIRO", "CARGO", "INTERES", "AJUSTE"] as TipoMov[]).map((t) => <button key={t} className={"boton chico" + (t === "DEPOSITO" ? " primario" : "")} onClick={() => setNuevo(t)}>{TIPOS[t]}</button>)}
          {cuenta.activa && <a className="boton chico" href={`#conciliacion?cuenta=${cuenta.id}`}>Conciliar con el banco</a>}
          <button className="boton chico" onClick={onEditar}>Editar cuenta</button>
        </div>
      </div>
      {nuevo && <FormMovimiento cuenta={cuenta} tipo={nuevo} onCerrar={() => setNuevo(null)} onListo={(t) => { setNuevo(null); m.recargar(); onCambio(t); }} />}
      <div className="panel cab-compra">
        <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
        <label className="interruptor"><input type="checkbox" checked={anulados} onChange={(e) => setAnulados(e.target.checked)} /><span>Ver anulados</span></label>
      </div>
      <Aviso texto={m.error} />
      {d && (
        <div className="bc-resumen">
          <div><span>Saldo al empezar</span><b>{dinero(d.saldoAntes, cuenta.moneda)}</b></div>
          <div className="entra"><span>Entradas</span><b>+{dinero(d.entradas, cuenta.moneda)}</b></div>
          <div className="sale"><span>Salidas</span><b>−{dinero(d.salidas, cuenta.moneda)}</b></div>
          <div><span>Saldo al final</span><b>{dinero(d.saldoDespues, cuenta.moneda)}</b></div>
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Fecha</th><th>Movimiento</th><th>Detalle</th><th className="der">Entra</th><th className="der">Sale</th><th className="der">Saldo</th><th /></tr></thead>
          <tbody>
            {!d?.movimientos.length && <tr><td colSpan={7} className="suave">{m.cargando ? "Cargando…" : "No hay movimientos en esas fechas."}</td></tr>}
            {d?.movimientos.map((x) => {
              const v = Number(x.monto);
              return (
                <tr key={x.id} className={x.anulado ? "cp-anulado" : ""}>
                  <td>{fecha(x.fecha)}</td>
                  <td><b>{TIPOS[x.tipo]}</b>{x.conciliado && <span className="cp-chip verde" style={{ marginLeft: 6 }}>Conciliado</span>}
                    {x.anulado && <div className="texto-alerta pequeno">Anulado{x.motivoAnulacion ? `: ${x.motivoAnulacion}` : ""}</div>}</td>
                  <td className="pequeno">{[x.contraparte, x.descripcion, x.referencia && `Ref. ${x.referencia}`].filter(Boolean).join(" · ") || "—"}{x.usuario && <div className="suave">{x.usuario}</div>}</td>
                  <td className="der bc-entra">{v > 0 ? dinero(v, cuenta.moneda) : ""}</td>
                  <td className="der bc-sale">{v < 0 ? dinero(-v, cuenta.moneda) : ""}</td>
                  <td className="der"><b>{x.saldo != null ? dinero(x.saldo, cuenta.moneda) : "—"}</b></td>
                  <td className="der">{!x.anulado && !x.conciliado && (desdeOtra(x)
                    ? <span className="suave pequeno" title={desdeOtra(x)!}>Desde su pantalla</span>
                    : <button className="boton chico peligro" onClick={() => anular(x)}>Anular</button>)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FormMovimiento({ cuenta, tipo, onCerrar, onListo }: { cuenta: Cuenta; tipo: TipoMov; onCerrar: () => void; onListo: (t: string) => void }) {
  const [monto, setMonto] = useState("");
  const [f, setF] = useState(hoy());
  const [descripcion, setDescripcion] = useState("");
  const [referencia, setReferencia] = useState("");
  const [sale, setSale] = useState(false);
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try {
      await api("/central/bancos/movimientos", { cuerpo: { cuentaId: cuenta.id, tipo, fecha: f, monto: Number(monto).toFixed(2), ...(tipo === "AJUSTE" ? { sale } : {}),
        ...(descripcion.trim() ? { descripcion: descripcion.trim() } : {}), ...(referencia.trim() ? { referencia: referencia.trim() } : {}) } });
      onListo(`${TIPOS[tipo]} de ${dinero(monto, cuenta.moneda)} anotado en ${cuenta.nombre}.`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="tarjeta cp-pago">
      <b>{TIPOS[tipo]} · {cuenta.nombre}</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Monto ({SIMBOLO[cuenta.moneda]})</span><input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 140 }} /></label>
        {tipo === "AJUSTE" && <label className="campo"><span>El ajuste</span><select value={sale ? "1" : ""} onChange={(e) => setSale(!!e.target.value)}><option value="">Suma al saldo</option><option value="1">Resta del saldo</option></select></label>}
        <label className="campo"><span>Fecha</span><input type="date" value={f} max={hoy()} onChange={(e) => setF(e.target.value)} /></label>
        <label className="campo"><span>Referencia (opcional)</span><input value={referencia} maxLength={60} onChange={(e) => setReferencia(e.target.value)} style={{ width: 150 }} /></label>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Descripción{tipo === "AJUSTE" ? " (obligatoria)" : ""}</span><input value={descripcion} maxLength={200} onChange={(e) => setDescripcion(e.target.value)} /></label>
      </div>
      <Aviso texto={error} />
      <div className="fila-acciones">
        <button className="boton primario" disabled={!(Number(monto) > 0) || (tipo === "AJUSTE" && descripcion.trim().length < 3)} onClick={guardar}>Guardar</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

function FormTransferencia({ cuentas, onCerrar, onListo }: { cuentas: Cuenta[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const [desde, setDesde] = useState(cuentas[0]?.id ?? "");
  const de = cuentas.find((c) => c.id === desde);
  const destinos = cuentas.filter((c) => c.id !== desde && c.moneda === de?.moneda);
  const [hacia, setHacia] = useState("");
  const [monto, setMonto] = useState("");
  const [f, setF] = useState(hoy());
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState("");
  const a = destinos.find((c) => c.id === hacia) ?? destinos[0];
  const guardar = async () => {
    setError("");
    try {
      await api("/central/bancos/transferencias", { cuerpo: { desdeId: desde, haciaId: a!.id, fecha: f, monto: Number(monto).toFixed(2), ...(referencia.trim() ? { referencia: referencia.trim() } : {}) } });
      onListo(`Transferencia de ${dinero(monto, de!.moneda)} de ${de!.nombre} a ${a!.nombre}.`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Transferir entre cuentas</h3>
        <label className="campo"><span>Sale de</span><select value={desde} onChange={(e) => { setDesde(e.target.value); setHacia(""); }}>{cuentas.map((c) => <option key={c.id} value={c.id}>{c.banco} · {c.nombre} ({dinero(c.saldo, c.moneda)})</option>)}</select></label>
        <label className="campo"><span>Entra a</span>
          {destinos.length ? <select value={a?.id ?? ""} onChange={(e) => setHacia(e.target.value)}>{destinos.map((c) => <option key={c.id} value={c.id}>{c.banco} · {c.nombre}</option>)}</select>
            : <span className="suave">No hay otra cuenta activa en {de?.moneda}.</span>}</label>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Monto</span><input inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 140 }} /></label>
          <label className="campo"><span>Fecha</span><input type="date" value={f} max={hoy()} onChange={(e) => setF(e.target.value)} /></label>
          <label className="campo"><span>Referencia (opcional)</span><input value={referencia} maxLength={60} onChange={(e) => setReferencia(e.target.value)} /></label>
        </div>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={!a || !(Number(monto) > 0)} onClick={guardar}>Transferir</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

function FormCuenta({ cuenta, onCerrar, onListo }: { cuenta: Cuenta | null; onCerrar: () => void; onListo: (t: string, id?: string) => void }) {
  const [c, setC] = useState({
    banco: cuenta?.banco ?? "", nombre: cuenta?.nombre ?? "", numero: cuenta?.numero ?? "", tipo: cuenta?.tipo ?? "CORRIENTE", moneda: cuenta?.moneda ?? "DOP",
    saldoInicial: cuenta ? String(Number(cuenta.saldoInicial)) : "", fechaSaldoInicial: cuenta?.fechaSaldoInicial ?? hoy(), activa: cuenta?.activa ?? true,
  });
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try {
      const cuerpo = { ...c, numero: c.numero.trim() || undefined, saldoInicial: (Number(c.saldoInicial) || 0).toFixed(2) };
      if (cuenta) { await api(`/central/bancos/cuentas/${cuenta.id}`, { metodo: "PUT", cuerpo }); onListo("Cuenta guardada."); }
      else { const r = await api<{ id: string }>("/central/bancos/cuentas", { cuerpo }); onListo(`Cuenta «${c.nombre}» creada.`, r.id); }
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{cuenta ? "Editar cuenta" : "Nueva cuenta bancaria"}</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Banco</span><input value={c.banco} maxLength={60} placeholder="Banreservas, Popular, BHD…" onChange={(e) => setC({ ...c, banco: e.target.value })} /></label>
          <label className="campo"><span>Nombre para reconocerla</span><input value={c.nombre} maxLength={60} placeholder="Operaciones, Nómina…" onChange={(e) => setC({ ...c, nombre: e.target.value })} /></label>
          <label className="campo"><span>Número de cuenta (opcional)</span><input value={c.numero} maxLength={30} onChange={(e) => setC({ ...c, numero: e.target.value })} /></label>
          <label className="campo"><span>Tipo</span><select value={c.tipo} onChange={(e) => setC({ ...c, tipo: e.target.value as Cuenta["tipo"] })}>{Object.entries(TIPO_CUENTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="campo"><span>Moneda</span><select value={c.moneda} onChange={(e) => setC({ ...c, moneda: e.target.value as Cuenta["moneda"] })}><option value="DOP">Pesos (RD$)</option><option value="USD">Dólares (US$)</option><option value="EUR">Euros (€)</option></select></label>
          <label className="campo"><span>Saldo inicial</span><input inputMode="decimal" value={c.saldoInicial} onChange={(e) => setC({ ...c, saldoInicial: e.target.value.replace(/[^\d.-]/g, "") })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Al día</span><input type="date" value={c.fechaSaldoInicial} max={hoy()} onChange={(e) => setC({ ...c, fechaSaldoInicial: e.target.value })} /></label>
        </div>
        {cuenta && <label className="interruptor"><input type="checkbox" checked={c.activa} onChange={(e) => setC({ ...c, activa: e.target.checked })} /><span>Cuenta activa (desmárquela para cerrarla)</span></label>}
        <p className="suave pequeno">El saldo inicial es lo que tenía la cuenta ese día, según el banco. Lo que pase después se anota como movimientos.</p>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={c.banco.trim().length < 2 || c.nombre.trim().length < 2} onClick={guardar}>Guardar</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

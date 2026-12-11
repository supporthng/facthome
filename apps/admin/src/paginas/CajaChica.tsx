import { useState } from "react";
import { api, hoy, puede, rd } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";

/**
 * Caja chica (fondo fijo): el responsable anota cada gasto con su comprobante; cuando se va acabando, se repone lo gastado
 * (desde una cuenta bancaria o en efectivo) y el fondo vuelve a estar completo. El arqueo cuenta el efectivo y deja la diferencia anotada.
 * Crear cajas, reponer y anular una reposición piden además el permiso de Bancos.
 */
interface Caja { id: string; nombre: string; sucursalId: string; sucursal: string; responsableId: string | null; responsable: string | null; fondo: string; activa: boolean; saldo: string; porReponer: string; gastosPorReponer: number }
interface Mov {
  id: string; fecha: string; tipo: "APERTURA" | "GASTO" | "REPOSICION" | "AJUSTE"; monto: string; concepto: string | null; categoria: string | null; beneficiario: string | null;
  ncf: string | null; itbis: string; reposicionId: string | null; anulado: boolean; motivoAnulacion: string | null; usuario: string | null; cuenta: string | null; saldo: string | null;
}
interface Detalle {
  caja: { id: string; nombre: string; fondo: string; saldo: string }; desde: string; hasta: string; saldoAntes: string; saldoDespues: string; movimientos: Mov[];
  porCategoria: { categoria: string; monto: string }[];
  porReponer: { id: string; fecha: string; monto: string; concepto: string | null; categoria: string | null; beneficiario: string | null; ncf: string | null; itbis: string }[];
}
const TIPOS = { APERTURA: "Fondo inicial", GASTO: "Gasto", REPOSICION: "Reposición", AJUSTE: "Ajuste (arqueo)" };
const fecha = (f: string) => f.split("-").reverse().join("/");
const limpia = (v: string) => v.replace(/[^\d.]/g, "");

export function CajaChica() {
  const r = useDatos<{ cajas: Caja[]; categorias: string[] }>("/central/caja-chica");
  const bancos = puede("admin.bancos");
  const [sel, setSel] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const cajas = r.datos?.cajas ?? [];
  const actual = cajas.find((c) => c.id === sel) ?? cajas.find((c) => c.activa) ?? null;
  const listo = (t: string) => { setMsg({ t, tipo: "ok" }); r.recargar(); };
  return (
    <>
      <Encabezado titulo="Caja chica" descripcion="Efectivo para gastos menores: cada gasto con su comprobante, la reposición de lo gastado y el arqueo.">
        {bancos && <button className="boton primario" onClick={() => setNueva(true)}>Nueva caja chica</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={r.error} />
      {r.datos && !cajas.length && <div className="tarjeta"><p>{bancos ? "Todavía no hay cajas chicas. Cree una con su fondo (por ejemplo RD$ 10,000) y su responsable." : "Todavía no hay cajas chicas: pídale a quien maneja Bancos que cree una."}</p></div>}
      {cajas.length > 0 && (
        <div className="bc-cuentas">
          {cajas.map((c) => {
            const usado = Number(c.fondo) > 0 ? Math.min(100, Math.max(0, (Number(c.saldo) / Number(c.fondo)) * 100)) : 0;
            return (
              <button key={c.id} type="button" className={"bc-cuenta" + (actual?.id === c.id ? " activa" : "") + (c.activa ? "" : " cerrada")} onClick={() => setSel(c.id)} aria-pressed={actual?.id === c.id}>
                <span className="bc-banco">{c.sucursal}</span>
                <b>{c.nombre}</b>
                <small>Fondo {rd(c.fondo)}{c.responsable ? ` · ${c.responsable}` : ""}{c.activa ? "" : " · cerrada"}</small>
                <span className={"bc-saldo" + (Number(c.saldo) < 0 ? " negativo" : "")}>{rd(c.saldo)}</span>
                <span className="kc-barra"><span style={{ width: `${usado}%`, background: usado < 25 ? "var(--error)" : usado < 50 ? "#e9a23b" : "var(--ok)" }} /></span>
                {c.gastosPorReponer > 0 && <small>{c.gastosPorReponer} gasto(s) por reponer · {rd(c.porReponer)}</small>}
              </button>
            );
          })}
        </div>
      )}
      {actual && <DetalleCaja key={actual.id} caja={actual} categorias={r.datos?.categorias ?? []} bancos={bancos} onCambio={listo} onError={(t) => setMsg({ t, tipo: "error" })} />}
      {nueva && <FormNueva onCerrar={() => setNueva(false)} onListo={(t, id) => { setNueva(false); setSel(id); listo(t); }} />}
    </>
  );
}

function DetalleCaja({ caja, categorias, bancos, onCambio, onError }: { caja: Caja; categorias: string[]; bancos: boolean; onCambio: (t: string) => void; onError: (t: string) => void }) {
  const h = hoy();
  const [desde, setDesde] = useState(h.slice(0, 8) + "01");
  const [hasta, setHasta] = useState(h);
  const [anulados, setAnulados] = useState(false);
  const [form, setForm] = useState<"gasto" | "arqueo" | "reponer" | null>(null);
  const d = useDatos<Detalle>(`/central/caja-chica/${caja.id}/movimientos?desde=${desde}&hasta=${hasta}${anulados ? "&anulados=1" : ""}`, [desde, hasta, anulados]);
  const recargar = (t: string) => { setForm(null); d.recargar(); onCambio(t); };
  const anular = async (m: Mov) => {
    const motivo = prompt(`¿Por qué se anula ${m.tipo === "GASTO" ? "el gasto" : "la " + TIPOS[m.tipo].toLowerCase()} de ${rd(Math.abs(Number(m.monto)))}?`);
    if (!motivo || motivo.trim().length < 3) return;
    const url = m.tipo === "APERTURA" || m.tipo === "REPOSICION" ? `/central/bancos/caja-chica/movimientos/${m.id}/anular` : `/central/caja-chica/movimientos/${m.id}/anular`;
    try { await api(url, { cuerpo: { motivo: motivo.trim() } }); recargar("Movimiento anulado."); } catch (e) { onError((e as Error).message); }
  };
  const dd = d.datos;
  return (
    <section className="tarjeta">
      <div className="bc-det-cab">
        <div><h2 style={{ margin: 0 }}>{caja.nombre}</h2><span className="suave pequeno">{caja.sucursal} · fondo fijo {rd(caja.fondo)} · hay {rd(caja.saldo)}</span></div>
        {caja.activa && (
          <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
            <button className="boton chico primario" onClick={() => setForm("gasto")}>Anotar gasto</button>
            <button className="boton chico" onClick={() => setForm("arqueo")}>Arqueo</button>
            {bancos && caja.gastosPorReponer > 0 && <button className="boton chico" onClick={() => setForm("reponer")}>Reponer {rd(caja.porReponer)}</button>}
          </div>
        )}
      </div>
      {form === "gasto" && <FormGasto caja={caja} categorias={categorias} onCerrar={() => setForm(null)} onListo={recargar} />}
      {form === "arqueo" && <FormArqueo caja={caja} onCerrar={() => setForm(null)} onListo={recargar} />}
      {form === "reponer" && dd && <FormReponer caja={caja} gastos={dd.porReponer} onCerrar={() => setForm(null)} onListo={recargar} />}
      <div className="panel cab-compra">
        <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
        <label className="interruptor"><input type="checkbox" checked={anulados} onChange={(e) => setAnulados(e.target.checked)} /><span>Ver anulados</span></label>
      </div>
      <Aviso texto={d.error} />
      {dd && dd.porCategoria.length > 0 && (
        <div className="kc-categorias">{dd.porCategoria.map((c) => <span key={c.categoria}>{c.categoria}<b>{rd(c.monto)}</b></span>)}</div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Fecha</th><th>Movimiento</th><th>Detalle</th><th>Comprobante</th><th className="der">Entra</th><th className="der">Sale</th><th className="der">Queda</th><th /></tr></thead>
          <tbody>
            {dd && <tr className="suave"><td colSpan={6}>Había al empezar</td><td className="der">{rd(dd.saldoAntes)}</td><td /></tr>}
            {!dd?.movimientos.length && <tr><td colSpan={8} className="suave">{d.cargando ? "Cargando…" : "No hay movimientos en esas fechas."}</td></tr>}
            {dd?.movimientos.map((m) => {
              const v = Number(m.monto);
              const puedeAnular = !m.anulado && (m.tipo === "APERTURA" || m.tipo === "REPOSICION" ? bancos : !m.reposicionId);
              return (
                <tr key={m.id} className={m.anulado ? "cp-anulado" : ""}>
                  <td>{fecha(m.fecha)}</td>
                  <td><b>{TIPOS[m.tipo]}</b>{m.categoria && <div className="suave pequeno">{m.categoria}</div>}
                    {m.tipo === "GASTO" && !m.anulado && <div>{m.reposicionId ? <span className="cp-chip verde">Repuesto</span> : <span className="cp-chip ambar">Por reponer</span>}</div>}
                    {m.anulado && <div className="texto-alerta pequeno">Anulado{m.motivoAnulacion ? `: ${m.motivoAnulacion}` : ""}</div>}</td>
                  <td className="pequeno">{[m.concepto, m.beneficiario && `A ${m.beneficiario}`, m.cuenta && `De ${m.cuenta}`].filter(Boolean).join(" · ") || "—"}{m.usuario && <div className="suave">{m.usuario}</div>}</td>
                  <td className="pequeno">{m.ncf ? <>{m.ncf}{Number(m.itbis) > 0 && <div className="suave">ITBIS {rd(m.itbis)}</div>}</> : m.tipo === "GASTO" ? <span className="suave">Sin NCF</span> : ""}</td>
                  <td className="der bc-entra">{v > 0 ? rd(v) : ""}</td>
                  <td className="der bc-sale">{v < 0 ? rd(-v) : ""}</td>
                  <td className="der"><b>{m.saldo != null ? rd(m.saldo) : "—"}</b></td>
                  <td className="der">{puedeAnular && <button className="boton chico peligro" onClick={() => anular(m)}>Anular</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function FormGasto({ caja, categorias, onCerrar, onListo }: { caja: Caja; categorias: string[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const [g, setG] = useState({ monto: "", concepto: "", categoria: "Otros", beneficiario: "", ncf: "", rnc: "", itbis: "", fecha: hoy() });
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try {
      await api(`/central/caja-chica/${caja.id}/gastos`, { cuerpo: { monto: Number(g.monto).toFixed(2), concepto: g.concepto.trim(), categoria: g.categoria, fecha: g.fecha,
        ...(g.beneficiario.trim() ? { beneficiario: g.beneficiario.trim() } : {}), ...(g.ncf.trim() ? { ncf: g.ncf.trim().toUpperCase() } : {}), ...(g.ncf.trim() && g.rnc.trim() ? { rncSuplidor: g.rnc.trim() } : {}), ...(Number(g.itbis) > 0 ? { itbis: Number(g.itbis).toFixed(2) } : {}) } });
      onListo(`Gasto de ${rd(g.monto)} anotado.`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="tarjeta cp-pago">
      <b>Anotar gasto · hay {rd(caja.saldo)}</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Monto</span><input inputMode="decimal" value={g.monto} onChange={(e) => setG({ ...g, monto: limpia(e.target.value) })} style={{ width: 120 }} /></label>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>En qué se gastó</span><input value={g.concepto} maxLength={200} placeholder="Gasolina del camión de entregas…" onChange={(e) => setG({ ...g, concepto: e.target.value })} /></label>
        <label className="campo"><span>Categoría</span><select value={g.categoria} onChange={(e) => setG({ ...g, categoria: e.target.value })}>{categorias.map((c) => <option key={c} value={c}>{c}</option>)}</select></label>
        <label className="campo"><span>A quién se pagó (opcional)</span><input value={g.beneficiario} maxLength={120} onChange={(e) => setG({ ...g, beneficiario: e.target.value })} /></label>
        <label className="campo"><span>NCF (opcional)</span><input value={g.ncf} maxLength={13} placeholder="B0100000001" onChange={(e) => setG({ ...g, ncf: e.target.value })} style={{ width: 140 }} /></label>
        {g.ncf.trim() && <label className="campo"><span>RNC o cédula de quien lo emitió (para el 606)</span><input value={g.rnc} maxLength={13} inputMode="numeric" onChange={(e) => setG({ ...g, rnc: e.target.value.replace(/[^\d-]/g, "") })} style={{ width: 160 }} /></label>}
        <label className="campo"><span>ITBIS (opcional)</span><input inputMode="decimal" value={g.itbis} onChange={(e) => setG({ ...g, itbis: limpia(e.target.value) })} style={{ width: 100 }} /></label>
        <label className="campo"><span>Fecha</span><input type="date" value={g.fecha} max={hoy()} onChange={(e) => setG({ ...g, fecha: e.target.value })} /></label>
      </div>
      {Number(g.monto) > Number(caja.saldo) && <Aviso texto="Ese gasto pasa de lo que hay en la caja: pida la reposición." />}
      <Aviso texto={error} />
      <div className="fila-acciones">
        <button className="boton primario" disabled={!(Number(g.monto) > 0) || g.concepto.trim().length < 3 || Number(g.monto) > Number(caja.saldo)} onClick={guardar}>Guardar gasto</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

function FormArqueo({ caja, onCerrar, onListo }: { caja: Caja; onCerrar: () => void; onListo: (t: string) => void }) {
  const [contado, setContado] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState("");
  const dif = contado === "" ? 0 : Number(contado) - Number(caja.saldo);
  const guardar = async () => {
    setError("");
    try {
      const r = await api<{ cuadra: boolean; diferencia: string }>(`/central/caja-chica/${caja.id}/arqueo`, { cuerpo: { contado: Number(contado).toFixed(2), ...(nota.trim() ? { nota: nota.trim() } : {}) } });
      onListo(r.cuadra ? "La caja cuadra." : `Arqueo anotado: ${Number(r.diferencia) > 0 ? "sobrante" : "faltante"} de ${rd(Math.abs(Number(r.diferencia)))}.`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="tarjeta cp-pago">
      <b>Arqueo: cuente el efectivo de la caja</b>
      <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Efectivo contado</span><input inputMode="decimal" value={contado} onChange={(e) => setContado(limpia(e.target.value))} style={{ width: 140 }} /></label>
        <span>Debería haber <b>{rd(caja.saldo)}</b>{contado !== "" && (Math.abs(dif) < 0.005 ? <b className="texto-ok"> · cuadra</b> : <b className="texto-alerta"> · {dif > 0 ? "sobran" : "faltan"} {rd(Math.abs(dif))}</b>)}</span>
        {contado !== "" && Math.abs(dif) >= 0.005 && <label className="campo" style={{ flex: "1 1 240px" }}><span>Explique la diferencia</span><input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} /></label>}
      </div>
      <Aviso texto={error} />
      <div className="fila-acciones">
        <button className="boton primario" disabled={contado === "" || (Math.abs(dif) >= 0.005 && nota.trim().length < 3)} onClick={guardar}>Guardar arqueo</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

function FormReponer({ caja, gastos, onCerrar, onListo }: { caja: Caja; gastos: Detalle["porReponer"]; onCerrar: () => void; onListo: (t: string) => void }) {
  const cuentas = useDatos<{ id: string; banco: string; nombre: string; moneda: string }[]>("/central/cxp/cuentas-bancarias");
  const [cuenta, setCuenta] = useState("");
  const [referencia, setReferencia] = useState("");
  const [error, setError] = useState("");
  const total = gastos.reduce((a, g) => a + Number(g.monto), 0);
  const guardar = async () => {
    setError("");
    try {
      const r = await api<{ monto: string; gastos: number }>(`/central/bancos/caja-chica/${caja.id}/reponer`, { cuerpo: { ...(cuenta ? { cuentaId: cuenta } : {}), ...(referencia.trim() ? { referencia: referencia.trim() } : {}) } });
      onListo(`Reposición de ${rd(r.monto)} (${r.gastos} gastos): la caja vuelve a tener su fondo.`);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="tarjeta cp-pago kc-imprimible">
      <b>Reposición de la caja chica «{caja.nombre}»</b>
      <table className="tabla">
        <thead><tr><th>Fecha</th><th>Gasto</th><th>Comprobante</th><th className="der">Monto</th></tr></thead>
        <tbody>{gastos.map((g) => <tr key={g.id}><td>{fecha(g.fecha)}</td><td>{g.concepto}{g.categoria && <div className="suave pequeno">{g.categoria}{g.beneficiario ? ` · ${g.beneficiario}` : ""}</div>}</td><td className="pequeno">{g.ncf ?? "Sin NCF"}</td><td className="der">{rd(g.monto)}</td></tr>)}</tbody>
        <tfoot><tr><td colSpan={3}><b>Total a reponer</b></td><td className="der"><b>{rd(total)}</b></td></tr></tfoot>
      </table>
      <div className="fila-acciones no-imprimir" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <label className="campo"><span>Sale de</span><select value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
          <option value="">Efectivo (sin banco)</option>{(cuentas.datos ?? []).filter((c) => c.moneda === "DOP").map((c) => <option key={c.id} value={c.id}>{c.banco} · {c.nombre}</option>)}</select></label>
        <label className="campo"><span>Referencia o cheque (opcional)</span><input value={referencia} maxLength={60} onChange={(e) => setReferencia(e.target.value)} /></label>
      </div>
      <Aviso texto={error} />
      <div className="fila-acciones no-imprimir">
        <button className="boton primario" onClick={guardar}>Reponer {rd(total)}</button>
        <button className="boton" onClick={() => window.print()}>Imprimir relación</button>
        <button className="boton" onClick={onCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

function FormNueva({ onCerrar, onListo }: { onCerrar: () => void; onListo: (t: string, id: string) => void }) {
  const cat = useCatalogo();
  const cuentas = useDatos<{ id: string; banco: string; nombre: string; moneda: string }[]>("/central/cxp/cuentas-bancarias");
  const [k, setK] = useState({ sucursalId: cat.sucursales[0]?.id ?? "", nombre: "", responsableId: "", fondo: "", cuentaId: "" });
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try {
      const r = await api<{ id: string }>("/central/bancos/caja-chica", { cuerpo: { sucursalId: k.sucursalId, nombre: k.nombre.trim(), fondo: Number(k.fondo).toFixed(2),
        ...(k.responsableId ? { responsableId: k.responsableId } : {}), ...(k.cuentaId ? { cuentaId: k.cuentaId } : {}) } });
      onListo(`Caja chica «${k.nombre}» creada con ${rd(k.fondo)}.`, r.id);
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Nueva caja chica</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Sucursal</span><select value={k.sucursalId} onChange={(e) => setK({ ...k, sucursalId: e.target.value })}>{cat.sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
          <label className="campo"><span>Nombre</span><input value={k.nombre} maxLength={60} placeholder="Caja chica tienda" onChange={(e) => setK({ ...k, nombre: e.target.value })} /></label>
          <label className="campo"><span>Responsable</span><select value={k.responsableId} onChange={(e) => setK({ ...k, responsableId: e.target.value })}>
            <option value="">—</option>{cat.usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>
          <label className="campo"><span>Fondo fijo (RD$)</span><input inputMode="decimal" value={k.fondo} onChange={(e) => setK({ ...k, fondo: limpia(e.target.value) })} style={{ width: 130 }} /></label>
          <label className="campo"><span>El fondo sale de</span><select value={k.cuentaId} onChange={(e) => setK({ ...k, cuentaId: e.target.value })}>
            <option value="">Efectivo (sin banco)</option>{(cuentas.datos ?? []).filter((c) => c.moneda === "DOP").map((c) => <option key={c.id} value={c.id}>{c.banco} · {c.nombre}</option>)}</select></label>
        </div>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={!k.sucursalId || k.nombre.trim().length < 2 || !(Number(k.fondo) > 0)} onClick={guardar}>Crear</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

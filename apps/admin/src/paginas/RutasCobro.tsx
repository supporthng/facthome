import { useState } from "react";
import { api, hoy, num, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Rutas de cobro: cada ruta (zona o barrio) tiene un cobrador; se le ponen cuentas en el orden en que se visitan.
 * Y el cierre del día: lo que cobró cada cobrador y lo que ya entregó en la tienda.
 */
interface Ruta { id: string; nombre: string; zona: string | null; activa: boolean; cobradorId: string; cobrador: string; cuentas: number }
interface Cuenta { planId: string; cliente: string; telefono: string | null; direccion: string | null; plan: string; factura: number | null; orden: number | null; rutaId: string | null; cobrador: string | null; saldo: string }
interface Cierre {
  fecha: string;
  cobradores: { cobradorId: string; cobrador: string; formas: { formaPago: string; cobros: number; total: string }[]; cobrado: string; entregado: string; pendiente: string }[];
  entregas: { id: string; cobrador: string; monto: string; nota: string | null; creadaEn: string; recibidoPor: string | null }[];
}
const FORMA: Record<string, string> = { EFECTIVO: "Efectivo", TARJETA: "Tarjeta", TRANSFERENCIA: "Transferencia", OTRO: "Otro" };
const decimal = (v: string) => v.replace(/[^\d.]/g, "");
const hora = (iso: string) => new Date(iso).toLocaleTimeString("es-DO", { timeZone: "America/Santo_Domingo", hour: "numeric", minute: "2-digit" });

export function RutasCobro() {
  const [tab, setTab] = useState<"rutas" | "cierre">("rutas");
  return (
    <>
      <Encabezado titulo="Rutas de cobro" descripcion="Arme las rutas por zona o barrio, ponga a cada cobrador en la suya y ordene las visitas. Al final del día, anote lo que entregó." />
      <div className="fila-acciones" style={{ marginBottom: 10 }}>
        <button className={"boton" + (tab === "rutas" ? " primario" : "")} onClick={() => setTab("rutas")}>Rutas</button>
        <button className={"boton" + (tab === "cierre" ? " primario" : "")} onClick={() => setTab("cierre")}>Cierre del día</button>
      </div>
      {tab === "rutas" ? <Rutas /> : <CierreDia />}
    </>
  );
}

function Rutas() {
  const rutas = useDatos<Ruta[]>("/central/cobranza/rutas");
  const cobradores = useDatos<{ id: string; nombre: string }[]>("/central/cobranza/cobradores");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Ruta> | null>(null);
  const error = (e: unknown) => setMsg({ t: (e as Error).message, tipo: "error" });

  const guardar = async () => {
    if (!edit) return;
    try {
      const cuerpo = { nombre: edit.nombre ?? "", zona: edit.zona ?? "", cobradorId: edit.cobradorId ?? "", ...(edit.id ? { activa: edit.activa ?? true } : {}) };
      if (edit.id) await api(`/central/cobranza/rutas/${edit.id}`, { metodo: "PUT", cuerpo });
      else await api("/central/cobranza/rutas", { cuerpo });
      setEdit(null); setMsg({ t: "Ruta guardada.", tipo: "ok" }); rutas.recargar();
    } catch (e) { error(e); }
  };
  const borrar = async (r: Ruta) => {
    try { await api(`/central/cobranza/rutas/${r.id}`, { metodo: "DELETE" }); if (sel === r.id) setSel(null); setMsg({ t: `Ruta «${r.nombre}» borrada. Sus cuentas conservan el cobrador.`, tipo: "ok" }); rutas.recargar(); } catch (e) { error(e); }
  };

  return (
    <>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={rutas.error || cobradores.error} />
      <div className="tarjeta" style={{ overflowX: "auto" }}>
        <div className="fila-acciones" style={{ marginBottom: 8 }}>
          <button className="boton primario" onClick={() => setEdit({ nombre: "", zona: "", cobradorId: cobradores.datos?.[0]?.id ?? "" })}>Nueva ruta</button>
        </div>
        <table className="tabla">
          <thead><tr><th>Ruta</th><th>Zona</th><th>Cobrador</th><th className="der">Cuentas</th><th /></tr></thead>
          <tbody>
            {(rutas.datos ?? []).length === 0 && <tr><td colSpan={5} className="suave">{rutas.cargando ? "Cargando…" : "Todavía no hay rutas. Cree la primera."}</td></tr>}
            {(rutas.datos ?? []).map((r) => (
              <tr key={r.id} style={sel === r.id ? { background: "var(--fondo-suave, rgba(0,0,0,.04))" } : undefined}>
                <td><b>{r.nombre}</b>{!r.activa && <span className="suave"> · desactivada</span>}</td>
                <td>{r.zona ?? <span className="suave">—</span>}</td><td>{r.cobrador}</td><td className="der">{num(r.cuentas)}</td>
                <td className="der" style={{ whiteSpace: "nowrap" }}>
                  <button className="boton chico primario" onClick={() => setSel(sel === r.id ? null : r.id)}>{sel === r.id ? "Cerrar" : "Cuentas y orden"}</button>{" "}
                  <button className="boton chico" onClick={() => setEdit(r)}>Editar</button>{" "}
                  <button className="boton chico" onClick={() => borrar(r)}>Borrar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {edit && (
        <div className="tarjeta" style={{ marginTop: 12, maxWidth: 640 }}>
          <b>{edit.id ? "Editar ruta" : "Nueva ruta"}</b>
          <div className="panel cab-compra">
            <label className="campo"><span>Nombre</span><input value={edit.nombre ?? ""} maxLength={60} onChange={(e) => setEdit({ ...edit, nombre: e.target.value })} placeholder="Ruta Norte" /></label>
            <label className="campo"><span>Zona o barrios</span><input value={edit.zona ?? ""} maxLength={120} onChange={(e) => setEdit({ ...edit, zona: e.target.value })} placeholder="Los Mina, Sabana Perdida" /></label>
            <label className="campo"><span>Cobrador</span>
              <select value={edit.cobradorId ?? ""} onChange={(e) => setEdit({ ...edit, cobradorId: e.target.value })}>
                <option value="">Elegir…</option>{(cobradores.datos ?? []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select></label>
            {edit.id && <label className="campo"><span>Estado</span>
              <select value={edit.activa === false ? "no" : "si"} onChange={(e) => setEdit({ ...edit, activa: e.target.value === "si" })}><option value="si">Activa</option><option value="no">Desactivada</option></select></label>}
          </div>
          {edit.id && <p className="suave" style={{ margin: "0 0 8px" }}>Si cambia el cobrador, todas las cuentas de la ruta pasan a él.</p>}
          <div className="fila-acciones"><button className="boton primario" onClick={guardar} disabled={!(edit.nombre ?? "").trim() || !edit.cobradorId}>Guardar</button><button className="boton" onClick={() => setEdit(null)}>Cancelar</button></div>
        </div>
      )}

      {sel && (rutas.datos ?? []).find((r) => r.id === sel) && <CuentasRuta ruta={(rutas.datos ?? []).find((r) => r.id === sel)!} onCambio={() => rutas.recargar()} onError={error} />}
    </>
  );
}

function CuentasRuta({ ruta, onCambio, onError }: { ruta: Ruta; onCambio: () => void; onError: (e: unknown) => void }) {
  const dentro = useDatos<Cuenta[]>(`/central/cobranza/rutas/cuentas?rutaId=${ruta.id}`, [ruta.id]);
  const libres = useDatos<Cuenta[]>("/central/cobranza/rutas/cuentas?rutaId=SIN", [ruta.id]);
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const lista = dentro.datos ?? [];
  const recargar = () => { dentro.recargar(); libres.recargar(); onCambio(); };

  const mover = async (i: number, d: -1 | 1) => {
    const j = i + d; if (j < 0 || j >= lista.length) return;
    const ids = lista.map((c) => c.planId); [ids[i], ids[j]] = [ids[j], ids[i]];
    try { await api(`/central/cobranza/rutas/${ruta.id}/orden`, { metodo: "PUT", cuerpo: { planIds: ids } }); dentro.recargar(); } catch (e) { onError(e); }
  };
  const quitar = async (c: Cuenta) => {
    try { await api("/central/cobranza/rutas/asignar", { metodo: "PUT", cuerpo: { rutaId: null, planIds: [c.planId] } }); recargar(); } catch (e) { onError(e); }
  };
  const agregar = async () => {
    if (!marcadas.size) return;
    try { await api("/central/cobranza/rutas/asignar", { metodo: "PUT", cuerpo: { rutaId: ruta.id, planIds: [...marcadas] } }); setMarcadas(new Set()); recargar(); } catch (e) { onError(e); }
  };
  const visibles = (libres.datos ?? []).filter((c) => !q.trim() || (c.cliente + " " + (c.direccion ?? "")).toLowerCase().includes(q.trim().toLowerCase()));
  const alternar = (id: string) => setMarcadas((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="tarjeta" style={{ marginTop: 12 }}>
      <b>{ruta.nombre}</b> <span className="suave">· cobrador: {ruta.cobrador} · se visita en este orden</span>
      <Aviso texto={dentro.error || libres.error} />
      <table className="tabla" style={{ marginTop: 8 }}>
        <thead><tr><th>#</th><th>Cliente</th><th>Dirección</th><th className="der">Saldo</th><th /></tr></thead>
        <tbody>
          {lista.length === 0 && <tr><td colSpan={5} className="suave">{dentro.cargando ? "Cargando…" : "La ruta no tiene cuentas. Agréguelas abajo."}</td></tr>}
          {lista.map((c, i) => (
            <tr key={c.planId}>
              <td>{i + 1}</td><td><b>{c.cliente}</b>{c.factura && <span className="suave"> · Fact. #{c.factura}</span>}<div className="suave">{c.telefono ?? "Sin teléfono"}</div></td>
              <td>{c.direccion ?? <span className="suave">Sin dirección</span>}</td><td className="der">{rd(c.saldo)}</td>
              <td className="der" style={{ whiteSpace: "nowrap" }}>
                <button className="boton chico" disabled={i === 0} onClick={() => mover(i, -1)} aria-label="Subir">↑</button>{" "}
                <button className="boton chico" disabled={i === lista.length - 1} onClick={() => mover(i, 1)} aria-label="Bajar">↓</button>{" "}
                <button className="boton chico" onClick={() => quitar(c)}>Quitar</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <hr />
      <b>Agregar cuentas sin ruta</b>
      <div className="fila-acciones" style={{ margin: "6px 0" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar cliente o dirección" style={{ maxWidth: 320 }} />
        <button className="boton primario" disabled={!marcadas.size} onClick={agregar}>Agregar {marcadas.size ? `(${marcadas.size})` : ""} a la ruta</button>
      </div>
      <div style={{ maxHeight: 320, overflowY: "auto" }}>
        <table className="tabla">
          <tbody>
            {visibles.length === 0 && <tr><td className="suave">{libres.cargando ? "Cargando…" : "No hay cuentas sin ruta."}</td></tr>}
            {visibles.map((c) => (
              <tr key={c.planId}>
                <td style={{ width: 28 }}><input type="checkbox" checked={marcadas.has(c.planId)} onChange={() => alternar(c.planId)} aria-label={`Elegir ${c.cliente}`} /></td>
                <td><b>{c.cliente}</b><div className="suave">{c.direccion ?? "Sin dirección"}</div></td>
                <td className="suave">{c.cobrador ? `Cobrador actual: ${c.cobrador}` : "Sin cobrador"}</td><td className="der">{rd(c.saldo)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CierreDia() {
  const [fecha, setFecha] = useState(hoy());
  const cierre = useDatos<Cierre>(`/central/cobranza/cierre?fecha=${fecha}`, [fecha]);
  const [monto, setMonto] = useState<Record<string, string>>({});
  const [nota, setNota] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const datos = cierre.datos;

  const entregar = async (cobradorId: string) => {
    try {
      await api("/central/cobranza/entregas", { cuerpo: { cobradorId, fecha, monto: Number(monto[cobradorId]), ...(nota[cobradorId]?.trim() ? { nota: nota[cobradorId].trim() } : {}) } });
      setMonto({ ...monto, [cobradorId]: "" }); setNota({ ...nota, [cobradorId]: "" }); setMsg({ t: "Entrega anotada.", tipo: "ok" }); cierre.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  return (
    <>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={cierre.error} />
      <div className="panel cab-compra">
        <label className="campo"><span>Día</span><input type="date" value={fecha} max={hoy()} onChange={(e) => e.target.value && setFecha(e.target.value)} /></label>
      </div>
      {(datos?.cobradores ?? []).length === 0 && <div className="tarjeta suave">{cierre.cargando ? "Cargando…" : "Ningún cobrador registró cobros ese día."}</div>}
      {(datos?.cobradores ?? []).map((c) => (
        <div className="tarjeta" key={c.cobradorId} style={{ marginBottom: 12 }}>
          <div className="fila-acciones" style={{ justifyContent: "space-between" }}><b>{c.cobrador}</b>
            <span>Cobró <b>{rd(c.cobrado)}</b> · Entregó <b>{rd(c.entregado)}</b> · {Number(c.pendiente) > 0 ? <b style={{ color: "var(--peligro, #b3261e)" }}>Falta {rd(c.pendiente)}</b> : Number(c.pendiente) < 0 ? <b>Sobran {rd(Math.abs(Number(c.pendiente)))}</b> : <b>Cuadrado ✓</b>}</span></div>
          <div className="suave">{c.formas.map((f) => `${FORMA[f.formaPago] ?? f.formaPago}: ${rd(f.total)} (${f.cobros})`).join(" · ")}</div>
          {(datos?.entregas ?? []).filter((e) => e.cobrador === c.cobrador).map((e) => <div className="suave" key={e.id}>Entregó {rd(e.monto)} a las {hora(e.creadaEn)}{e.recibidoPor ? ` · recibió ${e.recibidoPor}` : ""}{e.nota ? ` · ${e.nota}` : ""}</div>)}
          <div className="fila-acciones" style={{ marginTop: 8 }}>
            <input inputMode="decimal" value={monto[c.cobradorId] ?? ""} onChange={(e) => setMonto({ ...monto, [c.cobradorId]: decimal(e.target.value) })} placeholder="Monto que entrega" style={{ maxWidth: 160 }} />
            <input value={nota[c.cobradorId] ?? ""} maxLength={200} onChange={(e) => setNota({ ...nota, [c.cobradorId]: e.target.value })} placeholder="Nota (opcional)" style={{ maxWidth: 260 }} />
            <button className="boton primario" disabled={!Number(monto[c.cobradorId])} onClick={() => entregar(c.cobradorId)}>Anotar entrega</button>
          </div>
        </div>
      ))}
      <p className="suave">El cobrado sale de los recibos de abono que hizo cada cobrador ese día. Un cobro hecho sin internet aparece cuando el teléfono lo envíe.</p>
    </>
  );
}

import { useState } from "react";
import { api, rd } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";

/**
 * Área comercial › Interesados (CRM): quien pregunta y todavía no compra. Se le da seguimiento (llamadas, WhatsApp, visitas, notas)
 * con la fecha del próximo contacto, va por etapas hasta ganarlo o perderlo, y al comprar se enlaza con su cliente.
 */
type Etapa = "NUEVO" | "CONTACTADO" | "COTIZADO" | "SOLICITUD" | "GANADO" | "PERDIDO";
interface Interesado {
  id: string; numero: number; sucursalId: string | null; sucursal: string | null; nombre: string; telefono: string | null; email: string | null; documento: string | null;
  interes: string; montoEstimado: string | null; formaPago: "CONTADO" | "CREDITO" | "NO_SABE"; origen: string; vendedorId: string | null; vendedor: string | null; etapa: Etapa;
  motivoPerdida: string | null; clienteId: string | null; cliente: string | null; proximoContacto: string | null; notas: string | null; creadoEn: string; ultimoContacto: string | null;
}
interface Detalle extends Interesado {
  actividades: { id: string; tipo: string; texto: string; creadoEn: string; usuario: string | null }[];
  parecidos: { tipo: "INTERESADO" | "CLIENTE"; id: string; nombre: string; detalle: string | null }[];
}
interface Resumen { etapas: { etapa: Etapa; n: number; monto: string }[]; nuevos: number; ganados: number; perdidos: number; paraHoy: number; conversion: number | null;
  porOrigen: { origen: string; nuevos: number; ganados: number }[]; porVendedor: { vendedor: string; abiertos: number; ganados: number; perdidos: number }[]; motivos: { motivo: string; n: number }[] }

const ETAPA: Record<Etapa, { t: string; c: string }> = {
  NUEVO: { t: "Nuevo", c: "ambar" }, CONTACTADO: { t: "Contactado", c: "" }, COTIZADO: { t: "Cotizado", c: "" }, SOLICITUD: { t: "Solicitud de crédito", c: "" },
  GANADO: { t: "Ganado", c: "verde" }, PERDIDO: { t: "Perdido", c: "" },
};
const ABIERTAS: Etapa[] = ["NUEVO", "CONTACTADO", "COTIZADO", "SOLICITUD"];
const ORIGEN: Record<string, string> = { TIENDA: "En la tienda", WHATSAPP: "WhatsApp", LLAMADA: "Llamada", PAGINA: "Página web", REDES: "Redes sociales", REFERIDO: "Referido", OTRO: "Otro" };
const PAGO: Record<string, string> = { CONTADO: "Contado", CREDITO: "A crédito", NO_SABE: "No sabe" };
const ACT: Record<string, string> = { NOTA: "Nota", LLAMADA: "Llamada", WHATSAPP: "WhatsApp", VISITA: "Visita", COTIZACION: "Cotización", ETAPA: "Etapa" };
const cuando = (f: string | null) => (f ? new Date(f).toLocaleString("es-DO", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const vencido = (f: string | null) => !!f && new Date(f).getTime() < Date.now();
/** Para el campo datetime-local: la fecha en la hora de la computadora */
const local = (f: string | null) => { if (!f) return ""; const d = new Date(f); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const enDias = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(10, 0, 0, 0); return d.toISOString(); };
const whatsapp = (t: string | null) => { const d = (t ?? "").replace(/\D/g, ""); return d.length === 10 ? `https://wa.me/1${d}` : d.length >= 11 ? `https://wa.me/${d}` : null; };

export function Interesados() {
  const [vista, setVista] = useState<"ABIERTOS" | "HOY" | Etapa | "TODOS">("ABIERTOS");
  const [buscar, setBuscar] = useState("");
  const [mios, setMios] = useState(false);
  const q = new URLSearchParams({ etapa: vista === "HOY" ? "ABIERTOS" : vista, ...(vista === "HOY" ? { hoy: "1" } : {}), ...(buscar.trim() ? { buscar: buscar.trim() } : {}), ...(mios ? { mios: "1" } : {}) });
  const lista = useDatos<Interesado[]>(`/central/crm/interesados?${q}`, [vista, buscar, mios]);
  const resumen = useDatos<Resumen>("/central/crm/resumen");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const recargar = () => { lista.recargar(); resumen.recargar(); };
  const r = resumen.datos;
  const enEtapa = (e: Etapa) => r?.etapas.find((x) => x.etapa === e)?.n ?? 0;
  return (
    <>
      <Encabezado titulo="Interesados" descripcion="Quien pregunta y todavía no compra: el seguimiento de cada uno hasta la venta.">
        <button className="boton primario" onClick={() => setNuevo(true)}>Nuevo interesado</button>
      </Encabezado>
      {msg && <Aviso texto={msg} tipo="ok" />}
      <Aviso texto={lista.error} />
      {r && (
        <div className="bc-resumen">
          <div className={r.paraHoy ? "sale" : ""} style={{ cursor: "pointer" }} onClick={() => setVista("HOY")}><span>Para hoy</span><b>{r.paraHoy}</b></div>
          {ABIERTAS.map((e) => <div key={e} style={{ cursor: "pointer" }} onClick={() => setVista(e)}><span>{ETAPA[e].t}</span><b>{enEtapa(e)}</b></div>)}
          <div className="entra"><span>Ganados este mes</span><b>{r.ganados}</b></div>
          <div><span>Conversión del mes</span><b>{r.conversion === null ? "—" : `${r.conversion} %`}</b></div>
        </div>
      )}
      <div className="panel cab-compra">
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          {([["ABIERTOS", "Abiertos"], ["HOY", "Para hoy"], ["GANADO", "Ganados"], ["PERDIDO", "Perdidos"], ["TODOS", "Todos"]] as const).map(([k, t]) =>
            <button key={k} className={"boton chico" + (vista === k ? " primario" : "")} onClick={() => setVista(k)}>{t}</button>)}
        </div>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar (nombre, teléfono o lo que busca)</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
        <label className="interruptor"><input type="checkbox" checked={mios} onChange={(e) => setMios(e.target.checked)} /><span>Solo los míos</span></label>
      </div>
      <section className="tarjeta">
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Interesado</th><th>Busca</th><th>Etapa</th><th>Atiende</th><th>Próximo contacto</th></tr></thead>
            <tbody>
              {!lista.datos?.length && <tr><td colSpan={5} className="suave">{lista.cargando ? "Cargando…" : vista === "HOY" ? "No hay a nadie que contactar hoy." : "No hay interesados aquí. Agregue el primero con «Nuevo interesado»."}</td></tr>}
              {lista.datos?.map((i) => (
                <tr key={i.id} style={{ cursor: "pointer" }} onClick={() => setAbierto(i.id)}>
                  <td><b>{i.nombre}</b><div className="suave pequeno">{i.telefono ?? "sin teléfono"} · {ORIGEN[i.origen] ?? i.origen}</div></td>
                  <td>{i.interes}<div className="suave pequeno">{PAGO[i.formaPago]}{i.montoEstimado ? ` · ${rd(i.montoEstimado)}` : ""}</div></td>
                  <td><span className={`cp-chip ${ETAPA[i.etapa].c}`}>{ETAPA[i.etapa].t}</span>{i.cliente && <div className="suave pequeno">Cliente: {i.cliente}</div>}</td>
                  <td className="pequeno">{i.vendedor ?? "—"}</td>
                  <td className={"pequeno" + (vencido(i.proximoContacto) && !["GANADO", "PERDIDO"].includes(i.etapa) ? " texto-alerta" : "")}>{cuando(i.proximoContacto)}
                    {i.ultimoContacto && <div className="suave">Último: {cuando(i.ultimoContacto)}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {r && (r.porOrigen.length > 0 || r.porVendedor.length > 0) && (
        <section className="tarjeta">
          <h3 style={{ marginTop: 0 }}>Este mes</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
            <table className="tabla"><thead><tr><th>De dónde llegan</th><th className="der">Nuevos</th><th className="der">Ganados</th></tr></thead>
              <tbody>{r.porOrigen.map((o) => <tr key={o.origen}><td>{ORIGEN[o.origen] ?? o.origen}</td><td className="der">{o.nuevos}</td><td className="der">{o.ganados}</td></tr>)}</tbody></table>
            <table className="tabla"><thead><tr><th>Vendedor</th><th className="der">Abiertos</th><th className="der">Ganados</th><th className="der">Perdidos</th></tr></thead>
              <tbody>{r.porVendedor.map((v) => <tr key={v.vendedor}><td>{v.vendedor}</td><td className="der">{v.abiertos}</td><td className="der">{v.ganados}</td><td className="der">{v.perdidos}</td></tr>)}</tbody></table>
            {r.motivos.length > 0 && <table className="tabla"><thead><tr><th>Por qué se pierden</th><th className="der">Veces</th></tr></thead>
              <tbody>{r.motivos.map((m) => <tr key={m.motivo}><td>{m.motivo}</td><td className="der">{m.n}</td></tr>)}</tbody></table>}
          </div>
        </section>
      )}
      {nuevo && <FormInteresado onCerrar={() => setNuevo(false)} onListo={(id, n) => { setNuevo(false); setMsg(`Interesado Nº ${n} agregado.`); recargar(); setAbierto(id); }} />}
      {abierto && <Ficha id={abierto} onCerrar={() => { setAbierto(null); recargar(); }} />}
    </>
  );
}

const vacio = { nombre: "", telefono: "", email: "", documento: "", interes: "", montoEstimado: "", formaPago: "NO_SABE", origen: "TIENDA", vendedorId: "", sucursalId: "", proximoContacto: "", notas: "" };

function FormInteresado({ inicial, onCerrar, onListo }: { inicial?: Interesado; onCerrar: () => void; onListo: (id: string, numero: number) => void }) {
  const { sucursales, usuarios } = useCatalogo();
  const [f, setF] = useState(() => (inicial ? { ...vacio, ...Object.fromEntries(Object.entries(inicial).map(([k, v]) => [k, v ?? ""])), montoEstimado: inicial.montoEstimado ? String(Number(inicial.montoEstimado)) : "",
    proximoContacto: local(inicial.proximoContacto) } as typeof vacio : { ...vacio, proximoContacto: local(enDias(1)) }));
  const [error, setError] = useState("");
  const cambia = (p: Partial<typeof vacio>) => setF((x) => ({ ...x, ...p }));
  const guardar = async () => {
    setError("");
    const n = (v: string) => (v.trim() ? v.trim() : null);
    const cuerpo = { nombre: f.nombre.trim(), telefono: n(f.telefono), email: n(f.email), documento: n(f.documento), interes: f.interes.trim(), montoEstimado: f.montoEstimado ? Number(f.montoEstimado).toFixed(2) : null,
      formaPago: f.formaPago, origen: f.origen, vendedorId: f.vendedorId || null, sucursalId: f.sucursalId || null, proximoContacto: f.proximoContacto ? new Date(f.proximoContacto).toISOString() : null, notas: n(f.notas) };
    try {
      if (inicial) { await api(`/central/crm/interesados/${inicial.id}`, { metodo: "PUT", cuerpo }); onListo(inicial.id, inicial.numero); }
      else { const r = await api<{ id: string; numero: number }>("/central/crm/interesados", { cuerpo }); onListo(r.id, r.numero); }
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 760, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{inicial ? `Editar a ${inicial.nombre}` : "Nuevo interesado"}</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo" style={{ flex: "1 1 220px" }}><span>Nombre</span><input autoFocus value={f.nombre} maxLength={120} onChange={(e) => cambia({ nombre: e.target.value })} /></label>
          <label className="campo"><span>Teléfono</span><input value={f.telefono} maxLength={20} inputMode="tel" onChange={(e) => cambia({ telefono: e.target.value })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Correo</span><input value={f.email} maxLength={120} onChange={(e) => cambia({ email: e.target.value })} style={{ width: 200 }} /></label>
        </div>
        <label className="campo"><span>Qué busca</span><input value={f.interes} maxLength={300} placeholder="Juego de comedor de 6 sillas, nevera de 14 pies…" onChange={(e) => cambia({ interes: e.target.value })} /></label>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Cómo piensa pagar</span><select value={f.formaPago} onChange={(e) => cambia({ formaPago: e.target.value })}>{Object.entries(PAGO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="campo"><span>Monto aproximado</span><input inputMode="decimal" value={f.montoEstimado} onChange={(e) => cambia({ montoEstimado: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 120 }} /></label>
          <label className="campo"><span>De dónde llegó</span><select value={f.origen} onChange={(e) => cambia({ origen: e.target.value })}>{Object.entries(ORIGEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="campo"><span>Lo atiende</span><select value={f.vendedorId} onChange={(e) => cambia({ vendedorId: e.target.value })}><option value="">{inicial ? "Nadie" : "Yo"}</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>
          <label className="campo"><span>Sucursal</span><select value={f.sucursalId} onChange={(e) => cambia({ sucursalId: e.target.value })}><option value="">—</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
          <label className="campo"><span>Próximo contacto</span><input type="datetime-local" value={f.proximoContacto} onChange={(e) => cambia({ proximoContacto: e.target.value })} /></label>
        </div>
        <label className="campo"><span>Notas</span><input value={f.notas} maxLength={500} onChange={(e) => cambia({ notas: e.target.value })} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={f.nombre.trim().length < 2 || f.interes.trim().length < 2} onClick={guardar}>Guardar</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function Ficha({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const d = useDatos<Detalle>(`/central/crm/interesados/${id}`, [id]);
  const [editar, setEditar] = useState(false);
  const [tipo, setTipo] = useState("LLAMADA");
  const [texto, setTexto] = useState("");
  const [proximo, setProximo] = useState(() => local(enDias(2)));
  const [cliente, setCliente] = useState(false);
  const [error, setError] = useState("");
  const i = d.datos;
  const hecho = async (f: () => Promise<unknown>) => { setError(""); try { await f(); d.recargar(); } catch (x) { setError((x as Error).message); } };
  const anotar = () => hecho(async () => {
    await api(`/central/crm/interesados/${id}/actividades`, { cuerpo: { tipo, texto: texto.trim(), proximoContacto: proximo ? new Date(proximo).toISOString() : null } });
    setTexto("");
  });
  const etapa = (e: Etapa) => {
    let motivo: string | undefined;
    if (e === "PERDIDO") { const m = prompt("¿Por qué se perdió? (precio, compró en otro lado, no calificó al crédito…)"); if (!m || !m.trim()) return; motivo = m.trim(); }
    hecho(() => api(`/central/crm/interesados/${id}/etapa`, { cuerpo: { etapa: e, ...(motivo ? { motivo } : {}) } }));
  };
  if (!i) return null;
  const cerrado = i.etapa === "GANADO" || i.etapa === "PERDIDO";
  const wa = whatsapp(i.telefono);
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 820, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ margin: 0 }}>{i.nombre} <span className={`cp-chip ${ETAPA[i.etapa].c}`}>{ETAPA[i.etapa].t}</span></h3>
            <p className="suave pequeno" style={{ margin: "4px 0" }}>Nº {i.numero} · {ORIGEN[i.origen]} · {i.vendedor ? `lo atiende ${i.vendedor}` : "sin vendedor"}{i.sucursal ? ` · ${i.sucursal}` : ""}</p>
          </div>
          <div className="fila-acciones">
            {i.telefono && <a className="boton chico" href={`tel:${i.telefono}`}>Llamar</a>}
            {wa && <a className="boton chico" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
            <button className="boton chico" onClick={() => setEditar(true)}>Editar</button>
          </div>
        </div>
        <div className="panel pequeno">
          <b>Busca:</b> {i.interes} · {PAGO[i.formaPago]}{i.montoEstimado ? ` · ${rd(i.montoEstimado)}` : ""}{i.telefono ? ` · ${i.telefono}` : ""}{i.email ? ` · ${i.email}` : ""}
          {i.notas && <div className="suave">{i.notas}</div>}
          {i.motivoPerdida && <div className="texto-alerta">Se perdió: {i.motivoPerdida}</div>}
          {i.cliente && <div>Cliente: <a href="#clientela">{i.cliente}</a></div>}
          {!cerrado && <div className={vencido(i.proximoContacto) ? "texto-alerta" : "suave"}>Próximo contacto: {cuando(i.proximoContacto)}</div>}
        </div>
        {i.parecidos.length > 0 && <Aviso tipo="error" texto={`Con el mismo teléfono: ${i.parecidos.map((p) => `${p.nombre} (${p.tipo === "CLIENTE" ? "ya es cliente" : `interesado, ${ETAPA[p.detalle as Etapa]?.t ?? p.detalle}`})`).join(", ")}`} />}
        <div className="fila-acciones" style={{ flexWrap: "wrap", margin: "8px 0" }}>
          <span className="suave pequeno">Etapa:</span>
          {(["NUEVO", "CONTACTADO", "COTIZADO", "SOLICITUD", "GANADO", "PERDIDO"] as Etapa[]).map((e) =>
            <button key={e} className={"boton chico" + (i.etapa === e ? " primario" : "") + (e === "PERDIDO" ? " peligro" : "")} disabled={i.etapa === e} onClick={() => etapa(e)}>{ETAPA[e].t}</button>)}
          {!i.clienteId && <button className="boton chico" onClick={() => setCliente(true)}>Compró: pasar a cliente</button>}
          {i.formaPago === "CREDITO" && !cerrado && <a className="boton chico" href="#solicitudes-credito">Solicitud de crédito</a>}
          <a className="boton chico" href="#cotizaciones">Cotizar</a>
        </div>
        {!cerrado && (
          <div className="tarjeta cp-pago">
            <b>Anotar lo que se hizo</b>
            <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="campo"><span>Qué</span><select value={tipo} onChange={(e) => setTipo(e.target.value)}>{["LLAMADA", "WHATSAPP", "VISITA", "COTIZACION", "NOTA"].map((k) => <option key={k} value={k}>{ACT[k]}</option>)}</select></label>
              <label className="campo" style={{ flex: "1 1 260px" }}><span>Qué pasó</span><input value={texto} maxLength={500} placeholder="Quiere verlo el sábado con su esposa…" onChange={(e) => setTexto(e.target.value)} /></label>
              <label className="campo"><span>Volver a contactar</span><input type="datetime-local" value={proximo} onChange={(e) => setProximo(e.target.value)} /></label>
              <button className="boton primario" disabled={texto.trim().length < 2} onClick={anotar}>Anotar</button>
            </div>
            <div className="fila-acciones pequeno">{[["Mañana", 1], ["En 3 días", 3], ["En una semana", 7]].map(([t, n]) => <button key={t} className="enlace" onClick={() => setProximo(local(enDias(n as number)))}>{t}</button>)}</div>
          </div>
        )}
        <Aviso texto={error || d.error} />
        <h4>Historial</h4>
        <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 8, maxHeight: 280, overflowY: "auto" }}>
          {i.actividades.map((a) => (
            <li key={a.id} className="pequeno" style={{ borderLeft: `3px solid ${a.tipo === "ETAPA" ? "#e9a23b" : "#1559b5"}`, paddingLeft: 10 }}>
              <b>{ACT[a.tipo] ?? a.tipo}</b> · {a.texto}<div className="suave">{cuando(a.creadoEn)}{a.usuario ? ` · ${a.usuario}` : ""}</div>
            </li>
          ))}
          <li className="pequeno suave" style={{ paddingLeft: 13 }}>Llegó el {cuando(i.creadoEn)}</li>
        </ul>
        <div className="fila-acciones" style={{ marginTop: 12 }}><button className="boton" onClick={onCerrar}>Cerrar</button></div>
        {editar && <FormInteresado inicial={i} onCerrar={() => setEditar(false)} onListo={() => { setEditar(false); d.recargar(); }} />}
        {cliente && <PasarACliente i={i} onCerrar={() => setCliente(false)} onListo={() => { setCliente(false); d.recargar(); }} />}
      </div>
    </div>
  );
}

/** Enlazar con un cliente que ya existe o crear uno con sus datos */
function PasarACliente({ i, onCerrar, onListo }: { i: Interesado; onCerrar: () => void; onListo: () => void }) {
  const [q, setQ] = useState(i.telefono ?? i.nombre);
  const busca = useDatos<{ id: string; nombre: string; telefono: string | null; documento: string | null }[]>(q.trim().length >= 3 ? `/central/clientes?q=${encodeURIComponent(q.trim())}` : null, [q]);
  const [error, setError] = useState("");
  const enlazar = async (clienteId: string) => {
    try { await api(`/central/crm/interesados/${i.id}/cliente`, { cuerpo: { clienteId } }); onListo(); } catch (x) { setError((x as Error).message); }
  };
  const crear = async () => {
    try {
      const c = await api<{ id: string }>("/central/clientes", { cuerpo: { nombre: i.nombre, telefono: i.telefono, ...(i.email ? { correo: i.email } : {}) } });
      await enlazar(c.id);
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{i.nombre} compró</h3>
        <p className="suave pequeno">Si ya es cliente, escójalo; si no, se crea con su nombre y teléfono (complete el documento después en Clientes).</p>
        <label className="campo"><span>Buscar cliente</span><input value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <ul style={{ listStyle: "none", padding: 0, margin: "8px 0", display: "grid", gap: 6 }}>
          {(busca.datos ?? []).slice(0, 8).map((c) => (
            <li key={c.id} style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <span>{c.nombre}<span className="suave pequeno"> · {c.telefono ?? c.documento ?? ""}</span></span><button className="boton chico" onClick={() => enlazar(c.id)}>Es este</button>
            </li>
          ))}
        </ul>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" onClick={crear}>Crear cliente nuevo</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

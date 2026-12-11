import { useEffect, useState } from "react";
import { api, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Área comercial › Campañas (CRM): un mensaje para un grupo de clientes o de interesados, por WhatsApp (uno por uno, con el chat
 * abierto y el mensaje listo) o por correo (todos de una vez), y qué resultó: quién respondió y quién compró en los 30 días siguientes.
 */
type Segmento = "TODOS" | "AL_DIA" | "ATRASADOS" | "POR_TERMINAR" | "SIN_COMPRAR" | "INTERESADOS";
const SEGMENTO: Record<Segmento, { t: string; d: string; param?: { t: string; def: number } }> = {
  AL_DIA: { t: "Clientes al día", d: "Deben pero pagan a tiempo: buenos para ofrecerles algo nuevo." },
  POR_TERMINAR: { t: "Les faltan pocas cuotas", d: "Están por terminar su contrato y van al día: el momento de otra compra.", param: { t: "Cuotas que les faltan (o menos)", def: 2 } },
  ATRASADOS: { t: "Clientes atrasados", d: "Tienen cuotas o facturas vencidas: recordatorio de pago." },
  SIN_COMPRAR: { t: "No compran hace tiempo", d: "Compraron antes pero no en los últimos días indicados.", param: { t: "Días sin comprar", def: 180 } },
  INTERESADOS: { t: "Interesados abiertos", d: "Los que preguntaron y todavía no compran (Área comercial › Interesados)." },
  TODOS: { t: "Todos los clientes", d: "Cada cliente activo con teléfono (o correo)." },
};
const PLANTILLAS: Record<Segmento, string> = {
  AL_DIA: "Hola {nombre}, gracias por ser cliente de {empresa}. Por su buen historial tiene crédito aprobado para lo que necesite este mes. ¡Le esperamos!",
  POR_TERMINAR: "Hola {nombre}, ya casi termina de pagar su compra en {empresa}. ¡Felicidades! Pase por la tienda: tenemos nuevos juegos de sala y comedor a plazos.",
  ATRASADOS: "Hola {nombre}, le saluda {empresa}. Le recordamos que su cuenta tiene un saldo de {saldo} con cuotas vencidas. Puede pagar en la tienda o por transferencia. Gracias.",
  SIN_COMPRAR: "Hola {nombre}, hace tiempo no le vemos en {empresa}. Tenemos ofertas nuevas en muebles y electrodomésticos, con facilidades de pago. ¡Le esperamos!",
  INTERESADOS: "Hola {nombre}, le escribe {empresa}. ¿Todavía le interesa lo que vino a ver? Esta semana tenemos facilidades especiales.",
  TODOS: "Hola {nombre}, {empresa} le invita a nuestra venta especial de este fin de semana. ¡Le esperamos!",
};
const RESPUESTA: Record<string, string> = { INTERESADO: "Le interesa", NO_INTERESA: "No le interesa", SIN_RESPUESTA: "No respondió" };
interface Campana { id: string; numero: number; nombre: string; segmento: Segmento; canal: "WHATSAPP" | "CORREO"; estado: string; creadoEn: string; creadoPor: string | null;
  destinos: number; enviados: number; interesados: number; compraron: number; vendido: string }
interface Destino { id: string; clienteId: string | null; interesadoId: string | null; nombre: string; telefono: string | null; correo: string | null; enviadoEn: string | null;
  respuesta: string | null; nota: string | null; ventas: number | null; vendido: string | null; etapa: string | null; mensaje: string }
const fecha = (f: string) => new Date(f).toLocaleDateString("es-DO", { day: "numeric", month: "short", year: "numeric" });
const wa = (t: string | null) => { const d = (t ?? "").replace(/\D/g, ""); return d.length === 10 ? `1${d}` : d; };

export function Campanas() {
  const l = useDatos<Campana[]>("/central/crm/campanas");
  const [nueva, setNueva] = useState(false);
  const [abierta, setAbierta] = useState<string | null>(null);
  if (abierta) return <DetalleCampana id={abierta} onVolver={() => { setAbierta(null); l.recargar(); }} />;
  return (
    <>
      <Encabezado titulo="Campañas" descripcion="Un mensaje para un grupo de clientes o interesados, por WhatsApp o correo, y quién compró después.">
        <button className="boton primario" onClick={() => setNueva(true)}>Nueva campaña</button>
      </Encabezado>
      <Aviso texto={l.error} />
      <section className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Campaña</th><th>Para</th><th className="der">Enviados</th><th className="der">Les interesa</th><th className="der">Compraron (30 días)</th><th className="der">Vendido</th></tr></thead>
          <tbody>
            {!l.datos?.length && <tr><td colSpan={6} className="suave">{l.cargando ? "Cargando…" : "Todavía no hay campañas. Cree la primera con «Nueva campaña»."}</td></tr>}
            {l.datos?.map((k) => (
              <tr key={k.id} style={{ cursor: "pointer" }} onClick={() => setAbierta(k.id)}>
                <td><b>{k.nombre}</b><div className="suave pequeno">Nº {k.numero} · {k.canal === "WHATSAPP" ? "WhatsApp" : "Correo"} · {fecha(k.creadoEn)}{k.estado === "CERRADA" ? " · cerrada" : ""}</div></td>
                <td className="pequeno">{SEGMENTO[k.segmento]?.t ?? k.segmento}</td>
                <td className="der">{k.enviados} de {k.destinos}</td>
                <td className="der">{k.interesados}</td>
                <td className="der">{k.compraron}{k.enviados ? <span className="suave"> ({Math.round((k.compraron / k.enviados) * 100)} %)</span> : null}</td>
                <td className="der">{rd(k.vendido)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {nueva && <NuevaCampana onCerrar={() => setNueva(false)} onLista={(id) => { setNueva(false); l.recargar(); setAbierta(id); }} />}
    </>
  );
}

function NuevaCampana({ onCerrar, onLista }: { onCerrar: () => void; onLista: (id: string) => void }) {
  const [segmento, setSegmento] = useState<Segmento>("AL_DIA");
  const [parametro, setParametro] = useState<number | null>(null);
  const [canal, setCanal] = useState<"WHATSAPP" | "CORREO">("WHATSAPP");
  const [nombre, setNombre] = useState("");
  const [mensaje, setMensaje] = useState(PLANTILLAS.AL_DIA);
  const [vista, setVista] = useState<{ total: number; alcanzables: number; sinContacto: number; muestra: { nombre: string; mensaje: string }[] } | null>(null);
  const [error, setError] = useState("");
  const [creando, setCreando] = useState(false);
  const def = SEGMENTO[segmento].param;
  useEffect(() => {
    const t = setTimeout(() => {
      api<typeof vista>("/central/crm/campanas/vista", { cuerpo: { segmento, parametro: def ? (parametro ?? def.def) : null, canal, mensaje } })
        .then((v) => { setVista(v); setError(""); }).catch((e) => setError((e as Error).message));
    }, 400);
    return () => clearTimeout(t);
  }, [segmento, parametro, canal, mensaje]); // eslint-disable-line react-hooks/exhaustive-deps
  const elegir = (s: Segmento) => { setSegmento(s); setParametro(null); if (Object.values(PLANTILLAS).includes(mensaje)) setMensaje(PLANTILLAS[s]); };
  const crear = async () => {
    setCreando(true); setError("");
    try {
      const r = await api<{ id: string }>("/central/crm/campanas", { cuerpo: { nombre: nombre.trim(), segmento, parametro: def ? (parametro ?? def.def) : null, canal, mensaje: mensaje.trim() } });
      onLista(r.id);
    } catch (e) { setError((e as Error).message); setCreando(false); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 820, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Nueva campaña</h3>
        <label className="campo"><span>Nombre</span><input autoFocus value={nombre} maxLength={100} placeholder="Ej. Oferta de diciembre a clientes al día" onChange={(e) => setNombre(e.target.value)} /></label>
        <span className="suave pequeno">Para quién</span>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 8, margin: "4px 0 10px" }}>
          {(Object.keys(SEGMENTO) as Segmento[]).map((s) => (
            <button key={s} className={"panel" + (segmento === s ? " activo" : "")} style={{ textAlign: "left", cursor: "pointer", border: segmento === s ? "2px solid #1559b5" : undefined, margin: 0 }} onClick={() => elegir(s)}>
              <b>{SEGMENTO[s].t}</b><div className="suave pequeno">{SEGMENTO[s].d}</div>
            </button>
          ))}
        </div>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          {def && <label className="campo"><span>{def.t}</span><input type="number" min={1} value={parametro ?? def.def} onChange={(e) => setParametro(Math.max(1, Number(e.target.value) || 1))} style={{ width: 110 }} /></label>}
          <label className="campo"><span>Por dónde</span><select value={canal} onChange={(e) => setCanal(e.target.value as "WHATSAPP" | "CORREO")}><option value="WHATSAPP">WhatsApp (uno por uno)</option><option value="CORREO">Correo (a todos de una vez)</option></select></label>
        </div>
        <label className="campo"><span>Mensaje · use {"{nombre}"}, {"{saldo}"} y {"{empresa}"}</span>
          <textarea rows={4} maxLength={700} value={mensaje} onChange={(e) => setMensaje(e.target.value)} /></label>
        {vista && (
          <div className="panel pequeno">
            <b>{vista.alcanzables}</b> {vista.alcanzables === 1 ? "persona recibirá" : "personas recibirán"} el mensaje
            {vista.sinContacto > 0 && <span className="suave"> · {vista.sinContacto} del grupo no tienen {canal === "CORREO" ? "correo" : "teléfono"} y quedan fuera</span>}
            {vista.muestra[0] && <div style={{ marginTop: 6, whiteSpace: "pre-wrap", background: "#e8f5e9", borderRadius: 8, padding: "8px 10px" }}>{vista.muestra[0].mensaje}<div className="suave">— así le llega a {vista.muestra[0].nombre}</div></div>}
          </div>
        )}
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={creando || nombre.trim().length < 3 || mensaje.trim().length < 10 || !vista?.alcanzables} onClick={crear}>
          {creando ? "Creando…" : `Crear con ${vista?.alcanzables ?? 0} personas`}</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function DetalleCampana({ id, onVolver }: { id: string; onVolver: () => void }) {
  const d = useDatos<{ id: string; numero: number; nombre: string; segmento: Segmento; canal: "WHATSAPP" | "CORREO"; estado: string; mensaje: string; creadoEn: string; destinos: Destino[] }>(`/central/crm/campanas/${id}`, [id]);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [filtro, setFiltro] = useState<"PENDIENTES" | "TODOS">("PENDIENTES");
  const k = d.datos;
  const marcar = async (x: Destino, cuerpo: object) => {
    try { await api(`/central/crm/campanas/${id}/destinos/${x.id}`, { cuerpo }); d.recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const whatsapp = (x: Destino) => {
    window.open(`https://wa.me/${wa(x.telefono)}?text=${encodeURIComponent(x.mensaje)}`, "_blank", "noopener");
    if (!x.enviadoEn) marcar(x, { enviado: true });
  };
  const aInteresado = async (x: Destino) => {
    const interes = prompt(`¿Qué le interesa a ${x.nombre}?`);
    if (!interes || interes.trim().length < 2) return;
    try { await api(`/central/crm/campanas/${id}/destinos/${x.id}/interesado`, { cuerpo: { interes: interes.trim() } }); setMsg({ t: `${x.nombre} pasó a Interesados para darle seguimiento.`, tipo: "ok" }); d.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const enviarCorreos = async () => {
    try { const r = await api<{ enviados: number; fallidos: string[] }>(`/central/crm/campanas/${id}/enviar-correos`, { cuerpo: {} });
      setMsg({ t: `Se enviaron ${r.enviados} correos${r.fallidos.length ? `; no se pudo con: ${r.fallidos.join(", ")}` : ""}.`, tipo: r.fallidos.length ? "error" : "ok" }); d.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  if (!k) return <p className={d.error ? "error" : "suave"}>{d.error || "Cargando…"}</p>;
  const enviados = k.destinos.filter((x) => x.enviadoEn).length;
  const compraron = k.destinos.filter((x) => (x.ventas ?? 0) > 0 || x.etapa === "GANADO");
  const vendido = compraron.reduce((a, x) => a + Number(x.vendido ?? 0), 0);
  const lista = filtro === "PENDIENTES" ? k.destinos.filter((x) => !x.enviadoEn) : k.destinos;
  return (
    <>
      <Encabezado titulo={k.nombre} descripcion={`Campaña Nº ${k.numero} · ${SEGMENTO[k.segmento]?.t} · ${k.canal === "WHATSAPP" ? "WhatsApp" : "Correo"} · ${fecha(k.creadoEn)}`}>
        <button className="boton" onClick={onVolver}>← Campañas</button>
        {k.canal === "CORREO" && k.estado === "ABIERTA" && enviados < k.destinos.length && <button className="boton primario" onClick={enviarCorreos}>Enviar los correos que faltan</button>}
        {k.estado === "ABIERTA" && <button className="boton" onClick={async () => { if (confirm("¿Cerrar la campaña? Sigue contando quién compra en los 30 días.")) { await api(`/central/crm/campanas/${id}/cerrar`, { cuerpo: {} }); d.recargar(); } }}>Cerrar</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div className="bc-resumen">
        <div><span>Enviados</span><b>{enviados} de {k.destinos.length}</b></div>
        <div><span>Les interesa</span><b>{k.destinos.filter((x) => x.respuesta === "INTERESADO").length}</b></div>
        <div className="entra"><span>Compraron (30 días)</span><b>{compraron.length}</b></div>
        <div><span>Vendido</span><b>{rd(vendido)}</b></div>
      </div>
      <section className="tarjeta">
        <p className="suave pequeno" style={{ marginTop: 0, whiteSpace: "pre-wrap" }}>Mensaje: {k.mensaje}</p>
        <div className="fila-acciones">
          {(["PENDIENTES", "TODOS"] as const).map((f) => <button key={f} className={"boton chico" + (filtro === f ? " primario" : "")} onClick={() => setFiltro(f)}>{f === "PENDIENTES" ? `Por enviar (${k.destinos.length - enviados})` : `Todos (${k.destinos.length})`}</button>)}
        </div>
        <table className="tabla">
          <thead><tr><th>Persona</th><th>Enviado</th><th>Respuesta</th><th>Resultado</th><th /></tr></thead>
          <tbody>
            {!lista.length && <tr><td colSpan={5} className="suave">{filtro === "PENDIENTES" ? "Ya se le envió a todos." : "Nadie en la lista."}</td></tr>}
            {lista.map((x) => (
              <tr key={x.id}>
                <td><b>{x.nombre}</b><div className="suave pequeno">{k.canal === "CORREO" ? x.correo : x.telefono}</div></td>
                <td className="pequeno">{x.enviadoEn ? fecha(x.enviadoEn) : "—"}</td>
                <td><select value={x.respuesta ?? ""} onChange={(e) => marcar(x, { respuesta: e.target.value || null })}>
                  <option value="">—</option>{Object.entries(RESPUESTA).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></td>
                <td className="pequeno">{(x.ventas ?? 0) > 0 ? <span className="cp-chip verde">Compró {rd(x.vendido ?? 0)}</span> : x.etapa === "GANADO" ? <span className="cp-chip verde">Ganado</span> : x.interesadoId ? "En Interesados" : ""}</td>
                <td className="der" style={{ whiteSpace: "nowrap" }}>
                  {k.canal === "WHATSAPP" && x.telefono && <button className="boton chico primario" onClick={() => whatsapp(x)}>{x.enviadoEn ? "Abrir chat" : "Enviar por WhatsApp"}</button>}
                  {!x.interesadoId && x.respuesta === "INTERESADO" && <button className="boton chico" onClick={() => aInteresado(x)}>Pasar a Interesados</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

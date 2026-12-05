import { useEffect, useRef, useState } from "react";

/**
 * Valeria, la asistente de soporte con IA de Onetech, dentro de la administración.
 * Habla con onetechrd.com (necesita internet); conoce el menú que este usuario puede ver y la sección donde está.
 */
const API = "https://www.onetechrd.com/api/agente";
const AVATAR = "https://www.onetechrd.com/api/valeria/avatar";
const CLAVE = "facthome.valeria";

type Mensaje = { rol: "usuario" | "agente"; texto: string; acciones?: { tipo: string; texto: string; url: string }[] };
export type ContextoValeria = { empresa?: string; usuario?: string; seccion?: string; menu: string[]; tipoNegocio?: string };

const SALUDO = (nombre?: string): Mensaje => ({ rol: "agente", texto: `¡Hola${nombre ? `, ${nombre}` : ""}! 👋 Soy **Valeria**, la asistente de soporte de FactHome. Pregúnteme cómo hacer algo en el sistema o cuénteme qué problema tiene.` });
const SUGERENCIAS = ["¿Cómo cargo productos desde Excel?", "¿Cómo hago una nota de crédito?", "¿Cómo cierro la caja?", "Hablar con soporte"];

function Texto({ t }: { t: string }) {
  return <>{t.split("\n").map((l, i) => (
    <span key={i} style={{ display: "block", minHeight: l ? undefined : 8 }}>
      {l.split(/(\*\*[^*]+\*\*|https?:\/\/[^\s)]+)/g).map((p, j) => p.startsWith("**") && p.endsWith("**") ? <b key={j}>{p.slice(2, -2)}</b>
        : /^https?:\/\//.test(p) ? <a key={j} href={p} target="_blank" rel="noopener">{p.replace(/^https?:\/\/(www\.)?/, "")}</a> : p.replace(/^[-*] /, "• "))}
    </span>))}</>;
}

export function Valeria({ contexto }: { contexto: ContextoValeria }) {
  const primerNombre = contexto.usuario?.split(" ")[0];
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([SALUDO(primerNombre)]);
  const [caso, setCaso] = useState<string | null>(null);
  const [texto, setTexto] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const fin = useRef<HTMLDivElement>(null);

  useEffect(() => { try { const g = JSON.parse(sessionStorage.getItem(CLAVE) ?? "null"); if (g?.mensajes?.length) { setMensajes(g.mensajes); setCaso(g.caso ?? null); } } catch { /* sin almacenamiento */ } }, []);
  useEffect(() => {
    try { sessionStorage.setItem(CLAVE, JSON.stringify({ mensajes: mensajes.slice(-30), caso })); } catch { /* sin almacenamiento */ }
    fin.current?.scrollIntoView({ block: "end" });
  }, [mensajes, caso, abierto]);

  async function enviar(t: string) {
    const limpio = t.trim();
    if (!limpio || ocupado) return;
    const lista = [...mensajes, { rol: "usuario" as const, texto: limpio }];
    setMensajes(lista); setTexto(""); setOcupado(true);
    try {
      const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        modo: "soporte", sistema: "facthome", prospecto: caso, pagina: `FactHome · ${contexto.seccion ?? "Inicio"}`,
        mensajes: lista.slice(1).map(({ rol, texto }) => ({ rol, texto })), contexto,
      }) });
      const d = await r.json();
      if (d.prospecto) setCaso(d.prospecto);
      // Como una persona en el chat: cada párrafo llega como un mensaje, con «escribiendo…» entre uno y otro.
      const partes = String(d.texto ?? "No pude responder. Intente de nuevo.").split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
      const grupos = partes.length > 3 ? [partes.slice(0, partes.length - 2).join("\n\n"), ...partes.slice(-2)] : partes;
      for (let i = 0; i < grupos.length; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, Math.min(1800, 500 + grupos[i]!.length * 12)));
        const ultimo = i === grupos.length - 1;
        setMensajes((m) => [...m, { rol: "agente", texto: grupos[i]!, acciones: ultimo ? d.acciones : undefined }]);
      }
    } catch {
      setMensajes((m) => [...m, { rol: "agente", texto: "No hay conexión con internet en este momento, así que no puedo responder. Puede escribirnos por WhatsApp al 809-723-0340." }]);
    }
    setOcupado(false);
  }

  if (!abierto) return (
    <button type="button" className="valeria-boton" onClick={() => setAbierto(true)} aria-label="Ayuda: hablar con Valeria">
      <img src={AVATAR} alt="" /><span>Ayuda</span>
    </button>
  );
  return (
    <div className="valeria-panel" role="dialog" aria-label="Ayuda de Valeria">
      <div className="valeria-cabeza">
        <img src={AVATAR} alt="" />
        <span style={{ flex: 1 }}><b>Valeria</b><small>Soporte de FactHome · IA</small></span>
        {mensajes.length > 1 && <button type="button" title="Empezar de nuevo" onClick={() => { setMensajes([SALUDO(primerNombre)]); setCaso(null); }}>↺</button>}
        <button type="button" aria-label="Cerrar" onClick={() => setAbierto(false)}>✕</button>
      </div>
      <div className="valeria-cuerpo" aria-live="polite">
        {mensajes.map((m, i) => (
          <div key={i} className={`valeria-msg ${m.rol}`}>
            <Texto t={m.texto} />
            {m.acciones?.map((a, j) => <a key={j} className="valeria-accion" href={a.url} target="_blank" rel="noopener">💬 {a.texto}</a>)}
          </div>
        ))}
        {ocupado && <div className="valeria-msg agente"><span className="valeria-puntos"><i /><i /><i /></span></div>}
        {mensajes.length === 1 && <div className="valeria-sugerencias">{SUGERENCIAS.map((s) => <button key={s} type="button" onClick={() => enviar(s)}>{s}</button>)}</div>}
        <div ref={fin} />
      </div>
      <form className="valeria-pie" onSubmit={(e) => { e.preventDefault(); enviar(texto); }}>
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escriba su pregunta…" maxLength={1000} aria-label="Mensaje" />
        <button type="submit" disabled={ocupado || !texto.trim()} aria-label="Enviar">➤</button>
      </form>
      <small className="valeria-aviso">Respuestas con IA. Nunca le pediremos su contraseña ni su PIN.</small>
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Área crediticia › Recordatorios de cuotas: la lista del día (cuotas por vencer y atrasadas) para recordar por WhatsApp con un toque
 * o por correo a todos; la configuración (días antes y después, mensajes y correo automático).
 */
interface Config { activos: boolean; diasAntes: number; diasDespues: number; mensajeAntes: string; mensajeAtraso: string; correoAutomatico: boolean }
interface Recordatorio {
  planId: string; contrato: string; cuota: number; tipo: "ANTES" | "ATRASO"; vence: string; monto: string; diasAtraso: number; mora: string;
  cliente: string; telefono: string | null; correo: string | null; mensaje: string;
}
interface Datos { config: Config; correoListo: boolean; lista: Recordatorio[]; enviadosHoy: { canal: string; n: number }[] }
const f = (d: string) => d.split("-").reverse().join("/");
const wa = (t: string | null) => { const d = (t ?? "").replace(/\D/g, ""); return d.length === 10 ? `1${d}` : d; };

export function RecordatoriosCuotas() {
  const d = useDatos<Datos>("/central/cxc/recordatorios");
  const [tipo, setTipo] = useState<"ANTES" | "ATRASO">("ANTES");
  const [config, setConfig] = useState(false);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const x = d.datos;
  const lista = (x?.lista ?? []).filter((r) => r.tipo === tipo);
  const marcar = async (r: Recordatorio, canal: "WHATSAPP" | "OMITIDO") => {
    try { await api("/central/cxc/recordatorios/marcar", { cuerpo: { planId: r.planId, cuota: r.cuota, tipo: r.tipo, canal } }); d.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const whatsapp = (r: Recordatorio) => { window.open(`https://wa.me/${wa(r.telefono)}?text=${encodeURIComponent(r.mensaje)}`, "_blank", "noopener"); marcar(r, "WHATSAPP"); };
  const correos = async () => {
    setEnviando(true); setMsg(null);
    try {
      const r = await api<{ enviados: number; fallidos: number }>("/central/cxc/recordatorios/enviar-correos", { cuerpo: {} });
      setMsg({ t: `Se enviaron ${r.enviados} correos${r.fallidos ? ` (${r.fallidos} no salieron)` : ""}.`, tipo: r.fallidos ? "error" : "ok" }); d.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
    setEnviando(false);
  };
  const conCorreo = (x?.lista ?? []).filter((r) => r.correo).length;
  const enviados = (x?.enviadosHoy ?? []).filter((e) => e.canal !== "OMITIDO").reduce((a, e) => a + e.n, 0);
  return (
    <>
      <Encabezado titulo="Recordatorios de cuotas" descripcion="A quién recordarle hoy una cuota: antes de que venza y cuando se atrasa. Cada cuota se recuerda una sola vez.">
        <button className="boton" onClick={() => setConfig(true)}>Configurar</button>
        {x?.correoListo && conCorreo > 0 && <button className="boton primario" disabled={enviando} onClick={correos}>{enviando ? "Enviando…" : `Enviar por correo (${conCorreo})`}</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={d.error} />
      {x && !x.config.activos && <Aviso texto="Los recordatorios están apagados. Actívelos en «Configurar»." />}
      {x && (
        <div className="bc-resumen">
          <div><span>Por vencer (en {x.config.diasAntes} días)</span><b>{x.lista.filter((r) => r.tipo === "ANTES").length}</b></div>
          <div className={x.lista.some((r) => r.tipo === "ATRASO") ? "sale" : ""}><span>Atrasados ({x.config.diasDespues}+ días)</span><b>{x.lista.filter((r) => r.tipo === "ATRASO").length}</b></div>
          <div className="entra"><span>Enviados hoy</span><b>{enviados}</b></div>
          <div><span>Correo automático</span><b>{x.config.correoAutomatico ? (x.correoListo ? "Activo" : "Falta el correo") : "Apagado"}</b></div>
        </div>
      )}
      <section className="tarjeta">
        <div className="fila-acciones">
          <button className={"boton chico" + (tipo === "ANTES" ? " primario" : "")} onClick={() => setTipo("ANTES")}>Por vencer</button>
          <button className={"boton chico" + (tipo === "ATRASO" ? " primario" : "")} onClick={() => setTipo("ATRASO")}>Atrasados</button>
        </div>
        <table className="tabla">
          <thead><tr><th>Cliente</th><th>Cuota</th><th>Vence</th><th className="der">Monto</th><th>Mensaje</th><th /></tr></thead>
          <tbody>
            {!lista.length && <tr><td colSpan={6} className="suave">{d.cargando ? "Cargando…" : "No hay a quién recordarle hoy."}</td></tr>}
            {lista.map((r) => (
              <tr key={`${r.planId}:${r.cuota}:${r.tipo}`}>
                <td><b>{r.cliente}</b><div className="suave pequeno">{r.telefono ?? "sin teléfono"}{r.correo ? ` · ${r.correo}` : ""}</div></td>
                <td>{r.contrato} · {r.cuota}</td>
                <td className={r.tipo === "ATRASO" ? "texto-alerta" : ""}>{f(r.vence)}{r.tipo === "ATRASO" && <div className="pequeno">hace {r.diasAtraso} días</div>}</td>
                <td className="der">{rd(r.monto)}{Number(r.mora) > 0 && <div className="suave pequeno">+ {rd(r.mora)} mora</div>}</td>
                <td className="pequeno" style={{ maxWidth: 360 }}>{r.mensaje}</td>
                <td className="der" style={{ whiteSpace: "nowrap" }}>
                  {r.telefono && <button className="boton chico primario" onClick={() => whatsapp(r)}>WhatsApp</button>}
                  <button className="boton chico" title="Quitar de la lista sin enviarle" onClick={() => marcar(r, "OMITIDO")}>No enviar</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {config && x && <Configurar inicial={x.config} correoListo={x.correoListo} onCerrar={() => setConfig(false)} onListo={() => { setConfig(false); setMsg({ t: "Configuración guardada.", tipo: "ok" }); d.recargar(); }} />}
    </>
  );
}

function Configurar({ inicial, correoListo, onCerrar, onListo }: { inicial: Config; correoListo: boolean; onCerrar: () => void; onListo: () => void }) {
  const [c, setC] = useState(inicial);
  const [error, setError] = useState("");
  useEffect(() => setC(inicial), [inicial]);
  const guardar = async () => {
    setError("");
    try { await api("/central/cxc/recordatorios/config", { metodo: "PUT", cuerpo: c }); onListo(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 700, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Recordatorios de cuotas</h3>
        <label className="interruptor"><input type="checkbox" checked={c.activos} onChange={(e) => setC({ ...c, activos: e.target.checked })} /><span>Recordar las cuotas</span></label>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Días antes de vencer</span><input type="number" min={0} max={15} value={c.diasAntes} onChange={(e) => setC({ ...c, diasAntes: Number(e.target.value) || 0 })} style={{ width: 100 }} /></label>
          <label className="campo"><span>Días de atraso para recordar</span><input type="number" min={1} max={60} value={c.diasDespues} onChange={(e) => setC({ ...c, diasDespues: Math.max(1, Number(e.target.value) || 1) })} style={{ width: 100 }} /></label>
        </div>
        <p className="suave pequeno">Puede usar {"{nombre}"}, {"{cuota}"}, {"{monto}"}, {"{vence}"}, {"{dias}"}, {"{mora}"}, {"{contrato}"} y {"{empresa}"}.</p>
        <label className="campo"><span>Mensaje antes de vencer</span><textarea rows={3} maxLength={500} value={c.mensajeAntes} onChange={(e) => setC({ ...c, mensajeAntes: e.target.value })} /></label>
        <label className="campo"><span>Mensaje de atraso</span><textarea rows={3} maxLength={500} value={c.mensajeAtraso} onChange={(e) => setC({ ...c, mensajeAtraso: e.target.value })} /></label>
        <label className="interruptor"><input type="checkbox" checked={c.correoAutomatico} onChange={(e) => setC({ ...c, correoAutomatico: e.target.checked })} />
          <span>Enviar solos por correo cada día a quien tenga correo (de 8 a. m. a 6 p. m.)</span></label>
        {c.correoAutomatico && !correoListo && <p className="error pequeno">Falta configurar el correo de la empresa (Negocio › Correo y envíos) para que salgan.</p>}
        <p className="suave pequeno">WhatsApp se envía desde la lista, uno por uno: el chat se abre con el mensaje listo.</p>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" onClick={guardar}>Guardar</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

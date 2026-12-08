import { useEffect, useRef, useState } from "react";
import { num, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";
import { FormGestion, RESULTADO, TIPO, soloTel, type Fila } from "./Cobranza";

/**
 * Centro de cobranzas: cómo está la cartera hoy y a quién gestionar primero.
 *  · Indicadores: lo que vence hoy, promesas que corren, promesas incumplidas y gestiones agendadas.
 *  · Cola de gestión por prioridad (alta: promesa incumplida o más de 30 días; media: 8 a 30; baja: hasta 7), con su próxima acción.
 *  · Cartera por estado, próximos vencimientos y tareas del día.
 * El dinero se registra como siempre en Cuentas por cobrar (abono con recibo numerado); aquí se anota la gestión.
 */
type Prioridad = "ALTA" | "MEDIA" | "BAJA";
interface FilaCola extends Fila {
  prioridad: Prioridad; gestionadoHoy: boolean;
  accion: { tipo: "CONFIRMAR" | "GESTIONAR" | "LLAMAR" | "VISITAR"; fecha: string };
}
interface Centro {
  hoy: string;
  indicadores: { venceHoy: { cantidad: number; monto: string }; promesasPendientes: { cantidad: number; monto: string }; promesasIncumplidas: { cantidad: number; monto: string }; gestionesAgendadas: { cantidad: number } };
  cartera: Record<"alDia" | "enGestion" | "vencida", { contratos: number; saldo: string }>;
  proximos: { fecha: string; monto: string; contratos: number }[];
  tareas: { porGestionar: number; agendadas: number; promesasHoy: number; incumplidas: number };
  cola: FilaCola[];
}
const PRIORIDAD: Record<Prioridad, { t: string; c: string }> = { ALTA: { t: "Alta", c: "cc-alta" }, MEDIA: { t: "Media", c: "cc-media" }, BAJA: { t: "Baja", c: "cc-baja" } };
const TRAMOS = [
  { id: "", t: "Todos" }, { id: "1", t: "1 a 7 días", min: 1, max: 7 }, { id: "8", t: "8 a 30 días", min: 8, max: 30 },
  { id: "31", t: "31 a 60 días", min: 31, max: 60 }, { id: "61", t: "Más de 60", min: 61, max: 1e9 },
] as const;
const diaSemana = (f: string, hoy: string) => {
  const n = Math.round((Date.parse(f) - Date.parse(hoy)) / 86400e3);
  if (n === 0) return "Hoy";
  if (n === 1) return "Mañana";
  const d = new Date(f + "T12:00:00Z").toLocaleDateString("es-DO", { weekday: "short", day: "numeric", timeZone: "UTC" });
  return d.charAt(0).toUpperCase() + d.slice(1);
};
const fechaCorta = (s: string) => s.slice(0, 10).split("-").reverse().slice(0, 2).join("/");
const fechaLarga = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("es-DO", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const textoAccion = (a: FilaCola["accion"], hoy: string) =>
  a.tipo === "CONFIRMAR" ? `Confirmar pago · ${a.fecha === hoy ? "hoy" : fechaCorta(a.fecha)}`
  : a.tipo === "GESTIONAR" ? (a.fecha <= hoy ? "Gestión agendada para hoy" : `Gestionar el ${fechaCorta(a.fecha)}`)
  : a.tipo === "VISITAR" ? "Visitar" : "Llamar hoy";

export function CentroCobranzas() {
  const [cobrador, setCobrador] = useState("");
  const [tramo, setTramo] = useState("");
  const [recarga, setRecarga] = useState(0);
  const centro = useDatos<Centro>(`/central/cobranza/centro${cobrador ? `?cobradorId=${cobrador}` : ""}`, [cobrador, recarga]);
  const cobradores = useDatos<{ id: string; nombre: string }[]>("/central/cobranza/cobradores");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [gest, setGest] = useState<{ fila: FilaCola; tipo: string } | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (gest) formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [gest]);

  const c = centro.datos;
  const hoy = c?.hoy ?? "";
  const t = TRAMOS.find((x) => x.id === tramo)!;
  const cola = (c?.cola ?? []).filter((f) => !("min" in t) || (f.diasAtraso >= t.min && f.diasAtraso <= t.max));
  const cuenta = (x: (typeof TRAMOS)[number]) => (c?.cola ?? []).filter((f) => !("min" in x) || (f.diasAtraso >= x.min && f.diasAtraso <= x.max)).length;
  const altas = (c?.cola ?? []).filter((f) => f.prioridad === "ALTA").length;
  const totalCartera = c ? Number(c.cartera.alDia.saldo) + Number(c.cartera.enGestion.saldo) + Number(c.cartera.vencida.saldo) : 0;
  const pct = (v: string) => (totalCartera ? (Number(v) / totalCartera) * 100 : 0);
  const pAlDia = c ? pct(c.cartera.alDia.saldo) : 0, pGestion = c ? pct(c.cartera.enGestion.saldo) : 0;
  const maxProx = Math.max(1, ...(c?.proximos ?? []).map((p) => Number(p.monto)));

  const whatsapp = (f: FilaCola) => {
    if (!f.telefono) return;
    const texto = `Buen día ${f.cliente.split(" ")[0]}, le recordamos que tiene ${f.cuotasVencidas} cuota(s) vencida(s) por ${rd(f.vencido)}. Gracias por su atención.`;
    window.open(`https://wa.me/${soloTel(f.telefono)}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
  };

  return (
    <>
      <Encabezado titulo="Centro de cobranzas" descripcion={hoy ? `Gestión, seguimiento y recuperación de la cartera · ${fechaLarga(hoy)}` : "Gestión, seguimiento y recuperación de la cartera"}>
        <a className="boton" href="#rutas-cobro">Rutas de cobro</a>
        <a className="boton primario" href="#cobranza">Cobranza en ruta</a>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={centro.error || cobradores.error} />

      <div className="cc-indicadores">
        <div className="cc-ind cc-azul"><span>Vencen hoy</span><b>{num(c?.indicadores.venceHoy.cantidad ?? 0)}</b><small>{rd(c?.indicadores.venceHoy.monto ?? 0)}</small></div>
        <div className="cc-ind cc-verde"><span>Promesas pendientes</span><b>{num(c?.indicadores.promesasPendientes.cantidad ?? 0)}</b><small>{rd(c?.indicadores.promesasPendientes.monto ?? 0)}</small></div>
        <div className="cc-ind cc-rojo"><span>Promesas incumplidas</span><b>{num(c?.indicadores.promesasIncumplidas.cantidad ?? 0)}</b><small>{rd(c?.indicadores.promesasIncumplidas.monto ?? 0)} vencido</small></div>
        <div className="cc-ind cc-ambar"><span>Gestiones agendadas</span><b>{num(c?.indicadores.gestionesAgendadas.cantidad ?? 0)}</b><small>para hoy o atrasadas</small></div>
      </div>

      <section className="tarjeta cc-cola">
        <div className="cc-cola-cab">
          <div>
            <h2>Cola de gestión {altas > 0 && <span className="cc-chip cc-alta">{num(altas)} de prioridad alta</span>}</h2>
            <p className="suave">Clientes con cuotas vencidas, ordenados por prioridad, días de atraso y monto vencido.</p>
          </div>
          <label className="campo cc-cobrador"><span>Cobrador</span>
            <select value={cobrador} onChange={(e) => setCobrador(e.target.value)}>
              <option value="">Todos</option><option value="SIN">Sin asignar</option>
              {(cobradores.datos ?? []).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
            </select></label>
        </div>
        <div className="cc-tramos" role="group" aria-label="Días de atraso">
          {TRAMOS.map((x) => <button key={x.id} type="button" className={tramo === x.id ? "activo" : ""} aria-pressed={tramo === x.id} onClick={() => setTramo(x.id)}>{x.t} ({num(cuenta(x))})</button>)}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tabla cc-tabla">
            <thead><tr><th>Prioridad</th><th>Cliente</th><th>Contrato</th><th>Atraso</th><th className="der">Vencido</th><th className="der">Saldo</th><th>Cobrador</th><th>Última gestión</th><th>Próxima acción</th><th /></tr></thead>
            <tbody>
              {cola.length === 0 && <tr><td colSpan={10} className="suave">{centro.cargando ? "Cargando…" : "Nadie por gestionar con ese filtro."}</td></tr>}
              {cola.map((f) => (
                <tr key={f.planId}>
                  <td><span className={"cc-chip " + PRIORIDAD[f.prioridad].c}>{PRIORIDAD[f.prioridad].t}</span></td>
                  <td><b>{f.cliente}</b><div className="suave pequeno">{f.telefono ?? "Sin teléfono"}{f.documento ? ` · ${f.documento}` : ""}</div></td>
                  <td>{f.plan}</td>
                  <td><span className={"cc-chip " + (f.diasAtraso > 30 ? "cc-alta" : "cc-media")}>{num(f.diasAtraso)} días</span><div className="suave pequeno">{num(f.cuotasVencidas)} cuota(s)</div></td>
                  <td className="der"><b>{rd(f.vencido)}</b></td>
                  <td className="der">{rd(f.saldo)}</td>
                  <td>{f.cobrador ?? <span className="suave">Sin asignar</span>}</td>
                  <td className="pequeno">{f.ultimaGestion
                    ? <>{TIPO[f.ultimaGestion.tipo]} · {RESULTADO[f.ultimaGestion.resultado]}{f.gestionadoHoy ? <span className="cc-chip cc-baja" style={{ marginLeft: 6 }}>Hoy</span> : <div className="suave">{fechaCorta(new Date(new Date(f.ultimaGestion.fecha).getTime() - 4 * 3600e3).toISOString())}</div>}</>
                    : <span className="suave">Sin gestiones</span>}
                    {f.promesa?.incumplida && <div className="cc-rojo-texto">Incumplió la promesa del {fechaCorta(f.promesa.fecha)}</div>}</td>
                  <td><span className="cc-accion">{textoAccion(f.accion, hoy)}</span></td>
                  <td className="der cc-botones">
                    <button className="boton chico" onClick={() => setGest({ fila: f, tipo: "LLAMADA" })}>Registrar llamada</button>
                    <button className="boton chico" onClick={() => setGest({ fila: f, tipo: "VISITA" })}>Anotar visita</button>
                    {f.telefono && <button className="boton chico" onClick={() => whatsapp(f)}>WhatsApp</button>}
                    <a className="boton chico primario" href={`#cxc?cliente=${f.clienteId}`}>Registrar pago</a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {gest && <div ref={formRef}><FormGestion key={gest.fila.planId + gest.tipo} fila={gest.fila} tipoInicial={gest.tipo} onCerrar={() => setGest(null)}
        onListo={() => { setGest(null); setMsg({ t: "Gestión registrada.", tipo: "ok" }); setRecarga((x) => x + 1); }} onError={(t) => setMsg({ t, tipo: "error" })} /></div>}

      <div className="cc-abajo">
        <section className="tarjeta">
          <h2>Cartera por estado</h2>
          <div className="cc-dona-fila">
            <div className="cc-dona" role="img" aria-label={`Al día ${pAlDia.toFixed(1)}%, en gestión ${pGestion.toFixed(1)}%, vencida ${(100 - pAlDia - pGestion).toFixed(1)}%`}
              style={{ background: totalCartera ? `conic-gradient(var(--ok) 0 ${pAlDia}%, #e9a23b ${pAlDia}% ${pAlDia + pGestion}%, var(--error) ${pAlDia + pGestion}% 100%)` : "var(--borde)" }}>
              <div><b>{rd(totalCartera)}</b><small>Saldo total</small></div>
            </div>
            <ul className="cc-leyenda">
              <li><i style={{ background: "var(--ok)" }} />Al día<b>{rd(c?.cartera.alDia.saldo ?? 0)}</b><small>{num(c?.cartera.alDia.contratos ?? 0)} contratos · {pAlDia.toFixed(1)}%</small></li>
              <li><i style={{ background: "#e9a23b" }} />En gestión (con promesa)<b>{rd(c?.cartera.enGestion.saldo ?? 0)}</b><small>{num(c?.cartera.enGestion.contratos ?? 0)} contratos · {pGestion.toFixed(1)}%</small></li>
              <li><i style={{ background: "var(--error)" }} />Vencida<b>{rd(c?.cartera.vencida.saldo ?? 0)}</b><small>{num(c?.cartera.vencida.contratos ?? 0)} contratos · {(totalCartera ? 100 - pAlDia - pGestion : 0).toFixed(1)}%</small></li>
            </ul>
          </div>
        </section>
        <section className="tarjeta">
          <h2>Próximos vencimientos</h2>
          <div className="cc-barras">
            {(c?.proximos ?? []).map((p) => (
              <div key={p.fecha} className="cc-barra">
                <small>{rd(p.monto)}</small>
                <div style={{ height: `${Math.max(4, (Number(p.monto) / maxProx) * 120)}px` }} title={`${num(p.contratos)} contratos`} />
                <span>{diaSemana(p.fecha, hoy)}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="tarjeta">
          <h2>Tareas del día</h2>
          <ul className="cc-tareas">
            <li><span>Clientes atrasados sin gestión hoy</span><b>{num(c?.tareas.porGestionar ?? 0)}</b></li>
            <li><span>Gestiones agendadas</span><b>{num(c?.tareas.agendadas ?? 0)}</b></li>
            <li><span>Promesas que vencen hoy</span><b>{num(c?.tareas.promesasHoy ?? 0)}</b></li>
            <li><span>Promesas incumplidas</span><b className="cc-rojo-texto">{num(c?.tareas.incumplidas ?? 0)}</b></li>
          </ul>
        </section>
      </div>
    </>
  );
}

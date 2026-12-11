import { useEffect, useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Recursos humanos › Vacaciones: lo ganado por cada empleado (14 días laborables por año de servicio, 18 desde el quinto; art. 177),
 * lo tomado o programado y el saldo. Se registran los períodos y se anulan con su motivo.
 */
interface Fila {
  id: string; numero: number; nombre: string; cargo: string; ingreso: string; anios: number; ganados: number; tomados: number; saldo: number;
  proximoAniversario: string; diasProximo: number;
  deVacaciones: { desde: string; hasta: string; dias: number } | null; proxima: { desde: string; hasta: string; dias: number } | null;
}
interface Detalle extends Fila {
  periodos: { periodo: number; desde: string; hasta: string; dias: number }[];
  registros: { id: string; desde: string; hasta: string; dias: number; nota: string | null; estado: string; creadoPor: string | null; motivoAnulacion: string | null }[];
}
const f = (d: string) => d.split("-").reverse().join("/");
const hoy = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);

export function Vacaciones() {
  const l = useDatos<Fila[]>("/central/nomina/vacaciones");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [registrar, setRegistrar] = useState<Fila | null>(null);
  const [msg, setMsg] = useState("");
  const de = (l.datos ?? []).filter((x) => x.deVacaciones);
  return (
    <>
      <Encabezado titulo="Vacaciones" descripcion="Lo que cada empleado ha ganado, lo que ha tomado y su saldo (14 días laborables por año; 18 desde el quinto)." />
      {msg && <Aviso texto={msg} tipo="ok" />}
      <Aviso texto={l.error} />
      {de.length > 0 && <div className="panel pequeno">De vacaciones hoy: {de.map((x) => `${x.nombre} (regresa el ${f(x.deVacaciones!.hasta)})`).join(" · ")}</div>}
      <section className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Empleado</th><th>Ingreso</th><th className="der">Ganados</th><th className="der">Tomados</th><th className="der">Disponibles</th><th>Próximas</th><th /></tr></thead>
          <tbody>
            {!l.datos?.length && <tr><td colSpan={7} className="suave">{l.cargando ? "Cargando…" : "No hay empleados. Se agregan en Recursos humanos › Empleados."}</td></tr>}
            {l.datos?.map((x) => (
              <tr key={x.id}>
                <td style={{ cursor: "pointer" }} onClick={() => setAbierto(x.id)}><b>{x.nombre}</b><div className="suave pequeno">{x.cargo}</div></td>
                <td className="pequeno">{f(x.ingreso)}<div className="suave">{x.anios} {x.anios === 1 ? "año" : "años"} · el {f(x.proximoAniversario)} gana {x.diasProximo}</div></td>
                <td className="der">{x.ganados}</td>
                <td className="der">{x.tomados}</td>
                <td className="der"><b className={x.saldo > 0 ? "" : "suave"}>{x.saldo}</b></td>
                <td className="pequeno">{x.deVacaciones ? <span className="cp-chip ambar">De vacaciones</span> : x.proxima ? `${f(x.proxima.desde)} · ${x.proxima.dias} días` : "—"}</td>
                <td className="der"><button className="boton chico" disabled={x.saldo <= 0} title={x.saldo <= 0 ? "No tiene días disponibles" : undefined} onClick={() => setRegistrar(x)}>Dar vacaciones</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {registrar && <Registrar e={registrar} onCerrar={() => setRegistrar(null)} onListo={(t) => { setRegistrar(null); setMsg(t); l.recargar(); }} />}
      {abierto && <Ficha id={abierto} onCerrar={() => { setAbierto(null); l.recargar(); }} />}
    </>
  );
}

function Registrar({ e, onCerrar, onListo }: { e: Fila; onCerrar: () => void; onListo: (msg: string) => void }) {
  const [desde, setDesde] = useState(hoy());
  const [hasta, setHasta] = useState(hoy());
  const [sabado, setSabado] = useState(true);
  const [dias, setDias] = useState(0);
  const [nota, setNota] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (hasta < desde) return;
    api<{ dias: number }>(`/central/nomina/vacaciones-dias?desde=${desde}&hasta=${hasta}&sabado=${sabado ? 1 : 0}`).then((r) => setDias(r.dias)).catch(() => {});
  }, [desde, hasta, sabado]);
  const guardar = async () => {
    setError("");
    try {
      const r = await api<{ saldo: number }>("/central/nomina/vacaciones", { cuerpo: { empleadoId: e.id, desde, hasta, dias, ...(nota.trim() ? { nota: nota.trim() } : {}) } });
      onListo(`Vacaciones de ${e.nombre} registradas: ${dias} días. Le quedan ${r.saldo}.`);
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(ev) => ev.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Vacaciones de {e.nombre}</h3>
        <p className="suave">Tiene <b>{e.saldo}</b> día(s) laborables disponibles.</p>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Sale el</span><input type="date" value={desde} onChange={(ev) => { setDesde(ev.target.value); if (hasta < ev.target.value) setHasta(ev.target.value); }} /></label>
          <label className="campo"><span>Hasta el (último día de vacaciones)</span><input type="date" value={hasta} min={desde} onChange={(ev) => setHasta(ev.target.value)} /></label>
        </div>
        <label className="interruptor"><input type="checkbox" checked={sabado} onChange={(ev) => setSabado(ev.target.checked)} /><span>El sábado es día laborable</span></label>
        <label className="campo"><span>Días laborables que descuenta (quite los feriados si hay)</span>
          <input type="number" min={1} max={60} value={dias} onChange={(ev) => setDias(Math.max(0, Number(ev.target.value) || 0))} style={{ width: 110 }} /></label>
        {dias > e.saldo && <p className="error">Son más días de los que tiene disponibles ({e.saldo}).</p>}
        <label className="campo"><span>Nota (opcional)</span><input value={nota} maxLength={200} onChange={(ev) => setNota(ev.target.value)} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={dias < 1 || dias > e.saldo || hasta < desde} onClick={guardar}>Registrar {dias} días</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function Ficha({ id, onCerrar }: { id: string; onCerrar: () => void }) {
  const d = useDatos<Detalle>(`/central/nomina/vacaciones/${id}`, [id]);
  const [error, setError] = useState("");
  const x = d.datos;
  const anular = async (rid: string) => {
    const motivo = prompt("¿Por qué se anulan estas vacaciones?");
    if (!motivo || motivo.trim().length < 3) return;
    try { await api(`/central/nomina/vacaciones/${rid}/anular`, { cuerpo: { motivo: motivo.trim() } }); d.recargar(); } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 720, width: "95vw" }} onMouseDown={(ev) => ev.stopPropagation()}>
        {!x ? <p className="suave">Cargando…</p> : (
          <>
            <h3 style={{ marginTop: 0 }}>{x.nombre}</h3>
            <p className="suave">Ingresó el {f(x.ingreso)} · {x.anios} {x.anios === 1 ? "año" : "años"} · ganados {x.ganados}, tomados {x.tomados}, disponibles <b>{x.saldo}</b></p>
            <h4>Vacaciones</h4>
            <table className="tabla">
              <thead><tr><th>Desde</th><th>Hasta</th><th className="der">Días</th><th>Nota</th><th /></tr></thead>
              <tbody>
                {!x.registros.length && <tr><td colSpan={5} className="suave">Todavía no ha tomado vacaciones.</td></tr>}
                {x.registros.map((r) => (
                  <tr key={r.id} className={r.estado === "ANULADA" ? "suave" : ""}>
                    <td>{f(r.desde)}</td><td>{f(r.hasta)}</td><td className="der">{r.dias}</td>
                    <td className="pequeno">{r.estado === "ANULADA" ? `Anulada: ${r.motivoAnulacion}` : r.nota ?? ""}{r.creadoPor ? <div className="suave">por {r.creadoPor}</div> : null}</td>
                    <td className="der">{r.estado === "VIGENTE" && <button className="boton chico" onClick={() => anular(r.id)}>Anular</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h4>Lo ganado por año de servicio</h4>
            <p className="pequeno suave">{x.periodos.length ? x.periodos.map((p) => `Año ${p.periodo} (${f(p.desde)} – ${f(p.hasta)}): ${p.dias} días`).join(" · ") : `Cumple su primer año el ${f(x.proximoAniversario)}.`}</p>
          </>
        )}
        <Aviso texto={error || d.error} />
        <div className="fila-acciones"><button className="boton" onClick={onCerrar}>Cerrar</button></div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/** Planilla de impuestos (Fiscal): la tasa de cada impuesto (ITBIS, ISC, otros). */
interface Imp { id: string; nombre: string; tipo: "ITBIS" | "ISC" | "OTRO"; porcentaje: number; activo: boolean; productos: number }
const TIPO: Record<Imp["tipo"], string> = { ITBIS: "ITBIS", ISC: "Selectivo al consumo (ISC)", OTRO: "Otro" };

function Fila({ i, alGuardar }: { i: Imp; alGuardar: (t: string, tipo: "ok" | "error") => void }) {
  const [nombre, setNombre] = useState(i.nombre);
  const [pct, setPct] = useState(String(i.porcentaje));
  const [activo, setActivo] = useState(i.activo);
  const cambio = nombre !== i.nombre || Number(pct) !== i.porcentaje || activo !== i.activo;
  const guardar = async () => {
    try { await api(`/central/impuestos/${i.id}`, { metodo: "PUT", cuerpo: { nombre, tipo: i.tipo, porcentaje: Number(pct), activo } }); alGuardar(`«${nombre}» guardado.`, "ok"); }
    catch (e) { alGuardar((e as Error).message, "error"); }
  };
  return (
    <tr style={activo ? undefined : { opacity: 0.55 }}>
      <td><input value={nombre} maxLength={60} onChange={(e) => setNombre(e.target.value)} aria-label="Nombre" /></td>
      <td>{TIPO[i.tipo]}{i.porcentaje === 0 && <span className="cp-chip verde" style={{ marginLeft: 6 }}>Exento</span>}</td>
      <td className="der" style={{ width: 130 }}><span className="en-linea"><input className="numero" inputMode="decimal" value={pct} aria-label="Porcentaje" onChange={(e) => setPct(e.target.value.replace(/[^\d.]/g, ""))} /> %</span></td>
      <td className="der">{i.productos}</td>
      <td><label className="interruptor"><input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} /><span>{activo ? "Activo" : "Inactivo"}</span></label></td>
      <td className="der"><button className="boton primario chico" disabled={!cambio || !nombre.trim() || pct === ""} onClick={guardar}>Guardar</button></td>
    </tr>
  );
}

export function Impuestos() {
  const r = useDatos<Imp[]>("/central/impuestos");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [nuevo, setNuevo] = useState({ nombre: "", tipo: "ITBIS" as Imp["tipo"], porcentaje: "" });
  const avisar = (t: string, tipo: "ok" | "error") => { setMsg({ t, tipo }); if (tipo === "ok") void r.recargar(); };
  const agregar = async () => {
    try { await api("/central/impuestos", { cuerpo: { nombre: nuevo.nombre, tipo: nuevo.tipo, porcentaje: Number(nuevo.porcentaje) } }); setNuevo({ nombre: "", tipo: "ITBIS", porcentaje: "" }); avisar("Impuesto agregado.", "ok"); }
    catch (e) { avisar((e as Error).message, "error"); }
  };
  return (
    <>
      <Encabezado titulo="Impuestos" descripcion="La tasa de cada impuesto que usa el sistema: ITBIS 18 %, 16 %, exento (0 %), ISC y otros. Aplica a todas las sucursales; cada producto lleva el suyo." />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={r.error} />
      <div className="panel">
        <table className="tabla tabla-edicion">
          <thead><tr><th>Nombre</th><th>Tipo</th><th className="der">Tasa</th><th className="der">Productos</th><th>Estado</th><th /></tr></thead>
          <tbody>{(r.datos ?? []).map((i) => <Fila key={i.id + i.porcentaje + i.nombre + i.activo} i={i} alGuardar={avisar} />)}</tbody>
        </table>
        <p className="suave pequeno" style={{ marginBottom: 0 }}>
          El ITBIS vigente en el país es 18 % (16 % para algunos productos y 0 % exento). Cambiar una tasa afecta las ventas nuevas, no las ya emitidas.
        </p>
      </div>
      {r.datos && !r.datos.some((i) => i.activo && i.tipo === "ITBIS" && i.porcentaje === 0) && (
        <div className="panel">
          <p style={{ marginTop: 0 }}><b>No hay impuesto exento.</b> Los productos y servicios exentos de ITBIS (algunos alimentos, medicinas, servicios
            educativos y de salud, entre otros) necesitan un impuesto de 0 % para que la factura y el 607 los reporten como exentos.</p>
          <button className="boton primario" onClick={async () => {
            try { await api("/central/impuestos", { cuerpo: { nombre: "Exento", tipo: "ITBIS", porcentaje: 0 } }); avisar("Impuesto «Exento» (0 %) agregado.", "ok"); }
            catch (e) { avisar((e as Error).message, "error"); }
          }}>Agregar «Exento» (0 %)</button>
        </div>
      )}
      <div className="panel">
        <h3 style={{ marginTop: 0 }}>Agregar impuesto</h3>
        <div className="fila-acciones" style={{ alignItems: "end", flexWrap: "wrap", marginTop: 0 }}>
          <label className="campo"><span>Nombre</span><input value={nuevo.nombre} placeholder="Ej. ITBIS 16%" maxLength={60} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} /></label>
          <label className="campo"><span>Tipo</span>
            <select value={nuevo.tipo} onChange={(e) => setNuevo({ ...nuevo, tipo: e.target.value as Imp["tipo"] })}>
              {(Object.keys(TIPO) as Imp["tipo"][]).map((t) => <option key={t} value={t}>{TIPO[t]}</option>)}
            </select></label>
          <label className="campo"><span>Tasa %</span><input className="numero" inputMode="decimal" value={nuevo.porcentaje} onChange={(e) => setNuevo({ ...nuevo, porcentaje: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 90 }} /></label>
          <button className="boton primario" disabled={nuevo.nombre.trim().length < 2 || nuevo.porcentaje === ""} onClick={agregar}>Agregar</button>
        </div>
      </div>
    </>
  );
}

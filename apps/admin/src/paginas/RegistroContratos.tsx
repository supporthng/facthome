import { useState } from "react";
import { api, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Área crediticia › Registro de contratos (Ley 483 sobre venta condicional de muebles): los contratos que faltan por registrar en la
 * oficina de registro de ventas condicionales (30 días desde la firma), con los días que quedan, y el registro anotado de cada uno.
 */
interface Contrato {
  id: string; contrato: string; estado: string; total: string; fecha: string; limite: string; diasRestantes: number;
  cliente: string; documento: string | null; telefono: string | null; factura: string | null;
  registroFecha: string | null; registroNumero: string | null; registroOficina: string | null; registroCosto: string | null; registroNota: string | null; registradoPor: string | null;
}
interface Datos { plazoDias: number; resumen: { pendientes: number; vencidos: number; porVencer: number }; contratos: Contrato[] }
const f = (d: string) => d.split("-").reverse().join("/");
const hoy = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const CLAVE_OFICINA = "facthome.registro.oficina";
const oficinaGuardada = () => { try { return localStorage.getItem(CLAVE_OFICINA) ?? ""; } catch { return ""; } };

export function RegistroContratos() {
  const [vista, setVista] = useState<"PENDIENTES" | "REGISTRADOS">("PENDIENTES");
  const [buscar, setBuscar] = useState("");
  const d = useDatos<Datos>(`/central/cxc/registros?vista=${vista}${buscar.trim() ? `&buscar=${encodeURIComponent(buscar.trim())}` : ""}`, [vista, buscar]);
  const [anotar, setAnotar] = useState<Contrato | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const r = d.datos?.resumen;
  const quitar = async (c: Contrato) => {
    const motivo = prompt(`¿Por qué se quita el registro del contrato ${c.contrato}?`);
    if (!motivo || motivo.trim().length < 3) return;
    try { await api(`/central/cxc/registros/${c.id}/quitar`, { cuerpo: { motivo: motivo.trim() } }); setMsg({ t: `Se quitó el registro de ${c.contrato}.`, tipo: "ok" }); d.recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  return (
    <>
      <Encabezado titulo="Registro de contratos" descripcion="Ley 483: cada contrato de venta condicional se registra dentro de los 30 días de firmado, para poder reclamar la mercancía si no pagan.">
        {vista === "PENDIENTES" && !!d.datos?.contratos.length && <button className="boton" onClick={() => window.print()}>Imprimir lista para llevar</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={d.error} />
      {r && (
        <div className="bc-resumen">
          <div><span>Por registrar</span><b>{r.pendientes}</b></div>
          <div className={r.vencidos ? "sale" : ""}><span>Pasaron los {d.datos!.plazoDias} días</span><b>{r.vencidos}</b></div>
          <div><span>Vencen esta semana</span><b>{r.porVencer}</b></div>
        </div>
      )}
      <div className="panel cab-compra">
        <div className="fila-acciones">
          <button className={"boton chico" + (vista === "PENDIENTES" ? " primario" : "")} onClick={() => setVista("PENDIENTES")}>Por registrar</button>
          <button className={"boton chico" + (vista === "REGISTRADOS" ? " primario" : "")} onClick={() => setVista("REGISTRADOS")}>Registrados</button>
        </div>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar (cliente, cédula o número de contrato)</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
      </div>
      <section className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Contrato</th><th>Cliente</th><th>Firmado</th><th className="der">Total</th>{vista === "PENDIENTES" ? <th>Plazo</th> : <th>Registro</th>}<th className="no-imprimir" /></tr></thead>
          <tbody>
            {!d.datos?.contratos.length && <tr><td colSpan={6} className="suave">{d.cargando ? "Cargando…" : vista === "PENDIENTES" ? "Todos los contratos activos están registrados." : "Todavía no hay registros anotados."}</td></tr>}
            {d.datos?.contratos.map((c) => (
              <tr key={c.id}>
                <td><b>{c.contrato}</b>{c.factura && <div className="suave pequeno">Factura {c.factura}</div>}</td>
                <td>{c.cliente}<div className="suave pequeno">{c.documento ?? ""}{c.telefono ? ` · ${c.telefono}` : ""}</div></td>
                <td>{f(c.fecha)}</td>
                <td className="der">{rd(c.total)}</td>
                {vista === "PENDIENTES"
                  ? <td className={c.diasRestantes < 0 ? "texto-alerta" : ""}>{c.diasRestantes < 0 ? `Venció hace ${-c.diasRestantes} días` : c.diasRestantes === 0 ? "Vence hoy" : `Quedan ${c.diasRestantes} días`}<div className="suave pequeno">hasta el {f(c.limite)}</div></td>
                  : <td className="pequeno">{f(c.registroFecha!)} · Nº {c.registroNumero}<div className="suave">{c.registroOficina}{c.registroCosto ? ` · ${rd(c.registroCosto)}` : ""}{c.registradoPor ? ` · ${c.registradoPor}` : ""}</div></td>}
                <td className="der no-imprimir" style={{ whiteSpace: "nowrap" }}>
                  <button className={"boton chico" + (vista === "PENDIENTES" ? " primario" : "")} onClick={() => setAnotar(c)}>{vista === "PENDIENTES" ? "Anotar registro" : "Corregir"}</button>
                  {vista === "REGISTRADOS" && <button className="boton chico" onClick={() => quitar(c)}>Quitar</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {anotar && <Anotar c={anotar} onCerrar={() => setAnotar(null)} onListo={() => { setMsg({ t: `Registro del contrato ${anotar.contrato} anotado.`, tipo: "ok" }); setAnotar(null); d.recargar(); }} />}
    </>
  );
}

function Anotar({ c, onCerrar, onListo }: { c: Contrato; onCerrar: () => void; onListo: () => void }) {
  const [fecha, setFecha] = useState(c.registroFecha ?? hoy());
  const [numero, setNumero] = useState(c.registroNumero ?? "");
  const [oficina, setOficina] = useState(c.registroOficina ?? oficinaGuardada());
  const [costo, setCosto] = useState(c.registroCosto ? String(Number(c.registroCosto)) : "");
  const [nota, setNota] = useState(c.registroNota ?? "");
  const [error, setError] = useState("");
  const guardar = async () => {
    setError("");
    try {
      await api(`/central/cxc/registros/${c.id}`, { metodo: "PUT", cuerpo: { fecha, numero: numero.trim(), oficina: oficina.trim(), ...(costo ? { costo: Number(costo).toFixed(2) } : {}), ...(nota.trim() ? { nota: nota.trim() } : {}) } });
      try { localStorage.setItem(CLAVE_OFICINA, oficina.trim()); } catch { /* sin almacenamiento */ }
      onListo();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Registro del contrato {c.contrato}</h3>
        <p className="suave">{c.cliente} · firmado el {f(c.fecha)} · {rd(c.total)}</p>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Fecha de registro</span><input type="date" value={fecha} min={c.fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} /></label>
          <label className="campo"><span>Número (o libro y folio)</span><input value={numero} maxLength={40} onChange={(e) => setNumero(e.target.value)} placeholder="Ej. 1234 o Libro 12, folio 45" /></label>
        </div>
        <label className="campo"><span>Oficina de registro</span><input value={oficina} maxLength={100} onChange={(e) => setOficina(e.target.value)} placeholder="Ej. Registro de Ventas Condicionales de Santo Domingo Este" /></label>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Lo que costó (opcional)</span><input inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 120 }} /></label>
          <label className="campo" style={{ flex: "1 1 200px" }}><span>Nota (opcional)</span><input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} /></label>
        </div>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={!numero.trim() || oficina.trim().length < 3} onClick={guardar}>Guardar</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

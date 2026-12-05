import { useEffect, useState } from "react";
import { api, puede } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Series y garantías: se busca un equipo por su número de serie / IMEI, por el cliente, el producto o el e-NCF,
 * y se ve si su garantía sigue vigente. Las series se capturan al facturar los productos marcados «Lleva número de serie».
 */
interface Fila {
  id: string; serie: string; producto: string; sku: string; cliente: string | null; clienteDocumento: string | null; sucursal: string;
  numero: string; encf: string | null; vendidaEn: string; garantiaHasta: string | null; estado: "VIGENTE" | "POR_VENCER" | "VENCIDA" | "SIN_GARANTIA" | "DEVUELTA";
}
const ESTADO: Record<Fila["estado"], [string, string]> = {
  VIGENTE: ["En garantía", "texto-ok"], POR_VENCER: ["Vence pronto", "texto-alerta"], VENCIDA: ["Garantía vencida", "suave"], SIN_GARANTIA: ["Sin garantía", "suave"], DEVUELTA: ["Devuelta (factura anulada)", "suave"],
};
const fecha = (v: string) => new Date(v).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", year: "numeric" });

export function Series() {
  const [q, setQ] = useState("");
  const [buscar, setBuscar] = useState("");
  const [garantia, setGarantia] = useState("");
  const r = useDatos<Fila[]>(`/central/series?${new URLSearchParams({ ...(buscar ? { q: buscar } : {}), ...(garantia ? { garantia } : {}) })}`);
  // Garantía extendida: solo mueblería (los demás tipos de negocio ven la pantalla como siempre)
  const [esMueble, setEsMueble] = useState(false);
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((x) => setEsMueble(x.tipoNegocio === "MUEBLERIA")).catch(() => {}); }, []);
  const [extender, setExtender] = useState<Fila | null>(null);
  const puedeExtender = esMueble && puede("admin.facturas");
  return (
    <>
      <Encabezado titulo="Series y garantías" descripcion="Busque un equipo por su serie o IMEI, por el cliente o por la factura y vea si sigue en garantía." />
      <Aviso texto={r.error} />
      <div className="panel cab-compra">
        <label className="campo campo-prov"><span>Buscar</span>
          <input value={q} placeholder="Serie / IMEI, cliente, RNC, producto o e-NCF…" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setBuscar(q.trim())} /></label>
        <label className="campo"><span>Garantía</span>
          <select value={garantia} onChange={(e) => setGarantia(e.target.value)}>
            <option value="">Todas</option><option value="vigente">En garantía</option><option value="por_vencer">Vencen en 30 días</option><option value="vencida">Vencidas</option>
          </select></label>
        <button className="boton primario" onClick={() => setBuscar(q.trim())}>Buscar</button>
      </div>
      <div className="panel">
        {r.cargando && !r.datos ? <p className="suave">Cargando…</p> : !r.datos?.length ? <p className="suave">No hay series registradas con ese criterio. Las series se piden al facturar los productos marcados «Lleva número de serie / IMEI».</p> : (
          <div className="tabla-contenedor"><table className="tabla">
            <thead><tr><th>Serie / IMEI</th><th>Producto</th><th>Cliente</th><th>Factura</th><th>Vendida</th><th>Garantía hasta</th><th>Estado</th>{puedeExtender && <th />}</tr></thead>
            <tbody>{r.datos.map((f) => (
              <tr key={f.id}>
                <td><b>{f.serie}</b></td>
                <td>{f.producto}<div className="suave">{f.sucursal}</div></td>
                <td>{f.cliente ?? <span className="suave">Mostrador</span>}{f.clienteDocumento && <div className="suave">{f.clienteDocumento}</div>}</td>
                <td>{f.encf ?? `#${f.numero}`}</td>
                <td>{fecha(f.vendidaEn)}</td>
                <td>{f.garantiaHasta ? fecha(f.garantiaHasta + "T12:00:00") : "—"}</td>
                <td className={ESTADO[f.estado][1]}>{ESTADO[f.estado][0]}</td>
                {puedeExtender && <td className="der">{f.estado !== "DEVUELTA" && <button className="boton chico" onClick={() => setExtender(f)}>Extender garantía</button>}</td>}
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
      {extender && <Extender fila={extender} onCerrar={() => setExtender(null)} onListo={() => { setExtender(null); r.recargar(); }} />}
    </>
  );
}

/** Suma meses a la garantía de la pieza. El cobro de la garantía extendida se factura aparte (como un servicio); aquí queda registrada la extensión. */
function Extender({ fila, onCerrar, onListo }: { fila: Fila; onCerrar: () => void; onListo: () => void }) {
  const [meses, setMeses] = useState("12");
  const [nota, setNota] = useState("");
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  // Factura con que se cobró la garantía (opcional): se busca por comprobante, número o cliente
  interface Fac { id: string; numero: number; comprobante: string | null; total: string; fecha: string; cliente: string | null; anulada: boolean }
  const [busca, setBusca] = useState("");
  const [facturas, setFacturas] = useState<Fac[]>([]);
  const [factura, setFactura] = useState<Fac | null>(null);
  useEffect(() => {
    if (busca.trim().length < 2) { setFacturas([]); return; }
    const t = setTimeout(() => api<Fac[]>(`/central/facturas?${new URLSearchParams({ q: busca.trim(), estado: "EMITIDA" })}`).then((r) => setFacturas(r.slice(0, 8))).catch(() => setFacturas([])), 350);
    return () => clearTimeout(t);
  }, [busca]);
  const hist = useDatos<{ id: string; meses: number; desde: string; hasta: string; nota: string | null; usuario: string | null; factura?: string | null }[]>(`/central/series/${fila.id}/extensiones`);
  const guardar = async () => {
    setGuardando(true); setMsg("");
    try { await api(`/central/series/${fila.id}/extender`, { cuerpo: { meses: Number(meses), ...(nota.trim() ? { nota: nota.trim() } : {}), ...(factura ? { ventaId: factura.id } : {}) } }); onListo(); }
    catch (e) { setMsg((e as Error).message); } finally { setGuardando(false); }
  };
  return (
    <div className="fondo-modal" onClick={onCerrar}>
      <div className="modal" role="dialog" aria-label="Extender garantía" onClick={(e) => e.stopPropagation()}>
        <h3>Extender garantía</h3>
        <p><b>{fila.producto}</b><br /><span className="suave">Serie {fila.serie} · {fila.garantiaHasta ? `garantía hasta ${fecha(fila.garantiaHasta + "T12:00:00")}` : "sin garantía"}</span></p>
        <Aviso texto={msg} />
        <label className="campo"><span>Meses que se agregan</span>
          <select value={meses} onChange={(e) => setMeses(e.target.value)}>{[6, 12, 18, 24, 36, 48, 60].map((m) => <option key={m} value={m}>{m} meses</option>)}</select></label>
        <div className="campo">
          <span>Factura con que se cobró (opcional)</span>
          {factura ? (
            <div className="fila-acciones"><b>{factura.comprobante ?? `Factura ${factura.numero}`}</b><span className="suave">{factura.cliente ?? "Sin cliente"}</span>
              <button className="enlace" onClick={() => { setFactura(null); setBusca(""); }}>Quitar</button></div>
          ) : (
            <>
              <input value={busca} placeholder="Comprobante, número o cliente" onChange={(e) => setBusca(e.target.value)} />
              {facturas.map((f) => (
                <button key={f.id} className="enlace" style={{ display: "block", textAlign: "left" }} onClick={() => { setFactura(f); setBusca(""); setFacturas([]); }}>
                  {f.comprobante ?? `Factura ${f.numero}`} · {f.cliente ?? "Sin cliente"} · {fecha(f.fecha)} · {Number(f.total).toLocaleString("es-DO", { minimumFractionDigits: 2 })}
                </button>))}
            </>
          )}
        </div>
        <label className="campo"><span>Nota (opcional)</span><input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} /></label>
        <p className="suave pequeno">Si la garantía sigue vigente, los meses se suman a su vencimiento; si ya venció, se cuentan desde hoy. Cobre la garantía extendida en una factura aparte (como un servicio) y ligue esa factura aquí.</p>
        {!!hist.datos?.length && (
          <div className="suave pequeno">Extensiones anteriores: {hist.datos.map((h) => `${h.meses} meses (hasta ${fecha(h.hasta + "T12:00:00")})${h.factura ? ` · factura ${h.factura}` : ""}${h.nota ? ` · ${h.nota}` : ""}`).join(" | ")}</div>
        )}
        <div className="fila-acciones" style={{ marginTop: 12, justifyContent: "flex-end" }}>
          <button className="boton" onClick={onCerrar} disabled={guardando}>Cerrar</button>
          <button className="boton primario" onClick={() => void guardar()} disabled={guardando}>{guardando ? "Guardando…" : "Extender"}</button>
        </div>
      </div>
    </div>
  );
}

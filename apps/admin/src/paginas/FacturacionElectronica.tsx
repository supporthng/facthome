import { useEffect, useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado, Kpi, Tabla, useDatos } from "../ui";

/**
 * Portal de FactHome: la facturación electrónica como complemento por cliente.
 * Rangos de comprobantes/mes (costo del proveedor vs. precio al cliente, en USD), plan de cada cliente,
 * uso del mes (lo reporta la nube de cada cliente sola) y margen. El cliente no configura nada.
 */
interface PlanEcf { id: string; codigo: string; nombre: string; maxMes: number; costoUsd: number; precioUsd: number; activo: boolean; orden: number; clientes: number }
interface FilaCliente {
  clienteId: string; slug: string; cliente: string; planId: string | null; plan: string | null; maxMes: number | null; precioEspecial: number | null;
  precioUsd: number; costoUsd: number; margenUsd: number; actual: number; anterior: number; pct: number | null;
  estado: "sin-plan" | "ok" | "cerca" | "excedido" | "sin-datos"; dosMesesExcedido: boolean; sugerido: { id: string; nombre: string } | null; ultimoReporte: string | null;
}
interface Resumen {
  mes: string; tasaDop: number | null; clientes: FilaCliente[];
  totales: { conPlan: number; ingresoUsd: number; costoUsd: number; margenUsd: number; excedidos: number; cerca: number; sinPlan: number };
}

const usd = (n: number) => "US$ " + n.toLocaleString("es-DO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = (n: number) => n.toLocaleString("es-DO");
const ESTADO = {
  "sin-plan": { t: "Usa e-CF sin plan", c: "alerta" }, ok: { t: "Dentro del rango", c: "ok" }, cerca: { t: "Cerca del límite", c: "" },
  excedido: { t: "Pasado del rango", c: "alerta" }, "sin-datos": { t: "Sin e-CF", c: "" },
} as const;

function Planes({ planes, recargar }: { planes: PlanEcf[]; recargar: () => void }) {
  const [filas, setFilas] = useState<PlanEcf[]>(planes);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  useEffect(() => setFilas(planes), [planes]);
  const cambiar = (id: string, x: Partial<PlanEcf>) => setFilas(filas.map((f) => (f.id === id ? { ...f, ...x } : f)));
  const cuerpo = (f: PlanEcf) => ({ codigo: f.codigo, nombre: f.nombre, maxMes: f.maxMes, costoUsd: f.costoUsd, precioUsd: f.precioUsd, activo: f.activo, orden: f.orden });
  const guardar = async (f: PlanEcf) => {
    setMsg(null);
    try { await api(`/central/portal/ecf-planes/${f.id}`, { metodo: "PUT", cuerpo: cuerpo(f) }); setMsg({ t: `«${f.nombre}» guardado.`, tipo: "ok" }); recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const agregar = async () => {
    setMsg(null);
    const n = filas.length + 1;
    try {
      await api("/central/portal/ecf-planes", { metodo: "POST", cuerpo: { codigo: `rango-${Date.now().toString(36)}`, nombre: `Rango ${n}`, maxMes: 100, costoUsd: 0, precioUsd: 0, activo: true, orden: n } });
      recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const campo = (f: PlanEcf, k: "maxMes" | "costoUsd" | "precioUsd" | "orden", ancho = 90) => (
    <input type="number" min={0} step={k === "maxMes" || k === "orden" ? 1 : 0.01} style={{ width: ancho }} value={f[k]} onChange={(e) => cambiar(f.id, { [k]: Number(e.target.value) } as Partial<PlanEcf>)} />
  );
  return (
    <div className="panel">
      <div className="fila-acciones" style={{ marginTop: 0 }}>
        <h3 style={{ margin: 0 }}>Rangos de facturación electrónica</h3><span className="flex" />
        <button className="boton" onClick={agregar}>Agregar rango</button>
      </div>
      <p className="suave pequeno" style={{ marginTop: 4 }}>Costo = lo que te cobra el proveedor por mes (lo pagas por año adelantado). Incluido en el plan = la parte del plan del cliente que cubre este e-CF; el plan debe ser como mínimo ese valor. Ambos en dólares.</p>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Tabla filas={filas} clave={(f) => f.id} columnas={[
        { titulo: "Nombre", valor: (f) => <input style={{ width: 150 }} value={f.nombre} onChange={(e) => cambiar(f.id, { nombre: e.target.value })} /> },
        { titulo: "Comprobantes/mes", valor: (f) => campo(f, "maxMes") },
        { titulo: "Costo US$/mes", valor: (f) => campo(f, "costoUsd") },
        { titulo: "Incluido en el plan US$/mes", valor: (f) => campo(f, "precioUsd") },
        { titulo: "Sobre el costo", valor: (f) => <b>{usd(f.precioUsd - f.costoUsd)}</b>, der: true },
        { titulo: "Clientes", valor: (f) => f.clientes, der: true },
        { titulo: "Orden", valor: (f) => campo(f, "orden", 60) },
        { titulo: "Activo", valor: (f) => <input type="checkbox" checked={f.activo} onChange={(e) => cambiar(f.id, { activo: e.target.checked })} /> },
        { titulo: "", valor: (f) => <button className="boton" onClick={() => guardar(f)}>Guardar</button> },
      ]} />
    </div>
  );
}

export function FacturacionElectronica() {
  const [n, setN] = useState(0);
  const resumen = useDatos<Resumen>("/central/portal/ecf-resumen", [n]);
  const planes = useDatos<PlanEcf[]>("/central/portal/ecf-planes", [n]);
  const [tasa, setTasa] = useState("");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const r = resumen.datos;
  useEffect(() => { if (r) setTasa(r.tasaDop ? String(r.tasaDop) : ""); }, [r?.tasaDop]);
  const recargar = () => setN((x) => x + 1);

  const asignar = async (c: FilaCliente, planId: string | null, precio: number | null) => {
    setMsg(null);
    try { await api(`/central/portal/clientes/${c.clienteId}/ecf`, { metodo: "PUT", cuerpo: { planId, precioUsd: precio } }); recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const guardarTasa = async () => {
    setMsg(null);
    try { await api("/central/portal/ecf-tasa", { metodo: "PUT", cuerpo: { tasa: tasa.trim() ? Number(tasa) : null } }); setMsg({ t: "Tasa guardada.", tipo: "ok" }); recargar(); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const dop = (v: number) => (r?.tasaDop ? ` · RD$ ${num(Math.round(v * r.tasaDop))}` : "");
  const t = r?.totales;

  return (
    <>
      <Encabezado titulo="Facturación electrónica" descripcion="La facturación electrónica va incluida en el plan mensual o anual del cliente. Aquí defines su rango de comprobantes al mes, lo que te cuesta, qué parte del plan la cubre y cuánto usa. El cliente no configura nada; su sistema reporta el conteo solo.">
        <button className="boton" onClick={recargar}>Actualizar</button>
      </Encabezado>
      <Aviso texto={resumen.error || planes.error} />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {t && (
        <div className="tres-col" style={{ marginBottom: 12 }}>
          <Kpi titulo="Cubierto por los planes (mes)" valor={usd(t.ingresoUsd)} detalle={`${t.conPlan} cliente(s) · ${usd(t.ingresoUsd * 12)} al año${dop(t.ingresoUsd)}`} />
          <Kpi titulo="Costo del proveedor (mes)" valor={usd(t.costoUsd)} detalle={`${usd(t.costoUsd * 12)} al año${dop(t.costoUsd)}`} />
          <Kpi titulo="Margen sobre el costo (mes)" valor={usd(t.margenUsd)} tono={t.margenUsd >= 0 ? "ok" : "alerta"} detalle={`${usd(t.margenUsd * 12)} al año${dop(t.margenUsd)}`} />
        </div>
      )}
      {t && (t.excedidos > 0 || t.cerca > 0 || t.sinPlan > 0) && (
        <Aviso tipo="info" texto={[
          t.excedidos ? `${t.excedidos} cliente(s) pasado(s) de su rango` : "",
          t.cerca ? `${t.cerca} cerca del límite (80% o más)` : "",
          t.sinPlan ? `${t.sinPlan} emite(n) e-CF sin plan asignado` : "",
        ].filter(Boolean).join(" · ")} />
      )}

      <h2 className="titulo-seccion" style={{ marginTop: 18 }}>Clientes · {r?.mes ?? ""}</h2>
      <div className="ecf-grid">
        {(r?.clientes ?? []).map((c) => (
          <article key={c.clienteId} className={"cli-tarj ecf-" + c.estado}>
            <header className="cli-cab">
              <span className="cli-avatar" aria-hidden="true">{c.cliente.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}</span>
              <div className="cli-nombre"><b>{c.cliente}</b><span className="mono pequeno suave">/{c.slug}/</span></div>
              <span className={"pastilla " + ESTADO[c.estado].c}>{ESTADO[c.estado].t}</span>
            </header>
            <div className="cli-medidores" style={{ gridTemplateColumns: "1fr" }}>
              <div>
                <span className={c.estado === "excedido" || c.estado === "cerca" ? "texto-alerta" : "suave"}>
                  Este mes: {c.maxMes ? `${num(c.actual)} de ${num(c.maxMes)} (${c.pct}%)` : num(c.actual)} · mes anterior {num(c.anterior)}
                </span>
                <i><b className={c.estado === "excedido" || c.estado === "cerca" ? "excedido" : ""} style={{ width: `${Math.min(100, c.pct ?? 0)}%` }} /></i>
              </div>
            </div>
            <div className="ecf-campos">
              <label className="campo"><span>Rango</span>
                <select value={c.planId ?? ""} onChange={(e) => asignar(c, e.target.value || null, null)}>
                  <option value="">Sin facturación electrónica</option>
                  {(planes.datos ?? []).filter((p) => p.activo || p.id === c.planId).map((p) => <option key={p.id} value={p.id}>{p.nombre} · {usd(p.precioUsd)}</option>)}
                </select></label>
              {c.planId && <label className="campo"><span>Incluido (especial)</span>
                <input type="number" min={0} step={0.01} placeholder="del rango" defaultValue={c.precioEspecial ?? ""}
                  onBlur={(e) => { const v = e.target.value.trim() === "" ? null : Number(e.target.value); if (v !== c.precioEspecial) asignar(c, c.planId, v); }} /></label>}
            </div>
            <div className="ecf-pie">
              <span className="suave pequeno">Sobre el costo: <b>{c.planId ? usd(c.margenUsd) : "—"}</b></span>
              {c.sugerido && <span className="pequeno">{c.dosMesesExcedido ? "Dos meses seguidos pasado. " : ""}Sugerido: <b>{c.sugerido.nombre}</b>{" "}
                <button className="boton" onClick={() => asignar(c, c.sugerido!.id, null)}>Pasar</button></span>}
            </div>
          </article>
        ))}
        {r && !r.clientes.length && <p className="suave">Aún no hay clientes con licencia</p>}
      </div>
      <p className="suave pequeno">El conteo se actualiza cuando el sistema del cliente renueva su licencia (cada vez que se conecta al portal). Cuenta los e-CF enviados o aceptados, no los borradores.</p>

      <Planes planes={planes.datos ?? []} recargar={recargar} />

      <div className="panel">
        <h3 style={{ marginTop: 0 }}>Tasa del dólar</h3>
        <p className="suave pequeno">Solo sirve para mostrar los valores también en pesos.</p>
        <div className="fila-acciones" style={{ marginTop: 0 }}>
          <label className="campo" style={{ maxWidth: 200, margin: 0 }}><span>RD$ por US$ 1</span><input type="number" min={0} step={0.01} value={tasa} onChange={(e) => setTasa(e.target.value)} /></label>
          <button className="boton" onClick={guardarTasa}>Guardar tasa</button>
        </div>
      </div>
    </>
  );
}

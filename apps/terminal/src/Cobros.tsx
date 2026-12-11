import { useEffect, useRef, useState } from "react";
import { api, rd, type Ajustes } from "./api";
import type { PorCobrarResumen } from "./PorCobrar";

/**
 * Caja de la mueblería: no vende ni busca productos. La venta la arma el vendedor (administración o tableta) y la envía
 * «Por cobrar»; aquí solo se cobra lo enviado (o su inicial, si es a plazos) y se reciben las cuotas y abonos de los clientes.
 * Cuando la misma persona factura y cobra en una sola computadora, cobra desde la factura misma y no usa esta pantalla.
 */
interface ResultadoCxc {
  clienteId: string; nombre: string; documento: string | null; saldo: string;
  facturas: { ventaId: string; factura: number; documento: string | null; fecha: string; pendiente: string; coincide: boolean }[];
}
const hora = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const dia = (iso: string) => new Date(iso).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", year: "numeric" });

export function CobrosCaja({ ajustes, activo, onCobrarVenta, onAbono }: {
  ajustes: Ajustes;
  /** false mientras hay una ventana abierta encima (los atajos no aplican) */
  activo: boolean;
  onCobrarVenta: (ventaId: string) => void;
  onAbono: (cliente: { id: string; nombre: string }, ventaId: string | null) => void;
}) {
  const [lista, setLista] = useState<PorCobrarResumen[] | null>(null);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<ResultadoCxc[] | null>(null);
  const [msg, setMsg] = useState("");
  const buscar = useRef<HTMLInputElement>(null);

  // Lo enviado a cobrar (lo ven todas las cajas de la sucursal); se refresca cada 10 s y al cerrar cada ventana
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    const ver = () => api<PorCobrarResumen[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/por-cobrar`).then((l) => vivo && setLista(l)).catch(() => {});
    ver(); const t = setInterval(ver, 10000);
    return () => { vivo = false; clearInterval(t); };
  }, [ajustes, activo]);

  // Clientes con cuotas o facturas a crédito pendientes: por nombre, cédula/RNC o número de factura
  useEffect(() => {
    if (q.trim().length < 2) { setRes(null); return; }
    const t = setTimeout(() => {
      api<ResultadoCxc[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/cxc/buscar?q=${encodeURIComponent(q.trim())}`)
        .then((r) => { setRes(r); setMsg(""); }).catch((e) => setMsg((e as Error).message));
    }, 250);
    return () => clearTimeout(t);
  }, [q, ajustes]);

  // F2: buscar cliente · F12: cobrar la primera venta enviada
  useEffect(() => {
    if (!activo) return;
    buscar.current?.focus();
    const h = (e: KeyboardEvent) => {
      if (e.key === "F2") { e.preventDefault(); buscar.current?.focus(); buscar.current?.select(); }
      if (e.key === "F12" && lista?.length) { e.preventDefault(); onCobrarVenta(lista[0]!.id); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [activo, lista, onCobrarVenta]);

  return (
    <main className="cb-cuerpo">
      <section className="cb-panel" aria-label="Ventas por cobrar">
        <div className="cb-titulo">
          <h2>Por cobrar</h2>
          <span className="suave">Lo que envían los vendedores · <kbd>F12</kbd> cobra la primera</span>
        </div>
        {lista === null ? <p className="suave">Cargando…</p> : !lista.length ? (
          <div className="cb-vacio">
            <b>No hay ventas esperando cobro</b>
            <span className="suave">Cuando un vendedor envíe una factura a caja, aparece aquí sola.</span>
          </div>
        ) : (
          <div className="cb-lista">
            {lista.map((p) => (
              <button key={p.id} className="cb-fila" onClick={() => onCobrarVenta(p.id)}>
                <span className="cb-fila-texto">
                  <b>{p.cliente ?? "Consumidor final"}</b>
                  <small className="suave">#{p.numero} · {p.vendedor ?? "sin vendedor"} · {hora(p.creadaEn)} · {p.lineas} {p.lineas === 1 ? "artículo" : "artículos"}
                    {p.aPlazos ? " · a plazos" : ""}{p.deApartado ? " · de apartado" : ""}</small>
                </span>
                <span className="cb-fila-monto">
                  {p.aPlazos && p.inicial ? <><small className="suave">Inicial</small><b>{rd(p.inicial)}</b></> : <b>{rd(p.total)}</b>}
                </span>
                <span className="boton primario chico">Cobrar</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <section className="cb-panel" aria-label="Cuotas y abonos">
        <div className="cb-titulo">
          <h2>Cuotas y abonos</h2>
          <span className="suave"><kbd>F2</kbd> buscar cliente</span>
        </div>
        <label className="campo">
          <span>Cliente (nombre, cédula o RNC) o número de factura</span>
          <input ref={buscar} className="cb-buscar" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. Juan Pérez, 001-0000000-1 o 1024" autoComplete="off" />
        </label>
        {msg && <p className="error">{msg}</p>}
        {res && res.length === 0 && <p className="suave">Ningún cliente con cuotas o facturas pendientes coincide con «{q.trim()}».</p>}
        {!res && <p className="suave">Escriba al menos dos letras o números. Salen solo los clientes que deben.</p>}
        <div className="cb-lista">
          {res?.map((c) => (
            <div key={c.clienteId} className="cb-cliente">
              <div className="cb-cliente-cab">
                <span><b>{c.nombre}</b><small className="suave"> · {c.documento ?? "sin documento"}</small></span>
                <span className="cb-fila-monto"><small className="suave">Debe</small><b>{rd(c.saldo)}</b></span>
                <button className="boton primario chico" onClick={() => onAbono({ id: c.clienteId, nombre: c.nombre }, null)}>Abonar a la cuenta</button>
              </div>
              {c.facturas.slice(0, 5).map((f) => (
                <div key={f.ventaId} className={"cb-factura" + (f.coincide ? " coincide" : "")}>
                  <span>{f.documento ?? `Factura #${f.factura}`} · {dia(f.fecha)}</span>
                  <span>pendiente <b>{rd(f.pendiente)}</b></span>
                  <button className="boton chico" onClick={() => onAbono({ id: c.clienteId, nombre: c.nombre }, f.ventaId)}>Pagar esta</button>
                </div>
              ))}
              {c.facturas.length > 5 && <small className="suave">y {c.facturas.length - 5} factura(s) más: use «Abonar a la cuenta».</small>}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

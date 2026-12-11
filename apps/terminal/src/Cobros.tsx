import { useEffect, useRef, useState } from "react";
import { api, rd, type Ajustes } from "./api";
import type { ConfigCaja } from "./App";
import type { PagoContrato } from "./Caja";
import { imprimir } from "./imprimir";
import type { PorCobrarResumen } from "./PorCobrar";
import { HojaTicket } from "./Ticket";
import { Modal } from "./Venta";

/**
 * Caja de la mueblería: no vende ni busca productos. La venta la arma el vendedor (administración o tableta) y la envía
 * «Por cobrar»; aquí solo se cobra lo enviado (o su inicial, si es a plazos) y se reciben las cuotas y abonos de los clientes.
 * Cuando la misma persona factura y cobra en una sola computadora, cobra desde la factura misma y no usa esta pantalla.
 */
interface ContratoCaja {
  id: string; contrato: string; nombre: string; frecuencia: string; vencidas: number; vencido: string; mora: string; pendiente: string; diasAtraso: number;
  proxima: { numero: number; vence: string; monto: string } | null;
}
interface ResultadoCxc {
  clienteId: string; nombre: string; documento: string | null; saldo: string;
  facturas: { ventaId: string; factura: number; documento: string | null; fecha: string; pendiente: string; coincide: boolean }[];
  contratos?: ContratoCaja[];
}
const fechaCorta = (d: string) => new Date(d + "T12:00:00").toLocaleDateString("es-DO", { day: "numeric", month: "short" });
const hora = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const dia = (iso: string) => new Date(iso).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", year: "numeric" });

export function CobrosCaja({ ajustes, activo, onCobrarVenta, onAbono, onEstadoCuenta }: {
  ajustes: Ajustes;
  /** false mientras hay una ventana abierta encima (los atajos no aplican) */
  activo: boolean;
  onCobrarVenta: (ventaId: string) => void;
  onAbono: (cliente: { id: string; nombre: string }, ventaId: string | null, contrato?: PagoContrato) => void;
  onEstadoCuenta: (cliente: { id: string; nombre: string }) => void;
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
          <span>Cliente (nombre, cédula, RNC o teléfono), contrato o número de factura</span>
          <input ref={buscar} className="cb-buscar" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. Juan Pérez, 809-555-0101, CON-0012 o 1024" autoComplete="off" />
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
                <button className="boton chico" onClick={() => onAbono({ id: c.clienteId, nombre: c.nombre }, null)}>Abonar a la cuenta</button>
              </div>
              {(c.contratos ?? []).map((k) => {
                const atraso = Number(k.vencido) + Number(k.mora);
                const cli = { id: c.clienteId, nombre: c.nombre };
                return (
                  <div key={k.id} className={"cb-contrato" + (k.vencidas ? " atrasado" : "")}>
                    <span>
                      <b>{k.contrato}</b> <small className="suave">· {k.nombre}</small><br />
                      {k.vencidas
                        ? <small className="texto-alerta">{k.vencidas} {k.vencidas === 1 ? "cuota vencida" : "cuotas vencidas"} · {k.diasAtraso} días · {rd(k.vencido)}{Number(k.mora) > 0 ? ` + mora ${rd(k.mora)}` : ""}</small>
                        : <small className="suave">Al día{k.proxima ? ` · próxima: cuota ${k.proxima.numero}, vence ${fechaCorta(k.proxima.vence)}` : ""}</small>}
                    </span>
                    {k.vencidas > 0 && (
                      <button className="boton primario chico" onClick={() => onAbono(cli, null, { planId: k.id, codigo: k.contrato, monto: atraso.toFixed(2), mora: k.mora,
                        detalle: `${k.vencidas} ${k.vencidas === 1 ? "cuota vencida" : "cuotas vencidas"} (${rd(k.vencido)})` })}>Pagar atraso {rd(atraso)}</button>
                    )}
                    {!k.vencidas && k.proxima && (
                      <button className="boton primario chico" onClick={() => onAbono(cli, null, { planId: k.id, codigo: k.contrato, monto: k.proxima!.monto, mora: "0",
                        detalle: `cuota ${k.proxima!.numero}, vence ${fechaCorta(k.proxima!.vence)}` })}>Pagar cuota {rd(k.proxima.monto)}</button>
                    )}
                  </div>
                );
              })}
              {c.facturas.slice(0, 5).map((f) => (
                <div key={f.ventaId} className={"cb-factura" + (f.coincide ? " coincide" : "")}>
                  <span>{f.documento ?? `Factura #${f.factura}`} · {dia(f.fecha)}</span>
                  <span>pendiente <b>{rd(f.pendiente)}</b></span>
                  <button className="boton chico" onClick={() => onAbono({ id: c.clienteId, nombre: c.nombre }, f.ventaId)}>Pagar esta</button>
                </div>
              ))}
              {c.facturas.length > 5 && <small className="suave">y {c.facturas.length - 5} factura(s) más: use «Abonar a la cuenta».</small>}
              <button className="enlace" style={{ justifySelf: "start" }} onClick={() => onEstadoCuenta({ id: c.clienteId, nombre: c.nombre })}>Imprimir estado de cuenta</button>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

interface EstadoCuentaDatos {
  cliente: { nombre: string; documento: string | null; telefono: string | null; direccion: string | null; saldo: string };
  contratos: (ContratoCaja & { calendario: { numero: number; vence: string; monto: string; pagado: string; pendiente: string; estado: string; moraPorCobrar: string }[] })[];
  facturas: { factura: number; documento: string | null; fecha: string; cargo: string; pagado: string; pendiente: string }[];
  pagos: { fecha: string; monto: string; formaPago: string | null; factura: number | null }[];
  fecha: string;
}
const ESTADO_CUOTA: Record<string, string> = { PAGADA: "Pagada", PARCIAL: "Parcial", VENCIDA: "Vencida", PENDIENTE: "Pendiente" };
const fechaNum = (d: string) => d.split("-").reverse().join("/");

/** Estado de cuenta del cliente para entregárselo impreso (en el papel del formato de la empresa) */
export function EstadoCuenta({ ajustes, config, cliente, onCerrar }: { ajustes: Ajustes; config: ConfigCaja; cliente: { id: string; nombre: string }; onCerrar: () => void }) {
  const [d, setD] = useState<EstadoCuentaDatos | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api<EstadoCuentaDatos>(ajustes.servidor, `/cajas/${ajustes.cajaId}/clientes/${cliente.id}/estado-cuenta`).then(setD).catch((e) => setMsg((e as Error).message));
  }, [ajustes, cliente.id]);
  return (
    <Modal titulo={`Estado de cuenta · ${cliente.nombre}`} onCerrar={onCerrar}>
      {!d ? <p className={msg ? "error" : "suave"}>{msg || "Cargando…"}</p> : (
        <div className="ticket-en-modal">
          <HojaTicket config={config}>
            <div className="t-centro"><b className="t-grande">{config.empresa}</b><div>{config.sucursal}</div></div>
            <div className="t-linea" />
            <div className="t-centro"><b>ESTADO DE CUENTA</b><div>{new Date(d.fecha).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", dateStyle: "short", timeStyle: "short" })}</div></div>
            <div className="t-fila"><span>Cliente</span><span>{d.cliente.nombre}</span></div>
            {d.cliente.documento && <div className="t-fila"><span>Documento</span><span>{d.cliente.documento}</span></div>}
            {d.cliente.telefono && <div className="t-fila"><span>Teléfono</span><span>{d.cliente.telefono}</span></div>}
            <div className="t-fila t-total"><span>SALDO</span><span>{rd(d.cliente.saldo)}</span></div>
            {d.contratos.map((k) => (
              <div key={k.id}>
                <div className="t-linea" />
                <div className="t-centro"><b>CONTRATO {k.contrato}</b><div>{k.nombre}</div></div>
                {k.calendario.map((q) => (
                  <div key={q.numero} className="t-fila"><span>{q.numero}. {fechaNum(q.vence)} · {ESTADO_CUOTA[q.estado] ?? q.estado}</span>
                    <span>{q.estado === "PAGADA" ? rd(q.monto) : rd(q.pendiente)}{Number(q.moraPorCobrar) > 0 ? ` +${rd(q.moraPorCobrar)}` : ""}</span></div>
                ))}
                <div className="t-fila"><span>Pendiente del contrato</span><span>{rd(k.pendiente)}</span></div>
                {Number(k.mora) > 0 && <div className="t-fila"><span>Mora a la fecha</span><span>{rd(k.mora)}</span></div>}
              </div>
            ))}
            {d.facturas.length > 0 && (
              <>
                <div className="t-linea" />
                <div className="t-centro"><b>FACTURAS PENDIENTES</b></div>
                {d.facturas.map((f, i) => <div key={i} className="t-fila"><span>{f.documento ?? `#${f.factura}`} · {fechaNum(f.fecha)}</span><span>{rd(f.pendiente)}</span></div>)}
              </>
            )}
            {d.pagos.length > 0 && (
              <>
                <div className="t-linea" />
                <div className="t-centro"><b>ÚLTIMOS PAGOS</b></div>
                {d.pagos.map((p, i) => <div key={i} className="t-fila"><span>{fechaNum(p.fecha)}{p.factura ? ` · #${p.factura}` : ""}</span><span>{rd(p.monto)}</span></div>)}
              </>
            )}
            <div className="t-linea" />
            <div className="t-centro t-pie">Documento informativo · no es un recibo</div>
          </HojaTicket>
          <div className="dos-columnas acciones-ticket">
            <button className="boton primario" onClick={() => imprimir()}>Imprimir</button>
            <button className="boton" onClick={onCerrar}>Cerrar</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

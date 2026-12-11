import { useEffect, useRef, useState } from "react";
import { api, rd, type Ajustes } from "./api";
import type { ConfigCaja } from "./App";
import { ReciboImpreso, type PagoContrato, type Recibo } from "./Caja";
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
  const resumen = useResumenTurno(ajustes, activo);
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
      {resumen && (
        <div className="cb-resumen" aria-label="Lo cobrado en este turno">
          <span className="suave">En este turno</span>
          <span>Efectivo <b>{rd(resumen.porForma.EFECTIVO ?? "0")}</b></span>
          <span>Tarjeta <b>{rd(resumen.porForma.TARJETA ?? "0")}</b></span>
          <span>Transferencia <b>{rd(resumen.porForma.TRANSFERENCIA ?? "0")}</b></span>
          <span>Total <b>{rd(resumen.total)}</b></span>
          <span className="suave">{resumen.facturas} {resumen.facturas === 1 ? "factura" : "facturas"} · {resumen.abonos} {resumen.abonos === 1 ? "abono" : "abonos"}
            {resumen.entregas ? ` · ${resumen.entregas} ${resumen.entregas === 1 ? "entrega de cobrador" : "entregas de cobradores"}` : ""}</span>
        </div>
      )}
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

interface ResumenTurno { facturas: number; abonos: number; entregas: number; porForma: Record<string, string>; total: string }
/** Lo cobrado en el turno abierto (se refresca cada 20 s y al cerrar cada ventana) */
function useResumenTurno(ajustes: Ajustes, activo: boolean) {
  const [r, setR] = useState<ResumenTurno | null>(null);
  useEffect(() => {
    if (!activo) return;
    let vivo = true;
    const ver = () => api<ResumenTurno>(ajustes.servidor, `/cajas/${ajustes.cajaId}/turno/resumen`).then((x) => vivo && setR(x)).catch(() => {});
    ver(); const t = setInterval(ver, 20000);
    return () => { vivo = false; clearInterval(t); };
  }, [ajustes, activo]);
  return r;
}

interface FilaCobrador { cobradorId: string; cobrador: string; fecha: string; recibos: number; efectivo: string; otros: string; entregado: string; pendiente: string }
interface ReciboCobrador { id: string; recibo: string; cliente: string; monto: string; formaPago: string; referencia: string | null; fecha: string }
interface Entrega { id: string; cobrador: string; fecha: string; recibos: number; esperado: string; entregado: string; diferencia: string; nota: string | null; cajero: string; en: string }
const hoyCaja = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const soloMonto = (v: string) => v.replace(/[^\d.]/g, "");

/** Entrega de los cobradores de calle: lo cobrado según sus recibos, lo que traen en efectivo y el comprobante con firmas */
export function CobradoresCaja({ ajustes, config, usuarioId, onCerrar }: { ajustes: Ajustes; config: ConfigCaja; usuarioId: string; onCerrar: () => void }) {
  const [filas, setFilas] = useState<FilaCobrador[] | null>(null);
  const [elegido, setElegido] = useState<FilaCobrador | null>(null);
  const [recibos, setRecibos] = useState<ReciboCobrador[]>([]);
  const [monto, setMonto] = useState("");
  const [nota, setNota] = useState("");
  const [msg, setMsg] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [hecha, setHecha] = useState<Entrega | null>(null);
  useEffect(() => {
    api<FilaCobrador[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/cobradores`).then(setFilas).catch((e) => setMsg((e as Error).message));
  }, [ajustes]);
  const elegir = (f: FilaCobrador) => {
    setElegido(f); setMonto(Number(f.pendiente).toFixed(2)); setNota(""); setMsg(""); setRecibos([]);
    api<ReciboCobrador[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/cobradores/${f.cobradorId}/recibos?fecha=${f.fecha}`).then(setRecibos).catch(() => {});
  };
  const diferencia = elegido ? Math.round((Number(monto || 0) - Number(elegido.pendiente)) * 100) / 100 : 0;
  const recibir = async () => {
    if (!elegido) return;
    setEnviando(true); setMsg("");
    try {
      setHecha(await api<Entrega>(ajustes.servidor, `/cajas/${ajustes.cajaId}/cobradores/entregas`, {
        cuerpo: { usuarioId, cobradorId: elegido.cobradorId, fecha: elegido.fecha, monto: Number(monto).toFixed(2), ...(nota.trim() ? { nota: nota.trim() } : {}) } }));
    } catch (e) { setMsg((e as Error).message); } finally { setEnviando(false); }
  };

  if (hecha) {
    return (
      <Modal titulo="Entrega recibida" onCerrar={onCerrar}>
        <div className="ticket-en-modal">
          <HojaTicket config={config}>
            <div className="t-centro"><b className="t-grande">{config.empresa}</b><div>{config.sucursal} · {config.nombre}</div></div>
            <div className="t-linea" />
            <div className="t-centro"><b>ENTREGA DE COBRADOR</b></div>
            <div className="t-fila"><span>Fecha</span><span>{new Date(hecha.en).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", dateStyle: "short", timeStyle: "short" })}</span></div>
            <div className="t-fila"><span>Cobrador</span><span>{hecha.cobrador}</span></div>
            <div className="t-fila"><span>Cobros del día</span><span>{hecha.fecha.split("-").reverse().join("/")} · {hecha.recibos} recibos</span></div>
            <div className="t-linea" />
            <div className="t-fila"><span>Según recibos (efectivo)</span><span>{rd(hecha.esperado)}</span></div>
            <div className="t-fila t-total"><span>ENTREGADO</span><span>{rd(hecha.entregado)}</span></div>
            {Number(hecha.diferencia) !== 0 && <div className="t-fila"><span>{Number(hecha.diferencia) > 0 ? "Sobrante" : "Faltante"}</span><span>{rd(Math.abs(Number(hecha.diferencia)))}</span></div>}
            {hecha.nota && <div className="t-nota">Nota: {hecha.nota}</div>}
            <div className="t-fila"><span>Recibió</span><span>{hecha.cajero}</span></div>
            <div className="t-firma">Firma cobrador</div>
            <div className="t-firma">Firma cajero</div>
          </HojaTicket>
          <div className="dos-columnas acciones-ticket">
            <button className="boton primario" onClick={() => imprimir()}>Imprimir</button>
            <button className="boton" onClick={onCerrar}>Listo</button>
          </div>
        </div>
      </Modal>
    );
  }
  if (elegido) {
    return (
      <Modal titulo={`Entrega de ${elegido.cobrador}`} onCerrar={onCerrar} ancho>
        <p className="suave" style={{ marginTop: 0 }}>Cobros del {elegido.fecha.split("-").reverse().join("/")}: {elegido.recibos} recibos. Coteje los recibos que trae con esta lista.</p>
        <div className="tabla-contenedor" style={{ maxHeight: 260, overflowY: "auto" }}>
          <table className="tabla"><thead><tr><th>Recibo</th><th>Cliente</th><th>Forma</th><th className="der">Monto</th></tr></thead>
            <tbody>{recibos.map((r) => <tr key={r.id}><td>{r.recibo}</td><td>{r.cliente}</td><td>{r.formaPago[0] + r.formaPago.slice(1).toLowerCase()}{r.referencia ? ` · ${r.referencia}` : ""}</td><td className="der">{rd(r.monto)}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="cuadre-resumen">
          <div><span>Cobrado en efectivo</span><b>{rd(elegido.efectivo)}</b></div>
          <div><span>Otras formas (no se entregan)</span><b>{rd(elegido.otros)}</b></div>
          <div><span>Ya entregado</span><b>{rd(elegido.entregado)}</b></div>
          <div><span>Debe entregar</span><b>{rd(elegido.pendiente)}</b></div>
        </div>
        <label className="campo"><span>Efectivo que entrega</span>
          <input autoFocus className="entrada-media" inputMode="decimal" value={monto} onChange={(e) => setMonto(soloMonto(e.target.value))} /></label>
        {diferencia !== 0 && (
          <>
            <p className={diferencia < 0 ? "error" : ""}>{diferencia < 0 ? `Faltan ${rd(-diferencia)}` : `Sobran ${rd(diferencia)}`} según sus recibos.</p>
            <label className="campo"><span>Explicación (obligatoria si no cuadra)</span><input value={nota} maxLength={200} onChange={(e) => setNota(e.target.value)} placeholder="Ej. entrega el resto mañana" /></label>
          </>
        )}
        {msg && <p className="error">{msg}</p>}
        <div className="fila-acciones">
          <button className="boton" onClick={() => setElegido(null)}>← Cobradores</button>
          <span className="flex" />
          <button className="boton primario" disabled={enviando || !(Number(monto) > 0) || (diferencia !== 0 && !nota.trim())} onClick={recibir}>{enviando ? "Recibiendo…" : `Recibir ${rd(Number(monto || 0))}`}</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal titulo="Entrega de cobradores" onCerrar={onCerrar} ancho>
      <p className="suave" style={{ marginTop: 0 }}>El dinero que traen los cobradores de calle. Entra a la gaveta y al cuadre de este turno.</p>
      {msg && <p className="error">{msg}</p>}
      {filas === null ? <p className="suave">Cargando…</p> : !filas.length ? <p className="suave">Ningún cobrador tiene cobros de hoy ni entregas pendientes.</p> : (
        <div className="cb-lista">
          {filas.map((f) => (
            <button key={f.cobradorId + f.fecha} className="cb-fila" onClick={() => elegir(f)} disabled={Number(f.pendiente) <= 0}>
              <span className="cb-fila-texto"><b>{f.cobrador}</b>
                <small className="suave">{f.fecha === hoyCaja() ? "Hoy" : f.fecha.split("-").reverse().join("/")} · {f.recibos} recibos · efectivo {rd(f.efectivo)}{Number(f.entregado) > 0 ? ` · entregado ${rd(f.entregado)}` : ""}</small></span>
              <span className="cb-fila-monto"><small className="suave">Debe entregar</small><b>{rd(f.pendiente)}</b></span>
              <span className={"boton chico" + (Number(f.pendiente) > 0 ? " primario" : "")}>{Number(f.pendiente) > 0 ? "Recibir" : "Entregado"}</span>
            </button>
          ))}
        </div>
      )}
      <div className="fila-acciones"><span className="flex" /><button className="boton" onClick={onCerrar}>Cerrar</button></div>
    </Modal>
  );
}

interface ReciboLista { id: string; recibo: string; tipo: string; cliente: string; monto: string; formaPago: string; fecha: string; usuario: string }
/** Reimprimir cualquier recibo de pago de la sucursal: los de hoy, o buscar por cliente o número */
export function RecibosCaja({ ajustes, config, onCerrar }: { ajustes: Ajustes; config: ConfigCaja; onCerrar: () => void }) {
  const [q, setQ] = useState("");
  const [lista, setLista] = useState<ReciboLista[] | null>(null);
  const [ver, setVer] = useState<Recibo | null>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      api<ReciboLista[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/recibos${q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
        .then((l) => { setLista(l); setMsg(""); }).catch((e) => setMsg((e as Error).message));
    }, 250);
    return () => clearTimeout(t);
  }, [q, ajustes]);
  const abrir = async (id: string) => {
    try { setVer(await api<Recibo>(ajustes.servidor, `/cajas/${ajustes.cajaId}/recibos/${id}`)); } catch (e) { setMsg((e as Error).message); }
  };
  if (ver) {
    return (
      <Modal titulo={`Recibo ${ver.recibo}`} onCerrar={() => setVer(null)}>
        <ReciboImpreso r={ver} config={config} onCerrar={() => setVer(null)} />
      </Modal>
    );
  }
  return (
    <Modal titulo="Recibos de pago" onCerrar={onCerrar} ancho>
      <label className="campo"><span>Cliente, cédula o número de recibo (vacío: los de hoy)</span>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. Juan Pérez o REC-S01-000123" /></label>
      {msg && <p className="error">{msg}</p>}
      {lista && !lista.length && <p className="suave">{q.trim() ? "Ningún recibo coincide." : "Todavía no hay recibos hoy en esta sucursal."}</p>}
      {lista && lista.length > 0 && (
        <div className="tabla-contenedor" style={{ maxHeight: 380, overflowY: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Recibo</th><th>Fecha</th><th>Cliente</th><th>Hizo</th><th className="der">Monto</th><th /></tr></thead>
            <tbody>{lista.map((r) => (
              <tr key={r.id}><td>{r.recibo}{r.tipo === "INICIAL" ? " · inicial" : ""}</td><td>{hora(r.fecha)}</td><td>{r.cliente}</td><td>{r.usuario}</td>
                <td className="der">{rd(r.monto)}</td><td><button className="boton chico" onClick={() => abrir(r.id)}>Ver e imprimir</button></td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

interface ApartadoCaja { id: string; codigo: string; cliente: string; documento: string | null; telefono: string | null; total: string; pagado: string; saldo: string; vence: string; vencido: boolean; enCaja: boolean; conSeries: boolean; productos: string[] }

/** Apartados de la sucursal: recibir abonos y, cuando el cliente se lo lleva, pasarlo a «Por cobrar» para facturarlo */
export function ApartadosCaja({ ajustes, config, usuarioId, onFacturar, onCerrar }: {
  ajustes: Ajustes; config: ConfigCaja; usuarioId: string; onFacturar: (porCobrarId: string) => void; onCerrar: () => void;
}) {
  const [q, setQ] = useState("");
  const [lista, setLista] = useState<ApartadoCaja[] | null>(null);
  const [abono, setAbono] = useState<ApartadoCaja | null>(null);
  const [monto, setMonto] = useState("");
  const [forma, setForma] = useState<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA">("EFECTIVO");
  const [recibido, setRecibido] = useState("");
  const [referencia, setReferencia] = useState("");
  const [recibo, setRecibo] = useState<(Recibo & { completo?: boolean }) | null>(null);
  const [msg, setMsg] = useState("");
  const [enviando, setEnviando] = useState(false);
  const cargar = () => api<ApartadoCaja[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/apartados${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
    .then((l) => { setLista(l); setMsg(""); }).catch((e) => setMsg((e as Error).message));
  useEffect(() => { const t = setTimeout(cargar, 250); return () => clearTimeout(t); }, [q, ajustes]); // eslint-disable-line react-hooks/exhaustive-deps
  const facturar = async (a: ApartadoCaja) => {
    if (!confirm(`¿${a.cliente} se lleva lo apartado (${a.codigo})? Pasa a «Por cobrar» de contado${Number(a.saldo) > 0 ? ` y se cobran los ${rd(a.saldo)} que faltan` : ""}.`)) return;
    try {
      const r = await api<{ id: string }>(ajustes.servidor, `/cajas/${ajustes.cajaId}/apartados/${a.id}/facturar`, { cuerpo: { usuarioId } });
      onFacturar(r.id);
    } catch (e) { setMsg((e as Error).message); }
  };
  const valor = Number(monto) || 0;
  const cambio = forma === "EFECTIVO" && Number(recibido) > valor ? Number(recibido) - valor : 0;
  const abonar = async () => {
    if (!abono) return;
    setEnviando(true); setMsg("");
    try {
      setRecibo(await api(ajustes.servidor, `/cajas/${ajustes.cajaId}/apartados/${abono.id}/abonos`, {
        cuerpo: { usuarioId, monto: valor.toFixed(2), formaPago: forma, ...(referencia.trim() ? { referencia: referencia.trim() } : {}),
          ...(forma === "EFECTIVO" && recibido ? { recibido: Number(recibido).toFixed(2) } : {}) } }));
    } catch (e) { setMsg((e as Error).message); } finally { setEnviando(false); }
  };

  if (recibo && abono) {
    return (
      <Modal titulo="Recibo del apartado" onCerrar={onCerrar}>
        {Number(recibo.cambio) > 0 && <div className="resultado-cierre cuadrado">Cambio: {rd(recibo.cambio)}</div>}
        {recibo.completo && !abono.conSeries && (
          <div className="nota" style={{ marginBottom: 8 }}>El apartado quedó pagado. Si el cliente se lo lleva ahora:
            <button className="boton primario chico" style={{ marginLeft: 8 }} onClick={() => facturar({ ...abono, saldo: "0" })}>Pasar a facturar</button></div>
        )}
        <ReciboImpreso r={recibo} config={config} onCerrar={onCerrar} />
      </Modal>
    );
  }
  if (abono) {
    return (
      <Modal titulo={`Abono · ${abono.codigo} · ${abono.cliente}`} onCerrar={() => setAbono(null)}>
        <div className="cuadre-resumen">
          <div><span>Total</span><b>{rd(abono.total)}</b></div>
          <div><span>Abonado</span><b>{rd(abono.pagado)}</b></div>
          <div><span>Falta</span><b>{rd(abono.saldo)}</b></div>
          <div><span>Vence</span><b className={abono.vencido ? "negativo" : ""}>{abono.vence.split("-").reverse().join("/")}</b></div>
        </div>
        <div className="dos-columnas">
          <label className="campo"><span>Monto del abono</span><input autoFocus className="entrada-media" inputMode="decimal" value={monto} onChange={(e) => setMonto(soloMonto(e.target.value))} placeholder="0.00" /></label>
          <div className="campo"><span>&nbsp;</span><button className="boton" onClick={() => setMonto(Number(abono.saldo).toFixed(2))}>Lo que falta ({rd(abono.saldo)})</button></div>
        </div>
        <div className="chips-categoria">
          {(["EFECTIVO", "TARJETA", "TRANSFERENCIA"] as const).map((f) => <button key={f} className={"chip" + (forma === f ? " activo" : "")} onClick={() => setForma(f)}>{f[0] + f.slice(1).toLowerCase()}</button>)}
        </div>
        {forma === "EFECTIVO" && <label className="campo"><span>Recibido (para el cambio)</span><input className="entrada-media" inputMode="decimal" value={recibido} onChange={(e) => setRecibido(soloMonto(e.target.value))} placeholder={monto || "0.00"} /></label>}
        {forma !== "EFECTIVO" && <label className="campo"><span>{forma === "TARJETA" ? "Número de aprobación" : "Referencia de la transferencia"}</span><input value={referencia} onChange={(e) => setReferencia(e.target.value)} /></label>}
        {cambio > 0 && <p>Cambio: <b>{rd(cambio)}</b></p>}
        {valor > Number(abono.saldo) && <p className="error">El abono no puede pasar de lo que falta.</p>}
        {msg && <p className="error">{msg}</p>}
        <button className="boton cobrar" disabled={enviando || valor <= 0 || valor > Number(abono.saldo) || (forma === "EFECTIVO" && !!recibido && Number(recibido) < valor)} onClick={abonar}>
          {enviando ? "Cobrando…" : `Cobrar ${rd(valor)}`}</button>
        <button className="enlace" onClick={() => setAbono(null)}>← Apartados</button>
      </Modal>
    );
  }
  return (
    <Modal titulo="Apartados" onCerrar={onCerrar} ancho>
      <label className="campo"><span>Cliente, cédula, teléfono o número de apartado (vacío: todos los activos)</span>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. Ana Rodríguez o APA-0012" /></label>
      {msg && <p className="error">{msg}</p>}
      {lista && !lista.length && <p className="suave">No hay apartados activos{q.trim() ? " que coincidan" : " en esta sucursal"}.</p>}
      <div className="cb-lista" style={{ maxHeight: 440 }}>
        {lista?.map((a) => (
          <div key={a.id} className="cb-cliente">
            <div className="cb-cliente-cab">
              <span><b>{a.cliente}</b><small className="suave"> · {a.codigo}</small><br />
                <small className="suave">{a.productos.join(", ")}</small></span>
              <span className="cb-fila-monto"><small className="suave">Falta</small><b>{rd(a.saldo)}</b></span>
              <span className="fila-acciones" style={{ margin: 0 }}>
                {a.enCaja ? <small className="suave">Ya está en «Por cobrar»</small> : <>
                  {Number(a.saldo) > 0 && <button className="boton primario chico" onClick={() => { setAbono(a); setMonto(""); setRecibido(""); setReferencia(""); setForma("EFECTIVO"); setMsg(""); }}>Abonar</button>}
                  {a.conSeries
                    ? <small className="suave" title="Tiene productos con número de serie">Lo factura el vendedor</small>
                    : <button className="boton chico" onClick={() => facturar(a)}>Se lo lleva</button>}
                </>}
              </span>
            </div>
            <small className={a.vencido ? "texto-alerta" : "suave"}>Total {rd(a.total)} · abonado {rd(a.pagado)} · {a.vencido ? "venció" : "vence"} el {a.vence.split("-").reverse().join("/")}</small>
          </div>
        ))}
      </div>
    </Modal>
  );
}

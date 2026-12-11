import { useEffect, useState } from "react";
import { api, rd, type Ajustes } from "./api";
import type { ConfigCaja } from "./App";
import { Modal } from "./Venta";
import { PinSupervisor, type Aprobacion } from "./Operaciones";
import { imprimir } from "./imprimir";
import { HojaTicket } from "./Ticket";

/**
 * Dinero que entra o sale de la gaveta fuera de las ventas:
 *  - Retiro (para el banco o la oficina) y gasto (hielo, transporte…): con PIN del supervisor.
 *  - Sencillo: entra cambio a la gaveta.
 *  - Abono de un cliente a crédito (desde Cliente, F4).
 * Cada uno sale impreso con firmas.
 */
const fechaHora = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", hour12: false, dateStyle: "short", timeStyle: "short" });
const NOMBRE: Record<string, string> = { RETIRO: "Retiro", GASTO: "Gasto", DEPOSITO: "Entrada de sencillo", ABONO_CLIENTE: "Abono de cliente" };
const soloMonto = (v: string) => v.replace(/[^\d.]/g, "");

interface Movimiento {
  id: string; tipo: string; monto: string; formaPago: string; concepto: string; categoria: string | null; comprobante: string | null;
  beneficiario: string | null; creadoEn: string; usuario: string; autorizadoPor: string | null; cliente: string | null; caja: string; sucursal: string;
}

/* ---------- Pestaña "Entradas y salidas" del turno ---------- */
export function MovimientosCaja({ ajustes, config, soloSalidas = false }: { ajustes: Ajustes; config: ConfigCaja; /** Pantalla «Salida de efectivo»: solo retiros y gastos */ soloSalidas?: boolean }) {
  const [datos, setDatos] = useState<{ categorias: string[]; movimientos: Movimiento[] } | null>(null);
  const [nuevo, setNuevo] = useState<"RETIRO" | "GASTO" | "DEPOSITO" | null>(null);
  const [impreso, setImpreso] = useState<Movimiento | null>(null);
  const [msg, setMsg] = useState("");
  const cargar = () => api<typeof datos>(ajustes.servidor, `/cajas/${ajustes.cajaId}/movimientos`).then(setDatos).catch((e) => setMsg(e.message));
  useEffect(() => { cargar(); }, [ajustes]);

  if (impreso) return <Comprobante m={impreso} config={config} onCerrar={() => { setImpreso(null); cargar(); }} />;
  if (nuevo && datos) return <NuevoMovimiento ajustes={ajustes} tipo={nuevo} categorias={datos.categorias} onListo={(m) => { setNuevo(null); setImpreso(m); }} onVolver={() => setNuevo(null)} />;

  const total = (t: string) => (datos?.movimientos ?? []).filter((m) => m.tipo === t).reduce((a, m) => a + Number(m.monto), 0);
  return (
    <>
      <div className="botones-movimiento">
        <button className="boton grande-mov" onClick={() => setNuevo("RETIRO")}><b>Retiro</b><small>Sacar efectivo · con PIN</small></button>
        <button className="boton grande-mov" onClick={() => setNuevo("GASTO")}><b>Gasto</b><small>Pagar algo con la gaveta · con PIN</small></button>
        {!soloSalidas && <button className="boton grande-mov" onClick={() => setNuevo("DEPOSITO")}><b>Sencillo</b><small>Meter cambio a la gaveta</small></button>}
      </div>
      {msg && <p className="error">{msg}</p>}
      <div className="cuadre-resumen">
        <div><span>Retiros</span><b>{rd(total("RETIRO"))}</b></div>
        <div><span>Gastos</span><b>{rd(total("GASTO"))}</b></div>
        {!soloSalidas && <div><span>Sencillo</span><b>{rd(total("DEPOSITO"))}</b></div>}
        {!soloSalidas && <div><span>Abonos</span><b>{rd(total("ABONO_CLIENTE"))}</b></div>}
      </div>
      <table className="tabla-cuadre">
        <thead><tr><th>Hora</th><th>Tipo</th><th>Detalle</th><th>Aprobó</th><th className="der">Monto</th><th></th></tr></thead>
        <tbody>
          {(datos?.movimientos ?? []).filter((m) => !soloSalidas || m.tipo === "RETIRO" || m.tipo === "GASTO").map((m) => (
            <tr key={m.id}>
              <td>{fechaHora(m.creadoEn).split(" ").pop()}</td>
              <td>{NOMBRE[m.tipo] ?? m.tipo}</td>
              <td>{m.concepto}{m.categoria ? ` · ${m.categoria}` : ""}{m.formaPago !== "EFECTIVO" ? ` · ${m.formaPago.toLowerCase()}` : ""}</td>
              <td>{m.autorizadoPor ?? "—"}</td>
              <td className={"der " + (["RETIRO", "GASTO"].includes(m.tipo) ? "negativo" : "")}>{["RETIRO", "GASTO"].includes(m.tipo) ? "−" : ""}{rd(m.monto)}</td>
              <td><button className="enlace" onClick={() => setImpreso(m)}>Reimprimir</button></td>
            </tr>
          ))}
          {datos && !datos.movimientos.length && <tr><td colSpan={6} className="suave">{soloSalidas ? "Todavía no hay salidas de efectivo en este turno." : "Todavía no hay entradas ni salidas en este turno."}</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function NuevoMovimiento({ ajustes, tipo, categorias, onListo, onVolver }: {
  ajustes: Ajustes; tipo: "RETIRO" | "GASTO" | "DEPOSITO"; categorias: string[]; onListo: (m: Movimiento) => void; onVolver: () => void;
}) {
  const [monto, setMonto] = useState("");
  const [concepto, setConcepto] = useState(tipo === "RETIRO" ? "Depósito al banco" : tipo === "DEPOSITO" ? "Sencillo para la caja" : "");
  const [categoria, setCategoria] = useState("");
  const [comprobante, setComprobante] = useState("");
  const [beneficiario, setBeneficiario] = useState("");
  const [msg, setMsg] = useState("");
  const listo = Number(monto) > 0 && concepto.trim().length >= 3 && (tipo !== "GASTO" || categoria);

  const enviar = async (a?: Aprobacion) => {
    setMsg("");
    try {
      const m = await api<Movimiento>(ajustes.servidor, `/cajas/${ajustes.cajaId}/movimientos`, {
        cuerpo: {
          tipo, monto: Number(monto).toFixed(2), concepto, categoria: categoria || undefined,
          comprobante: comprobante || undefined, beneficiario: beneficiario || undefined, autorizacion: a?.token,
        },
      });
      onListo(m);
    } catch (e) { setMsg((e as Error).message); }
  };

  return (
    <div className="nuevo-movimiento">
      <h3>{NOMBRE[tipo]}</h3>
      <div className="dos-columnas">
        <label className="campo"><span>Monto</span>
          <input autoFocus className="entrada-media" inputMode="decimal" value={monto} onChange={(e) => setMonto(soloMonto(e.target.value))} placeholder="0.00" />
        </label>
        <label className="campo"><span>{tipo === "GASTO" ? "¿Qué se pagó?" : "Motivo"}</span>
          <input value={concepto} onChange={(e) => setConcepto(e.target.value)} placeholder={tipo === "GASTO" ? "Ej. funda de hielo" : ""} />
        </label>
      </div>
      {tipo === "GASTO" && (
        <>
          <div className="chips-categoria">
            {categorias.map((c) => <button key={c} className={"chip" + (categoria === c ? " activo" : "")} onClick={() => setCategoria(c)}>{c}</button>)}
          </div>
          <div className="dos-columnas">
            <label className="campo"><span>NCF de la factura (si trae)</span><input value={comprobante} onChange={(e) => setComprobante(e.target.value.toUpperCase())} placeholder="B0200000123" /></label>
            <label className="campo"><span>¿A quién se le pagó?</span><input value={beneficiario} onChange={(e) => setBeneficiario(e.target.value)} /></label>
          </div>
        </>
      )}
      {tipo === "RETIRO" && <label className="campo"><span>¿Quién se lleva el dinero?</span><input value={beneficiario} onChange={(e) => setBeneficiario(e.target.value)} /></label>}
      <p className="suave">Monto: <b>{rd(monto || 0)}</b></p>
      {msg && <p className="error">{msg}</p>}
      {tipo === "DEPOSITO"
        ? <button className="boton primario ancho" disabled={!listo} onClick={() => enviar()}>Registrar entrada</button>
        : listo
          ? <PinSupervisor ajustes={ajustes} permiso={tipo === "RETIRO" ? "caja.retiro" : "caja.gasto"} onAprobado={enviar} textoBoton={`Aprobar ${NOMBRE[tipo].toLowerCase()} de ${rd(monto)}`} />
          : <p className="suave">Complete {tipo === "GASTO" ? "el monto, qué se pagó y la categoría" : "el monto y el motivo"} para pedir la aprobación.</p>}
      <button className="enlace" onClick={onVolver}>← Volver</button>
    </div>
  );
}

/** Comprobante impreso del retiro / gasto / entrada (en el papel del formato), con firmas. */
function Comprobante({ m, config, onCerrar }: { m: Movimiento; config: ConfigCaja; onCerrar: () => void }) {
  useImprimirConEnter();
  return (
    <div className="ticket-en-modal">
      <HojaTicket config={config}>
        <div className="t-centro"><b className="t-grande">{config.empresa}</b><div>{m.sucursal} · {m.caja}</div></div>
        <div className="t-linea" />
        <div className="t-centro"><b>{(NOMBRE[m.tipo] ?? m.tipo).toUpperCase()} DE CAJA</b></div>
        <div className="t-fila"><span>Fecha</span><span>{fechaHora(m.creadoEn)}</span></div>
        <div className="t-fila"><span>No.</span><span>{m.id.slice(-8).toUpperCase()}</span></div>
        <div className="t-linea" />
        <div>{m.concepto}</div>
        {m.categoria && <div className="t-fila"><span>Categoría</span><span>{m.categoria}</span></div>}
        {m.comprobante && <div className="t-fila"><span>NCF</span><span>{m.comprobante}</span></div>}
        {m.beneficiario && <div className="t-fila"><span>{m.tipo === "GASTO" ? "Pagado a" : "Recibe"}</span><span>{m.beneficiario}</span></div>}
        <div className="t-fila t-total"><span>MONTO</span><span>{rd(m.monto)}</span></div>
        <div className="t-linea" />
        <div className="t-fila"><span>Cajero</span><span>{m.usuario}</span></div>
        {m.autorizadoPor && <div className="t-fila"><span>Aprobó</span><span>{m.autorizadoPor}</span></div>}
        <div className="t-firma">Firma cajero</div>
        {m.tipo !== "DEPOSITO" && <div className="t-firma">{m.tipo === "RETIRO" ? "Firma de quien recibe" : "Firma supervisor"}</div>}
      </HojaTicket>
      <div className="dos-columnas acciones-ticket">
        <button className="boton primario" onClick={() => imprimir()}>Imprimir (Enter)</button>
        <button className="boton" onClick={onCerrar}>Listo</button>
      </div>
    </div>
  );
}

function useImprimirConEnter() {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === "Enter" && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); imprimir(); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
}

/* ---------- Abono de un cliente a crédito ---------- */
interface Cuenta {
  id: string; nombre: string; saldo: string; limiteCredito?: string; diasCredito?: number; alDia?: string; vencido?: string; deudaDesde?: string | null;
  movimientos: { tipo: string; monto: string; fecha: string; factura: string | null; sucursal: string; formaPago: string | null }[];
  facturas: FacturaPendiente[];
}
interface FacturaPendiente { ventaId: string; factura: number; documento: string | null; sucursal: string; fecha: string; vence: string; cargo: string; pagado: string; pendiente: string }
export interface Recibo {
  recibo: string; cliente: { nombre: string; documento: string | null }; saldoAnterior: string; abono: string; saldoNuevo: string;
  formaPago: string; referencia: string | null; cambio: string; cajero: string; fecha: string;
  aplicaciones?: { ventaId: string | null; factura: number | null; documento: string | null; aplicado: string; pendiente: string | null }[];
  contrato?: string | null; mora?: string;
  /** reimpresión */
  copia?: boolean;
  /** abono a un apartado */
  concepto?: string;
  /** pago mixto: lo que se pagó con cada forma */
  pagos?: { formaPago: string; monto: string; referencia: string | null }[];
}

const cent = (v: string | number) => Math.round((Number(v) || 0) * 100);
const dinero = (c: number) => (c / 100).toFixed(2);
const tarjetaOk = (r: string) => /^[A-Za-z0-9-]{4,}$/.test(r.trim());

/**
 * Forma de pago de un abono en la caja: efectivo, tarjeta, transferencia o mixto (tarjeta y transferencia se escriben y el efectivo
 * cubre lo que falta). Devuelve los controles, el error (si lo hay), la devuelta y lo que se manda al servidor.
 */
export function useFormaPago(total: number) {
  const [forma, setForma] = useState<"EFECTIVO" | "TARJETA" | "TRANSFERENCIA" | "MIXTO">("EFECTIVO");
  const [recibido, setRecibido] = useState("");
  const [referencia, setReferencia] = useState("");
  const [tarjeta, setTarjeta] = useState("");
  const [refTarjeta, setRefTarjeta] = useState("");
  const [transferencia, setTransferencia] = useState("");
  const [refTransf, setRefTransf] = useState("");
  const totalC = cent(total);
  const otrosC = forma === "MIXTO" ? cent(tarjeta) + cent(transferencia) : 0;
  const efectivoC = forma === "MIXTO" ? Math.max(totalC - otrosC, 0) : forma === "EFECTIVO" ? totalC : 0;
  const cambioC = efectivoC > 0 && cent(recibido) > efectivoC ? cent(recibido) - efectivoC : 0;
  const error = forma === "MIXTO" && otrosC === 0 ? "Escriba lo que se paga con tarjeta o transferencia; el resto se cobra en efectivo."
    : forma === "MIXTO" && otrosC > totalC ? "Tarjeta y transferencia pasan del monto."
    : forma === "MIXTO" && otrosC === totalC && cent(tarjeta) > 0 && cent(transferencia) > 0 ? ""
    : forma === "MIXTO" && otrosC === totalC ? "Si se paga todo con una sola forma, elija esa forma en vez de mixto."
    : forma === "TARJETA" && !tarjetaOk(referencia) ? "Escriba el número de aprobación de la tarjeta."
    : forma === "MIXTO" && cent(tarjeta) > 0 && !tarjetaOk(refTarjeta) ? "Escriba el número de aprobación de la tarjeta."
    : efectivoC > 0 && recibido && cent(recibido) < efectivoC ? "El efectivo recibido es menor que lo que se paga en efectivo." : "";
  const cuerpo = () => {
    if (forma !== "MIXTO") return { formaPago: forma, ...(referencia.trim() ? { referencia: referencia.trim() } : {}), ...(forma === "EFECTIVO" && recibido ? { recibido: dinero(cent(recibido)) } : {}) };
    const pagos: { formaPago: string; monto: string; referencia?: string }[] = [];
    if (cent(tarjeta) > 0) pagos.push({ formaPago: "TARJETA", monto: dinero(cent(tarjeta)), ...(refTarjeta.trim() ? { referencia: refTarjeta.trim() } : {}) });
    if (cent(transferencia) > 0) pagos.push({ formaPago: "TRANSFERENCIA", monto: dinero(cent(transferencia)), ...(refTransf.trim() ? { referencia: refTransf.trim() } : {}) });
    if (efectivoC > 0) pagos.push({ formaPago: "EFECTIVO", monto: dinero(efectivoC) });
    return { formaPago: "MIXTO", pagos, ...(efectivoC > 0 && recibido ? { recibido: dinero(cent(recibido)) } : {}) };
  };
  const reiniciar = () => { setRecibido(""); setReferencia(""); setTarjeta(""); setRefTarjeta(""); setTransferencia(""); setRefTransf(""); };
  const controles = (
    <>
      <div className="chips-categoria">
        {([["EFECTIVO", "Efectivo"], ["TARJETA", "Tarjeta"], ["TRANSFERENCIA", "Transferencia"], ["MIXTO", "Mixto"]] as const).map(([f, t]) => (
          <button key={f} className={"chip" + (forma === f ? " activo" : "")} onClick={() => { setForma(f); reiniciar(); }}>{t}</button>
        ))}
      </div>
      {forma === "MIXTO" && (
        <>
          <div className="dos-columnas">
            <label className="campo"><span>Tarjeta</span><input className="entrada-media" inputMode="decimal" value={tarjeta} placeholder="0.00" onChange={(e) => setTarjeta(soloMonto(e.target.value))} /></label>
            <label className="campo"><span>Número de aprobación</span><input value={refTarjeta} maxLength={40} onChange={(e) => setRefTarjeta(e.target.value)} /></label>
          </div>
          <div className="dos-columnas">
            <label className="campo"><span>Transferencia</span><input className="entrada-media" inputMode="decimal" value={transferencia} placeholder="0.00" onChange={(e) => setTransferencia(soloMonto(e.target.value))} /></label>
            <label className="campo"><span>Referencia (opcional)</span><input value={refTransf} maxLength={40} onChange={(e) => setRefTransf(e.target.value)} /></label>
          </div>
          <p>Efectivo (lo que falta): <b>{rd(dinero(efectivoC))}</b></p>
        </>
      )}
      {efectivoC > 0 && <label className="campo"><span>Efectivo recibido (para la devuelta)</span>
        <input className="entrada-media" inputMode="decimal" value={recibido} onChange={(e) => setRecibido(soloMonto(e.target.value))} placeholder={dinero(efectivoC)} /></label>}
      {(forma === "TARJETA" || forma === "TRANSFERENCIA") && <label className="campo"><span>{forma === "TARJETA" ? "Número de aprobación" : "Referencia de la transferencia"}</span>
        <input value={referencia} maxLength={40} onChange={(e) => setReferencia(e.target.value)} /></label>}
      {cambioC > 0 && <p>Devuelta: <b>{rd(dinero(cambioC))}</b></p>}
    </>
  );
  return { controles, error, cuerpo, forma };
}

/** Pago a un contrato desde la caja de cobros: lo atrasado más la mora (que se carga en el mismo pago) o la próxima cuota */
export interface PagoContrato { planId: string; codigo: string; monto: string; mora: string; detalle: string }

export function AbonoCliente({ ajustes, config, cliente, ventaInicial, contrato, onVolver, onCerrar }: {
  ajustes: Ajustes; config?: ConfigCaja; cliente: { id: string; nombre: string }; ventaInicial?: string | null; contrato?: PagoContrato | null; onVolver: () => void; onCerrar: () => void;
}) {
  const [aplicar, setAplicar] = useState<"CUENTA" | "FACTURA">(ventaInicial ? "FACTURA" : "CUENTA");
  const [ventaId, setVentaId] = useState(ventaInicial ?? "");
  const [cuenta, setCuenta] = useState<Cuenta | null>(null);
  const [monto, setMonto] = useState(contrato ? Number(contrato.monto).toFixed(2) : "");
  const [recibo, setRecibo] = useState<Recibo | null>(null);
  const [msg, setMsg] = useState("");
  const [enviando, setEnviando] = useState(false);
  useEffect(() => {
    api<Cuenta>(ajustes.servidor, `/cajas/${ajustes.cajaId}/clientes/${cliente.id}/cuenta`).then((c) => {
      setCuenta(c);
      const f = c.facturas?.find((x) => x.ventaId === ventaInicial);
      if (f) setMonto(Number(f.pendiente).toFixed(2));
    }).catch((e) => setMsg(e.message));
  }, [cliente.id]);
  const facturas = cuenta?.facturas ?? [];
  const elegida = facturas.find((f) => f.ventaId === ventaId);
  // Al contrato: la mora aún no está en el saldo (se carga al cobrar), así que el tope la incluye
  const tope = contrato ? Number(cuenta?.saldo ?? 0) + Number(contrato.mora) : aplicar === "FACTURA" ? Number(elegida?.pendiente ?? 0) : Number(cuenta?.saldo ?? 0);

  const valor = Number(monto) || 0;
  const pago = useFormaPago(valor);
  const valido = valor > 0 && valor <= tope + 0.001 && (!!contrato || aplicar === "CUENTA" || !!elegida) && !pago.error;

  const cobrar = async () => {
    setEnviando(true); setMsg("");
    try {
      setRecibo(await api<Recibo>(ajustes.servidor, `/cajas/${ajustes.cajaId}/clientes/${cliente.id}/abonos`, {
        cuerpo: { monto: valor.toFixed(2), ...pago.cuerpo(),
          ...(contrato ? { modo: "CONTRATO", planId: contrato.planId, cargarMora: Number(contrato.mora) > 0 } : { modo: aplicar, ...(aplicar === "FACTURA" ? { ventaId } : {}) }) },
      }));
    } catch (e) { setMsg((e as Error).message); } finally { setEnviando(false); }
  };

  if (recibo) {
    return (
      <Modal titulo="Recibo de pago" onCerrar={onCerrar}>
        {Number(recibo.cambio) > 0 && <div className="resultado-cierre cuadrado">Cambio: {rd(recibo.cambio)}</div>}
        <ReciboImpreso r={recibo} config={config} onCerrar={onCerrar} />
      </Modal>
    );
  }
  return (
    <Modal titulo={`Pago · ${cliente.nombre}`} onCerrar={onCerrar}>
      {!cuenta ? <p className="suave">{msg || "Cargando la cuenta…"}</p> : (
        <>
          <div className="cuadre-resumen">
            <div><span>Debe</span><b>{rd(cuenta.saldo)}</b></div>
            <div><span>Vencido</span><b className={Number(cuenta.vencido) > 0 ? "negativo" : ""}>{rd(cuenta.vencido ?? 0)}</b></div>
            <div><span>Límite</span><b>{Number(cuenta.limiteCredito ?? 0) > 0 ? rd(cuenta.limiteCredito ?? 0) : "Sin límite"}</b></div>
            <div><span>Días de crédito</span><b>{cuenta.diasCredito ?? "—"}</b></div>
          </div>
          {cuenta.movimientos.length > 0 && (
            <table className="tabla-cuadre compacta">
              <tbody>
                {cuenta.movimientos.slice(0, 5).map((m, i) => (
                  <tr key={i}><td>{fechaHora(m.fecha).split(" ")[0].replace(",", "")}</td>
                    <td>{m.tipo === "CARGO" ? `Factura${m.factura ? ` #${m.factura}` : ""}` : m.tipo === "ABONO" ? "Abono" : "Ajuste"} · {m.sucursal}</td>
                    <td className={"der " + (Number(m.monto) < 0 ? "positivo" : "")}>{Number(m.monto) < 0 ? "−" + rd(-Number(m.monto)) : rd(m.monto)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {Number(cuenta.saldo) <= 0 ? <p className="suave">Este cliente no debe nada.</p> : (
            <>
              {contrato && (
                <div className="nota" style={{ margin: "8px 0" }}>
                  <b>Contrato {contrato.codigo}</b> · {contrato.detalle}
                  {Number(contrato.mora) > 0 && <div>Incluye mora de {rd(contrato.mora)}: se carga a la cuenta en este mismo pago.</div>}
                </div>
              )}
              {!contrato && facturas.length > 0 && (
                <>
                  <div className="chips-categoria">
                    <button className={"chip" + (aplicar === "CUENTA" ? " activo" : "")} onClick={() => setAplicar("CUENTA")}>A la cuenta (más antigua primero)</button>
                    <button className={"chip" + (aplicar === "FACTURA" ? " activo" : "")} onClick={() => setAplicar("FACTURA")}>A una factura</button>
                  </div>
                  <table className="tabla-cuadre compacta">
                    <thead><tr><th /><th>Factura</th><th>Fecha</th><th>Vence</th><th className="der">Debe</th></tr></thead>
                    <tbody>
                      {facturas.map((f) => (
                        <tr key={f.ventaId} className={aplicar === "FACTURA" && ventaId === f.ventaId ? "fila-activa" : ""}
                            onClick={() => { if (aplicar === "FACTURA") { setVentaId(f.ventaId); setMonto(Number(f.pendiente).toFixed(2)); } }} style={{ cursor: aplicar === "FACTURA" ? "pointer" : "default" }}>
                          <td>{aplicar === "FACTURA" && <input type="radio" readOnly checked={ventaId === f.ventaId} aria-label={`Elegir la factura ${f.documento ?? f.factura}`} />}</td>
                          <td>{f.documento ?? `#${f.factura}`}</td>
                          <td>{fechaHora(f.fecha).split(" ")[0].replace(",", "")}</td>
                          <td className={new Date(f.vence) < new Date() ? "negativo" : ""}>{fechaHora(f.vence).split(" ")[0].replace(",", "")}</td>
                          <td className="der">{rd(f.pendiente)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}
              <div className="dos-columnas">
                <label className="campo"><span>Monto del pago</span>
                  <input autoFocus className="entrada-media" inputMode="decimal" value={monto} onChange={(e) => setMonto(soloMonto(e.target.value))} placeholder="0.00" aria-label="Monto del abono" />
                </label>
                <div className="campo"><span>&nbsp;</span><button className="boton" onClick={() => setMonto(contrato ? Number(contrato.monto).toFixed(2) : tope.toFixed(2))}>{contrato ? `Lo indicado (${rd(contrato.monto)})` : aplicar === "FACTURA" ? `Paga la factura (${rd(tope)})` : `Paga todo (${rd(cuenta.saldo)})`}</button></div>
              </div>
              {pago.controles}
              {valor > 0 && pago.error && <p className="error">{pago.error}</p>}
              {valor > tope && <p className="error">{aplicar === "FACTURA" && !elegida ? "Elija la factura." : "El pago no puede ser mayor que lo que debe."}</p>}
              {msg && <p className="error">{msg}</p>}
              <button className="boton cobrar" disabled={!valido || enviando} onClick={cobrar}>{enviando ? "Cobrando…" : `Cobrar ${rd(valor)}`}</button>
            </>
          )}
          <button className="enlace" onClick={onVolver}>← Volver a clientes</button>
        </>
      )}
    </Modal>
  );
}

export function ReciboImpreso({ r, config, onCerrar }: { r: Recibo; config?: ConfigCaja; onCerrar: () => void }) {
  useImprimirConEnter();
  const empresa = config?.empresa ?? "";
  return (
    <>
      <HojaTicket config={config}>
        <div className="t-centro"><b className="t-grande">{empresa}</b></div>
        <div className="t-linea" />
        {r.copia && <div className="t-centro t-copia">*** COPIA ***</div>}
        <div className="t-centro"><b>RECIBO DE PAGO</b><div>No. {r.recibo}</div></div>
        <div className="t-fila"><span>Fecha</span><span>{fechaHora(r.fecha)}</span></div>
        <div className="t-fila"><span>Cliente</span><span>{r.cliente.nombre}</span></div>
        {r.cliente.documento && <div className="t-fila"><span>Documento</span><span>{r.cliente.documento}</span></div>}
        {r.concepto && <div className="t-fila"><span>Concepto</span><span>{r.concepto}</span></div>}
        {r.contrato && <div className="t-fila"><span>Contrato</span><span>{r.contrato}</span></div>}
        {Number(r.mora ?? 0) > 0 && <div className="t-fila"><span>Incluye mora</span><span>{rd(r.mora!)}</span></div>}
        <div className="t-linea" />
        {r.aplicaciones && r.aplicaciones.length > 0 && (
          <>
            <div className="t-centro"><b>FACTURAS AFECTADAS</b></div>
            {r.aplicaciones.map((a, i) => (
              <div key={i} className="t-fila"><span>{a.ventaId ? (a.documento ?? `Factura #${a.factura}`) : "A la cuenta"}{a.pendiente !== null && a.ventaId ? (Number(a.pendiente) > 0 ? ` (queda ${rd(a.pendiente)})` : " (saldada)") : ""}</span><span>{rd(a.aplicado)}</span></div>
            ))}
            <div className="t-linea" />
          </>
        )}
        <div className="t-fila"><span>Saldo anterior</span><span>{rd(r.saldoAnterior)}</span></div>
        <div className="t-fila t-total"><span>PAGO</span><span>{rd(r.abono)}</span></div>
        <div className="t-fila"><span>Saldo pendiente</span><span>{rd(r.saldoNuevo)}</span></div>
        <div className="t-linea" />
        {r.pagos?.length
          ? r.pagos.map((p, i) => <div key={i} className="t-fila"><span>{p.formaPago[0] + p.formaPago.slice(1).toLowerCase()}{p.referencia ? ` ${p.referencia}` : ""}</span><span>{rd(p.monto)}</span></div>)
          : <div className="t-fila"><span>Forma de pago</span><span>{r.formaPago[0] + r.formaPago.slice(1).toLowerCase()}{r.referencia ? ` ${r.referencia}` : ""}</span></div>}
        {Number(r.cambio) > 0 && <div className="t-fila"><span>Cambio</span><span>{rd(r.cambio)}</span></div>}
        <div className="t-fila"><span>Cajero</span><span>{r.cajero}</span></div>
        <div className="t-centro t-pie">Documento no fiscal · Gracias por su pago</div>
      </HojaTicket>
      <div className="dos-columnas acciones-ticket">
        <button className="boton primario" onClick={() => imprimir()}>Imprimir (Enter)</button>
        <button className="boton" onClick={onCerrar}>Listo</button>
      </div>
    </>
  );
}


/* ---------- Pago de factura: buscar por cliente o por número de factura ---------- */
interface ResultadoCxc { clienteId: string; nombre: string; documento: string | null; saldo: string; facturas: { ventaId: string; factura: number; documento: string | null; fecha: string; pendiente: string; coincide: boolean }[] }

export function PagoFactura({ ajustes, config, onCerrar }: { ajustes: Ajustes; config?: ConfigCaja; onCerrar: () => void }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<ResultadoCxc[] | null>(null);
  const [msg, setMsg] = useState("");
  const [elegido, setElegido] = useState<{ cliente: ResultadoCxc; ventaId: string | null } | null>(null);
  useEffect(() => {
    if (q.trim().length < 1) { setRes(null); return; }
    const t = setTimeout(() => {
      api<ResultadoCxc[]>(ajustes.servidor, `/cajas/${ajustes.cajaId}/cxc/buscar?q=${encodeURIComponent(q.trim())}`).then((r) => { setRes(r); setMsg(""); }).catch((e) => setMsg(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  if (elegido) {
    return <AbonoCliente ajustes={ajustes} config={config} cliente={{ id: elegido.cliente.clienteId, nombre: elegido.cliente.nombre }} ventaInicial={elegido.ventaId}
      onVolver={() => setElegido(null)} onCerrar={onCerrar} />;
  }
  return (
    <Modal titulo="Pago de factura" onCerrar={onCerrar} ancho>
      <label className="campo"><span>Cliente (nombre, RNC o cédula) o número de factura / comprobante</span>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ej. Juan Pérez, 131-12345-6, 1234 o E310000000001" /></label>
      {msg && <p className="error">{msg}</p>}
      {res && res.length === 0 && <p className="suave">No hay clientes con facturas a crédito pendientes que coincidan.</p>}
      {res?.map((c) => (
        <div key={c.clienteId} className="panel" style={{ marginTop: 8 }}>
          <div className="fila-acciones" style={{ marginTop: 0 }}>
            <div><b>{c.nombre}</b><div className="suave pequeno">{c.documento ?? "Sin documento"} · debe {rd(c.saldo)} · {c.facturas.length} factura(s) pendiente(s)</div></div>
            <span className="flex" />
            <button className="boton primario chico" onClick={() => setElegido({ cliente: c, ventaId: null })}>Cobrar a la cuenta</button>
          </div>
          {c.facturas.slice(0, 6).map((f) => (
            <div key={f.ventaId} className="fila-acciones" style={{ marginTop: 4 }}>
              <span className={f.coincide ? "texto-ok" : ""}>{f.documento ?? `#${f.factura}`} · {fechaHora(f.fecha).split(" ")[0].replace(",", "")} · debe <b>{rd(f.pendiente)}</b></span>
              <span className="flex" />
              <button className="boton chico" onClick={() => setElegido({ cliente: c, ventaId: f.ventaId })}>Pagar esta factura</button>
            </div>
          ))}
          {c.facturas.length > 6 && <p className="suave pequeno">y {c.facturas.length - 6} más…</p>}
        </div>
      ))}
    </Modal>
  );
}

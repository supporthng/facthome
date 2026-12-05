import { SelectorComprobante, ClienteFiscalRapido, requiereDocumento, tieneDocumentoFiscal, type TipoComprobante } from "./Comprobante";
import { useEffect, useMemo, useRef, useState } from "react";
import { Decimal } from "decimal.js";
import type { Cupon } from "@facthome/compartido";
import { api, rd, ErrorApi, type Ajustes } from "./api";
import { uuidv7 } from "@facthome/compartido";
import { useConexion, venderSinServidor } from "./contingencia";
import type { Usuario } from "./App";
import type { Cliente } from "./Venta";
import { Modal } from "./Venta";
import { PinSupervisor, type Aprobacion } from "./Operaciones";

import type { VentaRegistrada } from "./Ticket";
export type ResultadoVenta = VentaRegistrada;

const BILLETES = [100, 200, 500, 1000, 2000];

/**
 * Cobro con pago mixto. El efectivo cubre lo que no se pague con otros medios;
 * el cambio se calcula sobre lo recibido. Enter confirma.
 */
/** Lo que la caja ya calculó con su catálogo: con esto imprime si no hay servidor. */
export interface CobroLocal {
  lineas: VentaRegistrada["lineas"];
  totales: { subtotal: string; descuento: string; itbis: string; total: string };
  turnoId: string;
  hayDescuentos: boolean;
}

export type MetodoPago = "EFECTIVO" | "TARJETA" | "TRANSFERENCIA" | "CREDITO" | "MIXTO";

export function Cobro({ ajustes, usuario, cliente, cupon, total: totalVenta, propinaLegal, propinaPct = 10, items, aprobacionDescuento, motivoDescuento, local, onCerrar, onVendido, permitirSin = false, conVales = false, alFallar, metodo = "EFECTIVO", notas, tipo, onTipo, onCliente, onBuscarCliente, onMetodo, pedirClienteAlAbrir = true }: {
  ajustes: Ajustes; usuario: Usuario; cliente: Cliente | null; cupon: Cupon | null; total: string;
  /** Propina legal sugerida (10 % del consumo sin ITBIS) para cuentas de restaurante, bar o discoteca; el cliente puede no aceptarla */
  propinaLegal?: string;
  /** Porcentaje que se muestra junto a la propina legal */
  propinaPct?: number;
  items: { presentacionId: string; cantidad: string; descuentoManual?: string; precioVariable?: string; precioNuevo?: string }[];
  aprobacionDescuento?: string; motivoDescuento?: string;
  local?: CobroLocal;
  onCerrar: () => void; onVendido: (r: ResultadoVenta, opciones?: { sinImprimir: boolean }) => void;
  /** «Sin comprobante» solo si está activado en Seguridad */
  permitirSin?: boolean;
  /** Se llama si el cobro falla (p. ej. para refrescar ofertas con tope) */
  alFallar?: () => void;
  /** Forma de pago elegida en la pantalla de venta (la ventana abre lista para esa forma) */
  metodo?: MetodoPago;
  /** Observaciones de la venta */
  notas?: string;
  /** La venta lleva entradas con vale de consumo: no se hace sin servidor (el vale se crea en el servidor) */
  conVales?: boolean;
  /** Tipo de comprobante (se elige en la pantalla de venta o aquí) */
  tipo: TipoComprobante; onTipo: (t: TipoComprobante) => void;
  /** Un cliente elegido o creado aquí mismo (RNC con consulta a la DGII) */
  onCliente: (c: Cliente) => void;
  /** Abrir la búsqueda completa de clientes y volver al cobro */
  onBuscarCliente: () => void;
  /** Recuerda la forma de pago elegida (se pierde al salir a buscar el cliente) */
  onMetodo?: (m: MetodoPago) => void;
  /** Abrir sola la búsqueda de clientes al entrar al cobro si el e-CF/NCF lo exige. Falso si el cajero ya la cerró sin elegir (si no, no se podría cerrar). */
  pedirClienteAlAbrir?: boolean;
}) {
  const [conPropina, setConPropina] = useState(true);
  const propina = propinaLegal && conPropina && Number(propinaLegal) > 0 ? new Decimal(propinaLegal) : new Decimal(0);
  /** Lo que paga el cliente: el total de la factura más la propina (si la acepta) */
  const total = new Decimal(totalVenta).plus(propina).toFixed(2);
  const [tarjeta, setTarjeta] = useState(metodo === "TARJETA" ? total : "");
  const [forma, setForma] = useState<MetodoPago>(metodo);
  const [refTarjeta, setRefTarjeta] = useState("");
  /** Otras tarjetas del mismo cobro (cada persona paga con la suya): monto y voucher de cada una */
  const [masTarjetas, setMasTarjetas] = useState<{ monto: string; ref: string }[]>([]);
  const [transferencia, setTransferencia] = useState(metodo === "TRANSFERENCIA" ? total : "");
  const [credito, setCredito] = useState(metodo === "CREDITO" ? total : "");
  /** Aprobación para vender a crédito: propia (si el cajero tiene el permiso) o de un supervisor con su PIN */
  const [aprobCredito, setAprobCredito] = useState<Aprobacion | null>(null);
  const [recibido, setRecibido] = useState("");
  const tipoFactura = tipo;
  /** La venta se emite y se transmite igual; solo se omite el ticket al terminar */
  const [sinImprimir, setSinImprimir] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [msg, setMsg] = useState("");
  // Farmacias: si hay un medicamento controlado o con receta, el servidor lo pide y aquí se anotan los datos de la receta
  const [pideReceta, setPideReceta] = useState(false);
  const [receta, setReceta] = useState({ paciente: "", medico: "", exequatur: "", fechaReceta: "" });
  // Mismo id si se reintenta: el servidor no duplica la venta
  const [ventaId] = useState(() => uuidv7());
  const conexion = useConexion();
  const sinServidor = !conexion.enLinea;

  const n = (v: string) => new Decimal(v || 0);
  const elegirForma = (f: MetodoPago) => {
    setForma(f); setRecibido(""); onMetodo?.(f);
    if (f === "CREDITO") { setCredito(total); setTarjeta(""); setTransferencia(""); if (!cliente) onBuscarCliente(); return; }
    if (f !== "MIXTO" && f !== "TARJETA") setMasTarjetas([]);
    if (f === "EFECTIVO") { setTarjeta(""); setTransferencia(""); setCredito(""); }
    if (f === "TARJETA") { setMasTarjetas([]); setTarjeta(total); setTransferencia(""); setCredito(""); }
    if (f === "TRANSFERENCIA") { setTransferencia(total); setTarjeta(""); setCredito(""); }
    // Mixto empieza limpio: un monto de otra forma (p. ej. el crédito, que sin cliente ni se ve) no debe quedar escondido sumando
    if (f === "MIXTO") { setTarjeta(""); setTransferencia(""); setCredito(""); }
  };
  const tarjetasTotal = masTarjetas.reduce((a, t) => a.plus(n(t.monto)), n(tarjeta));
  const otros = tarjetasTotal.plus(n(transferencia)).plus(n(credito));
  const refValida = (r: string) => /^[A-Za-z0-9-]{4,}$/.test(r.trim());
  const agregarTarjeta = () => {
    // Con "Tarjeta" el primer monto era el total: se libera para repartirlo entre las tarjetas
    if (forma === "TARJETA") { setForma("MIXTO"); onMetodo?.("MIXTO"); setTarjeta(""); }
    setMasTarjetas((t) => [...t, { monto: "", ref: "" }]);
  };
  const cambiarTarjeta = (i: number, c: Partial<{ monto: string; ref: string }>) => setMasTarjetas((t) => t.map((x, j) => (j === i ? { ...x, ...c } : x)));
  const efectivo = Decimal.max(new Decimal(total).minus(otros), 0);
  const cambio = recibido ? n(recibido).minus(efectivo) : new Decimal(0);
  // Límite 0 = sin límite de crédito
  const sinLimiteCredito = !!cliente && n(cliente.limiteCredito).lte(0);
  const disponibleCredito = cliente ? n(cliente.limiteCredito).minus(cliente.saldo) : new Decimal(0);

  const motivoNoContingencia = cupon ? "Sin servidor no se aplican cupones: quite el cupón" :
    local?.hayDescuentos ? "Sin servidor no se aplican descuentos: quítelos" :
    n(credito).gt(0) ? "Sin servidor no se vende a crédito" :
    tipoFactura !== "E32" ? "Sin servidor solo se permite factura electrónica de consumo E32" :
    propina.gt(0) ? "Sin servidor no se cobra propina legal: quítela" :
    conVales ? "Sin servidor no se venden entradas con vale de consumo (el vale se crea en el servidor)" : "";
  const error = useMemo(() => {
    if (sinServidor && motivoNoContingencia) return motivoNoContingencia;
    if (otros.gt(total)) return "Los pagos superan el total";
    if (n(tarjeta).gt(0) && !refValida(refTarjeta)) return "Escriba el número de aprobación del voucher de la tarjeta";
    if (masTarjetas.some((t) => n(t.monto).gt(0) && !refValida(t.ref))) return "Escriba el número de aprobación del voucher de cada tarjeta";
    if (masTarjetas.some((t) => n(t.monto).lte(0))) return "Escriba el monto de cada tarjeta o quite la que sobra";
    if (efectivo.gt(0) && recibido && cambio.lt(0)) return "El efectivo recibido no alcanza";
    if (n(credito).gt(0) && !cliente) return "Para vender a crédito seleccione un cliente (F4)";
    if (n(credito).gt(0) && !aprobCredito) return "La venta a crédito necesita la aprobación de un supervisor";
    if (!sinLimiteCredito && n(credito).gt(disponibleCredito)) return `Crédito disponible: ${rd(disponibleCredito.toFixed(2))}`;
    if (!sinServidor && requiereDocumento(tipoFactura) && !tieneDocumentoFiscal(cliente)) return "El e-CF y el NCF requieren cliente con RNC o cédula y nombre";
    return "";
  }, [masTarjetas, otros, efectivo, recibido, cambio, credito, cliente, sinLimiteCredito, aprobCredito, tipoFactura, total, tarjeta, refTarjeta, sinServidor, motivoNoContingencia]);
  // e-CF y NCF exigen cliente: si falta, se abre sola la ventana de clientes (al elegirlos y al abrir el cobro)
  const pedirCliente = () => { if (!sinServidor && requiereDocumento(tipoFactura) && !tieneDocumentoFiscal(cliente)) onBuscarCliente(); };
  const pidioCliente = useRef(false);
  useEffect(() => { if (pidioCliente.current) return; pidioCliente.current = true; if (pedirClienteAlAbrir) pedirCliente(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const elegirTipo = (t: TipoComprobante) => { onTipo(t); if (t !== "SIN" && !sinServidor && !tieneDocumentoFiscal(cliente)) onBuscarCliente(); };

  const cobrar = async () => {
    if (error || enviando) return;
    setEnviando(true);
    setMsg("");
    const pagos = [
      ...(n(tarjeta).gt(0) ? [{ formaPago: "TARJETA", monto: n(tarjeta).toFixed(2), referencia: refTarjeta || undefined }] : []),
      ...masTarjetas.filter((t) => n(t.monto).gt(0)).map((t) => ({ formaPago: "TARJETA", monto: n(t.monto).toFixed(2), referencia: t.ref })),
      ...(n(transferencia).gt(0) ? [{ formaPago: "TRANSFERENCIA", monto: n(transferencia).toFixed(2) }] : []),
      ...(n(credito).gt(0) ? [{ formaPago: "CREDITO", monto: n(credito).toFixed(2) }] : []),
      ...(efectivo.gt(0) ? [{ formaPago: "EFECTIVO", monto: efectivo.toFixed(2), recibido: (recibido ? n(recibido) : efectivo).toFixed(2) }] : []),
    ];
    // Sin servidor: la venta se guarda en la caja con un e-NCF de reserva
    const contingencia = async () => {
      if (!local) throw new Error("No hay conexión con el servidor de la sucursal");
      const cambioTotal = pagos.reduce((a, p) => a.plus(p.recibido ? n(p.recibido).minus(p.monto) : 0), new Decimal(0));
      const ticket = await venderSinServidor(ajustes, {
        ventaId, usuarioOriginal: usuario.id, turnoId: local.turnoId,
        items: items.map((i) => ({ presentacionId: i.presentacionId, cantidad: i.cantidad, precioVariable: i.precioVariable })),
        pagos, clienteId: cliente?.id, total, notas: notas || undefined,
        ticket: {
          notas: notas || null,
          id: ventaId, tipoDocumento: "E32", ...local.totales, cambio: cambioTotal.toFixed(2), cupon: null, lineas: local.lineas,
          pagos, cliente: cliente ? { nombre: cliente.nombre, documento: cliente.documento } : null,
        },
      });
      onVendido(ticket, { sinImprimir });
    };
    try {
      if (sinServidor) return await contingencia();
      const r = await api<ResultadoVenta>(ajustes.servidor, `/cajas/${ajustes.cajaId}/ventas`, {
        cuerpo: {
          ventaId, usuarioId: usuario.id, clienteId: cliente?.id, cuponCodigo: cupon?.codigo,
          tipoDocumento: tipoFactura, items, pagos, propinaLegal: propina.gt(0) ? propina.toFixed(2) : undefined,
          autorizacionDescuento: aprobacionDescuento, autorizacionCredito: n(credito).gt(0) ? aprobCredito?.token : undefined, motivoDescuento, notas: notas || undefined,
          receta: pideReceta ? { paciente: receta.paciente.trim(), medico: receta.medico.trim(), exequatur: receta.exequatur.trim() || undefined, fechaReceta: receta.fechaReceta || undefined } : undefined,
        },
      });
      onVendido({ ...r, cliente: cliente ? { nombre: cliente.nombre, documento: cliente.documento } : null }, { sinImprimir });
    } catch (e) {
      // Se cayó el servidor justo al cobrar: si se puede, se guarda en la caja
      if (e instanceof ErrorApi && e.estado === 0 && !motivoNoContingencia && local) {
        try { await contingencia(); return; } catch (e2) { setMsg((e2 as Error).message); setEnviando(false); return; }
      }
      const m = (e as Error).message;
      // Si otra caja vendió las últimas unidades en oferta, el total cambió: se recalcula
      if (alFallar && /no coinciden con el total/.test(m)) {
        alFallar();
        setMsg("Otra caja vendió las últimas unidades en oferta y el total cambió. Revise el nuevo total y cobre de nuevo.");
      } else if (/^RECETA:/.test(m)) {
        setPideReceta(true);
        setMsg(m.replace(/^RECETA:\s*/, ""));
      } else setMsg(m);
      setEnviando(false);
    }
  };

  const campo = (etiqueta: string, valor: string, set: (v: string) => void, extra?: React.ReactNode) => (
    <label className="campo fila-campo">
      <span>{etiqueta}</span>
      <input inputMode="decimal" value={valor} placeholder="0.00"
        onChange={(e) => set(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => e.key === "Enter" && cobrar()} />
      {extra}
    </label>
  );

  return (
    <Modal titulo="Cobrar" onCerrar={onCerrar}>
      {sinServidor && (
        <div className="aviso-cobro-contingencia">
          <b>Sin conexión con el servidor.</b> La venta se guarda en esta caja y la factura sale como
          <b> consumo (E32) en contingencia</b>. Solo efectivo, tarjeta o transferencia.
        </div>
      )}
      <div className="cobro2">
        {propinaLegal && Number(propinaLegal) > 0 && (
          <label className="campo" style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={conPropina} style={{ width: "auto" }}
              onChange={(e) => { setConPropina(e.target.checked); setTarjeta(""); setTransferencia(""); setCredito(""); setRecibido(""); setForma("EFECTIVO"); onMetodo?.("EFECTIVO"); }} />
            <span>Propina legal {propinaPct} %: <b>{rd(propinaLegal)}</b> <span className="suave">(factura {rd(totalVenta)} + propina)</span></span>
          </label>
        )}
        <div className="cobro-total"><span>Total a pagar</span><b>{rd(total)}</b></div>
        <div className="cobro2-grid">
          <div className={"cobro2-col" + (forma === "MIXTO" ? " mixto" : "")}>
            <div className="formas" role="radiogroup" aria-label="Forma de pago">
              {(["EFECTIVO", "TARJETA", "TRANSFERENCIA", "CREDITO", "MIXTO"] as MetodoPago[]).map((f) => (
                <button key={f} role="radio" aria-checked={forma === f} className={"forma" + (forma === f ? " activo" : "")} onClick={() => elegirForma(f)}>
                  {f === "EFECTIVO" ? "Efectivo" : f === "TARJETA" ? "Tarjeta" : f === "TRANSFERENCIA" ? "Transferencia" : f === "CREDITO" ? "Crédito" : "Mixto"}
                </button>
              ))}
            </div>
            {(forma === "EFECTIVO" || forma === "MIXTO") && (
              <div className="cobro2-bloque">
                <label className="campo">
                  <span>Efectivo recibido {efectivo.gt(0) && (forma !== "MIXTO" || otros.gt(0)) && <em>· a cobrar {rd(efectivo.toFixed(2))}</em>}</span>
                  <input autoFocus className="entrada-grande" inputMode="decimal" value={recibido} placeholder={forma === "MIXTO" && otros.lte(0) ? "0.00" : efectivo.toFixed(2)}
                    onChange={(e) => setRecibido(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => e.key === "Enter" && cobrar()} />
                </label>
                <div className="billetes">
                  <button className="boton fantasma chico" onClick={() => setRecibido(efectivo.toFixed(2))}>Exacto</button>
                  {BILLETES.filter((x) => x >= efectivo.toNumber()).slice(0, 4).map((x) => (
                    <button key={x} className="boton fantasma chico" onClick={() => setRecibido(String(x))}>{rd(x)}</button>
                  ))}
                </div>
                {recibido && cambio.gte(0) && <div className="cambio-grande">Cambio: {rd(cambio.toFixed(2))}</div>}
              </div>
            )}
            {forma === "CREDITO" && (
              <div className="cobro2-bloque">
                {cliente
                  ? <p style={{ margin: 0 }}><b>{cliente.nombre}</b><br /><span className="suave">{sinLimiteCredito ? "Crédito sin límite" : `Crédito disponible ${rd(disponibleCredito.toFixed(2))}`} · debe {rd(cliente.saldo)}</span><br /><span className="suave">Plazo: {cliente.diasCredito ?? 30} días · vence el {new Date(Date.now() + (cliente.diasCredito ?? 30) * 86400000).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" })}</span></p>
                  : <p className="error" style={{ margin: 0 }}>Elija el cliente al que se le vende a crédito.</p>}
                <div className="cobro-total" style={{ margin: "8px 0" }}><span>A crédito</span><b>{rd(total)}</b></div>
                <button className="boton fantasma chico" onClick={onBuscarCliente}>{cliente ? "Cambiar cliente" : "Buscar cliente"}</button>
              </div>
            )}
            {n(credito).gt(0) && cliente && (
              aprobCredito
                ? <p className="suave" style={{ margin: "4px 0" }}>Venta a crédito autorizada por <b>{aprobCredito.supervisor}</b>.</p>
                : <div className="cobro2-bloque">
                    <PinSupervisor ajustes={ajustes} permiso="venta.credito" automatico textoBoton="Aprobar venta a crédito" onAprobado={setAprobCredito} />
                  </div>
            )}
            {(forma === "TARJETA" || forma === "MIXTO") && (
              <div className="cobro2-bloque">
                {forma === "MIXTO" && campo("Tarjeta", tarjeta, setTarjeta)}
                {forma === "MIXTO"
                  ? <label className="campo fila-campo"><span>Núm. de aprobación</span><input className={"entrada-grande ref" + (n(tarjeta).gt(0) && refTarjeta.trim().length < 4 ? " requerido" : "")} placeholder="Núm. de aprobación del voucher" aria-label="Número de aprobación del voucher"
                  value={refTarjeta} onChange={(e) => setRefTarjeta(e.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase())} onKeyDown={(e) => e.key === "Enter" && cobrar()} /></label>
                  : <input autoFocus={forma === "TARJETA"} className={"entrada-grande ref" + (n(tarjeta).gt(0) && refTarjeta.trim().length < 4 ? " requerido" : "")} placeholder="Núm. de aprobación del voucher" aria-label="Número de aprobación del voucher"
                  value={refTarjeta} onChange={(e) => setRefTarjeta(e.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase())} onKeyDown={(e) => e.key === "Enter" && cobrar()} />}
              </div>
            )}
            {(forma === "TARJETA" || forma === "MIXTO") && (
              <div className="cobro2-bloque">
                {masTarjetas.map((t, i) => (
                  <div key={i} className="fila-campo" style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr auto", gap: 8, alignItems: "end", marginBottom: 8 }}>
                    <label className="campo"><span>Tarjeta {i + 2}</span>
                      <input inputMode="decimal" value={t.monto} placeholder={Decimal.max(new Decimal(total).minus(otros), 0).toFixed(2)} aria-label={`Monto de la tarjeta ${i + 2}`}
                        onChange={(e) => cambiarTarjeta(i, { monto: e.target.value.replace(/[^\d.]/g, "") })} />
                    </label>
                    <label className="campo"><span>Núm. de aprobación</span>
                      <input className={"ref" + (n(t.monto).gt(0) && !refValida(t.ref) ? " requerido" : "")} value={t.ref} aria-label={`Número de aprobación de la tarjeta ${i + 2}`}
                        onChange={(e) => cambiarTarjeta(i, { ref: e.target.value.replace(/[^A-Za-z0-9-]/g, "").toUpperCase() })} />
                    </label>
                    <span style={{ display: "flex", gap: 4 }}>
                      <button className="boton fantasma chico" title="Poner lo que falta por pagar" onClick={() => cambiarTarjeta(i, { monto: Decimal.max(new Decimal(total).minus(otros.minus(n(t.monto))), 0).toFixed(2) })}>Resto</button>
                      <button className="boton fantasma chico" aria-label={`Quitar tarjeta ${i + 2}`} onClick={() => setMasTarjetas((x) => x.filter((_, j) => j !== i))}>×</button>
                    </span>
                  </div>
                ))}
                <button className="boton fantasma chico" onClick={agregarTarjeta}>+ Otra tarjeta</button>
                {masTarjetas.length > 0 && <p className="suave" style={{ margin: "6px 0 0" }}>Tarjetas: {rd(tarjetasTotal.toFixed(2))} · falta {rd(Decimal.max(new Decimal(total).minus(otros), 0).toFixed(2))}</p>}
              </div>
            )}
            {forma === "MIXTO" && (
              <div className="cobro2-bloque">
                {campo("Transferencia", transferencia, setTransferencia)}
                {cliente && campo(sinLimiteCredito ? "Crédito (sin límite)" : `Crédito (disp. ${rd(disponibleCredito.toFixed(2))})`, credito, setCredito)}
              </div>
            )}
            {forma === "TRANSFERENCIA" && <p className="suave">Se cobra el total por transferencia.</p>}
          </div>
          <div className="cobro2-col">
            <div className="cobro-seccion">
              <span className="cobro-etiqueta">Comprobante</span>
              <SelectorComprobante tipo={tipoFactura} onTipo={elegirTipo} soloConsumo={sinServidor} compacto permitirSin={permitirSin} />
              <label className="cobro-sin-imprimir" style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6, cursor: "pointer" }} title="El comprobante se emite y se envía igual; solo no sale el ticket">
                <input type="checkbox" checked={sinImprimir} onChange={(e) => setSinImprimir(e.target.checked)} /> No imprimir
              </label>
            </div>
            <div className="cobro-seccion">
              <span className="cobro-etiqueta">Cliente</span>
              <div className="cobro-cliente">
                <span>{cliente ? <><b>{cliente.nombre}</b>{cliente.documento && <> · {cliente.documento}</>}</> : <b>CLIENTE GENERICO</b>}</span>
                {!sinServidor && <button className="boton chico" onClick={onBuscarCliente}>{cliente ? "Cambiar" : "Buscar / crear"}</button>}
              </div>
              {!sinServidor && requiereDocumento(tipoFactura) && !tieneDocumentoFiscal(cliente) && (
                <ClienteFiscalRapido ajustes={ajustes} usuario={usuario} onCliente={onCliente} onManual={onBuscarCliente} />
              )}
            </div>
          </div>
        </div>
      </div>

      {pideReceta && (
        <div className="cobro-seccion" style={{ marginTop: 8 }}>
          <span className="cobro-etiqueta">Receta</span>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }}>
            <label className="campo"><span>Paciente</span><input value={receta.paciente} onChange={(e) => setReceta({ ...receta, paciente: e.target.value })} /></label>
            <label className="campo"><span>Médico</span><input value={receta.medico} onChange={(e) => setReceta({ ...receta, medico: e.target.value })} /></label>
            <label className="campo"><span>Exequátur (opcional)</span><input value={receta.exequatur} onChange={(e) => setReceta({ ...receta, exequatur: e.target.value })} /></label>
            <label className="campo"><span>Fecha de la receta</span><input type="date" value={receta.fechaReceta} onChange={(e) => setReceta({ ...receta, fechaReceta: e.target.value })} /></label>
          </div>
        </div>
      )}
      {(error || msg) && <p className="error">{error || msg}</p>}
      <button className="boton cobrar" disabled={!!error || enviando} onClick={cobrar}>
        {enviando ? "Registrando…" : "Confirmar cobro (Enter)"}
      </button>
    </Modal>
  );
}

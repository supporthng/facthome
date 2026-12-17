import { useFuncionSeguridad } from "../seguridad";
import { esModoLite } from "../modoLite";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, puede, rd, sesionActual } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";
import { EstadoSolicitud } from "./SolicitudCredito";
import { BuscadorLinea } from "./Compras";
import { MiTurno, type MiTurnoCaja } from "./MiTurno";

/**
 * Nueva factura desde la administración: se factura contra una caja con el turno abierto (ahí entra el dinero),
 * con los precios e ITBIS del servidor, igual que en la caja.
 */
interface CajaAbierta { cajaId: string; caja: string; tipo?: string; sucursalId: string; sucursal: string; cajero: string | null; abiertoEn: string }
export interface ClienteB { id: string; nombre: string; documento: string | null; tipoDocumento?: string | null; telefono?: string | null; correo?: string | null; direccion?: string | null; nivel?: number | null; limiteCredito?: string; diasCredito?: number; saldo?: string }
interface Cotizacion {
  /** la venta viene de una cotización: si sigue vigente, estos productos van al precio cotizado */
  cotizacion?: { numero: string; vigente: boolean; presentaciones: string[] };
  /** líneas que pasan del precio mínimo o del descuento máximo del producto */
  bajoMinimo?: string[]; puedeAutorizarMinimo?: boolean;
  subtotal: string; descuento: string; itbis: string; total: string;
  /** cuánto hay de cada producto en la sucursal que cobra (null = servicio o sin control de existencia) */
  existencias?: Record<string, string | null>;
  /** lista de precios con que se está vendiendo (la del cliente o la predeterminada) */
  listaPrecio?: { nombre: string; nivel: number | null } | null;
  lineas: { presentacionId: string; descripcion: string; cantidad: string; precio: string | null; tasaItbis?: string; incluyeItbis?: boolean; bruto?: string; descuento?: string; descuentoGeneral?: string; itbis?: string; total: string }[];
}
interface LineaF { clave: string; presentacionId: string; nombre: string; cantidad: string; descuento: string; /** precio libre (vacío = el de lista) */ precio: string; /** el producto pide número de serie por unidad */ usaSeries?: boolean; /** series escritas (una por unidad; separadas por coma, espacio o renglón) */ series: string; /** vendedor de la línea (vacío = quien arma la factura) */ vendedorId: string;
  /** producto de precio libre dentro de un rango (flete, armado…): el precio se escribe en la línea y es obligatorio */ precioVar?: { min: string | null; max: string | null };
  /** la línea es un cargo de la factura */ cargo?: "FLETE" | "ARMADO";
  /** pieza de exhibición o con detalle: se cobra a su precio especial */ exhibicion?: { id: string; precio: string; nota: string | null; condicion: string } }
interface PrevPlazos { plan: { nombre: string; cuotas: number; frecuencia: string; interesPct: string }; total: string; /** lo que se paga hoy */ inicial: string; contado: string; inicialFinanciado: string; financiado: string; interes: string; totalAPagar: string; cuotaMonto: string; excepciones: string[]; puedeAprobar: boolean }
interface PagoF { id: string; forma: (typeof FORMAS)[number][0]; monto: string; recibido: string; referencia: string }

const TIPOS: { id: string; nombre: string; fiscal: boolean; pideCliente: boolean }[] = [
  { id: "E32", nombre: "Factura de consumo electrónica (e-CF)", fiscal: true, pideCliente: false },
  { id: "E31", nombre: "Factura de crédito fiscal electrónica (e-CF)", fiscal: true, pideCliente: true },
  { id: "B02", nombre: "Factura de consumo (NCF serie B)", fiscal: true, pideCliente: false },
  { id: "B01", nombre: "Factura de crédito fiscal (NCF serie B)", fiscal: true, pideCliente: true },
  { id: "B14", nombre: "Régimen especial (NCF B14)", fiscal: true, pideCliente: true },
  { id: "B15", nombre: "Gubernamental (NCF B15)", fiscal: true, pideCliente: true },
  { id: "SIN", nombre: "Interna, sin comprobante fiscal", fiscal: false, pideCliente: false },
];
const FORMAS = [["EFECTIVO", "Efectivo"], ["TARJETA", "Tarjeta"], ["TRANSFERENCIA", "Transferencia"], ["CREDITO", "A crédito (cuenta por cobrar)"], ["OTRO", "Otro"]] as const;
const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const seriesDe = (l: { series: string }) => l.series.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
const limpiar = (v: string) => v.replace(/[^\d.]/g, "");

/** `soloEnviar`: pantalla del vendedor (terminal de ventas): arma la venta y la envía a una caja; no cobra ni emite comprobantes. */
/** Factura que se copia para hacer otra igual (Duplicar): cliente, tipo, notas y líneas; los precios se vuelven a calcular con los de hoy. */
export interface BaseDuplicada {
  tipo: string; notas: string | null; cliente: ClienteB | null;
  lineas: { presentacionId: string; nombre: string; cantidad: string; descuento: string; /** precio escrito (precio libre o de un cargo) */ precio?: string; vendedorId?: string; cargo?: "FLETE" | "ARMADO" }[];
  /** Borrador: el descuento general y el vendedor de la factura tal como se dejaron */
  descuentoGeneral?: { valor: string; pct: boolean }; vendedorId?: string;
  /** Viene de una cotización: mientras esté vigente, sus productos se cobran al precio cotizado */
  cotizacionId?: string;
  /** Entrega a domicilio que se había pedido (borrador o venta recuperada) */
  entrega?: EntregaF;
}

/** `borradorId`: la venta se abrió desde un borrador; al facturarla o enviarla a caja, el borrador se borra. */
type PropsVenta = { onCerrar: () => void; onCreada: (id: string) => void; soloEnviar?: boolean; duplicarDe?: BaseDuplicada; borradorId?: string };

/**
 * Venta recuperada: la venta en curso se guarda sola en esta computadora mientras se arma (por usuario). Si la pantalla se cierra
 * o se va la luz sin terminarla, al volver a abrir la venta se ofrece recuperarla. Se olvida al facturarla, enviarla o cancelarla.
 */
const claveRecuperar = (soloEnviar: boolean) => { try { return `facthome.venta.${sesionActual().usuarioId}.${soloEnviar ? "vender" : "facturar"}`; } catch { return null; } };
const leerRecuperable = (soloEnviar: boolean): { en: number; datos: BaseDuplicada } | null => {
  const k = claveRecuperar(soloEnviar);
  if (!k) return null;
  try {
    const v = JSON.parse(localStorage.getItem(k) ?? "null") as { en: number; datos: BaseDuplicada } | null;
    if (!v?.datos?.lineas?.length || Date.now() - v.en > 3 * 86400e3) return null; // más de 3 días: ya no se ofrece
    return v;
  } catch { return null; }
};
const guardarRecuperable = (soloEnviar: boolean, datos: BaseDuplicada) => {
  const k = claveRecuperar(soloEnviar);
  try { if (k) localStorage.setItem(k, JSON.stringify({ en: Date.now(), datos })); } catch { /* sin almacenamiento: no se ofrece recuperar */ }
};
const olvidarRecuperable = (soloEnviar: boolean) => { const k = claveRecuperar(soloEnviar); try { if (k) localStorage.removeItem(k); } catch { /* nada */ } };

export function NuevaFactura(props: PropsVenta) {
  const nueva = !props.duplicarDe && !props.borradorId;
  const [pendiente, setPendiente] = useState(() => (nueva ? leerRecuperable(!!props.soloEnviar) : null));
  const [recuperada, setRecuperada] = useState<BaseDuplicada | null>(null);
  return (
    <>
      {pendiente && (
        <div className="aviso-linea info nv-recuperar">
          <span><b>Hay una venta sin terminar</b> de {new Date(pendiente.en).toLocaleString("es-DO", { weekday: "short", hour: "numeric", minute: "2-digit" })}:
            {" "}{pendiente.datos.cliente?.nombre ?? "sin cliente"} · {pendiente.datos.lineas.length} {pendiente.datos.lineas.length === 1 ? "producto" : "productos"}.</span>
          <span className="fila-acciones" style={{ margin: 0 }}>
            <button className="boton primario chico" onClick={() => { setRecuperada(pendiente.datos); setPendiente(null); }}>Recuperarla</button>
            <button className="boton chico" onClick={() => { olvidarRecuperable(!!props.soloEnviar); setPendiente(null); }}>Descartar</button>
          </span>
        </div>
      )}
      <PantallaVenta key={recuperada ? "recuperada" : "nueva"} {...props} duplicarDe={recuperada ?? props.duplicarDe} recuperada={!!recuperada} />
    </>
  );
}

function PantallaVenta({ onCerrar, onCreada, soloEnviar = false, duplicarDe, borradorId, recuperada = false }: PropsVenta & { recuperada?: boolean }) {
  const base = soloEnviar ? "/central/ventas" : "/central/facturas";
  // «Sin comprobante» solo si un administrador lo activó en Sistema › Seguridad
  const { habilitada: sinComprobante } = useFuncionSeguridad("venta_sin_comprobante");
  const { productos } = useCatalogo();
  // La pantalla de facturar hace las dos cosas: cobra aquí (con el turno de caja de quien factura, o la caja de facturación)
  // y envía a caja (la ve cualquier caja de la sucursal). La pantalla del vendedor (soloEnviar) solo envía.
  const miTurno = useDatos<{ modo: boolean; cajas: MiTurnoCaja[] }>(soloEnviar ? null : "/central/mi-turno");
  const cajasTodas = useDatos<CajaAbierta[]>(`${base}/cajas-abiertas`);
  const cajas = { ...cajasTodas, datos: soloEnviar ? (cajasTodas.datos?.filter((c) => c.tipo !== "FACTURACION") ?? null) : cajasTodas.datos };
  const esMia = (id: string) => !!miTurno.datos?.cajas.some((m) => m.cajaId === id && m.turno?.esMio);
  const [cajaId, setCajaId] = useState("");
  const [aPlazos, setAPlazos] = useState(false);
  /** Condición de la venta: contado, a crédito (cuenta por cobrar) o financiamiento (plan de cuotas con inicial) */
  const [condicion, setCondicion] = useState<"CONTADO" | "CREDITO" | "FINANCIAMIENTO">("CONTADO");
  const [pestana, setPestana] = useState<"descuentos" | "financiamiento" | "entrega" | "notas">("descuentos");
  // Entrega a domicilio: al facturar queda programada en Entregas (el chofer se asigna allá)
  const [entrega, setEntrega] = useState<EntregaF | null>(duplicarDe?.entrega ?? null);
  const [cobrando, setCobrando] = useState(false);
  const [abriendoTurno, setAbriendoTurno] = useState(false);
  const [inicial, setInicial] = useState("");
  // La inicial se escribe en monto o en % de lo que se financia (en % el monto se recalcula si cambia la venta)
  const [inicialEnPct, setInicialEnPct] = useState(false);
  const [inicialPct, setInicialPct] = useState("");
  const [cliente, setCliente] = useState<ClienteB | null>(duplicarDe?.cliente ?? null);
  const [busca, setBusca] = useState("");
  const [encontrados, setEncontrados] = useState<ClienteB[]>([]);
  /** Si lo escrito es un RNC o una cédula que no está entre los clientes: el nombre según el padrón de la DGII */
  const [dgii, setDgii] = useState<{ numero: string; nombre: string | null; cargado: boolean } | null>(null);
  const [nuevoCliente, setNuevoCliente] = useState<{ nombre: string; documento: string } | null>(null);
  const [tipo, setTipo] = useState(duplicarDe && TIPOS.some((x) => x.id === duplicarDe.tipo) ? duplicarDe.tipo : "E32");
  // FactHome Lite: la venta en una sola pantalla y el comprobante sale solo según el cliente (con RNC, crédito fiscal)
  const lite = esModoLite();
  /** Dónde se completa algo: en la venta normal, la pestaña; en Lite todo está a la vista */
  const donde = (pestana: string) => (lite ? "" : ` (pestaña ${pestana})`);
  const rncCliente = !!cliente && (cliente.tipoDocumento === "RNC" || (cliente.documento ?? "").replace(/\D/g, "").length === 9);
  useEffect(() => {
    if (!lite) return;
    const serieB = tipo.startsWith("B");
    setTipo(serieB ? (rncCliente ? "B01" : "B02") : (rncCliente ? "E31" : "E32"));
  }, [lite, rncCliente]); // eslint-disable-line react-hooks/exhaustive-deps
  const [lineas, setLineas] = useState<LineaF[]>(() => (duplicarDe?.lineas ?? []).map((l) => ({ clave: crypto.randomUUID(), presentacionId: l.presentacionId, nombre: l.nombre, cantidad: String(Number(l.cantidad)), descuento: Number(l.descuento) > 0 ? String(Number(l.descuento)) : "", precio: l.precio ?? "", usaSeries: false, series: "", vendedorId: l.vendedorId ?? "", ...(l.cargo ? { cargo: l.cargo } : {}) })));
  const [cot, setCot] = useState<Cotizacion | null>(null);
  const [errCot, setErrCot] = useState("");
  const [pagos, setPagos] = useState<PagoF[]>([{ id: crypto.randomUUID(), forma: "EFECTIVO", monto: "", recibido: "", referencia: "" }]);
  const [motivo, setMotivo] = useState("");
  /** Descuento de toda la factura: en RD$ o en % de lo que queda después de los descuentos de cada línea; se reparte entre las líneas */
  const [descGen, setDescGen] = useState(duplicarDe?.descuentoGeneral?.valor ?? "");
  const [descGenPct, setDescGenPct] = useState(!!duplicarDe?.descuentoGeneral?.pct);
  const puedeDescuento = puede("venta.descuento");
  const puedeLibre = puede("venta.precio_libre");
  const [motivoPrecio, setMotivoPrecio] = useState("");
  /** «cobrar» = se emite aquí mismo; «enviar» = se manda a una caja y allí se cobra (el comprobante sale al cobrar) */
  const [modo, setModo] = useState<"cobrar" | "enviar">(soloEnviar ? "enviar" : "cobrar");
  const [enviada, setEnviada] = useState("");
  const [notas, setNotas] = useState(duplicarDe?.notas ?? "");
  // Al elegir el cliente, la entrega toma su dirección y teléfono si todavía están en blanco
  useEffect(() => {
    if (!cliente) return;
    setEntrega((e) => e && { ...e, direccion: e.direccion || cliente.direccion || "", telefono: e.telefono || cliente.telefono || "" });
  }, [cliente?.id]);
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  const ventaId = useRef(crypto.randomUUID()); // si se reintenta por un corte de red, no se duplica la factura
  const buscarRef = useRef<HTMLInputElement>(null);
  const clienteRef = useRef<HTMLInputElement>(null);
  const cantRefs = useRef(new Map<string, HTMLInputElement>());
  const [foco, setFoco] = useState<string | null>(null);
  // Vendedor: el de la factura se pone en cada línea nueva; una línea puede llevar otro (dos vendedores en la misma venta)
  const vendedores = useDatos<{ id: string; nombre: string }[]>(`${base}/vendedores`);
  const [vendedor, setVendedor] = useState(duplicarDe?.vendedorId ?? "");
  useEffect(() => {
    if (vendedor || !vendedores.datos?.length) return;
    const yo = sesionActual().usuarioId;
    const v = vendedores.datos.some((x) => x.id === yo) ? yo : "";
    if (!v) return;
    setVendedor(v);
    setLineas((ls) => ls.map((l) => (l.vendedorId ? l : { ...l, vendedorId: v })));
  }, [vendedores.datos]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Cambia el vendedor de la factura y el de las líneas que tenían el anterior (las que se cambiaron a mano se respetan) */
  const cambiarVendedor = (v: string) => {
    setLineas((ls) => ls.map((l) => (l.vendedorId === vendedor || !l.vendedorId ? { ...l, vendedorId: v } : l)));
    setVendedor(v);
  };
  const variosVendedores = (vendedores.datos?.length ?? 0) > 1;
  // Cargos de la factura (flete, armado): servicios que la empresa eligió en Datos de la empresa; se agregan con un botón
  const cargos = useDatos<{ tipo: "FLETE" | "ARMADO"; presentacionId: string; nombre: string; precio: string | null; precioVariable: boolean; precioMin: string | null; precioMax: string | null }[]>(`${base}/cargos`);
  const agregarCargo = (c: NonNullable<typeof cargos.datos>[number]) => {
    if (lineas.some((l) => l.presentacionId === c.presentacionId)) return;
    const clave = crypto.randomUUID();
    setLineas((ls) => [...ls, { clave, presentacionId: c.presentacionId, nombre: c.nombre, cantidad: "1", descuento: "", usaSeries: false, series: "", vendedorId: vendedor, cargo: c.tipo,
      precio: c.precioVariable && n(c.precio) > 0 ? String(n(c.precio)) : "", ...(c.precioVariable ? { precioVar: { min: c.precioMin, max: c.precioMax } } : {}) }]);
  };

  useEffect(() => { // las líneas copiadas no saben si su producto pide series o es de precio libre: se completa cuando carga el catálogo
    if (!duplicarDe || productos.length === 0) return;
    setLineas((ls) => ls.map((l) => {
      const p = productos.find((x) => x.presentaciones.some((pr) => pr.id === l.presentacionId));
      return { ...l, usaSeries: l.usaSeries || !!p?.usaSeries, ...(p?.precioVariable && !l.precioVar ? { precioVar: { min: p.precioMin ?? null, max: p.precioMax ?? null } } : {}) };
    }));
  }, [productos, duplicarDe]);
  // De entrada, la caja donde quien factura tiene su turno (para cobrar aquí); si no, la primera
  useEffect(() => {
    if (!cajas.datos?.length) return;
    const mia = cajas.datos.find((c) => esMia(c.cajaId));
    if (!cajaId || (mia && !esMia(cajaId) && cajas.datos.find((c) => c.cajaId === cajaId)?.sucursalId === mia.sucursalId)) setCajaId((mia ?? cajas.datos[0]!).cajaId);
  }, [cajas.datos, cajaId, miTurno.datos]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (busca.trim().length < 2) { setEncontrados([]); setDgii(null); return; }
    const t = setTimeout(async () => {
      const r = await api<ClienteB[]>(`/central/clientes?q=${encodeURIComponent(busca.trim())}`).catch(() => [] as ClienteB[]);
      setEncontrados(r.slice(0, 8));
      const num = busca.replace(/\D/g, "");
      const esDoc = /^[\d-\s]+$/.test(busca.trim()) && (num.length === 9 || num.length === 11);
      if (esDoc && !r.some((c) => (c.documento ?? "").replace(/\D/g, "") === num)) {
        const p = await api<{ encontrado: { nombre: string } | null; cargado?: boolean }>(`/central/rnc/${num}`).catch(() => null);
        setDgii({ numero: num, nombre: p?.encontrado?.nombre ?? null, cargado: p?.cargado ?? true });
      } else setDgii(null);
    }, 250);
    return () => clearTimeout(t);
  }, [busca]);

  const validas = lineas.filter((l) => n(l.cantidad) > 0);
  // Base del descuento general: lo que queda de cada línea después de su propio descuento (sin contar la parte del general)
  const baseGeneral = (cot?.lineas ?? []).reduce((a, c) => a + n(c.bruto) - n(c.descuento) + n(c.descuentoGeneral), 0);
  const montoGeneral = puedeDescuento ? Math.round((descGenPct ? baseGeneral * Math.min(100, n(descGen)) / 100 : n(descGen)) * 100) / 100 : 0;
  const deCotizacion = () => (duplicarDe?.cotizacionId ? { cotizacionId: duplicarDe.cotizacionId } : {});
  // Precio mínimo / descuento máximo: un supervisor teclea su PIN aquí mismo y la autorización viaja con la venta
  const [pinMinimo, setPinMinimo] = useState("");
  const [aprobMinimo, setAprobMinimo] = useState<{ token: string; supervisor: string } | null>(null);
  const [errMinimo, setErrMinimo] = useState("");
  const general = () => ({ ...(montoGeneral > 0 ? { descuentoGeneral: montoGeneral.toFixed(2) } : {}), ...deCotizacion(), ...(aprobMinimo ? { autorizacionMinimo: aprobMinimo.token } : {}) });
  const items = () => validas.map((l) => ({ presentacionId: l.presentacionId, cantidad: l.cantidad, ...(n(l.descuento) > 0 ? { descuentoManual: n(l.descuento).toFixed(2) } : {}),
    ...(l.precioVar ? (n(l.precio) > 0 ? { precioVariable: n(l.precio).toFixed(2) } : {}) : puedeLibre && n(l.precio) > 0 ? { precioLibre: n(l.precio).toFixed(2) } : {}), ...(l.usaSeries ? { series: seriesDe(l) } : {}), ...(l.vendedorId ? { vendedorId: l.vendedorId } : {}),
    ...(l.exhibicion ? { exhibicionId: l.exhibicion.id } : {}) }));
  // Precios del servidor: se recalculan al cambiar productos, cantidades o cliente
  useEffect(() => {
    if (!cajaId || !validas.length) { setCot(null); setErrCot(""); return; }
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<Cotizacion>(`${base}/cotizar`, { cuerpo: { cajaId, clienteId: cliente?.id, items: items(), ...general() } });
        if (vivo) { setCot(r); setErrCot(""); }
      } catch (e) { if (vivo) { setCot(null); setErrCot((e as Error).message); } }
    }, 350);
    return () => { vivo = false; clearTimeout(t); };
  }, [cajaId, cliente?.id, montoGeneral, JSON.stringify(validas.map((l) => [l.presentacionId, l.cantidad, l.descuento, l.precio, l.series]))]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!foco) return;
    const el = cantRefs.current.get(foco);
    if (el) { el.focus(); el.select(); setFoco(null); }
  }, [foco, lineas]);

  /** Pieza de exhibición: va en su propia línea, a su precio especial (una a la vez) */
  const agregarExhibicion = (presentacionId: string, x: NonNullable<LineaF["exhibicion"]>) => {
    const p = productos.find((y) => y.presentaciones.some((pr) => pr.id === presentacionId));
    if (!p) return;
    const ya = lineas.find((l) => l.exhibicion?.id === x.id);
    if (ya) { setLineas((ls) => ls.map((l) => (l.clave === ya.clave ? { ...l, cantidad: String(n(l.cantidad) + 1) } : l))); return; }
    const clave = crypto.randomUUID();
    setLineas((ls) => [...ls, { clave, presentacionId, nombre: `${p.nombre} · ${x.condicion === "DETALLE" ? "con detalle" : "de exhibición"}`, cantidad: "1", descuento: "", precio: "",
      usaSeries: !!p.usaSeries, series: "", vendedorId: "", exhibicion: x }]);
    setFoco(clave);
  };
  const agregar = (presentacionId: string) => {
    const p = productos.find((x) => x.presentaciones.some((pr) => pr.id === presentacionId));
    const pr = p?.presentaciones.find((x) => x.id === presentacionId);
    if (!p || !pr) return;
    const ya = lineas.find((l) => l.presentacionId === presentacionId && !l.exhibicion);
    if (ya) { setLineas((ls) => ls.map((l) => (l.clave === ya.clave ? { ...l, cantidad: String(n(l.cantidad) + 1) } : l))); return; }
    const clave = crypto.randomUUID();
    setLineas((ls) => [...ls, { clave, presentacionId, nombre: `${p.nombre}${pr.nombre !== "Unidad" ? ` · ${pr.nombre}` : ""}`, cantidad: "1", descuento: "", precio: "", usaSeries: !!p.usaSeries, series: "", vendedorId: vendedor,
      ...(p.precioVariable ? { precioVar: { min: p.precioMin ?? null, max: p.precioMax ?? null } } : {}) }]);
    setFoco(clave);
  };

  const [vitrina, setVitrina] = useState(false);
  const t = TIPOS.find((x) => x.id === tipo)!;
  const total = n(cot?.total);
  const plazosUnico = !soloEnviar && aPlazos; // cobrando aquí: lo que se cobra ahora es la inicial; el resto queda a crédito con su plan
  // Financiar solo algunos productos: los no marcados se pagan de contado junto con la inicial
  const [sinFinanciar, setSinFinanciar] = useState<string[]>([]);
  const idxFinanciados = lineas.map((l, i) => (sinFinanciar.includes(l.clave) ? -1 : i)).filter((i) => i >= 0);
  const parcial = aPlazos && sinFinanciar.length > 0 && lineas.some((l) => sinFinanciar.includes(l.clave));
  const baseFin = parcial && cot ? idxFinanciados.reduce((a, i) => a + n(cot.lineas[i]?.total), 0) : total;
  const contado = Math.round((total - baseFin) * 100) / 100;
  const pagaHoy = Math.round((contado + n(inicial)) * 100) / 100;
  const aCobrar = plazosUnico ? pagaHoy : total;
  const unico = pagos.length === 1;
  const montoDe = (p: PagoF) => (unico ? aCobrar : n(p.monto));
  const pagado = pagos.reduce((a, p) => a + montoDe(p), 0);
  const falta = Math.round((aCobrar - pagado) * 100) / 100;
  const hayDescuento = lineas.some((l) => n(l.descuento) > 0) || montoGeneral > 0;
  const hayPrecioLibre = puedeLibre && lineas.some((l) => !l.precioVar && n(l.precio) > 0);
  const cajaSel = cajas.datos?.find((c) => c.cajaId === cajaId);
  // Crédito a plazos: si parte del cobro queda a crédito, se puede financiar en cuotas con un plan predefinido
  const planes = useDatos<{ id: string; nombre: string; cuotas: number; frecuencia: string; interesPct: string; activo: boolean }[]>(puede("admin.cxc") ? "/central/cxc/config/planes" : null);
  const [planId, setPlanId] = useState("");
  const [sinPlan, setSinPlan] = useState<{ id: string; error: string } | null>(null);
  const montoCredito = pagos.filter((p) => p.forma === "CREDITO").reduce((a, p) => a + montoDe(p), 0);
  const planElegido = planes.datos?.find((p) => p.id === planId);
  // Venta a plazos (solo en la pantalla del vendedor): plan del catálogo, inicial y garante; la caja cobra solo la inicial
  const planesVenta = useDatos<{ id: string; nombre: string; cuotas: number; frecuencia: string; interesPct: string; inicialMinPct: string; montoMinimo: string; inicialTipo?: "PCT" | "FIJA"; inicialMinMonto?: string }[]>("/central/por-cobrar/planes");
  /** Inicial mínima de un plan sobre lo que se financia: % o monto fijo */
  const minimaDe = (p: { inicialMinPct: string; inicialTipo?: "PCT" | "FIJA"; inicialMinMonto?: string }, base: number) =>
    p.inicialTipo === "FIJA" ? n(p.inicialMinMonto) : Math.ceil(base * n(p.inicialMinPct)) / 100;
  const [planVenta, setPlanVenta] = useState("");
  const [gNombre, setGNombre] = useState(""); const [gDoc, setGDoc] = useState(""); const [gTel, setGTel] = useState("");
  const [motivoCredito, setMotivoCredito] = useState("");
  const [prev, setPrev] = useState<PrevPlazos | null>(null);
  const [errPrev, setErrPrev] = useState("");
  const financiamiento = () => ({
    planId: planVenta, inicial: n(inicial).toFixed(2), ...(parcial ? { lineas: idxFinanciados } : {}),
    garante: { nombre: gNombre.trim(), documento: gDoc.trim(), ...(gTel.trim() ? { telefono: gTel.trim() } : {}) },
    ...(motivoCredito.trim() ? { motivoExcepcion: motivoCredito.trim() } : {}),
  });
  useEffect(() => {
    if (!aPlazos || !planVenta || !cliente || !cot || n(inicial) <= 0) { setPrev(null); setErrPrev(""); return; }
    let vivo = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<PrevPlazos>("/central/por-cobrar/plazos/previsualizar", { cuerpo: { clienteId: cliente.id, total: cot.total, financiamiento: financiamiento(),
          ...(parcial ? { lineas: cot.lineas.map((l) => ({ total: l.total })) } : {}) } });
        if (vivo) { setPrev(r); setErrPrev(""); }
      } catch (e) { if (vivo) { setPrev(null); setErrPrev((e as Error).message); } }
    }, 350);
    return () => { vivo = false; clearTimeout(t); };
  }, [aPlazos, planVenta, cliente?.id, cot?.total, inicial, gNombre, gDoc, sinFinanciar.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const planSel = planesVenta.datos?.find((p) => p.id === planVenta);
  const inicialMinima = planSel && cot ? minimaDe(planSel, baseFin) : 0;
  useEffect(() => {
    if (!inicialEnPct) return;
    const m = Math.round(baseFin * n(inicialPct)) / 100;
    setInicial(inicialPct.trim() === "" ? "" : m.toFixed(2));
  }, [inicialEnPct, inicialPct, baseFin]);
  // Al elegir el plan, la inicial empieza en la mínima del plan (en el modo en que se esté escribiendo)
  const ponerMinima = (p: { inicialMinPct: string; inicialTipo?: "PCT" | "FIJA"; inicialMinMonto?: string }) => {
    if (inicialEnPct && p.inicialTipo !== "FIJA") setInicialPct(n(p.inicialMinPct) ? n(p.inicialMinPct).toString() : "");
    else { setInicialEnPct(false); setInicial((minimaDe(p, baseFin) || "").toString()); }
  };
  const cambiarModoInicial = (pct: boolean) => {
    if (pct === inicialEnPct) return;
    if (pct) setInicialPct(baseFin > 0 && n(inicial) > 0 ? (Math.round((n(inicial) / baseFin) * 10000) / 100).toString() : "");
    setInicialEnPct(pct);
  };
  // Con un solo plan en el catálogo no hay nada que elegir: se deja puesto, con la inicial mínima, para vender en menos pasos
  useEffect(() => {
    const unico = planesVenta.datos?.length === 1 ? planesVenta.datos[0] : null;
    if (!aPlazos || !unico || planVenta) return;
    setPlanVenta(unico.id);
    if (cot && !n(inicial)) ponerMinima(unico);
  }, [aPlazos, planesVenta.datos, planVenta, cot?.total]); // eslint-disable-line react-hooks/exhaustive-deps
  // «Enviar a caja»: alguna caja de la sucursal tiene su turno abierto (cualquiera la cobra)
  const puedeEnviar = !!cajaSel && !!cajas.datos?.some((c) => c.sucursalId === cajaSel.sucursalId && c.tipo !== "FACTURACION");
  // «Cobrar aquí»: solo con el turno de caja que abrió quien factura, en esta sucursal (apertura y cierre, como en la caja)
  const miCajaTurno = cajaSel ? cajas.datos?.find((c) => c.sucursalId === cajaSel.sucursalId && esMia(c.cajaId)) : undefined;
  const cajaCobro = soloEnviar ? undefined : miCajaTurno;
  const puedeCobrarAqui = !!cajaCobro;
  const sinTurnoAqui = !soloEnviar && !!miTurno.datos && !cajaCobro;
  const cambio = pagos.reduce((a, p) => a + (p.forma === "EFECTIVO" && n(p.recibido) > montoDe(p) ? n(p.recibido) - montoDe(p) : 0), 0);
  const cambiarPago = (id: string, c: Partial<PagoF>) => setPagos((ps) => ps.map((p) => (p.id === id ? { ...p, ...c } : p)));
  const agregarPago = () => setPagos((ps) => [...(ps.length === 1 ? [{ ...ps[0], monto: aCobrar ? aCobrar.toFixed(2) : "" }] : ps), { id: crypto.randomUUID(), forma: "TARJETA", monto: "", recibido: "", referencia: "" }]);
  const calcularProblema = (enviando: boolean) => {
    if (!cajas.datos?.length) return "";
    if (!validas.length) return "Agregue al menos un producto.";
    if (errCot) return errCot;
    if (!cot) return "Calculando…";
    if (hayDescuento && motivo.trim().length < 5) return "Escriba el motivo del descuento.";
    if (hayPrecioLibre && motivoPrecio.trim().length < 5) return "Escriba el motivo del cambio de precio.";
    const sinSeries = validas.find((l) => l.usaSeries && seriesDe(l).length !== n(l.cantidad));
    if (sinSeries) return `${sinSeries.nombre}: escriba ${n(sinSeries.cantidad)} número(s) de serie (lleva ${seriesDe(sinSeries).length}).`;
    if (condicion === "CREDITO" && !cliente) return "La venta a crédito requiere un cliente.";
    if (entrega && entrega.direccion.trim().length < 5) return `Escriba la dirección de entrega${donde("Entrega")}.`;
    if (entrega && (!entrega.fecha || entrega.fecha < hoyLocal())) return `Elija la fecha de entrega: hoy o un día después${donde("Entrega")}.`;
    if (enviando && t.pideCliente && !cliente?.documento) return "Ese comprobante requiere un cliente con RNC o cédula: elija el cliente o use factura de consumo.";
    if (aPlazos && planesVenta.datos && !planesVenta.datos.length) return "No hay planes de financiamiento: créelos en Área crediticia › Planes de financiamiento.";
    if ((enviando || plazosUnico) && aPlazos) {
      if (!cliente) return "La venta con financiamiento requiere un cliente.";
      if (!planVenta) return `Elija el plan de financiamiento${donde("Financiamiento")}.`;
      if (n(inicial) <= 0) return `Escriba la inicial que paga el cliente${donde("Financiamiento")}.`;
      if (errPrev) return errPrev;
      if (!prev) return "Calculando el plan…";
      if (prev.excepciones.length && !prev.puedeAprobar) return `Un supervisor debe decidir: ${prev.excepciones.join("; ")}.`;
      if (prev.excepciones.length && motivoCredito.trim().length < 5) return "Escriba el motivo para aprobar el crédito.";
    }
    if (enviando) return "";
    if (aPlazos && !plazosUnico) return "El financiamiento se cobra en caja: use «Enviar a caja».";
    if (plazosUnico && pagos.some((p) => p.forma === "CREDITO")) return "En una venta con financiamiento solo se cobra la inicial: quite el pago a crédito.";
    if (t.pideCliente && !(cliente?.documento)) return "Este comprobante requiere un cliente con RNC o cédula.";
    if (pagos.some((p) => p.forma === "CREDITO") && !cliente) return "La venta a crédito requiere un cliente.";
    if (Math.abs(falta) >= 0.005) return falta > 0 ? `Faltan ${rd(falta)} por cobrar.` : `Los pagos se pasan por ${rd(-falta)}.`;
    if (pagos.some((p) => montoDe(p) <= 0)) return "Cada pago debe tener un monto.";
    if (pagos.some((p) => p.forma === "EFECTIVO" && p.recibido && n(p.recibido) < montoDe(p))) return "El efectivo recibido es menor que el monto en efectivo.";
    return "";
  };
  const problemaEnviar = calcularProblema(true);
  const problemaCobrar = calcularProblema(false);
  // Lo que falta para vender, sin contar el cobro (comprobante y pagos se resuelven en la ventana de cobro)
  const problemaVenta = calcularProblema(true);

  // Borrador: se guarda la venta en curso para terminarla después (cada usuario ve los suyos en «Borradores»)
  const idBorrador = useRef(borradorId ?? null);
  const foto = (): BaseDuplicada => ({
    tipo, notas: notas.trim() || null, cliente, vendedorId: vendedor || undefined, ...deCotizacion(),
    ...(n(descGen) > 0 ? { descuentoGeneral: { valor: descGen, pct: descGenPct } } : {}),
    lineas: lineas.map((l) => ({ presentacionId: l.presentacionId, nombre: l.nombre, cantidad: l.cantidad, descuento: l.descuento, ...(l.precio ? { precio: l.precio } : {}), ...(l.vendedorId ? { vendedorId: l.vendedorId } : {}), ...(l.cargo ? { cargo: l.cargo } : {}) })),
    ...(entrega ? { entrega } : {}),
  });
  // Se guarda sola en esta computadora mientras se arma (para recuperarla si se cierra la pantalla)
  useEffect(() => {
    if (!lineas.length) return;
    const t = setTimeout(() => guardarRecuperable(soloEnviar, foto()), 600);
    return () => clearTimeout(t);
  }, [lineas, cliente, notas, tipo, descGen, descGenPct, vendedor, entrega]); // eslint-disable-line react-hooks/exhaustive-deps
  const guardarBorrador = async () => {
    if (!lineas.length) return;
    setMsg(""); setEnviada("");
    try {
      const id = idBorrador.current ?? crypto.randomUUID();
      await api(`${base}/borradores/${id}`, { metodo: "PUT", cuerpo: { datos: foto(), clienteNombre: cliente?.nombre ?? null, lineas: lineas.length, total: Math.round(total * 100) / 100 } });
      idBorrador.current = id;
      setEnviada("Borrador guardado. Lo encuentra en «Borradores» para terminar la venta después.");
    } catch (e) { setMsg((e as Error).message); }
  };
  const borrarBorrador = async () => {
    const id = idBorrador.current;
    if (!id) return;
    idBorrador.current = null;
    try { await api(`${base}/borradores/${id}`, { metodo: "DELETE" }); } catch { /* queda en la lista; el vendedor lo borra a mano */ }
  };
  // Cotización: la misma venta, con los precios de hoy, queda en Cotizaciones para enviarla al cliente
  const puedeCotizar = puede("admin.cotizaciones");
  const guardarCotizacion = async () => {
    if (!cot || !lineas.length) return;
    setMsg(""); setEnviada("");
    const hoyIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/Santo_Domingo" });
    const vence = new Date(Date.now() + 15 * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Santo_Domingo" });
    try {
      const r = await api<{ numero: number }>("/central/cotizaciones", { cuerpo: {
        clienteId: cliente?.id ?? null, clienteNombre: cliente?.nombre ?? "Cliente", clienteDocumento: cliente?.documento ?? null,
        clienteCorreo: cliente?.correo ?? null, clienteTelefono: cliente?.telefono ?? null, fecha: hoyIso, vence, notas: notas.trim() || null, condiciones: null,
        lineas: cot.lineas.map((c) => ({ presentacionId: c.presentacionId, descripcion: c.descripcion, cantidad: n(c.cantidad), precio: n(c.precio),
          incluyeItbis: c.incluyeItbis ?? true, tasaItbis: n(c.tasaItbis ?? 0.18), descuento: n(c.descuento) })),
      } });
      setEnviada(`Cotización COT-${String(r.numero).padStart(4, "0")} guardada en Cotizaciones, válida por 15 días. Desde allí se envía al cliente y, cuando acepte, se factura.`);
    } catch (e) { setMsg((e as Error).message); }
  };

  const enviar = async () => {
    if (problemaEnviar || !cot) return;
    setGuardando(true); setMsg(""); setEnviada("");
    try {
      const r = await api<{ numero: string }>("/central/por-cobrar", { cuerpo: {
        cajaId, clienteId: cliente?.id, tipoDocumento: tipo, notas: notas.trim() || undefined, items: items(), ...general(),
        ...(hayDescuento ? { motivoDescuento: motivo.trim() } : {}), ...(hayPrecioLibre ? { motivoPrecio: motivoPrecio.trim() } : {}),
        ...(aPlazos ? { financiamiento: financiamiento() } : {}),
        ...(entrega ? { entrega: cuerpoEntrega(entrega) } : {}),
      } });
      void borrarBorrador();
      olvidarRecuperable(soloEnviar);
      setEnviada(`Venta #${r.numero} enviada a caja${cajaSel ? ` (${cajaSel.sucursal})` : ""}: la ven todas las cajas en «Por cobrar» y queda en la que la cobre${aPlazos ? `, que cobrará ${contado > 0 ? `${rd(pagaHoy)} (contado + inicial)` : `la inicial de ${rd(pagaHoy)}`}` : ""}.${entrega ? ` Al cobrarla, la entrega a domicilio queda programada para el ${fechaCorta(entrega.fecha)}.` : ""}`);
      setAPlazos(false); setCondicion("CONTADO"); setPlanVenta(""); setInicial(""); setInicialPct(""); setGNombre(""); setGDoc(""); setGTel(""); setMotivoCredito(""); setPrev(null);
      setLineas([]); setCliente(null); setEntrega(null); setNotas(""); setMotivo(""); setMotivoPrecio(""); setDescGen(""); setCot(null);
      ventaId.current = crypto.randomUUID();
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m);
    }
    setGuardando(false);
  };

  const crear = async () => {
    if (problemaCobrar || !cot) return;
    if (!confirm(`Se emitirá ${t.nombre} por ${rd(total)}${plazosUnico ? ` a plazos (se cobra ahora la inicial de ${rd(aCobrar)})` : ""}${t.fiscal ? ".\n\nUn comprobante fiscal no se puede modificar: solo se anula." : "."}\n\n¿Continuar?`)) return;
    setGuardando(true); setMsg("");
    try {
      const r = await api<{ id: string }>("/central/facturas", { cuerpo: {
        cajaId: cajaCobro?.cajaId ?? cajaId, clienteId: cliente?.id, tipoDocumento: tipo, notas: notas.trim() || undefined, ventaId: ventaId.current,
        items: items(), ...general(), ...(hayDescuento ? { motivoDescuento: motivo.trim() } : {}), ...(hayPrecioLibre ? { motivoPrecio: motivoPrecio.trim() } : {}),
        ...(plazosUnico ? { financiamiento: financiamiento() } : {}),
        ...(entrega ? { entrega: cuerpoEntrega(entrega) } : {}),
        pagos: pagos.map((p) => ({
          formaPago: p.forma, monto: montoDe(p).toFixed(2),
          ...(p.forma === "EFECTIVO" && n(p.recibido) >= montoDe(p) && p.recibido ? { recibido: n(p.recibido).toFixed(2) } : {}),
          ...(p.referencia.trim() ? { referencia: p.referencia.trim() } : {}),
        })),
      } });
      if (planId && cliente && montoCredito > 0) {
        try { await api(`/central/cxc/${cliente.id}/planes`, { cuerpo: { planId, ventaId: r.id, capital: montoCredito.toFixed(2) } }); }
        catch (e) { void borrarBorrador(); olvidarRecuperable(soloEnviar); setSinPlan({ id: r.id, error: (e as Error).message }); setGuardando(false); return; } // la factura ya está hecha: se avisa y se deja ir a verla
      }
      await borrarBorrador();
      olvidarRecuperable(soloEnviar);
      onCreada(r.id);
    } catch (e) {
      const m = (e as Error).message;
      setMsg(m);
      setGuardando(false);
    }
  };

  // Enviar a caja no es para una caja en particular: la ven todas las cajas de la sucursal y queda en la que la cobra.
  // El vendedor solo escoge la sucursal (si hay más de una); internamente se usa una caja abierta de ella para los precios.
  const sucursalesEnvio = [...new Map((cajas.datos ?? []).map((c) => [c.sucursalId, c])).values()];
  const bloqueCaja = (
    <label className="campo"><span>Sucursal</span>
      {sucursalesEnvio.length > 1
        ? <select value={cajaSel?.sucursalId ?? ""} onChange={(e) => setCajaId(sucursalesEnvio.find((c) => c.sucursalId === e.target.value)?.cajaId ?? "")}>
            {sucursalesEnvio.map((c) => <option key={c.sucursalId} value={c.sucursalId}>{c.sucursal}</option>)}</select>
        : <span className="en-linea"><b>{cajaSel?.sucursal ?? (cajas.datos ? "No hay cajas abiertas" : "…")}</b></span>}
      <span className="suave pequeno" style={{ fontWeight: "normal" }}>{cajaCobro ? `Cobra aquí con su turno (${cajaCobro.caja}) o envíela a cualquier caja` : "La cobra cualquier caja de la sucursal"}</span>
    </label>
  );
  const bloqueCliente = (
        <div className="campo campo-prov"><span>Cliente {t.pideCliente ? "(obligatorio)" : "(opcional: sin cliente = mostrador)"}</span>
          {cliente ? (
            <>
              <span className="en-linea"><b>{cliente.nombre}</b><span className="suave">{cliente.documento ?? "sin documento"}</span><button className="boton fantasma" onClick={() => setCliente(null)}>✕ Quitar</button></span>
              <CreditoCliente c={cliente} lista={cot?.listaPrecio ?? null} />
            </>
          ) : (
            <div className="selector-producto">
              <input ref={clienteRef} value={busca} placeholder="Buscar cliente por nombre, RNC, cédula o teléfono… (F3)" onChange={(e) => setBusca(e.target.value)} />
              {busca.trim().length >= 2 && (
                <div className="desplegable">
                  {encontrados.map((c) => (
                    <button key={c.id} onMouseDown={(e) => { e.preventDefault(); setCliente(c); setBusca(""); setEncontrados([]); setDgii(null); }}><b>{c.nombre}</b> <span className="suave">{c.documento ?? ""}</span></button>
                  ))}
                  {dgii?.nombre && (
                    <button onMouseDown={(e) => { e.preventDefault(); setNuevoCliente({ nombre: dgii.nombre!, documento: dgii.numero }); }}>
                      ➕ <b>{dgii.nombre}</b> <span className="suave">{dgii.numero} · del padrón de la DGII: crearlo como cliente</span></button>
                  )}
                  <button onMouseDown={(e) => { e.preventDefault(); setNuevoCliente(dgii ? { nombre: dgii.nombre ?? "", documento: dgii.numero } : { nombre: busca.trim(), documento: "" }); }}>
                    ➕ <b>Crear cliente nuevo</b> <span className="suave">{dgii && !dgii.nombre ? (dgii.cargado ? `${dgii.numero} no está en el padrón de la DGII` : "el padrón de la DGII no está cargado (Fiscal › Padrón DGII)") : `«${busca.trim()}»`}</span></button>
                </div>
              )}
              {cot?.listaPrecio && <span className="suave pequeno" style={{ fontWeight: "normal" }}>Vendiendo con {cot.listaPrecio.nombre}</span>}
            </div>
          )}
        </div>
  );
  const modalCliente = nuevoCliente && (
    <ClienteRapido inicial={nuevoCliente} onCerrar={() => setNuevoCliente(null)}
      onListo={(c) => { setNuevoCliente(null); setCliente(c); setBusca(""); setEncontrados([]); setDgii(null); }} />
  );
  const bloqueNotas = (
        <label className="campo"><span>Notas (salen en la factura)</span><input value={notas} maxLength={300} onChange={(e) => setNotas(e.target.value)} /></label>
  );
  const bloqueDescuentos = (
    <>
        {puedeDescuento && hayDescuento && <label className="campo campo-prov"><span>Motivo del descuento (queda en auditoría)</span><input value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} /></label>}
        {hayPrecioLibre && <label className="campo campo-prov"><span>Motivo del cambio de precio (queda en auditoría)</span><input value={motivoPrecio} maxLength={200} onChange={(e) => setMotivoPrecio(e.target.value)} /></label>}
        {puedeDescuento && (
          <div className="campo campo-prov"><span>Descuento general de la factura</span>
            <div className="fila-acciones" style={{ alignItems: "center" }}>
              <div className="nv-seg" role="group" aria-label="Descuento general en">
                <button className={!descGenPct ? "on" : ""} onClick={() => setDescGenPct(false)}>RD$</button>
                <button className={descGenPct ? "on" : ""} onClick={() => setDescGenPct(true)}>%</button>
              </div>
              <input className="numero" inputMode="decimal" style={{ width: 120 }} value={descGen} placeholder="0" aria-label="Descuento general"
                onChange={(e) => setDescGen(limpiar(e.target.value))} />
              {montoGeneral > 0 && <span className="suave pequeno">{descGenPct ? `= ${rd(montoGeneral)} · ` : ""}se reparte entre las líneas</span>}
            </div>
          </div>
        )}
        {puedeDescuento && !hayDescuento && !hayPrecioLibre && <p className="suave pequeno">El descuento de una línea se escribe en su columna «Descuento RD$»; el general, aquí arriba.</p>}
        {!puedeDescuento && <p className="suave pequeno">Para dar descuentos por línea se necesita el permiso «Aprobar descuentos».</p>}
    </>
  );
  const sinCajas = cajas.datos && !cajas.datos.length;
  const bloquePlazos = (planesVenta.datos?.length ?? 0) > 0 && (
            <div className="nv-plazos">
              {aPlazos && (
                <>
                  {!cliente && <p className="suave pequeno">Elija primero el cliente: el crédito se registra a su nombre.</p>}
                  <label className="campo"><span>Plan</span>
                    <select value={planVenta} onChange={(e) => { setPlanVenta(e.target.value); const p = planesVenta.datos?.find((x) => x.id === e.target.value); if (p && cot && !n(inicial)) ponerMinima(p); }}>
                      <option value="">Elija el plan…</option>
                      {(planesVenta.datos ?? []).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </select></label>
                  {lineas.length > 1 && (
                    <div className="campo"><span>Productos a financiar</span>
                      {lineas.map((l, i) => (
                        <label key={l.clave} className="interruptor" style={{ display: "flex" }}>
                          <input type="checkbox" checked={!sinFinanciar.includes(l.clave)}
                            onChange={(e) => setSinFinanciar((x) => (e.target.checked ? x.filter((k) => k !== l.clave) : [...x, l.clave]))} />
                          <span>{l.nombre}{cot?.lineas[i] ? ` · ${rd(cot.lineas[i]!.total)}` : ""}</span>
                        </label>
                      ))}
                      {parcial && <span className="suave pequeno">Se financia {rd(baseFin)}; lo demás ({rd(contado)}) se paga hoy de contado junto con la inicial.</span>}
                    </div>
                  )}
                  <div className="campo"><span>Inicial{planSel && inicialMinima > 0 ? ` · el plan pide ${planSel.inicialTipo === "FIJA" ? "" : `${n(planSel.inicialMinPct)} % = `}${rd(inicialMinima)}` : ""}</span>
                    <div className="nv-inicial">
                      <div className="nv-seg" role="group" aria-label="Inicial en monto o en porcentaje">
                        <button type="button" className={!inicialEnPct ? "on" : ""} onClick={() => cambiarModoInicial(false)}>RD$</button>
                        <button type="button" className={inicialEnPct ? "on" : ""} onClick={() => cambiarModoInicial(true)}>%</button>
                      </div>
                      {inicialEnPct
                        ? <input className="numero" inputMode="decimal" value={inicialPct} placeholder="10" aria-label="Inicial en %" onChange={(e) => setInicialPct(limpiar(e.target.value))} />
                        : <input className="numero" inputMode="decimal" value={inicial} aria-label="Inicial en RD$" onChange={(e) => setInicial(limpiar(e.target.value))} />}
                      <span className="suave pequeno">{inicialEnPct ? `= ${rd(n(inicial))}` : baseFin > 0 && n(inicial) > 0 ? `= ${(Math.round((n(inicial) / baseFin) * 1000) / 10).toLocaleString("es-DO")} %` : ""}</span>
                    </div>
                    {planSel && n(inicial) > 0 && n(inicial) < inicialMinima && <small className="texto-aviso">Menor que la del plan: la venta necesita la aprobación de un supervisor.</small>}
                  </div>
                  <h4 style={{ margin: "8px 0 2px" }}>Garante</h4>
                  <label className="campo"><span>Nombre</span><input value={gNombre} maxLength={120} onChange={(e) => setGNombre(e.target.value)} /></label>
                  <label className="campo"><span>Cédula del garante</span><input value={gDoc} inputMode="numeric" maxLength={13} placeholder="000-0000000-0" onChange={(e) => setGDoc(e.target.value)} /></label>
                  <label className="campo"><span>Teléfono (opcional)</span><input value={gTel} maxLength={30} onChange={(e) => setGTel(e.target.value)} /></label>
                  {cliente && <EstadoSolicitud key={cliente.id} base={base} cliente={{ id: cliente.id, nombre: cliente.nombre }} />}
                  {errPrev && n(inicial) > 0 && planVenta && <p className="texto-alerta pequeno">{errPrev}</p>}
                  {prev && (
                    <div className="tv-fila-plazos">
                      {n(prev.contado) > 0 && <div className="tv-fila"><span>De contado (no se financia)</span><span>{rd(prev.contado)}</span></div>}
                      {n(prev.contado) > 0 && <div className="tv-fila"><span>Inicial</span><span>{rd(prev.inicialFinanciado)}</span></div>}
                      <div className="tv-fila"><span>{n(prev.contado) > 0 ? (soloEnviar ? "Se paga hoy (lo cobra la caja)" : "Se paga hoy (se cobra abajo)") : soloEnviar ? "Inicial (la cobra la caja)" : "Inicial (se cobra abajo)"}</span><b>{rd(prev.inicial)}</b></div>
                      <div className="tv-fila"><span>Se financia</span><span>{rd(prev.financiado)}</span></div>
                      <div className="tv-fila"><span>{n(prev.plan.interesPct) > 0 ? `Interés ${n(prev.plan.interesPct)} %` : "Sin interés"}</span><span>{rd(prev.interes)}</span></div>
                      <div className="tv-fila"><span>{prev.plan.cuotas} cuotas de</span><b>{rd(prev.cuotaMonto)}</b></div>
                      <div className="tv-fila"><span>Total a pagar a plazos</span><span>{rd(prev.totalAPagar)}</span></div>
                      {prev.excepciones.length > 0 && (
                        <div className="panel" style={{ marginTop: 6 }}>
                          <b className="texto-alerta">El cliente no cumple todo:</b>
                          <ul style={{ margin: "4px 0 6px 18px", padding: 0 }}>{prev.excepciones.map((x) => <li key={x}>{x}</li>)}</ul>
                          {prev.puedeAprobar
                            ? <label className="campo"><span>Usted puede aprobarlo: escriba el motivo (queda registrado)</span><input value={motivoCredito} maxLength={200} onChange={(e) => setMotivoCredito(e.target.value)} /></label>
                            : <p className="suave pequeno">Un supervisor con el permiso «Vender a crédito» debe decidir y enviar esta venta.</p>}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          );

  // Atajos: F2 producto · F3 cliente · F4 vitrina · F8 borrador · F9 enviar a caja · F12 cobrar aquí (si esta PC tiene su turno abierto)
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (cobrando || !/^F(2|3|4|8|9|12)$/.test(e.key)) return;
      e.preventDefault();
      if (e.key === "F2") buscarRef.current?.focus();
      else if (e.key === "F3") { if (!cliente) clienteRef.current?.focus(); }
      else if (e.key === "F4") { if (cajaId) setVitrina(true); }
      else if (e.key === "F8") { if (lineas.length && !guardando) void guardarBorrador(); }
      else if (e.key === "F9") { if ((puedeEnviar || soloEnviar) && puedeEnviar && !problemaEnviar && !guardando) void enviar(); }
      else if (e.key === "F12") { if (!soloEnviar && puedeCobrarAqui && validas.length && !problemaVenta && !guardando) abrirCobro(); }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const elegirCondicion = (c: "CONTADO" | "CREDITO" | "FINANCIAMIENTO") => {
    setCondicion(c);
    setAPlazos(c === "FINANCIAMIENTO");
    if (c === "FINANCIAMIENTO") setPestana("financiamiento");
  };
  const abrirCobro = () => {
    // A crédito: el cobro queda como cuenta por cobrar del cliente; al contado se vuelve a efectivo
    if (condicion === "CREDITO") setPagos([{ id: crypto.randomUUID(), forma: "CREDITO", monto: "", recibido: "", referencia: "" }]);
    else if (pagos.length === 1 && pagos[0].forma === "CREDITO") setPagos([{ id: crypto.randomUUID(), forma: "EFECTIVO", monto: "", recibido: "", referencia: "" }]);
    setCobrando(true);
  };
  const cancelar = () => {
    if (lineas.length && !confirm("Se borrará la venta en curso. ¿Continuar?")) return;
    olvidarRecuperable(soloEnviar);
    if (!soloEnviar) { onCerrar(); return; }
    setLineas([]); setCliente(null); setEntrega(null); setNotas(""); setMotivo(""); setMotivoPrecio(""); setDescGen(""); setCot(null);
    setAPlazos(false); setCondicion("CONTADO"); setPlanVenta(""); setInicial(""); setInicialPct(""); setPrev(null);
  };
  const hayPlanes = (planesVenta.datos?.length ?? 0) > 0;
  const docCliente = cliente ? `${cliente.tipoDocumento === "RNC" ? "RNC" : "Cédula"} ${cliente.documento ?? "—"}` : "";
  const skuDe = (presentacionId: string) => productos.find((x) => x.presentaciones.some((pr) => pr.id === presentacionId))?.sku ?? "";

  return (
    <div className="nv">
      {!soloEnviar && <div className="migas"><button className="enlace" onClick={() => (!lineas.length || confirm("La venta no se ha facturado. ¿Salir?")) && onCerrar()}>Facturas</button><span>/</span><span>Nueva venta</span></div>}
      <div className="nv-titulo">
        {!soloEnviar && <h1>Nueva venta</h1>}
        {!soloEnviar && miTurno.datos && (miCajaTurno
          ? <span className="nv-turno ok">Su turno está abierto en {miCajaTurno.caja}</span>
          : <span className="nv-turno alerta">Sin turno de caja: no puede cobrar aquí</span>)}
        {!soloEnviar && miTurno.datos && miCajaTurno && (
          <button className="boton chico" onClick={() => setAbriendoTurno((v) => !v)} title="Cuadre (reporte X) y cierre del turno">{abriendoTurno ? "Ocultar turno" : "Mi turno · cerrar"}</button>)}
      </div>

      <Aviso texto={cajas.error || msg} />
      {enviada && <Aviso tipo="info" texto={enviada} />}
      {sinPlan && <div className="panel"><Aviso texto={`La factura se emitió, pero el plan de cuotas no se pudo crear: ${sinPlan.error}. Puede hacerlo desde Cuentas por cobrar › Financiar la deuda en cuotas.`} /><div className="fila-acciones"><button className="boton primario" onClick={() => onCreada(sinPlan.id)}>Ver la factura</button></div></div>}

      <section className="nv-cabecera" aria-label="Datos de la venta">
        <div className="nv-cliente">{bloqueCliente}{modalCliente}</div>
        <div className="campo"><span>Cédula / RNC</span><div className="nv-dato">{docCliente || "—"}</div></div>
        <div className="campo"><span>Teléfono</span><div className="nv-dato">{cliente?.telefono || "—"}</div></div>
        <div className="campo nv-condicion"><span>{lite ? "Cómo paga" : "Condición de la venta"}</span>
          <div className="nv-seg" role="group" aria-label="Condición de la venta">
            <button className={condicion === "CONTADO" ? "on" : ""} onClick={() => elegirCondicion("CONTADO")}>Contado</button>
            <button className={condicion === "CREDITO" ? "on" : ""} onClick={() => elegirCondicion("CREDITO")}>Crédito</button>
            <button className={condicion === "FINANCIAMIENTO" ? "on" : ""} onClick={() => elegirCondicion("FINANCIAMIENTO")} title="Inicial y el resto en cuotas, con su plan">{lite ? "A plazos" : "Financiamiento"}</button>
          </div>
          {condicion === "CREDITO" && <span className="suave pequeno" style={{ fontWeight: "normal" }}>Sin inicial ni cuotas: el total queda en la cuenta del cliente. Para inicial y cuotas, elija «Financiamiento».</span>}
        </div>
        {!lite && (vendedores.datos?.length ?? 0) > 0 && (
          <label className="campo"><span>Vendedor</span>
            <select value={vendedor} onChange={(e) => cambiarVendedor(e.target.value)}>
              <option value="">Quien arma la factura</option>
              {(vendedores.datos ?? []).map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
            </select>
          </label>
        )}
        <div className="nv-caja">{bloqueCaja}</div>
        {lite
          ? <div className="campo"><span>Comprobante</span><div className="nv-dato">{rncCliente ? "Crédito fiscal (el cliente tiene RNC)" : "Consumo"}</div></div>
          : <label className="campo"><span>Comprobante fiscal</span>
          <select value={tipo} onChange={(e) => setTipo(e.target.value)} title="Lo escoge quien arma la venta; la caja solo cobra">
            {TIPOS.filter((x) => x.id !== "SIN" || sinComprobante).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
        </label>}
        {sinTurnoAqui ? (
          <div className="nv-nota alerta">
            <b>Para cobrar aquí, abra su turno de caja.</b> {puedeEnviar ? "También puede enviar la venta a caja." : ""}
            <button className="boton chico" onClick={() => setAbriendoTurno((v) => !v)}>{abriendoTurno ? "Ocultar" : "Abrir turno de caja"}</button>
          </div>
        ) : sinCajas ? (
          <div className="nv-nota alerta">
            {soloEnviar ? "No hay ninguna caja con el turno abierto para recibir la venta. Pida al cajero que abra su turno." : "Abra su turno de caja para cobrar aquí, o pida al cajero que abra el suyo para enviarle la venta."}
          </div>
        ) : (
          <div className="nv-nota">
            <b>Factura y NCF:</b> el comprobante se escoge aquí y el número se toma al cobrar, en la caja que cobre la venta{puedeCobrarAqui ? " o en esta PC con «Cobrar aquí»" : ""}. A crédito o con financiamiento, la factura sale con lo pagado y lo pendiente.
          </div>
        )}
      </section>
      {abriendoTurno && <div className="panel"><MiTurno onCambio={() => { void cajasTodas.recargar(); void miTurno.recargar(); }} /></div>}

      <section className="nv-lineas" aria-label="Productos de la venta">
        <div className="nv-buscar"><BuscadorLinea inputRef={buscarRef} onElegir={agregar} />
          <button className="boton chico" disabled={!cajaId} onClick={() => setVitrina(true)} title="Catálogo con fotos para enseñarle al cliente">Vitrina</button>
          {(cargos.datos ?? []).map((c) => (
            <button key={c.tipo} className="boton chico" disabled={lineas.some((l) => l.presentacionId === c.presentacionId)} onClick={() => agregarCargo(c)}
              title={c.precioVariable ? "El monto se escribe en la línea" : c.precio ? rd(c.precio) : undefined}>＋ {c.tipo === "FLETE" ? "Flete" : "Armado"}</button>
          ))}
          <span className="suave">{validas.length} {validas.length === 1 ? "línea" : "líneas"}</span></div>
        {!lineas.length ? <div className="nv-vacio"><b>Todavía no hay productos</b><span className="suave">Escriba el nombre, el código o la serie arriba y presione Enter para agregarlo.</span></div> : (
          <div className="tabla-contenedor"><table className="tabla nv-tabla">
            <thead><tr><th>#</th><th>Producto</th><th>Código</th><th className="der" title="Lo que hay en la sucursal que cobra">Exist.</th><th className="der">Cant.</th><th className="der">Precio{puedeLibre ? " (editable)" : ""}</th>{puedeDescuento && <th className="der">Desc. RD$</th>}{variosVendedores && <th>Vendedor</th>}<th className="der">ITBIS</th><th className="der">Total</th><th /></tr></thead>
            <tbody>{lineas.map((l, i) => {
              const c = cot?.lineas.find((x) => x.presentacionId === l.presentacionId);
              return (
                <tr key={l.clave}>
                  <td className="suave">{i + 1}</td>
                  <td><b>{l.nombre}</b>{l.cargo && <span className="pastilla" style={{ marginLeft: 6 }}>Cargo</span>}
                    {l.exhibicion && <div className="suave pequeno">Precio especial {rd(l.exhibicion.precio)}{l.exhibicion.nota ? ` · ${l.exhibicion.nota}` : ""}</div>}
                    {l.usaSeries && <textarea rows={Math.min(4, Math.max(1, n(l.cantidad)))} value={l.series} placeholder={`Serie (${n(l.cantidad)}): una por renglón o separadas por coma`}
                      style={{ display: "block", width: "100%", marginTop: 4 }} aria-label="Series"
                      onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, series: e.target.value.toUpperCase() } : x)))} />}
                    {l.usaSeries && <span className={seriesDe(l).length === n(l.cantidad) ? "suave pequeno texto-ok" : "suave pequeno"}>{seriesDe(l).length} de {n(l.cantidad)} series</span>}</td>
                  <td className="suave">{skuDe(l.presentacionId)}</td>
                  <td className="der">{(() => {
                    const ex = cot?.existencias?.[l.presentacionId];
                    if (ex === undefined) return <span className="suave">…</span>;
                    if (ex === null) return <span className="suave">—</span>;
                    const pide = lineas.filter((x) => x.presentacionId === l.presentacionId).reduce((a, x) => a + n(x.cantidad), 0);
                    return <span className={n(ex) < pide ? "texto-alerta" : n(ex) <= 2 ? "nv-poca" : ""} title={n(ex) < pide ? "No alcanza la existencia de esta sucursal" : undefined}>{n(ex).toLocaleString("es-DO")}</span>;
                  })()}</td>
                  <td className="der" style={{ width: 90 }}><input className="numero" inputMode="decimal" value={l.cantidad} aria-label="Cantidad"
                    ref={(el) => { if (el) cantRefs.current.set(l.clave, el); else cantRefs.current.delete(l.clave); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); buscarRef.current?.focus(); } }}
                    onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, cantidad: limpiar(e.target.value) } : x)))} /></td>
                  {l.precioVar
                    ? <td className="der" style={{ width: 130 }}><input className="numero" inputMode="decimal" value={l.precio} placeholder="Escriba el precio" aria-label={`Precio de ${l.nombre}`}
                        title={l.precioVar.min || l.precioVar.max ? `Entre ${rd(l.precioVar.min ?? 0)} y ${rd(l.precioVar.max ?? 0)}` : undefined}
                        onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, precio: limpiar(e.target.value) } : x)))} /></td>
                    : puedeLibre && !l.exhibicion
                    ? <td className="der" style={{ width: 130 }}><input className="numero" inputMode="decimal" value={l.precio} placeholder={c?.precio ? n(c.precio).toFixed(2) : "…"} aria-label="Precio"
                        onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, precio: limpiar(e.target.value) } : x)))} /></td>
                    : <td className="der">{c?.precio ? rd(c.precio) : "…"}</td>}
                  {puedeDescuento && <td className="der" style={{ width: 110 }}><input className="numero" inputMode="decimal" value={l.descuento} placeholder="0" aria-label="Descuento"
                    onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, descuento: limpiar(e.target.value) } : x)))} /></td>}
                  {variosVendedores && <td style={{ width: 170 }}><select value={l.vendedorId} aria-label="Vendedor de la línea"
                    onChange={(e) => setLineas((ls) => ls.map((x) => (x.clave === l.clave ? { ...x, vendedorId: e.target.value } : x)))}>
                    <option value="">Quien arma la factura</option>
                    {(vendedores.datos ?? []).map((v) => <option key={v.id} value={v.id}>{v.nombre}</option>)}
                  </select></td>}
                  <td className="der">{c?.itbis ? rd(c.itbis) : "—"}</td>
                  <td className="der"><b>{c ? rd(c.total) : "…"}</b></td>
                  <td><button className="boton fantasma" aria-label="Quitar" onClick={() => setLineas((ls) => ls.filter((x) => x.clave !== l.clave))}>✕</button></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </section>

      {vitrina && cajaId && <Vitrina base={base} cajaId={cajaId} enVenta={lineas.map((l) => l.presentacionId)} onAgregar={agregar} onAgregarExhibicion={agregarExhibicion} onCerrar={() => setVitrina(false)} />}
      {(cot?.bajoMinimo?.length ?? 0) > 0 && (
        <div className="panel" style={{ margin: "6px 0" }}>
          <b className="texto-alerta">Pasa del precio mínimo o del descuento máximo:</b>
          <ul style={{ margin: "4px 0 6px 18px", padding: 0 }}>{cot!.bajoMinimo!.map((x) => <li key={x}>{x}</li>)}</ul>
          {cot!.puedeAutorizarMinimo ? <p className="suave pequeno" style={{ margin: 0 }}>Usted puede autorizarlo: queda registrado a su nombre.</p>
            : aprobMinimo ? <p className="texto-ok pequeno" style={{ margin: 0 }}>Autorizado por {aprobMinimo.supervisor}.</p>
            : (
              <div className="fila-acciones" style={{ alignItems: "end", marginTop: 0 }}>
                <label className="campo"><span>PIN del supervisor</span><input type="password" inputMode="numeric" maxLength={8} value={pinMinimo} onChange={(e) => setPinMinimo(e.target.value.replace(/\D/g, ""))} style={{ width: 120 }} /></label>
                <button className="boton" disabled={pinMinimo.length < 4 || !cajaId} onClick={async () => {
                  setErrMinimo("");
                  try { const r = await api<{ token: string; supervisor: string }>(`${base}/autorizar-minimo`, { cuerpo: { cajaId, pin: pinMinimo } }); setAprobMinimo(r); setPinMinimo(""); }
                  catch (e) { setErrMinimo((e as Error).message); }
                }}>Autorizar</button>
                {errMinimo && <span className="texto-alerta pequeno">{errMinimo}</span>}
              </div>
            )}
        </div>
      )}
      {cot?.cotizacion && (
        <p className={cot.cotizacion.vigente ? "texto-ok pequeno" : "texto-alerta pequeno"} style={{ margin: "4px 0" }}>
          {cot.cotizacion.vigente
            ? `Precios de la cotización ${cot.cotizacion.numero}: se respetan mientras esté vigente (con su descuento incluido).`
            : `La cotización ${cot.cotizacion.numero} venció o fue rechazada: se cobran los precios de hoy.`}
        </p>
      )}
      <div className="nv-acciones">
        {!soloEnviar && (
          <button className="boton primario nv-cobrar" disabled={!puedeCobrarAqui || !!problemaVenta || guardando}
            title={!puedeCobrarAqui ? "Sin turno de caja abierto no se puede facturar en esta PC" : problemaVenta || undefined} onClick={abrirCobro}>
            Cobrar aquí <kbd>F12</kbd>
          </button>
        )}
        {(puedeEnviar || soloEnviar) && (
          <button className="boton nv-enviar" disabled={!puedeEnviar || !!problemaEnviar || guardando} title={problemaEnviar || undefined} onClick={enviar}>
            {guardando ? "Enviando…" : aPlazos && n(inicial) > 0 ? `Enviar a caja · ${contado > 0 ? "hoy" : "inicial"} ${rd(pagaHoy)}` : "Enviar a caja"} <kbd>F9</kbd>
          </button>
        )}
        <button className="boton" disabled={!lineas.length || guardando} onClick={() => void guardarBorrador()} title="Guarda la venta para terminarla después">Guardar borrador <kbd>F8</kbd></button>
        {puedeCotizar && <button className="boton" disabled={!cot || !lineas.length || guardando} onClick={() => void guardarCotizacion()} title="La guarda en Cotizaciones para enviarla al cliente">Guardar como cotización</button>}
        <button className="boton nv-cancelar" onClick={cancelar}>Cancelar</button>
        {problemaVenta && lineas.length > 0 && <span className="suave pequeno">{problemaVenta}</span>}
      </div>
      <p className="suave pequeno nv-atajos">Atajos: <kbd>F2</kbd> producto · <kbd>F3</kbd> cliente · <kbd>F4</kbd> vitrina · <kbd>F8</kbd> borrador{(puedeEnviar || soloEnviar) ? <> · <kbd>F9</kbd> enviar a caja</> : null}{!soloEnviar ? <> · <kbd>F12</kbd> cobrar aquí</> : null}
        {recuperada ? " · Venta recuperada: revise las series y el cobro antes de terminar." : ""}</p>

      <section className="nv-pie" aria-label="Descuentos, financiamiento, notas y totales">
        {lite ? (
          <div className="nv-pestanas nv-lite">
            {aPlazos && (!hayPlanes
              ? <p className="suave">{planesVenta.datos ? <>Todavía no hay planes de financiamiento. Créelos en <b>Mi negocio</b> (cuotas, frecuencia, interés e inicial mínima).</> : "Cargando los planes…"}</p>
              : bloquePlazos)}
            <BloqueEntrega e={entrega} cliente={cliente} onCambio={setEntrega} />
            <details className="nv-lite-mas"><summary>Descuento y notas</summary>{bloqueDescuentos}{bloqueNotas}</details>
          </div>
        ) : (
        <div className="nv-pestanas">
          <div className="nv-tabs" role="tablist">
            <button role="tab" aria-selected={pestana === "descuentos"} className={pestana === "descuentos" ? "on" : ""} onClick={() => setPestana("descuentos")}>Descuentos</button>
            <button role="tab" aria-selected={pestana === "financiamiento"} className={pestana === "financiamiento" ? "on" : ""} onClick={() => setPestana("financiamiento")}>Financiamiento</button>
            <button role="tab" aria-selected={pestana === "entrega"} className={pestana === "entrega" ? "on" : ""} onClick={() => setPestana("entrega")}>Entrega{entrega ? " ✓" : ""}</button>
            <button role="tab" aria-selected={pestana === "notas"} className={pestana === "notas" ? "on" : ""} onClick={() => setPestana("notas")}>Notas</button>
          </div>
          <div className="nv-tab">
            {pestana === "descuentos" && bloqueDescuentos}
            {pestana === "financiamiento" && (!hayPlanes
              ? <p className="suave">{planesVenta.datos ? <>Todavía no hay planes de financiamiento. Créelos en <b>Área crediticia › Planes de financiamiento</b> (cantidad de cuotas, frecuencia, interés e inicial mínima) y aparecerán aquí.</> : "Cargando los planes…"}</p>
              : aPlazos ? bloquePlazos
              : <div className="nv-plazos">
                  <p className="suave" style={{ marginTop: 0 }}>{condicion === "CREDITO"
                    ? "A crédito, el total queda como cuenta por cobrar del cliente, sin inicial ni cuotas."
                    : "Para cobrar una inicial y dividir el resto en cuotas, elija el financiamiento."}</p>
                  <button className="boton" onClick={() => elegirCondicion("FINANCIAMIENTO")}>Vender con financiamiento (inicial y cuotas)</button>
                </div>)}
            {pestana === "entrega" && <BloqueEntrega e={entrega} cliente={cliente} onCambio={setEntrega} />}
            {pestana === "notas" && bloqueNotas}
          </div>
        </div>
        )}
        <div className="nv-totales">
          {/* El desglose se ve siempre (en cero mientras no haya productos): subtotal, descuentos e ITBIS */}
          {!cot && lineas.length > 0 && <div className="nv-fila suave"><span>Calculando…</span><span /></div>}
          <div className="nv-fila"><span>Subtotal</span><span>{rd(cot?.subtotal ?? 0)}</span></div>
          <div className="nv-fila"><span>Descuentos</span><span className={n(cot?.descuento ?? 0) > 0 ? "nv-desc" : ""}>{n(cot?.descuento ?? 0) > 0 ? `−${rd(cot!.descuento)}` : rd(0)}</span></div>
          <div className="nv-fila"><span>ITBIS</span><span>{rd(cot?.itbis ?? 0)}</span></div>
          <div className="nv-total"><span>Total</span><b>{rd(total)}</b></div>
          {aPlazos && !prev && <div className="nv-financ">{lite ? "A plazos: elija el plan y la inicial para ver las cuotas." : "Financiamiento: elija el plan y la inicial en la pestaña Financiamiento para ver las cuotas."}</div>}
          {aPlazos && prev && <div className="nv-financ">Inicial <b>{rd(prev.inicial)}</b> · se financia {rd(prev.financiado)} en {prev.plan.cuotas} cuotas de <b>{rd(prev.cuotaMonto)}</b>.</div>}
          {condicion === "CREDITO" && <div className="nv-financ">A crédito: el total queda como cuenta por cobrar de {cliente?.nombre ?? "el cliente"}.</div>}
        </div>
      </section>

      {cobrando && (
        <div className="nv-fondo" role="dialog" aria-modal="true" aria-label="Facturar y cobrar">
          <div className="nv-dialogo">
            <div className="nv-dialogo-cab">
              <div><p className="nv-antetitulo">{cajaCobro?.caja ?? "Caja"} · Facturar y cobrar</p><h2>{cliente?.nombre ?? "Venta de mostrador"}</h2></div>
              <button className="boton fantasma" aria-label="Cerrar" onClick={() => setCobrando(false)}>✕</button>
            </div>
            {lite
              ? <p className="suave pequeno" style={{ margin: "0 0 8px" }}>Comprobante: <b>{TIPOS.find((x) => x.id === tipo)?.nombre ?? tipo}</b></p>
              : <label className="campo"><span>Comprobante fiscal</span>
              <select value={tipo} onChange={(e) => setTipo(e.target.value)}>{TIPOS.filter((x) => x.id !== "SIN" || sinComprobante).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>
            </label>}
            <p className="suave pequeno" style={{ margin: "-4px 0 12px" }}>El e-NCF se toma al emitir la factura. Si cancela aquí, no se gasta ninguno.</p>
            <div className="nv-resumen">
              <div><span>Total de la factura</span><b>{rd(total)}</b></div>
              {plazosUnico && <div><span>Queda pendiente</span><b>{rd(Math.max(0, total - aCobrar))}</b></div>}
              <div><span>{plazosUnico ? "Se paga ahora (inicial)" : condicion === "CREDITO" ? "Queda a crédito" : "A cobrar"}</span><b className="nv-acobrar">{rd(aCobrar)}</b></div>
            </div>
            <h3 style={{ margin: "14px 0 8px" }}>Forma de pago</h3>
            {pagos.map((p, i) => (
              <div key={p.id} className="cab-compra" style={{ marginBottom: 8 }}>
                <label className="campo"><span>{unico ? "Forma de pago" : `Pago ${i + 1}`}</span>
                  <select value={p.forma} onChange={(e) => cambiarPago(p.id, { forma: e.target.value as PagoF["forma"] })}>{FORMAS.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}</select>
                </label>
                {!unico && <label className="campo"><span>Monto</span><span className="en-linea"><input className="numero" inputMode="decimal" value={p.monto} onChange={(e) => cambiarPago(p.id, { monto: limpiar(e.target.value) })} />
                  {falta > 0 && <button className="boton fantasma" title="Poner lo que falta" onClick={() => cambiarPago(p.id, { monto: (n(p.monto) + falta).toFixed(2) })}>+ resto</button>}</span></label>}
                {p.forma === "EFECTIVO" && <label className="campo"><span>Efectivo recibido</span><input className="numero" inputMode="decimal" value={p.recibido} placeholder={montoDe(p) ? rd(montoDe(p)) : ""} onChange={(e) => cambiarPago(p.id, { recibido: limpiar(e.target.value) })} /></label>}
                {(p.forma === "TARJETA" || p.forma === "TRANSFERENCIA" || p.forma === "OTRO") && <label className="campo"><span>Referencia (opcional)</span><input value={p.referencia} maxLength={60} onChange={(e) => cambiarPago(p.id, { referencia: e.target.value })} /></label>}
                {!unico && <button className="boton fantasma" aria-label="Quitar pago" onClick={() => setPagos((ps) => ps.filter((x) => x.id !== p.id))}>✕</button>}
              </div>
            ))}
            {!plazosUnico && montoCredito > 0 && cliente && puede("admin.cxc") && (planes.datos ?? []).some((p) => p.activo) && (
              <label className="campo"><span>Financiar el crédito en cuotas</span>
                <select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                  <option value="">No: queda como crédito normal ({cliente.nombre})</option>
                  {(planes.datos ?? []).filter((p) => p.activo).map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select></label>
            )}
            <div className="en-linea" style={{ flexWrap: "wrap", gap: 12 }}>
              <button className="boton" onClick={agregarPago} disabled={!total}>＋ Pago mixto</button>
              {!unico && <span className={falta === 0 ? "texto-ok" : "texto-alerta"}>{falta === 0 ? "Cobro completo" : falta > 0 ? `Faltan ${rd(falta)}` : `Se pasa por ${rd(-falta)}`}</span>}
              {cambio > 0 && <span>Devuelta: <b>{rd(cambio)}</b></span>}
            </div>
            {problemaCobrar && <p className="texto-alerta pequeno" style={{ margin: "10px 0 0" }}>{problemaCobrar}</p>}
            <div className="nv-dialogo-pie">
              <button className="boton primario nv-cobrar" disabled={!!problemaCobrar || guardando} onClick={crear}>{guardando ? "Emitiendo…" : "Emitir factura y cobrar"}</button>
              <button className="boton" onClick={() => setCobrando(false)}>Volver</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Borradores de venta del usuario: abrir uno lo carga en la pantalla de venta; al facturarlo o enviarlo a caja se borra solo. */
export function BorradoresVenta({ base, onAbrir }: { base: "/central/facturas" | "/central/ventas"; onAbrir: (id: string, datos: BaseDuplicada) => void }) {
  const r = useDatos<{ id: string; clienteNombre: string | null; lineas: number; total: string; datos: BaseDuplicada; actualizadoEn: string }[]>(`${base}/borradores`);
  const [msg, setMsg] = useState("");
  const borrar = async (id: string) => {
    if (!confirm("¿Borrar este borrador?")) return;
    try { await api(`${base}/borradores/${id}`, { metodo: "DELETE" }); await r.recargar(); } catch (e) { setMsg((e as Error).message); }
  };
  const cuando = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return (
    <div className="panel">
      <Aviso texto={r.error || msg} />
      {!r.datos?.length ? <p className="suave">No tiene borradores. En la venta, use «Guardar borrador» para dejarla a medias y terminarla después.</p> : (
        <div className="tabla-contenedor"><table className="tabla">
          <thead><tr><th>Cliente</th><th className="der">Líneas</th><th className="der">Total</th><th>Guardado</th><th /></tr></thead>
          <tbody>{r.datos.map((b) => (
            <tr key={b.id}>
              <td>{b.clienteNombre ?? <span className="suave">Sin cliente</span>}</td><td className="der">{b.lineas}</td><td className="der">{rd(b.total)}</td><td className="suave">{cuando(b.actualizadoEn)}</td>
              <td className="der"><button className="boton chico primario" onClick={() => onAbrir(b.id, b.datos)}>Abrir</button> <button className="boton chico" onClick={() => void borrar(b.id)}>Borrar</button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

interface PiezaVitrina {
  presentacionId: string; nombre: string; sku: string; imagen: string | null; categoria: string | null; modelo: string | null; color: string | null; material: string | null;
  ancho: string | null; alto: string | null; fondo: string | null; seArma: boolean | null; garantiaMeses: number; precio: string | null; precioVariable: boolean; existencia: string; combo: boolean;
  exhibicion?: { id: string; condicion: string; nota: string | null; precio: string; disponible: string }[];
}
/** Vitrina: catálogo con fotos para enseñarle al cliente (pensada para la tableta del vendedor). Tocar «Agregar» pone la pieza en la venta. */
function Vitrina({ base, cajaId, enVenta, onAgregar, onAgregarExhibicion, onCerrar }: { base: string; cajaId: string; enVenta: string[]; onAgregar: (presentacionId: string) => void;
  onAgregarExhibicion: (presentacionId: string, x: { id: string; precio: string; nota: string | null; condicion: string }) => void; onCerrar: () => void }) {
  const [q, setQ] = useState("");
  const [buscar, setBuscar] = useState("");
  const [categoria, setCategoria] = useState("");
  const [conExistencia, setConExistencia] = useState(true);
  const [ver, setVer] = useState<PiezaVitrina | null>(null);
  useEffect(() => { const t = setTimeout(() => setBuscar(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const r = useDatos<PiezaVitrina[]>(`${base}/vitrina?cajaId=${cajaId}${buscar ? `&q=${encodeURIComponent(buscar)}` : ""}${conExistencia ? "&conExistencia=1" : ""}`);
  const categorias = [...new Set((r.datos ?? []).map((x) => x.categoria).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b, "es"));
  const piezas = (r.datos ?? []).filter((x) => !categoria || x.categoria === categoria);
  const medidas = (x: PiezaVitrina) => [x.ancho, x.fondo, x.alto].every((v) => v) ? `${Number(x.ancho)} × ${Number(x.fondo)} × ${Number(x.alto)} cm` : null;
  const detalle = (x: PiezaVitrina) => [x.modelo, x.color, x.material].filter(Boolean).join(" · ");
  const foto = (x: PiezaVitrina, alto: number) => x.imagen
    ? <img src={x.imagen} alt={x.nombre} style={{ width: "100%", height: alto, objectFit: "contain", background: "var(--fondo-suave, #F3F6FA)", borderRadius: 8 }} />
    : <div style={{ height: alto, display: "grid", placeItems: "center", background: "var(--fondo-suave, #F3F6FA)", borderRadius: 8 }} className="suave">Sin foto</div>;
  const agregar = (x: PiezaVitrina) => { onAgregar(x.presentacionId); setVer(null); };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" style={{ width: "96%", maxWidth: 1100, maxHeight: "92vh", display: "flex", flexDirection: "column" }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="fila-acciones" style={{ marginTop: 0, flexWrap: "wrap", alignItems: "end" }}>
          <h3 style={{ margin: 0, marginRight: "auto" }}>Vitrina</h3>
          <label className="campo"><span>Buscar</span><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, modelo o color" autoFocus /></label>
          <label className="campo"><span>Categoría</span>
            <select value={categoria} onChange={(e) => setCategoria(e.target.value)}><option value="">Todas</option>{categorias.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="interruptor"><input type="checkbox" checked={conExistencia} onChange={(e) => setConExistencia(e.target.checked)} /><span>Solo lo que hay</span></label>
          <button className="boton" onClick={onCerrar}>Cerrar</button>
        </div>
        <Aviso texto={r.error} />
        <div style={{ overflow: "auto", flex: 1, marginTop: 8 }}>
          {!piezas.length ? <p className="suave">{r.datos ? "No hay productos con ese filtro." : "Cargando…"}</p> : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
              {piezas.map((x) => (
                <div key={x.presentacionId} className="tarjeta" style={{ padding: 10, display: "flex", flexDirection: "column", gap: 4 }}>
                  <button className="enlace" style={{ padding: 0 }} onClick={() => setVer(x)}>{foto(x, 140)}</button>
                  <b style={{ lineHeight: 1.2 }}>{x.nombre}</b>
                  {detalle(x) && <span className="suave pequeno">{detalle(x)}</span>}
                  <span style={{ fontSize: 18 }}><b>{x.precioVariable ? "Precio a convenir" : x.precio ? rd(x.precio) : "Sin precio"}</b></span>
                  <span className={Number(x.existencia) > 0 ? "suave pequeno" : "texto-alerta pequeno"}>{Number(x.existencia) > 0 ? `Hay ${Number(x.existencia)}` : "Agotado"}</span>
                  {(x.exhibicion ?? []).map((e) => (
                    <button key={e.id} className="boton chico" title={e.nota ?? undefined} onClick={() => { onAgregarExhibicion(x.presentacionId, e); setVer(null); }}>
                      {e.condicion === "DETALLE" ? "Con detalle" : "De exhibición"} · <b>{rd(e.precio)}</b>{Number(e.disponible) > 1 ? ` (${Number(e.disponible)})` : ""}</button>
                  ))}
                  <button className="boton primario chico" style={{ marginTop: "auto" }} disabled={!x.precio && !x.precioVariable} onClick={() => agregar(x)}>
                    {enVenta.includes(x.presentacionId) ? "Agregar otra" : "Agregar a la venta"}</button>
                </div>
              ))}
            </div>
          )}
        </div>
        {ver && (
          <div className="fondo-modal" onMouseDown={() => setVer(null)}>
            <div className="modal" style={{ maxWidth: 640, width: "94%" }} onMouseDown={(e) => e.stopPropagation()}>
              {foto(ver, 340)}
              <h3 style={{ margin: "10px 0 4px" }}>{ver.nombre}</h3>
              <p className="suave" style={{ margin: 0 }}>{[ver.categoria, detalle(ver)].filter(Boolean).join(" · ")}</p>
              {medidas(ver) && <p style={{ margin: "4px 0" }}>Medidas (ancho × fondo × alto): {medidas(ver)}</p>}
              {ver.seArma && <p style={{ margin: "4px 0" }}>Se arma en la casa del cliente.</p>}
              {ver.garantiaMeses > 0 && <p style={{ margin: "4px 0" }}>Garantía: {ver.garantiaMeses} {ver.garantiaMeses === 1 ? "mes" : "meses"}</p>}
              {(ver.exhibicion ?? []).map((e) => (
                <p key={e.id} style={{ margin: "4px 0" }}>{e.condicion === "DETALLE" ? "Pieza con detalle" : "Pieza de exhibición"}: <b>{rd(e.precio)}</b>{e.nota ? ` · ${e.nota}` : ""}{" "}
                  <button className="boton chico" onClick={() => { onAgregarExhibicion(ver.presentacionId, e); setVer(null); }}>Agregar esta pieza</button></p>
              ))}
              <p style={{ fontSize: 22, margin: "6px 0" }}><b>{ver.precioVariable ? "Precio a convenir" : ver.precio ? rd(ver.precio) : "Sin precio"}</b> <span className="suave pequeno">{Number(ver.existencia) > 0 ? `· hay ${Number(ver.existencia)}` : "· agotado"}</span></p>
              <div className="fila-acciones">
                <button className="boton primario" disabled={!ver.precio && !ver.precioVariable} onClick={() => agregar(ver)}>Agregar a la venta</button>
                <button className="boton" onClick={() => setVer(null)}>Volver</button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Cliente nuevo desde la factura: nombre, documento (con el nombre del padrón de la DGII si se encuentra) y teléfono */
function ClienteRapido({ inicial, onCerrar, onListo }: { inicial: { nombre: string; documento: string }; onCerrar: () => void; onListo: (c: ClienteB) => void }) {
  const [nombre, setNombre] = useState(inicial.nombre);
  const [documento, setDocumento] = useState(inicial.documento);
  const [telefono, setTelefono] = useState("");
  const [direccion, setDireccion] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  const num = documento.replace(/\D/g, "");
  const tipo = num.length === 9 ? "RNC" : num.length === 11 ? "CEDULA" : num ? "PASAPORTE" : "NINGUNO";
  useEffect(() => {
    setAviso(null);
    if (num.length !== 9 && num.length !== 11) return;
    const t = setTimeout(() => api<{ encontrado: { nombre: string; estado?: string | null } | null }>(`/central/rnc/${num}`).then((r) => {
      if (!r.encontrado) return setAviso("No está en el padrón de la DGII.");
      setAviso(`Padrón de la DGII: ${r.encontrado.nombre}${r.encontrado.estado && r.encontrado.estado !== "ACTIVO" ? ` (${r.encontrado.estado})` : ""}`);
      setNombre((n) => n.trim() ? n : r.encontrado!.nombre);
    }).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [num]);
  const guardar = async () => {
    setError("");
    try {
      const c = await api<ClienteB>("/central/clientes", { cuerpo: { nombre: nombre.trim(), tipoDocumento: tipo, documento: num ? (tipo === "PASAPORTE" ? documento.trim() : num) : null,
        telefono: telefono.trim() || null, direccion: direccion.trim() || null, ...(confirmar ? { confirmarDocumento: true } : {}) } });
      onListo(c);
    } catch (e) {
      const m = (e as Error).message;
      setError(m);
      if (/verific|no es válid|inválid/i.test(m)) setConfirmar(true);
    }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Cliente nuevo</h3>
        <label className="campo"><span>RNC o cédula (opcional)</span><input value={documento} maxLength={20} inputMode="numeric" onChange={(e) => setDocumento(e.target.value)} placeholder="Ej. 131566529 o 00100000001" /></label>
        {aviso && <p className="suave pequeno" style={{ marginTop: -4 }}>{aviso}</p>}
        <label className="campo"><span>Nombre o razón social</span><input autoFocus={!inicial.nombre} value={nombre} maxLength={120} onChange={(e) => setNombre(e.target.value)} /></label>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Teléfono</span><input value={telefono} maxLength={20} inputMode="tel" onChange={(e) => setTelefono(e.target.value)} /></label>
          <label className="campo" style={{ flex: "1 1 220px" }}><span>Dirección</span><input value={direccion} maxLength={250} onChange={(e) => setDireccion(e.target.value)} /></label>
        </div>
        <p className="suave pequeno">El límite de crédito y los demás datos se completan después en Clientes.</p>
        {error && <p className="error">{error}{confirmar ? " Si el documento está bien, pulse otra vez «Crear y usar»." : ""}</p>}
        <div className="fila-acciones"><button className="boton primario" disabled={nombre.trim().length < 3} onClick={guardar}>Crear y usar</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

/** Crédito del cliente en la venta: lista de precios, límite, lo que debe y lo que le queda disponible */
function CreditoCliente({ c, lista }: { c: ClienteB; lista: { nombre: string; nivel: number | null } | null }) {
  const limite = n(c.limiteCredito ?? 0);
  const saldo = n(c.saldo ?? 0);
  const disp = Math.round((limite - saldo) * 100) / 100;
  return (
    <div className="nv-credito">
      <div><span>Lista de precios</span><b>{lista?.nombre ?? (c.nivel ? `Precio ${c.nivel}` : "—")}</b></div>
      {/* Todo cliente tiene crédito: el límite se asigna después. Límite 0 = todavía sin límite (no tope) */}
      <div><span>Límite de crédito</span><b className={limite > 0 ? "" : "suave"} title={limite > 0 ? undefined : "Tiene crédito; el límite se asigna en Clientes"}>{limite > 0 ? rd(limite) : "Sin límite asignado"}</b></div>
      <div><span>Balance</span><b className={saldo > 0 ? "texto-alerta" : ""}>{rd(saldo)}</b></div>
      <div><span>Disponible</span><b className={limite > 0 && disp <= 0 ? "texto-alerta" : "texto-ok"}>{limite > 0 ? rd(Math.max(0, disp)) : "Sin tope"}</b></div>
      {(c.diasCredito ?? 0) > 0 && <div><span>Plazo</span><b>{c.diasCredito} días</b></div>}
    </div>
  );
}

/** Entrega a domicilio pedida en la venta */
interface EntregaF { fecha: string; franja: "MANANA" | "TARDE" | "DIA"; direccion: string; referencia: string; telefono: string; instrucciones: string }
const hoyLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10);
const manana = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60e3 + 86400e3).toISOString().slice(0, 10);
const fechaCorta = (f: string) => new Date(`${f}T12:00:00`).toLocaleDateString("es-DO", { weekday: "long", day: "numeric", month: "long" });
const cuerpoEntrega = (e: EntregaF) => ({
  fechaProgramada: e.fecha, franja: e.franja, direccion: e.direccion.trim(),
  ...(e.referencia.trim() ? { referencia: e.referencia.trim() } : {}), ...(e.telefono.trim() ? { telefono: e.telefono.trim() } : {}),
  ...(e.instrucciones.trim() ? { instrucciones: e.instrucciones.trim() } : {}),
});

function BloqueEntrega({ e, cliente, onCambio }: { e: EntregaF | null; cliente: ClienteB | null; onCambio: (e: EntregaF | null) => void }) {
  const poner = (c: Partial<EntregaF>) => e && onCambio({ ...e, ...c });
  return (
    <div className="nv-entrega">
      <label className="en-linea" style={{ gap: 8 }}>
        <input type="checkbox" checked={!!e} onChange={(x) => onCambio(x.target.checked
          ? { fecha: manana(), franja: "DIA", direccion: cliente?.direccion ?? "", referencia: "", telefono: cliente?.telefono ?? "", instrucciones: "" }
          : null)} />
        <b>Llevar a domicilio</b>
        <span className="suave pequeno">Al facturar queda programada en Entregas, con los artículos de la factura. El chofer se asigna allá.</span>
      </label>
      {e && (
        <div className="nv-entrega-campos">
          <label className="campo"><span>Fecha</span><input type="date" min={hoyLocal()} value={e.fecha} onChange={(x) => poner({ fecha: x.target.value })} /></label>
          <label className="campo"><span>Horario</span>
            <select value={e.franja} onChange={(x) => poner({ franja: x.target.value as EntregaF["franja"] })}>
              <option value="DIA">Todo el día</option><option value="MANANA">Mañana</option><option value="TARDE">Tarde</option>
            </select></label>
          <label className="campo"><span>Teléfono de contacto</span><input value={e.telefono} maxLength={30} inputMode="tel" onChange={(x) => poner({ telefono: x.target.value })} /></label>
          <label className="campo ancho"><span>Dirección de entrega</span><input value={e.direccion} maxLength={300} placeholder="Calle, número, sector, ciudad" onChange={(x) => poner({ direccion: x.target.value })} /></label>
          <label className="campo ancho"><span>Referencia</span><input value={e.referencia} maxLength={200} placeholder="Cerca de…, casa color…, apto…" onChange={(x) => poner({ referencia: x.target.value })} /></label>
          <label className="campo ancho"><span>Instrucciones</span><input value={e.instrucciones} maxLength={500} placeholder="Escaleras, armado, retirar el mueble viejo, hora preferida…" onChange={(x) => poner({ instrucciones: x.target.value })} /></label>
        </div>
      )}
    </div>
  );
}

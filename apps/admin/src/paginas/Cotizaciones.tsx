import { useEffect, useMemo, useState } from "react";
import { api, esLocal, puede, rd, num, hoy } from "../api";
import { NuevaFactura, type BaseDuplicada } from "./NuevaFactura";
import { imprimirCarta } from "../impresion";
import { EntregaEstimada } from "./EntregaEstimada";
import { Aviso, Encabezado, SelectorProducto, SelectorSucursal, useCatalogo, useDatos } from "../ui";

/**
 * Cotizaciones: se preparan con los precios del nivel del cliente, se envían por correo
 * (o se imprimen / guardan como PDF) y luego se marcan aceptadas o rechazadas.
 */
interface Fila { id: string; numero: number; clienteNombre: string; clienteCorreo: string | null; fecha: string; vence: string; estado: Estado; total: number; enviadaEn: string | null; vencida: boolean; pedidoPendiente?: boolean; origen?: string; facturada?: boolean }
type Estado = "BORRADOR" | "ENVIADA" | "ACEPTADA" | "RECHAZADA";
interface LineaC { presentacionId: string | null; descripcion: string; cantidad: number; precio: number; incluyeItbis: boolean; tasaItbis: number; descuento: number; total?: number; base?: number; itbis?: number }
interface Detalle {
  id: string; numero: number; clienteId: string | null; clienteNombre: string; clienteDocumento: string | null; clienteCorreo: string | null; clienteTelefono: string | null;
  fecha: string; vence: string; estado: Estado; notas: string | null; condiciones: string | null; subtotal: number; descuento: number; itbis: number; total: number;
  enviadaEn: string | null; enviadaA: string[] | null; pedidoId: string | null; pedidoNumero: string | null; lineas: LineaC[];
  /** ya se facturó (o se envió a caja): queda en el historial y no se vuelve a facturar; se duplica */
  facturada?: boolean; facturadaEn?: string | null;
  origen?: string; pedidoSolicitadoEn?: string | null; pedidoSolicitadoPor?: string | null; pedidoSolicitudNota?: string | null;
}
interface ClienteB { id: string; nombre: string; documento: string | null; correo: string | null; telefono: string | null; nivel: number | null }

const ETIQUETA: Record<Estado, string> = { BORRADOR: "Borrador", ENVIADA: "Enviada", ACEPTADA: "Aceptada", RECHAZADA: "Rechazada" };
const COLOR: Record<Estado, string> = { BORRADOR: "", ENVIADA: "aviso", ACEPTADA: "ok", RECHAZADA: "alerta" };
const num3 = (n: string) => num(Number(n));
const codigo = (n: number) => `COT-${String(n).padStart(4, "0")}`;
const sumarDias = (iso: string, d: number) => { const f = new Date(iso + "T12:00:00"); f.setDate(f.getDate() + d); return f.toISOString().slice(0, 10); };
const fechaCorta = (f: string) => new Date(f + "T12:00:00").toLocaleDateString("es-DO");

/** `soloEnviar`: abierta desde Vender (vendedor): la cotización aceptada se envía a caja en vez de cobrarse aquí */
export function Cotizaciones({ soloEnviar = false }: { soloEnviar?: boolean } = {}) {
  const [estado, setEstado] = useState("");
  const [q, setQ] = useState("");
  const [recarga, setRecarga] = useState(0);
  const [abierta, setAbierta] = useState<string | "nueva" | null>(null);
  const [copia, setCopia] = useState<Copia | null>(null); // «Duplicar como cotización»: la nueva nace con el cliente y las líneas de otra
  const lista = useDatos<Fila[]>(`/central/cotizaciones?${new URLSearchParams({ ...(estado ? { estado } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`, [recarga]);
  const edita = puede("admin.cotizaciones");

  if (abierta) return <Editor soloEnviar={soloEnviar} key={abierta + (copia ? "-copia" : "")} id={abierta === "nueva" ? null : abierta} copia={abierta === "nueva" ? copia ?? undefined : undefined}
    onCerrar={() => { setAbierta(null); setCopia(null); setRecarga((x) => x + 1); }}
    onDuplicar={(c) => { setCopia(c); setAbierta("nueva"); }} />;
  return (
    <>
      <Encabezado titulo="Cotizaciones" descripcion="Prepare la cotización con los precios del cliente y envíela por correo o WhatsApp.">
        {edita && <button className="boton primario" onClick={() => setAbierta("nueva")}>Nueva cotización</button>}
      </Encabezado>
      <div className="fila-acciones" style={{ marginBottom: 12 }}>
        <input placeholder="Buscar por cliente o número" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} />
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Todas</option>
          {(Object.keys(ETIQUETA) as Estado[]).map((e) => <option key={e} value={e}>{ETIQUETA[e]}</option>)}
        </select>
      </div>
      <div className="tabla-contenedor"><table className="tabla">
        <thead><tr><th>Número</th><th>Cliente</th><th>Fecha</th><th>Válida hasta</th><th>Estado</th><th className="der">Total</th><th /></tr></thead>
        <tbody>
          {lista.datos?.map((c) => (
            <tr key={c.id}>
              <td className="mono">{codigo(c.numero)}</td>
              <td>{c.clienteNombre}{c.origen === "COBRADOR" && <span className="suave pequeno"> · del cobrador</span>}{c.pedidoPendiente && <span className="pastilla aviso" style={{ marginLeft: 6 }}>Pide pedido</span>}</td>
              <td>{fechaCorta(c.fecha)}</td>
              <td>{fechaCorta(c.vence)}{c.vencida && <span className="texto-alerta pequeno"> · vencida</span>}</td>
              <td><span className={`pastilla ${COLOR[c.estado]}`}>{ETIQUETA[c.estado]}</span>{c.facturada && <span className="pastilla ok" style={{ marginLeft: 6 }}>Facturada</span>}</td>
              <td className="der">{rd(c.total)}</td>
              <td className="der"><button className="enlace" onClick={() => setAbierta(c.id)}>Abrir</button></td>
            </tr>
          ))}
          {lista.datos && !lista.datos.length && <tr><td colSpan={7} className="suave">Todavía no hay cotizaciones.</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}

/** Datos con los que nace una cotización duplicada (los precios se vuelven a leer: valen los de hoy) */
interface Copia { cab: { clienteId: string | null; clienteNombre: string; clienteDocumento: string; clienteCorreo: string; clienteTelefono: string; notas: string; condiciones: string }; lineas: LineaC[]; dias: number; de: string }

function Editor({ id, onCerrar, copia, onDuplicar, soloEnviar = false }: { id: string | null; onCerrar: () => void; copia?: Copia; onDuplicar: (c: Copia) => void; soloEnviar?: boolean }) {
  const { productos } = useCatalogo();
  const edita = puede("admin.cotizaciones");
  const det = useDatos<Detalle>(id ? `/central/cotizaciones/${id}` : null);
  const [cab, setCab] = useState({ clienteId: null as string | null, clienteNombre: "", clienteDocumento: "", clienteCorreo: "", clienteTelefono: "", fecha: hoy(), vence: sumarDias(hoy(), 15), notas: "", condiciones: "Precios sujetos a cambio sin previo aviso. Incluyen ITBIS donde aplica." });
  const [lineas, setLineas] = useState<LineaC[]>([]);
  const [estado, setEstado] = useState<Estado>("BORRADOR");
  const [numero, setNumero] = useState<number | null>(null);
  const [prod, setProd] = useState("");
  const [busca, setBusca] = useState("");
  const [encontrados, setEncontrados] = useState<ClienteB[]>([]);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [aPedido, setAPedido] = useState<{ sucursalId: string } | null>(null);
  const { sucursales } = useCatalogo();
  const [correo, setCorreo] = useState<{ para: string; mensaje: string } | null>(null);
  const bloqueada = estado === "ACEPTADA" || !edita;
  // Facturar: abre la pantalla de factura con el cliente y las líneas de la cotización (con los precios de hoy) y, al emitirla, la marca aceptada
  const [facturando, setFacturando] = useState<BaseDuplicada | null>(null);
  const puedeFacturar = esLocal() && puede("admin.facturas");
  const facturada = !!det.datos?.facturada;
  const duplicarCotizacion = () => {
    const dias = Math.max(1, Math.round((new Date(cab.vence + "T12:00:00").getTime() - new Date(cab.fecha + "T12:00:00").getTime()) / 86_400_000));
    onDuplicar({ cab: { clienteId: cab.clienteId, clienteNombre: cab.clienteNombre, clienteDocumento: cab.clienteDocumento, clienteCorreo: cab.clienteCorreo, clienteTelefono: cab.clienteTelefono, notas: cab.notas, condiciones: cab.condiciones },
      lineas: lineas.map(({ total: _t, base: _b, itbis: _i, ...l }) => l), dias, de: numero ? codigo(numero) : "la cotización" });
  };

  useEffect(() => {
    const d = det.datos;
    if (!d) return;
    setCab({ clienteId: d.clienteId, clienteNombre: d.clienteNombre, clienteDocumento: d.clienteDocumento ?? "", clienteCorreo: d.clienteCorreo ?? "", clienteTelefono: d.clienteTelefono ?? "", fecha: d.fecha, vence: d.vence, notas: d.notas ?? "", condiciones: d.condiciones ?? "" });
    setLineas(d.lineas); setEstado(d.estado); setNumero(d.numero);
  }, [det.datos]);

  // Cotización duplicada: mismo cliente, productos y cantidades; fecha de hoy, la misma validez y los precios de hoy
  useEffect(() => {
    if (!copia) return;
    setCab((x) => ({ ...x, ...copia.cab, fecha: hoy(), vence: sumarDias(hoy(), copia.dias) }));
    setLineas(copia.lineas.map((l) => ({ ...l, descuento: 0 })));
    void Promise.all(copia.lineas.map(async (l) => {
      if (!l.presentacionId) return { ...l, descuento: 0 };
      try {
        const r = await api<{ precio: number; incluyeItbis: boolean; tasaItbis: number }>(`/central/cotizaciones/precio?presentacionId=${l.presentacionId}${copia.cab.clienteId ? `&clienteId=${copia.cab.clienteId}` : ""}`);
        return { ...l, precio: r.precio, incluyeItbis: r.incluyeItbis, tasaItbis: r.tasaItbis, descuento: 0 };
      } catch { return { ...l, descuento: 0 }; }
    })).then(setLineas);
    setOk(`Copia de ${copia.de} con los precios de hoy. Revise y guarde para crear la cotización nueva.`);
  }, [copia]);

  useEffect(() => {
    if (busca.trim().length < 2) return setEncontrados([]);
    const t = setTimeout(() => api<ClienteB[]>(`/central/clientes?q=${encodeURIComponent(busca.trim())}`).then(setEncontrados).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [busca]);

  const elegirCliente = async (c: ClienteB) => {
    setCab((x) => ({ ...x, clienteId: c.id, clienteNombre: c.nombre, clienteDocumento: c.documento ?? "", clienteCorreo: c.correo ?? "", clienteTelefono: c.telefono ?? "" }));
    setBusca(""); setEncontrados([]);
    // Los precios se vuelven a leer con el nivel del cliente elegido
    setLineas(await Promise.all(lineas.map(async (l) => {
      if (!l.presentacionId) return l;
      try { const r = await api<{ precio: number }>(`/central/cotizaciones/precio?presentacionId=${l.presentacionId}&clienteId=${c.id}`); return { ...l, precio: r.precio }; } catch { return l; }
    })));
  };

  const agregar = async (presentacionId: string) => {
    const p = productos.find((x) => x.presentaciones.some((pr) => pr.id === presentacionId))!;
    const pr = p.presentaciones.find((x) => x.id === presentacionId)!;
    setProd("");
    try {
      const r = await api<{ precio: number; incluyeItbis: boolean; tasaItbis: number }>(`/central/cotizaciones/precio?presentacionId=${presentacionId}${cab.clienteId ? `&clienteId=${cab.clienteId}` : ""}`);
      setLineas((ls) => [...ls, { presentacionId, descripcion: `${p.nombre}${pr.nombre !== "Unidad" ? ` · ${pr.nombre}` : ""}`, cantidad: 1, precio: r.precio, incluyeItbis: r.incluyeItbis, tasaItbis: r.tasaItbis, descuento: 0 }]);
    } catch (e) { setMsg((e as Error).message); }
  };
  // Mueblería: ¿cuándo se puede entregar lo cotizado? (existencia + órdenes de compra en camino). Solo informa; no cambia la cotización.
  const [esMuebleria, setEsMuebleria] = useState(false);
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((r) => setEsMuebleria(r.tipoNegocio === "MUEBLERIA")).catch(() => {}); }, []);
  const [sucEntrega, setSucEntrega] = useState("");
  const sucursalEntrega = sucEntrega || sucursales[0]?.id || "";
  // Colecciones (mueblería): agrega de un clic todas las piezas de una colección (una sala completa); la cantidad y el precio se ajustan en cada línea
  const colecciones = useDatos<{ id: string; nombre: string; productos: number }[]>("/central/colecciones");
  const [colAgregando, setColAgregando] = useState(false);
  const agregarColeccion = async (coleccionId: string) => {
    if (!coleccionId) return;
    setColAgregando(true); setMsg("");
    try {
      const piezas = await api<{ presentacionId: string; nombre: string; presentacion: string }[]>(`/central/colecciones/${coleccionId}/productos`);
      if (!piezas.length) { setMsg("Esa colección no tiene piezas."); return; }
      const nuevas = await Promise.all(piezas.map(async (pz) => {
        const r = await api<{ precio: number; incluyeItbis: boolean; tasaItbis: number }>(`/central/cotizaciones/precio?presentacionId=${pz.presentacionId}${cab.clienteId ? `&clienteId=${cab.clienteId}` : ""}`);
        return { presentacionId: pz.presentacionId, descripcion: `${pz.nombre}${pz.presentacion !== "Unidad" ? ` · ${pz.presentacion}` : ""}`, cantidad: 1, precio: r.precio, incluyeItbis: r.incluyeItbis, tasaItbis: r.tasaItbis, descuento: 0 };
      }));
      setLineas((ls) => [...ls, ...nuevas]);
    } catch (e) { setMsg((e as Error).message); }
    finally { setColAgregando(false); }
  };
  const producto = productos.find((p) => p.id === prod);
  useEffect(() => { if (producto && producto.presentaciones.length === 1) void agregar(producto.presentaciones[0]!.id); }, [prod]); // eslint-disable-line react-hooks/exhaustive-deps
  const fijar = (i: number, c: Partial<LineaC>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...c } : l)));

  const calc = useMemo(() => lineas.map((l) => {
    const bruto = Math.round(l.cantidad * l.precio * 100) / 100;
    const neto = Math.max(0, bruto - l.descuento);
    const total = l.incluyeItbis ? neto : Math.round(neto * (1 + l.tasaItbis) * 100) / 100;
    return { total };
  }), [lineas]);
  const total = calc.reduce((s, c) => s + c.total, 0);

  const cuerpo = () => ({
    ...cab, clienteDocumento: cab.clienteDocumento || null, clienteCorreo: cab.clienteCorreo || null, clienteTelefono: cab.clienteTelefono || null,
    notas: cab.notas || null, condiciones: cab.condiciones || null,
    lineas: lineas.map((l) => ({ presentacionId: l.presentacionId, descripcion: l.descripcion, cantidad: l.cantidad, precio: l.precio, incluyeItbis: l.incluyeItbis, tasaItbis: l.tasaItbis, descuento: l.descuento })),
  });
  /** Abre WhatsApp con la cotización escrita (número, piezas, total y vigencia). Sin teléfono, WhatsApp deja escoger el contacto. */
  const porWhatsApp = () => {
    const d = cab.clienteTelefono.replace(/\D/g, "");
    const max = 25;
    const piezas = lineas.slice(0, max).map((l, i) => `${i + 1}. ${l.descripcion} × ${l.cantidad} — ${rd(calc[i]?.total ?? 0)}`);
    if (lineas.length > max) piezas.push(`… y ${lineas.length - max} más`);
    const texto = [`Hola${cab.clienteNombre ? `, ${cab.clienteNombre}` : ""}. Le enviamos su cotización ${numero ? codigo(numero) : ""}:`.replace(" :", ":"), "", ...piezas, "", `Total: ${rd(total)}`, `Válida hasta el ${fechaCorta(cab.vence)}.`, "", "Quedamos atentos a sus comentarios."].join("\n");
    window.open(`https://wa.me/${d.length >= 10 ? (d.length === 10 ? "1" + d : d) : ""}?text=${encodeURIComponent(texto)}`, "_blank", "noopener");
  };
  const guardar = async (): Promise<string | null> => {
    setGuardando(true); setMsg(""); setOk("");
    try {
      const r = id ? await api<Detalle>(`/central/cotizaciones/${id}`, { metodo: "PUT", cuerpo: cuerpo() }) : await api<Detalle>("/central/cotizaciones", { cuerpo: cuerpo() });
      setOk(`Guardada como ${codigo(r.numero)}.`);
      if (!id) { onCerrar(); }
      return r.id;
    } catch (e) { setMsg((e as Error).message); return null; }
    finally { setGuardando(false); }
  };
  const valida = cab.clienteNombre.trim().length >= 2 && lineas.length > 0 && lineas.every((l) => l.cantidad > 0 && l.descripcion.trim());

  const enviar = async () => {
    if (!id || !correo) return;
    setMsg("");
    try {
      if (!(await guardar())) return;
      await api(`/central/cotizaciones/${id}/enviar`, { cuerpo: { para: correo.para.split(/[,;\s]+/).filter(Boolean), mensaje: correo.mensaje || undefined } });
      setCorreo(null); setOk("Cotización enviada."); det.recargar();
    } catch (e) { setMsg((e as Error).message); }
  };
  const convertir = async () => {
    if (!id || !aPedido) return;
    setMsg("");
    try {
      if (!(await guardar())) return;
      const r = await api<{ numero: string; lineasSinProducto: number }>(`/central/cotizaciones/${id}/pedido`, { cuerpo: { sucursalId: aPedido.sucursalId } });
      setAPedido(null);
      setOk(`Pedido ${r.numero} creado. Ya aparece en Pedidos de clientes para alistarlo y facturarlo desde la caja.${r.lineasSinProducto ? ` ${r.lineasSinProducto} línea(s) sin producto del inventario no se incluyeron.` : ""}`);
      det.recargar();
    } catch (e) { setMsg((e as Error).message); }
  };
  const cambiarEstado = async (e: Estado) => { try { await api(`/central/cotizaciones/${id}/estado`, { metodo: "PUT", cuerpo: { estado: e } }); det.recargar(); } catch (x) { setMsg((x as Error).message); } };

  const imprimir = () => {
    let baseTotal = 0, itbisTotal = 0;
    lineas.forEach((l, i) => { const t = calc[i]!.total; const b = t / (1 + l.tasaItbis); baseTotal += b; itbisTotal += t - b; });
    void imprimirCarta({
      titulo: "COTIZACIÓN", numero: numero ? codigo(numero) : "Borrador",
      datos: [["Fecha", fechaCorta(cab.fecha)], ["Válida hasta", fechaCorta(cab.vence)]],
      etiquetaCliente: "Cotizado a",
      cliente: { nombre: cab.clienteNombre, documento: cab.clienteDocumento, telefono: cab.clienteTelefono, correo: cab.clienteCorreo },
      lineas: lineas.map((l, i) => ({ descripcion: l.descripcion, cantidad: num(l.cantidad), precio: rd(l.precio), descuento: l.descuento ? rd(l.descuento) : undefined, total: rd(calc[i]!.total) })),
      totales: [["Subtotal", rd(baseTotal)], ["ITBIS", rd(itbisTotal)]],
      total: [lineas.some((l) => l.incluyeItbis) ? "Total (ITBIS incluido)" : "Total", rd(total)],
      notas: cab.notas, pie: [cab.condiciones ?? ""],
    });
  };

  if (facturando) return (
    <NuevaFactura duplicarDe={facturando} soloEnviar={soloEnviar} onCerrar={() => setFacturando(null)}
      onCreada={() => {
        const cotizada = !!facturando.cotizacionId;
        setFacturando(null);
        det.recargar();
        setOk(cotizada ? "Factura emitida. La cotización quedó facturada y en el historial del cliente." : "Factura emitida a los precios de hoy. La encuentra en Facturas.");
      }} />
  );
  /** `aPrecioCotizado`: facturar esta cotización (una sola vez); si no, es «Duplicar como factura»: una factura nueva a los precios de hoy */
  const abrirFactura = (aPrecioCotizado: boolean) => {
    const conProducto = lineas.filter((l) => l.presentacionId);
    if (!conProducto.length) { setMsg("Ninguna línea tiene producto del inventario: agréguelas desde Facturas."); return; }
    setFacturando({
      tipo: "", notas: cab.notas || null, ...(aPrecioCotizado && id ? { cotizacionId: id } : {}),
      cliente: cab.clienteId ? { id: cab.clienteId, nombre: cab.clienteNombre, documento: cab.clienteDocumento || null, telefono: cab.clienteTelefono || null, correo: cab.clienteCorreo || null } : null,
      lineas: conProducto.map((l) => ({ presentacionId: l.presentacionId!, nombre: l.descripcion, cantidad: String(l.cantidad), descuento: "0" })), // el descuento cotizado ya va en el precio
    });
  };

  return (
    <>
      <div className="migas"><button className="enlace" onClick={onCerrar}>Cotizaciones</button><span>/</span><span>{numero ? codigo(numero) : "Nueva cotización"}</span></div>
      <Encabezado titulo={numero ? `Cotización ${codigo(numero)}` : "Nueva cotización"} descripcion={estado !== "BORRADOR" ? `Estado: ${ETIQUETA[estado]}${det.datos?.enviadaA?.length ? ` · enviada a ${det.datos.enviadaA.join(", ")}` : ""}` : undefined}>
        {id && <button className="boton" onClick={imprimir} disabled={!lineas.length}>Imprimir / PDF</button>}
        {id && edita && <button className="boton" disabled={!valida} onClick={() => setCorreo({ para: cab.clienteCorreo, mensaje: "" })}>Enviar por correo</button>}
        {id && edita && <button className="boton" disabled={!valida} onClick={porWhatsApp}>Enviar por WhatsApp</button>}
        {!bloqueada && <button className="boton primario" disabled={!valida || guardando} onClick={() => void guardar()}>{guardando ? "Guardando…" : "Guardar"}</button>}
      </Encabezado>
      {det.datos?.pedidoSolicitadoEn && !det.datos.pedidoId && (
        <div className="aviso">{det.datos.pedidoSolicitadoPor ?? "El vendedor"} pidió convertir esta cotización en pedido ({fechaCorta(det.datos.pedidoSolicitadoEn)}){det.datos.pedidoSolicitudNota ? `: ${det.datos.pedidoSolicitudNota}` : ""}. Revise los precios y use «Convertir en pedido» para aprobarla.</div>
      )}
      <Aviso texto={msg} />
      {ok && <p className="texto-ok">{ok}</p>}

      <div className="panel">
        <div className="tres-col">
          <label className="campo"><span>Cliente (busque uno registrado o escriba el nombre)</span>
            <input value={cab.clienteId ? cab.clienteNombre : busca || cab.clienteNombre} disabled={bloqueada}
              onChange={(e) => { setBusca(e.target.value); setCab({ ...cab, clienteId: null, clienteNombre: e.target.value }); }} placeholder="Nombre, RNC o teléfono" />
            {encontrados.length > 0 && (
              <div className="desplegable">{encontrados.slice(0, 8).map((c) => (
                <button key={c.id} onMouseDown={() => void elegirCliente(c)}>{c.nombre} <span className="suave">{c.documento ?? ""}{c.nivel ? ` · Precio ${c.nivel}` : ""}</span></button>
              ))}</div>
            )}
          </label>
          <label className="campo"><span>Documento (RNC / cédula)</span><input value={cab.clienteDocumento} disabled={bloqueada} onChange={(e) => setCab({ ...cab, clienteDocumento: e.target.value })} /></label>
          <label className="campo"><span>Correo</span><input type="email" value={cab.clienteCorreo} disabled={bloqueada} onChange={(e) => setCab({ ...cab, clienteCorreo: e.target.value })} /></label>
          <label className="campo"><span>Teléfono</span><input value={cab.clienteTelefono} disabled={bloqueada} onChange={(e) => setCab({ ...cab, clienteTelefono: e.target.value })} /></label>
          <label className="campo"><span>Fecha</span><input type="date" value={cab.fecha} disabled={bloqueada} onChange={(e) => setCab({ ...cab, fecha: e.target.value })} /></label>
          <label className="campo"><span>Válida hasta</span><input type="date" value={cab.vence} min={cab.fecha} disabled={bloqueada} onChange={(e) => setCab({ ...cab, vence: e.target.value })} /></label>
        </div>
      </div>

      <div className="panel">
        <div className="encabezado-sub">
          <h3>Productos</h3>
          {!bloqueada && (
            <div className="agregar-linea">
              <SelectorProducto valor={prod} onCambio={setProd} placeholder="Agregar producto…" />
              {!!colecciones.datos?.length && (
                <select value="" disabled={colAgregando} aria-label="Agregar una colección completa" onChange={(e) => void agregarColeccion(e.target.value)}>
                  <option value="">{colAgregando ? "Agregando…" : "Agregar colección completa…"}</option>
                  {colecciones.datos.filter((c) => c.productos > 0).map((c) => <option key={c.id} value={c.id}>{c.nombre} ({c.productos})</option>)}
                </select>
              )}
              {producto && producto.presentaciones.length > 1 && (
                <div className="chips">{producto.presentaciones.map((pr) => <button key={pr.id} className="chip" onClick={() => void agregar(pr.id)}>{pr.nombre}{Number(pr.factor) > 1 ? ` (${num3(pr.factor)})` : ""}</button>)}</div>
              )}
            </div>
          )}
        </div>
        {lineas.length === 0 ? <p className="suave">Agregue los productos a cotizar.</p> : (
          <div className="tabla-contenedor">
            <table className="tabla tabla-edicion">
              <thead><tr><th>Descripción</th><th className="der">Cantidad</th><th className="der">Precio</th><th className="der">Descuento</th><th className="der">Total</th><th /></tr></thead>
              <tbody>
                {lineas.map((l, i) => (
                  <tr key={i}>
                    <td><input value={l.descripcion} disabled={bloqueada} onChange={(e) => fijar(i, { descripcion: e.target.value })} />
                      <small className="suave">{l.incluyeItbis ? "Precio con ITBIS" : "Precio sin ITBIS"} · {Math.round(l.tasaItbis * 100)} %</small></td>
                    <td className="der" style={{ width: 100 }}><input className="numero" inputMode="decimal" value={l.cantidad || ""} disabled={bloqueada} onChange={(e) => fijar(i, { cantidad: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} /></td>
                    <td className="der" style={{ width: 120 }}><input className="numero" inputMode="decimal" value={l.precio || ""} disabled={bloqueada} onChange={(e) => fijar(i, { precio: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} /></td>
                    <td className="der" style={{ width: 110 }}><input className="numero" inputMode="decimal" value={l.descuento || ""} disabled={bloqueada} onChange={(e) => fijar(i, { descuento: Number(e.target.value.replace(/[^\d.]/g, "")) || 0 })} /></td>
                    <td className="der">{rd(calc[i]!.total)}</td>
                    <td>{!bloqueada && <button className="enlace" onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))}>Quitar</button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td colSpan={4} className="der"><b>Total</b></td><td className="der"><b>{rd(total)}</b></td><td /></tr></tfoot>
            </table>
          </div>
        )}
      </div>

      {esMuebleria && lineas.some((l) => l.presentacionId) && (
        <div>
          {sucursales.length > 1 && <label className="campo"><span>Sucursal desde la que se entrega</span><SelectorSucursal valor={sucursalEntrega} onCambio={setSucEntrega} todas={false} /></label>}
          <EntregaEstimada sucursalId={sucursalEntrega}
            lineas={lineas.filter((l) => l.presentacionId).map((l) => ({ presentacionId: l.presentacionId!, cantidad: Number(l.cantidad) || 0 }))}
            nombres={Object.fromEntries(lineas.filter((l) => l.presentacionId).map((l) => [l.presentacionId!, l.descripcion]))} />
        </div>
      )}

      <div className="panel">
        <label className="campo"><span>Notas para el cliente</span><input value={cab.notas} disabled={bloqueada} onChange={(e) => setCab({ ...cab, notas: e.target.value })} /></label>
        <label className="campo"><span>Condiciones</span><textarea rows={3} value={cab.condiciones} disabled={bloqueada} onChange={(e) => setCab({ ...cab, condiciones: e.target.value })} /></label>
      </div>

      {id && edita && (
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          {facturada && <span className="texto-ok">Facturada{det.datos?.facturadaEn ? ` el ${new Date(det.datos.facturadaEn).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" })}` : ""}: queda en el historial del cliente.</span>}
          {!facturada && estado !== "ACEPTADA" && <button className="boton" onClick={() => cambiarEstado("ACEPTADA")}>Marcar aceptada</button>}
          {!facturada && estado !== "RECHAZADA" && estado !== "ACEPTADA" && <button className="boton" onClick={() => cambiarEstado("RECHAZADA")}>Marcar rechazada</button>}
          {!facturada && (estado === "RECHAZADA" || estado === "ACEPTADA") && <button className="boton" onClick={() => cambiarEstado("BORRADOR")}>Reabrir como borrador</button>}
          {!facturada && puedeFacturar && estado !== "RECHAZADA" && <button className="boton primario" disabled={guardando} onClick={() => abrirFactura(true)} title="Abre la factura con estas líneas; mientras la cotización esté vigente se cobran sus precios">Facturar</button>}
          <button className="boton" onClick={duplicarCotizacion} title="Cotización nueva con el mismo cliente y productos, a los precios de hoy">Duplicar como cotización</button>
          {puedeFacturar && <button className="boton" onClick={() => abrirFactura(false)} title="Factura nueva con el mismo cliente y productos, a los precios de hoy">Duplicar como factura</button>}
          {!facturada && !det.datos?.pedidoId && estado !== "RECHAZADA" && <button className="boton primario" onClick={() => setAPedido({ sucursalId: sucursales[0]?.id ?? "" })}>Convertir en pedido</button>}
          {det.datos?.pedidoId && <span className="suave">Convertida en el pedido <b>{det.datos.pedidoNumero}</b> · <a href="#pedidos">ver pedidos</a></span>}
          {estado === "BORRADOR" && <button className="enlace texto-alerta" onClick={async () => { if (confirm("¿Borrar este borrador?")) { await api(`/central/cotizaciones/${id}`, { metodo: "DELETE" }); onCerrar(); } }}>Borrar borrador</button>}
        </div>
      )}

      {aPedido && (
        <div className="fondo-modal" onClick={() => setAPedido(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Convertir en pedido de cliente</h3>
            <p className="suave">Se crea el pedido con los productos y cantidades de esta cotización y se marca como aceptada. Los precios se cobran al facturar en la caja, con los precios de ese momento.</p>
            <label className="campo"><span>Sucursal que lo prepara</span><SelectorSucursal valor={aPedido.sucursalId} onCambio={(v) => setAPedido({ sucursalId: v })} todas={false} /></label>
            <div className="acciones-modal">
              <button className="boton" onClick={() => setAPedido(null)}>Cancelar</button>
              <button className="boton primario" disabled={!aPedido.sucursalId} onClick={convertir}>Crear pedido</button>
            </div>
          </div>
        </div>
      )}
      {correo && (
        <div className="fondo-modal" onClick={() => setCorreo(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Enviar cotización por correo</h3>
            <label className="campo"><span>Para (separe varias con coma)</span><input autoFocus type="email" multiple value={correo.para} onChange={(e) => setCorreo({ ...correo, para: e.target.value })} /></label>
            <label className="campo"><span>Mensaje (opcional)</span><textarea rows={4} value={correo.mensaje} onChange={(e) => setCorreo({ ...correo, mensaje: e.target.value })} placeholder="Estimado cliente, le enviamos la cotización solicitada…" /></label>
            <div className="acciones-modal">
              <button className="boton" onClick={() => setCorreo(null)}>Cancelar</button>
              <button className="boton primario" disabled={!correo.para.trim()} onClick={enviar}>Enviar</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

import { useEffect, useMemo, useState } from "react";
import { api, puede, rd, num, hoy } from "../api";
import { imprimirCarta } from "../impresion";
import { Aviso, Encabezado, SelectorProducto, SelectorSucursal, useCatalogo, useDatos } from "../ui";

/**
 * Órdenes de compra a proveedores (mueblería): lo que se le pide al proveedor y cuándo se espera.
 * La orden no mueve inventario: la mercancía entra por «Compras» (la factura del proveedor) y aquí se registra la recepción, que
 * crea esa compra y la vincula a la orden para ir marcando lo recibido.
 */
type Estado = "BORRADOR" | "ENVIADA" | "PARCIAL" | "RECIBIDA" | "CANCELADA";
interface Fila { id: string; codigo: string; sucursal: string; proveedor: string; estado: Estado; fechaEstimada: string | null; atrasada: boolean; total: number; pendientes: number }
interface Linea { presentacionId: string; descripcion: string; cantidad: string; costoEstimado: string; recibido?: number }
interface Detalle { id: string; codigo: string; sucursalId: string; proveedorId: string; proveedor: string; estado: Estado; notas: string | null; fechaPedido: string; fechaEstimada: string | null; items: { presentacionId: string; descripcion: string; cantidad: number; costoEstimado: number; recibido: number }[]; compras: { id: string; numeroFactura: string | null; fecha: string; total: number }[] }

const ETIQUETA: Record<Estado, string> = { BORRADOR: "Borrador", ENVIADA: "Enviada", PARCIAL: "Recibida en parte", RECIBIDA: "Recibida", CANCELADA: "Cancelada" };
const COLOR: Record<Estado, string> = { BORRADOR: "", ENVIADA: "aviso", PARCIAL: "aviso", RECIBIDA: "ok", CANCELADA: "alerta" };
/** Texto de un campo numérico → número (vacío o inválido = 0) */
const n = (v: string | number) => Number(v) || 0;
const fecha = (s: string | null) => (s ? s.split("-").reverse().join("/") : "—");

export function OrdenesCompra() {
  const [filtro, setFiltro] = useState("ABIERTAS");
  const [recarga, setRecarga] = useState(0);
  const [abierta, setAbierta] = useState<string | "nueva" | null>(null);
  const lista = useDatos<Fila[]>(`/central/ordenes-compra?estado=${filtro}`, [recarga, filtro]);
  const edita = puede("admin.compras");
  if (abierta) return <Editor id={abierta === "nueva" ? null : abierta} onCerrar={() => { setAbierta(null); setRecarga((x) => x + 1); }} />;
  return (
    <>
      <Encabezado titulo="Órdenes de compra" descripcion="Lo que le pide a sus proveedores y cuándo lo espera. Al llegar la mercancía, registre la recepción desde la orden.">
        {edita && <button className="boton primario" onClick={() => setAbierta("nueva")}>Nueva orden</button>}
      </Encabezado>
      <div className="fila-acciones" style={{ marginBottom: 12 }}>
        <select value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Estado">
          <option value="ABIERTAS">Abiertas</option>
          {(Object.keys(ETIQUETA) as Estado[]).map((e) => <option key={e} value={e}>{ETIQUETA[e]}</option>)}
        </select>
      </div>
      {lista.error && <Aviso texto={lista.error} />}
      <div className="tabla-contenedor"><table className="tabla">
        <thead><tr><th>Orden</th><th>Proveedor</th><th>Estado</th><th>Se espera</th><th className="der">Total estimado</th><th /></tr></thead>
        <tbody>
          {lista.datos?.map((o) => (
            <tr key={o.id}>
              <td className="mono">{o.codigo}<div className="suave pequeno">{o.sucursal}</div></td>
              <td>{o.proveedor}</td>
              <td><span className={`pastilla ${COLOR[o.estado]}`}>{ETIQUETA[o.estado]}</span></td>
              <td>{fecha(o.fechaEstimada)}{o.atrasada && <span className="texto-alerta pequeno"> · atrasada</span>}</td>
              <td className="der">{rd(o.total)}</td>
              <td className="der"><button className="enlace" onClick={() => setAbierta(o.id)}>Abrir</button></td>
            </tr>
          ))}
          {lista.datos && !lista.datos.length && <tr><td colSpan={6} className="suave">No hay órdenes en este estado.</td></tr>}
        </tbody>
      </table></div>
    </>
  );
}

function Editor({ id, onCerrar }: { id: string | null; onCerrar: () => void }) {
  const { productos, sucursales } = useCatalogo();
  const edita = puede("admin.compras");
  const aux = useDatos<{ proveedores: { id: string; nombre: string }[] }>("/central/productos-auxiliares");
  const det = useDatos<Detalle>(id ? `/central/ordenes-compra/${id}` : null);
  const [cab, setCab] = useState({ sucursalId: sucursales[0]?.id ?? "", proveedorId: "", fechaEstimada: "", notas: "" });
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [estado, setEstado] = useState<Estado>("BORRADOR");
  const [codigo, setCodigo] = useState("");
  const [prod, setProd] = useState("");
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [recibiendo, setRecibiendo] = useState(false);

  useEffect(() => {
    const d = det.datos;
    if (!d) return;
    setCab({ sucursalId: d.sucursalId, proveedorId: d.proveedorId, fechaEstimada: d.fechaEstimada ?? "", notas: d.notas ?? "" });
    setLineas(d.items.map((i) => ({ presentacionId: i.presentacionId, descripcion: i.descripcion, cantidad: String(i.cantidad), costoEstimado: String(i.costoEstimado), recibido: i.recibido })));
    setEstado(d.estado); setCodigo(d.codigo);
  }, [det.datos]);

  const borrador = !id || estado === "BORRADOR";
  const cerrada = estado === "RECIBIDA" || estado === "CANCELADA";
  const total = useMemo(() => lineas.reduce((s, l) => s + n(l.cantidad) * n(l.costoEstimado), 0), [lineas]);
  const valida = !!cab.sucursalId && !!cab.proveedorId && lineas.length > 0 && lineas.every((l) => n(l.cantidad) > 0);

  const agregar = (presentacionId: string) => {
    setProd("");
    const p = productos.find((x) => x.presentaciones.some((pr) => pr.id === presentacionId));
    const pr = p?.presentaciones.find((x) => x.id === presentacionId);
    if (!p || !pr) return;
    if (lineas.some((l) => l.presentacionId === presentacionId)) { setMsg("Esa pieza ya está en la orden: cambie su cantidad."); return; }
    setMsg("");
    setLineas((ls) => [...ls, { presentacionId, descripcion: `${p.nombre}${pr.nombre !== "Unidad" ? ` · ${pr.nombre}` : ""}`, cantidad: "1", costoEstimado: "0" }]);
  };
  /** Suma lo que falta pedir para los apartados de clientes (pedidos especiales) que no alcanza con la existencia ni con lo ya pedido */
  const agregarFaltantes = async () => {
    setMsg(""); setOk("");
    try {
      const r = await api<{ presentacionId: string; descripcion: string; faltante: number }[]>(`/central/ordenes-compra/por-pedir?sucursalId=${cab.sucursalId}${id ? `&excluirOrden=${id}` : ""}`);
      const nuevas = r.filter((x) => !lineas.some((l) => l.presentacionId === x.presentacionId));
      if (!r.length) { setOk("No falta pedir nada para los clientes: lo apartado alcanza con la existencia y las órdenes abiertas."); return; }
      if (!nuevas.length) { setOk("Esas piezas ya están en esta orden."); return; }
      setLineas((ls) => [...ls, ...nuevas.map((x) => ({ presentacionId: x.presentacionId, descripcion: x.descripcion, cantidad: String(x.faltante), costoEstimado: "0" }))]);
      setOk(`${nuevas.length} pieza(s) agregada(s): revise cantidades y costos.`);
    } catch (e) { setMsg((e as Error).message); }
  };
  const producto = productos.find((p) => p.id === prod);
  useEffect(() => { if (producto && producto.presentaciones.length === 1) agregar(producto.presentaciones[0]!.id); }, [prod]); // eslint-disable-line react-hooks/exhaustive-deps
  const fijar = (i: number, c: Partial<Linea>) => setLineas((ls) => ls.map((l, j) => (j === i ? { ...l, ...c } : l)));

  const cuerpo = () => ({
    sucursalId: cab.sucursalId, proveedorId: cab.proveedorId, fechaEstimada: cab.fechaEstimada || null, notas: cab.notas.trim() || null,
    items: lineas.map((l) => ({ presentacionId: l.presentacionId, cantidad: String(n(l.cantidad)), costoEstimado: String(n(l.costoEstimado)) })),
  });
  const guardar = async () => {
    setGuardando(true); setMsg(""); setOk("");
    try {
      if (id) { await api(`/central/ordenes-compra/${id}`, { metodo: "PUT", cuerpo: cuerpo() }); setOk("Orden guardada."); det.recargar(); }
      else { await api("/central/ordenes-compra", { cuerpo: cuerpo() }); onCerrar(); }
    } catch (e) { setMsg((e as Error).message); }
    finally { setGuardando(false); }
  };
  const cambiarEstado = async (e: "ENVIADA" | "CANCELADA") => {
    setMsg(""); setOk("");
    try { await api(`/central/ordenes-compra/${id}/estado`, { cuerpo: { estado: e } }); det.recargar(); } catch (x) { setMsg((x as Error).message); }
  };
  const imprimir = () => {
    const prov = aux.datos?.proveedores.find((p) => p.id === cab.proveedorId)?.nombre ?? "";
    void imprimirCarta({
      titulo: "ORDEN DE COMPRA", numero: codigo || "Borrador",
      datos: [["Fecha", fecha(det.datos?.fechaPedido ?? hoy())], ["Se espera", fecha(cab.fechaEstimada || null)]],
      etiquetaCliente: "Proveedor", cliente: { nombre: prov, documento: "", telefono: "", correo: "" },
      lineas: lineas.map((l) => ({ descripcion: l.descripcion, cantidad: num(n(l.cantidad)), precio: n(l.costoEstimado) ? rd(n(l.costoEstimado)) : "", total: n(l.costoEstimado) ? rd(n(l.cantidad) * n(l.costoEstimado)) : "" })),
      totales: [], total: ["Total estimado (sin ITBIS)", rd(total)], notas: cab.notas, pie: [],
    });
  };

  return (
    <>
      <div className="migas"><button className="enlace" onClick={onCerrar}>Órdenes de compra</button><span>/</span><span>{codigo || "Nueva orden"}</span></div>
      <Encabezado titulo={codigo ? `Orden ${codigo}` : "Nueva orden de compra"} descripcion={id ? `Estado: ${ETIQUETA[estado]}` : undefined}>
        {id && <button className="boton" onClick={imprimir} disabled={!lineas.length}>Imprimir / PDF</button>}
        {id && edita && estado === "BORRADOR" && <button className="boton" onClick={() => void cambiarEstado("ENVIADA")}>Marcar como enviada</button>}
        {id && edita && (estado === "ENVIADA" || estado === "PARCIAL") && <button className="boton primario" onClick={() => setRecibiendo(true)}>Registrar recepción</button>}
        {id && edita && !cerrada && <button className="boton fantasma" onClick={() => void cambiarEstado("CANCELADA")}>Cancelar orden</button>}
        {edita && !cerrada && <button className="boton primario" disabled={!valida || guardando} onClick={() => void guardar()}>{guardando ? "Guardando…" : "Guardar"}</button>}
      </Encabezado>
      {det.error && <Aviso texto={det.error} />}
      <Aviso texto={msg} />
      <Aviso texto={ok} tipo="ok" />
      <div className="panel">
        <div className="tres-col">
          <label className="campo"><span>Proveedor</span>
            <select value={cab.proveedorId} disabled={!borrador || !edita} onChange={(e) => setCab({ ...cab, proveedorId: e.target.value })}>
              <option value="">Elija el proveedor…</option>
              {aux.datos?.proveedores.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </label>
          <label className="campo"><span>Sucursal que recibe</span><SelectorSucursal valor={cab.sucursalId} onCambio={(v) => setCab({ ...cab, sucursalId: v })} todas={false} /></label>
          <label className="campo"><span>Fecha en que se espera</span><input type="date" min={hoy()} value={cab.fechaEstimada} disabled={cerrada || !edita} onChange={(e) => setCab({ ...cab, fechaEstimada: e.target.value })} /></label>
        </div>
        <label className="campo"><span>Notas para el proveedor</span><textarea rows={2} maxLength={500} value={cab.notas} disabled={cerrada || !edita} onChange={(e) => setCab({ ...cab, notas: e.target.value })} /></label>
      </div>
      <div className="panel">
        {borrador && edita && (
          <div className="fila-acciones" style={{ marginBottom: 10 }}>
            <SelectorProducto valor={prod} onCambio={setProd} placeholder="Agregar pieza a la orden…" />
            <button type="button" className="boton" disabled={!cab.sucursalId} onClick={() => void agregarFaltantes()}>Agregar lo que falta para clientes</button>
          </div>
        )}
        <div className="tabla-contenedor"><table className="tabla">
          <thead><tr><th>Pieza</th><th className="der">Cantidad</th><th className="der">Costo estimado</th>{id && <th className="der">Recibido</th>}<th className="der">Total</th><th /></tr></thead>
          <tbody>
            {lineas.map((l, i) => (
              <tr key={l.presentacionId}>
                <td>{l.descripcion}</td>
                <td className="der"><input type="number" min="0" step="1" style={{ width: 80 }} value={l.cantidad} disabled={!borrador || !edita} onChange={(e) => fijar(i, { cantidad: e.target.value })} /></td>
                <td className="der"><input type="number" min="0" step="0.01" style={{ width: 110 }} value={l.costoEstimado} disabled={cerrada || !edita} onChange={(e) => fijar(i, { costoEstimado: e.target.value })} /></td>
                {id && <td className="der">{l.recibido ?? 0} / {n(l.cantidad)}</td>}
                <td className="der">{rd(n(l.cantidad) * n(l.costoEstimado))}</td>
                <td className="der">{borrador && edita && <button className="boton fantasma chico" aria-label="Quitar" onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))}>Quitar</button>}</td>
              </tr>
            ))}
            {!lineas.length && <tr><td colSpan={6} className="suave">Agregue las piezas que va a pedir.</td></tr>}
          </tbody>
          <tfoot><tr><td colSpan={id ? 4 : 3} className="der"><b>Total estimado (sin ITBIS)</b></td><td className="der"><b>{rd(total)}</b></td><td /></tr></tfoot>
        </table></div>
      </div>
      {!!det.datos?.compras.length && (
        <div className="panel">
          <h3>Compras recibidas contra esta orden</h3>
          <ul>{det.datos.compras.map((c) => <li key={c.id}>Factura {c.numeroFactura || "sin número"} · {fecha(c.fecha)} · {rd(c.total)}</li>)}</ul>
        </div>
      )}
      {recibiendo && id && <Recepcion id={id} proveedorId={cab.proveedorId} sucursalId={cab.sucursalId} lineas={lineas} onCerrar={() => setRecibiendo(false)} onListo={() => { setRecibiendo(false); setOk("Recepción registrada: la mercancía ya entró al inventario."); det.recargar(); }} />}
    </>
  );
}

/** Registra la factura del proveedor como una compra normal (entra al inventario) y la vincula a la orden. */
function Recepcion({ id, proveedorId, sucursalId, lineas, onCerrar, onListo }: { id: string; proveedorId: string; sucursalId: string; lineas: Linea[]; onCerrar: () => void; onListo: () => void }) {
  const pendientes = lineas.filter((l) => n(l.cantidad) - (l.recibido ?? 0) > 0);
  const [cab, setCab] = useState({ numeroFactura: "", ncfProveedor: "", fechaFactura: hoy(), condicion: "CONTADO", venceEn: "" });
  const [filas, setFilas] = useState(() => pendientes.map((l) => ({ presentacionId: l.presentacionId, descripcion: l.descripcion, recibir: String(n(l.cantidad) - (l.recibido ?? 0)), costo: l.costoEstimado })));
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  const aRecibir = filas.filter((f) => n(f.recibir) > 0);
  const valida = aRecibir.length > 0 && aRecibir.every((f) => n(f.costo) > 0) && (cab.condicion === "CONTADO" || !!cab.venceEn);

  const registrar = async () => {
    setGuardando(true); setMsg("");
    let compraId: string | null = null;
    try {
      const r = await api<{ id: string }>("/central/compras", { cuerpo: {
        sucursalId, proveedorId, numeroFactura: cab.numeroFactura.trim() || null, ncfProveedor: cab.ncfProveedor.trim().toUpperCase() || null,
        fechaFactura: cab.fechaFactura, condicion: cab.condicion, venceEn: cab.condicion === "CREDITO" ? cab.venceEn : null,
        notas: "Recepción de orden de compra",
        items: aRecibir.map((f) => ({ presentacionId: f.presentacionId, cantidad: String(n(f.recibir)), costoUnitario: String(n(f.costo)) })),
      } });
      compraId = r.id;
      await api(`/central/ordenes-compra/${id}/recibir`, { cuerpo: { compraId } });
      onListo();
    } catch (e) {
      // Si la compra ya entró pero no se pudo vincular, no se repite: se avisa para no duplicar la entrada de mercancía
      setMsg(compraId ? `La compra ya se registró y entró al inventario, pero no se pudo vincular a la orden (${(e as Error).message}). No la registre de nuevo.` : (e as Error).message);
    } finally { setGuardando(false); }
  };

  return (
    <div className="fondo-modal"><div className="modal" role="dialog" aria-label="Registrar recepción" onClick={(e) => e.stopPropagation()}>
      <h3>Registrar recepción</h3>
      <p className="suave pequeno">Es la factura del proveedor: la mercancía entra al inventario como en Compras y queda marcada en la orden.</p>
      <Aviso texto={msg} />
      <div className="tres-col">
        <label className="campo"><span>No. de factura</span><input value={cab.numeroFactura} maxLength={30} onChange={(e) => setCab({ ...cab, numeroFactura: e.target.value })} /></label>
        <label className="campo"><span>NCF del proveedor (opcional)</span><input value={cab.ncfProveedor} maxLength={13} onChange={(e) => setCab({ ...cab, ncfProveedor: e.target.value })} /></label>
        <label className="campo"><span>Fecha de la factura</span><input type="date" value={cab.fechaFactura} onChange={(e) => setCab({ ...cab, fechaFactura: e.target.value })} /></label>
        <label className="campo"><span>Condición</span><select value={cab.condicion} onChange={(e) => setCab({ ...cab, condicion: e.target.value })}><option value="CONTADO">Contado</option><option value="CREDITO">Crédito</option></select></label>
        {cab.condicion === "CREDITO" && <label className="campo"><span>Vence</span><input type="date" value={cab.venceEn} onChange={(e) => setCab({ ...cab, venceEn: e.target.value })} /></label>}
      </div>
      <div className="tabla-contenedor"><table className="tabla">
        <thead><tr><th>Pieza</th><th className="der">Recibe</th><th className="der">Costo (sin ITBIS)</th></tr></thead>
        <tbody>{filas.map((f, i) => (
          <tr key={f.presentacionId}>
            <td>{f.descripcion}</td>
            <td className="der"><input type="number" min="0" step="1" style={{ width: 80 }} value={f.recibir} onChange={(e) => setFilas((fs) => fs.map((x, j) => (j === i ? { ...x, recibir: e.target.value } : x)))} /></td>
            <td className="der"><input type="number" min="0" step="0.01" style={{ width: 110 }} value={f.costo} onChange={(e) => setFilas((fs) => fs.map((x, j) => (j === i ? { ...x, costo: e.target.value } : x)))} /></td>
          </tr>
        ))}</tbody>
      </table></div>
      <div className="fila-acciones" style={{ marginTop: 12, justifyContent: "flex-end" }}>
        <button className="boton" onClick={onCerrar} disabled={guardando}>Cerrar</button>
        <button className="boton primario" disabled={!valida || guardando} onClick={() => void registrar()}>{guardando ? "Registrando…" : "Registrar recepción"}</button>
      </div>
    </div></div>
  );
}

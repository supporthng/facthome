import { useState } from "react";
import { api, puede, rd } from "../api";
import { Aviso, Encabezado, SelectorProducto, SelectorSucursal, useDatos } from "../ui";

/**
 * Piezas de exhibición o con detalle: el mueble del piso de venta o uno con un rayón, a un precio especial. Se venden desde la venta
 * (vitrina) sin pedir permiso de precio libre; al venderse baja lo disponible y, si se anula la venta, vuelven.
 */
interface Pieza {
  id: string; sucursalId: string; sucursal: string; productoId: string; producto: string; sku: string; presentacionId: string | null;
  condicion: "EXHIBICION" | "DETALLE"; nota: string | null; precio: string; cantidad: string; disponible: string; vendidas: string; activo: boolean; creadoEn: string;
}
const CONDICION = { EXHIBICION: "Exhibición", DETALLE: "Con detalle" };

export function PiezasExhibicion() {
  const [todas, setTodas] = useState(false);
  const r = useDatos<Pieza[]>(`/central/precios/exhibicion${todas ? "?todas=1" : ""}`);
  const [n, setN] = useState({ sucursalId: "", productoId: "", condicion: "EXHIBICION" as Pieza["condicion"], nota: "", precio: "", cantidad: "1" });
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const edita = puede("admin.precios");
  const crear = async () => {
    try {
      await api("/central/precios/exhibicion", { cuerpo: { sucursalId: n.sucursalId, productoId: n.productoId, condicion: n.condicion, ...(n.nota.trim() ? { nota: n.nota.trim() } : {}),
        precio: Number(n.precio), cantidad: Number(n.cantidad) } });
      setMsg({ t: "Pieza registrada: ya aparece en la vitrina de esa sucursal con su precio especial.", tipo: "ok" });
      setN({ ...n, productoId: "", nota: "", precio: "", cantidad: "1" }); r.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const cambiar = async (p: Pieza, cambio: { precio?: number; activo?: boolean }) => {
    try { await api(`/central/precios/exhibicion/${p.id}`, { metodo: "PUT", cuerpo: cambio }); r.recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  return (
    <>
      <Encabezado titulo="Piezas de exhibición" descripcion="Muebles del piso de venta o con algún detalle, a un precio especial. Se venden desde la vitrina sin pedir permiso de precio." />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {edita && (
        <div className="panel cab-compra" style={{ flexWrap: "wrap", alignItems: "end" }}>
          <label className="campo"><span>Sucursal</span><SelectorSucursal valor={n.sucursalId} onCambio={(v) => setN({ ...n, sucursalId: v })} todas={false} /></label>
          <label className="campo" style={{ minWidth: 260 }}><span>Producto</span><SelectorProducto valor={n.productoId} onCambio={(v) => setN({ ...n, productoId: v })} /></label>
          <label className="campo"><span>Condición</span>
            <select value={n.condicion} onChange={(e) => setN({ ...n, condicion: e.target.value as Pieza["condicion"] })}><option value="EXHIBICION">Exhibición</option><option value="DETALLE">Con detalle</option></select></label>
          <label className="campo"><span>{n.condicion === "DETALLE" ? "Detalle (obligatorio)" : "Nota"}</span><input value={n.nota} onChange={(e) => setN({ ...n, nota: e.target.value })} placeholder="Rayón en la puerta izquierda…" style={{ width: 220 }} /></label>
          <label className="campo"><span>Precio especial</span><input inputMode="decimal" value={n.precio} onChange={(e) => setN({ ...n, precio: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 130 }} /></label>
          <label className="campo"><span>Cantidad</span><input inputMode="numeric" value={n.cantidad} onChange={(e) => setN({ ...n, cantidad: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 70 }} /></label>
          <button className="boton primario" disabled={!n.sucursalId || !n.productoId || !(Number(n.precio) > 0) || !(Number(n.cantidad) > 0) || (n.condicion === "DETALLE" && !n.nota.trim())} onClick={crear}>Registrar pieza</button>
        </div>
      )}
      <label className="interruptor" style={{ margin: "6px 0" }}><input type="checkbox" checked={todas} onChange={(e) => setTodas(e.target.checked)} /><span>Ver también las vendidas y retiradas</span></label>
      <Aviso texto={r.error} />
      <div className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Producto</th><th>Sucursal</th><th>Condición</th><th className="der">Precio especial</th><th className="der">Quedan</th><th className="der">Vendidas</th><th /></tr></thead>
          <tbody>
            {!r.datos?.length && <tr><td colSpan={7} className="suave">{r.datos ? "No hay piezas de exhibición." : "Cargando…"}</td></tr>}
            {r.datos?.map((p) => (
              <tr key={p.id} className={p.activo ? undefined : "suave"}>
                <td><b>{p.producto}</b><div className="suave pequeno">{p.sku}</div></td>
                <td>{p.sucursal}</td>
                <td>{CONDICION[p.condicion]}{p.nota ? <div className="suave pequeno">{p.nota}</div> : null}</td>
                <td className="der">{rd(p.precio)}</td>
                <td className="der">{Number(p.disponible)} de {Number(p.cantidad)}</td>
                <td className="der">{Number(p.vendidas)}</td>
                <td className="der">{edita && (p.activo
                  ? <><button className="boton chico" onClick={() => { const v = prompt("Precio especial nuevo (RD$):", String(Number(p.precio))); if (v && Number(v) > 0) void cambiar(p, { precio: Number(v) }); }}>Precio</button>{" "}
                      <button className="boton chico" onClick={() => cambiar(p, { activo: false })} title="Deja de ofrecerse (por ejemplo, si se reparó o se devolvió al almacén)">Retirar</button></>
                  : Number(p.disponible) > 0 && <button className="boton chico" onClick={() => cambiar(p, { activo: true })}>Volver a ofrecer</button>)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

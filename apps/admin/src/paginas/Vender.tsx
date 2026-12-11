import { useEffect, useState } from "react";
import { api, esLocal, fijarSucursalPropia, rd, sucursalPropia } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";
import { BorradoresVenta, NuevaFactura, type BaseDuplicada } from "./NuevaFactura";
import { Cotizaciones } from "./Cotizaciones";

/**
 * Terminal de ventas (vendedor): arma la venta con los precios del cliente y la envía a una caja, donde el cliente paga
 * y se emite el comprobante. Aquí también ve el estado de lo que envió. No cobra, no emite facturas ni toca compras o precios.
 */
interface Fila { id: string; numero: string; total: string; estado: "PENDIENTE" | "COBRADA" | "ANULADA"; creadaEn: string; caja: string; sucursal: string; cliente: string | null; lineas: number; encf: string | null }
const ESTADO: Record<Fila["estado"], [string, string]> = { PENDIENTE: ["Esperando cobro", "texto-alerta"], COBRADA: ["Cobrada", "texto-ok"], ANULADA: ["Anulada", "suave"] };
const hora = (iso: string) => new Date(iso).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

type Lista = ReturnType<typeof useDatos<Fila[]>>;
function MisVentas({ r }: { r: Lista }) {
  const [msg, setMsg] = useState("");
  const [ver, setVer] = useState<"" | Fila["estado"]>("");
  const cuenta = (e: Fila["estado"]) => (r.datos ?? []).filter((f) => f.estado === e).length;
  const filas = (r.datos ?? []).filter((f) => !ver || f.estado === ver);
  const anular = async (f: Fila) => {
    if (!confirm(`¿Anular la venta #${f.numero}? La caja ya no la podrá cobrar.`)) return;
    setMsg("");
    try { await api(`/central/por-cobrar/${f.id}/anular`, { cuerpo: {} }); await r.recargar(); } catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="panel">
      <Aviso texto={r.error || msg} />
      <div className="fila-acciones" style={{ marginTop: 0 }} role="group" aria-label="Filtrar por estado">
        <button className={"boton chico" + (ver === "" ? " primario" : "")} onClick={() => setVer("")}>Todas ({r.datos?.length ?? 0})</button>
        {(["PENDIENTE", "COBRADA", "ANULADA"] as const).map((e) => (
          <button key={e} className={"boton chico" + (ver === e ? " primario" : "")} onClick={() => setVer(e)}>{ESTADO[e][0]} ({cuenta(e)})</button>
        ))}
      </div>
      {!r.datos?.length ? <p className="suave">Todavía no ha enviado ventas a caja (se muestran las pendientes y las de los últimos 2 días).</p>
        : !filas.length ? <p className="suave">No hay ventas en ese estado.</p> : (
        <div className="tabla-contenedor"><table className="tabla">
          <thead><tr><th>#</th><th>Cliente</th><th>Caja</th><th>Enviada</th><th className="der">Líneas</th><th className="der">Total</th><th>Estado</th><th /></tr></thead>
          <tbody>{filas.map((f) => (
            <tr key={f.id}>
              <td><b>{f.numero}</b></td><td>{f.cliente ?? <span className="suave">Mostrador</span>}</td><td>{f.sucursal} · {f.estado === "PENDIENTE" ? <span className="suave">cualquier caja</span> : f.caja}</td><td className="suave">{hora(f.creadaEn)}</td>
              <td className="der">{f.lineas}</td><td className="der">{rd(f.total)}</td>
              <td className={ESTADO[f.estado][1]}>{ESTADO[f.estado][0]}{f.encf && <div className="suave">{f.encf}</div>}</td>
              <td className="der">{f.estado === "PENDIENTE" && <button className="boton chico" onClick={() => anular(f)}>Anular</button>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export function Vender() {
  const [pestana, setPestana] = useState<"nueva" | "cotizaciones" | "mias" | "borradores">("nueva");
  // Ventas enviadas a caja: se revisan cada 15 s para que el vendedor vea cuándo las cobran
  const enviadas = useDatos<Fila[]>("/central/por-cobrar?mias=1");
  useEffect(() => { const t = setInterval(() => void enviadas.recargar(), 15000); return () => clearInterval(t); }, [enviadas.recargar]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendientes = (enviadas.datos ?? []).filter((f) => f.estado === "PENDIENTE").length;
  const [borrador, setBorrador] = useState<{ id: string; datos: BaseDuplicada } | null>(null);
  const [version, setVersion] = useState(0); // al enviar una venta se reinicia la pantalla
  // Recién instalado, el servidor tarda un momento en reconocer su sucursal: mientras la pantalla esté bloqueada se vuelve a preguntar
  // (cada 10 s, hasta 5 minutos) y se abre sola en cuanto la tenga, sin tener que salir y volver a entrar.
  const [, redibujar] = useState(0);
  const bloqueada = !esLocal() && !sucursalPropia();
  useEffect(() => {
    if (!bloqueada) return;
    let intentos = 0;
    const t = setInterval(() => {
      if (++intentos > 30) { clearInterval(t); return; }
      api<{ sucursalPropia?: string | null }>("/central/sesion").then((r) => { if (r.sucursalPropia) { fijarSucursalPropia(r.sucursalPropia); redibujar((x) => x + 1); } }).catch(() => {});
    }, 10_000);
    return () => clearInterval(t);
  }, [bloqueada]);
  // Las ventas por cobrar viven en el servidor de la sucursal (caja, inventario y turno): en la administración de internet no se pueden crear.
  // Un servidor principal que también atiende una tienda (SUCURSAL_LOCAL en su .env) sí puede.
  if (bloqueada) {
    return (
      <>
        <Encabezado titulo="Vender" descripcion="Arme la venta y envíela a la caja para cobrar." />
        <div className="panel">
          <h3 style={{ marginTop: 0 }}>Abra la administración local de la sucursal</h3>
          <p>Las ventas se arman y se envían a la caja desde la administración de la tienda (la que se abre con la dirección del servidor local), no desde internet. Allí están la caja, el inventario y el turno del cajero.</p>
          <p className="suave">Si acaba de instalar FactHome en esta computadora, espere un momento: esta pantalla se abre sola cuando el servidor reconoce su sucursal.</p>
          <p className="suave">Entre con el mismo usuario y contraseña. Cada vendedor solo ve lo que su rol permite.</p>
          <p className="suave">Si esta es la computadora principal y también es la tienda, agregue <b>SUCURSAL_LOCAL=nombre de la sucursal</b> en el archivo .env del servidor y reinícielo: así este mismo servidor puede vender.</p>
        </div>
      </>
    );
  }
  return (
    <>
      <div className="fila-acciones" style={{ marginTop: 0 }}>
        <button className={"boton" + (pestana === "nueva" ? " primario" : "")} onClick={() => setPestana("nueva")}>Nueva venta</button>
        <button className={"boton" + (pestana === "cotizaciones" ? " primario" : "")} onClick={() => setPestana("cotizaciones")}>Cotizaciones</button>
        <button className={"boton" + (pestana === "mias" ? " primario" : "")} onClick={() => setPestana("mias")}>Pendientes de cobro{pendientes ? ` (${pendientes})` : ""}</button>
        <button className={"boton" + (pestana === "borradores" ? " primario" : "")} onClick={() => setPestana("borradores")}>Borradores</button>
      </div>
      {pestana === "nueva"
        ? <NuevaFactura key={version} soloEnviar duplicarDe={borrador?.datos} borradorId={borrador?.id}
            onCerrar={() => { setBorrador(null); setVersion(version + 1); }} onCreada={() => { setBorrador(null); setVersion(version + 1); }} />
        : pestana === "cotizaciones"
          ? <Cotizaciones soloEnviar />
        : pestana === "mias"
          ? <><Encabezado titulo="Pendientes de cobro" descripcion="Lo que envió a caja: esperando cobro, cobradas o anuladas." /><MisVentas r={enviadas} /></>
          : <><Encabezado titulo="Borradores" descripcion="Ventas que dejó a medias para terminarlas después." />
              <BorradoresVenta base="/central/ventas" onAbrir={(id, datos) => { setBorrador({ id, datos }); setVersion(version + 1); setPestana("nueva"); }} /></>}
    </>
  );
}

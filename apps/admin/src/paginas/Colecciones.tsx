import { useState } from "react";
import { api, puede } from "../api";
import { Aviso, Encabezado, SelectorProducto, useDatos } from "../ui";

/**
 * Colecciones (mueblería): una línea o estilo («Pasión»), una temporada («Navidad 2026») o una liquidación.
 * Una pieza puede estar en varias colecciones. Sirven para buscar en Productos y para cotizar toda una colección de un clic.
 */
interface Coleccion { id: string; nombre: string; activo: boolean; productos: number }
interface Pieza { productoId: string; sku: string; nombre: string; presentacionId: string; presentacion: string }

export function Colecciones() {
  const edita = puede("admin.productos");
  const [recarga, setRecarga] = useState(0);
  const lista = useDatos<Coleccion[]>("/central/colecciones?todas=1", [recarga]);
  const [elegida, setElegida] = useState<string | null>(null);
  const [nueva, setNueva] = useState("");
  const [renombrar, setRenombrar] = useState<string | null>(null);
  const [prod, setProd] = useState("");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const actual = lista.datos?.find((c) => c.id === elegida) ?? null;
  const piezas = useDatos<Pieza[]>(elegida ? `/central/colecciones/${elegida}/productos` : null, [elegida, recarga]);

  const ejecutar = async (fn: () => Promise<unknown>, ok?: string) => {
    try { await fn(); setMsg(ok ? { t: ok, tipo: "ok" } : null); setRecarga((x) => x + 1); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const crear = () => ejecutar(async () => {
    const r = await api<{ id: string }>("/central/colecciones", { metodo: "POST", cuerpo: { nombre: nueva } });
    setNueva(""); setElegida(r.id);
  }, "Colección creada. Agregue las piezas.");
  const agregar = (productoId: string) => {
    setProd("");
    if (productoId && elegida) void ejecutar(() => api(`/central/colecciones/${elegida}/productos`, { metodo: "POST", cuerpo: { accion: "agregar", productoIds: [productoId] } }));
  };

  return (
    <>
      <Encabezado titulo="Colecciones" descripcion="Agrupe las piezas por línea, estilo o temporada («Pasión», «Navidad»). Una pieza puede estar en varias colecciones." />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div className="dos-col" style={{ alignItems: "start" }}>
        <div className="panel">
          {edita && (
            <div className="fila-acciones" style={{ marginBottom: 12 }}>
              <input placeholder="Nueva colección (ej. Pasión)" value={nueva} maxLength={60} onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => e.key === "Enter" && nueva.trim().length >= 2 && void crear()} />
              <button className="boton primario" disabled={nueva.trim().length < 2} onClick={() => void crear()}>Crear</button>
            </div>
          )}
          {lista.datos?.length === 0 && <p className="suave">Todavía no hay colecciones. Cree la primera arriba.</p>}
          <div className="tabla-contenedor"><table className="tabla">
            <tbody>
              {lista.datos?.map((c) => (
                <tr key={c.id} onClick={() => { setElegida(c.id); setRenombrar(null); }} style={{ cursor: "pointer", fontWeight: c.id === elegida ? 600 : undefined }}>
                  <td>{c.nombre}{!c.activo && <span className="suave pequeno"> · desactivada</span>}</td>
                  <td className="der suave">{c.productos} pieza(s)</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
        <div className="panel">
          {!actual ? <p className="suave">Elija una colección para ver sus piezas.</p> : (
            <>
              <div className="encabezado-sub">
                {renombrar === null ? <h3>{actual.nombre}</h3> : (
                  <input value={renombrar} maxLength={60} autoFocus onChange={(e) => setRenombrar(e.target.value)} />
                )}
                {edita && (
                  <span className="fila-acciones">
                    {renombrar === null
                      ? <button className="boton chico" onClick={() => setRenombrar(actual.nombre)}>Cambiar nombre</button>
                      : <button className="boton chico primario" disabled={renombrar.trim().length < 2} onClick={() => void ejecutar(async () => { await api(`/central/colecciones/${actual.id}`, { metodo: "PUT", cuerpo: { nombre: renombrar } }); setRenombrar(null); }, "Nombre cambiado.")}>Guardar</button>}
                    <button className="boton chico" onClick={() => void ejecutar(() => api(`/central/colecciones/${actual.id}`, { metodo: "PUT", cuerpo: { activo: !actual.activo } }), actual.activo ? "Colección desactivada: ya no se ofrece al buscar ni cotizar." : "Colección activada.")}>{actual.activo ? "Desactivar" : "Activar"}</button>
                  </span>
                )}
              </div>
              {edita && <div style={{ margin: "8px 0 12px" }}><SelectorProducto valor={prod} onCambio={agregar} placeholder="Agregar una pieza a esta colección…" /></div>}
              {piezas.datos?.length === 0 && <p className="suave">Esta colección no tiene piezas todavía.</p>}
              <div className="tabla-contenedor"><table className="tabla">
                <tbody>
                  {piezas.datos?.map((p) => (
                    <tr key={p.productoId}>
                      <td><b>{p.nombre}</b><div className="suave pequeno">{p.sku}</div></td>
                      <td className="der">{edita && <button className="boton fantasma chico" onClick={() => void ejecutar(() => api(`/central/colecciones/${actual.id}/productos`, { metodo: "POST", cuerpo: { accion: "quitar", productoIds: [p.productoId] } }))}>Quitar</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

import { useEffect, useState } from "react";
import { api, puede } from "../api";

/**
 * Colecciones de UNA pieza, en su ficha (mueblería). Cada clic se guarda al momento: no depende del botón Guardar de la ficha,
 * así no se toca el guardado del producto. Una pieza puede estar en varias colecciones.
 */
interface Coleccion { id: string; nombre: string }

export function ColeccionesProducto({ productoId }: { productoId: string }) {
  const [todas, setTodas] = useState<Coleccion[]>([]);
  const [marcadas, setMarcadas] = useState<string[] | null>(null);
  const [error, setError] = useState("");
  const edita = puede("admin.productos");
  useEffect(() => {
    api<Coleccion[]>("/central/colecciones").then(setTodas).catch(() => {});
    api<{ coleccionIds: string[] }>(`/central/productos/${productoId}/colecciones`).then((r) => setMarcadas(r.coleccionIds)).catch(() => setMarcadas([]));
  }, [productoId]);

  const alternar = async (id: string) => {
    if (!marcadas) return;
    const antes = marcadas;
    const nuevas = antes.includes(id) ? antes.filter((x) => x !== id) : [...antes, id];
    setMarcadas(nuevas); setError("");
    try { await api(`/central/productos/${productoId}/colecciones`, { metodo: "PUT", cuerpo: { coleccionIds: nuevas } }); }
    catch (e) { setMarcadas(antes); setError((e as Error).message); }
  };

  return (
    <div className="panel">
      <div className="encabezado-sub"><h3>Colecciones</h3><span className="suave pequeno">Línea, estilo o temporada. Se guarda al marcar.</span></div>
      {todas.length === 0
        ? <p className="suave">Aún no hay colecciones: créelas en el menú Colecciones.</p>
        : <div className="chips">{todas.map((c) => (
            <button key={c.id} type="button" className={`chip${marcadas?.includes(c.id) ? " activo" : ""}`} aria-pressed={!!marcadas?.includes(c.id)} disabled={!edita || marcadas === null} onClick={() => void alternar(c.id)}>{c.nombre}</button>
          ))}</div>}
      {error && <p className="texto-alerta pequeno">{error}</p>}
    </div>
  );
}

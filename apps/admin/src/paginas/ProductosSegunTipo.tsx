import { lazy, useEffect, useState } from "react";
import { api } from "../api";

/**
 * La sección «Productos» del menú. La Mueblería (la base de FactHome) usa su pantalla propia (ProductosMueble); la tienda general
 * sigue con la ficha completa (Productos). Si no se puede saber el tipo, se muestra la de la Mueblería.
 */
const Productos = lazy(() => import("./Productos").then((m) => ({ default: m.Productos })));
const ProductosMueble = lazy(() => import("./ProductosMueble").then((m) => ({ default: m.ProductosMueble })));

export function ProductosSegunTipo() {
  const [tipo, setTipo] = useState<string | null>(null);
  useEffect(() => {
    api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio")
      .then((r) => setTipo(r.tipoNegocio))
      .catch(() => setTipo("MUEBLERIA"));
  }, []);
  if (tipo === null) return <div className="cargando">Cargando…</div>;
  return tipo === "MUEBLERIA" ? <ProductosMueble /> : <Productos />;
}

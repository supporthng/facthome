import { lazy, useEffect, useState } from "react";
import { api } from "../api";

/**
 * La sección «Productos» del menú. Mueblería y electrodomésticos tiene su pantalla propia (ProductosMueble); todos los demás tipos
 * de negocio siguen con la de siempre (Productos), que no se modifica. Si no se puede saber el tipo, se muestra la de siempre.
 */
const Productos = lazy(() => import("./Productos").then((m) => ({ default: m.Productos })));
const ProductosMueble = lazy(() => import("./ProductosMueble").then((m) => ({ default: m.ProductosMueble })));

export function ProductosSegunTipo() {
  const [tipo, setTipo] = useState<string | null>(null);
  useEffect(() => {
    api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio")
      .then((r) => setTipo(r.tipoNegocio))
      .catch(() => setTipo(""));
  }, []);
  if (tipo === null) return <div className="cargando">Cargando…</div>;
  return tipo === "MUEBLERIA" ? <ProductosMueble /> : <Productos />;
}

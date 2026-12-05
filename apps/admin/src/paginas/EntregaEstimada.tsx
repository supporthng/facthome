import { useEffect, useState } from "react";
import { api } from "../api";

/**
 * «¿Cuándo se la podemos entregar?» (mueblería): con lo que hay en existencia y lo que viene en órdenes de compra abiertas, dice si se
 * entrega de inmediato, desde qué fecha o si falta pedirla al proveedor. Solo informa: no reserva ni cambia nada.
 */
interface Pieza { presentacionId: string; estado: "EXISTENCIA" | "EN_CAMINO" | "SIN_PEDIR"; fecha: string | null; orden: string | null; faltante: number }
const fecha = (s: string) => s.split("-").reverse().join("/");

export function EntregaEstimada({ sucursalId, lineas, nombres }: { sucursalId: string; lineas: { presentacionId: string; cantidad: number }[]; nombres: Record<string, string> }) {
  const [datos, setDatos] = useState<Pieza[] | null>(null);
  const clave = lineas.map((l) => `${l.presentacionId}:${l.cantidad}`).join(",");
  useEffect(() => {
    if (!sucursalId || !clave) { setDatos(null); return; }
    const t = setTimeout(() => api<Pieza[]>(`/central/ordenes-compra/disponibilidad?sucursalId=${sucursalId}&items=${encodeURIComponent(clave)}`).then(setDatos).catch(() => setDatos(null)), 400);
    return () => clearTimeout(t);
  }, [sucursalId, clave]);
  if (!datos?.length) return null;

  const faltan = datos.filter((d) => d.estado !== "EXISTENCIA");
  const sinPedir = faltan.some((d) => d.estado === "SIN_PEDIR");
  const fechas = faltan.map((d) => d.fecha).filter((f): f is string => !!f).sort();
  const sinFecha = faltan.some((d) => d.estado === "EN_CAMINO" && !d.fecha);
  const resumen = !faltan.length ? "Todo está en existencia: se puede entregar de inmediato."
    : sinPedir ? "No se puede prometer fecha todavía: hay piezas que falta pedir al proveedor."
    : sinFecha ? "Las piezas ya están pedidas, pero la orden no tiene fecha estimada de llegada."
    : `Entrega estimada: desde el ${fecha(fechas[fechas.length - 1]!)} (cuando llegue lo último que se espera).`;

  return (
    <div className="panel" role="status" style={{ marginTop: 12 }}>
      <b>¿Cuándo se puede entregar?</b>
      <div className={sinPedir ? "texto-alerta" : ""}>{resumen}</div>
      {faltan.map((d) => (
        <div key={d.presentacionId} className="suave pequeno">
          {nombres[d.presentacionId] ?? "Pieza"}: {d.estado === "EN_CAMINO"
            ? `viene en la orden ${d.orden}${d.fecha ? `, se espera el ${fecha(d.fecha)}` : ", sin fecha estimada"}`
            : `sin pedir al proveedor (faltan ${d.faltante})`}
        </div>
      ))}
    </div>
  );
}

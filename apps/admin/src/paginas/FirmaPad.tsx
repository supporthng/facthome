import { useEffect, useRef, useState } from "react";

/**
 * Recuadro para que el cliente firme con el dedo o el lápiz (tableta o celular). Entrega la firma como imagen PNG (data URL)
 * o null si está vacío. El fondo es blanco para que se vea igual en tema claro y oscuro.
 */
const ANCHO = 480, ALTO = 160;

export function FirmaPad({ onCambio }: { onCambio: (png: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dibujando = useRef(false);
  const hayTrazo = useRef(false);
  const [vacia, setVacia] = useState(true);

  const limpiarLienzo = () => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.fillStyle = "#fff"; c.fillRect(0, 0, ANCHO, ALTO);
    c.strokeStyle = "#999"; c.lineWidth = 1; c.beginPath(); c.moveTo(16, ALTO - 36); c.lineTo(ANCHO - 16, ALTO - 36); c.stroke(); // línea de firma
    c.strokeStyle = "#000"; c.lineWidth = 2.2; c.lineCap = "round"; c.lineJoin = "round";
  };
  useEffect(limpiarLienzo, []);

  const punto = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * ANCHO, y: ((e.clientY - r.top) / r.height) * ALTO };
  };
  const empezar = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dibujando.current = true;
    const p = punto(e);
    c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + 0.1, p.y + 0.1); c.stroke(); // un punto también cuenta
  };
  const mover = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dibujando.current) return;
    const c = ref.current?.getContext("2d");
    if (!c) return;
    const p = punto(e);
    c.lineTo(p.x, p.y); c.stroke();
    hayTrazo.current = true;
  };
  const terminar = () => {
    if (!dibujando.current) return;
    dibujando.current = false;
    if (hayTrazo.current && ref.current) { setVacia(false); onCambio(ref.current.toDataURL("image/png")); }
  };
  const limpiar = () => { limpiarLienzo(); hayTrazo.current = false; setVacia(true); onCambio(null); };

  return (
    <div>
      <canvas ref={ref} width={ANCHO} height={ALTO} aria-label="Firma del cliente"
        style={{ width: "100%", maxWidth: ANCHO, height: "auto", aspectRatio: `${ANCHO} / ${ALTO}`, border: "1px solid var(--borde-fuerte)", borderRadius: 8, touchAction: "none", cursor: "crosshair", background: "#fff" }}
        onPointerDown={empezar} onPointerMove={mover} onPointerUp={terminar} onPointerCancel={terminar} />
      <div className="fila-acciones" style={{ marginTop: 6 }}>
        <button type="button" className="boton chico" onClick={limpiar} disabled={vacia}>Borrar firma</button>
        <span className="suave pequeno">{vacia ? "El cliente firma sobre la línea." : "Firma capturada."}</span>
      </div>
    </div>
  );
}

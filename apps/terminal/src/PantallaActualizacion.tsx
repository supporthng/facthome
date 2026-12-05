import { useEffect, useRef, useState } from "react";
import { versionCliente } from "./version";

/**
 * Mientras el servidor se actualiza, tapa la pantalla con el avance. Cuando termina y la versión cambió,
 * cierra la sesión y recarga: el sistema vuelve a abrir pidiendo usuario y contraseña.
 * Consulta /actualizacion/estado (pública) del servidor al que está conectada la pantalla.
 */
interface Estado {
  version: string; actualizando: boolean; destino: string | null; paso: string | null; porcentaje: number | null;
  resultado: { estado: "OK" | "ERROR"; version: string; mensaje: string | null; en: string } | null;
}
const vcorta = versionCliente;
const CLAVE_VERSION = "facthome.version-vista";
const leer = () => { try { return localStorage.getItem(CLAVE_VERSION); } catch { return null; } };
const guardar = (v: string) => { try { localStorage.setItem(CLAVE_VERSION, v); } catch { /* sin almacenamiento */ } };

export function PantallaActualizacion({ servidor, alCambiarVersion }: { servidor: () => string; alCambiarVersion: () => void }) {
  const [e, setE] = useState<Estado | null>(null);
  const [sinConexion, setSinConexion] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [desde, setDesde] = useState<number | null>(null);
  const [ocultar, setOcultar] = useState(false);
  const visto = useRef(false);
  const inicial = useRef<string | null>(null);

  useEffect(() => {
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const consultar = async () => {
      let proximo = visto.current ? 2500 : 15_000;
      try {
        const r = await fetch(`${servidor().replace(/\/$/, "")}/actualizacion/estado`, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as Estado;
        if (!vivo) return;
        setSinConexion(false); setE(d);
        inicial.current ??= d.version;
        const guardada = leer();
        if (d.actualizando) { if (!visto.current) { visto.current = true; setDesde(Date.now()); setOcultar(false); } proximo = 2500; }
        else if (visto.current) {
          visto.current = false; setDesde(null);
          // La versión nueva NO se aplica con la caja en uso (no se detiene la facturación): se aplica la próxima vez que se abra (usePreparado)
          if (d.resultado?.estado === "ERROR") setAviso(d.resultado.mensaje ?? "No se pudo actualizar; se conservó la versión anterior.");
        } else if (!guardada) guardar(d.version);
      } catch {
        if (vivo && visto.current) { setSinConexion(true); proximo = 2500; }
      }
      if (vivo) t = setTimeout(consultar, proximo);
    };
    consultar();
    return () => { vivo = false; clearTimeout(t); };
  }, [servidor, alCambiarVersion]);

  const activa = (e?.actualizando || (visto.current && sinConexion)) && !ocultar;
  const pasados = desde ? Math.floor((Date.now() - desde) / 60_000) : 0;
  if (!activa && !aviso) return null;
  if (!activa && aviso) {
    return (
      <div className="actualizando-fondo" role="alertdialog">
        <div className="actualizando-caja">
          <h2>No se pudo actualizar</h2>
          <p>{aviso}</p>
          <p className="suave">El sistema sigue en la versión anterior y no se perdió nada.</p>
          <button className="boton primario" onClick={() => setAviso(null)}>Continuar</button>
        </div>
      </div>
    );
  }
  const pct = e?.porcentaje ?? null;
  return (
    <div className="actualizando-fondo" role="alertdialog" aria-live="polite">
      <div className="actualizando-caja">
        <h2>Actualizando FactHome{e?.destino ? ` a la versión ${vcorta(e.destino)}` : ""}</h2>
        <p>{sinConexion ? "Reiniciando el servidor…" : e?.paso ?? "Preparando…"}</p>
        <div className={"actualizando-barra" + (pct == null || sinConexion ? " indeterminada" : "")}><b style={{ width: pct != null && !sinConexion ? `${Math.max(4, pct)}%` : undefined }} /></div>
        <p className="suave pequeno">No apague el equipo. Al terminar, el sistema se abrirá solo y le pedirá su usuario y contraseña.</p>
        {pasados >= 10 && <button className="enlace" onClick={() => setOcultar(true)}>Está tardando demasiado: cerrar este aviso</button>}
      </div>
    </div>
  );
}

/**
 * Antes de mostrar nada (usuario y contraseña, ventas…), comprueba si el servidor tiene una versión nueva que esta
 * pantalla aún no conocía. Si es así, cierra la sesión y recarga una sola vez; así, tras actualizar, el sistema aparece
 * ya listo para escribir y no se recarga por debajo mientras la persona teclea. Sin respuesta en 2,5 s, abre igual.
 */
export function usePreparado(servidor: () => string, alCambiarVersion: () => void) {
  const [listo, setListo] = useState(false);
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const base = servidor().replace(/\/$/, "");
        if (base) {
          const r = await fetch(`${base}/actualizacion/estado`, { cache: "no-store", signal: AbortSignal.timeout(1200) });
          const d = r.ok ? ((await r.json()) as Estado) : null;
          if (d && !d.actualizando) {
            const guardada = leer();
            if (guardada && guardada !== d.version) { guardar(d.version); alCambiarVersion(); location.reload(); return; }
            if (!guardada) guardar(d.version);
          }
        }
      } catch { /* sin servidor: se abre igual */ }
      if (vivo) setListo(true);
    })();
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return listo;
}

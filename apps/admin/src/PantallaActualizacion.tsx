import { useEffect, useRef, useState } from "react";
import { puede } from "./api";
import { versionCliente } from "./ui";

/**
 * Mientras el servidor se actualiza, tapa la pantalla con el avance. Cuando termina y la versión cambió,
 * cierra la sesión y recarga: el sistema vuelve a abrir pidiendo usuario y contraseña.
 * Consulta /actualizacion/estado (pública) del servidor al que está conectada la pantalla.
 */
interface Estado {
  version: string; actualizando: boolean; destino: string | null; paso: string | null; porcentaje: number | null;
  resultado: { estado: "OK" | "ERROR"; version: string; mensaje: string | null; en: string } | null;
}
const vcorta = (v: string | null | undefined) => versionCliente(v);
// La versión vista se guarda POR SERVIDOR: si la pantalla habla con dos (p. ej. antes y después de iniciar sesión en otro),
// comparar entre ellos cerraba la sesión sin motivo en un ciclo.
const CLAVE_VERSION = "facthome.version-vista";
const leer = (base: string) => { try { return localStorage.getItem(`${CLAVE_VERSION}:${base}`); } catch { return null; } };
const guardar = (base: string, v: string) => { try { localStorage.setItem(`${CLAVE_VERSION}:${base}`, v); } catch { /* sin almacenamiento */ } };

export function PantallaActualizacion({ servidor, alCambiarVersion }: { servidor: () => string; alCambiarVersion: () => void }) {
  const [e, setE] = useState<Estado | null>(null);
  const [sinConexion, setSinConexion] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [desde, setDesde] = useState<number | null>(null);
  const [ocultar, setOcultar] = useState(false);
  const visto = useRef(false);
  const inicial = useRef<string | null>(null);
  const baseVista = useRef<string | null>(null);
  const sinRespuestaDesde = useRef<number | null>(null);

  useEffect(() => {
    let vivo = true;
    let t: ReturnType<typeof setTimeout>;
    const consultar = async () => {
      let proximo = visto.current ? 2500 : 5_000;
      try {
        const base = servidor().replace(/\/$/, "");
        const r = await fetch(`${base}/actualizacion/estado`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
        if (!r.ok) throw new Error(String(r.status));
        const d = (await r.json()) as Estado;
        if (!vivo) return;
        setSinConexion(false); setE(d); sinRespuestaDesde.current = null;
        if (baseVista.current !== base) { baseVista.current = base; inicial.current = null; }
        inicial.current ??= d.version;
        const guardada = leer(base);
        // El servidor ya corre OTRA versión que la que tenía esta pantalla: la actualización se hizo. Se recarga aunque el servidor
        // todavía anote pasos finales (antes, en las apps remotas el aviso quedaba tapando la pantalla hasta recargar a mano).
        if (visto.current && inicial.current && d.version !== inicial.current) { guardar(base, d.version); alCambiarVersion(); location.reload(); return; }
        if (d.actualizando) { if (!visto.current) { visto.current = true; setDesde(Date.now()); setOcultar(false); } proximo = 2500; }
        else if (visto.current) {
          visto.current = false; setDesde(null);
          if (d.version !== inicial.current || (guardada && guardada !== d.version)) { guardar(base, d.version); alCambiarVersion(); location.reload(); return; }
          if (d.resultado?.estado === "ERROR") setAviso(d.resultado.mensaje ?? "No se pudo actualizar; se conservó la versión anterior.");
        } else if (guardada && guardada !== d.version) {
          // Se actualizó mientras esta pantalla estaba cerrada o apagada: nueva versión, nueva sesión
          guardar(base, d.version); alCambiarVersion(); location.reload(); return;
        } else if (!guardada) guardar(base, d.version);
      } catch {
        if (vivo && visto.current) {
          setSinConexion(true); proximo = 2500;
          // Sin respuesta por más de 90 s: la dirección guardada pudo cambiar al reiniciar (túnel rápido) o la pantalla quedó con código viejo.
          // Recargar la vuelve a buscar. Como mucho una vez cada 5 minutos para no entrar en un ciclo.
          sinRespuestaDesde.current ??= Date.now();
          if (Date.now() - sinRespuestaDesde.current > 90_000) {
            let ultima = 0; try { ultima = Number(sessionStorage.getItem("facthome.recarga-actualizacion") ?? 0); } catch { /* sin almacenamiento */ }
            if (Date.now() - ultima > 5 * 60_000) {
              try { sessionStorage.setItem("facthome.recarga-actualizacion", String(Date.now())); } catch { /* sin almacenamiento */ }
              location.reload(); return;
            }
          }
        }
      }
      if (vivo) t = setTimeout(consultar, proximo);
    };
    consultar();
    // El celular congela los temporizadores con la pantalla apagada o la app en segundo plano: al volver, consulta de inmediato
    const alVolver = () => { if (document.visibilityState === "visible") { clearTimeout(t); consultar(); } };
    document.addEventListener("visibilitychange", alVolver);
    window.addEventListener("focus", alVolver);
    window.addEventListener("online", alVolver);
    return () => { vivo = false; clearTimeout(t); document.removeEventListener("visibilitychange", alVolver); window.removeEventListener("focus", alVolver); window.removeEventListener("online", alVolver); };
  }, [servidor, alCambiarVersion]);

  const activa = (e?.actualizando || (visto.current && sinConexion)) && !ocultar;
  const pasados = desde ? Math.floor((Date.now() - desde) / 60_000) : 0;
  if (!activa && !aviso) return null;
  // Quien no puede actualizar (cajeros, vendedores…) no ve el avance ni los errores de la instalación: solo un aviso discreto
  // que no tapa el trabajo, porque la pantalla se recarga sola cuando el servidor termine.
  const autorizado = puede("*") || puede("admin.config");
  if (!autorizado) {
    if (!activa) return null;
    return (
      <div className="aviso-actualizar" role="status" aria-live="polite">
        <b>El sistema se está actualizando</b>
        <p className="suave pequeno" style={{ margin: "4px 0 0" }}>Se reiniciará en unos minutos y le pedirá su usuario y contraseña. Termine lo que está haciendo.</p>
      </div>
    );
  }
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
        {desde != null && Date.now() - desde >= 45_000 && <button className="boton primario" onClick={() => { alCambiarVersion(); location.reload(); }}>Recargar ahora</button>}
        <p className="suave pequeno">Servidor: {sinConexion ? "sin respuesta (reiniciando)" : `responde, versión ${vcorta(e?.version)}`}{desde != null ? ` · ${Math.max(0, Math.round((Date.now() - desde) / 1000))} s` : ""}</p>
        {pasados >= 3 && <button className="enlace" onClick={() => setOcultar(true)}>Está tardando demasiado: cerrar este aviso</button>}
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
          const r = await fetch(`${base}/actualizacion/estado`, { cache: "no-store", signal: AbortSignal.timeout(2500) });
          const d = r.ok ? ((await r.json()) as Estado) : null;
          if (d && !d.actualizando) {
            const guardada = leer(base);
            if (guardada && guardada !== d.version) { guardar(base, d.version); alCambiarVersion(); location.reload(); return; }
            if (!guardada) guardar(base, d.version);
          }
        }
      } catch { /* sin servidor: se abre igual */ }
      if (vivo) setListo(true);
    })();
    return () => { vivo = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return listo;
}

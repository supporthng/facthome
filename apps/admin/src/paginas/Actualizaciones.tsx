import { useEffect, useState } from "react";
import { api, puede } from "../api";
import { Aviso, Encabezado, Kpi, useDatos, versionCliente, versionNueva } from "../ui";

/** Versión instalada de FactHome y actualización con un clic (servidor principal o de sucursal). */
interface Estado {
  actual: string; disponible: string | null; notas: string | null; publicada: string | null; hayNueva: boolean; retenida?: boolean; puedeInstalar: boolean; modo: string; licenciaActiva?: boolean; pruebaActualiza?: boolean;
  proceso: { estado: "DESCARGANDO" | "INSTALANDO" | "ERROR"; version: string; mensaje: string | null; desde: string } | null;
  cajasEnUso?: { n: number; cajas: string[] };
  programada?: { version: string; desde: string } | null;
}

/**
 * Después de pedir la instalación, esta ventana espera a que el servidor termine (se reinicia) y se recarga sola con la
 * versión nueva. Pregunta al mismo servidor al que está conectada esta administración (también en las apps remotas, celular
 * o Windows), así no depende de que alcance a ver el aviso «Actualizando» mientras el servidor se reinicia.
 */
export async function recargarAlTerminar(antes: string, avisar: (t: string, tipo: "ok" | "error" | "info") => void) {
  const inicio = Date.now();
  avisar("Actualizando… no cierre esta ventana: cuando termine se recarga sola.", "info");
  while (Date.now() - inicio < 20 * 60_000) {
    await new Promise((r) => setTimeout(r, 3000));
    try {
      const d = await api<Estado>(`/central/actualizacion?t=${Date.now()}`);
      if (d.proceso?.estado === "ERROR") { avisar(`La actualización falló: ${d.proceso.mensaje ?? "error desconocido"}. Se conservó la versión anterior.`, "error"); return; }
      if (d.actual !== antes && !d.proceso) { avisar("Actualización lista. Recargando…", "ok"); setTimeout(() => location.reload(), 600); return; }
    } catch { /* el servidor se está reiniciando: se vuelve a intentar */ }
  }
  avisar("La actualización tarda más de lo normal. Recargue esta página en unos minutos.", "info");
}

export function Actualizaciones() {
  const [ruta, setRuta] = useState("/central/actualizacion");
  const { datos: d, error, recargar } = useDatos<Estado>(ruta);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" | "info" } | null>(null);
  const [trabajando, setTrabajando] = useState(false);

  const enUso = (d?.cajasEnUso?.n ?? 0) > 0;
  const quienes = d?.cajasEnUso?.cajas?.length ? `Turno abierto en ${d.cajasEnUso.cajas.join(", ")}` : "Hay ventas en curso";
  /** modo: "ahora" (pregunta si hay cajas en uso), "libre" (espera un momento sin ventas) o "forzar". */
  const instalar = async (modo: "ahora" | "libre" | "forzar") => {
    if (modo === "forzar" && !confirm(`${quienes}. Actualizar ahora detiene esa caja unos minutos y puede cortar una venta en curso. ¿Actualizar de todos modos?`)) return;
    if (modo !== "libre" && !enUso && !confirm(`¿Instalar FactHome ${d?.disponible}? El servidor se reinicia (1 a 3 minutos). Las cajas de otros equipos siguen vendiendo mientras tanto.`)) return;
    setTrabajando(true); setMsg(null);
    try {
      const antes = d?.actual ?? "";
      if (modo === "libre") {
        await api("/central/actualizacion/instalar", { cuerpo: { cuando: "libre" } });
        setMsg({ t: "Listo: se instalará sola en cuanto no haya turnos de caja abiertos ni ventas.", tipo: "ok" });
        recargar();
        setTrabajando(false);
        return;
      }
      await api("/central/actualizacion/instalar", { cuerpo: { forzar: modo === "forzar" } });
      setMsg({ t: "Instalando… el servidor se reinicia.", tipo: "info" });
      void recargarAlTerminar(antes, (t, tipo) => setMsg({ t, tipo })).finally(() => setTrabajando(false));
      return;
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
    setTrabajando(false);
  };
  const cancelarProgramada = async () => {
    try { await api("/central/actualizacion/cancelar-programada", { cuerpo: {} }); recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  const sinPermiso = d ? d.licenciaActiva === false && !d.pruebaActualiza : false;
  return (
    <>
      <Encabezado titulo="Actualizaciones" descripcion="Versión de FactHome de este servidor. Las cajas y la administración web se actualizan solas con él; las sucursales siguen al servidor principal.">
        <button className="boton" onClick={() => { setRuta(`/central/actualizacion?revisar=1&t=${Date.now()}`); recargar(); }}>Buscar ahora</button>
      </Encabezado>
      <Aviso texto={error} />
      {d && (
        <>
          <div className="kpis">
            <Kpi titulo="Versión instalada" valor={versionCliente(d.actual)} detalle={`Compilación ${d.actual}`} />
            <Kpi titulo="Última publicada" valor={d.disponible ? versionCliente(d.disponible) : "—"} tono={d.hayNueva ? "alerta" : "ok"}
              detalle={d.publicada ? `Compilación ${d.disponible} · ${new Date(d.publicada).toLocaleDateString("es-DO", { day: "numeric", month: "long", year: "numeric" })}` : d.retenida ? "Su proveedor aún no le ha enviado una versión nueva" : "No se pudo consultar la versión publicada"} />
          </div>
          {d.proceso && (
            <Aviso tipo={d.proceso.estado === "ERROR" ? "error" : "info"}
              texto={d.proceso.estado === "ERROR" ? `La actualización a ${versionCliente(d.proceso.version.replace(/\.0$/, ""))} falló: ${d.proceso.mensaje}` : `Actualizando a ${versionCliente(d.proceso.version.replace(/\.0$/, ""))}…`} />
          )}
          {d.hayNueva ? (
            <div className="panel">
              <h3 style={{ marginTop: 0 }}>Hay una versión nueva: {versionNueva(d.disponible, d.actual)}</h3>
              {d.notas && <pre className="notas-version">{d.notas}</pre>}
              {d.puedeInstalar && d.programada && (
                <Aviso tipo="info" texto="Actualización programada: se instalará sola cuando no haya turnos de caja abiertos ni ventas." />
              )}
              {d.puedeInstalar && enUso && !d.programada && (
                <p className="suave pequeno" style={{ margin: "0 0 10px" }}><b>{quienes}.</b> Actualizar reinicia el servidor y detiene esa caja unos minutos: mejor hacerlo cuando no haya ventas.</p>
              )}
              {d.puedeInstalar
                ? <div className="en-linea">
                    {d.programada
                      ? <button className="boton" onClick={cancelarProgramada}>Cancelar la programada</button>
                      : enUso
                        ? <button className="boton primario" disabled={trabajando || !puede("*") || sinPermiso} onClick={() => instalar("libre")}>Actualizar cuando no haya ventas</button>
                        : <button className="boton primario" disabled={trabajando || !puede("*") || sinPermiso} onClick={() => instalar("ahora")}>{trabajando ? "Preparando…" : `Instalar ${versionCliente(d.disponible)}`}</button>}
                    {enUso && !d.programada && <button className="boton fantasma" disabled={trabajando || !puede("*") || sinPermiso} onClick={() => instalar("forzar")}>Actualizar ahora de todos modos</button>}
                  </div>
                : <p className="suave">Esta instalación se actualiza desde su proveedor.</p>}
              {!puede("*") && <p className="suave pequeno">Solo un administrador puede instalarla.</p>}
              {d.puedeInstalar && sinPermiso && (
                <p className="suave pequeno">Las actualizaciones desde aquí requieren la licencia activa (durante la versión de prueba no están disponibles). <a href="#licencia">Activar licencia</a></p>
              )}
              {d.modo === "central" && <p className="suave pequeno">Después, cada sucursal se actualiza sola en un momento sin ventas.</p>}
            </div>
          ) : d.disponible ? (
            <p className="suave">Tiene la versión más reciente publicada.</p>
          ) : d.retenida ? (
            <Aviso tipo="info" texto="Su proveedor todavía no le ha enviado una versión nueva. Cuando se la habilite, aparecerá aquí el botón para instalarla." />
          ) : (
            <Aviso tipo="info" texto="No se ha podido verificar si hay actualizaciones. Compruebe la conexión del servidor con el portal y que exista una publicación de instalador completada en GitHub Releases." />
          )}
          {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
        </>
      )}
    </>
  );
}


/**
 * Al abrir el sistema (y cada media hora) se consulta si hay una versión nueva; si la hay, un administrador
 * ve un aviso arriba con el botón para actualizar. «Más tarde» lo oculta hasta que se abra el sistema de nuevo.
 */
export function AvisoActualizacion({ irA }: { irA: () => void }) {
  const [d, setD] = useState<Estado | null>(null);
  const [oculto, setOculto] = useState(false);
  const [msg, setMsg] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const admin = puede("*");
  useEffect(() => {
    if (!admin) return;
    let vivo = true;
    const revisar = () => api<Estado>(`/central/actualizacion?revisar=1&t=${Date.now()}`).then((r) => { if (vivo) setD(r); }).catch(() => {});
    revisar();
    const t = setInterval(revisar, 30 * 60_000);
    return () => { vivo = false; clearInterval(t); };
  }, [admin]);
  if (!admin || !d || !d.hayNueva || !d.puedeInstalar || oculto) return null;
  if (d.proceso && d.proceso.estado !== "ERROR") return null;
  const instalar = async () => {
    if (!confirm(`¿Instalar FactHome ${versionNueva(d.disponible, d.actual)}? El servidor se reinicia (1 a 3 minutos). Las cajas siguen vendiendo mientras tanto.`)) return;
    setTrabajando(true); setMsg("");
    try {
      const antes = d.actual;
      await api("/central/actualizacion/instalar", { cuerpo: {} });
      setMsg("Instalando… no cierre esta ventana: se recarga sola al terminar.");
      void recargarAlTerminar(antes, (t) => setMsg(t)).finally(() => setTrabajando(false));
      return;
    } catch (e) { setMsg((e as Error).message); }
    setTrabajando(false);
  };
  return (
    <div className="aviso-licencia">
      <span><b>Hay una versión nueva de FactHome: {versionNueva(d.disponible, d.actual)}</b> (usted tiene la {versionCliente(d.actual)}).{msg && <> {msg}</>}</span>
      <span style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <button className="enlace" onClick={irA}>Ver detalles</button>
        <button className="enlace" onClick={() => setOculto(true)}>Más tarde</button>
        <button className="boton primario" disabled={trabajando || (d.licenciaActiva === false && !d.pruebaActualiza)} onClick={instalar}>{trabajando ? "Preparando…" : "Actualizar ahora"}</button>
      </span>
    </div>
  );
}

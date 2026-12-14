import { useState } from "react";
import { api, puede } from "../api";
import { Aviso, useDatos } from "../ui";

interface Paso { id: string; titulo: string; detalle: string; ir: string; listo: boolean; opcional?: boolean; estado?: string }
interface Datos { pasos: Paso[]; hechos: number; necesarios: number }

const CLAVE_OCULTA = "facthome.puesta.oculta";
const leerOculta = () => { try { return localStorage.getItem(CLAVE_OCULTA) === "1"; } catch { return false; } };
const guardarOculta = (v: boolean) => { try { v ? localStorage.setItem(CLAVE_OCULTA, "1") : localStorage.removeItem(CLAVE_OCULTA); } catch { /* sin almacenamiento: no se recuerda */ } };
const ir = (seccion: string) => { location.hash = seccion; };

/** Puesta en marcha: lo necesario para empezar a vender y lo recomendado, paso a paso. */
export function PuestaEnMarcha() {
  const { datos, error } = useDatos<Datos>("/central/puesta-en-marcha");
  const [oculta, setOculta] = useState(leerOculta);
  if (error) return <p className="error">{error}</p>;
  if (!datos) return <p className="suave">Cargando…</p>;
  const { pasos, hechos, necesarios } = datos;
  const pct = necesarios ? Math.round((hechos / necesarios) * 100) : 100;
  const siguiente = pasos.find((p) => !p.listo && !p.opcional) ?? pasos.find((p) => !p.listo);
  const completo = hechos === necesarios;
  return (
    <div className="puesta">
      <section className="puesta-cabecera">
        <div className="puesta-anillo" role="img" aria-label={`${pct}% listo`}>
          <svg viewBox="0 0 36 36" aria-hidden="true">
            <circle cx="18" cy="18" r="15.5" className="pa-fondo" />
            <circle cx="18" cy="18" r="15.5" className="pa-avance" strokeDasharray={`${(pct / 100) * 97.4} 97.4`} />
          </svg>
          <b>{pct}%</b>
        </div>
        <div className="puesta-texto">
          <h2>Puesta en marcha</h2>
          <p>{completo
            ? "Lo necesario está listo: ya puede vender con FactHome. Los pasos recomendados lo dejan completo."
            : `${hechos} de ${necesarios} pasos necesarios listos. Siga en orden: cada uno toma pocos minutos.`}</p>
        </div>
        {siguiente && puede("admin.config") && <button className="puesta-seguir" onClick={() => ir(siguiente.ir)}>Seguir: {siguiente.titulo} →</button>}
      </section>
      <ol className="puesta-lista">
        {pasos.map((p, i) => (
          <li key={p.id}>
            <span className={"puesta-num" + (p.listo ? " listo" : "")} aria-hidden="true">{p.listo ? "✓" : i + 1}</span>
            <div className="puesta-paso">
              <p className="puesta-titulo">{p.titulo}{p.opcional && <span className="puesta-chip">Recomendado</span>}</p>
              <p className="suave">{p.detalle}</p>
              {p.estado && <p className={"puesta-estado" + (p.listo ? " ok" : "")}>{p.estado}</p>}
            </div>
            <button className={p.listo ? "boton" : "boton primario"} onClick={() => ir(p.ir)}>{p.listo ? "Revisar" : "Hacer ahora"}</button>
          </li>
        ))}
      </ol>
      <p className="suave puesta-pie">
        {oculta ? "El aviso de puesta en marcha está oculto en el inicio de este equipo." : "Mientras falten pasos necesarios, el inicio muestra un aviso para seguir aquí."}{" "}
        <button className="enlace" onClick={() => { guardarOculta(!oculta); setOculta(!oculta); }}>{oculta ? "Volver a mostrarlo" : "Ya no mostrar en el inicio"}</button>
      </p>
      {puede("*") && <EmpresaPrueba />}
    </div>
  );
}

/**
 * Empresa de prueba «Mueblería Demo»: una empresa aparte, con datos inventados, para practicar sin tocar la real
 * (vender, financiar, cobrar, facturar con e-CF simulado). Se entra con su propio usuario.
 */
function EmpresaPrueba() {
  const e = useDatos<{ existe: boolean; activa: boolean; permitida: boolean; acceso?: { usuario: string; clave: string; pinCaja: Record<string, string> } }>("/central/empresa-prueba");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const hacer = async (ruta: string, ok: string) => {
    setOcupado(true); setMsg(null);
    try { await api(ruta, { cuerpo: {} }); setMsg({ t: ok, tipo: "ok" }); e.recargar(); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
    setOcupado(false);
  };
  const d = e.datos;
  if (!d || !d.permitida) return null;
  return (
    <section className="tarjeta" style={{ marginTop: 18 }}>
      <h3 style={{ marginTop: 0 }}>Empresa de prueba</h3>
      <p>«Mueblería Demo» es una empresa <b>aparte de la suya</b>, con 40 productos de muebles y electrodomésticos, 40 clientes, planes de financiamiento y
        facturación electrónica simulada, todo inventado. Trae historia de una tienda que ya trabaja: contratos al día y atrasados (con mora), un cobrador
        con su ruta, ventas esperando cobro en la caja, apartados con abonos e interesados del CRM.
        Sirve para practicar y enseñar al personal: lo que se haga allí no toca sus ventas, su inventario ni sus comprobantes.</p>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {d.activa && d.acceso ? (
        <>
          <p>Para entrar, cierre la sesión y use el usuario <b>{d.acceso.usuario}</b> con la contraseña <b>{d.acceso.clave}</b>.
            En la caja, los PIN son: {Object.entries(d.acceso.pinCaja).map(([k, v]) => `${k} ${v}`).join(" · ")}.</p>
          <button className="boton" disabled={ocupado} onClick={() => confirm("¿Apagar la empresa de prueba? Sus datos se guardan y se puede volver a encender.") && hacer("/central/empresa-prueba/apagar", "Empresa de prueba apagada.")}>Apagar la empresa de prueba</button>
        </>
      ) : (
        <button className="boton primario" disabled={ocupado} onClick={() => hacer("/central/empresa-prueba", d.existe ? "Empresa de prueba encendida." : "Empresa de prueba creada.")}>
          {ocupado ? "Preparando…" : d.existe ? "Volver a encender la empresa de prueba" : "Crear la empresa de prueba"}</button>
      )}
      {d.existe && (
        <div className="fila-acciones" style={{ marginTop: 12, borderTop: "1px solid #dde5ef", paddingTop: 12 }}>
          <span className="suave pequeno" style={{ flex: 1 }}>¿Ya terminó de practicar? Borre la empresa de prueba con todos sus datos inventados y trabaje solo con la suya.
            Sus ventas, clientes, inventario y comprobantes reales no se tocan. Si la necesita otra vez, se puede volver a crear.</span>
          <button className="boton peligro" disabled={ocupado} onClick={() => confirm("¿Borrar la empresa de prueba «Mueblería Demo» con todos sus datos (ventas, contratos, clientes, productos y usuarios de prueba)?\n\nSu empresa real no se toca. Esto no se puede deshacer.")
            && hacer("/central/empresa-prueba/borrar", "Empresa de prueba borrada. Ya puede trabajar solo con sus datos reales.")}>{ocupado ? "Borrando…" : "Borrar la empresa de prueba"}</button>
        </div>
      )}
    </section>
  );
}

/** Franja del inicio con el avance; solo mientras falten pasos necesarios. */
export function BarraPuesta() {
  const permitido = puede("admin.config");
  const { datos } = useDatos<Datos>(permitido ? "/central/puesta-en-marcha" : null);
  if (!permitido || !datos || leerOculta()) return null;
  const sigue = datos.pasos.find((p) => !p.listo && !p.opcional);
  if (!sigue) return null;
  const pct = Math.round((datos.hechos / datos.necesarios) * 100);
  return (
    <button className="barra-puesta" onClick={() => ir("puesta")}>
      <b>Puesta en marcha · {datos.hechos} de {datos.necesarios}</b>
      <span className="barra-puesta-riel" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
      <span className="suave">Sigue: {sigue.titulo.toLowerCase()}</span>
      <span className="barra-puesta-ir">Continuar →</span>
    </button>
  );
}

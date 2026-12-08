import { useState, type ReactNode } from "react";
import { api, puede, rd } from "../api";
import { TIPOS_EMPLEO, type EvaluacionCredito, type HistorialCredito, type TipoEmpleo } from "@facthome/compartido";
import { Aviso, Encabezado, useDatos } from "../ui";
import { reducirImagen } from "../imagen";

/**
 * Solicitud de crédito: la ficha de evaluación del cliente antes de financiarle (dónde vive, dónde trabaja, cuánto gana, referencias).
 * La llena el vendedor; el gerente la aprueba con un límite (que pasa a ser el límite de crédito del cliente) o la rechaza.
 */
export interface Solicitud {
  id: string; clienteId: string; cliente: string; documento: string | null; telefono: string | null; estado: "PENDIENTE" | "APROBADA" | "RECHAZADA" | "REVISION";
  datos: Datos; limiteSolicitado: string | null; limiteAprobado: string | null; motivo: string | null; vence: string | null;
  creadoEn: string; revisadoEn: string | null; creadoPor: string | null; revisadoPor: string | null; limiteActual: string; debeHoy: string; contratosActivos: number;
  tieneCedula: boolean; puntaje: number | null; evaluacion: EvaluacionCredito | null;
}
interface Datos {
  direccion?: string; sector?: string; ciudad?: string; vivienda?: "PROPIA" | "ALQUILADA" | "FAMILIAR"; tiempoResidencia?: string; telefono2?: string;
  trabajo: { empresa?: string; cargo?: string; telefono?: string; direccion?: string; tiempo?: string };
  ingresos: number; otrosIngresos?: number; dependientes?: number; gastos?: number; tipoEmpleo?: TipoEmpleo; antiguedadMeses?: number;
  documentos?: { cartaTrabajo?: boolean; comprobantes?: boolean };
  referencias: { nombre: string; telefono: string; relacion?: string }[]; notas?: string;
}
const VIVIENDA = { PROPIA: "Propia", ALQUILADA: "Alquilada", FAMILIAR: "De un familiar" };
const fecha = (f: string) => new Date(f.length === 10 ? f + "T12:00:00" : f).toLocaleDateString("es-DO", { timeZone: "America/Santo_Domingo" });

/** Estado de crédito del cliente en la venta: si la empresa exige solicitud, avisa y deja llenarla ahí mismo */
export function EstadoSolicitud({ base, cliente }: { base: string; cliente: { id: string; nombre: string } }) {
  const r = useDatos<{ exige: boolean; vigente: { limite: string; vence: string | null } | null; solicitudes: Solicitud[] }>(`${base}/solicitudes-credito?clienteId=${cliente.id}`);
  const [abierta, setAbierta] = useState(false);
  if (!r.datos) return null;
  const ultima = r.datos.solicitudes[0];
  return (
    <div style={{ margin: "4px 0" }}>
      {r.datos.vigente ? <span className="texto-ok pequeno">Crédito aprobado hasta {rd(r.datos.vigente.limite)}{r.datos.vigente.vence ? ` (vale hasta ${fecha(r.datos.vigente.vence)})` : ""}.</span>
        : ultima?.estado === "PENDIENTE" ? <span className="suave pequeno">Solicitud de crédito enviada el {fecha(ultima.creadoEn)}: esperando al gerente.</span>
        : ultima?.estado === "REVISION" ? <span className="texto-alerta pequeno">El gerente pidió revisar la solicitud{ultima.motivo ? `: ${ultima.motivo}` : ""}. Envíe una nueva con lo que falta.</span>
        : r.datos.exige ? <span className="texto-alerta pequeno">{ultima?.estado === "RECHAZADA" ? `La última solicitud se rechazó${ultima.motivo ? ` (${ultima.motivo})` : ""}. ` : ""}Para comprar a plazos necesita una solicitud de crédito aprobada.</span>
        : null}
      {!r.datos.vigente && ultima?.estado !== "PENDIENTE" && (
        <button className="boton chico" style={{ marginLeft: 8 }} onClick={() => setAbierta(true)}>Solicitud de crédito</button>
      )}
      {abierta && <FormSolicitud base={base} cliente={cliente} onCerrar={() => setAbierta(false)} onListo={() => { setAbierta(false); r.recargar(); }} />}
    </div>
  );
}

export function FormSolicitud({ base, cliente, onCerrar, onListo }: { base: string; cliente: { id: string; nombre: string }; onCerrar: () => void; onListo: () => void }) {
  const [d, setD] = useState<Datos & { ingresosTxt: string; otrosTxt: string; limiteTxt: string; gastosTxt: string; antiguedadTxt: string }>({
    trabajo: {}, ingresos: 0, ingresosTxt: "", otrosTxt: "", limiteTxt: "", gastosTxt: "", antiguedadTxt: "", referencias: [{ nombre: "", telefono: "", relacion: "" }, { nombre: "", telefono: "", relacion: "" }],
  });
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [cedula, setCedula] = useState<{ frente?: string; dorso?: string }>({});
  const num = (v: string) => v.replace(/[^\d.]/g, "");
  const foto = (lado: "frente" | "dorso", etiqueta: string) => (
    <label className="campo" style={{ width: 200 }}><span>{etiqueta}</span>
      {cedula[lado] ? <img src={cedula[lado]} alt={etiqueta} style={{ width: 190, borderRadius: 6, border: "1px solid var(--borde, #ddd)" }} /> : null}
      <input type="file" accept="image/*" capture="environment" onChange={async (e) => {
        const f = e.target.files?.[0]; e.target.value = "";
        if (!f) return;
        try { const d = await reducirImagen(f); setCedula((x) => ({ ...x, [lado]: d })); setError(""); } catch (err) { setError((err as Error).message); }
      }} /></label>
  );
  const campo = (k: keyof Datos, etiqueta: string, ancho = 220) => (
    <label className="campo"><span>{etiqueta}</span><input value={(d[k] as string) ?? ""} onChange={(e) => setD({ ...d, [k]: e.target.value })} style={{ width: ancho }} /></label>
  );
  const trabajo = (k: keyof Datos["trabajo"], etiqueta: string, ancho = 220) => (
    <label className="campo"><span>{etiqueta}</span><input value={d.trabajo[k] ?? ""} onChange={(e) => setD({ ...d, trabajo: { ...d.trabajo, [k]: e.target.value } })} style={{ width: ancho }} /></label>
  );
  const refs = d.referencias.filter((x) => x.nombre.trim() || x.telefono.trim());
  const enviar = async () => {
    setError(""); setEnviando(true);
    try {
      const { ingresosTxt, otrosTxt, limiteTxt, gastosTxt, antiguedadTxt, ...datos } = d;
      await api(`${base}/solicitudes-credito`, { cuerpo: {
        clienteId: cliente.id, ...(Number(limiteTxt) > 0 ? { limiteSolicitado: Number(limiteTxt) } : {}),
        datos: { ...datos, ingresos: Number(ingresosTxt) || 0, ...(Number(otrosTxt) > 0 ? { otrosIngresos: Number(otrosTxt) } : {}), referencias: refs,
          ...(gastosTxt !== "" ? { gastos: Number(gastosTxt) || 0 } : {}), ...(antiguedadTxt !== "" ? { antiguedadMeses: Math.round(Number(antiguedadTxt) || 0) } : {}) },
        cedula,
      } });
      onListo();
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal ancho" style={{ maxHeight: "92vh", overflow: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Solicitud de crédito · {cliente.nombre}</h3>
        <b>Dónde vive</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
          {campo("direccion", "Dirección (calle y número)", 300)}{campo("sector", "Sector", 160)}{campo("ciudad", "Ciudad", 160)}
          <label className="campo"><span>Vivienda</span>
            <select value={d.vivienda ?? ""} onChange={(e) => setD({ ...d, vivienda: (e.target.value || undefined) as Datos["vivienda"] })}>
              <option value="">—</option>{Object.entries(VIVIENDA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {campo("tiempoResidencia", "Tiempo viviendo ahí", 140)}{campo("telefono2", "Otro teléfono", 140)}
        </div>
        <b>Dónde trabaja</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
          {trabajo("empresa", "Empresa o negocio")}{trabajo("cargo", "Cargo u oficio", 160)}{trabajo("telefono", "Teléfono del trabajo", 150)}
          {trabajo("direccion", "Dirección del trabajo", 260)}{trabajo("tiempo", "Tiempo trabajando", 140)}
          <label className="campo"><span>Tipo de empleo</span>
            <select value={d.tipoEmpleo ?? ""} onChange={(e) => setD({ ...d, tipoEmpleo: (e.target.value || undefined) as TipoEmpleo | undefined })}>
              <option value="">—</option>{Object.entries(TIPOS_EMPLEO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label className="campo"><span>Meses en ese trabajo</span><input inputMode="numeric" value={d.antiguedadTxt} onChange={(e) => setD({ ...d, antiguedadTxt: e.target.value.replace(/\D/g, "") })} style={{ width: 110 }} /></label>
        </div>
        <b>Ingresos</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
          <label className="campo"><span>Ingreso mensual (RD$)</span><input inputMode="decimal" value={d.ingresosTxt} onChange={(e) => setD({ ...d, ingresosTxt: num(e.target.value) })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Otros ingresos (RD$)</span><input inputMode="decimal" value={d.otrosTxt} onChange={(e) => setD({ ...d, otrosTxt: num(e.target.value) })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Gastos del mes (RD$)</span><input inputMode="decimal" value={d.gastosTxt} placeholder="Alquiler, comida, préstamos…" onChange={(e) => setD({ ...d, gastosTxt: num(e.target.value) })} style={{ width: 170 }} /></label>
          <label className="campo"><span>Dependientes</span><input inputMode="numeric" value={d.dependientes ?? ""} onChange={(e) => setD({ ...d, dependientes: Number(e.target.value.replace(/\D/g, "")) || undefined })} style={{ width: 90 }} /></label>
          <label className="campo"><span>Crédito que pide (RD$)</span><input inputMode="decimal" value={d.limiteTxt} onChange={(e) => setD({ ...d, limiteTxt: num(e.target.value) })} style={{ width: 140 }} /></label>
        </div>
        <b>Referencias</b>
        {d.referencias.map((r, i) => (
          <div key={i} className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
            <label className="campo"><span>Nombre</span><input value={r.nombre} onChange={(e) => setD({ ...d, referencias: d.referencias.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)) })} style={{ width: 220 }} /></label>
            <label className="campo"><span>Teléfono</span><input value={r.telefono} onChange={(e) => setD({ ...d, referencias: d.referencias.map((x, j) => (j === i ? { ...x, telefono: e.target.value } : x)) })} style={{ width: 140 }} /></label>
            <label className="campo"><span>Relación</span><input value={r.relacion ?? ""} placeholder="Familiar, vecino, jefe…" onChange={(e) => setD({ ...d, referencias: d.referencias.map((x, j) => (j === i ? { ...x, relacion: e.target.value } : x)) })} style={{ width: 150 }} /></label>
          </div>
        ))}
        {d.referencias.length < 4 && <button className="boton chico" onClick={() => setD({ ...d, referencias: [...d.referencias, { nombre: "", telefono: "", relacion: "" }] })}>Otra referencia</button>}
        <b style={{ display: "block", marginTop: 8 }}>Comprobantes de ingreso que trajo</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
          <label className="interruptor"><input type="checkbox" checked={!!d.documentos?.cartaTrabajo} onChange={(e) => setD({ ...d, documentos: { ...d.documentos, cartaTrabajo: e.target.checked } })} /><span>Carta de trabajo</span></label>
          <label className="interruptor"><input type="checkbox" checked={!!d.documentos?.comprobantes} onChange={(e) => setD({ ...d, documentos: { ...d.documentos, comprobantes: e.target.checked } })} /><span>Comprobantes de pago o estados de cuenta</span></label>
        </div>
        <b style={{ display: "block", marginTop: 8 }}>Cédula</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4, alignItems: "flex-start" }}>{foto("frente", "Frente")}{foto("dorso", "Dorso")}</div>
        <label className="campo" style={{ marginTop: 8 }}><span>Notas</span><textarea rows={2} value={d.notas ?? ""} onChange={(e) => setD({ ...d, notas: e.target.value })} style={{ width: "100%" }} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={enviando || !(Number(d.ingresosTxt) > 0) || !refs.length} onClick={enviar}>Enviar al gerente</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

/** El gerente revisa las solicitudes: aprueba con un límite (que pasa al cliente) o rechaza con su motivo */
export function SolicitudesCredito() {
  const [estado, setEstado] = useState<"PENDIENTE" | "APROBADA" | "RECHAZADA" | "REVISION" | "TODAS">("PENDIENTE");
  const r = useDatos<Solicitud[]>(`/central/cxc/solicitudes?estado=${estado}`);
  const cfg = useDatos<{ exigir: boolean; meses: number }>("/central/cxc/config/solicitudes");
  const [ver, setVer] = useState<Solicitud | null>(null);
  const [fotos, setFotos] = useState<{ frente: string | null; dorso: string | null } | null>(null);
  const verCedula = async (id: string) => {
    try { setFotos(await api<{ frente: string | null; dorso: string | null }>(`/central/cxc/solicitudes/${id}/cedula`)); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const [limite, setLimite] = useState("");
  const [motivo, setMotivo] = useState("");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const puedeRevisar = puede("admin.cxc");
  const [ev, setEv] = useState<{ evaluacion: EvaluacionCredito; historial: HistorialCredito } | null>(null);
  const abrir = async (s: Solicitud) => {
    setFotos(null); setEv(null); setVer(s); setMotivo("");
    setLimite(s.limiteSolicitado ? String(Number(s.limiteSolicitado)) : "");
    if (s.estado !== "PENDIENTE") return; // revisada: se muestra la evaluación guardada de ese momento
    try {
      const e = await api<{ evaluacion: EvaluacionCredito; historial: HistorialCredito }>(`/central/cxc/solicitudes/${s.id}/evaluacion`);
      setEv(e);
      // límite propuesto: lo que pide, sin pasar del sugerido (o el sugerido si no pidió)
      const sug = e.evaluacion.limiteSugerido, pide = Number(s.limiteSolicitado ?? 0);
      const prop = pide > 0 ? (sug > 0 ? Math.min(pide, sug) : pide) : sug;
      if (prop > 0) setLimite(String(prop));
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const revisar = async (accion: "APROBAR" | "RECHAZAR" | "REVISION") => {
    if (!ver) return;
    const aprobar = accion === "APROBAR";
    try {
      await api(`/central/cxc/solicitudes/${ver.id}/revisar`, { cuerpo: { aprobar, ...(accion === "REVISION" ? { revision: true } : {}), ...(aprobar ? { limite: Number(limite) } : {}), ...(motivo.trim() ? { motivo: motivo.trim() } : {}) } });
      setMsg({ t: aprobar ? `Crédito de ${ver.cliente} aprobado hasta ${rd(limite)}.` : accion === "REVISION" ? `Solicitud de ${ver.cliente} devuelta al vendedor para revisión.` : `Solicitud de ${ver.cliente} rechazada.`, tipo: "ok" });
      setVer(null); setLimite(""); setMotivo(""); r.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const guardarCfg = async (exigir: boolean, meses: number) => {
    try { await api("/central/cxc/config/solicitudes", { metodo: "PUT", cuerpo: { exigir, meses } }); cfg.recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const fila = (t: string, v: ReactNode) => v ? <div><span className="suave">{t}:</span> {v}</div> : null;
  return (
    <>
      <Encabezado titulo="Solicitudes de crédito" descripcion="Revise la ficha del cliente antes de financiarle: apruébela con un límite o recházela." />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {cfg.datos && puedeRevisar && (
        <div className="panel cab-compra">
          <label className="interruptor"><input type="checkbox" checked={cfg.datos.exigir} onChange={(e) => guardarCfg(e.target.checked, cfg.datos!.meses)} />
            <span>Exigir solicitud aprobada para vender a plazos</span></label>
          <label className="campo"><span>Una aprobación vale (meses)</span>
            <input inputMode="numeric" defaultValue={cfg.datos.meses} style={{ width: 80 }} onBlur={(e) => { const m = Number(e.target.value); if (m >= 1 && m <= 60 && m !== cfg.datos!.meses) void guardarCfg(cfg.datos!.exigir, m); }} /></label>
        </div>
      )}
      <div className="fila-acciones">
        {(["PENDIENTE", "REVISION", "APROBADA", "RECHAZADA", "TODAS"] as const).map((e) => (
          <button key={e} className={"boton chico" + (estado === e ? " primario" : "")} onClick={() => setEstado(e)}>{{ PENDIENTE: "Pendientes", REVISION: "En revisión", APROBADA: "Aprobadas", RECHAZADA: "Rechazadas", TODAS: "Todas" }[e]}</button>
        ))}
      </div>
      <Aviso texto={r.error} />
      <div className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Cliente</th><th>Enviada</th><th>Por</th><th className="der">Ingreso</th><th className="der">Pide</th><th className="der">Puntaje</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {!r.datos?.length && <tr><td colSpan={8} className="suave">{r.datos ? "No hay solicitudes." : "Cargando…"}</td></tr>}
            {r.datos?.map((s) => (
              <tr key={s.id}>
                <td><b>{s.cliente}</b><div className="suave pequeno">{s.documento ?? ""} {s.telefono ?? ""}</div></td>
                <td>{fecha(s.creadoEn)}</td><td>{s.creadoPor ?? "—"}</td>
                <td className="der">{rd(s.datos.ingresos + (s.datos.otrosIngresos ?? 0))}</td>
                <td className="der">{s.limiteSolicitado ? rd(s.limiteSolicitado) : "—"}</td>
                <td className="der">{s.puntaje != null ? <b>{s.puntaje}</b> : <span className="suave">—</span>}</td>
                <td>{s.estado === "APROBADA" ? <span className="texto-ok">Aprobada · {rd(s.limiteAprobado ?? 0)}</span> : s.estado === "RECHAZADA" ? <span className="texto-alerta">Rechazada</span> : s.estado === "REVISION" ? <span className="texto-alerta">En revisión</span> : "Pendiente"}</td>
                <td className="der"><button className="boton chico" onClick={() => abrir(s)}>{s.estado === "PENDIENTE" && puedeRevisar ? "Evaluar" : "Ver"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ver && (
        <div className="fondo-modal" onMouseDown={() => setVer(null)}>
          <div className="modal ancho" style={{ maxHeight: "92vh", overflow: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Evaluación crediticia · {ver.cliente}</h3>
            {(ev?.evaluacion ?? ver.evaluacion) ? <PanelEvaluacion e={(ev?.evaluacion ?? ver.evaluacion)!} pide={ver.limiteSolicitado} guardada={!ev} />
              : ver.estado === "PENDIENTE" && <p className="suave">Calculando el puntaje…</p>}
            <div className="tabla-contrato"><div className="datos">
              {fila("Cédula", ver.documento)}{fila("Teléfono", [ver.telefono, ver.datos.telefono2].filter(Boolean).join(" · "))}
              {fila("Dirección", [ver.datos.direccion, ver.datos.sector, ver.datos.ciudad].filter(Boolean).join(", "))}
              {fila("Vivienda", ver.datos.vivienda ? `${VIVIENDA[ver.datos.vivienda]}${ver.datos.tiempoResidencia ? ` · ${ver.datos.tiempoResidencia}` : ""}` : ver.datos.tiempoResidencia)}
              {fila("Trabajo", [ver.datos.trabajo.empresa, ver.datos.trabajo.cargo, ver.datos.trabajo.tiempo].filter(Boolean).join(" · "))}
              {fila("Teléfono del trabajo", ver.datos.trabajo.telefono)}{fila("Dirección del trabajo", ver.datos.trabajo.direccion)}
              {fila("Ingreso mensual", rd(ver.datos.ingresos))}{fila("Otros ingresos", ver.datos.otrosIngresos ? rd(ver.datos.otrosIngresos) : null)}
              {fila("Dependientes", ver.datos.dependientes)}
              {fila("Hoy debe", rd(ver.debeHoy))}{fila("Contratos abiertos", String(ver.contratosActivos))}{fila("Límite actual", rd(ver.limiteActual))}
            </div></div>
            <b>Referencias</b>
            <ul style={{ margin: "4px 0 8px 18px", padding: 0 }}>{ver.datos.referencias.map((x, i) => <li key={i}>{x.nombre} · {x.telefono}{x.relacion ? ` · ${x.relacion}` : ""}</li>)}</ul>
            {ver.datos.notas && <p><span className="suave">Notas:</span> {ver.datos.notas}</p>}
            {ver.tieneCedula && (fotos
              ? <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
                  {fotos.frente && <a href={fotos.frente} target="_blank" rel="noreferrer"><img src={fotos.frente} alt="Cédula, frente" style={{ width: 300, borderRadius: 8 }} /></a>}
                  {fotos.dorso && <a href={fotos.dorso} target="_blank" rel="noreferrer"><img src={fotos.dorso} alt="Cédula, dorso" style={{ width: 300, borderRadius: 8 }} /></a>}
                </div>
              : puedeRevisar && <button className="boton chico" onClick={() => verCedula(ver.id)}>Ver cédula</button>)}
            {!ver.tieneCedula && <p className="suave pequeno">Sin fotos de la cédula.</p>}
            <p className="suave pequeno">Enviada por {ver.creadoPor ?? "—"} el {fecha(ver.creadoEn)}.{ver.revisadoEn ? ` Revisada por ${ver.revisadoPor ?? "—"} el ${fecha(ver.revisadoEn)}${ver.motivo ? `: ${ver.motivo}` : ""}.` : ""}</p>
            {ver.estado === "PENDIENTE" && puedeRevisar ? (
              <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "end" }}>
                <label className="campo"><span>Límite que aprueba (RD$)</span><input inputMode="decimal" value={limite} onChange={(e) => setLimite(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 140 }} /></label>
                <label className="campo" style={{ flex: "1 1 280px" }}><span>Observaciones del analista (obligatorias para revisión o rechazo)</span><textarea rows={2} value={motivo} maxLength={300} onChange={(e) => setMotivo(e.target.value)} style={{ width: "100%" }} /></label>
                <button className="boton primario" disabled={!(Number(limite) > 0)} onClick={() => revisar("APROBAR")}>Aprobar</button>
                <button className="boton" disabled={motivo.trim().length < 3} title="Devolverla al vendedor para completar datos" onClick={() => revisar("REVISION")}>Pedir revisión</button>
                <button className="boton peligro" disabled={motivo.trim().length < 3} onClick={() => revisar("RECHAZAR")}>Rechazar</button>
                <button className="boton" onClick={() => setVer(null)}>Cerrar</button>
              </div>
            ) : <div className="fila-acciones"><button className="boton" onClick={() => setVer(null)}>Cerrar</button></div>}
          </div>
        </div>
      )}
    </>
  );
}

const RIESGO = { BAJO: { t: "Riesgo bajo", c: "var(--ok)" }, MEDIO: { t: "Riesgo medio", c: "#e9a23b" }, ALTO: { t: "Riesgo alto", c: "var(--error)" } } as const;
/** Puntaje (indicador de media luna), detalle por criterio y lo que se sugiere aprobar */
function PanelEvaluacion({ e, pide, guardada }: { e: EvaluacionCredito; pide: string | null; guardada: boolean }) {
  const r = RIESGO[e.riesgo];
  const largo = Math.PI * 80;
  return (
    <div className="ev-panel">
      <div className="ev-indicador">
        <svg width="220" height="128" viewBox="0 0 200 116" role="img" aria-label={`Puntaje ${e.puntaje} de 100, ${r.t.toLowerCase()}`}>
          <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke="var(--borde)" strokeWidth="16" strokeLinecap="round" />
          <path d="M20 100 A80 80 0 0 1 180 100" fill="none" stroke={r.c} strokeWidth="16" strokeLinecap="round" strokeDasharray={`${(largo * e.puntaje) / 100} ${largo}`} />
          <text x="100" y="88" textAnchor="middle" fontSize="42" fontWeight="800" fill="currentColor">{e.puntaje}</text>
          <text x="100" y="109" textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--suave)">DE 100 PUNTOS</text>
        </svg>
        <span className="ev-riesgo" style={{ color: r.c, borderColor: r.c }}>{r.t}</span>
        <div className="ev-sugerido">
          <div><small>Límite sugerido</small><b>{rd(e.limiteSugerido)}</b></div>
          <div><small>Inicial recomendada</small><b>{e.inicialSugerida} %</b></div>
          <div><small>Cuota que puede pagar</small><b>{rd(e.cuotaMaxima)}</b></div>
          {pide && Number(pide) > 0 && <div><small>Pide</small><b>{rd(pide)}</b></div>}
        </div>
        {guardada && <p className="suave pequeno" style={{ margin: 0 }}>Puntaje calculado al revisarla.</p>}
      </div>
      <table className="tabla ev-criterios">
        <thead><tr><th>Criterio</th><th className="der">Peso</th><th className="der">Puntos</th></tr></thead>
        <tbody>
          {e.criterios.map((c) => (
            <tr key={c.id}>
              <td><b>{c.nombre}</b><div className="suave pequeno">{c.detalle}</div></td>
              <td className="der">{c.peso} %</td>
              <td className="der"><span className={"ev-puntos " + (c.puntos >= c.peso * 0.75 ? "ok" : c.puntos >= c.peso * 0.5 ? "medio" : "bajo")}>{c.puntos} / {c.peso}</span></td>
            </tr>
          ))}
          <tr className="ev-total"><td>Total</td><td className="der">100 %</td><td className="der"><b>{e.puntaje} / 100</b></td></tr>
        </tbody>
      </table>
    </div>
  );
}

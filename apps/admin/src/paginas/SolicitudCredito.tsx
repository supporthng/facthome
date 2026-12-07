import { useState, type ReactNode } from "react";
import { api, puede, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";
import { reducirImagen } from "../imagen";

/**
 * Solicitud de crédito: la ficha de evaluación del cliente antes de financiarle (dónde vive, dónde trabaja, cuánto gana, referencias).
 * La llena el vendedor; el gerente la aprueba con un límite (que pasa a ser el límite de crédito del cliente) o la rechaza.
 */
export interface Solicitud {
  id: string; clienteId: string; cliente: string; documento: string | null; telefono: string | null; estado: "PENDIENTE" | "APROBADA" | "RECHAZADA";
  datos: Datos; limiteSolicitado: string | null; limiteAprobado: string | null; motivo: string | null; vence: string | null;
  creadoEn: string; revisadoEn: string | null; creadoPor: string | null; revisadoPor: string | null; limiteActual: string; debeHoy: string; contratosActivos: number;
  tieneCedula: boolean;
}
interface Datos {
  direccion?: string; sector?: string; ciudad?: string; vivienda?: "PROPIA" | "ALQUILADA" | "FAMILIAR"; tiempoResidencia?: string; telefono2?: string;
  trabajo: { empresa?: string; cargo?: string; telefono?: string; direccion?: string; tiempo?: string };
  ingresos: number; otrosIngresos?: number; dependientes?: number;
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
  const [d, setD] = useState<Datos & { ingresosTxt: string; otrosTxt: string; limiteTxt: string }>({
    trabajo: {}, ingresos: 0, ingresosTxt: "", otrosTxt: "", limiteTxt: "", referencias: [{ nombre: "", telefono: "", relacion: "" }, { nombre: "", telefono: "", relacion: "" }],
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
      const { ingresosTxt, otrosTxt, limiteTxt, ...datos } = d;
      await api(`${base}/solicitudes-credito`, { cuerpo: {
        clienteId: cliente.id, ...(Number(limiteTxt) > 0 ? { limiteSolicitado: Number(limiteTxt) } : {}),
        datos: { ...datos, ingresos: Number(ingresosTxt) || 0, ...(Number(otrosTxt) > 0 ? { otrosIngresos: Number(otrosTxt) } : {}), referencias: refs },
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
        </div>
        <b>Ingresos</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap", marginTop: 4 }}>
          <label className="campo"><span>Ingreso mensual (RD$)</span><input inputMode="decimal" value={d.ingresosTxt} onChange={(e) => setD({ ...d, ingresosTxt: num(e.target.value) })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Otros ingresos (RD$)</span><input inputMode="decimal" value={d.otrosTxt} onChange={(e) => setD({ ...d, otrosTxt: num(e.target.value) })} style={{ width: 140 }} /></label>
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
  const [estado, setEstado] = useState<"PENDIENTE" | "APROBADA" | "RECHAZADA" | "TODAS">("PENDIENTE");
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
  const revisar = async (aprobar: boolean) => {
    if (!ver) return;
    try {
      await api(`/central/cxc/solicitudes/${ver.id}/revisar`, { cuerpo: { aprobar, ...(aprobar ? { limite: Number(limite) } : {}), ...(motivo.trim() ? { motivo: motivo.trim() } : {}) } });
      setMsg({ t: aprobar ? `Crédito de ${ver.cliente} aprobado hasta ${rd(limite)}.` : `Solicitud de ${ver.cliente} rechazada.`, tipo: "ok" });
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
        {(["PENDIENTE", "APROBADA", "RECHAZADA", "TODAS"] as const).map((e) => (
          <button key={e} className={"boton chico" + (estado === e ? " primario" : "")} onClick={() => setEstado(e)}>{{ PENDIENTE: "Pendientes", APROBADA: "Aprobadas", RECHAZADA: "Rechazadas", TODAS: "Todas" }[e]}</button>
        ))}
      </div>
      <Aviso texto={r.error} />
      <div className="tarjeta">
        <table className="tabla">
          <thead><tr><th>Cliente</th><th>Enviada</th><th>Por</th><th className="der">Ingreso</th><th className="der">Pide</th><th>Estado</th><th /></tr></thead>
          <tbody>
            {!r.datos?.length && <tr><td colSpan={7} className="suave">{r.datos ? "No hay solicitudes." : "Cargando…"}</td></tr>}
            {r.datos?.map((s) => (
              <tr key={s.id}>
                <td><b>{s.cliente}</b><div className="suave pequeno">{s.documento ?? ""} {s.telefono ?? ""}</div></td>
                <td>{fecha(s.creadoEn)}</td><td>{s.creadoPor ?? "—"}</td>
                <td className="der">{rd(s.datos.ingresos + (s.datos.otrosIngresos ?? 0))}</td>
                <td className="der">{s.limiteSolicitado ? rd(s.limiteSolicitado) : "—"}</td>
                <td>{s.estado === "APROBADA" ? <span className="texto-ok">Aprobada · {rd(s.limiteAprobado ?? 0)}</span> : s.estado === "RECHAZADA" ? <span className="texto-alerta">Rechazada</span> : "Pendiente"}</td>
                <td className="der"><button className="boton chico" onClick={() => { setFotos(null); setVer(s); setLimite(s.limiteSolicitado ? String(Number(s.limiteSolicitado)) : ""); setMotivo(""); }}>Ver</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {ver && (
        <div className="fondo-modal" onMouseDown={() => setVer(null)}>
          <div className="modal ancho" style={{ maxHeight: "92vh", overflow: "auto" }} onMouseDown={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{ver.cliente}</h3>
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
                <label className="campo"><span>Comentario o motivo del rechazo</span><input value={motivo} onChange={(e) => setMotivo(e.target.value)} style={{ width: 280 }} /></label>
                <button className="boton primario" disabled={!(Number(limite) > 0)} onClick={() => revisar(true)}>Aprobar</button>
                <button className="boton" disabled={motivo.trim().length < 3} onClick={() => revisar(false)}>Rechazar</button>
                <button className="boton" onClick={() => setVer(null)}>Cerrar</button>
              </div>
            ) : <div className="fila-acciones"><button className="boton" onClick={() => setVer(null)}>Cerrar</button></div>}
          </div>
        </div>
      )}
    </>
  );
}

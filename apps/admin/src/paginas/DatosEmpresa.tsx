import { useEffect, useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado } from "../ui";

interface Datos {
  rnc: string; razonSocial: string; nombreComercial: string; direccion: string; municipio: string; provincia: string;
  telefono: string; correo: string; sitioWeb: string; representante: string; rncBloqueado: boolean;
}

/** Datos generales de la empresa: salen en facturas, tickets, correos y comprobantes electrónicos. */
export function DatosEmpresa() {
  const [d, setD] = useState<Datos | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { api<Datos>("/central/empresa").then(setD).catch((e) => setMsg({ t: (e as Error).message, tipo: "error" })); }, []);
  if (!d) return <>{msg ? <Aviso texto={msg.t} /> : <p className="suave">Cargando…</p>}</>;
  const poner = (k: keyof Datos) => (e: React.ChangeEvent<HTMLInputElement>) => setD({ ...d, [k]: e.target.value });

  const guardar = async () => {
    setGuardando(true); setMsg(null);
    try {
      const { rncBloqueado: _b, ...cuerpo } = d;
      await api("/central/empresa", { metodo: "PUT", cuerpo: { ...cuerpo, rnc: d.rnc.replace(/\D/g, "") } });
      setMsg({ t: "Datos guardados. Los verá en facturas, tickets y comprobantes nuevos.", tipo: "ok" });
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
    setGuardando(false);
  };

  return (
    <>
      <Encabezado titulo="Datos de la empresa" descripcion="Nombre, RNC, dirección y contacto. Salen en facturas, tickets, correos y comprobantes electrónicos." />
      <div className="tarjeta" style={{ maxWidth: 860 }}>
        <div className="rejilla" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 10 }}>
          <label>RNC<input value={d.rnc} onChange={poner("rnc")} inputMode="numeric" maxLength={11} disabled={d.rncBloqueado} /></label>
          <label>Razón social<input value={d.razonSocial} onChange={poner("razonSocial")} maxLength={150} /></label>
          <label>Nombre comercial<input value={d.nombreComercial} onChange={poner("nombreComercial")} maxLength={150} placeholder="Como lo conocen sus clientes" /></label>
          <label>Representante<input value={d.representante} onChange={poner("representante")} maxLength={120} /></label>
          <label style={{ gridColumn: "1 / -1" }}>Dirección<input value={d.direccion} onChange={poner("direccion")} maxLength={200} placeholder="Calle, número, sector" /></label>
          <label>Municipio<input value={d.municipio} onChange={poner("municipio")} maxLength={80} /></label>
          <label>Provincia<input value={d.provincia} onChange={poner("provincia")} maxLength={80} /></label>
          <label>Teléfono<input value={d.telefono} onChange={poner("telefono")} inputMode="tel" maxLength={20} /></label>
          <label>Correo<input value={d.correo} onChange={poner("correo")} type="email" maxLength={120} /></label>
          <label>Sitio web<input value={d.sitioWeb} onChange={poner("sitioWeb")} maxLength={120} /></label>
        </div>
        {d.rncBloqueado && <CambiarRnc actual={d.rnc} />}
        <div style={{ marginTop: 12, display: "flex", gap: 10, alignItems: "center" }}>
          <button className="boton primario" onClick={guardar} disabled={guardando}>{guardando ? "Guardando…" : "Guardar"}</button>
          {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
        </div>
      </div>
      <TipoNegocio />
      <UnaSolaPersona />
      <CargosFactura />
    </>
  );
}

const TIPOS: [string, string][] = [
  ["TIENDA", "Tienda general (venta de contado y a crédito en caja)"],
  ["MUEBLERIA", "Mueblería y electrodomésticos (venta a plazos, apartados y entregas)"],
];

/** El tipo de negocio lo fijan la instalación y la licencia: aquí solo se muestra. */
function TipoNegocio() {
  const [tipo, setTipo] = useState<string | null>(null);
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((r) => setTipo(r.tipoNegocio)).catch(() => setTipo("MUEBLERIA")); }, []);
  if (tipo === null) return null;
  return (
    <div className="tarjeta" style={{ maxWidth: 860, marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>Tipo de negocio</h3>
      <p style={{ margin: "0 0 6px" }}><b>{TIPOS.find(([v]) => v === tipo)?.[1] ?? tipo}</b></p>
      <p className="suave" style={{ margin: 0 }}>Se definió al instalar y lo confirma su licencia: solo están activas las funciones de este tipo de negocio. No se cambia desde el programa; si necesita otro, comuníquese con FactHome.</p>
    </div>
  );
}

/** Cargos de la factura: el servicio que es el flete y el que es el armado. En «Nueva venta» se agregan con un botón. */
function CargosFactura() {
  const [cfg, setCfg] = useState<{ fleteId: string | null; armadoId: string | null } | null>(null);
  const [servicios, setServicios] = useState<{ id: string; nombre: string }[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    api<{ fleteId: string | null; armadoId: string | null }>("/central/empresa/cargos").then(setCfg).catch(() => setCfg(null));
    api<{ id: string; nombre: string; tipo: string }[]>("/central/productos?estado=activos").then((r) => setServicios(r.filter((p) => p.tipo === "SERVICIO"))).catch(() => {});
  }, []);
  if (!cfg) return null;
  const cambiar = async (c: { fleteId: string | null; armadoId: string | null }) => {
    setMsg(null);
    try { await api("/central/empresa/cargos", { metodo: "PUT", cuerpo: c }); setCfg(c); setMsg("Guardado."); }
    catch (e) { setMsg((e as Error).message); }
  };
  const selector = (titulo: string, valor: string | null, poner: (v: string | null) => void) => (
    <label className="campo"><span>{titulo}</span>
      <select value={valor ?? ""} onChange={(e) => poner(e.target.value || null)}>
        <option value="">Sin este cargo</option>
        {servicios.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
      </select>
    </label>
  );
  return (
    <div className="tarjeta" style={{ maxWidth: 860, marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>Cargos de la factura</h3>
      <div className="dos-col">
        {selector("Flete", cfg.fleteId, (v) => void cambiar({ ...cfg, fleteId: v }))}
        {selector("Armado", cfg.armadoId, (v) => void cambiar({ ...cfg, armadoId: v }))}
      </div>
      <p className="suave" style={{ margin: "6px 0 0" }}>Son servicios del catálogo. En «Nueva venta» aparecen los botones «＋ Flete» y «＋ Armado». Si el servicio es de precio libre, el monto se escribe en la factura; si no, se cobra su precio de lista.</p>
      {msg && <p className="suave" style={{ margin: "6px 0 0" }}>{msg}</p>}
    </div>
  );
}

/** Negocios chicos: la misma persona factura, financia, cobra y cuadra su turno desde la Administración. Apagado por defecto. */
function UnaSolaPersona() {
  const [activo, setActivo] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { api<{ activo: boolean }>("/central/empresa/modo-unico").then((r) => setActivo(r.activo)).catch(() => setActivo(null)); }, []);
  if (activo === null) return null;
  const cambiar = async (v: boolean) => {
    setMsg(null);
    try { await api("/central/empresa/modo-unico", { metodo: "PUT", cuerpo: { activo: v } }); setActivo(v); }
    catch (e) { setMsg((e as Error).message); }
  };
  return (
    <div className="tarjeta" style={{ maxWidth: 860, marginTop: 14 }}>
      <h3 style={{ marginTop: 0 }}>Una sola persona factura y cobra</h3>
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <input type="checkbox" checked={activo} onChange={(e) => void cambiar(e.target.checked)} />
        <span>En este negocio la misma persona arma la factura, financia a plazos, recibe la inicial y cobra, en la misma computadora</span>
      </label>
      <p className="suave" style={{ margin: "6px 0 0" }}>En «Nueva factura» aparece «Mi turno» para abrir y cerrar el turno sin usar el programa de la Caja; el efectivo que cobra entra a ese turno y se cuadra al cerrar. Ya no se ofrece «Enviar a caja». Apagado, todo funciona como antes.</p>
      {msg && <p className="suave" style={{ margin: "6px 0 0" }}>{msg}</p>}
    </div>
  );
}

/** El RNC está en uso fiscal: solo se corrige con confirmación y mientras la empresa no esté facturando en producción. */
function CambiarRnc({ actual }: { actual: string }) {
  const [abierto, setAbierto] = useState(false);
  const [nuevo, setNuevo] = useState("");
  const [seguro, setSeguro] = useState(false);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const cambiar = async () => {
    setTrabajando(true); setMsg(null);
    try {
      await api("/central/empresa/cambiar-rnc", { metodo: "POST", cuerpo: { rnc: nuevo.replace(/\D/g, ""), confirmar: true } });
      setMsg({ t: "RNC cambiado. Cargue de nuevo el certificado digital que corresponde a este RNC (Fiscal › Certificado digital).", tipo: "ok" });
      setAbierto(false);
      setTimeout(() => location.reload(), 2500);
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
    setTrabajando(false);
  };
  return (
    <div style={{ marginTop: 8 }}>
      <p className="suave" style={{ margin: 0 }}>El RNC está bloqueado porque la empresa ya tiene un certificado cargado o comprobantes electrónicos.</p>
      {!abierto ? <button className="boton chico" style={{ marginTop: 6 }} onClick={() => setAbierto(true)}>Cambiar RNC…</button> : (
        <div className="panel" style={{ marginTop: 8 }}>
          <p style={{ margin: "0 0 8px" }}>Solo se puede mientras la empresa <b>no esté facturando en producción</b> (lo emitido hasta ahora son comprobantes de prueba). Se desactiva el certificado digital cargado, porque está firmado para el RNC {actual}, y habrá que cargar el del RNC nuevo.</p>
          <label>RNC nuevo<input value={nuevo} onChange={(e) => setNuevo(e.target.value)} inputMode="numeric" maxLength={11} /></label>
          <label style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 8 }}><input type="checkbox" checked={seguro} onChange={(e) => setSeguro(e.target.checked)} /> Entiendo que se quita el certificado actual</label>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button className="boton primario" disabled={!seguro || nuevo.replace(/\D/g, "").length < 9 || trabajando} onClick={cambiar}>{trabajando ? "Cambiando…" : "Cambiar RNC"}</button>
            <button className="boton" onClick={() => setAbierto(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
    </div>
  );
}

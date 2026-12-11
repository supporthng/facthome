import { useState } from "react";
import { api, hoy, rd } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";

/**
 * Recursos humanos › Nómina: crear la quincena o el mes, ajustar a cada empleado (días, horas extra, comisiones, bonos, préstamos y otros
 * descuentos), aprobar, pagar (desde el banco o en efectivo, con su asiento) e imprimir los volantes y el resumen para la TSS y el IR-3.
 */
type Estado = "BORRADOR" | "APROBADA" | "PAGADA" | "ANULADA";
interface Resumen { id: string; numero: number; tipo: "ORDINARIA" | "REGALIA" | "LIQUIDACION"; frecuencia: "QUINCENAL" | "MENSUAL"; desde: string; hasta: string; fechaPago: string; estado: Estado; sucursal: string | null; empleados: number; bruto: string; neto: string; aportes: string }
interface Linea {
  id: string; empleadoId: string; numero: number; empleado: string; cedula: string; cargo: string; formaPago: string; banco: string | null; cuentaBanco: string | null; afpNombre: string | null; arsNombre: string | null;
  salarioMensual: string; dias: string; diasPeriodo: string; salario: string; horasExtra: string; comisiones: string; bonos: string; otrosIngresos: string; prestamos: string; otrosDescuentos: string;
  bruto: string; sfs: string; afp: string; isr: string; neto: string; sfsEmpleador: string; afpEmpleador: string; srl: string; infotep: string; notas: string | null; baseRegalia: string | null;
  detalle: { motivo: string; salida: string; salarioPromedio: string; salarioDiario: string; salarioAnio: string; antiguedad: { anios: number; meses: number; dias: number };
    dias: Record<string, number>; salarioPendiente: string; preaviso: string; cesantia: string; vacaciones: string; regalia: string; descuentoPreaviso: string } | null;
}
const MOTIVO: Record<string, string> = { RENUNCIA: "renuncia", DESAHUCIO: "desahucio", DESPIDO: "despido", DIMISION: "dimisión", MUTUO_ACUERDO: "mutuo acuerdo", FIN_CONTRATO: "fin de contrato", OTRO: "otro motivo" };
/** El desglose de una liquidación, para la pantalla y el volante */
function Desglose({ l }: { l: Linea }) {
  const d = l.detalle;
  if (!d) return null;
  const f = (t: string, k: "salarioPendiente" | "preaviso" | "cesantia" | "vacaciones" | "regalia" | "descuentoPreaviso", neg = false) =>
    Number(d[k]) ? <tr key={k}><td>{t}{d.dias[k] ? <span className="suave"> · {d.dias[k]} días</span> : null}</td><td className="der">{neg ? "− " : ""}{rd(d[k])}</td></tr> : null;
  return (
    <>
      <p className="pequeno" style={{ margin: "4px 0" }}>Salida el {d.salida.split("-").reverse().join("/")} por {MOTIVO[d.motivo] ?? d.motivo} · antigüedad {d.antiguedad.anios} año(s), {d.antiguedad.meses} mes(es) y {d.antiguedad.dias} día(s)
        · salario promedio {rd(d.salarioPromedio)} · diario {rd(d.salarioDiario)}</p>
      <table className="tabla" style={{ maxWidth: 520 }}><tbody>
        {f("Salario pendiente", "salarioPendiente")}{f("Preaviso", "preaviso")}{f("Cesantía", "cesantia")}{f("Vacaciones", "vacaciones")}{f("Regalía proporcional", "regalia")}
        {f("Preaviso no dado (descuento)", "descuentoPreaviso", true)}
        <tr><td><b>Total</b></td><td className="der"><b>{rd(l.neto)}</b></td></tr>
      </tbody></table>
    </>
  );
}
type Totales = Record<"salario" | "horasExtra" | "comisiones" | "bonos" | "otrosIngresos" | "bruto" | "sfs" | "afp" | "isr" | "prestamos" | "otrosDescuentos" | "neto" | "sfsEmpleador" | "afpEmpleador" | "srl" | "infotep", string>;
interface Detalle extends Omit<Resumen, "empleados" | "bruto" | "neto" | "aportes"> {
  sucursalId: string | null; notas: string | null; cuentaId: string | null; cuenta: string | null; motivoAnulacion: string | null; creadaPor: string | null; aprobadaPor: string | null; pagadaPor: string | null;
  empresa: string; rnc: string; lineas: Linea[]; totales: Totales;
}
const ESTADO: Record<Estado, { t: string; c: string }> = { BORRADOR: { t: "Borrador", c: "ambar" }, APROBADA: { t: "Aprobada", c: "" }, PAGADA: { t: "Pagada", c: "verde" }, ANULADA: { t: "Anulada", c: "" } };
const fecha = (f: string) => f.split("-").reverse().join("/");
const N = (n: number) => `N-${String(n).padStart(4, "0")}`;
const cedula = (c: string) => (c.length === 11 ? `${c.slice(0, 3)}-${c.slice(3, 10)}-${c.slice(10)}` : c);
const m = (v: string | number) => rd(v);
const sumaN = (...v: string[]) => v.reduce((s, x) => s + Number(x), 0);

/** La quincena o el mes que toca: si hoy es del 1 al 15, la primera quincena; si no, la segunda (o el mes) */
function periodoSugerido(f: "QUINCENAL" | "MENSUAL") {
  const h = hoy(), [y, mm, dd] = h.split("-").map(Number);
  const fin = new Date(Date.UTC(y!, mm!, 0)).toISOString().slice(0, 10);
  if (f === "MENSUAL") return { desde: h.slice(0, 8) + "01", hasta: fin };
  return dd! <= 15 ? { desde: h.slice(0, 8) + "01", hasta: h.slice(0, 8) + "15" } : { desde: h.slice(0, 8) + "16", hasta: fin };
}

export function Nomina() {
  const [anio, setAnio] = useState(Number(hoy().slice(0, 4)));
  const lista = useDatos<Resumen[]>(`/central/nomina/nominas?anio=${anio}`, [anio]);
  const [abierta, setAbierta] = useState<string | null>(null);
  const [nueva, setNueva] = useState(false);
  const [regalia, setRegalia] = useState(false);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  if (abierta) return <DetalleNomina id={abierta} onVolver={() => { setAbierta(null); lista.recargar(); }} />;
  return (
    <>
      <Encabezado titulo="Nómina" descripcion="Quincenas y meses: lo que gana cada empleado, sus descuentos de ley y lo que aporta la empresa.">
        <button className="boton" onClick={() => setRegalia(true)}>Regalía pascual</button>
        <button className="boton primario" onClick={() => setNueva(true)}>Nueva nómina</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={lista.error} />
      <div className="panel cab-compra"><label className="campo"><span>Año</span><input type="number" value={anio} onChange={(e) => setAnio(Number(e.target.value))} style={{ width: 90 }} /></label></div>
      <section className="tarjeta">
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Nómina</th><th>Período</th><th>Pago</th><th className="der">Empleados</th><th className="der">Bruto</th><th className="der">Neto</th><th className="der">Aportes de la empresa</th><th>Estado</th></tr></thead>
            <tbody>
              {!lista.datos?.length && <tr><td colSpan={8} className="suave">{lista.cargando ? "Cargando…" : "No hay nóminas este año. Cree la primera con «Nueva nómina»."}</td></tr>}
              {lista.datos?.map((n) => (
                <tr key={n.id} className={n.estado === "ANULADA" ? "cp-anulado" : ""} style={{ cursor: "pointer" }} onClick={() => setAbierta(n.id)}>
                  <td><b>{N(n.numero)}</b><div className="suave pequeno">{n.tipo === "REGALIA" ? "Regalía pascual" : n.tipo === "LIQUIDACION" ? "Liquidación" : n.frecuencia === "QUINCENAL" ? "Quincenal" : "Mensual"}{n.sucursal ? ` · ${n.sucursal}` : ""}</div></td>
                  <td>{n.tipo === "REGALIA" ? `Año ${n.hasta.slice(0, 4)}` : n.tipo === "LIQUIDACION" ? `Salida el ${fecha(n.hasta)}` : `${fecha(n.desde)} al ${fecha(n.hasta)}`}</td><td>{fecha(n.fechaPago)}</td><td className="der">{n.empleados}</td>
                  <td className="der">{m(n.bruto)}</td><td className="der"><b>{m(n.neto)}</b></td><td className="der">{m(n.aportes)}</td>
                  <td><span className={`cp-chip ${ESTADO[n.estado].c}`}>{ESTADO[n.estado].t}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {regalia && <FormRegalia onCerrar={() => setRegalia(false)} onListo={(id, t) => { setRegalia(false); setMsg({ t, tipo: "ok" }); setAbierta(id); }} />}
      {nueva && <FormNueva onCerrar={() => setNueva(false)} onListo={(id, t) => { setNueva(false); setMsg({ t, tipo: "ok" }); setAbierta(id); }} />}
    </>
  );
}

function FormRegalia({ onCerrar, onListo }: { onCerrar: () => void; onListo: (id: string, t: string) => void }) {
  const { sucursales } = useCatalogo();
  const y = Number(hoy().slice(0, 4));
  const [anio, setAnio] = useState(y);
  const [pago, setPago] = useState(() => (hoy() < `${y}-12-20` ? hoy() : `${y}-12-20`));
  const [suc, setSuc] = useState("");
  const [conTope, setConTope] = useState(false);
  const [minimo, setMinimo] = useState("");
  const [error, setError] = useState("");
  const crear = async () => {
    setError("");
    try {
      const r = await api<{ id: string; numero: number; empleados: number; fuera: string[] }>("/central/nomina/regalia",
        { cuerpo: { anio, fechaPago: pago, sucursalId: suc || null, tope: conTope && Number(minimo) > 0 ? { salarioMinimo: Number(minimo) } : null } });
      onListo(r.id, `Regalía ${anio} (${N(r.numero)}) creada con ${r.empleados} empleado(s).${r.fuera.length ? ` No entraron: ${r.fuera.join(", ")}.` : ""}`);
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Regalía pascual</h3>
        <p className="suave pequeno">La doceava parte del salario ordinario del año (salario y comisiones; no cuentan las horas extra). Se paga a más tardar el 20 de diciembre,
          también a los que salieron en el año, en proporción al tiempo trabajado. No paga TSS ni ISR.</p>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Año</span><input type="number" value={anio} onChange={(e) => setAnio(Number(e.target.value))} style={{ width: 90 }} /></label>
          <label className="campo"><span>Fecha de pago</span><input type="date" value={pago} onChange={(e) => setPago(e.target.value)} /></label>
          <label className="campo"><span>Sucursal</span><select value={suc} onChange={(e) => setSuc(e.target.value)}><option value="">Toda la empresa</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
        </div>
        <label className="interruptor"><input type="checkbox" checked={conTope} onChange={(e) => setConTope(e.target.checked)} /><span>Aplicar el tope de cinco salarios mínimos</span></label>
        {conTope && <label className="campo"><span>Salario mínimo legal que le aplica a la empresa</span><input inputMode="decimal" value={minimo} onChange={(e) => setMinimo(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 140 }} />
          {Number(minimo) > 0 && <span className="suave pequeno">Tope: {m(Number(minimo) * 5)}</span>}</label>}
        <p className="suave pequeno">Lo pagado en las nóminas del año cuenta tal cual; los días que no cubre ninguna nómina pagada se estiman con el salario de la ficha. Después se puede ajustar el monto de cada uno.</p>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={!pago || (conTope && !(Number(minimo) > 0))} onClick={crear}>Crear</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function FormNueva({ onCerrar, onListo }: { onCerrar: () => void; onListo: (id: string, t: string) => void }) {
  const { sucursales } = useCatalogo();
  const [f, setF] = useState<"QUINCENAL" | "MENSUAL">("QUINCENAL");
  const [p, setP] = useState(() => periodoSugerido("QUINCENAL"));
  const [pago, setPago] = useState(p.hasta);
  const [suc, setSuc] = useState("");
  const [error, setError] = useState("");
  const cambiarF = (x: "QUINCENAL" | "MENSUAL") => { setF(x); const s = periodoSugerido(x); setP(s); setPago(s.hasta); };
  const crear = async () => {
    setError("");
    try {
      const r = await api<{ id: string; numero: number; empleados: number; fuera: string[] }>("/central/nomina/nominas",
        { cuerpo: { frecuencia: f, desde: p.desde, hasta: p.hasta, fechaPago: pago, sucursalId: suc || null } });
      onListo(r.id, `Nómina ${N(r.numero)} creada con ${r.empleados} empleado(s).${r.fuera.length ? ` No entraron (ya están en otra): ${r.fuera.join(", ")}.` : ""}`);
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>Nueva nómina</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Frecuencia</span><select value={f} onChange={(e) => cambiarF(e.target.value as "QUINCENAL" | "MENSUAL")}><option value="QUINCENAL">Quincenal</option><option value="MENSUAL">Mensual</option></select></label>
          <label className="campo"><span>Desde</span><input type="date" value={p.desde} onChange={(e) => setP({ ...p, desde: e.target.value })} /></label>
          <label className="campo"><span>Hasta</span><input type="date" value={p.hasta} min={p.desde} onChange={(e) => setP({ ...p, hasta: e.target.value })} /></label>
          <label className="campo"><span>Fecha de pago</span><input type="date" value={pago} onChange={(e) => setPago(e.target.value)} /></label>
          <label className="campo"><span>Sucursal</span><select value={suc} onChange={(e) => setSuc(e.target.value)}><option value="">Toda la empresa</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
        </div>
        <p className="suave pequeno">Entran los empleados activos que cobran {f === "QUINCENAL" ? "por quincena" : "por mes"}. Al que entró o salió en el período se le pagan los días que trabajó.</p>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" disabled={!p.desde || !p.hasta || !pago} onClick={crear}>Crear</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

function DetalleNomina({ id, onVolver }: { id: string; onVolver: () => void }) {
  const d = useDatos<Detalle>(`/central/nomina/nominas/${id}`, [id]);
  const cuentas = useDatos<{ id: string; banco: string; nombre: string; moneda: string; activa: boolean }[]>("/central/bancos/cuentas");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [editar, setEditar] = useState<Linea | null>(null);
  const [imprimir, setImprimir] = useState<"volantes" | "resumen" | null>(null);
  const [cuentaPago, setCuentaPago] = useState("");
  const n = d.datos;
  const accion = async (ruta: string, cuerpo: object, t: string) => {
    setMsg(null);
    try { await api(`/central/nomina/nominas/${id}/${ruta}`, { cuerpo }); setMsg({ t, tipo: "ok" }); d.recargar(); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const pagar = async () => {
    if (!n || !confirm(`¿Pagar la nómina ${N(n.numero)} por ${m(n.totales.neto)} ${cuentaPago ? "desde el banco" : "en efectivo"}?`)) return;
    try {
      const r = await api<{ asiento: number | null }>(`/central/nomina/nominas/${id}/pagar`, { cuerpo: { cuentaId: cuentaPago || null } });
      setMsg({ t: `Nómina pagada.${r.asiento ? ` Asiento A-${String(r.asiento).padStart(5, "0")}.` : " El asiento queda pendiente (revise Contabilidad › Asientos automáticos)."}`, tipo: "ok" }); d.recargar();
    } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const anular = () => { const mo = prompt("¿Por qué se anula la nómina?"); if (mo && mo.trim().length >= 3) accion("anular", { motivo: mo.trim() }, "Nómina anulada."); };
  const borrar = async () => {
    if (!confirm("¿Borrar este borrador?")) return;
    try { await api(`/central/nomina/nominas/${id}`, { metodo: "DELETE" }); onVolver(); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const cambiarMonto = async (l: Linea) => {
    const v = prompt(`Regalía de ${l.empleado} (la empresa puede pagar más de lo que manda la ley):`, String(Number(l.neto)));
    if (v === null || !(Number(v) >= 0)) return;
    try { await api(`/central/nomina/nominas/${id}/lineas/${l.id}`, { metodo: "PUT", cuerpo: { monto: Number(v).toFixed(2) } }); d.recargar(); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const quitar = async (l: Linea) => {
    if (!confirm(`¿Quitar a ${l.empleado} de esta nómina?`)) return;
    try { await api(`/central/nomina/nominas/${id}/lineas/${l.id}`, { metodo: "DELETE" }); d.recargar(); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  if (!n) return <><Aviso texto={d.error} /><button className="boton" onClick={onVolver}>Volver</button></>;
  const t = n.totales, borrador = n.estado === "BORRADOR", regalia = n.tipo === "REGALIA", liquidacion = n.tipo === "LIQUIDACION";
  const aportes = sumaN(t.sfsEmpleador, t.afpEmpleador, t.srl, t.infotep);
  return (
    <>
      <Encabezado titulo={regalia ? `Regalía pascual ${n.hasta.slice(0, 4)} · ${N(n.numero)}` : liquidacion ? `Liquidación de ${n.lineas[0]?.empleado ?? ""} · ${N(n.numero)}` : `Nómina ${N(n.numero)}`}
        descripcion={`${regalia ? "Salario de Navidad" : liquidacion ? "Prestaciones al terminar el contrato" : `${n.frecuencia === "QUINCENAL" ? "Quincena" : "Mes"} del ${fecha(n.desde)} al ${fecha(n.hasta)}`} · se paga el ${fecha(n.fechaPago)}${n.sucursal ? ` · ${n.sucursal}` : ""}${n.notas ? ` · ${n.notas}` : ""}`}>
        <button className="boton" onClick={onVolver}>Volver</button>
        <button className="boton" onClick={() => setImprimir("volantes")}>Volantes</button>
        {!regalia && !liquidacion && <button className="boton" onClick={() => setImprimir("resumen")}>Resumen TSS e IR-3</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div className="panel" style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
        <span className={`cp-chip ${ESTADO[n.estado].c}`}>{ESTADO[n.estado].t}</span>
        <span className="suave pequeno">{[n.creadaPor && `Creada por ${n.creadaPor}`, n.aprobadaPor && `aprobada por ${n.aprobadaPor}`, n.pagadaPor && `pagada por ${n.pagadaPor}${n.cuenta ? ` desde ${n.cuenta}` : " en efectivo"}`].filter(Boolean).join(" · ")}
          {n.motivoAnulacion && ` · Anulada: ${n.motivoAnulacion}`}</span>
        <span style={{ flex: 1 }} />
        {borrador && <>{!regalia && !liquidacion && <button className="boton chico" onClick={() => accion("recalcular", {}, "Recalculada con los salarios y parámetros actuales.")}>Recalcular</button>}
          <button className="boton chico peligro" onClick={borrar}>Borrar</button>
          <button className="boton primario" onClick={() => accion("aprobar", {}, "Nómina aprobada.")}>Aprobar</button></>}
        {n.estado === "APROBADA" && <>
          <button className="boton chico" onClick={() => accion("reabrir", {}, "Volvió a borrador.")}>Reabrir</button>
          <select value={cuentaPago} onChange={(e) => setCuentaPago(e.target.value)}>
            <option value="">Pagar en efectivo</option>
            {(cuentas.datos ?? []).filter((c) => c.activa && c.moneda === "DOP").map((c) => <option key={c.id} value={c.id}>Desde {c.banco} · {c.nombre}</option>)}
          </select>
          <button className="boton primario" onClick={pagar}>Pagar</button></>}
        {(n.estado === "APROBADA" || n.estado === "PAGADA") && <button className="boton chico peligro" onClick={anular}>Anular</button>}
      </div>
      <div className="bc-resumen">
        <div><span>Empleados</span><b>{n.lineas.length}</b></div>
        <div><span>Bruto</span><b>{m(t.bruto)}</b></div>
        <div><span>Descuentos (TSS, ISR y otros)</span><b>{m(sumaN(t.sfs, t.afp, t.isr, t.prestamos, t.otrosDescuentos))}</b></div>
        <div className="entra"><span>Neto a pagar</span><b>{m(t.neto)}</b></div>
        <div><span>Aportes de la empresa</span><b>{m(aportes)}</b></div>
      </div>
      {liquidacion ? (
        <section className="tarjeta">{n.lineas.map((l) => <div key={l.id}><b>{l.empleado}</b> · {cedula(l.cedula)} · {l.cargo}<Desglose l={l} />
          {borrador && <p className="suave pequeno">Para cambiar algo, borre esta liquidación y hágala otra vez desde Empleados.</p>}</div>)}</section>
      ) : regalia ? (
        <section className="tarjeta">
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Empleado</th><th className="der">Salario ordinario del año</th><th className="der">Regalía</th><th /></tr></thead>
              <tbody>{n.lineas.map((l) => (
                <tr key={l.id}>
                  <td><b>{l.empleado}</b><div className="suave pequeno">{l.cargo} · {cedula(l.cedula)}</div>{l.notas && <div className="suave pequeno">{l.notas}</div>}</td>
                  <td className="der">{m(l.baseRegalia ?? "0")}</td><td className="der"><b>{m(l.neto)}</b></td>
                  <td className="der">{borrador && <div className="fila-acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                    <button className="boton chico" onClick={() => cambiarMonto(l)}>Cambiar monto</button><button className="boton chico" title="Quitar" onClick={() => quitar(l)}>✕</button></div>}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td><b>Total</b></td><td /><td className="der"><b>{m(t.neto)}</b></td><td /></tr></tfoot>
            </table>
          </div>
        </section>
      ) : <section className="tarjeta">
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Empleado</th><th className="der">Días</th><th className="der">Salario</th><th className="der">Extras, comisiones y bonos</th><th className="der">Bruto</th>
              <th className="der">SFS</th><th className="der">AFP</th><th className="der">ISR</th><th className="der">Otros desc.</th><th className="der">Neto</th><th /></tr></thead>
            <tbody>{n.lineas.map((l) => (
              <tr key={l.id}>
                <td><b>{l.empleado}</b><div className="suave pequeno">{l.cargo} · {cedula(l.cedula)}</div>{l.notas && <div className="suave pequeno">{l.notas}</div>}</td>
                <td className="der">{Number(l.dias)}{Number(l.dias) !== Number(l.diasPeriodo) && <span className="suave pequeno"> de {Number(l.diasPeriodo)}</span>}</td>
                <td className="der">{m(l.salario)}</td><td className="der">{m(sumaN(l.horasExtra, l.comisiones, l.bonos, l.otrosIngresos))}</td><td className="der">{m(l.bruto)}</td>
                <td className="der">{m(l.sfs)}</td><td className="der">{m(l.afp)}</td><td className="der">{m(l.isr)}</td><td className="der">{m(sumaN(l.prestamos, l.otrosDescuentos))}</td>
                <td className="der"><b>{m(l.neto)}</b></td>
                <td className="der">{borrador && <div className="fila-acciones" style={{ flexWrap: "nowrap", justifyContent: "flex-end" }}>
                  <button className="boton chico" onClick={() => setEditar(l)}>Ajustar</button><button className="boton chico" title="Quitar de esta nómina" onClick={() => quitar(l)}>✕</button></div>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td><b>Totales</b></td><td /><td className="der">{m(t.salario)}</td><td className="der">{m(sumaN(t.horasExtra, t.comisiones, t.bonos, t.otrosIngresos))}</td><td className="der"><b>{m(t.bruto)}</b></td>
              <td className="der">{m(t.sfs)}</td><td className="der">{m(t.afp)}</td><td className="der">{m(t.isr)}</td><td className="der">{m(sumaN(t.prestamos, t.otrosDescuentos))}</td><td className="der"><b>{m(t.neto)}</b></td><td /></tr></tfoot>
          </table>
        </div>
      </section>}
      {editar && <FormAjuste nominaId={id} l={editar} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); d.recargar(); }} />}
      {imprimir && <Impresion n={n} tipo={imprimir} onCerrar={() => setImprimir(null)} />}
    </>
  );
}

function FormAjuste({ nominaId, l, onCerrar, onListo }: { nominaId: string; l: Linea; onCerrar: () => void; onListo: () => void }) {
  const v = (x: string) => (Number(x) ? String(Number(x)) : "");
  const [f, setF] = useState({ dias: String(Number(l.dias)), horasExtra: v(l.horasExtra), comisiones: v(l.comisiones), bonos: v(l.bonos), otrosIngresos: v(l.otrosIngresos),
    prestamos: v(l.prestamos), otrosDescuentos: v(l.otrosDescuentos), notas: l.notas ?? "" });
  const [error, setError] = useState("");
  const campo = (k: keyof typeof f, t: string) => (
    <label className="campo"><span>{t}</span><input inputMode="decimal" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 120, textAlign: "right" }} /></label>
  );
  const guardar = async () => {
    setError("");
    const n = (x: string) => (Number(x) ? Number(x).toFixed(2) : "0");
    try {
      await api(`/central/nomina/nominas/${nominaId}/lineas/${l.id}`, { metodo: "PUT", cuerpo: { dias: Number(f.dias), horasExtra: n(f.horasExtra), comisiones: n(f.comisiones), bonos: n(f.bonos),
        otrosIngresos: n(f.otrosIngresos), prestamos: n(f.prestamos), otrosDescuentos: n(f.otrosDescuentos), ...(f.notas.trim() ? { notas: f.notas.trim() } : {}) } });
      onListo();
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{l.empleado}</h3>
        <p className="suave pequeno">Salario mensual {m(l.salarioMensual)}. Las ausencias se descuentan bajando los días ({Number(l.diasPeriodo)} es el período completo).</p>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>{campo("dias", "Días pagados")}{campo("horasExtra", "Horas extra (RD$)")}{campo("comisiones", "Comisiones")}{campo("bonos", "Bonos")}{campo("otrosIngresos", "Otros ingresos")}</div>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>{campo("prestamos", "Préstamos y avances")}{campo("otrosDescuentos", "Otros descuentos")}</div>
        <p className="suave pequeno">Cotizan a la TSS el salario, las horas extra y las comisiones; los bonos y otros ingresos pagan ISR pero no TSS.</p>
        <label className="campo"><span>Nota (sale en el volante)</span><input value={f.notas} maxLength={300} onChange={(e) => setF({ ...f, notas: e.target.value })} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones"><button className="boton primario" onClick={guardar}>Guardar y recalcular</button><button className="boton" onClick={onCerrar}>Cancelar</button></div>
      </div>
    </div>
  );
}

/** Volantes de pago (uno por empleado) o el resumen para la TSS y el IR-3 */
function Impresion({ n, tipo, onCerrar }: { n: Detalle; tipo: "volantes" | "resumen"; onCerrar: () => void }) {
  const periodo = `${fecha(n.desde)} al ${fecha(n.hasta)}`;
  const fila = (t: string, v: string, b = false) => Number(v) || b ? <tr><td>{b ? <b>{t}</b> : t}</td><td className="der">{b ? <b>{m(v)}</b> : m(v)}</td></tr> : null;
  return (
    <div className="fondo-modal cp-imprimible" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 820, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="fila-acciones no-imprimir"><button className="boton primario" onClick={() => window.print()}>Imprimir</button><button className="boton" onClick={onCerrar}>Cerrar</button></div>
        {tipo === "volantes" ? n.lineas.map((l) => (
          <div key={l.id} className="cp-comprobante" style={{ breakInside: "avoid", pageBreakInside: "avoid", borderBottom: "1px dashed #999", paddingBottom: 12, marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>{n.empresa} · {n.tipo === "REGALIA" ? `Regalía pascual ${n.hasta.slice(0, 4)}` : n.tipo === "LIQUIDACION" ? "Recibo de liquidación" : "Volante de pago"}</h3>
            <p className="pequeno" style={{ margin: "4px 0" }}>RNC {n.rnc} · {N(n.numero)} · {n.tipo === "REGALIA" ? `año ${n.hasta.slice(0, 4)}` : n.tipo === "LIQUIDACION" ? `salida el ${fecha(n.hasta)}` : periodo} · pagado el {fecha(n.fechaPago)}</p>
            <p style={{ margin: "4px 0" }}><b>{l.empleado}</b> · {cedula(l.cedula)} · {l.cargo}{l.formaPago === "TRANSFERENCIA" && l.cuentaBanco ? ` · ${l.banco ?? ""} ${l.cuentaBanco}` : ` · ${l.formaPago.toLowerCase()}`}</p>
            {n.tipo === "LIQUIDACION" ? <Desglose l={l} /> : n.tipo === "REGALIA" ? <p className="pequeno">Salario ordinario del año: {m(l.baseRegalia ?? "0")} · la doceava parte. Sin descuentos de TSS ni ISR (art. 222 del Código de Trabajo).</p> :
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
              <table className="tabla"><thead><tr><th>Ingresos</th><th /></tr></thead><tbody>
                {fila(`Salario (${Number(l.dias)} de ${Number(l.diasPeriodo)} días)`, l.salario, true)}{fila("Horas extra", l.horasExtra)}{fila("Comisiones", l.comisiones)}{fila("Bonos", l.bonos)}{fila("Otros ingresos", l.otrosIngresos)}
                {fila("Total devengado", l.bruto, true)}</tbody></table>
              <table className="tabla"><thead><tr><th>Descuentos</th><th /></tr></thead><tbody>
                {fila("SFS (seguro de salud)", l.sfs, true)}{fila("AFP (pensión)", l.afp, true)}{fila("ISR", l.isr)}{fila("Préstamos y avances", l.prestamos)}{fila("Otros descuentos", l.otrosDescuentos)}
                {fila("Total descuentos", String(sumaN(l.sfs, l.afp, l.isr, l.prestamos, l.otrosDescuentos)), true)}</tbody></table>
            </div>}
            <p style={{ fontSize: 16, margin: "8px 0 4px" }}>Neto a recibir: <b>{m(l.neto)}</b></p>
            {l.notas && <p className="pequeno" style={{ margin: 0 }}>{l.notas}</p>}
            <div className="cp-firmas"><div>Recibido conforme</div><div>Autorizado por</div></div>
          </div>
        )) : (
          <div className="cp-comprobante">
            <h3 style={{ margin: 0 }}>{n.empresa} · Resumen de la nómina {N(n.numero)}</h3>
            <p className="pequeno">RNC {n.rnc} · {periodo}</p>
            <table className="tabla">
              <thead><tr><th>Cédula</th><th>Empleado</th><th className="der">Salario cotizable</th><th className="der">SFS trab.</th><th className="der">AFP trab.</th><th className="der">SFS emp.</th><th className="der">AFP emp.</th><th className="der">Riesgos</th><th className="der">ISR retenido</th></tr></thead>
              <tbody>{n.lineas.map((l) => (
                <tr key={l.id}><td>{cedula(l.cedula)}</td><td>{l.empleado}</td><td className="der">{m(sumaN(l.salario, l.horasExtra, l.comisiones))}</td><td className="der">{m(l.sfs)}</td><td className="der">{m(l.afp)}</td>
                  <td className="der">{m(l.sfsEmpleador)}</td><td className="der">{m(l.afpEmpleador)}</td><td className="der">{m(l.srl)}</td><td className="der">{m(l.isr)}</td></tr>
              ))}</tbody>
              <tfoot><tr><td colSpan={2}><b>Totales</b></td><td className="der"><b>{m(sumaN(n.totales.salario, n.totales.horasExtra, n.totales.comisiones))}</b></td><td className="der">{m(n.totales.sfs)}</td>
                <td className="der">{m(n.totales.afp)}</td><td className="der">{m(n.totales.sfsEmpleador)}</td><td className="der">{m(n.totales.afpEmpleador)}</td><td className="der">{m(n.totales.srl)}</td><td className="der">{m(n.totales.isr)}</td></tr></tfoot>
            </table>
            <table className="tabla" style={{ maxWidth: 480 }}><tbody>
              <tr><td>Total a pagar a la TSS (trabajador + empresa)</td><td className="der"><b>{m(sumaN(n.totales.sfs, n.totales.afp, n.totales.sfsEmpleador, n.totales.afpEmpleador, n.totales.srl))}</b></td></tr>
              <tr><td>INFOTEP (1 % de la nómina)</td><td className="der"><b>{m(n.totales.infotep)}</b></td></tr>
              <tr><td>IR-3: total pagado en salarios</td><td className="der">{m(n.totales.bruto)}</td></tr>
              <tr><td>IR-3: ISR retenido</td><td className="der"><b>{m(n.totales.isr)}</b></td></tr>
            </tbody></table>
            <p className="pequeno suave">La TSS se paga con la factura de la autodeterminación en el SUIR; el IR-3 se declara en la Oficina Virtual de la DGII.</p>
          </div>
        )}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { api, hoy, rd } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";

/**
 * Recursos humanos › Empleados: la ficha de cada trabajador (datos, puesto, salario, pago, AFP y ARS) con lo que le queda
 * después de la TSS y el ISR, su salida, y los parámetros de nómina del año (TSS e ISR).
 */
type Frecuencia = "QUINCENAL" | "MENSUAL";
type Forma = "TRANSFERENCIA" | "EFECTIVO" | "CHEQUE";
interface Empleado {
  id: string; numero: number; sucursalId: string | null; sucursal: string | null; nombres: string; apellidos: string; cedula: string; sexo: "M" | "F" | null; fechaNacimiento: string | null;
  telefono: string | null; email: string | null; direccion: string | null; cargo: string; departamento: string | null; fechaIngreso: string; salario: string;
  frecuenciaPago: Frecuencia; formaPago: Forma; banco: string | null; cuentaBanco: string | null; afp: string | null; ars: string | null; exentoIsr: boolean;
  usuarioId: string | null; usuario: string | null; fechaSalida: string | null; motivoSalida: string | null; notaSalida: string | null; notas: string | null;
}
interface Calculo { sfs: string; afp: string; isr: string; neto: string; bruto: string; sfsEmpleador: string; afpEmpleador: string; srl: string; infotep: string }
const MOTIVOS: Record<string, string> = { RENUNCIA: "Renuncia", DESAHUCIO: "Desahucio", DESPIDO: "Despido", DIMISION: "Dimisión", MUTUO_ACUERDO: "Mutuo acuerdo", FIN_CONTRATO: "Fin de contrato", OTRO: "Otro" };
const fecha = (f: string | null) => (f ? f.split("-").reverse().join("/") : "—");
const cedula = (c: string) => (c.length === 11 ? `${c.slice(0, 3)}-${c.slice(3, 10)}-${c.slice(10)}` : c);
const antiguedad = (desde: string, hasta?: string | null) => {
  const a = new Date(desde + "T12:00:00"), b = new Date((hasta ?? hoy()) + "T12:00:00");
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  if (m < 0) m = 0;
  const y = Math.floor(m / 12); m %= 12;
  return [y && `${y} año${y > 1 ? "s" : ""}`, m && `${m} mes${m > 1 ? "es" : ""}`].filter(Boolean).join(" y ") || "menos de un mes";
};

export function Empleados() {
  const [vista, setVista] = useState<"empleados" | "parametros">("empleados");
  const [buscar, setBuscar] = useState("");
  const [todos, setTodos] = useState(false);
  const q = new URLSearchParams({ ...(buscar.trim() ? { buscar: buscar.trim() } : {}), ...(todos ? { todos: "1" } : {}) });
  const lista = useDatos<Empleado[]>(`/central/nomina/empleados?${q}`, [buscar, todos]);
  const [form, setForm] = useState<Empleado | "nuevo" | null>(null);
  const [salida, setSalida] = useState<Empleado | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const listo = (t: string) => { setForm(null); setSalida(null); setMsg({ t, tipo: "ok" }); lista.recargar(); };
  const reactivar = async (e: Empleado) => {
    if (!confirm(`¿Reactivar a ${e.nombres} ${e.apellidos}? Vuelve a entrar en la nómina.`)) return;
    try { await api(`/central/nomina/empleados/${e.id}/reactivar`, { cuerpo: {} }); listo("Empleado reactivado."); } catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const activos = (lista.datos ?? []).filter((e) => !e.fechaSalida);
  const masa = activos.reduce((s, e) => s + Number(e.salario), 0);
  return (
    <>
      <Encabezado titulo="Empleados" descripcion="La ficha de cada trabajador, su salario y lo que le queda después de la TSS y el ISR.">
        <button className={"boton" + (vista === "empleados" ? " primario" : "")} onClick={() => setVista("empleados")}>Empleados</button>
        <button className={"boton" + (vista === "parametros" ? " primario" : "")} onClick={() => setVista("parametros")}>Parámetros de nómina</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      {vista === "parametros" ? <Parametros /> : (
        <>
          <Aviso texto={lista.error} />
          <div className="panel cab-compra">
            <label className="campo" style={{ flex: "1 1 240px" }}><span>Buscar (nombre, cédula, cargo o departamento)</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
            <label className="interruptor"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /><span>Ver los que ya salieron</span></label>
            <button className="boton primario" onClick={() => setForm("nuevo")}>Nuevo empleado</button>
          </div>
          {lista.datos && (
            <div className="bc-resumen">
              <div><span>Empleados activos</span><b>{activos.length}</b></div>
              <div><span>Salarios del mes</span><b>{rd(masa)}</b></div>
            </div>
          )}
          <section className="tarjeta">
            <div style={{ overflowX: "auto" }}>
              <table className="tabla">
                <thead><tr><th>Nº</th><th>Empleado</th><th>Cargo</th><th>Sucursal</th><th>Ingreso</th><th className="der">Salario mensual</th><th>Pago</th><th /></tr></thead>
                <tbody>
                  {!lista.datos?.length && <tr><td colSpan={8} className="suave">{lista.cargando ? "Cargando…" : "No hay empleados. Agregue el primero con «Nuevo empleado»."}</td></tr>}
                  {lista.datos?.map((e) => (
                    <tr key={e.id} className={e.fechaSalida ? "cp-anulado" : ""}>
                      <td>{e.numero}</td>
                      <td><b>{e.apellidos}, {e.nombres}</b><div className="suave pequeno">{cedula(e.cedula)}{e.telefono ? ` · ${e.telefono}` : ""}</div>
                        {e.fechaSalida && <div className="texto-alerta pequeno">Salió el {fecha(e.fechaSalida)} · {MOTIVOS[e.motivoSalida ?? ""] ?? e.motivoSalida}</div>}</td>
                      <td>{e.cargo}{e.departamento && <div className="suave pequeno">{e.departamento}</div>}</td>
                      <td className="pequeno">{e.sucursal ?? "—"}</td>
                      <td className="pequeno">{fecha(e.fechaIngreso)}<div className="suave">{antiguedad(e.fechaIngreso, e.fechaSalida)}</div></td>
                      <td className="der">{rd(e.salario)}</td>
                      <td className="pequeno">{e.frecuenciaPago === "QUINCENAL" ? "Quincenal" : "Mensual"} · {e.formaPago.toLowerCase()}</td>
                      <td className="der"><div className="fila-acciones" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                        <button className="boton chico" onClick={() => setForm(e)}>Ver ficha</button>
                        {e.fechaSalida ? <><button className="boton chico" onClick={() => setSalida(e)}>Liquidación</button><button className="boton chico" onClick={() => reactivar(e)}>Reactivar</button></>
                          : <button className="boton chico peligro" onClick={() => setSalida(e)}>Registrar salida</button>}
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
      {form && <FormEmpleado empleado={form === "nuevo" ? null : form} onCerrar={() => setForm(null)} onListo={listo} />}
      {salida && <FormSalida e={salida} onCerrar={() => setSalida(null)} onListo={listo} />}
    </>
  );
}

const vacioForm = { nombres: "", apellidos: "", cedula: "", sexo: "" as "" | "M" | "F", fechaNacimiento: "", telefono: "", email: "", direccion: "", sucursalId: "", cargo: "", departamento: "",
  fechaIngreso: hoy(), salario: "", frecuenciaPago: "QUINCENAL" as Frecuencia, formaPago: "TRANSFERENCIA" as Forma, banco: "", cuentaBanco: "", afp: "", ars: "", exentoIsr: false, usuarioId: "", notas: "" };

function FormEmpleado({ empleado, onCerrar, onListo }: { empleado: Empleado | null; onCerrar: () => void; onListo: (t: string) => void }) {
  const { sucursales, usuarios } = useCatalogo();
  const [f, setF] = useState(() => (empleado ? {
    ...vacioForm, ...Object.fromEntries(Object.entries(empleado).map(([k, v]) => [k, v ?? ""])), sexo: empleado.sexo ?? "", salario: String(Number(empleado.salario)), exentoIsr: empleado.exentoIsr,
  } as typeof vacioForm : vacioForm));
  const [error, setError] = useState("");
  const [calc, setCalc] = useState<Calculo | null>(null);
  const cambia = (p: Partial<typeof vacioForm>) => setF((x) => ({ ...x, ...p }));
  // lo que le queda del salario (se recalcula al cambiar el salario, la frecuencia o la exención)
  useEffect(() => {
    if (!(Number(f.salario) > 0)) { setCalc(null); return; }
    const t = setTimeout(() => api<Calculo>(`/central/nomina/calcular?salario=${Number(f.salario).toFixed(2)}&frecuencia=${f.frecuenciaPago}${f.exentoIsr ? "&exentoIsr=1" : ""}`).then(setCalc).catch(() => setCalc(null)), 300);
    return () => clearTimeout(t);
  }, [f.salario, f.frecuenciaPago, f.exentoIsr]);
  const guardar = async () => {
    setError("");
    const n = (v: string) => (v.trim() ? v.trim() : null);
    const cuerpo = { nombres: f.nombres.trim(), apellidos: f.apellidos.trim(), cedula: f.cedula, sexo: f.sexo || null, fechaNacimiento: f.fechaNacimiento || null, telefono: n(f.telefono),
      email: n(f.email), direccion: n(f.direccion), sucursalId: f.sucursalId || null, cargo: f.cargo.trim(), departamento: n(f.departamento), fechaIngreso: f.fechaIngreso,
      salario: Number(f.salario).toFixed(2), frecuenciaPago: f.frecuenciaPago, formaPago: f.formaPago, banco: n(f.banco), cuentaBanco: n(f.cuentaBanco), afp: n(f.afp), ars: n(f.ars),
      exentoIsr: f.exentoIsr, usuarioId: f.usuarioId || null, notas: n(f.notas) };
    try {
      if (empleado) { await api(`/central/nomina/empleados/${empleado.id}`, { metodo: "PUT", cuerpo }); onListo("Ficha guardada."); }
      else { const r = await api<{ numero: number }>("/central/nomina/empleados", { cuerpo }); onListo(`Empleado Nº ${r.numero} agregado.`); }
    } catch (x) { setError((x as Error).message); }
  };
  const ok = f.nombres.trim().length >= 2 && f.apellidos.trim().length >= 2 && f.cedula.replace(/\D/g, "").length === 11 && f.cargo.trim().length >= 2 && !!f.fechaIngreso && Number(f.salario) >= 0 && f.salario !== "";
  const periodo = f.frecuenciaPago === "QUINCENAL" ? "por quincena" : "al mes";
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 860, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{empleado ? `Ficha Nº ${empleado.numero}: ${empleado.nombres} ${empleado.apellidos}` : "Nuevo empleado"}</h3>
        {empleado && <p className="suave pequeno" style={{ marginTop: -8 }}>Antigüedad: {antiguedad(empleado.fechaIngreso, empleado.fechaSalida)}{empleado.fechaSalida ? ` · salió el ${fecha(empleado.fechaSalida)} (${MOTIVOS[empleado.motivoSalida ?? ""] ?? ""})${empleado.notaSalida ? `: ${empleado.notaSalida}` : ""}` : ""}</p>}
        <b>Datos personales</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo" style={{ flex: "1 1 180px" }}><span>Nombres</span><input value={f.nombres} maxLength={80} onChange={(e) => cambia({ nombres: e.target.value })} /></label>
          <label className="campo" style={{ flex: "1 1 180px" }}><span>Apellidos</span><input value={f.apellidos} maxLength={80} onChange={(e) => cambia({ apellidos: e.target.value })} /></label>
          <label className="campo"><span>Cédula</span><input value={f.cedula} maxLength={13} inputMode="numeric" placeholder="000-0000000-0" onChange={(e) => cambia({ cedula: e.target.value.replace(/[^\d-]/g, "") })} style={{ width: 140 }} /></label>
          <label className="campo"><span>Sexo</span><select value={f.sexo} onChange={(e) => cambia({ sexo: e.target.value as "" | "M" | "F" })}><option value="">—</option><option value="F">Femenino</option><option value="M">Masculino</option></select></label>
          <label className="campo"><span>Nacimiento</span><input type="date" value={f.fechaNacimiento} max={hoy()} onChange={(e) => cambia({ fechaNacimiento: e.target.value })} /></label>
          <label className="campo"><span>Teléfono</span><input value={f.telefono} maxLength={20} onChange={(e) => cambia({ telefono: e.target.value })} style={{ width: 130 }} /></label>
          <label className="campo" style={{ flex: "1 1 200px" }}><span>Correo</span><input value={f.email} maxLength={120} onChange={(e) => cambia({ email: e.target.value })} /></label>
          <label className="campo" style={{ flex: "1 1 260px" }}><span>Dirección</span><input value={f.direccion} maxLength={200} onChange={(e) => cambia({ direccion: e.target.value })} /></label>
        </div>
        <b>Puesto</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo" style={{ flex: "1 1 180px" }}><span>Cargo</span><input value={f.cargo} maxLength={80} placeholder="Vendedor, cobrador, chofer…" onChange={(e) => cambia({ cargo: e.target.value })} /></label>
          <label className="campo"><span>Departamento</span><input value={f.departamento} maxLength={60} onChange={(e) => cambia({ departamento: e.target.value })} style={{ width: 150 }} /></label>
          <label className="campo"><span>Sucursal</span><select value={f.sucursalId} onChange={(e) => cambia({ sucursalId: e.target.value })}><option value="">—</option>{sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
          <label className="campo"><span>Fecha de ingreso</span><input type="date" value={f.fechaIngreso} onChange={(e) => cambia({ fechaIngreso: e.target.value })} /></label>
          <label className="campo"><span>Usuario del sistema</span><select value={f.usuarioId} onChange={(e) => cambia({ usuarioId: e.target.value })}><option value="">Ninguno</option>{usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}</select></label>
        </div>
        <b>Salario y pago</b>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Salario mensual</span><input inputMode="decimal" value={f.salario} onChange={(e) => cambia({ salario: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 130 }} /></label>
          <label className="campo"><span>Se paga</span><select value={f.frecuenciaPago} onChange={(e) => cambia({ frecuenciaPago: e.target.value as Frecuencia })}><option value="QUINCENAL">Por quincena</option><option value="MENSUAL">Por mes</option></select></label>
          <label className="campo"><span>Forma</span><select value={f.formaPago} onChange={(e) => cambia({ formaPago: e.target.value as Forma })}><option value="TRANSFERENCIA">Transferencia</option><option value="EFECTIVO">Efectivo</option><option value="CHEQUE">Cheque</option></select></label>
          {f.formaPago === "TRANSFERENCIA" && <>
            <label className="campo"><span>Banco</span><input value={f.banco} maxLength={60} onChange={(e) => cambia({ banco: e.target.value })} style={{ width: 150 }} /></label>
            <label className="campo"><span>Cuenta</span><input value={f.cuentaBanco} maxLength={30} onChange={(e) => cambia({ cuentaBanco: e.target.value })} style={{ width: 150 }} /></label>
          </>}
          <label className="campo"><span>AFP</span><input value={f.afp} maxLength={60} onChange={(e) => cambia({ afp: e.target.value })} style={{ width: 130 }} /></label>
          <label className="campo"><span>ARS</span><input value={f.ars} maxLength={60} onChange={(e) => cambia({ ars: e.target.value })} style={{ width: 130 }} /></label>
          <label className="interruptor"><input type="checkbox" checked={f.exentoIsr} onChange={(e) => cambia({ exentoIsr: e.target.checked })} /><span>Exento de ISR</span></label>
        </div>
        {calc && (
          <div className="panel pequeno">
            <b>Cada pago ({periodo}):</b> bruto {rd(calc.bruto)} − SFS {rd(calc.sfs)} − AFP {rd(calc.afp)} − ISR {rd(calc.isr)} = <b>neto {rd(calc.neto)}</b>
            <div className="suave">La empresa aporta además: SFS {rd(calc.sfsEmpleador)} · AFP {rd(calc.afpEmpleador)} · Riesgos laborales {rd(calc.srl)} · INFOTEP {rd(calc.infotep)}</div>
          </div>
        )}
        <label className="campo"><span>Notas</span><input value={f.notas} maxLength={500} onChange={(e) => cambia({ notas: e.target.value })} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={!ok} onClick={guardar}>Guardar</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

interface Liquidacion {
  empleado: string; fecha: string; motivo: string; salidaRegistrada: boolean; salarioPromedio: string; salarioDiario: string; regaliaPagada: boolean; salarioAnio: string; total: string;
  antiguedad: { anios: number; meses: number; dias: number };
  dias: { preaviso: number; cesantia: number; vacaciones: number; salarioPendiente: number; descuentoPreaviso: number };
  montos: { salarioPendiente: string; preaviso: string; cesantia: string; vacaciones: string; regalia: string; descuentoPreaviso: string };
}

/** Salida del empleado y, si se quiere, su liquidación (preaviso, cesantía, vacaciones y regalía según el motivo) */
function FormSalida({ e, onCerrar, onListo }: { e: Empleado; onCerrar: () => void; onListo: (t: string) => void }) {
  const ya = !!e.fechaSalida;
  const [f, setF] = useState(e.fechaSalida ?? hoy());
  const [motivo, setMotivo] = useState(e.motivoSalida ?? "RENUNCIA");
  const [nota, setNota] = useState("");
  const [preavisoDado, setPreavisoDado] = useState(false);
  const [descontar, setDescontar] = useState(false);
  const [vac, setVac] = useState("");
  const [pendiente, setPendiente] = useState("");
  const [promedio, setPromedio] = useState("");
  const [pago, setPago] = useState(hoy());
  const [calc, setCalc] = useState<Liquidacion | null>(null);
  const [error, setError] = useState("");
  const cuerpo = () => ({ empleadoId: e.id, fecha: f, motivo, preavisoDado, descontarPreaviso: motivo === "RENUNCIA" && descontar,
    ...(vac !== "" ? { diasVacaciones: Number(vac) } : {}), diasSalarioPendiente: Number(pendiente) || 0, ...(Number(promedio) > 0 ? { salarioPromedio: Number(promedio).toFixed(2) } : {}) });
  useEffect(() => {
    if (!f) return;
    const t = setTimeout(() => api<Liquidacion>("/central/nomina/liquidaciones/calcular", { cuerpo: cuerpo() }).then((r) => { setCalc(r); setError(""); }).catch((x) => setError((x as Error).message)), 300);
    return () => clearTimeout(t);
  }, [f, motivo, preavisoDado, descontar, vac, pendiente, promedio]); // eslint-disable-line react-hooks/exhaustive-deps
  const soloSalida = async () => {
    try { await api(`/central/nomina/empleados/${e.id}/salida`, { cuerpo: { fecha: f, motivo, ...(nota.trim() ? { nota: nota.trim() } : {}) } }); onListo(`Salida de ${e.nombres} registrada.`); }
    catch (x) { setError((x as Error).message); }
  };
  const liquidar = async () => {
    try {
      const r = await api<{ numero: number; total: string }>("/central/nomina/liquidaciones", { cuerpo: { ...cuerpo(), fechaPago: pago, ...(nota.trim() ? { nota: nota.trim() } : {}) } });
      onListo(`Liquidación N-${String(r.numero).padStart(4, "0")} de ${e.nombres} por ${rd(r.total)} creada en Nómina (en borrador).`);
    } catch (x) { setError((x as Error).message); }
  };
  const linea = (t: string, d: number | null, v: string, neg = false) => (Number(v) ? <tr><td>{t}{d ? <span className="suave"> · {d} días</span> : null}</td><td className="der">{neg ? `− ${rd(v)}` : rd(v)}</td></tr> : null);
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 720, width: "95vw" }} onMouseDown={(x) => x.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{ya ? "Liquidación" : "Salida"} de {e.nombres} {e.apellidos}</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Fecha de salida</span><input type="date" value={f} min={e.fechaIngreso} disabled={ya} onChange={(x) => setF(x.target.value)} /></label>
          <label className="campo"><span>Motivo</span><select value={motivo} disabled={ya} onChange={(x) => setMotivo(x.target.value)}>{Object.entries(MOTIVOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          {!ya && <label className="campo" style={{ flex: "1 1 200px" }}><span>Nota</span><input value={nota} maxLength={300} onChange={(x) => setNota(x.target.value)} /></label>}
        </div>
        <p className="suave pequeno">{motivo === "DESAHUCIO" ? "Desahucio: preaviso (si no se dio), cesantía, vacaciones y regalía."
          : motivo === "DIMISION" ? "Dimisión justificada: como el desahucio. Si la dimisión es injustificada, cambie el motivo a «Renuncia»."
          : motivo === "DESPIDO" ? "Despido justificado: solo vacaciones y regalía. Si un tribunal lo declara injustificado, corresponden además preaviso, cesantía y hasta seis meses de salario (art. 95)."
          : "Solo los derechos adquiridos: vacaciones y regalía."}</p>
        <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
          {(motivo === "DESAHUCIO" || motivo === "DIMISION" || motivo === "RENUNCIA") &&
            <label className="interruptor"><input type="checkbox" checked={preavisoDado} onChange={(x) => setPreavisoDado(x.target.checked)} /><span>{motivo === "RENUNCIA" ? "El empleado avisó con tiempo" : "Se dio el preaviso (trabajó esos días)"}</span></label>}
          {motivo === "RENUNCIA" && !preavisoDado && <label className="interruptor"><input type="checkbox" checked={descontar} onChange={(x) => setDescontar(x.target.checked)} /><span>Descontar el preaviso que no dio</span></label>}
        </div>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Salario promedio del último año</span><input inputMode="decimal" value={promedio} placeholder={calc?.salarioPromedio ?? ""} onChange={(x) => setPromedio(x.target.value.replace(/[^\d.]/g, ""))} style={{ width: 130 }} /></label>
          <label className="campo"><span>Días de vacaciones por pagar</span><input inputMode="decimal" value={vac} placeholder={calc ? String(calc.dias.vacaciones) : ""} onChange={(x) => setVac(x.target.value.replace(/[^\d.]/g, ""))} style={{ width: 90 }} /></label>
          <label className="campo"><span>Días trabajados sin pagar</span><input inputMode="decimal" value={pendiente} placeholder="0" onChange={(x) => setPendiente(x.target.value.replace(/[^\d.]/g, ""))} style={{ width: 90 }} /></label>
        </div>
        {calc && (
          <div className="panel">
            <p className="pequeno" style={{ marginTop: 0 }}>Antigüedad: {calc.antiguedad.anios} año(s), {calc.antiguedad.meses} mes(es) y {calc.antiguedad.dias} día(s) · salario diario {rd(calc.salarioDiario)} (promedio ÷ 23.83)
              {calc.regaliaPagada ? " · la regalía del año ya se pagó" : ""}</p>
            <table className="tabla"><tbody>
              {linea("Salario pendiente", calc.dias.salarioPendiente, calc.montos.salarioPendiente)}
              {linea("Preaviso", calc.dias.preaviso, calc.montos.preaviso)}
              {linea("Cesantía", calc.dias.cesantia, calc.montos.cesantia)}
              {linea("Vacaciones", calc.dias.vacaciones, calc.montos.vacaciones)}
              {linea(`Regalía proporcional (salario del año ${rd(calc.salarioAnio)} ÷ 12)`, null, calc.montos.regalia)}
              {linea("Preaviso no dado (descuento)", calc.dias.descuentoPreaviso, calc.montos.descuentoPreaviso, true)}
              <tr><td><b>Total a pagar</b></td><td className="der"><b>{rd(calc.total)}</b></td></tr>
            </tbody></table>
            <p className="suave pequeno" style={{ marginBottom: 0 }}>Cálculo según el Código de Trabajo (arts. 76, 80, 177, 180 y 219). El preaviso, la cesantía y la regalía no pagan ISR (Ley 30-26). Revíselo con su asesor antes de pagar.</p>
          </div>
        )}
        <label className="campo"><span>Fecha de pago de la liquidación</span><input type="date" value={pago} onChange={(x) => setPago(x.target.value)} style={{ width: 160 }} /></label>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={!f || !calc} onClick={liquidar}>{ya ? "Crear la liquidación" : "Registrar salida y crear la liquidación"}</button>
          {!ya && <button className="boton" disabled={!f} onClick={soloSalida}>Solo registrar la salida</button>}
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

interface Param { anio: number; propios: boolean; salarioMinimo: number; sfsEmpleado: number; afpEmpleado: number; sfsEmpleador: number; afpEmpleador: number; srlEmpleador: number; infotep: number;
  topeSfs: number; topeAfp: number; topeSrl: number; escalaIsr: { desde: number; cuota: number; tasa: number }[] }

function Parametros() {
  const [anio, setAnio] = useState(Number(hoy().slice(0, 4)));
  const d = useDatos<Param>(`/central/nomina/parametros?anio=${anio}`, [anio]);
  const [p, setP] = useState<Param | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  useEffect(() => { if (d.datos) setP(d.datos); }, [d.datos]);
  const pct = (k: keyof Param) => (
    <label className="campo"><span>{ETIQ[k as string]}</span>
      <input inputMode="decimal" value={p ? +(Number(p[k]) * 100).toFixed(4) : ""} onChange={(e) => p && setP({ ...p, [k]: Number(e.target.value.replace(/[^\d.]/g, "")) / 100 })} style={{ width: 90, textAlign: "right" }} /> %</label>
  );
  const tope = (k: "topeSfs" | "topeAfp" | "topeSrl") => p && (
    <label className="campo"><span>{ETIQ[k]}</span><input inputMode="numeric" value={p[k]} onChange={(e) => setP({ ...p, [k]: Number(e.target.value.replace(/\D/g, "")) })} style={{ width: 70 }} />
      <span className="suave pequeno">= {rd(p[k] * p.salarioMinimo)}</span></label>
  );
  const guardar = async () => {
    if (!p) return;
    const { anio: _a, propios: _p, ...cuerpo } = p;
    try { await api(`/central/nomina/parametros/${anio}`, { metodo: "PUT", cuerpo }); setMsg({ t: `Parámetros de ${anio} guardados.`, tipo: "ok" }); d.recargar(); }
    catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const restaurar = async () => {
    try { await api(`/central/nomina/parametros/${anio}`, { metodo: "DELETE" }); setMsg({ t: "Se usan otra vez los valores del sistema.", tipo: "ok" }); d.recargar(); }
    catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const escala = useMemo(() => [...(p?.escalaIsr ?? [])].sort((a, b) => a.desde - b.desde), [p?.escalaIsr]);
  return (
    <section className="tarjeta">
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={d.error} />
      <div className="fila-acciones" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
        <label className="campo"><span>Año</span><input type="number" value={anio} min={2020} max={2100} onChange={(e) => setAnio(Number(e.target.value))} style={{ width: 90 }} /></label>
        {d.datos && <span className={d.datos.propios ? "cp-chip ambar" : "cp-chip verde"}>{d.datos.propios ? "Valores cambiados por la empresa" : "Valores del sistema"}</span>}
      </div>
      {p && (
        <>
          <h3>Tesorería de la Seguridad Social (TSS)</h3>
          <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
            <label className="campo"><span>Salario mínimo nacional (para los topes)</span><input inputMode="decimal" value={p.salarioMinimo} onChange={(e) => setP({ ...p, salarioMinimo: Number(e.target.value.replace(/[^\d.]/g, "")) })} style={{ width: 120 }} /></label>
            {pct("sfsEmpleado")}{pct("afpEmpleado")}{pct("sfsEmpleador")}{pct("afpEmpleador")}{pct("srlEmpleador")}{pct("infotep")}
          </div>
          <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>{tope("topeSfs")}{tope("topeAfp")}{tope("topeSrl")}</div>
          <p className="suave pequeno">Riesgos laborales depende de la clase de riesgo de la empresa (ver la notificación de la TSS).</p>
          <h3>Escala anual del ISR de asalariados</h3>
          <table className="tabla" style={{ maxWidth: 620 }}>
            <thead><tr><th>Desde (renta anual)</th><th className="der">Cuota fija</th><th className="der">% del excedente</th><th /></tr></thead>
            <tbody>
              <tr><td className="suave">Hasta {rd(escala[0] ? escala[0].desde - 0.01 : 0)}</td><td className="der suave">Exento</td><td /><td /></tr>
              {escala.map((t, i) => (
                <tr key={i}>
                  <td><input inputMode="decimal" value={t.desde} onChange={(e) => setP({ ...p, escalaIsr: escala.map((x, j) => (j === i ? { ...x, desde: Number(e.target.value.replace(/[^\d.]/g, "")) } : x)) })} style={{ width: 130 }} /></td>
                  <td className="der"><input inputMode="decimal" value={t.cuota} onChange={(e) => setP({ ...p, escalaIsr: escala.map((x, j) => (j === i ? { ...x, cuota: Number(e.target.value.replace(/[^\d.]/g, "")) } : x)) })} style={{ width: 110, textAlign: "right" }} /></td>
                  <td className="der"><input inputMode="decimal" value={+(t.tasa * 100).toFixed(2)} onChange={(e) => setP({ ...p, escalaIsr: escala.map((x, j) => (j === i ? { ...x, tasa: Number(e.target.value.replace(/[^\d.]/g, "")) / 100 } : x)) })} style={{ width: 70, textAlign: "right" }} /> %</td>
                  <td>{escala.length > 1 && <button className="boton chico" onClick={() => setP({ ...p, escalaIsr: escala.filter((_, j) => j !== i) })}>✕</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="boton chico" onClick={() => setP({ ...p, escalaIsr: [...escala, { desde: (escala.at(-1)?.desde ?? 0) + 100000, cuota: 0, tasa: 0.25 }] })}>Agregar tramo</button>
          <p className="suave pequeno">Los valores del sistema para 2026 son los de la TSS (topes desde febrero de 2026) y la escala de la DGII. Para 2027 la Ley 30-26 cambia la escala del ISR: cárguela aquí cuando la DGII la publique.</p>
          <div className="fila-acciones">
            <button className="boton primario" onClick={guardar}>Guardar para {anio}</button>
            {d.datos?.propios && <button className="boton" onClick={restaurar}>Volver a los del sistema</button>}
          </div>
        </>
      )}
    </section>
  );
}
const ETIQ: Record<string, string> = {
  sfsEmpleado: "SFS del trabajador", afpEmpleado: "AFP del trabajador", sfsEmpleador: "SFS de la empresa", afpEmpleador: "AFP de la empresa", srlEmpleador: "Riesgos laborales",
  infotep: "INFOTEP", topeSfs: "Tope SFS (salarios mínimos)", topeAfp: "Tope AFP (salarios mínimos)", topeSrl: "Tope riesgos laborales (salarios mínimos)",
};

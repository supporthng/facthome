import { useMemo, useState } from "react";
import { api, hoy, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Contabilidad › Libro diario (los asientos, a mano y automáticos) y Libro mayor (lo que pasó en una cuenta, con su saldo).
 */
interface Cuenta { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; detalle: boolean; activa: boolean }
interface Linea { cuentaId: string; codigo: string; cuenta: string; debe: string; haber: string; descripcion: string | null }
interface Asiento { id: string; numero: number; fecha: string; concepto: string; origen: string; total: string; anulado: boolean; motivoAnulacion: string | null; usuario: string | null; editado: boolean; lineas: Linea[] }
interface Diario { desde: string; hasta: string; asientos: Asiento[]; total: string; cantidad: number }
const ORIGEN: Record<string, string> = { MANUAL: "Manual", VENTA: "Factura", CXC: "Cuentas por cobrar", CAJA: "Gasto de caja", COMPRA: "Compra", PAGO: "Pago a proveedor", BANCO: "Banco", CAJA_CHICA: "Caja chica", CIERRE: "Cierre de caja" };
const fecha = (f: string) => f.split("-").reverse().join("/");
const num = (n: number) => `A-${String(n).padStart(5, "0")}`;
const monto = (v: string) => (Number(v) ? rd(v) : "");

export function LibroDiario() {
  const h = hoy();
  const [desde, setDesde] = useState(h.slice(0, 8) + "01");
  const [hasta, setHasta] = useState(h);
  const [buscar, setBuscar] = useState("");
  const [anulados, setAnulados] = useState(false);
  const [form, setForm] = useState<Asiento | "nuevo" | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const q = new URLSearchParams({ desde, hasta, ...(buscar.trim() ? { buscar: buscar.trim() } : {}), ...(anulados ? { anulados: "1" } : {}) });
  const d = useDatos<Diario>(`/central/contabilidad/asientos?${q}`, [desde, hasta, buscar, anulados]);
  const cuentas = useDatos<Cuenta[]>("/central/contabilidad/cuentas");
  const anular = async (a: Asiento) => {
    const motivo = prompt(`¿Por qué se anula el asiento ${num(a.numero)}?`);
    if (!motivo || motivo.trim().length < 3) return;
    try { await api(`/central/contabilidad/asientos/${a.id}/anular`, { cuerpo: { motivo: motivo.trim() } }); setMsg({ t: `Asiento ${num(a.numero)} anulado.`, tipo: "ok" }); d.recargar(); }
    catch (x) { setMsg({ t: (x as Error).message, tipo: "error" }); }
  };
  const sinCatalogo = cuentas.datos && !cuentas.datos.length;
  return (
    <>
      <Encabezado titulo="Libro diario" descripcion="Los asientos contables de la empresa: los que se hacen a mano y los que saldrán solos de cada operación.">
        <button className="boton" onClick={() => window.print()}>Imprimir</button>
        <button className="boton primario" disabled={!!sinCatalogo} onClick={() => setForm("nuevo")}>Nuevo asiento</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={d.error} />
      {sinCatalogo && <div className="tarjeta"><p>Primero cargue o arme el <a href="#catalogo-cuentas">catálogo de cuentas</a>.</p></div>}
      <div className="panel cab-compra no-imprimir">
        <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
        <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar (número, concepto o cuenta)</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
        <label className="interruptor"><input type="checkbox" checked={anulados} onChange={(e) => setAnulados(e.target.checked)} /><span>Ver anulados</span></label>
      </div>
      {d.datos && <p className="suave pequeno">Del {fecha(d.datos.desde)} al {fecha(d.datos.hasta)}: {d.datos.cantidad} asiento(s) por {rd(d.datos.total)}.</p>}
      <section className="tarjeta">
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Fecha</th><th>Cuenta</th><th>Detalle</th><th className="der">Debe</th><th className="der">Haber</th></tr></thead>
            {!d.datos?.asientos.length && <tbody><tr><td colSpan={5} className="suave">{d.cargando ? "Cargando…" : "No hay asientos en esas fechas."}</td></tr></tbody>}
            {d.datos?.asientos.map((a) => (
              <tbody key={a.id} className={a.anulado ? "cp-anulado" : ""} style={{ borderTop: "2px solid var(--borde)" }}>
                <tr>
                  <td><b>{fecha(a.fecha)}</b></td>
                  <td colSpan={2}><b>{num(a.numero)}</b> · {a.concepto} <span className="suave pequeno">· {ORIGEN[a.origen] ?? a.origen}{a.usuario ? ` · ${a.usuario}` : ""}{a.editado ? " · corregido" : ""}</span>
                    {a.anulado && <div className="texto-alerta pequeno">Anulado{a.motivoAnulacion ? `: ${a.motivoAnulacion}` : ""}</div>}</td>
                  <td colSpan={2} className="der no-imprimir">{!a.anulado && a.origen === "MANUAL" && <div className="fila-acciones" style={{ justifyContent: "flex-end" }}>
                    <button className="boton chico" onClick={() => setForm(a)}>Corregir</button>
                    <button className="boton chico peligro" onClick={() => anular(a)}>Anular</button></div>}</td>
                </tr>
                {a.lineas.map((l, i) => (
                  <tr key={i}>
                    <td />
                    <td style={{ paddingLeft: Number(l.haber) ? 32 : 8 }}><span className="suave">{l.codigo}</span> {l.cuenta}</td>
                    <td className="pequeno">{l.descripcion ?? ""}</td>
                    <td className="der">{monto(l.debe)}</td>
                    <td className="der">{monto(l.haber)}</td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </section>
      {form && cuentas.datos && <FormAsiento asiento={form === "nuevo" ? null : form} cuentas={cuentas.datos} onCerrar={() => setForm(null)}
        onListo={(t) => { setForm(null); setMsg({ t, tipo: "ok" }); d.recargar(); }} />}
    </>
  );
}

interface FilaForm { cuentaId: string; texto: string; debe: string; haber: string; descripcion: string }
const filaVacia = (): FilaForm => ({ cuentaId: "", texto: "", debe: "", haber: "", descripcion: "" });
const etiqueta = (c: { codigo: string; nombre: string }) => `${c.codigo} · ${c.nombre}`;

function FormAsiento({ asiento, cuentas, onCerrar, onListo }: { asiento: Asiento | null; cuentas: Cuenta[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const usables = useMemo(() => cuentas.filter((c) => c.detalle && c.activa), [cuentas]);
  const porEtiqueta = useMemo(() => new Map(usables.map((c) => [etiqueta(c), c])), [usables]);
  const [f, setF] = useState(asiento?.fecha ?? hoy());
  const [concepto, setConcepto] = useState(asiento?.concepto ?? "");
  const [filas, setFilas] = useState<FilaForm[]>(() => asiento
    ? asiento.lineas.map((l) => ({ cuentaId: l.cuentaId, texto: etiqueta({ codigo: l.codigo, nombre: l.cuenta }), debe: Number(l.debe) ? String(Number(l.debe)) : "", haber: Number(l.haber) ? String(Number(l.haber)) : "", descripcion: l.descripcion ?? "" }))
    : [filaVacia(), filaVacia()]);
  const [error, setError] = useState("");
  const cambiar = (i: number, p: Partial<FilaForm>) => setFilas((fs) => fs.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const elegir = (i: number, texto: string) => {
    // se acepta la etiqueta completa o solo el código exacto
    const c = porEtiqueta.get(texto) ?? usables.find((k) => k.codigo === texto.trim());
    cambiar(i, { texto: c ? etiqueta(c) : texto, cuentaId: c?.id ?? "" });
  };
  const debe = filas.reduce((s, x) => s + (Number(x.debe) || 0), 0), haber = filas.reduce((s, x) => s + (Number(x.haber) || 0), 0);
  const dif = Math.round((debe - haber) * 100) / 100;
  const usadas = filas.filter((x) => x.cuentaId && (Number(x.debe) || Number(x.haber)));
  const listo = concepto.trim().length >= 3 && usadas.length >= 2 && dif === 0 && debe > 0 && filas.every((x) => !(x.debe || x.haber) || x.cuentaId);
  const guardar = async () => {
    setError("");
    const cuerpo = { fecha: f, concepto: concepto.trim(), lineas: usadas.map((x) => ({ cuentaId: x.cuentaId, ...(Number(x.debe) ? { debe: Number(x.debe).toFixed(2) } : { haber: Number(x.haber).toFixed(2) }),
      ...(x.descripcion.trim() ? { descripcion: x.descripcion.trim() } : {}) })) };
    try {
      if (asiento) { await api(`/central/contabilidad/asientos/${asiento.id}`, { metodo: "PUT", cuerpo }); onListo(`Asiento ${num(asiento.numero)} corregido.`); }
      else { const r = await api<{ numero: number }>("/central/contabilidad/asientos", { cuerpo }); onListo(`Asiento ${num(r.numero)} registrado.`); }
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" style={{ maxWidth: 900, width: "95vw" }} onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{asiento ? `Corregir ${num(asiento.numero)}` : "Nuevo asiento"}</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Fecha</span><input type="date" value={f} max={hoy()} onChange={(e) => setF(e.target.value)} /></label>
          <label className="campo" style={{ flex: "1 1 320px" }}><span>Concepto</span><input value={concepto} maxLength={300} autoFocus placeholder="Pago de alquiler de diciembre…" onChange={(e) => setConcepto(e.target.value)} /></label>
        </div>
        <datalist id="cuentas-detalle">{usables.map((c) => <option key={c.id} value={etiqueta(c)} />)}</datalist>
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Cuenta</th><th>Detalle</th><th className="der">Debe</th><th className="der">Haber</th><th /></tr></thead>
            <tbody>{filas.map((x, i) => (
              <tr key={i}>
                <td><input list="cuentas-detalle" value={x.texto} placeholder="Código o nombre" onChange={(e) => elegir(i, e.target.value)} style={{ minWidth: 240, width: "100%" }}
                  className={x.texto && !x.cuentaId ? "invalido" : ""} /></td>
                <td><input value={x.descripcion} maxLength={200} onChange={(e) => cambiar(i, { descripcion: e.target.value })} style={{ width: "100%" }} /></td>
                <td><input inputMode="decimal" value={x.debe} onChange={(e) => cambiar(i, { debe: e.target.value.replace(/[^\d.]/g, ""), ...(e.target.value ? { haber: "" } : {}) })} style={{ width: 110, textAlign: "right" }} /></td>
                <td><input inputMode="decimal" value={x.haber} onChange={(e) => cambiar(i, { haber: e.target.value.replace(/[^\d.]/g, ""), ...(e.target.value ? { debe: "" } : {}) })} style={{ width: 110, textAlign: "right" }} /></td>
                <td>{filas.length > 2 && <button className="boton chico" title="Quitar la línea" onClick={() => setFilas(filas.filter((_, j) => j !== i))}>✕</button>}</td>
              </tr>
            ))}</tbody>
            <tfoot><tr>
              <td><button className="boton chico" onClick={() => setFilas([...filas, filaVacia()])}>Agregar línea</button></td>
              <td className="der"><b>Totales</b></td><td className="der"><b>{rd(debe)}</b></td><td className="der"><b>{rd(haber)}</b></td><td />
            </tr></tfoot>
          </table>
        </div>
        <p className={dif === 0 ? "suave pequeno" : "texto-alerta pequeno"}>{dif === 0 ? (debe > 0 ? "Cuadra: el debe es igual al haber." : "Escriba los montos.") : `Diferencia: ${rd(Math.abs(dif))} de más en el ${dif > 0 ? "debe" : "haber"}.`}</p>
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={!listo} onClick={guardar}>Guardar asiento</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

interface Mayor {
  cuenta: { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string }; desde: string; hasta: string; saldoAntes: string; debe: string; haber: string; saldoDespues: string;
  movimientos: { asientoId: string; numero: number; fecha: string; concepto: string; origen: string; descripcion: string | null; debe: string; haber: string; saldo: string }[];
}

export function LibroMayor() {
  const cuentas = useDatos<Cuenta[]>("/central/contabilidad/cuentas");
  const h = hoy();
  const [desde, setDesde] = useState(h.slice(0, 5) + "01-01");
  const [hasta, setHasta] = useState(h);
  const [texto, setTexto] = useState("");
  const detalle = (cuentas.datos ?? []).filter((c) => c.detalle);
  const sel = detalle.find((c) => etiqueta(c) === texto || c.codigo === texto.trim()) ?? null;
  const m = useDatos<Mayor>(sel ? `/central/contabilidad/mayor?cuentaId=${sel.id}&desde=${desde}&hasta=${hasta}` : null, [sel?.id, desde, hasta]);
  const d = sel ? m.datos : null;
  return (
    <>
      <Encabezado titulo="Libro mayor" descripcion="Todo lo que pasó en una cuenta en un período, con su saldo después de cada asiento.">
        {d && <button className="boton" onClick={() => window.print()}>Imprimir</button>}
      </Encabezado>
      <Aviso texto={cuentas.error || (sel ? m.error : "")} />
      <div className="panel cab-compra no-imprimir">
        <label className="campo" style={{ flex: "1 1 320px" }}><span>Cuenta</span>
          <input list="cuentas-mayor" value={texto} placeholder="Escriba el código o el nombre" onChange={(e) => setTexto(e.target.value)} /></label>
        <datalist id="cuentas-mayor">{detalle.map((c) => <option key={c.id} value={etiqueta(c)} />)}</datalist>
        <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
      </div>
      {!sel && <p className="suave">Escoja una cuenta de detalle para ver su mayor.</p>}
      {d && (
        <section className="tarjeta">
          <h2 style={{ marginTop: 0 }}>{d.cuenta.codigo} · {d.cuenta.nombre}</h2>
          <p className="suave pequeno">Naturaleza {d.cuenta.naturaleza === "DEUDORA" ? "deudora" : "acreedora"} · del {fecha(d.desde)} al {fecha(d.hasta)}</p>
          <div className="bc-resumen">
            <div><span>Saldo al empezar</span><b>{rd(d.saldoAntes)}</b></div>
            <div><span>Debe</span><b>{rd(d.debe)}</b></div>
            <div><span>Haber</span><b>{rd(d.haber)}</b></div>
            <div><span>Saldo al final</span><b>{rd(d.saldoDespues)}</b></div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Fecha</th><th>Asiento</th><th>Concepto</th><th className="der">Debe</th><th className="der">Haber</th><th className="der">Saldo</th></tr></thead>
              <tbody>
                {!d.movimientos.length && <tr><td colSpan={6} className="suave">No hay asientos en esas fechas.</td></tr>}
                {d.movimientos.map((x, i) => (
                  <tr key={i}>
                    <td>{fecha(x.fecha)}</td><td>{num(x.numero)}</td>
                    <td>{x.concepto}{x.descripcion && <span className="suave pequeno"> · {x.descripcion}</span>}<span className="suave pequeno"> · {ORIGEN[x.origen] ?? x.origen}</span></td>
                    <td className="der">{monto(x.debe)}</td><td className="der">{monto(x.haber)}</td><td className="der"><b>{rd(x.saldo)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

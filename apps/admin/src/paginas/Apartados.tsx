import { useEffect, useState } from "react";
import { api, hoy, puede, rd } from "../api";
import { Aviso, Encabezado, SelectorProducto, SelectorSucursal, useCatalogo, useDatos } from "../ui";
import { EntregaEstimada } from "./EntregaEstimada";

/**
 * Apartados (mueblería): el cliente aparta mercancía y la va pagando, SIN factura. Mientras está activo, la mercancía queda reservada.
 * Al completarlo pasa a la caja: allí se factura (de contado, o a plazos con el saldo) y lo ya abonado no se cobra otra vez.
 * Si el cliente cancela, la tienda retiene una penalidad (porcentaje de lo abonado) y devuelve el resto.
 */
type Estado = "ACTIVO" | "COMPLETADO" | "CANCELADO";
interface Fila { id: string; numero: number; sucursalId: string; sucursal: string; clienteId: string; cliente: string; telefono: string | null; estado: Estado; total: string; pagado: string; saldo: string; vence: string; vencido: boolean; enCaja: boolean; lineas: number }
interface Pago { id: string; tipo: "ABONO" | "DEVOLUCION"; monto: string; formaPago: string; referencia: string | null; fecha: string; por: string | null; recibo: string | null }
interface Detalle extends Fila { codigo: string; notas: string | null; motivoCancelacion: string | null; penalidad: string | null; devuelto: string | null; items: { presentacionId: string; cantidad: string; nombre: string }[]; pagos: Pago[] }
interface Config { dias: number; penalidadPct: number }
interface ClienteB { id: string; nombre: string; documento: string | null; telefono: string | null }
interface CajaAbierta { cajaId: string; caja: string; sucursalId: string; sucursal: string; cajero: string | null }
interface Plan { id: string; nombre: string; cuotas: number; frecuencia: string; interesPct: string; inicialMinPct: string; montoMinimo: string }
interface Prev { totalAPagar: string; financiado: string; interes: string; cuotaMonto: string; excepciones: string[]; puedeAprobar: boolean; plan: { cuotas: number; frecuencia: string } }

const ETIQUETA: Record<Estado, string> = { ACTIVO: "Activo", COMPLETADO: "Completado", CANCELADO: "Cancelado" };
const COLOR: Record<Estado, string> = { ACTIVO: "aviso", COMPLETADO: "ok", CANCELADO: "alerta" };
const FORMAS = [["EFECTIVO", "Efectivo"], ["TARJETA", "Tarjeta"], ["TRANSFERENCIA", "Transferencia"], ["CHEQUE", "Cheque"]] as const;
const fecha = (s: string) => s.split("-").reverse().join("/");
const codigo = (n: number) => `APA-${String(n).padStart(4, "0")}`;
const n = (s: string) => Number(s) || 0;

export function Apartados() {
  const edita = puede("admin.apartados");
  const [vista, setVista] = useState<"lista" | "nuevo" | string>("lista");
  const [estado, setEstado] = useState("ACTIVO");
  const [q, setQ] = useState("");
  const [recarga, setRecarga] = useState(0);
  const lista = useDatos<Fila[]>(`/central/apartados?${new URLSearchParams({ ...(estado ? { estado } : {}), ...(q.trim() ? { q: q.trim() } : {}) })}`, [recarga]);
  const config = useDatos<Config>("/central/apartados/config", [recarga]);
  const [politica, setPolitica] = useState<{ dias: string; pct: string } | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);

  useEffect(() => { const t = setTimeout(() => setRecarga((x) => x + 1), 250); return () => clearTimeout(t); }, [estado, q]);

  if (vista === "nuevo") return <NuevoApartado config={config.datos} onVolver={() => { setVista("lista"); setRecarga((x) => x + 1); }} />;
  if (vista !== "lista") return <DetalleApartado id={vista} config={config.datos} onVolver={() => { setVista("lista"); setRecarga((x) => x + 1); }} />;

  const guardarPolitica = async () => {
    if (!politica) return;
    try { await api("/central/apartados/config", { metodo: "PUT", cuerpo: { dias: Number(politica.dias), penalidadPct: Number(politica.pct) } }); setPolitica(null); setMsg({ t: "Política guardada.", tipo: "ok" }); setRecarga((x) => x + 1); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  return (
    <>
      <Encabezado titulo="Apartados" descripcion="La mercancía queda reservada para el cliente mientras la va pagando. No se factura hasta completarlo.">
        {puede("admin.config") && config.datos && <button className="boton" onClick={() => setPolitica({ dias: String(config.datos!.dias), pct: String(config.datos!.penalidadPct) })}>Política</button>}
        {edita && <button className="boton primario" onClick={() => setVista("nuevo")}>Nuevo apartado</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div className="fila-acciones" style={{ marginBottom: 12 }}>
        <input placeholder="Buscar por cliente, cédula o número" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 300 }} />
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="">Todos</option>
          {(Object.keys(ETIQUETA) as Estado[]).map((e) => <option key={e} value={e}>{ETIQUETA[e]}</option>)}
        </select>
      </div>
      <div className="tabla-contenedor"><table className="tabla">
        <thead><tr><th>Apartado</th><th>Cliente</th><th>Sucursal</th><th>Vence</th><th>Estado</th><th className="der">Total</th><th className="der">Abonado</th><th className="der">Falta</th><th /></tr></thead>
        <tbody>
          {lista.datos?.map((a) => (
            <tr key={a.id}>
              <td className="mono">{codigo(a.numero)}</td>
              <td>{a.cliente}</td>
              <td>{a.sucursal}</td>
              <td>{fecha(a.vence)}{a.vencido && <span className="texto-alerta pequeno"> · vencido</span>}</td>
              <td><span className={`pastilla ${COLOR[a.estado]}`}>{ETIQUETA[a.estado]}</span>{a.enCaja && <span className="suave pequeno"> · en caja</span>}</td>
              <td className="der">{rd(a.total)}</td>
              <td className="der">{rd(a.pagado)}</td>
              <td className="der">{a.estado === "ACTIVO" ? rd(a.saldo) : "—"}</td>
              <td className="der"><button className="enlace" onClick={() => setVista(a.id)}>Abrir</button></td>
            </tr>
          ))}
          {lista.datos && !lista.datos.length && <tr><td colSpan={9} className="suave">No hay apartados con ese filtro.</td></tr>}
        </tbody>
      </table></div>
      {politica && (
        <div className="fondo-modal" onClick={() => setPolitica(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Política de apartados</h3>
            <label className="campo"><span>Días que se mantiene un apartado</span><input className="numero" inputMode="numeric" value={politica.dias} onChange={(e) => setPolitica({ ...politica, dias: e.target.value.replace(/\D/g, "") })} /></label>
            <label className="campo"><span>Penalidad si el cliente cancela (% de lo abonado)</span><input className="numero" inputMode="decimal" value={politica.pct} onChange={(e) => setPolitica({ ...politica, pct: e.target.value.replace(/[^\d.]/g, "") })} /></label>
            <p className="suave">La tienda retiene ese porcentaje y devuelve el resto. Al cancelar se puede cambiar caso por caso.</p>
            <div className="acciones-modal"><button className="boton" onClick={() => setPolitica(null)}>Cancelar</button><button className="boton primario" onClick={guardarPolitica}>Guardar</button></div>
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------------------------ Nuevo
function NuevoApartado({ config, onVolver }: { config: Config | null; onVolver: () => void }) {
  const { sucursales, productos } = useCatalogo();
  const [sucursalId, setSucursalId] = useState(sucursales[0]?.id ?? "");
  const [cliente, setCliente] = useState<ClienteB | null>(null);
  const [busca, setBusca] = useState("");
  const [encontrados, setEncontrados] = useState<ClienteB[]>([]);
  const [prod, setProd] = useState("");
  const [lineas, setLineas] = useState<{ presentacionId: string; nombre: string; cantidad: string }[]>([]);
  const [notas, setNotas] = useState("");
  const [vence, setVence] = useState("");
  const [abono, setAbono] = useState("");
  const [forma, setForma] = useState("EFECTIVO");
  const [ref, setRef] = useState("");
  const [msg, setMsg] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [hecho, setHecho] = useState<{ codigo: string; total: string; recibo: string | null } | null>(null);

  useEffect(() => { if (!sucursalId && sucursales[0]) setSucursalId(sucursales[0].id); }, [sucursales, sucursalId]);
  useEffect(() => {
    if (busca.trim().length < 2) { setEncontrados([]); return; }
    const t = setTimeout(() => api<ClienteB[]>(`/central/clientes?q=${encodeURIComponent(busca.trim())}`).then(setEncontrados).catch(() => {}), 250);
    return () => clearTimeout(t);
  }, [busca]);

  const producto = productos.find((p) => p.id === prod);
  const agregar = (presentacionId: string) => {
    const p = productos.find((x) => x.presentaciones.some((pr) => pr.id === presentacionId));
    const pr = p?.presentaciones.find((x) => x.id === presentacionId);
    if (!p || !pr) return;
    setProd("");
    setLineas((ls) => ls.some((l) => l.presentacionId === presentacionId)
      ? ls.map((l) => (l.presentacionId === presentacionId ? { ...l, cantidad: String(n(l.cantidad) + 1) } : l))
      : [...ls, { presentacionId, nombre: `${p.nombre}${pr.nombre !== "Unidad" ? ` · ${pr.nombre}` : ""}`, cantidad: "1" }]);
  };
  useEffect(() => { if (producto && producto.presentaciones.length === 1) agregar(producto.presentaciones[0]!.id); }, [prod]); // eslint-disable-line react-hooks/exhaustive-deps

  const valido = !!cliente && !!sucursalId && lineas.length > 0 && lineas.every((l) => n(l.cantidad) > 0);
  const guardar = async () => {
    if (!cliente || guardando) return;
    setGuardando(true); setMsg("");
    try {
      const r = await api<{ codigo: string; total: string; recibo: string | null }>("/central/apartados", {
        cuerpo: {
          sucursalId, clienteId: cliente.id, items: lineas.map((l) => ({ presentacionId: l.presentacionId, cantidad: String(n(l.cantidad)) })),
          ...(notas.trim() ? { notas: notas.trim() } : {}), ...(vence ? { vence } : {}),
          ...(n(abono) > 0 ? { abono: { monto: n(abono).toFixed(2), formaPago: forma, ...(ref.trim() ? { referencia: ref.trim() } : {}) } } : {}),
        },
      });
      setHecho(r);
    } catch (e) { setMsg((e as Error).message); } finally { setGuardando(false); }
  };

  if (hecho) {
    return (
      <>
        <Encabezado titulo={`Apartado ${hecho.codigo} creado`} descripcion={`Total RD$ ${rd(hecho.total)}. La mercancía quedó reservada.`} />
        {hecho.recibo && <Aviso tipo="ok" texto={`Abono recibido. Recibo ${hecho.recibo} (puede reimprimirlo en Recibos de ingreso).`} />}
        <button className="boton primario" onClick={onVolver}>Volver a apartados</button>
      </>
    );
  }
  return (
    <>
      <div className="migas"><button className="enlace" onClick={onVolver}>Apartados</button><span>/</span><span>Nuevo</span></div>
      <Encabezado titulo="Nuevo apartado" descripcion={`Se reserva la mercancía${config ? ` por ${config.dias} días` : ""}. Un apartado siempre es de un cliente registrado.`}>
        <button className="boton primario" disabled={!valido || guardando} onClick={guardar}>{guardando ? "Guardando…" : "Apartar"}</button>
      </Encabezado>
      <Aviso texto={msg} />
      <div className="rejilla-form">
        <label className="campo"><span>Sucursal</span><SelectorSucursal valor={sucursalId} onCambio={setSucursalId} todas={false} /></label>
        <label className="campo"><span>Cliente</span>
          {cliente
            ? <span><b>{cliente.nombre}</b>{cliente.documento ? ` · ${cliente.documento}` : ""} <button className="enlace" onClick={() => setCliente(null)}>cambiar</button></span>
            : <input placeholder="Buscar por nombre, cédula o teléfono" value={busca} onChange={(e) => setBusca(e.target.value)} />}
        </label>
      </div>
      {!cliente && encontrados.length > 0 && (
        <div className="desplegable" style={{ position: "static", marginBottom: 12 }}>
          {encontrados.slice(0, 8).map((c) => <button key={c.id} onClick={() => { setCliente(c); setBusca(""); setEncontrados([]); }}>{c.nombre} <span className="suave">{c.documento ?? ""} {c.telefono ?? ""}</span></button>)}
        </div>
      )}
      <h3>Mercancía</h3>
      <div className="fila-acciones">
        <SelectorProducto valor={prod} onCambio={setProd} placeholder="Buscar producto…" />
        {producto && producto.presentaciones.length > 1 && (
          <select value="" onChange={(e) => e.target.value && agregar(e.target.value)}>
            <option value="">Presentación…</option>
            {producto.presentaciones.map((pr) => <option key={pr.id} value={pr.id}>{pr.nombre}</option>)}
          </select>
        )}
      </div>
      <div className="tabla-contenedor"><table className="tabla">
        <thead><tr><th>Producto</th><th className="der">Cantidad</th><th /></tr></thead>
        <tbody>
          {lineas.map((l, i) => (
            <tr key={l.presentacionId}>
              <td>{l.nombre}</td>
              <td className="der"><input className="numero" style={{ width: 90 }} inputMode="decimal" value={l.cantidad} onChange={(e) => setLineas((ls) => ls.map((x, j) => (j === i ? { ...x, cantidad: e.target.value.replace(/[^\d.]/g, "") } : x)))} /></td>
              <td className="der"><button className="enlace texto-alerta" onClick={() => setLineas((ls) => ls.filter((_, j) => j !== i))}>Quitar</button></td>
            </tr>
          ))}
          {!lineas.length && <tr><td colSpan={3} className="suave">Agregue lo que el cliente quiere apartar. El precio y la existencia los confirma el sistema al guardar.</td></tr>}
        </tbody>
      </table></div>
      <EntregaEstimada sucursalId={sucursalId} lineas={lineas.map((l) => ({ presentacionId: l.presentacionId, cantidad: Number(l.cantidad) || 0 }))} nombres={Object.fromEntries(lineas.map((l) => [l.presentacionId, l.nombre]))} />
      <h3>Primer abono (opcional)</h3>
      <div className="rejilla-form">
        <label className="campo"><span>Monto</span><input className="numero" inputMode="decimal" placeholder="0.00" value={abono} onChange={(e) => setAbono(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Forma de pago</span><select value={forma} onChange={(e) => setForma(e.target.value)}>{FORMAS.map(([id, nombre]) => <option key={id} value={id}>{nombre}</option>)}</select></label>
        {forma !== "EFECTIVO" && <label className="campo"><span>Referencia</span><input value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} /></label>}
        <label className="campo"><span>Fecha límite (opcional)</span><input type="date" min={hoy()} value={vence} onChange={(e) => setVence(e.target.value)} /></label>
      </div>
      <label className="campo"><span>Nota (opcional)</span><input value={notas} maxLength={300} onChange={(e) => setNotas(e.target.value)} /></label>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ Detalle
function DetalleApartado({ id, config, onVolver }: { id: string; config: Config | null; onVolver: () => void }) {
  const edita = puede("admin.apartados");
  const { productos } = useCatalogo();
  const [recarga, setRecarga] = useState(0);
  const det = useDatos<Detalle>(`/central/apartados/${id}`, [recarga]);
  const a = det.datos;
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [panel, setPanel] = useState<"abono" | "prorroga" | "cancelar" | "completar" | null>(null);
  const [monto, setMonto] = useState("");
  const [forma, setForma] = useState("EFECTIVO");
  const [ref, setRef] = useState("");
  const [nuevaFecha, setNuevaFecha] = useState("");
  const [motivo, setMotivo] = useState("");
  const [pct, setPct] = useState("");
  const [trabajando, setTrabajando] = useState(false);

  // Completar
  const cajas = useDatos<CajaAbierta[]>(panel === "completar" ? "/central/ventas/cajas-abiertas" : null, [panel]);
  const planes = useDatos<Plan[]>(panel === "completar" ? "/central/por-cobrar/planes" : null, [panel]);
  const [cajaId, setCajaId] = useState("");
  const [modo, setModo] = useState<"CONTADO" | "PLAZOS">("CONTADO");
  const [planId, setPlanId] = useState("");
  const [inicial, setInicial] = useState("");
  const [gNombre, setGNombre] = useState("");
  const [gDoc, setGDoc] = useState("");
  const [gTel, setGTel] = useState("");
  const [primera, setPrimera] = useState("");
  const [motivoCredito, setMotivoCredito] = useState("");
  const [series, setSeries] = useState<Record<string, string>>({});
  const [prev, setPrev] = useState<Prev | null>(null);
  const [errPrev, setErrPrev] = useState("");

  const ejecutar = async (f: () => Promise<string>) => {
    if (trabajando) return;
    setTrabajando(true); setMsg(null);
    try { const t = await f(); setMsg({ t, tipo: "ok" }); setPanel(null); setRecarga((x) => x + 1); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); } finally { setTrabajando(false); }
  };

  const financiamiento = () => ({
    planId, inicial: n(inicial).toFixed(2),
    garante: { nombre: gNombre.trim(), documento: gDoc.trim(), ...(gTel.trim() ? { telefono: gTel.trim() } : {}) },
    ...(primera ? { primeraCuota: primera } : {}), ...(motivoCredito.trim() ? { motivoExcepcion: motivoCredito.trim() } : {}),
  });

  // Vista previa del plan (con el total de referencia del apartado)
  useEffect(() => {
    if (panel !== "completar" || modo !== "PLAZOS" || !a || !planId || n(inicial) <= 0) { setPrev(null); setErrPrev(""); return; }
    const t = setTimeout(async () => {
      try {
        setPrev(await api<Prev>("/central/por-cobrar/plazos/previsualizar", { cuerpo: { clienteId: a.clienteId, total: a.total, financiamiento: financiamiento() } }));
        setErrPrev("");
      } catch (e) { setPrev(null); setErrPrev((e as Error).message); }
    }, 350);
    return () => clearTimeout(t);
  }, [panel, modo, planId, inicial, gNombre, gDoc, a?.total]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!a) return <><div className="migas"><button className="enlace" onClick={onVolver}>Apartados</button></div><p className="suave">Cargando…</p></>;
  const activo = a.estado === "ACTIVO";
  const pctCancel = pct === "" ? config?.penalidadPct ?? 10 : n(pct);
  const retiene = Math.ceil(n(a.pagado) * pctCancel - 1e-6) / 100; // en centavos enteros: n * pct / 100
  const devuelve = Math.max(0, Math.round((n(a.pagado) - retiene) * 100) / 100);
  const conSeries = a.items.filter((i) => productos.find((p) => p.presentaciones.some((pr) => pr.id === i.presentacionId))?.usaSeries);

  const abrirCompletar = () => {
    setPanel("completar"); setModo("CONTADO"); setCajaId(""); setPlanId(""); setInicial(a.pagado); setSeries({}); setPrev(null); setErrPrev("");
  };
  const completar = () => ejecutar(async () => {
    const seriesBody: Record<string, string[]> = {};
    for (const i of conSeries) { const s = (series[i.presentacionId] ?? "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean); if (s.length) seriesBody[i.presentacionId] = s; }
    const r = await api<{ numero: string }>(`/central/apartados/${a.id}/completar`, { cuerpo: { cajaId, ...(Object.keys(seriesBody).length ? { series: seriesBody } : {}), ...(modo === "PLAZOS" ? { financiamiento: financiamiento() } : {}) } });
    return `Enviado a la caja como venta por cobrar #${r.numero}. La caja factura y cobra solo lo que falta (lo abonado ya cuenta).`;
  });
  const puedeCompletar = !!cajaId && (modo === "CONTADO" || (!!planId && !!prev && !errPrev && (!prev.excepciones.length || (prev.puedeAprobar && motivoCredito.trim().length >= 5)) && n(inicial) >= n(a.pagado)));

  return (
    <>
      <div className="migas"><button className="enlace" onClick={onVolver}>Apartados</button><span>/</span><span>{a.codigo}</span></div>
      <Encabezado titulo={`Apartado ${a.codigo}`} descripcion={`${a.cliente}${a.telefono ? ` · ${a.telefono}` : ""} · ${a.sucursal}`}>
        {edita && activo && !a.enCaja && <button className="boton" onClick={() => { setPanel("abono"); setMonto(""); setRef(""); setForma("EFECTIVO"); }}>Recibir abono</button>}
        {edita && activo && !a.enCaja && <button className="boton primario" onClick={abrirCompletar}>Completar…</button>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <p><span className={`pastilla ${COLOR[a.estado]}`}>{ETIQUETA[a.estado]}</span>{a.enCaja && <span className="suave"> · ya está en la caja para cobrarse (devuélvalo de la caja si hay que cambiar algo)</span>}
        {a.vencido && <span className="texto-alerta"> · venció el {fecha(a.vence)}</span>}{!a.vencido && activo && <span className="suave"> · vence el {fecha(a.vence)}</span>}</p>
      <div className="rejilla-kpi">
        <div><span className="suave">Total (referencia)</span><br /><b>{rd(a.total)}</b></div>
        <div><span className="suave">Abonado</span><br /><b>{rd(a.pagado)}</b></div>
        <div><span className="suave">Falta</span><br /><b>{activo ? rd(a.saldo) : "—"}</b></div>
      </div>
      {a.estado === "CANCELADO" && <Aviso tipo="info" texto={`Cancelado: ${a.motivoCancelacion ?? ""}. La tienda retuvo RD$ ${rd(a.penalidad ?? "0")} y se devolvieron RD$ ${rd(a.devuelto ?? "0")}.`} />}
      {a.estado === "COMPLETADO" && <Aviso tipo="ok" texto="Completado: ya se facturó en la caja (búsquelo en Facturas)." />}
      <h3>Mercancía</h3>
      <div className="tabla-contenedor"><table className="tabla"><thead><tr><th>Producto</th><th className="der">Cantidad</th></tr></thead>
        <tbody>{a.items.map((i) => <tr key={i.presentacionId}><td>{i.nombre}</td><td className="der">{n(i.cantidad)}</td></tr>)}</tbody></table></div>
      <h3>Abonos y devoluciones</h3>
      <div className="tabla-contenedor"><table className="tabla"><thead><tr><th>Fecha</th><th>Tipo</th><th>Forma</th><th>Recibo</th><th>Por</th><th className="der">Monto</th></tr></thead>
        <tbody>
          {a.pagos.map((p) => <tr key={p.id}><td>{new Date(p.fecha).toLocaleDateString("es-DO")}</td><td>{p.tipo === "ABONO" ? "Abono" : "Devolución"}</td><td>{p.formaPago}{p.referencia ? ` · ${p.referencia}` : ""}</td><td className="mono">{p.recibo ?? "—"}</td><td>{p.por ?? ""}</td><td className="der">{p.tipo === "DEVOLUCION" ? "−" : ""}{rd(p.monto)}</td></tr>)}
          {!a.pagos.length && <tr><td colSpan={6} className="suave">Todavía no hay abonos.</td></tr>}
        </tbody></table></div>
      {edita && activo && !a.enCaja && (
        <div className="fila-acciones" style={{ marginTop: 12 }}>
          <button className="boton" onClick={() => { setPanel("prorroga"); setNuevaFecha(a.vence); }}>Cambiar fecha límite</button>
          <button className="boton" onClick={() => { setPanel("cancelar"); setMotivo(""); setPct(""); }}>Cancelar apartado…</button>
        </div>
      )}
      {a.notas && <p className="suave">Nota: {a.notas}</p>}

      {panel === "abono" && (
        <div className="fondo-modal" onClick={() => setPanel(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3>Recibir abono</h3>
          <p className="suave">Falta RD$ {rd(a.saldo)}. El abono lleva su recibo numerado.</p>
          <label className="campo"><span>Monto</span><input className="numero" inputMode="decimal" autoFocus value={monto} onChange={(e) => setMonto(e.target.value.replace(/[^\d.]/g, ""))} /></label>
          <label className="campo"><span>Forma de pago</span><select value={forma} onChange={(e) => setForma(e.target.value)}>{FORMAS.map(([i, nm]) => <option key={i} value={i}>{nm}</option>)}</select></label>
          {forma !== "EFECTIVO" && <label className="campo"><span>Referencia</span><input value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} /></label>}
          <div className="acciones-modal"><button className="boton" onClick={() => setPanel(null)}>Cancelar</button>
            <button className="boton primario" disabled={trabajando || n(monto) <= 0 || n(monto) > n(a.saldo)} onClick={() => ejecutar(async () => {
              const r = await api<{ recibo: string }>(`/central/apartados/${a.id}/abonos`, { cuerpo: { monto: n(monto).toFixed(2), formaPago: forma, ...(ref.trim() ? { referencia: ref.trim() } : {}) } });
              return `Abono recibido. Recibo ${r.recibo}.`;
            })}>Registrar abono</button></div>
        </div></div>
      )}
      {panel === "prorroga" && (
        <div className="fondo-modal" onClick={() => setPanel(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3>Fecha límite</h3>
          <label className="campo"><span>Nueva fecha</span><input type="date" min={hoy()} value={nuevaFecha} onChange={(e) => setNuevaFecha(e.target.value)} /></label>
          <div className="acciones-modal"><button className="boton" onClick={() => setPanel(null)}>Cancelar</button>
            <button className="boton primario" disabled={trabajando || !nuevaFecha} onClick={() => ejecutar(async () => { await api(`/central/apartados/${a.id}/prorrogar`, { cuerpo: { vence: nuevaFecha } }); return "Fecha límite cambiada."; })}>Guardar</button></div>
        </div></div>
      )}
      {panel === "cancelar" && (
        <div className="fondo-modal" onClick={() => setPanel(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3>Cancelar apartado {a.codigo}</h3>
          <p className="suave">La mercancía vuelve a estar disponible. Lo abonado: RD$ {rd(a.pagado)}.</p>
          <label className="campo"><span>Motivo</span><input value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} /></label>
          <label className="campo"><span>Penalidad (% de lo abonado)</span><input className="numero" inputMode="decimal" placeholder={String(config?.penalidadPct ?? 10)} value={pct} onChange={(e) => setPct(e.target.value.replace(/[^\d.]/g, ""))} /></label>
          <p>La tienda retiene <b>RD$ {rd(retiene)}</b> y devuelve <b>RD$ {rd(devuelve)}</b> al cliente.</p>
          <p className="suave">El sistema anota la devolución; el dinero se entrega fuera de él (caja chica u oficina).</p>
          <div className="acciones-modal"><button className="boton" onClick={() => setPanel(null)}>No cancelar</button>
            <button className="boton primario" disabled={trabajando || motivo.trim().length < 3} onClick={() => ejecutar(async () => {
              const r = await api<{ penalidad: string; devuelto: string }>(`/central/apartados/${a.id}/cancelar`, { cuerpo: { motivo: motivo.trim(), ...(pct !== "" ? { penalidadPct: n(pct) } : {}) } });
              return `Apartado cancelado. Retenido RD$ ${rd(r.penalidad)}; a devolver al cliente RD$ ${rd(r.devuelto)}.`;
            })}>Cancelar apartado</button></div>
        </div></div>
      )}
      {panel === "completar" && (
        <div className="fondo-modal" onClick={() => setPanel(null)}><div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
          <h3>Completar {a.codigo}</h3>
          <p className="suave">Se envía a la caja, que factura y cobra solo lo que falta: lo ya abonado (RD$ {rd(a.pagado)}) no se cobra otra vez.</p>
          <label className="campo"><span>Caja que lo cobra</span>
            <select value={cajaId} onChange={(e) => setCajaId(e.target.value)}>
              <option value="">Elija la caja…</option>
              {cajas.datos?.filter((c) => c.sucursalId === a.sucursalId).map((c) => <option key={c.cajaId} value={c.cajaId}>{c.caja}{c.cajero ? ` · ${c.cajero}` : ""}</option>)}
            </select></label>
          <div className="fila-acciones">
            <button className={"boton" + (modo === "CONTADO" ? " primario" : "")} onClick={() => setModo("CONTADO")}>Pagar todo</button>
            <button className={"boton" + (modo === "PLAZOS" ? " primario" : "")} onClick={() => { setModo("PLAZOS"); if (!inicial || n(inicial) < n(a.pagado)) setInicial(a.pagado); }}>Financiar el saldo (a plazos)</button>
          </div>
          {modo === "CONTADO" && <p className="suave">En la caja se cobra lo que falta del total (hoy, con los precios de hoy).</p>}
          {modo === "PLAZOS" && (
            <>
              <label className="campo"><span>Plan de financiamiento</span>
                <select value={planId} onChange={(e) => setPlanId(e.target.value)}>
                  <option value="">Elija el plan…</option>
                  {planes.datos?.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {p.cuotas} cuotas {p.frecuencia.toLowerCase()} · {n(p.interesPct)} %</option>)}
                </select></label>
              <label className="campo"><span>Inicial (lo ya abonado cuenta; si pone más, la caja cobra la diferencia)</span><input className="numero" inputMode="decimal" value={inicial} onChange={(e) => setInicial(e.target.value.replace(/[^\d.]/g, ""))} /></label>
              <div className="rejilla-form">
                <label className="campo"><span>Garante (nombre)</span><input value={gNombre} onChange={(e) => setGNombre(e.target.value)} /></label>
                <label className="campo"><span>Cédula del garante</span><input value={gDoc} onChange={(e) => setGDoc(e.target.value)} /></label>
                <label className="campo"><span>Teléfono del garante</span><input value={gTel} onChange={(e) => setGTel(e.target.value)} /></label>
                <label className="campo"><span>Primera cuota (opcional)</span><input type="date" min={hoy()} value={primera} onChange={(e) => setPrimera(e.target.value)} /></label>
              </div>
              {errPrev && <Aviso texto={errPrev} />}
              {prev && (
                <div className="aviso-linea info">
                  Financiado RD$ {rd(prev.financiado)} + interés RD$ {rd(prev.interes)} = RD$ {rd(prev.totalAPagar)} en {prev.plan.cuotas} cuotas de RD$ {rd(prev.cuotaMonto)}.
                  {prev.excepciones.length > 0 && <> Requiere decisión de un supervisor: {prev.excepciones.join("; ")}.</>}
                </div>
              )}
              {prev && prev.excepciones.length > 0 && (prev.puedeAprobar
                ? <label className="campo"><span>Motivo para aprobar el crédito</span><input value={motivoCredito} onChange={(e) => setMotivoCredito(e.target.value)} /></label>
                : <Aviso texto="Su usuario no puede aprobar excepciones de crédito: pida a un supervisor que complete este apartado." />)}
            </>
          )}
          {conSeries.length > 0 && (
            <>
              <h4>Números de serie</h4>
              {conSeries.map((i) => <label className="campo" key={i.presentacionId}><span>{i.nombre} ({n(i.cantidad)}) · series separadas por coma</span><input value={series[i.presentacionId] ?? ""} onChange={(e) => setSeries({ ...series, [i.presentacionId]: e.target.value })} /></label>)}
            </>
          )}
          <div className="acciones-modal"><button className="boton" onClick={() => setPanel(null)}>Cancelar</button>
            <button className="boton primario" disabled={trabajando || !puedeCompletar} onClick={completar}>{trabajando ? "Enviando…" : "Enviar a la caja"}</button></div>
        </div></div>
      )}
    </>
  );
}

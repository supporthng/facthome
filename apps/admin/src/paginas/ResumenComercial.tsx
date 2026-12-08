import { useEffect, useState } from "react";
import { num, puede, rd } from "../api";
import { Aviso, Encabezado, useCatalogo, useDatos } from "../ui";

/**
 * Resumen comercial:
 *  · Con permiso de reportes: ventas, cotizaciones, solicitudes y contratos del período, comparados con el período anterior, y los embudos
 *    de cotizaciones (hechas → convertidas) y de crédito (solicitudes → aprobadas → contratos).
 *  · Con permiso de vender: el comparador de financiamiento para enseñarle al cliente cuánto paga en cada plan, y el catálogo con su
 *    precio de contado y la cuota más baja.
 */
interface Medida {
  ventas: { facturas: number; total: string; aCredito: number };
  cotizaciones: { hechas: number; total: string; convertidas: number; totalConvertido: string };
  solicitudes: { recibidas: number; aprobadas: number; rechazadas: number; enRevision: number; pendientes: number };
  contratos: { nuevos: number; financiado: string };
}
type Resumen = Medida & { desde: string; hasta: string; anterior: Medida & { desde: string; hasta: string } };
interface Plan { id: string; nombre: string; cuotas: number; frecuencia: "SEMANAL" | "QUINCENAL" | "MENSUAL"; interesPct: string; inicialMinPct: string; inicialTipo: "PCT" | "FIJA" | string; inicialMinMonto: string; montoMinimo: string }
interface ProductoComparar { presentacionId: string; productoId: string; sku: string; nombre: string; categoriaId: string | null; existencia: string; precio: string }

const FREC: Record<Plan["frecuencia"], [string, string]> = { SEMANAL: ["semanas", "semanal"], QUINCENAL: ["quincenas", "quincenal"], MENSUAL: ["meses", "mensual"] };
const hoyRD = () => new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lo que paga el cliente en un plan: la inicial (la que pide el vendedor o el mínimo del plan, lo que sea mayor), la cuota y el total */
export function simularPlan(precio: number, inicialPct: number, p: Plan) {
  const minima = p.inicialTipo === "FIJA" ? Number(p.inicialMinMonto) : (precio * Number(p.inicialMinPct)) / 100;
  const inicial = r2(Math.min(precio, Math.max((precio * inicialPct) / 100, minima)));
  const financiado = r2(precio - inicial);
  const total = r2(financiado * (1 + Number(p.interesPct) / 100));
  const cuota = p.cuotas > 0 ? r2(total / p.cuotas) : 0;
  return { inicial, financiado, interes: r2(total - financiado), cuota, total, totalConInicial: r2(total + inicial), aplica: financiado >= Number(p.montoMinimo || 0) };
}

function Cambio({ ahora, antes }: { ahora: number; antes: number }) {
  if (!antes) return ahora ? <span className="rc-cambio sube">nuevo</span> : null;
  const p = ((ahora - antes) / antes) * 100;
  return <span className={"rc-cambio " + (p >= 0 ? "sube" : "baja")}>{p >= 0 ? "▲" : "▼"} {Math.abs(p).toFixed(0)} %</span>;
}

export function ResumenComercial() {
  const verReportes = puede("admin.reportes");
  const verComparador = puede("admin.vender");
  const hoy = hoyRD();
  const [desde, setDesde] = useState(hoy.slice(0, 8) + "01");
  const [hasta, setHasta] = useState(hoy);
  const r = useDatos<Resumen>(verReportes ? `/central/estadisticas/comercial?desde=${desde}&hasta=${hasta}` : null, [desde, hasta]);
  const d = r.datos;
  return (
    <>
      <Encabezado titulo="Área comercial" descripcion="Ventas, cotizaciones y crédito del período, y el comparador de financiamiento para enseñarle al cliente.">
        {verComparador && <a className="boton" href="#cotizaciones">Nueva cotización</a>}
        {verComparador && <a className="boton primario" href="#vender">Nueva venta</a>}
      </Encabezado>
      {verReportes && (<>
        <div className="panel cab-compra">
          <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
          <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
          {d && <span className="suave pequeno">Comparado con {d.anterior.desde.split("-").reverse().join("/")} al {d.anterior.hasta.split("-").reverse().join("/")}</span>}
        </div>
        <Aviso texto={r.error} />
        <div className="rc-indicadores">
          <div className="rc-ind"><span>Ventas concretadas</span><b>{num(d?.ventas.facturas ?? 0)}</b><small>{rd(d?.ventas.total ?? 0)}</small>{d && <Cambio ahora={Number(d.ventas.total)} antes={Number(d.anterior.ventas.total)} />}</div>
          <div className="rc-ind"><span>Cotizaciones</span><b>{num(d?.cotizaciones.hechas ?? 0)}</b><small>{rd(d?.cotizaciones.total ?? 0)}</small>{d && <Cambio ahora={d.cotizaciones.hechas} antes={d.anterior.cotizaciones.hechas} />}</div>
          <div className="rc-ind"><span>Solicitudes de crédito</span><b>{num(d?.solicitudes.recibidas ?? 0)}</b><small>{num(d?.solicitudes.pendientes ?? 0)} por evaluar</small>{d && <Cambio ahora={d.solicitudes.recibidas} antes={d.anterior.solicitudes.recibidas} />}</div>
          <div className="rc-ind"><span>Créditos aprobados</span><b>{num(d?.solicitudes.aprobadas ?? 0)}</b><small>{d && d.solicitudes.recibidas ? `${Math.round((d.solicitudes.aprobadas / d.solicitudes.recibidas) * 100)} % de las solicitudes` : "—"}</small>{d && <Cambio ahora={d.solicitudes.aprobadas} antes={d.anterior.solicitudes.aprobadas} />}</div>
          <div className="rc-ind"><span>Contratos nuevos</span><b>{num(d?.contratos.nuevos ?? 0)}</b><small>{rd(d?.contratos.financiado ?? 0)} financiado</small>{d && <Cambio ahora={d.contratos.nuevos} antes={d.anterior.contratos.nuevos} />}</div>
        </div>
        {d && (
          <div className="rc-embudos">
            <Embudo titulo="Cotizaciones" pasos={[["Cotizaciones hechas", d.cotizaciones.hechas], ["Convertidas en venta", d.cotizaciones.convertidas]]}
              pie={`${rd(d.cotizaciones.totalConvertido)} de ${rd(d.cotizaciones.total)} cotizado`} />
            <Embudo titulo="Crédito" pasos={[["Solicitudes", d.solicitudes.recibidas], ["Aprobadas", d.solicitudes.aprobadas], ["Contratos firmados", d.contratos.nuevos]]}
              pie={`${num(d.solicitudes.rechazadas)} rechazadas · ${num(d.solicitudes.enRevision)} en revisión · ${num(d.solicitudes.pendientes)} por evaluar`} />
          </div>
        )}
      </>)}
      {verComparador && <Comparador />}
      {!verReportes && !verComparador && <Aviso texto="Su usuario no tiene permiso para ver esta pantalla." />}
    </>
  );
}

function Embudo({ titulo, pasos, pie }: { titulo: string; pasos: [string, number][]; pie: string }) {
  const max = Math.max(1, pasos[0]![1]);
  return (
    <section className="tarjeta rc-embudo">
      <h2>Embudo: {titulo}</h2>
      {pasos.map(([t, n], i) => (
        <div key={t} className="rc-paso">
          <div className="rc-barra-fondo"><div className="rc-barra" style={{ width: `${Math.max(6, (n / max) * 100)}%`, opacity: 1 - i * 0.18 }}><b>{num(n)}</b></div></div>
          <span>{t}</span><small>{i === 0 ? "100 %" : `${Math.round((n / max) * 100)} %`}</small>
        </div>
      ))}
      <p className="suave pequeno">{pie}</p>
    </section>
  );
}

function Comparador() {
  const cat = useCatalogo();
  const tiendas = cat.sucursales.filter((s) => s.tipo !== "ALMACEN");
  const [sucursal, setSucursal] = useState(tiendas[0]?.id ?? "");
  const [q, setQ] = useState("");
  const [buscar, setBuscar] = useState("");
  useEffect(() => { const t = setTimeout(() => setBuscar(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const datos = useDatos<{ productos: ProductoComparar[]; planes: Plan[] }>(sucursal ? `/central/ventas/comparador?sucursalId=${sucursal}${buscar.length >= 2 ? `&q=${encodeURIComponent(buscar)}` : ""}` : null, [sucursal, buscar]);
  const productos = datos.datos?.productos ?? [];
  const planes = datos.datos?.planes ?? [];
  const [elegido, setElegido] = useState<ProductoComparar | null>(null);
  const [precioLibre, setPrecioLibre] = useState("");
  const [inicialPct, setInicialPct] = useState("20");
  const [planSel, setPlanSel] = useState<string | null>(null);
  const precio = elegido ? Number(elegido.precio) : Number(precioLibre) || 0;
  const sim = planes.map((p) => ({ p, s: simularPlan(precio, Number(inicialPct) || 0, p) }));
  const largo = planes.length ? planes[planes.length - 1]! : null; // el plan más largo da la cuota más baja
  const sel = sim.find((x) => x.p.id === planSel) ?? sim[Math.floor(sim.length / 2)];

  return (
    <div className="rc-comparar">
      <section className="tarjeta rc-catalogo">
        <div className="rc-cat-cab">
          <h2>Catálogo</h2>
          {tiendas.length > 1 && <label className="campo"><span>Sucursal</span><select value={sucursal} onChange={(e) => setSucursal(e.target.value)}>{tiendas.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>}
          <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar producto</span><input type="search" value={q} placeholder="Nombre o código" onChange={(e) => setQ(e.target.value)} /></label>
        </div>
        <Aviso texto={datos.error} />
        <div style={{ overflowX: "auto" }}>
          <table className="tabla">
            <thead><tr><th>Producto</th><th className="der">Contado</th><th className="der">Cuota desde</th><th className="der">Existencia</th><th /></tr></thead>
            <tbody>
              {productos.length === 0 && <tr><td colSpan={5} className="suave">{datos.cargando ? "Cargando…" : "Ningún producto con precio coincide."}</td></tr>}
              {productos.map((p) => {
                const s = largo ? simularPlan(Number(p.precio), Number(inicialPct) || 0, largo) : null;
                return (
                  <tr key={p.presentacionId} className={elegido?.presentacionId === p.presentacionId ? "rc-fila-sel" : ""}>
                    <td><b>{p.nombre}</b><div className="suave pequeno">{p.sku}</div></td>
                    <td className="der">{rd(p.precio)}</td>
                    <td className="der">{s && largo ? <><b>{rd(s.cuota)}</b><div className="suave pequeno">{largo.cuotas} {FREC[largo.frecuencia]?.[0] ?? "cuotas"}</div></> : "—"}</td>
                    <td className="der">{Number(p.existencia) > 0 ? num(p.existencia) : <span className="texto-alerta">Agotado</span>}</td>
                    <td className="der"><button className="boton chico primario" onClick={() => { setElegido(p); setPrecioLibre(""); }}>Comparar</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section className="tarjeta rc-simulador">
        <div className="rc-sim-cab">
          <h2>Comparador de financiamiento</h2>
          <p>{elegido ? elegido.nombre : "Elija un producto o escriba un precio"}</p>
        </div>
        <div className="rc-sim-datos">
          {!elegido && <label className="campo"><span>Precio de contado (RD$)</span><input inputMode="decimal" value={precioLibre} onChange={(e) => setPrecioLibre(e.target.value.replace(/[^\d.]/g, ""))} /></label>}
          {elegido && <div className="rc-dato"><span>Precio de contado</span><b>{rd(precio)}</b><button className="enlace pequeno" onClick={() => setElegido(null)}>Cambiar</button></div>}
          <label className="campo"><span>Inicial que ofrece (%)</span><input inputMode="numeric" value={inicialPct} onChange={(e) => setInicialPct(e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
        </div>
        {precio > 0 && planes.length > 0 ? (
          <div role="radiogroup" aria-label="Planes de financiamiento" className="rc-planes">
            {sim.map(({ p, s }) => {
              const activo = sel?.p.id === p.id;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={activo} className={"rc-plan" + (activo ? " activo" : "") + (s.aplica ? "" : " no-aplica")} onClick={() => setPlanSel(p.id)}>
                  <span className="rc-radio" aria-hidden="true" />
                  <span className="rc-plan-nombre"><b>{p.nombre}</b><small>{p.cuotas} cuotas {FREC[p.frecuencia]?.[1] ?? ""}es · interés {Number(p.interesPct)} %</small></span>
                  <span className="rc-plan-num"><small>Cuota</small><b>{rd(s.cuota)}</b></span>
                  <span className="rc-plan-num"><small>Total con inicial</small><b>{rd(s.totalConInicial)}</b></span>
                </button>
              );
            })}
          </div>
        ) : <p className="suave" style={{ padding: "0 16px" }}>{planes.length ? "Elija un producto del catálogo o escriba un precio." : "No hay planes de financiamiento activos."}</p>}
        {sel && precio > 0 && (
          <div className="rc-detalle">
            <div><span>Inicial</span><b>{rd(sel.s.inicial)}</b></div>
            <div><span>A financiar</span><b>{rd(sel.s.financiado)}</b></div>
            <div><span>Interés</span><b>{rd(sel.s.interes)}</b></div>
            <div><span>Paga de más</span><b>{rd(sel.s.totalConInicial - precio)}</b></div>
            {!sel.s.aplica && <p className="texto-alerta pequeno" style={{ gridColumn: "1 / -1", margin: 0 }}>Este plan pide financiar al menos {rd(sel.p.montoMinimo)}.</p>}
          </div>
        )}
        <div className="rc-sim-pie">
          <a className="boton" href="#cotizaciones">Generar cotización</a>
          <a className="boton primario" href="#vender">Registrar venta</a>
        </div>
      </section>
    </div>
  );
}

import { useState } from "react";
import { hoy, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Contabilidad › Balanza de comprobación, Estado de resultados y Balance general. Salen de los asientos (los manuales y los
 * automáticos); se pueden ver hasta el nivel de cuentas que se quiera e imprimir.
 */
interface Fila { id: string; codigo: string; nombre: string; tipo: string; naturaleza: string; nivel: number; detalle: boolean; saldoAntes: string; debe: string; haber: string; saldo: string; movimiento: string }
const fecha = (f: string) => f.split("-").reverse().join("/");
const monto = (v: string | number) => rd(v);
const pct = (v: string, base: string) => (Number(base) ? `${((Number(v) / Number(base)) * 100).toFixed(1)} %` : "");

function Nivel({ valor, max, onCambio }: { valor: number; max: number; onCambio: (n: number) => void }) {
  return (
    <label className="campo"><span>Nivel de detalle</span>
      <select value={valor} onChange={(e) => onCambio(Number(e.target.value))}>
        {Array.from({ length: Math.max(1, max) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n === max ? `Todas (nivel ${n})` : `Hasta el nivel ${n}`}</option>)}
      </select></label>
  );
}
const nombre = (f: Fila) => <span style={{ paddingLeft: (f.nivel - 1) * 16, fontWeight: f.detalle ? 400 : 700 }}><span className="suave">{f.codigo}</span> {f.nombre}</span>;
const nivelMax = (fs?: Fila[]) => Math.max(1, ...(fs ?? []).map((f) => f.nivel));

function Periodo({ desde, hasta, setDesde, setHasta }: { desde: string; hasta: string; setDesde: (v: string) => void; setHasta: (v: string) => void }) {
  const y = hoy().slice(0, 4);
  const rapido = (d: string, h: string) => { setDesde(d); setHasta(h); };
  return (
    <>
      <label className="campo"><span>Desde</span><input type="date" value={desde} max={hasta} onChange={(e) => e.target.value && setDesde(e.target.value)} /></label>
      <label className="campo"><span>Hasta</span><input type="date" value={hasta} min={desde} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
      <div className="fila-acciones">
        <button className="boton chico" onClick={() => rapido(hoy().slice(0, 8) + "01", hoy())}>Este mes</button>
        <button className="boton chico" onClick={() => rapido(`${y}-01-01`, hoy())}>Este año</button>
        <button className="boton chico" onClick={() => rapido(`${Number(y) - 1}-01-01`, `${Number(y) - 1}-12-31`)}>Año pasado</button>
      </div>
    </>
  );
}
const SinCatalogo = () => <div className="tarjeta"><p>Todavía no hay asientos. Cargue el <a href="#catalogo-cuentas">catálogo de cuentas</a> y ponga la fecha de inicio en <a href="#asientos-automaticos">Asientos automáticos</a>.</p></div>;

export function Balanza() {
  const [desde, setDesde] = useState(hoy().slice(0, 5) + "01-01");
  const [hasta, setHasta] = useState(hoy());
  const [nivel, setNivel] = useState(99);
  const d = useDatos<{ desde: string; hasta: string; cuentas: Fila[]; totales: { debe: string; haber: string; saldoDeudor: string; saldoAcreedor: string } }>(
    `/central/contabilidad/balanza?desde=${desde}&hasta=${hasta}`, [desde, hasta]);
  const max = nivelMax(d.datos?.cuentas);
  const filas = (d.datos?.cuentas ?? []).filter((f) => f.nivel <= Math.min(nivel, max));
  const cuadra = d.datos && d.datos.totales.debe === d.datos.totales.haber;
  return (
    <>
      <Encabezado titulo="Balanza de comprobación" descripcion="El saldo anterior, el debe, el haber y el saldo final de cada cuenta en el período."><button className="boton" onClick={() => window.print()}>Imprimir</button></Encabezado>
      <Aviso texto={d.error} />
      <div className="panel cab-compra no-imprimir"><Periodo desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} /><Nivel valor={Math.min(nivel, max)} max={max} onCambio={setNivel} /></div>
      {d.datos && !d.datos.cuentas.length && <SinCatalogo />}
      {d.datos && d.datos.cuentas.length > 0 && (
        <section className="tarjeta">
          <p className="suave pequeno" style={{ marginTop: 0 }}>Del {fecha(d.datos.desde)} al {fecha(d.datos.hasta)} · {cuadra ? "cuadra: el debe es igual al haber" : "¡no cuadra!"}</p>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Cuenta</th><th className="der">Saldo anterior</th><th className="der">Debe</th><th className="der">Haber</th><th className="der">Saldo final</th></tr></thead>
              <tbody>{filas.map((f) => (
                <tr key={f.id}><td>{nombre(f)}</td><td className="der">{monto(f.saldoAntes)}</td><td className="der">{monto(f.debe)}</td><td className="der">{monto(f.haber)}</td><td className="der"><b>{monto(f.saldo)}</b></td></tr>
              ))}</tbody>
              <tfoot><tr><td><b>Totales (cuentas de detalle)</b></td><td /><td className="der"><b>{monto(d.datos.totales.debe)}</b></td><td className="der"><b>{monto(d.datos.totales.haber)}</b></td>
                <td className="der pequeno">Deudor {monto(d.datos.totales.saldoDeudor)}<br />Acreedor {monto(d.datos.totales.saldoAcreedor)}</td></tr></tfoot>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

export function EstadoResultados() {
  const [desde, setDesde] = useState(hoy().slice(0, 5) + "01-01");
  const [hasta, setHasta] = useState(hoy());
  const [nivel, setNivel] = useState(99);
  const d = useDatos<{ desde: string; hasta: string; cuentas: Fila[]; ingresos: string; costos: string; utilidadBruta: string; gastos: string; utilidad: string }>(
    `/central/contabilidad/resultados?desde=${desde}&hasta=${hasta}`, [desde, hasta]);
  const max = nivelMax(d.datos?.cuentas);
  const r = d.datos;
  const seccion = (tipo: string, titulo: string, total: string) => {
    const fs = (r?.cuentas ?? []).filter((f) => f.tipo === tipo && f.nivel > 1 && f.nivel <= Math.min(nivel, max));
    return (
      <>
        <tr><td colSpan={3}><b>{titulo}</b></td></tr>
        {fs.map((f) => <tr key={f.id}><td>{nombre(f)}</td><td className="der">{monto(f.movimiento)}</td><td className="der suave pequeno">{pct(f.movimiento, r!.ingresos)}</td></tr>)}
        <tr><td><b>Total {titulo.toLowerCase()}</b></td><td className="der"><b>{monto(total)}</b></td><td className="der suave pequeno">{pct(total, r!.ingresos)}</td></tr>
      </>
    );
  };
  return (
    <>
      <Encabezado titulo="Estado de resultados" descripcion="Lo que se ganó en el período: ingresos menos costos y gastos."><button className="boton" onClick={() => window.print()}>Imprimir</button></Encabezado>
      <Aviso texto={d.error} />
      <div className="panel cab-compra no-imprimir"><Periodo desde={desde} hasta={hasta} setDesde={setDesde} setHasta={setHasta} /><Nivel valor={Math.min(nivel, max)} max={max} onCambio={setNivel} /></div>
      {r && !r.cuentas.length && <SinCatalogo />}
      {r && r.cuentas.length > 0 && (
        <section className="tarjeta">
          <p className="suave pequeno" style={{ marginTop: 0 }}>Del {fecha(r.desde)} al {fecha(r.hasta)}</p>
          <div className="bc-resumen">
            <div><span>Ingresos</span><b>{monto(r.ingresos)}</b></div>
            <div><span>Utilidad bruta</span><b>{monto(r.utilidadBruta)}</b></div>
            <div><span>Gastos</span><b>{monto(r.gastos)}</b></div>
            <div className={Number(r.utilidad) >= 0 ? "entra" : "sale"}><span>{Number(r.utilidad) >= 0 ? "Utilidad" : "Pérdida"} del período</span><b>{monto(r.utilidad)}</b></div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Cuenta</th><th className="der">Monto</th><th className="der">% de los ingresos</th></tr></thead>
              <tbody>
                {seccion("INGRESO", "Ingresos", r.ingresos)}
                {seccion("COSTO", "Costos", r.costos)}
                <tr><td><b>Utilidad bruta</b></td><td className="der"><b>{monto(r.utilidadBruta)}</b></td><td className="der suave pequeno">{pct(r.utilidadBruta, r.ingresos)}</td></tr>
                {seccion("GASTO", "Gastos", r.gastos)}
                <tr><td><b>{Number(r.utilidad) >= 0 ? "Utilidad" : "Pérdida"} del período</b></td><td className="der"><b>{monto(r.utilidad)}</b></td><td className="der suave pequeno">{pct(r.utilidad, r.ingresos)}</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

export function BalanceGeneral() {
  const [hasta, setHasta] = useState(hoy());
  const [nivel, setNivel] = useState(99);
  const d = useDatos<{ hasta: string; cuentas: Fila[]; activos: string; pasivos: string; capital: string; resultadoAnterior: string; resultadoDelAnio: string; pasivoYCapital: string; cuadra: boolean }>(
    `/central/contabilidad/balance?hasta=${hasta}`, [hasta]);
  const max = nivelMax(d.datos?.cuentas);
  const b = d.datos;
  const filasDe = (tipo: string) => (b?.cuentas ?? []).filter((f) => f.tipo === tipo && f.nivel > 1 && f.nivel <= Math.min(nivel, max));
  const lineas = (tipo: string) => filasDe(tipo).map((f) => <tr key={f.id}><td>{nombre(f)}</td><td className="der">{monto(f.saldo)}</td></tr>);
  return (
    <>
      <Encabezado titulo="Balance general" descripcion="Lo que la empresa tiene (activos), lo que debe (pasivos) y lo que es de los dueños (capital) a una fecha."><button className="boton" onClick={() => window.print()}>Imprimir</button></Encabezado>
      <Aviso texto={d.error} />
      <div className="panel cab-compra no-imprimir">
        <label className="campo"><span>Al</span><input type="date" value={hasta} onChange={(e) => e.target.value && setHasta(e.target.value)} /></label>
        <Nivel valor={Math.min(nivel, max)} max={max} onCambio={setNivel} />
      </div>
      {b && !b.cuentas.length && <SinCatalogo />}
      {b && b.cuentas.length > 0 && (
        <section className="tarjeta">
          <p className="suave pequeno" style={{ marginTop: 0 }}>Al {fecha(b.hasta)} · {b.cuadra ? "cuadra: activos = pasivos + capital" : "¡no cuadra!"}</p>
          <div className="bc-resumen">
            <div><span>Activos</span><b>{monto(b.activos)}</b></div>
            <div><span>Pasivos</span><b>{monto(b.pasivos)}</b></div>
            <div><span>Capital (con el resultado)</span><b>{monto(Number(b.pasivoYCapital) - Number(b.pasivos))}</b></div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
            <table className="tabla">
              <thead><tr><th>Activos</th><th /></tr></thead>
              <tbody>{lineas("ACTIVO")}</tbody>
              <tfoot><tr><td><b>Total activos</b></td><td className="der"><b>{monto(b.activos)}</b></td></tr></tfoot>
            </table>
            <table className="tabla">
              <thead><tr><th>Pasivos y capital</th><th /></tr></thead>
              <tbody>
                {lineas("PASIVO")}
                <tr><td><b>Total pasivos</b></td><td className="der"><b>{monto(b.pasivos)}</b></td></tr>
                {lineas("CAPITAL")}
                {Number(b.resultadoAnterior) !== 0 && <tr><td>Resultado de años anteriores (sin cerrar)</td><td className="der">{monto(b.resultadoAnterior)}</td></tr>}
                <tr><td>Resultado del año {b.hasta.slice(0, 4)}</td><td className="der">{monto(b.resultadoDelAnio)}</td></tr>
                <tr><td><b>Total capital</b></td><td className="der"><b>{monto(Number(b.pasivoYCapital) - Number(b.pasivos))}</b></td></tr>
              </tbody>
              <tfoot><tr><td><b>Total pasivos y capital</b></td><td className="der"><b>{monto(b.pasivoYCapital)}</b></td></tr></tfoot>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

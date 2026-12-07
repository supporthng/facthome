import { useState } from "react";
import { hoy, num, rd } from "../api";
import { Aviso, Encabezado, SelectorSucursal, useDatos } from "../ui";

/**
 * Ventas por vendedor: cuánto vendió cada uno de contado, a crédito y con contrato (menos lo devuelto), los contratos que originó,
 * cómo está hoy esa cartera (al día o atrasada) y la comisión que generó. Sirve para ver quién vende bien y quién vende a quien no paga.
 */
interface Fila {
  vendedorId: string; vendedor: string; facturas: number; contado: string; credito: string; contrato: string; devuelto: string; neto: string; pctFinanciado: number;
  contratosNuevos: number; financiadoNuevo: string;
  cartera: { activos: number; alDia: number; atrasados: number; mas30: number; recuperados: number; vencido: string; pendiente: string; pctAtrasados: number };
  comision: string; comisionPorPagar: string;
}
const primeroDeMes = () => hoy().slice(0, 8) + "01";

export function VentasVendedor() {
  const [desde, setDesde] = useState(primeroDeMes());
  const [hasta, setHasta] = useState(hoy());
  const [sucursalId, setSucursalId] = useState("");
  const q = new URLSearchParams({ desde, hasta, ...(sucursalId ? { sucursalId } : {}) }).toString();
  const r = useDatos<{ hoy: string; vendedores: Fila[] }>(desde && hasta ? `/central/estadisticas/vendedores?${q}` : null, [q]);
  const filas = r.datos?.vendedores ?? [];
  const suma = (f: (x: Fila) => number) => filas.reduce((a, x) => a + f(x), 0);
  const t = {
    contado: suma((x) => Number(x.contado)), credito: suma((x) => Number(x.credito)), contrato: suma((x) => Number(x.contrato)), devuelto: suma((x) => Number(x.devuelto)),
    neto: suma((x) => Number(x.neto)), facturas: suma((x) => x.facturas), nuevos: suma((x) => x.contratosNuevos), financiado: suma((x) => Number(x.financiadoNuevo)),
    activos: suma((x) => x.cartera.activos), atrasados: suma((x) => x.cartera.atrasados), mas30: suma((x) => x.cartera.mas30), vencido: suma((x) => Number(x.cartera.vencido)),
    comision: suma((x) => Number(x.comision)),
  };
  // Alerta: vendedor con al menos 3 contratos activos y más de un tercio atrasados
  const alerta = (x: Fila) => x.cartera.activos >= 3 && x.cartera.pctAtrasados > 33;

  return (
    <>
      <Encabezado titulo="Ventas por vendedor" descripcion="Contado, crédito y contratos de cada vendedor, cómo está hoy la cartera que originó y la comisión que generó." />
      <div className="panel cab-compra no-imprimir" style={{ flexWrap: "wrap" }}>
        <label className="campo"><span>Desde</span><input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></label>
        <label className="campo"><span>Hasta</span><input type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} /></label>
        <label className="campo"><span>Sucursal</span><SelectorSucursal valor={sucursalId} onCambio={setSucursalId} todas /></label>
        <button className="boton" onClick={() => window.print()}>Imprimir</button>
      </div>
      <Aviso texto={r.error} />

      <h3 style={{ margin: "12px 0 6px" }}>Lo vendido en el período</h3>
      <div className="tarjeta" style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Vendedor</th><th className="der">Facturas</th><th className="der">Contado</th><th className="der">Crédito</th><th className="der">Con contrato</th>
            <th className="der">Devuelto</th><th className="der">Neto</th><th className="der">% financiado</th><th className="der">Contratos nuevos</th><th className="der">Capital financiado</th></tr></thead>
          <tbody>
            {!filas.length && <tr><td colSpan={10} className="suave">{r.datos ? "No hay ventas en ese período." : "Cargando…"}</td></tr>}
            {filas.map((x) => (
              <tr key={x.vendedorId}>
                <td><b>{x.vendedor}</b></td>
                <td className="der">{num(x.facturas)}</td>
                <td className="der">{rd(x.contado)}</td>
                <td className="der">{rd(x.credito)}</td>
                <td className="der">{rd(x.contrato)}</td>
                <td className="der">{Number(x.devuelto) > 0 ? `−${rd(x.devuelto)}` : "—"}</td>
                <td className="der"><b>{rd(x.neto)}</b></td>
                <td className="der">{num(x.pctFinanciado, 1)}%</td>
                <td className="der">{num(x.contratosNuevos)}</td>
                <td className="der">{rd(x.financiadoNuevo)}</td>
              </tr>
            ))}
          </tbody>
          {filas.length > 1 && (
            <tfoot><tr><th>Total</th><th className="der">{num(t.facturas)}</th><th className="der">{rd(t.contado)}</th><th className="der">{rd(t.credito)}</th><th className="der">{rd(t.contrato)}</th>
              <th className="der">{t.devuelto > 0 ? `−${rd(t.devuelto)}` : "—"}</th><th className="der">{rd(t.neto)}</th>
              <th className="der">{num(t.contado + t.credito + t.contrato > 0 ? (t.contrato / (t.contado + t.credito + t.contrato)) * 100 : 0, 1)}%</th>
              <th className="der">{num(t.nuevos)}</th><th className="der">{rd(t.financiado)}</th></tr></tfoot>
          )}
        </table>
      </div>

      <h3 style={{ margin: "16px 0 6px" }}>Su cartera de contratos hoy</h3>
      <p className="suave pequeno" style={{ marginTop: 0 }}>Todos los contratos activos que originó cada vendedor (no solo los del período). Un contrato es del vendedor que vendió la mayor parte de sus facturas.</p>
      <div className="tarjeta" style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Vendedor</th><th className="der">Activos</th><th className="der">Al día</th><th className="der">Atrasados</th><th className="der">Más de 30 días</th>
            <th className="der">% atrasados</th><th className="der" title="Contratos que terminaron con la mercancía recuperada (desde siempre)">Recuperados</th><th className="der">Vencido</th><th className="der">Lo que deben</th><th className="der">Comisión del período</th><th className="der">Comisión por pagar</th></tr></thead>
          <tbody>
            {!filas.length && <tr><td colSpan={11} className="suave">{r.datos ? "Sin datos." : "Cargando…"}</td></tr>}
            {filas.map((x) => (
              <tr key={x.vendedorId}>
                <td><b>{x.vendedor}</b>{alerta(x) && <span className="pastilla" style={{ marginLeft: 6 }} title="Más de un tercio de sus contratos activos están atrasados">Revisar</span>}</td>
                <td className="der">{num(x.cartera.activos)}</td>
                <td className="der">{num(x.cartera.alDia)}</td>
                <td className={"der" + (x.cartera.atrasados ? " texto-alerta" : "")}>{num(x.cartera.atrasados)}</td>
                <td className={"der" + (x.cartera.mas30 ? " texto-alerta" : "")}>{num(x.cartera.mas30)}</td>
                <td className="der">{x.cartera.activos ? `${num(x.cartera.pctAtrasados, 1)}%` : "—"}</td>
                <td className={"der" + (x.cartera.recuperados ? " texto-alerta" : "")}>{num(x.cartera.recuperados)}</td>
                <td className="der">{rd(x.cartera.vencido)}</td>
                <td className="der">{rd(x.cartera.pendiente)}</td>
                <td className="der">{rd(x.comision)}</td>
                <td className="der">{rd(x.comisionPorPagar)}</td>
              </tr>
            ))}
          </tbody>
          {filas.length > 1 && (
            <tfoot><tr><th>Total</th><th className="der">{num(t.activos)}</th><th className="der">{num(t.activos - t.atrasados)}</th><th className="der">{num(t.atrasados)}</th><th className="der">{num(t.mas30)}</th>
              <th className="der">{t.activos ? `${num((t.atrasados / t.activos) * 100, 1)}%` : "—"}</th><th className="der">{num(suma((x) => x.cartera.recuperados))}</th><th className="der">{rd(t.vencido)}</th>
              <th className="der">{rd(suma((x) => Number(x.cartera.pendiente)))}</th><th className="der">{rd(t.comision)}</th><th className="der">{rd(suma((x) => Number(x.comisionPorPagar)))}</th></tr></tfoot>
          )}
        </table>
      </div>
      <p className="suave pequeno">Cada línea de la factura cuenta para su vendedor; sin vendedor, para quien armó la venta o, si se facturó directo, para quien la facturó.
        Lo devuelto y lo anulado se resta en la fecha de la nota de crédito.</p>
    </>
  );
}

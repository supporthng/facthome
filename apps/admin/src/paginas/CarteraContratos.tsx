import { useState } from "react";
import { num, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";
import { enlaceWhatsApp, textoRecordatorio } from "@facthome/compartido";

/**
 * Cartera de contratos de financiamiento: cuánto deben los contratos activos, cuánto está al día y cuánto atrasado,
 * lo que se espera cobrar por semana y por mes, el movimiento del último mes y la lista de contratos con su atraso.
 */
type Tramo = "alDia" | "d30" | "d60" | "d90" | "dMas";
interface Contrato {
  id: string; clienteId: string; contrato: string; plan: string; cliente: string; telefono: string | null; factura: string | null; inicio: string;
  total: string; pagado: string; pendiente: string; cuotasVencidas: number; vencido: string; diasAtraso: number; moraPorCobrar: string;
  proxima: { vence: string; monto: string } | null;
}
interface Datos {
  hoy: string; empresa: string;
  resumen: { contratos: number; pendiente: string; moraPorCobrar: string; vencido: string; tramos: Record<Tramo, { monto: string; contratos: number }> };
  semanas: { desde: string; hasta: string; monto: string; cuotas: number }[];
  meses: { mes: string; monto: string; cuotas: number }[];
  masAdelante: string;
  ultimos30: Partial<Record<"NUEVO" | "PAGADO" | "REFINANCIADO" | "CANCELADO" | "RECUPERADO", { contratos: number; monto: string }>>;
  contratos: Contrato[];
}
const TRAMOS: [Tramo, string][] = [["alDia", "Al día"], ["d30", "1 a 30 días"], ["d60", "31 a 60 días"], ["d90", "61 a 90 días"], ["dMas", "Más de 90 días"]];
const dia = (f: string) => new Date(f + "T12:00:00").toLocaleDateString("es-DO", { day: "numeric", month: "short" });
const mes = (m: string) => new Date(m + "-15T12:00:00").toLocaleDateString("es-DO", { month: "long", year: "numeric" });

export function CarteraContratos() {
  const d = useDatos<Datos>("/central/cxc/cartera-contratos");
  const [ver, setVer] = useState<"semanas" | "meses">("semanas");
  const [filtro, setFiltro] = useState<"todos" | "atrasados" | "semana">("todos");
  const [buscar, setBuscar] = useState("");
  const r = d.datos?.resumen;
  const pend = Number(r?.pendiente ?? 0);
  const finSemana = d.datos ? new Date(Date.parse(d.datos.hoy + "T12:00:00Z") + 7 * 86400000).toISOString().slice(0, 10) : "";
  const filas = (d.datos?.contratos ?? []).filter((c) => (filtro === "todos" || (filtro === "atrasados" ? c.diasAtraso > 0 : !!c.proxima && c.proxima.vence <= finSemana))
    && (!buscar.trim() || `${c.cliente} ${c.contrato} ${c.factura ?? ""} ${c.telefono ?? ""}`.toLowerCase().includes(buscar.trim().toLowerCase())));
  const proy = ver === "semanas"
    ? (d.datos?.semanas ?? []).map((s, i) => ({ k: s.desde, n: i === 0 ? `Esta semana (hasta ${dia(s.hasta)})` : `${dia(s.desde)} al ${dia(s.hasta)}`, monto: s.monto, cuotas: s.cuotas }))
    : (d.datos?.meses ?? []).map((m) => ({ k: m.mes, n: mes(m.mes), monto: m.monto, cuotas: m.cuotas }));
  const maxProy = Math.max(1, ...proy.map((p) => Number(p.monto)));
  const u = d.datos?.ultimos30 ?? {};
  return (
    <>
      <style>{`@media print{.no-imprimir{display:none!important}}`}</style>
      <Encabezado titulo="Cartera de contratos" descripcion="Lo que deben los contratos de financiamiento, cuánto está atrasado y lo que se espera cobrar.">
        <button className="boton no-imprimir" onClick={() => window.print()}>Imprimir</button>
      </Encabezado>
      <Aviso texto={d.error} />
      {r && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 12 }}>
            <div className="tarjeta"><span className="suave">Contratos activos</span><div style={{ fontSize: 26 }}><b>{num(r.contratos)}</b></div></div>
            <div className="tarjeta"><span className="suave">Deben en total</span><div style={{ fontSize: 26 }}><b>{rd(r.pendiente)}</b></div></div>
            <div className="tarjeta"><span className="suave">Cuotas vencidas sin pagar</span><div style={{ fontSize: 26 }} className={Number(r.vencido) > 0 ? "texto-alerta" : undefined}><b>{rd(r.vencido)}</b></div></div>
            <div className="tarjeta"><span className="suave">Mora por cobrar</span><div style={{ fontSize: 26 }}><b>{rd(r.moraPorCobrar)}</b></div></div>
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "flex-start", marginBottom: 12 }}>
            <div className="tarjeta" style={{ flex: "1 1 340px" }}>
              <h3 style={{ marginTop: 0 }}>Por atraso</h3>
              <table className="tabla">
                <thead><tr><th>Atraso</th><th className="der">Contratos</th><th className="der">Deben</th><th className="der">% de la cartera</th></tr></thead>
                <tbody>{TRAMOS.map(([k, n]) => (
                  <tr key={k}><td className={k === "d90" || k === "dMas" ? "texto-alerta" : undefined}>{n}</td><td className="der">{num(r.tramos[k].contratos)}</td>
                    <td className="der">{rd(r.tramos[k].monto)}</td><td className="der">{pend ? `${num((Number(r.tramos[k].monto) / pend) * 100, 1)} %` : "—"}</td></tr>
                ))}</tbody>
              </table>
              <p className="suave pequeno" style={{ marginBottom: 0 }}>Cada contrato cuenta por su cuota vencida más vieja.</p>
            </div>
            <div className="tarjeta" style={{ flex: "1 1 380px" }}>
              <div className="fila-acciones" style={{ marginTop: 0 }}>
                <h3 style={{ margin: 0, marginRight: "auto" }}>Lo que se espera cobrar</h3>
                <button className={"boton chico" + (ver === "semanas" ? " primario" : "")} onClick={() => setVer("semanas")}>Por semana</button>
                <button className={"boton chico" + (ver === "meses" ? " primario" : "")} onClick={() => setVer("meses")}>Por mes</button>
              </div>
              <table className="tabla">
                <tbody>{proy.map((p) => (
                  <tr key={p.k}><td style={{ whiteSpace: "nowrap" }}>{p.n}</td>
                    <td style={{ width: "40%" }}><div style={{ height: 10, borderRadius: 5, background: "#E9A23B", width: `${(Number(p.monto) / maxProy) * 100}%` }} /></td>
                    <td className="der">{rd(p.monto)}</td><td className="der suave">{num(p.cuotas)} cuotas</td></tr>
                ))}</tbody>
              </table>
              <p className="suave pequeno" style={{ marginBottom: 0 }}>Solo las cuotas que vencen desde hoy; lo vencido va aparte ({rd(r.vencido)}).{ver === "meses" && Number(d.datos!.masAdelante) > 0 ? ` Después de estos 6 meses: ${rd(d.datos!.masAdelante)}.` : ""}</p>
            </div>
          </div>
          <div className="tarjeta" style={{ marginBottom: 12 }}>
            <b>Últimos 30 días:</b>{" "}
            {num(u.NUEVO?.contratos ?? 0)} contratos nuevos ({rd(u.NUEVO?.monto ?? "0")}) · {num(u.PAGADO?.contratos ?? 0)} pagados · {num(u.REFINANCIADO?.contratos ?? 0)} refinanciados · {num(u.RECUPERADO?.contratos ?? 0)} con mercancía recuperada · {num(u.CANCELADO?.contratos ?? 0)} cancelados
          </div>
        </>
      )}
      <div className="panel cab-compra no-imprimir">
        <label className="campo"><span>Mostrar</span>
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}><option value="todos">Todos los contratos</option><option value="atrasados">Solo atrasados</option><option value="semana">Cuota en los próximos 7 días</option></select></label>
        <label className="campo"><span>Buscar</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Cliente, contrato, factura o teléfono" /></label>
      </div>
      <div className="tarjeta" style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Contrato</th><th>Cliente</th><th>Teléfono</th><th className="der">Total</th><th className="der">Pagado</th><th className="der">Debe</th><th className="der">Vencido</th><th className="der">Días</th><th className="der">Mora</th><th>Próxima cuota</th><th className="no-imprimir" /></tr></thead>
          <tbody>
            {filas.length === 0 && <tr><td colSpan={11} className="suave">{d.cargando ? "Cargando…" : "No hay contratos con ese filtro."}</td></tr>}
            {filas.map((c) => (
              <tr key={c.id}>
                <td><b>{c.contrato}</b><div className="suave pequeno">{c.plan}{c.factura ? ` · ${c.factura}` : ""}</div></td>
                <td>{c.cliente}</td>
                <td>{c.telefono ?? <span className="suave">—</span>}</td>
                <td className="der">{rd(c.total)}</td>
                <td className="der">{rd(c.pagado)}</td>
                <td className="der"><b>{rd(c.pendiente)}</b></td>
                <td className="der">{Number(c.vencido) > 0 ? <b className="texto-alerta">{rd(c.vencido)}</b> : <span className="suave">—</span>}</td>
                <td className="der">{c.diasAtraso > 0 ? <span className={c.diasAtraso > 60 ? "texto-alerta" : undefined}>{num(c.diasAtraso)}</span> : <span className="suave">—</span>}</td>
                <td className="der">{Number(c.moraPorCobrar) > 0 ? rd(c.moraPorCobrar) : <span className="suave">—</span>}</td>
                <td>{c.proxima ? `${dia(c.proxima.vence)} · ${rd(c.proxima.monto)}` : <span className="suave">—</span>}</td>
                <td className="no-imprimir">{(() => {
                  const wa = enlaceWhatsApp(c.telefono, textoRecordatorio({ empresa: d.datos!.empresa, cliente: c.cliente, contrato: c.contrato, vencido: c.vencido,
                    cuotasVencidas: c.cuotasVencidas, diasAtraso: c.diasAtraso, proxima: c.proxima, moraPorCobrar: c.moraPorCobrar }));
                  return wa ? <a className="boton chico" href={wa} target="_blank" rel="noreferrer" title="Abre WhatsApp con el recordatorio ya escrito">WhatsApp</a> : null;
                })()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

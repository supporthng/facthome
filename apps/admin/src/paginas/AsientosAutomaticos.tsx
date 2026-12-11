import { useState } from "react";
import { api, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Contabilidad › Asientos automáticos: lo que falta para que salgan solos, las operaciones que todavía no tienen asiento
 * (para generarlos), la cuenta contable de cada banco y la contrapartida de los depósitos y retiros anotados a mano.
 */
interface Estado {
  hayCatalogo: boolean; inicio: string | null; usosFaltantes: string[]; pendientes: Record<string, number>;
  bancos: { id: string; banco: string; nombre: string; moneda: string; activa: boolean; cuentaId: string | null; codigo: string | null; cuenta: string | null }[];
  sinContrapartida: { id: string; fecha: string; tipo: string; monto: string; descripcion: string | null; referencia: string | null; banco: string }[];
}
interface Cuenta { id: string; codigo: string; nombre: string; tipo: string; detalle: boolean; activa: boolean }
interface Generado { creados: number; cantidadFallidos: number; fallidos: { origen: string; fecha: string; motivo: string }[] }
const NOMBRE: Record<string, string> = {
  COMPRA: "Compras", PAGO: "Pagos a proveedores", BANCO: "Movimientos de banco", CAJA_CHICA: "Caja chica",
  VENTA: "Facturas y notas de crédito", CXC: "Interés, mora, cobros y ajustes de clientes", CAJA: "Gastos pagados en la caja", CIERRE: "Faltantes y sobrantes de cierre",
};
const fecha = (f: string) => f.split("-").reverse().join("/");

export function AsientosAutomaticos() {
  const [desde, setDesde] = useState("");
  const e = useDatos<Estado>(`/central/contabilidad/automaticos${desde ? `?desde=${desde}` : ""}`, [desde]);
  const cuentas = useDatos<Cuenta[]>("/central/contabilidad/cuentas");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [gen, setGen] = useState<Generado | null>(null);
  const [trabajando, setTrabajando] = useState(false);
  const fallo = (x: unknown) => setMsg({ t: (x as Error).message, tipo: "error" });
  const d = e.datos;
  const detalle = (cuentas.datos ?? []).filter((c) => c.detalle && c.activa);
  const totalPend = d ? Object.values(d.pendientes).reduce((s, n) => s + n, 0) : 0;

  const [inicio, setInicio] = useState<string | null>(null);
  const valorInicio = inicio ?? d?.inicio ?? "";
  const guardarInicio = async (v: string | null) => {
    setTrabajando(true); setMsg(null);
    try {
      const r = await api<{ asientos: number }>("/central/contabilidad/inicio", { metodo: "PUT", cuerpo: { desde: v } });
      setInicio(null);
      setMsg({ t: v ? `La contabilidad empieza el ${fecha(v)}.${r.asientos ? ` ${r.asientos} asiento(s) generado(s).` : ""}` : "Las ventas y cobros ya no se contabilizan solos.", tipo: "ok" });
      e.recargar();
    } catch (x) { fallo(x); } finally { setTrabajando(false); }
  };
  const generar = async () => {
    setTrabajando(true); setMsg(null);
    try {
      const r = await api<Generado>("/central/contabilidad/automaticos/generar", { cuerpo: desde ? { desde } : {} });
      setGen(r);
      setMsg({ t: `${r.creados} asiento(s) generado(s).${r.cantidadFallidos ? ` ${r.cantidadFallidos} no se pudieron hacer (vea abajo).` : ""}`, tipo: r.cantidadFallidos ? "error" : "ok" });
      e.recargar();
    } catch (x) { fallo(x); } finally { setTrabajando(false); }
  };
  const cuentaBanco = async (id: string, cuentaId: string) => {
    try { await api(`/central/contabilidad/bancos/${id}`, { metodo: "PUT", cuerpo: { cuentaId: cuentaId || null } }); setMsg({ t: "Cuenta del banco guardada (los asientos que vienen la usan).", tipo: "ok" }); e.recargar(); }
    catch (x) { fallo(x); }
  };
  const contrapartida = async (id: string, cuentaId: string) => {
    if (!cuentaId) return;
    try {
      const r = await api<{ estado: string; numero?: number; motivo?: string }>(`/central/contabilidad/bancos/movimientos/${id}`, { metodo: "PUT", cuerpo: { cuentaId } });
      setMsg(r.estado === "creado" ? { t: `Asiento A-${String(r.numero).padStart(5, "0")} generado.`, tipo: "ok" } : { t: r.motivo ?? "No se generó el asiento.", tipo: "error" });
      e.recargar();
    } catch (x) { fallo(x); }
  };

  return (
    <>
      <Encabezado titulo="Asientos automáticos" descripcion="Cada venta, cobro, compra, pago, movimiento de banco y gasto hace su asiento solo, con las cuentas del catálogo." />
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={e.error} />
      {d && !d.hayCatalogo && <div className="tarjeta"><p>Primero cargue o arme el <a href="#catalogo-cuentas">catálogo de cuentas</a>.</p></div>}
      {d?.hayCatalogo && (
        <>
          {d.usosFaltantes.length > 0 && (
            <div className="panel">
              <b>Faltan cuentas para:</b> {d.usosFaltantes.join(", ")}. Asígnelas en <a href="#catalogo-cuentas">Catálogo de cuentas › Asientos automáticos</a>; mientras tanto, esas operaciones quedan pendientes.
            </div>
          )}
          <section className="tarjeta">
            <h3 style={{ marginTop: 0 }}>Fecha de inicio de la contabilidad</h3>
            <p className="suave pequeno" style={{ marginTop: 0 }}>Desde esa fecha, las facturas, notas de crédito, intereses, mora, cobros, gastos de caja y cierres que llegan de las sucursales
              hacen su asiento solos (en el servidor principal, cada pocos minutos, y al abrir el libro diario). Lo de antes entra con un asiento de apertura hecho a mano
              (los saldos de caja, bancos, clientes, inventario, proveedores y capital a esa fecha).</p>
            <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="campo"><span>Empieza el</span><input type="date" value={valorInicio} onChange={(x) => setInicio(x.target.value)} /></label>
              <button className="boton primario" disabled={trabajando || !valorInicio || valorInicio === d.inicio} onClick={() => guardarInicio(valorInicio)}>Guardar</button>
              {d.inicio && <button className="boton" disabled={trabajando} onClick={() => guardarInicio(null)}>Dejar de contabilizar ventas y cobros</button>}
              {!d.inicio && <span className="cp-chip ambar">Sin fecha: las ventas y los cobros no se contabilizan</span>}
            </div>
          </section>
          <section className="tarjeta">
            <h3 style={{ marginTop: 0 }}>Operaciones sin asiento</h3>
            <p className="suave pequeno" style={{ marginTop: 0 }}>Las operaciones nuevas hacen su asiento al guardarse. Aquí se generan las que se hicieron antes del catálogo o cuando faltaba alguna cuenta.</p>
            <div className="bc-resumen">
              {Object.entries(d.pendientes).map(([o, n]) => <div key={o} className={n ? "sale" : ""}><span>{NOMBRE[o] ?? o}</span><b>{n}</b></div>)}
            </div>
            <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="campo"><span>Desde{d.inicio ? ` (sin fecha: desde el ${fecha(d.inicio)})` : ""}</span><input type="date" value={desde} onChange={(x) => setDesde(x.target.value)} /></label>
              <button className="boton primario" disabled={!totalPend || trabajando} onClick={generar}>{trabajando ? "Generando…" : `Generar ${totalPend} asiento(s)`}</button>
            </div>
            {!desde && !d.inicio && totalPend > 0 && <p className="suave pequeno">Sin fecha se generan todos los que falten, desde la primera operación.</p>}
            {!!gen?.fallidos.length && (
              <table className="tabla" style={{ marginTop: 8 }}>
                <thead><tr><th>Operación</th><th>Fecha</th><th>Por qué no se hizo</th></tr></thead>
                <tbody>{gen.fallidos.map((f, i) => <tr key={i}><td>{NOMBRE[f.origen] ?? f.origen}</td><td>{fecha(f.fecha)}</td><td>{f.motivo}</td></tr>)}</tbody>
              </table>
            )}
          </section>
          <section className="tarjeta">
            <h3 style={{ marginTop: 0 }}>Cuenta contable de cada banco</h3>
            <p className="suave pequeno" style={{ marginTop: 0 }}>Si una cuenta bancaria no tiene la suya, sus asientos van a la cuenta de «Bancos» del catálogo. Para ver cada banco aparte, cree una cuenta de detalle por banco (por ejemplo 1.1.03.01 bajo un grupo Bancos).</p>
            {!d.bancos.length ? <p className="suave">No hay cuentas bancarias.</p> : (
              <table className="tabla">
                <thead><tr><th>Cuenta bancaria</th><th>Cuenta contable</th></tr></thead>
                <tbody>{d.bancos.map((b) => (
                  <tr key={b.id} className={b.activa ? "" : "cp-anulado"}>
                    <td><b>{b.banco}</b> · {b.nombre} <span className="suave pequeno">{b.moneda}</span></td>
                    <td><select value={b.cuentaId ?? ""} onChange={(x) => cuentaBanco(b.id, x.target.value)} style={{ minWidth: 260 }}>
                      <option value="">La de «Bancos» del catálogo</option>
                      {detalle.filter((c) => c.tipo === "ACTIVO").map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
                    </select></td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </section>
          <section className="tarjeta">
            <h3 style={{ marginTop: 0 }}>Depósitos, retiros y ajustes de banco sin contrapartida</h3>
            <p className="suave pequeno" style={{ marginTop: 0 }}>Los que se anotan a mano en Bancos no dicen de dónde vino o a dónde fue el dinero. Escoja la otra cuenta y se hace su asiento.</p>
            {!d.sinContrapartida.length ? <p className="suave">No hay ninguno.</p> : (
              <div style={{ overflowX: "auto" }}>
                <table className="tabla">
                  <thead><tr><th>Fecha</th><th>Banco</th><th>Movimiento</th><th className="der">Monto</th><th>Contrapartida</th></tr></thead>
                  <tbody>{d.sinContrapartida.map((m) => (
                    <tr key={m.id}>
                      <td>{fecha(m.fecha)}</td><td className="pequeno">{m.banco}</td>
                      <td>{m.tipo === "DEPOSITO" ? "Depósito" : m.tipo === "RETIRO" ? "Retiro" : "Ajuste"}{m.descripcion && <span className="suave pequeno"> · {m.descripcion}</span>}{m.referencia && <span className="suave pequeno"> · ref. {m.referencia}</span>}</td>
                      <td className={"der " + (Number(m.monto) > 0 ? "bc-entra" : "bc-sale")}>{rd(Math.abs(Number(m.monto)))}</td>
                      <td><select defaultValue="" onChange={(x) => contrapartida(m.id, x.target.value)} style={{ minWidth: 240 }}>
                        <option value="">Escoja la cuenta…</option>
                        {detalle.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
                      </select></td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </>
  );
}

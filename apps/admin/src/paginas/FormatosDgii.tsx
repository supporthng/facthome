import { useState } from "react";
import { hoy, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Fiscal › Formatos 606, 607 y 608: lo del mes con sus totales, lo que no se puede reportar y por qué, y el archivo de texto
 * para subir en la Oficina Virtual de la DGII (Enviar archivos).
 */
interface Archivo { nombre: string; contenido: string }
interface F606 { periodo: string; rnc: string; totales: { cantidad: number; bienes: string; servicios: string; itbis: string }; archivo: Archivo;
  filas: { origen: string; detalle: string; rnc: string; ncf: string; fecha: string; tipoBienes: string; bienes: string; servicios: string; itbis: string; formaPago: string; incluida: boolean; avisos: string[] }[] }
interface F607 { periodo: string; rnc: string; totales: { cantidad: number; monto: string; itbis: string }; archivo: Archivo;
  resumenConsumo: { cantidad: number; monto: string; itbis: string; isc: string; efectivo: string; chequeTransferencia: string; tarjeta: string; credito: string; otras: string };
  filas: { tipo: string; ncf: string; ncfModificado: string | null; fecha: string; cliente: string | null; documento: string | null; monto: string; itbis: string; total: string; incluida: boolean; motivo: string | null; avisos: string[] }[] }
interface F608 { periodo: string; rnc: string; totales: { cantidad: number }; archivo: Archivo;
  filas: { ncf: string | null; fecha: string; fechaAnulacion: string; cliente: string | null; total: string; motivo: string | null; tipoAnulacion: string; incluida: boolean; avisos: string[] }[] }

const fecha = (f: string) => f.split("-").reverse().join("/");
const mesAnterior = () => { const d = new Date(hoy() + "T12:00:00"); d.setDate(0); return d.toISOString().slice(0, 7); };
const ANULACION: Record<string, string> = { "04": "Corrección de la información", "05": "Cambio de productos", "06": "Devolución de productos" };
const FORMA: Record<string, string> = { "01": "Efectivo", "04": "A crédito" };

function bajar(a: Archivo) {
  const url = URL.createObjectURL(new Blob([a.contenido], { type: "text/plain;charset=utf-8" }));
  const l = document.createElement("a");
  l.href = url; l.download = a.nombre; l.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const Estado = ({ incluida, avisos, motivo }: { incluida: boolean; avisos: string[]; motivo?: string | null }) =>
  incluida ? <span className="cp-chip verde">Va</span> : <span className={motivo ? "cp-chip" : "cp-chip ambar"} title={[motivo, ...avisos].filter(Boolean).join(" · ")}>{motivo ? "No va" : "Revisar"}</span>;

export function FormatosDgii() {
  const [formato, setFormato] = useState<"606" | "607" | "608">("606");
  const [mes, setMes] = useState(mesAnterior);
  const periodo = mes.replace("-", "");
  return (
    <>
      <Encabezado titulo="Formatos 606, 607 y 608" descripcion="Compras, ventas y comprobantes anulados del mes, en el archivo que se sube a la Oficina Virtual de la DGII." />
      <div className="panel cab-compra">
        <div className="fila-acciones">
          {(["606", "607", "608"] as const).map((f) => <button key={f} className={"boton" + (formato === f ? " primario" : "")} onClick={() => setFormato(f)}>
            {f} · {f === "606" ? "Compras" : f === "607" ? "Ventas" : "Anulados"}</button>)}
        </div>
        <label className="campo"><span>Mes</span><input type="month" value={mes} max={hoy().slice(0, 7)} onChange={(e) => e.target.value && setMes(e.target.value)} /></label>
      </div>
      {formato === "606" && <Formato606 periodo={periodo} />}
      {formato === "607" && <Formato607 periodo={periodo} />}
      {formato === "608" && <Formato608 periodo={periodo} />}
      <p className="suave pequeno">Se vence el día 15 del mes siguiente. Antes de enviarlo, puede pasar el archivo por la herramienta de pre-validación de la DGII.
        Si en el mes no hubo operaciones, el formato se envía «en cero» desde la Oficina Virtual.</p>
    </>
  );
}

function Pie({ a, cantidad, revisar }: { a: Archivo; cantidad: number; revisar: number }) {
  return (
    <div className="fila-acciones" style={{ alignItems: "center", marginTop: 12 }}>
      <button className="boton primario" onClick={() => bajar(a)}>Bajar {a.nombre}</button>
      <span className="suave pequeno">{cantidad} comprobante(s) en el archivo.{revisar ? ` ${revisar} por revisar no van: corrija lo que dice cada uno y vuelva a bajarlo.` : ""}</span>
    </div>
  );
}

function Formato606({ periodo }: { periodo: string }) {
  const d = useDatos<F606>(`/central/dgii/606?periodo=${periodo}`, [periodo]);
  const f = d.datos;
  return (
    <section className="tarjeta">
      <Aviso texto={d.error} />
      {f && (
        <>
          <div className="bc-resumen">
            <div><span>Comprobantes</span><b>{f.totales.cantidad}</b></div>
            <div><span>Bienes</span><b>{rd(f.totales.bienes)}</b></div>
            <div><span>Servicios</span><b>{rd(f.totales.servicios)}</b></div>
            <div><span>ITBIS facturado</span><b>{rd(f.totales.itbis)}</b></div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th /><th>Fecha</th><th>De</th><th>RNC</th><th>NCF</th><th>Tipo</th><th className="der">Bienes</th><th className="der">Servicios</th><th className="der">ITBIS</th><th>Pago</th></tr></thead>
              <tbody>
                {!f.filas.length && <tr><td colSpan={10} className="suave">No hay compras ni gastos con comprobante en el mes.</td></tr>}
                {f.filas.map((x, i) => (
                  <tr key={i}>
                    <td><Estado incluida={x.incluida} avisos={x.avisos} /></td>
                    <td>{fecha(x.fecha)}</td>
                    <td>{x.detalle}<div className="suave pequeno">{x.origen}</div>{x.avisos.map((a) => <div key={a} className="texto-alerta pequeno">{a}</div>)}</td>
                    <td className="pequeno">{x.rnc || "—"}</td><td className="pequeno">{x.ncf || "—"}</td><td>{x.tipoBienes}</td>
                    <td className="der">{rd(x.bienes)}</td><td className="der">{rd(x.servicios)}</td><td className="der">{rd(x.itbis)}</td><td className="pequeno">{FORMA[x.formaPago] ?? x.formaPago}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="suave pequeno">Tipo 09: compras que forman parte del costo de venta. Tipo 02: gastos por trabajos, suministros y servicios. A los gastos de caja chica con NCF hay que anotarles el RNC de quien los emitió.</p>
          <Pie a={f.archivo} cantidad={f.totales.cantidad} revisar={f.filas.filter((x) => !x.incluida && x.ncf).length} />
        </>
      )}
    </section>
  );
}

function Formato607({ periodo }: { periodo: string }) {
  const [ecf, setEcf] = useState(false);
  const [consumo, setConsumo] = useState(false);
  const d = useDatos<F607>(`/central/dgii/607?periodo=${periodo}${ecf ? "&ecf=1" : ""}${consumo ? "&consumo=1" : ""}`, [periodo, ecf, consumo]);
  const f = d.datos;
  const r = f?.resumenConsumo;
  return (
    <section className="tarjeta">
      <Aviso texto={d.error} />
      <div className="fila-acciones" style={{ flexWrap: "wrap", marginBottom: 8 }}>
        <label className="interruptor"><input type="checkbox" checked={ecf} onChange={(e) => setEcf(e.target.checked)} /><span>Incluir los e-CF (la DGII ya los recibe)</span></label>
        <label className="interruptor"><input type="checkbox" checked={consumo} onChange={(e) => setConsumo(e.target.checked)} /><span>Incluir una por una las de consumo menores de RD$250,000</span></label>
      </div>
      {f && (
        <>
          <div className="bc-resumen">
            <div><span>Comprobantes en el archivo</span><b>{f.totales.cantidad}</b></div>
            <div><span>Monto facturado</span><b>{rd(f.totales.monto)}</b></div>
            <div><span>ITBIS facturado</span><b>{rd(f.totales.itbis)}</b></div>
          </div>
          {r && r.cantidad > 0 && (
            <div className="panel">
              <b>Resumen general de facturas de consumo</b> (B02 menores de RD$250,000) — se llena en la Oficina Virtual al enviar el 607:
              <div className="pequeno" style={{ marginTop: 6 }}>
                Cantidad de NCF: <b>{r.cantidad}</b> · Monto facturado: <b>{rd(r.monto)}</b> · ITBIS: <b>{rd(r.itbis)}</b>{Number(r.isc) ? <> · ISC: <b>{rd(r.isc)}</b></> : null}
                <br />Efectivo {rd(r.efectivo)} · Cheque, transferencia o depósito {rd(r.chequeTransferencia)} · Tarjeta {rd(r.tarjeta)} · A crédito {rd(r.credito)} · Otras {rd(r.otras)}
              </div>
            </div>
          )}
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th /><th>Fecha</th><th>Comprobante</th><th>Cliente</th><th className="der">Monto</th><th className="der">ITBIS</th><th className="der">Total</th></tr></thead>
              <tbody>
                {!f.filas.length && <tr><td colSpan={7} className="suave">No hay facturas con comprobante fiscal en el mes.</td></tr>}
                {f.filas.map((x, i) => (
                  <tr key={i} className={x.motivo ? "cp-anulado" : ""}>
                    <td><Estado incluida={x.incluida} avisos={x.avisos} motivo={x.motivo} /></td>
                    <td>{fecha(x.fecha)}</td>
                    <td><b>{x.ncf || x.tipo}</b>{x.ncfModificado && <div className="suave pequeno">Modifica {x.ncfModificado}</div>}
                      {x.motivo && <div className="suave pequeno">{x.motivo}</div>}{x.avisos.map((a) => <div key={a} className="texto-alerta pequeno">{a}</div>)}</td>
                    <td>{x.cliente ?? "Consumidor final"}{x.documento && <div className="suave pequeno">{x.documento}</div>}</td>
                    <td className="der">{rd(x.monto)}</td><td className="der">{rd(x.itbis)}</td><td className="der">{rd(x.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pie a={f.archivo} cantidad={f.totales.cantidad} revisar={f.filas.filter((x) => !x.incluida && !x.motivo).length} />
          {f.totales.cantidad === 0 && r && r.cantidad > 0 && <p className="suave pequeno">Si en el mes solo hubo facturas de consumo menores, no hace falta el archivo: en la Oficina Virtual se marca «solo facturas de consumo menores de RD$250,000» y se llena el resumen.</p>}
        </>
      )}
    </section>
  );
}

function Formato608({ periodo }: { periodo: string }) {
  const d = useDatos<F608>(`/central/dgii/608?periodo=${periodo}`, [periodo]);
  const f = d.datos;
  return (
    <section className="tarjeta">
      <Aviso texto={d.error} />
      {f && (
        <>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th /><th>NCF</th><th>Fecha del comprobante</th><th>Anulado el</th><th>Cliente</th><th className="der">Total</th><th>Tipo de anulación</th></tr></thead>
              <tbody>
                {!f.filas.length && <tr><td colSpan={7} className="suave">No se anularon comprobantes serie B en el mes.</td></tr>}
                {f.filas.map((x, i) => (
                  <tr key={i}>
                    <td><Estado incluida={x.incluida} avisos={x.avisos} /></td>
                    <td><b>{x.ncf ?? "—"}</b>{x.avisos.map((a) => <div key={a} className="texto-alerta pequeno">{a}</div>)}</td>
                    <td>{fecha(x.fecha)}</td><td>{fecha(x.fechaAnulacion)}</td><td>{x.cliente ?? "—"}</td><td className="der">{rd(x.total)}</td>
                    <td className="pequeno">{x.tipoAnulacion} · {ANULACION[x.tipoAnulacion]}{x.motivo && <div className="suave">{x.motivo}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="suave pequeno">Los e-CF no van en el 608: se anulan ante la DGII desde Facturación electrónica.</p>
          <Pie a={f.archivo} cantidad={f.totales.cantidad} revisar={f.filas.filter((x) => !x.incluida).length} />
        </>
      )}
    </section>
  );
}

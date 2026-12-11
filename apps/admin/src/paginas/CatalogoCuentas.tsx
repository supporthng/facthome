import { useMemo, useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Contabilidad › Catálogo de cuentas: el árbol de cuentas de la empresa (se puede cargar el de fábrica) y a qué cuenta va cada
 * parte de los asientos automáticos (caja, bancos, ventas, ITBIS…).
 */
type Tipo = "ACTIVO" | "PASIVO" | "CAPITAL" | "INGRESO" | "COSTO" | "GASTO";
type Naturaleza = "DEUDORA" | "ACREEDORA";
interface Cuenta { id: string; codigo: string; nombre: string; tipo: Tipo; naturaleza: Naturaleza; padreId: string | null; nivel: number; detalle: boolean; uso: string | null; activa: boolean; hijas: number }
interface Uso { uso: string; nombre: string; tipo: Tipo; cuenta: { id: string; codigo: string; nombre: string } | null }
const TIPOS: Record<Tipo, string> = { ACTIVO: "Activo", PASIVO: "Pasivo", CAPITAL: "Capital", INGRESO: "Ingreso", COSTO: "Costo", GASTO: "Gasto" };

/** Código sugerido para la siguiente hija de un grupo: 1.1 con hijas hasta 1.1.09 → 1.1.10; en el primer nivel, de uno en uno */
function siguienteCodigo(padre: Cuenta, todas: Cuenta[]) {
  const hijas = todas.filter((c) => c.padreId === padre.id).map((c) => c.codigo.split(".").pop()!);
  const n = hijas.length ? Math.max(...hijas.map(Number)) + 1 : 1;
  const ancho = hijas.length ? Math.max(...hijas.map((h) => h.length)) : padre.nivel >= 2 ? 2 : 1;
  return `${padre.codigo}.${String(n).padStart(ancho, "0")}`;
}

export function CatalogoCuentas() {
  const cuentas = useDatos<Cuenta[]>("/central/contabilidad/cuentas");
  const usos = useDatos<Uso[]>("/central/contabilidad/usos");
  const [vista, setVista] = useState<"catalogo" | "usos">("catalogo");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [form, setForm] = useState<{ padre: Cuenta } | { cuenta: Cuenta } | null>(null);
  const [buscar, setBuscar] = useState("");
  const [tipo, setTipo] = useState<Tipo | "">("");
  const [inactivas, setInactivas] = useState(false);
  const lista = cuentas.datos ?? [];
  const recargar = (t?: string) => { if (t) setMsg({ t, tipo: "ok" }); cuentas.recargar(); usos.recargar(); };
  const fallo = (x: unknown) => setMsg({ t: (x as Error).message, tipo: "error" });

  const filtro = buscar.trim().toLowerCase();
  const filas = useMemo(() => lista.filter((c) => (inactivas || c.activa) && (!tipo || c.tipo === tipo)
    && (!filtro || c.codigo.startsWith(filtro) || c.nombre.toLowerCase().includes(filtro))), [lista, inactivas, tipo, filtro]);

  const cargarFabrica = async () => {
    try { const r = await api<{ cuentas: number }>("/central/contabilidad/cuentas/fabrica", { cuerpo: {} }); recargar(`Catálogo de fábrica cargado: ${r.cuentas} cuentas.`); } catch (x) { fallo(x); }
  };
  const borrar = async (c: Cuenta) => {
    if (!confirm(`¿Borrar la cuenta ${c.codigo} ${c.nombre}?`)) return;
    try { await api(`/central/contabilidad/cuentas/${c.id}`, { metodo: "DELETE" }); recargar("Cuenta borrada."); } catch (x) { fallo(x); }
  };
  const nombreUso = (u: string) => usos.datos?.find((x) => x.uso === u)?.nombre ?? u;
  const sinAsignar = (usos.datos ?? []).filter((u) => !u.cuenta).length;

  return (
    <>
      <Encabezado titulo="Catálogo de cuentas" descripcion="Las cuentas contables de la empresa y a cuál va cada parte de los asientos automáticos.">
        {lista.length > 0 && <>
          <button className={"boton" + (vista === "catalogo" ? " primario" : "")} onClick={() => setVista("catalogo")}>Catálogo</button>
          <button className={"boton" + (vista === "usos" ? " primario" : "")} onClick={() => setVista("usos")}>Asientos automáticos{sinAsignar ? ` (${sinAsignar} sin cuenta)` : ""}</button>
        </>}
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Aviso texto={cuentas.error || usos.error} />
      {cuentas.datos && !lista.length && (
        <div className="tarjeta">
          <h3 style={{ marginTop: 0 }}>Todavía no hay catálogo de cuentas</h3>
          <p>FactHome trae un catálogo listo para una tienda de muebles y electrodomésticos con ventas a crédito: caja, bancos, cuentas por cobrar,
            inventario, ITBIS, cuentas por pagar, ventas, intereses de financiamiento, mora, costo de ventas y los gastos de una tienda.
            Después se pueden cambiar los nombres, agregar cuentas y desactivar las que no use.</p>
          <button className="boton primario" onClick={cargarFabrica}>Cargar el catálogo de fábrica</button>
        </div>
      )}
      {lista.length > 0 && vista === "catalogo" && (
        <section className="tarjeta">
          <div className="fila-acciones" style={{ flexWrap: "wrap", alignItems: "flex-end", marginBottom: 8 }}>
            <label className="campo" style={{ flex: "1 1 220px" }}><span>Buscar por código o nombre</span><input value={buscar} onChange={(e) => setBuscar(e.target.value)} /></label>
            <label className="campo"><span>Tipo</span><select value={tipo} onChange={(e) => setTipo(e.target.value as Tipo | "")}><option value="">Todos</option>{Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
            <label className="interruptor"><input type="checkbox" checked={inactivas} onChange={(e) => setInactivas(e.target.checked)} /><span>Ver desactivadas</span></label>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tabla">
              <thead><tr><th>Código</th><th>Cuenta</th><th>Tipo</th><th>Naturaleza</th><th>Asiento automático</th><th /></tr></thead>
              <tbody>
                {!filas.length && <tr><td colSpan={6} className="suave">Ninguna cuenta coincide.</td></tr>}
                {filas.map((c) => (
                  <tr key={c.id} className={c.activa ? "" : "cp-anulado"}>
                    <td style={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>{c.detalle ? c.codigo : <b>{c.codigo}</b>}</td>
                    <td style={{ paddingLeft: 8 + (c.nivel - 1) * 18 }}>{c.detalle ? c.nombre : <b>{c.nombre}</b>}
                      {!c.detalle && <span className="suave pequeno"> · grupo</span>}{!c.activa && <span className="suave pequeno"> · desactivada</span>}</td>
                    <td className="pequeno">{TIPOS[c.tipo]}</td>
                    <td className="pequeno">{c.naturaleza === "DEUDORA" ? "Deudora" : "Acreedora"}</td>
                    <td>{c.uso && <span className="cp-chip verde" title={nombreUso(c.uso)}>{nombreUso(c.uso)}</span>}</td>
                    <td className="der"><div className="fila-acciones" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }}>
                      {!c.detalle && c.activa && <button className="boton chico" onClick={() => setForm({ padre: c })}>Agregar cuenta</button>}
                      <button className="boton chico" onClick={() => setForm({ cuenta: c })}>Editar</button>
                      {c.padreId && !c.hijas && !c.uso && <button className="boton chico peligro" onClick={() => borrar(c)}>Borrar</button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {lista.length > 0 && vista === "usos" && usos.datos && <Usos usos={usos.datos} cuentas={lista} onListo={recargar} onError={fallo} />}
      {form && <FormCuenta {...form} todas={lista} onCerrar={() => setForm(null)} onListo={(t) => { setForm(null); recargar(t); }} />}
    </>
  );
}

function Usos({ usos, cuentas, onListo, onError }: { usos: Uso[]; cuentas: Cuenta[]; onListo: (t: string) => void; onError: (x: unknown) => void }) {
  const asignar = async (u: Uso, cuentaId: string) => {
    try { await api(`/central/contabilidad/usos/${u.uso}`, { metodo: "PUT", cuerpo: { cuentaId: cuentaId || null } }); onListo(`«${u.nombre}» actualizado.`); } catch (x) { onError(x); }
  };
  return (
    <section className="tarjeta">
      <p className="suave" style={{ marginTop: 0 }}>Cuando FactHome haga los asientos de cada venta, cobro, compra, pago o movimiento de banco, usará estas cuentas.
        Cada una debe ser de detalle y del tipo indicado.</p>
      <div style={{ overflowX: "auto" }}>
        <table className="tabla">
          <thead><tr><th>Para</th><th>Tipo</th><th>Cuenta</th></tr></thead>
          <tbody>{usos.map((u) => {
            const posibles = cuentas.filter((c) => c.detalle && c.activa && c.tipo === u.tipo && (!c.uso || c.uso === u.uso));
            return (
              <tr key={u.uso}>
                <td>{u.nombre}</td>
                <td className="pequeno">{TIPOS[u.tipo]}</td>
                <td><select value={u.cuenta?.id ?? ""} onChange={(e) => asignar(u, e.target.value)} style={{ minWidth: 260 }}>
                  <option value="">— Sin cuenta —</option>
                  {posibles.map((c) => <option key={c.id} value={c.id}>{c.codigo} · {c.nombre}</option>)}
                </select>{!u.cuenta && <span className="cp-chip ambar" style={{ marginLeft: 8 }}>Falta</span>}</td>
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </section>
  );
}

function FormCuenta({ padre, cuenta, todas, onCerrar, onListo }: { padre?: Cuenta; cuenta?: Cuenta; todas: Cuenta[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const [codigo, setCodigo] = useState(() => (padre ? siguienteCodigo(padre, todas) : cuenta!.codigo));
  const [nombre, setNombre] = useState(cuenta?.nombre ?? "");
  const [naturaleza, setNaturaleza] = useState<Naturaleza>(cuenta?.naturaleza ?? padre!.naturaleza);
  const [detalle, setDetalle] = useState(cuenta?.detalle ?? true);
  const [activa, setActiva] = useState(cuenta?.activa ?? true);
  const [error, setError] = useState("");
  const tipo = cuenta?.tipo ?? padre!.tipo;
  const guardar = async () => {
    setError("");
    try {
      if (cuenta) { await api(`/central/contabilidad/cuentas/${cuenta.id}`, { metodo: "PUT", cuerpo: { nombre: nombre.trim(), naturaleza, detalle, activa } }); onListo("Cuenta guardada."); }
      else { await api("/central/contabilidad/cuentas", { cuerpo: { codigo: codigo.trim(), nombre: nombre.trim(), naturaleza, detalle } }); onListo(`Cuenta ${codigo.trim()} creada.`); }
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{cuenta ? `Editar ${cuenta.codigo}` : `Cuenta nueva en ${padre!.codigo} ${padre!.nombre}`}</h3>
        <div className="fila-acciones" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Código</span><input value={codigo} disabled={!!cuenta} onChange={(e) => setCodigo(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 130 }} /></label>
          <label className="campo" style={{ flex: "1 1 240px" }}><span>Nombre</span><input value={nombre} maxLength={100} autoFocus onChange={(e) => setNombre(e.target.value)} /></label>
          <label className="campo"><span>Naturaleza</span><select value={naturaleza} onChange={(e) => setNaturaleza(e.target.value as Naturaleza)}><option value="DEUDORA">Deudora (aumenta en el debe)</option><option value="ACREEDORA">Acreedora (aumenta en el haber)</option></select></label>
        </div>
        <p className="suave pequeno">Tipo: {TIPOS[tipo]}. {padre ? `El código empieza con ${padre.codigo}.` : ""}</p>
        <label className="interruptor"><input type="checkbox" checked={!detalle} disabled={!!cuenta && (!cuenta.padreId || cuenta.hijas > 0)} onChange={(e) => setDetalle(!e.target.checked)} /><span>Es de grupo (solo suma las cuentas que tenga debajo; no recibe asientos)</span></label>
        {cuenta?.padreId && <label className="interruptor"><input type="checkbox" checked={activa} onChange={(e) => setActiva(e.target.checked)} /><span>Activa</span></label>}
        <Aviso texto={error} />
        <div className="fila-acciones">
          <button className="boton primario" disabled={nombre.trim().length < 2 || !/^\d+(\.\d+)*$/.test(codigo.trim())} onClick={guardar}>Guardar</button>
          <button className="boton" onClick={onCerrar}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}

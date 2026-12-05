import { useMemo, useState } from "react";
import { api, num, rd } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";
import { JUEGOS_TALLAS, combinaciones, svgCode128, esCode128B } from "@facthome/compartido";

/**
 * Boutique: ropa, zapatos, carteras y accesorios. Un MODELO («Sandalia Mía») con sus tallas y colores; cada combinación es un producto
 * normal (su existencia, su código de barras y su precio). Aquí se crean todas de una vez, se ve la matriz de existencias, se cambia el
 * precio de todo el modelo y se imprimen las etiquetas.
 */
interface Modelo { id: string; nombre: string; marca: string | null; temporada: string | null; prefijo: string; variantes: number; existencia: string; precio: string | null }
interface Variante { productoId: string; sku: string; talla: string; color: string; costo: string; precio: string | null; existencias: { sucursalId: string; sucursal: string; cantidad: string }[] }
interface Detalle { id: string; nombre: string; prefijo: string; marca: string | null; temporada: string | null; variantes: Variante[] }
interface Auxiliares { impuestos: { id: string; nombre: string; tasa: number }[]; categorias: { id: string; nombre: string }[] }
interface SinMov { modeloId: string; modelo: string; temporada: string | null; existencia: string; ultimaVenta: string | null }

const partir = (t: string) => t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
const total = (v: Variante) => v.existencias.reduce((a, e) => a + Number(e.cantidad), 0);

export function Boutique() {
  const [vista, setVista] = useState<"modelos" | "sin">("modelos");
  const [abierto, setAbierto] = useState<string | null>(null);
  const [nuevo, setNuevo] = useState(false);
  return (
    <>
      <Encabezado titulo="Modelos y tallas" descripcion="Cada modelo con sus tallas y colores. Cada combinación tiene su existencia, su precio y su código de barras, y se vende en la caja escribiendo el modelo, el color o la talla." />
      {abierto ? <DetalleModelo id={abierto} volver={() => setAbierto(null)} /> : nuevo ? <NuevoModelo cerrar={(id) => { setNuevo(false); if (id) setAbierto(id); }} /> : (
        <>
          <div className="pestanas">
            <button className={vista === "modelos" ? "activa" : ""} onClick={() => setVista("modelos")}>Modelos</button>
            <button className={vista === "sin" ? "activa" : ""} onClick={() => setVista("sin")}>Sin movimiento</button>
          </div>
          {vista === "modelos" ? <Lista abrir={setAbierto} nuevo={() => setNuevo(true)} /> : <SinMovimiento abrir={setAbierto} />}
        </>
      )}
    </>
  );
}

function Lista({ abrir, nuevo }: { abrir: (id: string) => void; nuevo: () => void }) {
  const [q, setQ] = useState("");
  const d = useDatos<Modelo[]>(`/central/boutique/modelos?q=${encodeURIComponent(q)}`, [q]);
  return (
    <>
      <div style={{ display: "flex", gap: 8, margin: "10px 0", flexWrap: "wrap" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar modelo o marca" style={{ width: 240 }} />
        <button className="boton primario" onClick={nuevo}>Nuevo modelo</button>
      </div>
      <Aviso texto={d.error} />
      <div className="tabla-contenedor">
        <table className="tabla">
          <thead><tr><th>Modelo</th><th>Marca</th><th>Temporada</th><th>Variantes</th><th>Hay</th><th>Precio</th><th></th></tr></thead>
          <tbody>{(d.datos ?? []).map((m) => (
            <tr key={m.id}><td><b>{m.nombre}</b></td><td>{m.marca ?? ""}</td><td>{m.temporada ?? ""}</td><td className="numero">{m.variantes}</td>
              <td className="numero">{num(m.existencia)}</td><td className="numero">{m.precio ? rd(m.precio) : "—"}</td>
              <td><button className="boton chico" onClick={() => abrir(m.id)}>Abrir</button></td></tr>))}</tbody>
        </table>
        {(d.datos ?? []).length === 0 && !d.cargando && <p className="suave" style={{ padding: 10 }}>Todavía no hay modelos. Cree el primero con «Nuevo modelo».</p>}
      </div>
    </>
  );
}

function NuevoModelo({ cerrar }: { cerrar: (id?: string) => void }) {
  const aux = useDatos<Auxiliares>("/central/productos-auxiliares", []);
  const [f, setF] = useState({ nombre: "", prefijo: "", marca: "", temporada: "", categoriaId: "", impuestoId: "", costo: "", precio: "", incluye: true, tallas: "", colores: "" });
  const [error, setError] = useState("");
  const [enviando, setEnviando] = useState(false);
  const fijar = (c: Partial<typeof f>) => setF((x) => ({ ...x, ...c }));
  const n = combinaciones(partir(f.tallas), partir(f.colores)).length;
  const impuestoId = f.impuestoId || aux.datos?.impuestos.find((i) => i.tasa > 0)?.id || aux.datos?.impuestos[0]?.id || "";
  const crear = async () => {
    setError(""); setEnviando(true);
    try {
      const r = await api<{ id: string; creadas: number }>("/central/boutique/modelos", { metodo: "POST", cuerpo: {
        nombre: f.nombre, prefijo: f.prefijo || undefined, marca: f.marca || null, temporada: f.temporada || null, categoriaId: f.categoriaId || null,
        impuestoId, precioIncluyeItbis: f.incluye, costo: f.costo || "0", precio: f.precio || "0", tallas: partir(f.tallas), colores: partir(f.colores) } });
      cerrar(r.id);
    } catch (e) { setError((e as Error).message); setEnviando(false); }
  };
  return (
    <div className="tarjeta" style={{ marginTop: 10, maxWidth: 900 }}>
      <h3 style={{ marginTop: 0 }}>Nuevo modelo</h3>
      <div className="panel cab-compra" style={{ flexWrap: "wrap" }}>
        <label className="campo"><span>Modelo</span><input value={f.nombre} onChange={(e) => fijar({ nombre: e.target.value })} placeholder="Sandalia Mía" style={{ width: 220 }} /></label>
        <label className="campo"><span>Código (opcional)</span><input value={f.prefijo} onChange={(e) => fijar({ prefijo: e.target.value })} placeholder="SANDMIA" style={{ width: 110 }} maxLength={10} /></label>
        <label className="campo"><span>Marca</span><input value={f.marca} onChange={(e) => fijar({ marca: e.target.value })} style={{ width: 140 }} /></label>
        <label className="campo"><span>Temporada</span><input value={f.temporada} onChange={(e) => fijar({ temporada: e.target.value })} placeholder="Verano 2026" style={{ width: 130 }} /></label>
        <label className="campo"><span>Categoría</span><select value={f.categoriaId} onChange={(e) => fijar({ categoriaId: e.target.value })}><option value="">Sin categoría</option>{(aux.datos?.categorias ?? []).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}</select></label>
        <label className="campo"><span>Impuesto</span><select value={impuestoId} onChange={(e) => fijar({ impuestoId: e.target.value })}>{(aux.datos?.impuestos ?? []).map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}</select></label>
        <label className="campo"><span>Costo</span><input className="numero" inputMode="decimal" value={f.costo} onChange={(e) => fijar({ costo: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 90 }} /></label>
        <label className="campo"><span>Precio de venta</span><input className="numero" inputMode="decimal" value={f.precio} onChange={(e) => fijar({ precio: e.target.value.replace(/[^\d.]/g, "") })} style={{ width: 100 }} /></label>
      </div>
      <div style={{ marginTop: 8 }}>
        <span className="suave">Tallas (separadas por coma). Elija un juego o escríbalas:</span>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "4px 0" }}>
          {JUEGOS_TALLAS.map((j) => <button key={j.id} className="boton chico" onClick={() => fijar({ tallas: j.tallas.join(", ") })}>{j.nombre}</button>)}
        </div>
        <input value={f.tallas} onChange={(e) => fijar({ tallas: e.target.value })} placeholder="S, M, L, XL  ·  vacío si es talla única" style={{ width: "100%" }} />
      </div>
      <label className="campo" style={{ marginTop: 8 }}><span>Colores (separados por coma)</span><input value={f.colores} onChange={(e) => fijar({ colores: e.target.value })} placeholder="Negro, Rojo, Azul marino" style={{ width: "100%" }} /></label>
      <p className="suave" style={{ margin: "8px 0" }}>Se crearán <b>{n}</b> artículos (uno por talla y color), cada uno con su código de barras. Los podrá recibir en Compras como cualquier producto.</p>
      <Aviso texto={error} />
      <div style={{ display: "flex", gap: 8 }}>
        <button className="boton primario" disabled={enviando || f.nombre.trim().length < 2 || !impuestoId || n > 200} onClick={crear}>Crear modelo</button>
        <button className="boton" onClick={() => cerrar()}>Cancelar</button>
      </div>
    </div>
  );
}

function DetalleModelo({ id, volver }: { id: string; volver: () => void }) {
  const d = useDatos<Detalle>(`/central/boutique/modelos/${id}`, [id]);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [precio, setPrecio] = useState("");
  const [costo, setCosto] = useState("");
  const [masTallas, setMasTallas] = useState("");
  const [masColores, setMasColores] = useState("");
  const [etiquetas, setEtiquetas] = useState(false);
  const hacer = async (fn: () => Promise<unknown>, ok: string) => {
    setMsg(null);
    try { await fn(); setMsg({ t: ok, tipo: "ok" }); await d.recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const m = d.datos;
  const { tallas, colores, celda } = useMemo(() => {
    const ts: string[] = [], cs: string[] = [], mapa = new Map<string, Variante>();
    for (const v of m?.variantes ?? []) {
      if (!ts.includes(v.talla)) ts.push(v.talla);
      if (!cs.includes(v.color)) cs.push(v.color);
      mapa.set(`${v.color}|${v.talla}`, v);
    }
    return { tallas: ts, colores: cs, celda: (c: string, t: string) => mapa.get(`${c}|${t}`) };
  }, [m]);
  if (!m) return <><Aviso texto={d.error} /><button className="boton" onClick={volver}>Volver</button></>;
  const hay = m.variantes.reduce((a, v) => a + total(v), 0);
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
        <button className="boton chico" onClick={volver}>← Modelos</button>
        <h3 style={{ margin: 0 }}>{m.nombre}</h3>
        <span className="suave">{m.marca ?? ""} {m.temporada ? `· ${m.temporada}` : ""} · código {m.prefijo} · {m.variantes.length} variantes · {num(hay)} en existencia</span>
      </div>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div className="tabla-contenedor" style={{ marginTop: 10 }}>
        <table className="tabla">
          <thead><tr><th>Color \ Talla</th>{tallas.map((t) => <th key={t} className="numero">{t || "Única"}</th>)}</tr></thead>
          <tbody>{colores.map((c) => (
            <tr key={c}><td><b>{c || "Sin color"}</b></td>
              {tallas.map((t) => { const v = celda(c, t); return (
                <td key={t} className="numero" title={v ? v.existencias.map((e) => `${e.sucursal}: ${Number(e.cantidad)}`).join("\n") || "Sin existencia" : ""}
                  style={{ color: v && total(v) <= 0 ? "#b91c1c" : undefined }}>{v ? num(total(v)) : "—"}</td>); })}</tr>))}</tbody>
        </table>
      </div>
      <p className="suave" style={{ margin: "4px 0 10px" }}>Pase el cursor por un número para ver cuántas hay en cada sucursal. En rojo, las que están agotadas.</p>
      <div className="panel cab-compra" style={{ flexWrap: "wrap" }}>
        <label className="campo"><span>Precio de venta de todo el modelo</span><input className="numero" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value.replace(/[^\d.]/g, ""))} placeholder={m.variantes[0]?.precio ?? ""} style={{ width: 110 }} /></label>
        <label className="campo"><span>Costo (solo si no hay existencia)</span><input className="numero" inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value.replace(/[^\d.]/g, ""))} style={{ width: 110 }} /></label>
        <button className="boton primario" disabled={!precio && !costo} onClick={() => hacer(async () => { await api(`/central/boutique/modelos/${id}/precio`, { metodo: "PUT", cuerpo: { ...(precio ? { precio } : {}), ...(costo ? { costo } : {}) } }); setPrecio(""); setCosto(""); }, "Precio actualizado en todas las variantes.")}>Aplicar a todo el modelo</button>
      </div>
      <div className="panel cab-compra" style={{ flexWrap: "wrap", marginTop: 8 }}>
        <label className="campo"><span>Agregar tallas</span><input value={masTallas} onChange={(e) => setMasTallas(e.target.value)} placeholder="XXL, 3XL" style={{ width: 150 }} /></label>
        <label className="campo"><span>Agregar colores</span><input value={masColores} onChange={(e) => setMasColores(e.target.value)} placeholder="Verde" style={{ width: 150 }} /></label>
        <button className="boton" disabled={!masTallas.trim() && !masColores.trim()} onClick={() => hacer(async () => {
          // Si solo agrega colores se combinan con las tallas que ya tiene el modelo, y al revés
          const ts = partir(masTallas), cs = partir(masColores);
          const r = await api<{ creadas: number }>(`/central/boutique/modelos/${id}/variantes`, { metodo: "POST", cuerpo: { tallas: ts.length ? ts : tallas.filter(Boolean), colores: cs.length ? cs : colores.filter(Boolean) } });
          setMasTallas(""); setMasColores("");
          if (!r.creadas) throw new Error("Esas combinaciones ya existen");
        }, "Variantes agregadas.")}>Agregar</button>
        <button className="boton" onClick={() => setEtiquetas((x) => !x)}>{etiquetas ? "Cerrar etiquetas" : "Imprimir etiquetas"}</button>
        <button className="boton" onClick={() => { if (window.confirm("¿Sacar este modelo de circulación? Sus artículos dejan de venderse.")) void api(`/central/boutique/modelos/${id}`, { metodo: "DELETE" }).then(volver).catch((e) => setMsg({ t: (e as Error).message, tipo: "error" })); }}>Sacar de circulación</button>
      </div>
      {etiquetas && <Etiquetas modelo={m} />}
    </div>
  );
}

function Etiquetas({ modelo }: { modelo: Detalle }) {
  const [cant, setCant] = useState<Record<string, number>>(() => Object.fromEntries(modelo.variantes.map((v) => [v.productoId, Math.max(0, Math.round(total(v)))])));
  const [ancho, setAncho] = useState(50);
  const [alto, setAlto] = useState(30);
  const lista = modelo.variantes.flatMap((v) => Array.from({ length: Math.min(500, cant[v.productoId] ?? 0) }, () => v));
  return (
    <div className="tarjeta" style={{ marginTop: 10 }}>
      <style>{`@media print { body * { visibility: hidden } #etiquetas-boutique, #etiquetas-boutique * { visibility: visible } #etiquetas-boutique { position: absolute; left: 0; top: 0 } @page { margin: 2mm } }`}</style>
      <b>Etiquetas</b> <span className="suave">Una por unidad. Por omisión, las que hay en existencia; cambie la cantidad de las que va a etiquetar.</span>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", margin: "8px 0" }}>
        {modelo.variantes.map((v) => (
          <label key={v.productoId} className="campo"><span>{v.color} {v.talla}</span>
            <input className="numero" inputMode="numeric" value={cant[v.productoId] ?? 0} onChange={(e) => setCant((c) => ({ ...c, [v.productoId]: Number(e.target.value.replace(/\D/g, "").slice(0, 3)) }))} style={{ width: 60 }} /></label>))}
      </div>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <label>Tamaño (mm) <input className="numero" value={ancho} onChange={(e) => setAncho(Number(e.target.value.replace(/\D/g, "")) || 50)} style={{ width: 50 }} /> × <input className="numero" value={alto} onChange={(e) => setAlto(Number(e.target.value.replace(/\D/g, "")) || 30)} style={{ width: 50 }} /></label>
        <button className="boton primario" disabled={!lista.length} onClick={() => window.print()}>Imprimir {lista.length} etiquetas</button>
      </div>
      <div id="etiquetas-boutique" style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
        {lista.slice(0, 500).map((v, i) => (
          <div key={i} style={{ width: `${ancho}mm`, height: `${alto}mm`, border: "1px dashed #bbb", padding: "1mm", boxSizing: "border-box", overflow: "hidden", fontSize: "8pt", lineHeight: 1.15, textAlign: "center", pageBreakInside: "avoid", background: "#fff", color: "#000" }}>
            <div style={{ fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{modelo.nombre}</div>
            <div>{[v.color, v.talla && `Talla ${v.talla}`].filter(Boolean).join(" · ")}</div>
            {esCode128B(v.sku) && <div style={{ height: `${Math.max(8, alto - 14)}mm` }} dangerouslySetInnerHTML={{ __html: svgCode128(v.sku, 2, 40).replace(/width="\d+" height="\d+"/, 'width="100%" height="100%" preserveAspectRatio="none"') }} />}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "7pt" }}><span>{v.sku}</span><b style={{ fontSize: "9pt" }}>{v.precio ? rd(v.precio) : ""}</b></div>
          </div>))}
      </div>
    </div>
  );
}

function SinMovimiento({ abrir }: { abrir: (id: string) => void }) {
  const [dias, setDias] = useState(90);
  const d = useDatos<SinMov[]>(`/central/boutique/sin-movimiento?dias=${dias}`, [dias]);
  return (
    <>
      <p className="suave" style={{ margin: "10px 0 6px" }}>Modelos con existencia que no se venden desde hace más de <input className="numero" value={dias} onChange={(e) => setDias(Math.min(720, Math.max(15, Number(e.target.value.replace(/\D/g, "")) || 90)))} style={{ width: 50 }} /> días: candidatos a liquidar.</p>
      <Aviso texto={d.error} />
      <div className="tabla-contenedor">
        <table className="tabla"><thead><tr><th>Modelo</th><th>Temporada</th><th>Hay</th><th>Última venta</th><th></th></tr></thead>
          <tbody>{(d.datos ?? []).map((x) => (
            <tr key={x.modeloId}><td><b>{x.modelo}</b></td><td>{x.temporada ?? ""}</td><td className="numero">{num(x.existencia)}</td><td>{x.ultimaVenta ?? "Nunca se ha vendido"}</td>
              <td><button className="boton chico" onClick={() => abrir(x.modeloId)}>Abrir</button></td></tr>))}</tbody>
        </table>
        {(d.datos ?? []).length === 0 && !d.cargando && <p className="suave" style={{ padding: 10 }}>Nada está parado por tanto tiempo.</p>}
      </div>
    </>
  );
}

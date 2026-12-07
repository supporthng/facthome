import { useEffect, useState } from "react";
import { api, rd, num, sucursalPropia } from "../api";
import { ColeccionesProducto } from "./ColeccionesProducto";
import { ImportarProductos } from "./ImportarProductos";
import { Aviso, Encabezado, SelectorProducto, Tabla, useCatalogo, useDatos } from "../ui";

/**
 * Productos de mueblería y electrodomésticos. Pantalla propia de este tipo de negocio: la de los demás tipos (Productos.tsx) no se toca.
 * El producto se crea y se guarda con las rutas de siempre (/central/productos), así que el catálogo, el inventario y la caja lo ven igual.
 * Lo propio de muebles (modelo, color, material, medidas, voltaje, si se arma, transporte, precio mínimo y descuento máximo)
 * va en /central/productos-mueble/:id (tabla producto_mueble).
 * El código de barras puede tener desde 4 dígitos (códigos propios del negocio, como 1001).
 * Un juego (comedor, habitación, sala) es un producto de tipo COMBO: reúne varias piezas que se venden juntas; al venderlo se
 * descuenta cada pieza y hay tantos juegos como alcancen con las piezas.
 */
interface Aux {
  impuestos: { id: string; nombre: string; tasa: number }[];
  categorias: { id: string; nombre: string }[];
}
interface Fila { id: string; sku: string; barras?: string | null; nombre: string; marca: string | null; tipo?: string; activo: boolean; categoria: string | null; precio: string | null; existencia: string }
interface Pres { id?: string; nombre: string; factor: string; codigos: string[]; precios: Partial<Record<"1" | "2" | "3", string | null>>; porcentajes?: Partial<Record<"1" | "2" | "3", string | number | null>>; bases?: Partial<Record<"2" | "3", string>> }
interface Ficha {
  id?: string; sku: string; nombre: string; marca: string | null; categoriaId: string | null; impuestoId: string; precioIncluyeItbis: boolean;
  costoReferencia: string; permiteSinExistencia: boolean; usaSeries?: boolean; garantiaMeses?: number; activo: boolean;
  presentaciones: Pres[];
  sucursales: { sucursalId: string; stockMinimo: string; stockMaximo: string | null; ubicacion: string | null; activo: boolean }[];
  proveedores: { proveedorId: string; codigoProveedor: string | null; ultimoCosto: string | null; principal: boolean }[];
  tipo?: string;
  componentes: Pieza[];
  [otro: string]: unknown;
}
/** Pieza de un juego. Nombre, SKU, costo y precio solo se muestran: al servidor van el producto y la cantidad. */
interface Pieza { productoId: string; nombre?: string; sku?: string; cantidad: string; costo?: string | null; precio?: string | null }
interface Mueble {
  modelo: string | null; color: string | null; material: string | null; capacidad: string | null; voltaje: string | null;
  anchoCm: number | null; altoCm: number | null; fondoCm: number | null; pesoKg: number | null;
  seArma: boolean; requiereTransporte: boolean; bultos: number | null; precioMinimo: number | null; descuentoMaxPct: number | null;
}
/** Todo en una sola pantalla, a todo el ancho: cuatro cuadros que se acomodan solos según el espacio y campos angostos. */
const PANTALLA = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: 12, alignItems: "start" } as const;
const CUADRO = { border: "1px solid var(--borde, #e2e8f0)", borderRadius: 10, padding: "10px 14px 12px", background: "var(--fondo-tarjeta, #fff)" } as const;
const REJILLA = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: "0 12px", alignItems: "start" } as const;
const TITULO_CUADRO = { margin: "0 0 8px", fontSize: 13, fontWeight: 700, letterSpacing: ".03em", textTransform: "uppercase", color: "var(--suave, #64748b)" } as const;
const NIVELES = ["1", "2", "3"] as const;
const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const decimal = (v: string) => v.replace(/[^\d.]/g, "");
const aNum = (v: string) => (v.trim() === "" ? null : Number(v));
const verTxt = (v: number | null) => (v == null ? "" : String(v));

/** Mueblería: el código de barras (opcional) es solo de dígitos y tiene de 4 a 14. */
export const codigoMuebleValido = (c: string) => /^\d{4,14}$/.test(c);
export const TEXTO_CODIGO_MUEBLE = "El código debe tener de 4 a 14 dígitos.";

const vacioMueble = (): Mueble => ({ modelo: null, color: null, material: null, capacidad: null, voltaje: null, anchoCm: null, altoCm: null, fondoCm: null, pesoKg: null, seArma: false, requiereTransporte: false, bultos: null, precioMinimo: null, descuentoMaxPct: null });

export function ProductosMueble() {
  const [editando, setEditando] = useState<string | "nuevo" | null>(null);
  const [aviso, setAviso] = useState("");
  const [version, setVersion] = useState(0);
  const [importar, setImportar] = useState(false);
  const aux = useDatos<Aux>("/central/productos-auxiliares");
  if (!aux.datos) return <div className="cargando">Cargando…</div>;
  return (
    <div className="pantalla-mueble">
    {editando
    ? <Formulario id={editando === "nuevo" ? null : editando} aux={aux.datos} onCerrar={() => setEditando(null)}
        onGuardado={(nombre) => { setVersion((v) => v + 1); setAviso(`Producto “${nombre}” guardado. Las terminales lo reciben en la próxima sincronización.`); setTimeout(() => setAviso(""), 5000); }} />
    : <Listado aux={aux.datos} version={version} aviso={aviso} onAbrir={setEditando} onImportar={() => setImportar(true)} />}
    {importar && <ImportarProductos mueble aux={aux.datos} recargarAux={aux.recargar} onCerrar={() => setImportar(false)} onTerminado={() => setVersion((v) => v + 1)} />}
    </div>
  );
}

function Listado({ aux, version, aviso, onAbrir, onImportar }: { aux: Aux; version: number; aviso: string; onAbrir: (id: string | "nuevo") => void; onImportar: () => void }) {
  const [q, setQ] = useState("");
  const [buscar, setBuscar] = useState("");
  const [cat, setCat] = useState("");
  const [estado, setEstado] = useState("activos");
  useEffect(() => { const t = setTimeout(() => setBuscar(q), 250); return () => clearTimeout(t); }, [q]);
  const ruta = `/central/productos?estado=${estado}${buscar ? `&q=${encodeURIComponent(buscar)}` : ""}${cat ? `&categoriaId=${cat}` : ""}`;
  const { datos, error, recargar } = useDatos<Fila[]>(ruta);
  useEffect(() => { if (version) recargar(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Encabezado titulo="Productos" descripcion="Muebles y electrodomésticos: ficha, medidas, garantía, series y precios.">
        <button className="boton" onClick={onImportar} title="Cargar su inventario de muebles y electrodomésticos desde Excel o CSV">Importar desde Excel</button>
        <button className="boton primario" onClick={() => onAbrir("nuevo")}>Nuevo producto</button>
      </Encabezado>
      {aviso && <Aviso texto={aviso} tipo="ok" />}
      <div className="filtros">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, SKU, marca o código de barras" style={{ width: 320 }} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Todas las categorías</option>
          {aux.categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="activos">Activos</option><option value="inactivos">Inactivos</option><option value="todos">Todos</option>
        </select>
      </div>
      {error && <Aviso texto={error} />}
      {datos && (
        <Tabla filas={datos} clave={(f) => f.id} vacio="No hay productos con ese filtro." tarjetas
          columnas={[
            { titulo: "Código", valor: (f) => f.barras || f.sku },
            { titulo: "Producto", valor: (f) => <a href="#" onClick={(e) => { e.preventDefault(); onAbrir(f.id); }}>{f.nombre}{f.tipo === "COMBO" && <span className="suave"> · juego</span>}{!f.activo && <span className="suave"> · inactivo</span>}</a> },
            { titulo: "Marca", valor: (f) => f.marca ?? "—", ocultoMovil: true },
            { titulo: "Categoría", valor: (f) => f.categoria ?? "—", ocultoMovil: true },
            { titulo: "Precio", valor: (f) => (f.precio == null ? "—" : rd(f.precio)), der: true },
            { titulo: "Existencia", valor: (f) => num(f.existencia, 0), der: true },
          ]} />
      )}
    </>
  );
}

function Formulario({ id, aux, onCerrar, onGuardado }: { id: string | null; aux: Aux; onCerrar: () => void; onGuardado: (nombre: string) => void }) {
  const { sucursales } = useCatalogo();
  const [cargado, setCargado] = useState(!id);
  const [original, setOriginal] = useState<Ficha | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" | "info" } | null>(null);
  const [guardando, setGuardando] = useState(false);
  // General
  const [codigo, setCodigo] = useState("");
  const [nombre, setNombre] = useState("");
  const [sku, setSku] = useState("");
  const [marca, setMarca] = useState("");
  const [categoriaId, setCategoriaId] = useState("");
  const [impuestoId, setImpuestoId] = useState(() => aux.impuestos.find((i) => i.tasa === 0.18)?.id ?? aux.impuestos[0]?.id ?? "");
  const [incluye, setIncluye] = useState(true);
  const [costo, setCosto] = useState("");
  const [precio, setPrecio] = useState("");
  const [existencia, setExistencia] = useState("");
  const [activo, setActivo] = useState(true);
  // Garantía y serie
  const [garantia, setGarantia] = useState("");
  const [usaSeries, setUsaSeries] = useState(false);
  const [sinExistencia, setSinExistencia] = useState(false);
  const [minimo, setMinimo] = useState("");
  // Juego: varias piezas que se venden juntas
  const [esJuego, setEsJuego] = useState(false);
  const [piezas, setPiezas] = useState<Pieza[]>([]);
  // Lo propio de muebles
  const [m, setM] = useState<Mueble>(vacioMueble());
  const cambiarM = (p: Partial<Mueble>) => setM((x) => ({ ...x, ...p }));
  const texto = (v: string) => (v.trim() === "" ? null : v);

  useEffect(() => {
    if (!id) return;
    Promise.all([api<Ficha>(`/central/productos/${id}`), api<Mueble>(`/central/productos-mueble/${id}`)]).then(([f, mu]) => {
      setOriginal(f);
      setCodigo(f.presentaciones[0]?.codigos[0] ?? ""); setNombre(f.nombre); setSku(f.sku); setMarca(f.marca ?? ""); setCategoriaId(f.categoriaId ?? "");
      setImpuestoId(f.impuestoId); setIncluye(f.precioIncluyeItbis); setCosto(n(f.costoReferencia) > 0 ? n(f.costoReferencia).toFixed(2) : "");
      setPrecio(f.presentaciones[0]?.precios["1"] ? String(n(f.presentaciones[0].precios["1"])) : ""); setActivo(f.activo);
      setGarantia(f.garantiaMeses ? String(f.garantiaMeses) : ""); setUsaSeries(!!f.usaSeries); setSinExistencia(f.permiteSinExistencia);
      setMinimo(n(f.sucursales[0]?.stockMinimo) > 0 ? String(n(f.sucursales[0].stockMinimo)) : "");
      setEsJuego(f.tipo === "COMBO"); setPiezas((f.componentes ?? []).map((c) => ({ ...c, cantidad: String(n(c.cantidad)) })));
      setM({ ...vacioMueble(), ...mu }); setCargado(true);
    }).catch((e) => setMsg({ t: (e as Error).message, tipo: "error" }));
  }, [id]);
  if (!cargado) return <div className="cargando">{msg ? <Aviso texto={msg.t} /> : "Cargando…"}</div>;

  const validar = (): string | null => {
    if (nombre.trim().length < 2) return "Escriba el nombre del producto.";
    if (codigo && !codigoMuebleValido(codigo)) return TEXTO_CODIGO_MUEBLE;
    if (!impuestoId) return "No hay ITBIS configurado.";
    if (esJuego && !piezas.length) return "Agregue las piezas del juego.";
    if (esJuego && piezas.some((p) => n(p.cantidad) <= 0)) return "Cada pieza del juego necesita una cantidad mayor que cero.";
    if (n(precio) <= 0) return "Falta el precio de venta: es el que se cobra por defecto en caja.";
    if (m.precioMinimo != null && n(precio) > 0 && m.precioMinimo > n(precio)) return "El precio mínimo no puede ser mayor que el precio de venta.";
    return null;
  };

  /** Presentación principal con el código y el precio de esta pantalla; el resto de la ficha queda como estaba. */
  const presentacion = (): Pres => {
    const p0: Pres = original?.presentaciones[0] ?? { nombre: "Unidad", factor: "1", codigos: [], precios: {} };
    const codigos = [...new Set([codigo.trim(), ...p0.codigos.slice(1)].filter(Boolean))];
    const precios: Record<string, string | null> = {};
    const porcentajes: Record<string, number | null> = {};
    const bases: Record<string, string> = {};
    for (const k of NIVELES) {
      precios[k] = k === "1" ? (Math.round(n(precio) / 5) * 5).toFixed(2) : p0.precios[k] ? n(p0.precios[k]).toFixed(2) : null;
      porcentajes[k] = k === "1" || p0.porcentajes?.[k] == null ? null : n(p0.porcentajes[k]);
    }
    for (const k of ["2", "3"] as const) {
      const desc = p0.bases?.[k] === "PRECIO1" && porcentajes[k] != null;
      bases[k] = desc ? "PRECIO1" : "COSTO";
      if (desc) precios[k] = (Math.round(n(precio) * (1 - n(porcentajes[k]) / 100) * 100) / 100).toFixed(2);
    }
    return { ...p0, codigos, precios, porcentajes, bases } as Pres;
  };

  const guardar = async (otro: boolean) => {
    const e = validar();
    if (e) return setMsg({ t: e, tipo: "error" });
    setGuardando(true); setMsg(null);
    try {
      if (codigo) {
        const p = new URLSearchParams({ codigo }); if (id) p.set("excluir", id);
        const d = await api<{ codigo: { nombre: string } | null }>(`/central/productos/duplicado?${p}`);
        if (d.codigo) { setGuardando(false); return setMsg({ t: `El código ${codigo} ya pertenece a “${d.codigo.nombre}”.`, tipo: "error" }); }
      }
      const base: Ficha = original ?? {
        sku: "", nombre: "", marca: null, categoriaId: null, impuestoId, precioIncluyeItbis: true, costoReferencia: "0", permiteSinExistencia: false, activo: true,
        tipo: "INVENTARIABLE", nombreCorto: null, precioVariable: false, precioVariableMin: null, precioVariableMax: null, controlaLotes: false,
        volumenMl: null, gradoAlcohol: null, imagen: null, presentaciones: [], proveedores: [], componentes: [],
        sucursales: sucursales.map((s) => ({ sucursalId: s.id, stockMinimo: "0", stockMaximo: null, ubicacion: null, activo: true })),
      };
      const cuerpo = {
        ...base,
        sku: sku.trim().toUpperCase() || base.sku || "M" + Date.now().toString(36).slice(-6).toUpperCase(),
        nombre: nombre.trim(), marca: marca.trim() || null, categoriaId: categoriaId || null, impuestoId, precioIncluyeItbis: incluye,
        tipo: esJuego ? "COMBO" : base.tipo === "COMBO" ? "INVENTARIABLE" : base.tipo,
        costoReferencia: esJuego ? costoJuego.toFixed(2) : String(n(costo)), permiteSinExistencia: sinExistencia, usaSeries: esJuego ? false : usaSeries, garantiaMeses: Math.min(120, Math.floor(n(garantia))), activo,
        precioVariableMin: null, precioVariableMax: null,
        presentaciones: [presentacion(), ...(original?.presentaciones.slice(1) ?? [])],
        sucursales: base.sucursales.map(({ sucursalId, stockMaximo, ubicacion, activo: a }) => ({ sucursalId, stockMinimo: minimo || "0", stockMaximo: stockMaximo || null, ubicacion: ubicacion || null, activo: a })),
        proveedores: base.proveedores.map(({ proveedorId, codigoProveedor, ultimoCosto, principal }) => ({ proveedorId, codigoProveedor: codigoProveedor || null, ultimoCosto: ultimoCosto || null, principal })),
        componentes: esJuego ? piezas.map(({ productoId, cantidad }) => ({ productoId, cantidad: String(n(cantidad)) })) : [],
      };
      const r = await api<{ id: string }>(id ? `/central/productos/${id}` : "/central/productos", { metodo: id ? "PUT" : "POST", cuerpo });
      const pid = id ?? r.id;
      await api(`/central/productos-mueble/${pid}`, { metodo: "PUT", cuerpo: m });
      if (!id && !esJuego && n(existencia) > 0) {
        try {
          await api("/central/productos-existencia", { cuerpo: { sucursalId: sucursalPropia() || sucursales[0]?.id, motivo: "Existencia inicial", items: [{ productoId: pid, cantidad: String(n(existencia)), costoUnitario: n(costo) > 0 ? String(n(costo)) : undefined }] } });
        } catch (er) {
          onGuardado(nombre.trim());
          setGuardando(false);
          return setMsg({ t: `“${nombre.trim()}” se creó, pero no se pudo agregar la existencia: ${(er as Error).message}`, tipo: "error" });
        }
      }
      onGuardado(nombre.trim());
      if (otro && !id) {
        setCodigo(""); setNombre(""); setSku(""); setMarca(""); setCosto(""); setPrecio(""); setExistencia(""); setM(vacioMueble()); setEsJuego(false); setPiezas([]);
        setMsg({ t: `“${nombre.trim()}” creado. Siguiente producto:`, tipo: "ok" });
      } else onCerrar();
    } catch (er) {
      setMsg({ t: (er as Error).message, tipo: "error" });
    } finally { setGuardando(false); }
  };

  const tasa = aux.impuestos.find((i) => i.id === impuestoId)?.tasa ?? 0;
  const costoJuego = piezas.reduce((a, p) => a + n(p.cantidad) * n(p.costo), 0);
  const precioSeparado = piezas.reduce((a, p) => a + n(p.cantidad) * n(p.precio), 0);
  const nombreAuto = (l: Pieza[]) => l.map((p) => (n(p.cantidad) > 1 ? `${n(p.cantidad)} ${p.nombre}` : p.nombre)).join(" + ").slice(0, 120);
  /** Cambia las piezas; mientras el nombre sea el armado con las piezas (o esté vacío), se rehace solo. */
  const cambiarPiezas = (l: Pieza[]) => {
    if (!nombre.trim() || nombre === nombreAuto(piezas)) setNombre(nombreAuto(l));
    setPiezas(l);
  };
  const agregarPieza = async (pid: string) => {
    if (!pid || pid === id || piezas.some((p) => p.productoId === pid)) return;
    try {
      const f = await api<Ficha>(`/central/productos/${pid}`);
      if (f.tipo === "COMBO") return setMsg({ t: `“${f.nombre}” ya es un juego: agregue sus piezas una por una.`, tipo: "error" });
      if (f.tipo === "SERVICIO") return setMsg({ t: `“${f.nombre}” es un servicio: un juego se arma con piezas que llevan inventario.`, tipo: "error" });
      setMsg(null);
      cambiarPiezas([...piezas, { productoId: pid, nombre: f.nombre, sku: f.sku, cantidad: "1", costo: String(f.costoReferencia ?? "0"), precio: f.presentaciones[0]?.precios["1"] ?? null }]);
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const campo = (titulo: string, valor: string, cambiar: (v: string) => void, extra?: { numero?: boolean; ayuda?: string; max?: number; placeholder?: string; ancho?: number }) => (
    <label className="campo" style={extra?.ancho ? { gridColumn: `span ${extra.ancho}` } : undefined}><span>{titulo}</span>
      <input className={extra?.numero ? "numero" : undefined} inputMode={extra?.numero ? "decimal" : undefined} value={valor} maxLength={extra?.max} placeholder={extra?.placeholder}
        onChange={(e) => cambiar(extra?.numero ? decimal(e.target.value) : e.target.value)} />
      {extra?.ayuda && <small className="suave">{extra.ayuda}</small>}
    </label>
  );

  return (
    <>
      <Encabezado titulo={id ? "Modificar producto" : "Nuevo producto"} descripcion="Mueblería y electrodomésticos">
        <button className="boton" onClick={onCerrar}>Volver</button>
        {!id && <button className="boton" disabled={guardando} onClick={() => guardar(true)}>Guardar y crear otro</button>}
        <button className="boton primario" disabled={guardando} onClick={() => guardar(false)}>{guardando ? "Guardando…" : "Guardar producto"}</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <div style={PANTALLA}>
        <section style={CUADRO}>
          <h3 style={TITULO_CUADRO}>Producto</h3>
          <div style={REJILLA}>
            {campo("Código de barras (desde 4 dígitos)", codigo, (v) => setCodigo(v.replace(/\D/g, "")), { max: 14, placeholder: "Ej. 1001" })}
            {campo("Nombre", nombre, setNombre, { max: 120, ancho: 2 })}
            {campo("SKU / código interno", sku, (v) => setSku(v.toUpperCase()), { max: 30, placeholder: id ? undefined : "Automático" })}
            {campo("Marca", marca, setMarca, { max: 60 })}
            <label className="campo"><span>Categoría</span>
              <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
                <option value="">Sin categoría</option>
                {aux.categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
            {campo("Modelo", m.modelo ?? "", (v) => cambiarM({ modelo: texto(v) }), { max: 60 })}
            {campo("Color o acabado", m.color ?? "", (v) => cambiarM({ color: texto(v) }), { max: 40 })}
            {campo("Material", m.material ?? "", (v) => cambiarM({ material: texto(v) }), { max: 60 })}
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={esJuego} onChange={(e) => setEsJuego(e.target.checked)} /> Es un juego: varias piezas que se venden juntas (comedor, habitación, sala)</label>
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} /> Producto activo</label>
          </div>
        </section>

        {esJuego && (
          <section style={{ ...CUADRO, gridColumn: "1 / -1" }}>
            <h3 style={TITULO_CUADRO}>Piezas del juego</h3>
            <p className="suave pequeno" style={{ marginTop: 0 }}>Al vender el juego se descuenta del inventario cada pieza. Hay tantos juegos como alcancen con las piezas, y su costo es la suma de ellas. Las piezas se siguen vendiendo también por separado.</p>
            <div style={{ maxWidth: 420, marginBottom: 10 }}><SelectorProducto valor="" onCambio={(pid) => void agregarPieza(pid)} placeholder="Agregar pieza: mesa, silla, cama…" /></div>
            {piezas.length ? (
              <table className="tabla tabla-edicion">
                <thead><tr><th>Pieza</th><th className="der">Cantidad</th><th className="der">Costo</th><th className="der">Precio por separado</th><th /></tr></thead>
                <tbody>
                  {piezas.map((p, i) => (
                    <tr key={p.productoId}>
                      <td><b>{p.nombre}</b> <span className="suave">{p.sku}</span></td>
                      <td className="der" style={{ width: 110 }}><input className="numero" inputMode="numeric" value={p.cantidad}
                        onChange={(e) => cambiarPiezas(piezas.map((x, j) => (j === i ? { ...x, cantidad: e.target.value.replace(/\D/g, "") } : x)))} /></td>
                      <td className="der suave">{n(p.costo) > 0 ? rd(n(p.cantidad) * n(p.costo)) : "—"}</td>
                      <td className="der suave">{n(p.precio) > 0 ? rd(n(p.cantidad) * n(p.precio)) : "—"}</td>
                      <td><button className="boton fantasma" onClick={() => cambiarPiezas(piezas.filter((_, j) => j !== i))} aria-label={`Quitar ${p.nombre}`}>✕</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <p className="texto-alerta pequeno">Agregue al menos una pieza.</p>}
            {piezas.length > 0 && (
              <p className="pequeno" style={{ margin: "10px 0 0" }}>
                <b>Costo del juego: {rd(costoJuego)}</b>
                {precioSeparado > 0 && <> · Las piezas por separado suman {rd(precioSeparado)}{n(precio) > 0 && n(precio) < precioSeparado && <> · el juego ahorra {rd(precioSeparado - n(precio))}</>}</>}
              </p>
            )}
          </section>
        )}

        <section style={CUADRO}>
          <h3 style={TITULO_CUADRO}>Precios y existencia</h3>
          <div style={REJILLA}>
            <label className="campo"><span>ITBIS</span>
              <select value={impuestoId} onChange={(e) => setImpuestoId(e.target.value)}>
                {aux.impuestos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
              </select>
            </label>
            {esJuego
              ? <label className="campo"><span>Costo (sin ITBIS)</span><input className="numero" value={costoJuego.toFixed(2)} disabled /><small className="suave">Suma de sus piezas</small></label>
              : campo("Costo (sin ITBIS)", costo, setCosto, { numero: true })}
            {campo(`Precio de venta${incluye && tasa > 0 ? " (con ITBIS)" : ""}`, precio, setPrecio, { numero: true })}
            {!id && !esJuego && campo("Existencia inicial", existencia, (v) => setExistencia(v.replace(/\D/g, "")), { numero: true })}
            {!esJuego && campo("Existencia mínima", minimo, (v) => setMinimo(v.replace(/\D/g, "")), { numero: true })}
            {campo("Precio mínimo de venta", verTxt(m.precioMinimo), (v) => cambiarM({ precioMinimo: aNum(v) }), { numero: true })}
            {campo("Descuento máximo (%)", verTxt(m.descuentoMaxPct), (v) => cambiarM({ descuentoMaxPct: v === "" ? null : Math.min(100, Number(v)) }), { numero: true })}
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={incluye} onChange={(e) => setIncluye(e.target.checked)} /> El precio incluye ITBIS</label>
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={sinExistencia} onChange={(e) => setSinExistencia(e.target.checked)} /> Permitir vender sin existencia (por pedido)</label>
            <small className="suave" style={{ gridColumn: "1 / -1" }}>El precio se redondea a múltiplo de 5 y los precios 2 y 3 se conservan. El precio mínimo y el descuento máximo son de referencia; todavía no bloquean la caja.{id ? " La existencia se ajusta en Existencias." : ""}</small>
          </div>
        </section>

        <section style={CUADRO}>
          <h3 style={TITULO_CUADRO}>Medidas y entrega</h3>
          <div style={REJILLA}>
            {campo("Ancho (cm)", verTxt(m.anchoCm), (v) => cambiarM({ anchoCm: aNum(v) }), { numero: true })}
            {campo("Alto (cm)", verTxt(m.altoCm), (v) => cambiarM({ altoCm: aNum(v) }), { numero: true })}
            {campo("Fondo (cm)", verTxt(m.fondoCm), (v) => cambiarM({ fondoCm: aNum(v) }), { numero: true })}
            {campo("Peso (kg)", verTxt(m.pesoKg), (v) => cambiarM({ pesoKg: aNum(v) }), { numero: true })}
            {campo("Capacidad", m.capacidad ?? "", (v) => cambiarM({ capacidad: texto(v) }), { max: 40, placeholder: "18 pies, 12 000 BTU…" })}
            {campo("Voltaje", m.voltaje ?? "", (v) => cambiarM({ voltaje: texto(v) }), { max: 20, placeholder: "110 V, 220 V" })}
            {campo("Bultos", m.bultos == null ? "" : String(m.bultos), (v) => cambiarM({ bultos: v === "" ? null : Math.min(99, Math.max(1, Math.floor(Number(v)))) }), { numero: true })}
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={m.seArma} onChange={(e) => cambiarM({ seArma: e.target.checked })} /> Se entrega para armar</label>
            <label className="en-linea" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={m.requiereTransporte} onChange={(e) => cambiarM({ requiereTransporte: e.target.checked })} /> Requiere transporte</label>
          </div>
        </section>

        <section style={CUADRO}>
          <h3 style={TITULO_CUADRO}>Garantía y serie</h3>
          <div style={REJILLA}>
            {campo("Garantía (meses)", garantia, (v) => setGarantia(v.replace(/\D/g, "")), { numero: true, ayuda: "Vacío = sin garantía" })}
            {!esJuego && <label className="en-linea" style={{ gridColumn: "span 2", alignSelf: "center" }}><input type="checkbox" checked={usaSeries} onChange={(e) => setUsaSeries(e.target.checked)} /> Lleva número de serie (uno por unidad al facturar)</label>}
            <small className="suave" style={{ gridColumn: "1 / -1" }}>La garantía extendida se vende en Series y garantías.</small>
          </div>
        </section>

        {id && <section style={{ ...CUADRO, gridColumn: "1 / -1" }}><ColeccionesProducto productoId={id} /></section>}
      </div>
    </>
  );
}

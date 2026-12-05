import { FarmaciaProducto } from "./Farmacia";
import { funcionProductoDisponible } from "@facthome/compartido";
import { useEffect, useRef, useState } from "react";
import { api, rd, num, sesionActual, sucursalPropia } from "../api";
import { ImportarProductos } from "./ImportarProductos";
import { FotosProductos } from "./FotosProductos";
import { ColeccionesProducto } from "./ColeccionesProducto";
import { useFuncionSeguridad } from "../seguridad";
import { Aviso, Encabezado, SelectorProducto, SelectorSucursal, Tabla, useCatalogo, useDatos } from "../ui";

/* ---------- Tipos ---------- */
type Tipo = "INVENTARIABLE" | "SERVICIO" | "COMBO";
interface Presentacion {
  id?: string; nombre: string; factor: string; codigos: string[];
  precios: Partial<Record<"1" | "2" | "3", string | null>>;
  /** % de ganancia sobre la venta (margen); si existe, ese nivel se define por % y el precio se calcula */
  porcentajes?: Partial<Record<"1" | "2" | "3", string | number | null>>;
  /** Precios 2 y 3: "PRECIO1" = el % es un descuento sobre el precio 1 */
  bases?: Partial<Record<"2" | "3", "COSTO" | "PRECIO1">>;
}
interface Ficha {
  id?: string;
  sku: string; nombre: string; nombreCorto: string | null; marca: string | null; categoriaId: string | null; tipo: Tipo;
  impuestoId: string; precioIncluyeItbis: boolean; esPesable: boolean; costoReferencia: string;
  permiteSinExistencia: boolean; precioVariable: boolean; precioVariableMin: string | null; precioVariableMax: string | null;
  controlaLotes: boolean; volumenMl: number | null; gradoAlcohol: number | null; imagen: string | null; activo: boolean; valeConsumos?: number; usaSeries?: boolean; garantiaMeses?: number;
  presentaciones: Presentacion[];
  sucursales: { sucursalId: string; sucursal?: string; existencia?: string; stockMinimo: string; stockMaximo: string | null; ubicacion: string | null; activo: boolean }[];
  proveedores: { proveedorId: string; nombre?: string; codigoProveedor: string | null; ultimoCosto: string | null; principal: boolean }[];
  componentes: { productoId: string; nombre?: string; sku?: string; cantidad: string; unidad?: string; costo?: string }[];
  historialPrecios?: { fecha: string; presentacion: string; nivel: number; anterior: string | null; nuevo: string | null; usuario: string | null }[];
}
interface Auxiliares {
  impuestos: { id: string; nombre: string; tasa: number }[];
  categorias: { id: string; nombre: string; color: string; icono: string | null }[];
  proveedores: { id: string; nombre: string; rnc: string | null }[];
  listas: { nivel: number; nombre: string; descuentoPct?: number }[];
  preciosPorSucursal: boolean;
}
interface FilaLista { id: string; sku: string; barras?: string | null; nombre: string; marca: string | null; tipo: Tipo; activo: boolean; categoria: string | null; colecciones?: string | null; categoriaColor: string | null; precio: string | null; tasa?: string | number; incluye?: boolean; existencia: string; costo: string; presentaciones: string }

const NIVELES = ["1", "2", "3"] as const;
const NOMBRE_NIVEL: Record<string, string> = { "1": "Detalle", "2": "Mayorista", "3": "Distribuidor" };
const TIPOS: { v: Tipo; t: string; d: string }[] = [
  { v: "INVENTARIABLE", t: "Inventariable", d: "Lleva existencia y kardex" },
  { v: "SERVICIO", t: "Servicio", d: "Sin inventario (envío, recarga…)" },
  { v: "COMBO", t: "Combo", d: "Descuenta sus componentes" },
];

/** ¿Existe otro producto con ese código de barras o SKU? Devuelve el nombre del que ya lo tiene. */
async function buscarDuplicado(q: { codigo?: string; sku?: string; excluir?: string | null }) {
  const p = new URLSearchParams();
  if (q.codigo) p.set("codigo", q.codigo);
  if (q.sku) p.set("sku", q.sku);
  if (q.excluir) p.set("excluir", q.excluir);
  return api<{ codigo: { id: string; nombre: string } | null; sku: { id: string; nombre: string } | null }>(`/central/productos/duplicado?${p}`);
}

/* ---------- Cálculos de precio ---------- */
const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
/** Precio de venta sin ITBIS. */
const base = (precio: number, tasa: number, incluye: boolean) => (incluye ? precio / (1 + tasa) : precio);
/** Margen sobre la venta (sin ITBIS). */
const margen = (precio: number, costo: number, tasa: number, incluye: boolean) => {
  const b = base(precio, tasa, incluye);
  return b > 0 && costo > 0 ? ((b - costo) / b) * 100 : null;
};
/** Los precios de venta siempre son múltiplos de 5 (sin centavos): el cálculo por % sube al múltiplo de 5 (o de 10) siguiente, así no se pierde margen.
 *  Precio desde el % de ganancia sobre la venta (margen): venta sin ITBIS = costo ÷ (1 − %), más ITBIS si el precio lo incluye.
 *  Con 25 % de ganancia, el margen que se ve es 25 %. */
const desdePorcentaje = (costo: number, pct: number, tasa: number, incluye: boolean, redondeo: number) => {
  const b = costo / (1 - Math.min(pct, 95) / 100);
  const p = incluye ? b * (1 + tasa) : b;
  return redondeo ? Math.ceil(p / redondeo - 1e-9) * redondeo : Math.round(p * 100) / 100;
};
/** % de ganancia sobre la venta que da un precio (es el mismo margen). */
const sobreCosto = (precio: number, costo: number, tasa: number, incluye: boolean) => margen(precio, costo, tasa, incluye);
/** Descuento sobre el precio 1 (solo precios 2 y 3) */
const esDesc = (p: Presentacion, k: string) => k !== "1" && p.bases?.[k as "2"] === "PRECIO1" && p.porcentajes?.[k as "1"] != null;
/** % de ganancia sobre la venta (margen) */
const esPct = (p: Presentacion, k: string) => p.porcentajes?.[k as "1"] != null && !esDesc(p, k);
/** Precio = precio 1 menos el % de descuento */
const desdePrecio1 = (precio1: number, pct: number) => (Math.round(precio1 * (1 - pct / 100) * 100) / 100).toFixed(2);
/** Recalcula los niveles definidos como descuento sobre el precio 1 */
const derivar = (p: Presentacion): Presentacion => {
  const p1 = n(p.precios["1"]);
  const precios = { ...p.precios };
  for (const k of ["2", "3"] as const) {
    if (esDesc(p, k)) precios[k] = p1 && p.porcentajes![k] !== "" ? desdePrecio1(p1, n(p.porcentajes![k])) : null;
  }
  return { ...p, precios };
};

function fichaNueva(aux: Auxiliares, sucursales: { id: string; nombre: string }[]): Ficha {
  return {
    sku: "", nombre: "", nombreCorto: null, marca: null, categoriaId: null, tipo: "INVENTARIABLE",
    impuestoId: aux.impuestos.find((i) => i.tasa === 0.18)?.id ?? aux.impuestos[0]?.id ?? "", precioIncluyeItbis: true, esPesable: false,
    costoReferencia: "0", permiteSinExistencia: false, precioVariable: false, precioVariableMin: null, precioVariableMax: null,
    controlaLotes: false, volumenMl: null, gradoAlcohol: null, imagen: null, activo: true,
    presentaciones: [{ nombre: "Unidad", factor: "1", codigos: [], precios: {} }],
    sucursales: sucursales.map((s) => ({ sucursalId: s.id, sucursal: s.nombre, existencia: "0", stockMinimo: "0", stockMaximo: null, ubicacion: null, activo: true })),
    proveedores: [], componentes: [],
  };
}

/* =================================================================== */
export function Productos() {
  const [editando, setEditando] = useState<string | "nuevo" | null>(null);
  const [rapido, setRapido] = useState(false);
  const [editarRapido, setEditarRapido] = useState<string | null>(null);
  const [pestanaIni, setPestanaIni] = useState<Pestana | undefined>(undefined);
  const [importar, setImportar] = useState(false);
  const [fotos, setFotos] = useState(false);
  const [borrador, setBorrador] = useState<Ficha | null>(null);
  const [version, setVersion] = useState(0);
  const [creado, setCreado] = useState("");
  const aux = useDatos<Auxiliares>("/central/productos-auxiliares");
  if (!aux.datos) return <div className="cargando">Cargando…</div>;
  return editando
    ? <Editor id={editando === "nuevo" ? null : editando} pestanaInicial={pestanaIni} borrador={editando === "nuevo" ? borrador : null} aux={aux.datos} recargarAux={aux.recargar}
        onCerrar={() => { setEditando(null); setBorrador(null); setPestanaIni(undefined); }} onAbrir={(id) => { setBorrador(null); setEditando(id); }} />
    : (
      <>
        <Listado onAbrir={setEditarRapido} onNuevo={() => setRapido(true)} onImportar={() => setImportar(true)} onFotos={() => setFotos(true)} aux={aux.datos} version={version} creado={creado} />
        {fotos && <FotosProductos onCerrar={() => setFotos(false)} onTerminado={() => setVersion((v) => v + 1)} />}
        {importar && <ImportarProductos aux={aux.datos} recargarAux={aux.recargar} onCerrar={() => setImportar(false)} onTerminado={() => setVersion((v) => v + 1)} />}
        {rapido && (
          <ProductoRapido aux={aux.datos} recargarAux={aux.recargar} onCerrar={() => setRapido(false)}
            onCreado={(nombre) => { setVersion((v) => v + 1); setCreado(`Producto “${nombre}” creado. Las terminales lo reciben en la próxima sincronización.`); setTimeout(() => setCreado(""), 5000); }}
            onCompleta={(b) => { setBorrador(b); setRapido(false); setEditando("nuevo"); }} />
        )}
        {editarRapido && (
          <EditarRapido id={editarRapido} aux={aux.datos} recargarAux={aux.recargar} onCerrar={() => setEditarRapido(null)}
            onFichaCompleta={(pt) => { const i = editarRapido; setPestanaIni(pt); setEditarRapido(null); setEditando(i); }}
            onGuardado={(nombre) => { setVersion((v) => v + 1); setCreado(`Producto “${nombre}” guardado. Las terminales lo reciben en la próxima sincronización.`); setTimeout(() => setCreado(""), 5000); }} />
        )}
      </>
    );
}

/** Cuerpo que se envía al servidor al guardar una ficha (compartido por el editor completo y la edición rápida). */
function cuerpoGuardar(f: Ficha) {
  const cuerpo = {
    ...f,
    nombreCorto: f.nombreCorto || null, marca: f.marca || null,
    precioVariableMin: f.precioVariable ? f.precioVariableMin : null,
    precioVariableMax: f.precioVariable ? f.precioVariableMax : null,
    presentaciones: f.presentaciones.map((p) => ({
      ...p,
      precios: Object.fromEntries(NIVELES.map((k) => [k, p.precios[k] ? (Math.round(n(p.precios[k]) / 5) * 5).toFixed(2) : null])),
      porcentajes: Object.fromEntries(NIVELES.map((k) => [k, (esPct(p, k) || esDesc(p, k)) && p.precios[k] && p.porcentajes![k] !== "" ? n(p.porcentajes![k]) : null])),
      bases: Object.fromEntries((["2", "3"] as const).map((k) => [k, esDesc(p, k) ? "PRECIO1" : "COSTO"])),
    })),
    sucursales: f.sucursales.map(({ sucursalId, stockMinimo, stockMaximo, ubicacion, activo }) => ({ sucursalId, stockMinimo: stockMinimo || "0", stockMaximo: stockMaximo || null, ubicacion: ubicacion || null, activo })),
    proveedores: f.proveedores.map(({ proveedorId, codigoProveedor, ultimoCosto, principal }) => ({ proveedorId, codigoProveedor: codigoProveedor || null, ultimoCosto: ultimoCosto || null, principal })),
    componentes: f.componentes.map(({ productoId, cantidad }) => ({ productoId, cantidad })),
    costoReferencia: String(n(f.costoReferencia)),
  };
  delete (cuerpo as any).historialPrecios;
  return cuerpo;
}

/* ---------- Listado ---------- */
function Listado({ onAbrir, onNuevo, onImportar, onFotos, aux, version, creado }: { onAbrir: (id: string | "nuevo") => void; onNuevo: () => void; onImportar: () => void; onFotos: () => void; aux: Auxiliares; version: number; creado: string }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("");
  const [coleccion, setColeccion] = useState("");
  const colecciones = useDatos<{ id: string; nombre: string }[]>("/central/colecciones");
  const [estado, setEstado] = useState("activos");
  const { sucursales } = useCatalogo();
  // Productos y existencia de UNA sucursal (la caja solo vende lo que hay en SU almacén). La existencia de todas se ve en Inventario.
  // Abre en la sucursal desde la que se entra (la de este servidor); se puede cambiar a otra sin que se recuerde para la próxima vez
  const [suc, setSucursal] = useState<string>(() => sucursalPropia() ?? "");
  const sucValida = sucursales.find((s) => s.id === suc)?.id ?? sucursales.find((s) => s.id === sucursalPropia())?.id ?? sucursales[0]?.id ?? "";
  const elegirSucursal = setSucursal;
  const [buscar, setBuscar] = useState("");
  useEffect(() => { const t = setTimeout(() => setBuscar(q), 250); return () => clearTimeout(t); }, [q]);
  const ruta = `/central/productos?estado=${estado}${buscar ? `&q=${encodeURIComponent(buscar)}` : ""}${cat ? `&categoriaId=${cat}` : ""}${coleccion ? `&coleccionId=${coleccion}` : ""}${sucValida ? `&sucursalId=${sucValida}` : ""}`;
  const { datos, error, recargar } = useDatos<FilaLista[]>(ruta);
  useEffect(() => { if (version) recargar(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps
  const resumen = useDatos<{ productos: number; inventariables: number; conExistencia: number; sinExistencia: number; unidades: string; valor: string }>(sucValida ? `/central/productos/resumen?sucursalId=${sucValida}` : null);
  useEffect(() => { if (version) resumen.recargar(); }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <Encabezado titulo="Productos" descripcion="Ficha, códigos, los 3 niveles de precio, proveedores y combos. Aquí ve los productos y la existencia de una sucursal; la de todas está en Inventario.">
        <button className="boton" onClick={onFotos} title="Buscar en internet la foto de los productos sin foto, por su código de barras">Buscar fotos</button>
        <button className="boton" onClick={onImportar} title="Cargar su inventario desde Excel o CSV">Importar desde Excel</button>
        <button className="boton primario" onClick={onNuevo}>Nuevo producto</button>
      </Encabezado>
      <div className="filtros">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, SKU, marca o código de barras" style={{ width: 320 }} />
        <select value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="">Todas las categorías</option>
          {aux.categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
        {!!colecciones.datos?.length && (
          <select value={coleccion} onChange={(e) => setColeccion(e.target.value)} aria-label="Colección">
            <option value="">Todas las colecciones</option>
            {colecciones.datos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        )}
        <select value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="activos">Activos</option><option value="inactivos">Inactivos</option><option value="todos">Todos</option>
        </select>
        {sucursales.length > 1 && <SelectorSucursal valor={sucValida} onCambio={elegirSucursal} todas={false} />}
        <span className="suave pequeno">{datos ? `${datos.length} producto(s)` : ""}</span>
      </div>
      {resumen.datos && (
        <div className="resumen-sucursal" style={{ display: "flex", flexWrap: "wrap", gap: "8px 24px", margin: "4px 0 12px" }}>
          <span><b>{resumen.datos.productos.toLocaleString("es-DO")}</b> <span className="suave">productos en {sucursales.find((s) => s.id === sucValida)?.nombre ?? "la sucursal"}</span></span>
          <span><b>{resumen.datos.conExistencia.toLocaleString("es-DO")}</b> <span className="suave">con existencia</span></span>
          <span><b className={resumen.datos.sinExistencia ? "texto-alerta" : ""}>{resumen.datos.sinExistencia.toLocaleString("es-DO")}</b> <span className="suave">sin existencia</span></span>
          <span><b>{num(resumen.datos.unidades, 0)}</b> <span className="suave">unidades</span></span>
          <span><b>{rd(resumen.datos.valor)}</b> <span className="suave">valor al costo</span></span>
        </div>
      )}
      <Aviso texto={error} />
      {creado && <Aviso texto={creado} tipo="ok" />}
      {datos && (
        <Tabla
          tarjetas
          filas={datos}
          clave={(f) => f.id}
          vacio={buscar ? `Ningún producto coincide con “${buscar}”.` : "Todavía no hay productos. Cree el primero con “Nuevo producto”."}
          columnas={[
            { titulo: "Producto", valor: (f) => (
              <button className="fila-producto" onClick={() => onAbrir(f.id)}>
                <i style={{ background: f.categoriaColor ?? "var(--borde-fuerte)" }} />
                <span><b>{f.nombre}</b><small className="suave">{[f.barras || f.sku, f.marca, f.categoria, f.colecciones].filter(Boolean).join("  ·  ")}</small></span>
              </button>
            ) },
            { titulo: "Tipo", ocultoMovil: true, valor: (f) => <span className={"pastilla t-" + f.tipo.toLowerCase()}>{TIPOS.find((t) => t.v === f.tipo)?.t}</span> },
            { titulo: "Venta", der: true, valor: (f) => (f.precio ? rd(f.precio) : <span className="texto-alerta">Sin precio</span>) },
            { titulo: "Costo", der: true, valor: (f) => rd(f.costo) },
            { titulo: "Margen", der: true, valor: (f) => {
              const m = margen(n(f.precio), n(f.costo), n(f.tasa), f.incluye ?? true);
              return m === null ? <span className="suave">—</span> : <span className={m < 10 ? "texto-alerta" : m >= 25 ? "texto-ok" : ""} title="Ganancia sobre la venta sin ITBIS">{m.toFixed(1)}%</span>;
            } },
            { titulo: sucValida ? `Existencia · ${sucursales.find((s) => s.id === sucValida)?.nombre ?? ""}` : "Existencia", der: true, valor: (f) => (f.tipo === "INVENTARIABLE" ? num(f.existencia, Number(f.existencia) % 1 ? 2 : 0) : <span className="suave">—</span>) },
            { titulo: "Estado", ocultoMovil: true, valor: (f) => (f.activo ? <span className="texto-ok">Activo</span> : <span className="suave">Inactivo</span>) },
          ]}
        />
      )}
    </>
  );
}

/* ---------- Editor ---------- */
type Pestana = "principal" | "general" | "precios" | "inventario" | "proveedores" | "combo";

function Editor({ id, borrador, pestanaInicial, aux, recargarAux, onCerrar, onAbrir }: { id: string | null; pestanaInicial?: Pestana; borrador?: Ficha | null; aux: Auxiliares; recargarAux: () => void; onCerrar: () => void; onAbrir: (id: string) => void }) {
  const { sucursales, productos } = useCatalogo();
  const [f, setF] = useState<Ficha | null>(id ? null : borrador ?? fichaNueva(aux, sucursales));
  const [pestana, setPestana] = useState<Pestana>(pestanaInicial ?? "principal");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" | "info" } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [sucio, setSucio] = useState(!id && !!borrador);
  const [tipoNegocio, setTipoNegocio] = useState("");
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((r) => setTipoNegocio(r.tipoNegocio)).catch(() => {}); }, []);

  useEffect(() => {
    if (!id) return;
    api<Ficha>(`/central/productos/${id}`).then((d) => { setF({ ...d, costoReferencia: String(Number(d.costoReferencia).toFixed(2)) }); setSucio(false); }).catch((e) => setMsg({ t: e.message, tipo: "error" }));
  }, [id]);
  if (!f) return <div className="cargando">Cargando…</div>;

  const refrescarExistencia = async () => {
    if (!id) return;
    const d = await api<Ficha>(`/central/productos/${id}`);
    setF((cur) => cur && { ...cur, sucursales: cur.sucursales.map((s) => ({ ...s, existencia: d.sucursales.find((x) => x.sucursalId === s.sucursalId)?.existencia ?? s.existencia })) });
  };
  const cambiar = (p: Partial<Ficha>) => { setF({ ...f, ...p }); setSucio(true); };
  const tasa = aux.impuestos.find((i) => i.id === f.impuestoId)?.tasa ?? 0;
  const costoUnidad = n(f.costoReferencia);

  const guardar = async () => {
    setGuardando(true);
    setMsg(null);
    try {
      const cuerpo = cuerpoGuardar(f);
      const r = await api<{ id: string }>(id ? `/central/productos/${id}` : "/central/productos", { metodo: id ? "PUT" : "POST", cuerpo });
      setSucio(false);
      if (!id) onAbrir(r.id);
      else { const d = await api<Ficha>(`/central/productos/${id}`); setF({ ...d, costoReferencia: String(Number(d.costoReferencia).toFixed(2)) }); }
      setMsg({ t: "Producto guardado. Las terminales lo reciben en la próxima sincronización.", tipo: "ok" });
    } catch (e) {
      setMsg({ t: (e as Error).message, tipo: "error" });
    } finally {
      setGuardando(false);
    }
  };

  const duplicar = async () => {
    if (!id) return;
    try {
      const r = await api<{ id: string }>(`/central/productos/${id}/duplicar`, { metodo: "POST", cuerpo: {} });
      onAbrir(r.id);
      setMsg({ t: "Copia creada. Cambie el nombre, el SKU y los códigos de barra.", tipo: "info" });
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  const pestanas: { id: Pestana; t: string }[] = [
    { id: "principal", t: "Principal" }, { id: "general", t: "Más datos" }, { id: "precios", t: "Precios" },
    ...(f.tipo === "INVENTARIABLE" ? [{ id: "inventario" as const, t: "Inventario" }] : []),
    { id: "proveedores", t: "Proveedores" },
  ];

  return (
    <>
      <div className="migas"><button className="enlace" onClick={() => (!sucio || confirm("Hay cambios sin guardar. ¿Salir?")) && onCerrar()}>Productos</button><span>/</span><span>{id ? f.nombre || "Producto" : "Nuevo producto"}</span></div>
      <Encabezado titulo={id ? f.nombre : "Nuevo producto"} descripcion={id ? `SKU ${f.sku}` : "Escanee el código para buscarlo, o complete la ficha."}>
        {id && <button className="boton" onClick={duplicar} title="Para variantes: otro sabor, otro tamaño">Duplicar</button>}
        <button className="boton primario" disabled={guardando || !sucio} onClick={guardar}>{guardando ? "Guardando…" : id ? "Guardar cambios" : "Crear producto"}</button>
      </Encabezado>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}

      <div className="editor-producto">
        <div>
          <div className="pestanas">
            {pestanas.map((p) => <button key={p.id} className={pestana === p.id ? "activa" : ""} onClick={() => setPestana(p.id)}>{p.t}</button>)}
          </div>
          {pestana === "principal" && <Principal f={f} cambiar={cambiar} nuevo={!id} id={id} setMsg={setMsg} tasa={tasa} />}
          {pestana === "principal" && f.tipo === "COMBO" && <ComboFicha f={f} cambiar={cambiar} productos={productos} id={id} tasa={tasa} />}
          {pestana === "general" && <General f={f} cambiar={cambiar} id={id} aux={aux} recargarAux={recargarAux} setMsg={setMsg} />}
          {pestana === "general" && id && tipoNegocio === "MUEBLERIA" && <ColeccionesProducto productoId={id} />}
          {pestana === "precios" && <PreciosFicha f={f} cambiar={cambiar} tasa={tasa} costo={costoUnidad} aux={aux} />}
          {pestana === "inventario" && <InventarioFicha f={f} cambiar={cambiar} id={id} tipo={f.tipo} alAgregar={refrescarExistencia} />}
          {pestana === "proveedores" && <ProveedoresFicha f={f} cambiar={cambiar} aux={aux} recargarAux={recargarAux} />}
        </div>
      </div>
    </>
  );
}

/* ---------- Principal ---------- */
function ZonaImagen({ f, cambiar }: { f: Ficha; cambiar: (p: Partial<Ficha>) => void }) {
  const [errImg, setErrImg] = useState("");
  const subir = (archivo: File) => {
    setErrImg("");
    const lector = new FileReader();
    lector.onload = () => {
      const img = new Image();
      img.onload = () => {
        // Se reduce a 320 px en WebP: liviano para sincronizar a las cajas
        const lado = 320, k = Math.min(1, lado / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
        cambiar({ imagen: cv.toDataURL("image/webp", 0.82) });
      };
      img.onerror = () => setErrImg("No se pudo leer la imagen.");
      img.src = String(lector.result);
    };
    lector.readAsDataURL(archivo);
  };
  return (
    <div className="campo">
      <span>Imagen {f.imagen && <button type="button" className="enlace" onClick={() => cambiar({ imagen: null })}>Quitar</button>}</span>
      <label className="zona-imagen">
        {f.imagen ? <img src={f.imagen} alt="" /> : <span className="suave">Arrastre o elija una foto<br /><small>Se ajusta sola a 320 px</small></span>}
        <input type="file" accept="image/*" onChange={(e) => e.target.files?.[0] && subir(e.target.files[0])} />
      </label>
      <Aviso texto={errImg} />
    </div>
  );
}

function Principal({ f, cambiar, nuevo, id, setMsg, tasa }: {
  f: Ficha; cambiar: (p: Partial<Ficha>) => void; nuevo: boolean; id?: string | null; tasa: number;
  setMsg: (m: { t: string; tipo: "ok" | "error" | "info" } | null) => void;
}) {
  const [codigo, setCodigo] = useState("");
  const buscarCodigo = async () => {
    const c = codigo.trim();
    if (!/^\d{6,14}$/.test(c)) return setMsg({ t: "El código debe tener de 6 a 14 dígitos.", tipo: "error" });
    try {
      const r = await api<{ existe: boolean; producto?: { nombre: string }; sugerencia?: { nombre: string | null; marca: string | null; imagen: string | null; fuente: string } | null; sinConexion?: boolean }>(`/central/productos/codigo/${c}`);
      const pres = [...f.presentaciones];
      if (r.existe) return setMsg({ t: `Ese código ya pertenece a “${r.producto!.nombre}”.`, tipo: "error" });
      pres[0] = { ...pres[0], codigos: [...new Set([...pres[0].codigos, c])] };
      const s = r.sugerencia;
      cambiar({
        presentaciones: pres,
        sku: f.sku || c,
        ...(s ? { nombre: f.nombre || s.nombre || "", marca: f.marca || s.marca, imagen: f.imagen || s.imagen } : {}),
      });
      setCodigo("");
      setMsg(s ? { t: `Datos sugeridos por ${s.fuente}. Revíselos antes de guardar.`, tipo: "info" }
        : { t: r.sinConexion ? "Sin internet para buscar el código. Se agregó a la ficha; complete los datos." : "Código nuevo agregado. No hay datos públicos para él; complete la ficha.", tipo: "info" });
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  const p0 = f.presentaciones[0];
  const fijarPres = (x: Partial<Presentacion>) => cambiar({ presentaciones: f.presentaciones.map((y, j) => (j === 0 ? { ...y, ...x } : y)) });
  const fijarSuc = (i: number, x: Partial<Ficha["sucursales"][number]>) => cambiar({ sucursales: f.sucursales.map((y, j) => (j === i ? { ...y, ...x } : y)) });
  const sinStock = f.tipo !== "INVENTARIABLE";
  return (
    <>
      {nuevo && (
        <div className="panel alta-rapida">
          <label className="campo flex"><span>Alta rápida: escanee el código para traer nombre e imagen</span>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} placeholder="Escanee o escriba el código" inputMode="numeric"
              onKeyDown={(e) => e.key === "Enter" && buscarCodigo()} autoFocus />
          </label>
          <button className="boton" onClick={buscarCodigo} disabled={!codigo}>Buscar</button>
        </div>
      )}
      <div className="panel">
        <div className="tipos-producto">
          {TIPOS.map((t) => (
            <button key={t.v} className={f.tipo === t.v ? "activo" : ""} onClick={() => cambiar({ tipo: t.v })}>
              <b>{t.t}</b><small>{t.d}</small>
            </button>
          ))}
        </div>
        <div className="principal-cuerpo">
          <div className="principal-datos">
          <div className="campo codigos"><span>Código de barras</span>
            <Codigos valores={p0.codigos} excluir={id ?? null} onCambio={(codigos) => fijarPres({ codigos })} />
            <small className="suave">Escanee el código del producto. Puede agregar varios.</small>
          </div>
          <label className="campo"><span>Nombre</span><input value={f.nombre} onChange={(e) => cambiar({ nombre: e.target.value })} /></label>
          <div className="dos-col precios-compactos">
            <label className="campo"><span>Precio de costo (sin ITBIS)</span>
              <input className="numero" inputMode="decimal" value={f.costoReferencia} disabled={f.tipo === "COMBO"} onChange={(e) => cambiar({ costoReferencia: e.target.value.replace(/[^\d.]/g, "") })} />
              <small className="suave">{f.tipo === "COMBO" ? "Suma del costo de sus componentes." : "Con existencia, el costo real lo calcula el kardex."}</small>
            </label>
            <label className="campo"><span>Precio de venta {f.precioIncluyeItbis && tasa > 0 ? "(con ITBIS)" : ""}</span>
              <input className="numero" inputMode="decimal" value={p0.precios["1"] ?? ""} disabled={f.precioVariable}
                onChange={(e) => fijarPres({ precios: { ...p0.precios, "1": e.target.value.replace(/[^\d.]/g, "") }, porcentajes: { ...p0.porcentajes, "1": null } })} />
              <small className="suave">{f.precioVariable ? "Precio variable: lo escribe la cajera." : "Los precios 2 y 3 están en la pestaña Precios."}</small>
            </label>
          </div>
          </div>
          <ZonaImagen f={f} cambiar={cambiar} />
        </div>
        {!sinStock && (
          <table className="tabla tabla-edicion">
            <thead><tr><th>Sucursal</th><th className="der">Stock</th><th className="der">Cantidad mínima</th></tr></thead>
            <tbody>
              {f.sucursales.map((s, i) => (
                <tr key={s.sucursalId}>
                  <td><b>{s.sucursal}</b></td>
                  <td className="der"><b>{num(s.existencia, n(s.existencia) % 1 ? 2 : 0)}</b></td>
                  <td className="der" style={{ width: 130 }}><input className="numero" inputMode="decimal" value={s.stockMinimo} onChange={(e) => fijarSuc(i, { stockMinimo: e.target.value.replace(/[^\d.]/g, "") })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!sinStock && <p className="suave pequeno">{nuevo ? "El stock inicial se agrega después de crear el producto (pestaña Inventario › Agregar existencia), para que el kardex cuadre." : "El stock cambia con compras, ventas, ajustes o «Agregar existencia» en la pestaña Inventario."}</p>}
      </div>
    </>
  );
}

/* ---------- Más datos ---------- */
function General({ f, cambiar, id, aux, recargarAux, setMsg }: {
  id?: string | null;
  f: Ficha; cambiar: (p: Partial<Ficha>) => void; aux: Auxiliares; recargarAux: () => void; nuevo?: boolean;
  setMsg?: (m: { t: string; tipo: "ok" | "error" | "info" } | null) => void;
}) {
  const [nuevaCat, setNuevaCat] = useState<string | null>(null);
  const [skuDup, setSkuDup] = useState<string | null>(null);
  // Cada tipo de negocio ve solo las funciones de ficha que le tocan (lo que el producto ya tenga guardado sigue visible)
  const [tipoNeg, setTipoNeg] = useState("");
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((r) => setTipoNeg(r.tipoNegocio)).catch(() => {}); }, []);
  const verVale = funcionProductoDisponible("valeConsumos", tipoNeg) || !!f.valeConsumos;
  const verSeries = funcionProductoDisponible("seriesGarantia", tipoNeg) || !!f.usaSeries || !!f.garantiaMeses;
  const verTragos = funcionProductoDisponible("tragos", tipoNeg);
  const esLicor = /licor|ron|whisky|vino|cerveza|vodka|alcohol/i.test(aux.categorias.find((c) => c.id === f.categoriaId)?.nombre ?? "");

  const crearCategoria = async () => {
    if (!nuevaCat?.trim()) return;
    try {
      const r = await api<{ id: string }>("/central/categorias", { cuerpo: { nombre: nuevaCat.trim() } });
      recargarAux();
      cambiar({ categoriaId: r.id });
      setNuevaCat(null);
    } catch (e) { setMsg?.({ t: (e as Error).message, tipo: "error" }); }
  };

  return (
    <>
      <div className="panel">
        <div className="dos-col">
          <label className="campo"><span>Nombre en el ticket <em className="suave">({(f.nombreCorto || f.nombre).length}/32)</em></span>
            <input value={f.nombreCorto ?? ""} maxLength={32} onChange={(e) => cambiar({ nombreCorto: e.target.value })} placeholder={f.nombre.slice(0, 32) || "Corto, para el papel de 80 mm"} /></label>
        </div>
        <div className="tres-col">
          <label className="campo"><span>SKU / código interno</span><input value={f.sku} onChange={(e) => { cambiar({ sku: e.target.value.toUpperCase() }); setSkuDup(null); }}
            onBlur={async () => { if (!f.sku.trim()) return; try { const r = await buscarDuplicado({ sku: f.sku.trim(), excluir: id ?? null }); setSkuDup(r.sku?.nombre ?? null); } catch { /* el servidor lo comprueba al guardar */ } }} />
            {skuDup && <div className="aviso-linea error" role="alert">⚠ El SKU <b className="mono">{f.sku}</b> ya existe: pertenece al producto <b>“{skuDup}”</b>.</div>}
          </label>
          <label className="campo"><span>Marca</span><input value={f.marca ?? ""} onChange={(e) => cambiar({ marca: e.target.value })} /></label>
          <label className="campo"><span>Categoría</span>
            {nuevaCat === null ? (
              <select value={f.categoriaId ?? ""} onChange={(e) => (e.target.value === "+" ? setNuevaCat("") : cambiar({ categoriaId: e.target.value || null }))}>
                <option value="">Sin categoría</option>
                {aux.categorias.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                <option value="+">+ Nueva categoría…</option>
              </select>
            ) : (
              <span className="en-linea"><input autoFocus value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && crearCategoria()} placeholder="Nombre" />
                <button className="boton" onClick={crearCategoria}>Crear</button><button className="boton fantasma" onClick={() => setNuevaCat(null)}>✕</button></span>
            )}
          </label>
        </div>
        <div className="tres-col">
          <label className="campo"><span>ITBIS</span>
            <select value={f.impuestoId} onChange={(e) => cambiar({ impuestoId: e.target.value })}>
              {aux.impuestos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
            </select>
          </label>
          <label className="campo"><span>Estado</span>
            <select value={f.activo ? "1" : "0"} onChange={(e) => cambiar({ activo: e.target.value === "1" })}><option value="1">Activo</option><option value="0">Inactivo (no se vende)</option></select>
          </label>
        </div>
      </div>

      <div className="panel">
        <div className="encabezado-sub"><h3>En la caja</h3></div>
        <div className="reglas">
          <Regla v={f.esPesable} on={(v) => cambiar({ esPesable: v })} t="Se vende por peso" d="Balanza o etiqueta de peso; precio por libra." />
          <Regla v={f.precioVariable} on={(v) => cambiar({ precioVariable: v })} t="Precio variable" d="La cajera escribe el precio dentro de un rango (varios, recargas)." />
          {f.precioVariable && (
            <div className="dos-col sub-regla">
              <label className="campo"><span>Mínimo</span><input className="numero" inputMode="decimal" value={f.precioVariableMin ?? ""} onChange={(e) => cambiar({ precioVariableMin: e.target.value.replace(/[^\d.]/g, "") })} /></label>
              <label className="campo"><span>Máximo</span><input className="numero" inputMode="decimal" value={f.precioVariableMax ?? ""} onChange={(e) => cambiar({ precioVariableMax: e.target.value.replace(/[^\d.]/g, "") })} /></label>
            </div>
          )}
          {f.tipo === "INVENTARIABLE" && (
            <Regla v={f.permiteSinExistencia} on={(v) => cambiar({ permiteSinExistencia: v })} t="Permitir facturar sin existencia" d="Apagado (lo normal): si no hay existencia, la caja agrega solo lo que queda y avisa; en 0 no se factura. Encendido: factura aunque el sistema diga 0." />
          )}
          {f.tipo === "INVENTARIABLE" && (
            <Regla v={f.controlaLotes} on={(v) => cambiar({ controlaLotes: v })} t="Controla lotes y vencimiento" d="Lácteos, embutidos, medicinas." />
          )}
        </div>
        {(esLicor || f.volumenMl || f.gradoAlcohol) && (
          <div className="dos-col">
            <label className="campo"><span>Contenido (ml)</span><input className="numero" inputMode="numeric" value={f.volumenMl ?? ""} onChange={(e) => cambiar({ volumenMl: e.target.value ? Number(e.target.value.replace(/\D/g, "")) : null })} /></label>
            <label className="campo"><span>Grado alcohólico (%)</span><input className="numero" inputMode="decimal" value={f.gradoAlcohol ?? ""} onChange={(e) => cambiar({ gradoAlcohol: e.target.value ? Number(e.target.value.replace(/[^\d.]/g, "")) : null })} /></label>
          </div>
        )}
      </div>

      {(verVale || verSeries) && <div className="panel">
        {verVale && <>
        <label className="campo" style={{ maxWidth: 420 }}><span>Consumos incluidos (vale) <span className="suave">· para entradas con tragos; 0 = sin vale</span></span>
          <input className="numero" inputMode="numeric" value={f.valeConsumos ? String(f.valeConsumos) : ""} placeholder="0"
            onChange={(e) => cambiar({ valeConsumos: Math.min(20, Number(e.target.value.replace(/\D/g, "")) || 0) })} /></label>
        {!!f.valeConsumos && <p className="suave" style={{ margin: "4px 0 0" }}>Cada unidad vendida imprime un vale de {f.valeConsumos} consumo(s) que se canjea en la barra (solo en negocios con cuentas; no se vende sin servidor).</p>}
        </>}
        {verSeries && <>
              <label className="campo" style={{ maxWidth: 420, marginTop: 12 }}><span>Garantía (meses) <span className="suave">· 0 = sin garantía</span></span>
          <input className="numero" inputMode="numeric" value={f.garantiaMeses ? String(f.garantiaMeses) : ""} placeholder="0"
            onChange={(e) => cambiar({ garantiaMeses: Math.min(120, Number(e.target.value.replace(/\D/g, "")) || 0) })} /></label>
        <label className="en-linea" style={{ marginTop: 8 }}><input type="checkbox" checked={!!f.usaSeries} onChange={(e) => cambiar({ usaSeries: e.target.checked })} /> Lleva número de serie / IMEI (se pide uno por unidad al facturar)</label>
        </>}
      </div>}

      <FarmaciaProducto id={id ?? null} />

      <div className="panel">
        <div className="encabezado-sub">
          <h3>Presentaciones y códigos de barra</h3>
          <button className="boton" onClick={() => cambiar({ presentaciones: [...f.presentaciones, { nombre: "Caja", factor: "12", codigos: [], precios: {} }] })}>Agregar presentación</button>
        </div>
        {verTragos && f.presentaciones.length === 1 && !f.esPesable && <MedidasLicor principal={f.presentaciones[0]} onAplicar={(pres) => cambiar({ presentaciones: pres })} />}
        {f.presentaciones.length === 1 && !f.esPesable && <FraccionFarmacia principal={f.presentaciones[0]} onAplicar={(pres) => cambiar({ presentaciones: pres })} />}
        {f.presentaciones.map((p, i) => (
          <div key={p.id ?? i} className="presentacion">
            <label className="campo"><span>{i === 0 ? "Principal" : "Presentación"}</span><input value={p.nombre} onChange={(e) => cambiar({ presentaciones: f.presentaciones.map((x, j) => (j === i ? { ...x, nombre: e.target.value } : x)) })} /></label>
            <label className="campo"><span>Unidades</span><input className="numero" inputMode="decimal" value={p.factor} disabled={i === 0 && !f.esPesable}
              onChange={(e) => cambiar({ presentaciones: f.presentaciones.map((x, j) => (j === i ? { ...x, factor: e.target.value.replace(/[^\d.]/g, "") } : x)) })} /></label>
            {i > 0 && <div className="campo codigos"><span>Códigos de barra</span>
              <Codigos valores={p.codigos} onCambio={(codigos) => cambiar({ presentaciones: f.presentaciones.map((x, j) => (j === i ? { ...x, codigos } : x)) })} />
            </div>}
            {i > 0 && <button className="boton fantasma quitar" title="Quitar presentación" onClick={() => cambiar({ presentaciones: f.presentaciones.filter((_, j) => j !== i) })}>✕</button>}
          </div>
        ))}
      </div>
    </>
  );
}

function Regla({ v, on, t, d, aviso }: { v: boolean; on: (v: boolean) => void; t: string; d: string; aviso?: string }) {
  return (
    <label className={"regla" + (v ? " activa" : "")}>
      <input type="checkbox" checked={v} onChange={(e) => on(e.target.checked)} />
      <span><b>{t}</b><small>{d}</small>{aviso && <em>{aviso}</em>}</span>
    </label>
  );
}

function Codigos({ valores, onCambio, excluir }: { valores: string[]; onCambio: (v: string[]) => void; excluir?: string | null }) {
  const [t, setT] = useState("");
  const [dup, setDup] = useState<{ codigo: string; nombre: string } | null>(null);
  const agregar = async () => {
    const c = t.trim();
    setT("");
    if (!c || valores.includes(c)) return;
    try {
      const r = await buscarDuplicado({ codigo: c, excluir });
      if (r.codigo) { setDup({ codigo: c, nombre: r.codigo.nombre }); return; } // ya es de otro producto: no se agrega
    } catch { /* sin conexión: el servidor lo vuelve a comprobar al guardar */ }
    setDup(null);
    onCambio([...valores, c]);
  };
  return (
    <>
      <div className="codigos-caja">
        {valores.map((c) => <span key={c} className="chip-codigo mono">{c}<button onClick={() => onCambio(valores.filter((x) => x !== c))} aria-label={`Quitar ${c}`}>×</button></span>)}
        <input value={t} onChange={(e) => { setT(e.target.value); setDup(null); }} placeholder={valores.length ? "Otro código" : "Escanee aquí"}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Tab" || e.key === ",") { if (t.trim()) { e.preventDefault(); agregar(); } } }} onBlur={agregar} />
      </div>
      {dup && <div className="aviso-linea error" role="alert">⚠ El código <b className="mono">{dup.codigo}</b> ya existe: pertenece al producto <b>“{dup.nombre}”</b>. No se agregó.</div>}
    </>
  );
}

/* ---------- Precios ---------- */
/**
 * Cada nivel se define por monto (RD$) o por % de ganancia sobre la venta.
 * Con %, el precio se calcula y se guarda ya hecho: la caja siempre lee un monto.
 */
function PreciosFicha({ f, cambiar, tasa, costo, aux }: { f: Ficha; cambiar: (p: Partial<Ficha>) => void; tasa: number; costo: number; aux: Auxiliares }) {
  const [porNivel, setPorNivel] = useState<Record<string, string>>({ "1": "40", "2": "30", "3": "25" });
  const [redondeo, setRedondeo] = useState(5);
  const calc = (costoP: number, pct: number) => desdePorcentaje(costoP, pct, tasa, f.precioIncluyeItbis, redondeo).toFixed(2);

  const cambiarNivel = (i: number, k: string, cambio: { precio?: string | null; pct?: string | number | null; base?: "COSTO" | "PRECIO1" }) =>
    cambiar({
      presentaciones: f.presentaciones.map((x, j) => (j !== i ? x : derivar({
        ...x,
        precios: "precio" in cambio ? { ...x.precios, [k]: cambio.precio } : x.precios,
        porcentajes: "pct" in cambio ? { ...x.porcentajes, [k]: cambio.pct } : x.porcentajes,
        bases: "base" in cambio && k !== "1" ? { ...x.bases, [k]: cambio.base } : x.bases,
      }))),
    });

  const alternar = (i: number, k: string, modo: "monto" | "costo" | "precio1") => {
    const p = f.presentaciones[i];
    if (modo === "monto") return cambiarNivel(i, k, { pct: null, base: "COSTO" });
    if (modo === "precio1") {
      // Se parte del descuento que ya da el precio actual respecto al precio 1
      const p1 = n(p.precios["1"]), actual = n(p.precios[k as "1"]);
      const d = p1 > 0 && actual > 0 ? Math.max(0, Math.round((1 - actual / p1) * 1000) / 10) : null;
      return cambiarNivel(i, k, { pct: d === null ? "" : String(d), base: "PRECIO1" });
    }
    // Al pasar a %, se parte del % que ya da el precio actual
    const actual = sobreCosto(n(p.precios[k as "1"]), costo * n(p.factor), tasa, f.precioIncluyeItbis);
    cambiarNivel(i, k, { pct: actual === null ? "" : String(Math.round(actual * 10) / 10), base: "COSTO" });
  };

  const aplicarATodas = () => {
    if (!costo) return;
    cambiar({
      presentaciones: f.presentaciones.map((p) => derivar({
        ...p,
        precios: Object.fromEntries(NIVELES.map((k) => [k, porNivel[k] ? calc(costo * n(p.factor), n(porNivel[k])) : p.precios[k] ?? null])),
        porcentajes: Object.fromEntries(NIVELES.map((k) => [k, porNivel[k] ? porNivel[k] : p.porcentajes?.[k] ?? null])),
        bases: Object.fromEntries((["2", "3"] as const).map((k) => [k, porNivel[k] ? "COSTO" : p.bases?.[k] ?? "COSTO"])),
      })),
    });
  };

  const recalcularTodo = () =>
    cambiar({
      presentaciones: f.presentaciones.map((p) => derivar({
        ...p,
        precios: Object.fromEntries(NIVELES.map((k) => [k, esPct(p, k) && p.porcentajes![k] !== "" ? calc(costo * n(p.factor), n(p.porcentajes![k])) : p.precios[k] ?? null])),
      })),
    });
  // Precios por % que ya no coinciden con el costo actual (subió o bajó el costo)
  const desfasados = costo > 0 && f.presentaciones.some((p) => NIVELES.some((k) =>
    esPct(p, k) && p.porcentajes![k] !== "" && p.precios[k] && (() => {
      // Exacto en centavos; el guardado puede estar redondeado hacia arriba hasta RD$10
      const exacto = desdePorcentaje(costo * n(p.factor), n(p.porcentajes![k]), tasa, f.precioIncluyeItbis, 0);
      const guardado = n(p.precios[k]);
      return guardado < exacto - 0.01 || guardado > exacto + 10;
    })()));

  return (
    <>
      <div className="panel">
        <div className="encabezado-sub">
          <h3>Precio de venta</h3>
          <div className="fila-ajustes-precio">
            <label className="en-linea-campo"><span className="suave">Redondear a</span>
              <select value={redondeo} onChange={(e) => setRedondeo(Number(e.target.value))}>
                <option value={5}>Múltiplo de 5</option><option value={10}>Múltiplo de 10</option>
              </select>
            </label>
            <label className="interruptor pequeno"><input type="checkbox" checked={f.precioIncluyeItbis} onChange={(e) => cambiar({ precioIncluyeItbis: e.target.checked })} />Incluye ITBIS ({Math.round(tasa * 100)} %)</label>
          </div>
        </div>
        <p className="suave pequeno">Defina cada precio por <b>monto</b> o por <b>% de ganancia sobre la venta</b>. Los precios 2 y 3 también pueden ser un <b>% de descuento sobre el precio 1</b> y se recalculan solos cuando éste cambie.</p>
        {f.precioVariable && <Aviso tipo="info" texto={`Precio variable: la cajera lo escribe entre ${rd(f.precioVariableMin)} y ${rd(f.precioVariableMax)}. El precio de aquí se propone por defecto.`} />}
        {desfasados && (
          <div className="aviso-linea info fila-aviso">
            <span>El costo cambió: hay precios por % que ya no dan la ganancia indicada.</span>
            <button className="boton" onClick={recalcularTodo}>Recalcular con el costo actual</button>
          </div>
        )}
        {f.presentaciones.map((p, i) => {
          const costoP = costo * n(p.factor);
          return (
            <div key={p.id ?? i} className="bloque-precios">
              <div className="bloque-titulo"><b>{p.nombre}</b>{n(p.factor) !== 1 && <span className="suave"> · {num(p.factor)} unidades</span>}<span className="suave flex der">Costo {rd(costoP)}</span></div>
              <table className="tabla tabla-edicion tabla-precios">
                <thead><tr><th>Nivel</th><th>Definir por</th><th className="der">Valor</th><th className="der">Precio de venta</th><th className="der">Ganancia</th><th className="der">Margen s/venta</th></tr></thead>
                <tbody>
                  {(["1"] as const).map((k) => {
                    const pct = esPct(p, k);
                    const desc = esDesc(p, k);
                    const v = p.precios[k] ?? "";
                    const pr = n(v);
                    const b = base(pr, tasa, f.precioIncluyeItbis);
                    const m = margen(pr, costoP, tasa, f.precioIncluyeItbis);
                    const sc = sobreCosto(pr, costoP, tasa, f.precioIncluyeItbis);
                    const bajo = pr > 0 && costoP > 0 && b < costoP;
                    const nombreNivel = (aux.listas.find((l) => String(l.nivel) === k)?.nombre ?? NOMBRE_NIVEL[k]).replace(/^Precio \d\s*·?\s*/, "");
                    return (
                      <tr key={k} className={bajo ? "fila-alerta" : ""}>
                        <td><b>Precio {k}</b> <span className="suave">{nombreNivel}</span></td>
                        <td>
                          <div className="segmentado" role="group" aria-label={`Precio ${k}: definir por`}>
                            <button className={!pct && !desc ? "activo" : ""} aria-pressed={!pct && !desc} onClick={() => (pct || desc) && alternar(i, k, "monto")}>RD$</button>
                            <button className={pct ? "activo" : ""} aria-pressed={pct} onClick={() => !pct && alternar(i, k, "costo")} disabled={!costoP} title={costoP ? "% de ganancia sobre la venta" : "Indique el costo en General"}>% ganancia</button>
                            {k !== "1" && <button className={desc ? "activo" : ""} aria-pressed={desc} onClick={() => !desc && alternar(i, k, "precio1")} disabled={!n(p.precios["1"])} title={n(p.precios["1"]) ? "% de descuento sobre el precio 1" : "Primero escriba el precio 1"}>% desc. P1</button>}
                          </div>
                        </td>
                        <td className="der" style={{ width: 140 }}>
                          {pct || desc ? (
                            <span className="con-sufijo">
                              <input className="numero" inputMode="decimal" value={String(p.porcentajes![k] ?? "")} aria-label={desc ? `% de descuento del precio ${k} sobre el precio 1` : `% de ganancia del precio ${k}`}
                                onChange={(e) => {
                                  const t = e.target.value.replace(/[^\d.]/g, "");
                                  if (desc) return cambiarNivel(i, k, { pct: t, precio: null });
                                  cambiarNivel(i, k, { pct: t, precio: t ? calc(costoP, n(t)) : null });
                                }} />
                              <i>%</i>
                            </span>
                          ) : (
                            <input className={"numero" + (bajo ? " alerta" : "")} inputMode="decimal" value={v ?? ""} aria-label={`Precio ${k}`}
                              placeholder={k === "1" ? "Requerido" : "Usa el precio 1"}
                              onChange={(e) => cambiarNivel(i, k, { precio: e.target.value.replace(/[^\d.]/g, "") || null })} />
                          )}
                        </td>
                        <td className="der">
                          {pr ? <><b className={bajo ? "texto-alerta" : ""}>{rd(pr)}</b><small className="suave bloque">sin ITBIS {rd(b)}</small></> : <span className="suave">—</span>}
                        </td>
                        <td className="der">{pr && costoP ? <>{rd(b - costoP)}<small className="suave bloque">{sc === null ? "" : `${sc.toFixed(1)} % s/costo`}</small></> : "—"}</td>
                        <td className={"der " + (m === null ? "" : m < 0 ? "texto-alerta" : m < 10 ? "texto-aviso" : "texto-ok")}>{m === null ? "—" : `${m.toFixed(1)} %`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="suave pequeno" style={{ margin: "6px 0 0" }}>
                {[2, 3].map((k) => {
                  const d = aux.listas.find((l) => l.nivel === k)?.descuentoPct ?? 0;
                  const p1 = n(p.precios["1"]);
                  return <span key={k} style={{ marginRight: 16 }}>Precio {k}: {d > 0 ? <b>{d} % menos que el precio 1{p1 ? ` = ${rd(Math.round(p1 * (1 - d / 100) * 100) / 100)}` : ""}</b> : "sin descuento definido"}</span>;
                })}
                · Se definen una sola vez en Precios › Precios y en la factura salen como descuento.
              </p>
              {NIVELES.some((k) => { const pr = n(p.precios[k]); return pr && costoP && base(pr, tasa, f.precioIncluyeItbis) < costoP; }) &&
                <p className="texto-alerta pequeno">Hay precios por debajo del costo.</p>}
            </div>
          );
        })}
      </div>

      <div className="panel">
        <div className="encabezado-sub"><h3>Mismo % para todas las presentaciones</h3><span className="suave pequeno">Ganancia sobre la venta, con el costo de referencia ({rd(costo)} por unidad)</span></div>
        <div className="calculo-margen">
          {(["1"] as const).map((k) => (
            <label key={k} className="campo"><span>Precio {k}</span>
              <span className="con-sufijo"><input className="numero" inputMode="decimal" value={porNivel[k]} onChange={(e) => setPorNivel({ ...porNivel, [k]: e.target.value.replace(/[^\d.]/g, "") })} /><i>%</i></span>
            </label>
          ))}
          <span />
          <button className="boton" disabled={!costo} onClick={aplicarATodas} title={costo ? "" : "Indique primero el costo en General"}>Aplicar a todas</button>
        </div>
      </div>

      {aux.preciosPorSucursal
        ? <p className="suave pequeno">Precios por sucursal activados: los precios propios de cada sucursal se editan en Precios › Precios. Aquí se edita el precio general.</p>
        : <p className="suave pequeno">Todas las sucursales usan estos precios. Si alguna necesita precios propios, active la opción en Precios › Precios.</p>}

      {!!f.historialPrecios?.length && (
        <div className="panel">
          <div className="encabezado-sub"><h3>Historial de precios</h3></div>
          <Tabla filas={f.historialPrecios} clave={(_, i) => String(i)} columnas={[
            { titulo: "Fecha", valor: (h) => new Date(h.fecha).toLocaleString("es-DO", { dateStyle: "short", timeStyle: "short" }) },
            { titulo: "Presentación", valor: (h) => h.presentacion },
            { titulo: "Nivel", valor: (h) => `Precio ${h.nivel}` },
            { titulo: "Antes", der: true, valor: (h) => (h.anterior ? rd(h.anterior) : "—") },
            { titulo: "Ahora", der: true, valor: (h) => (h.nuevo ? <b>{rd(h.nuevo)}</b> : "Quitado") },
            { titulo: "Usuario", valor: (h) => h.usuario ?? "—" },
          ]} />
        </div>
      )}
    </>
  );
}

/* ---------- Inventario ---------- */
function InventarioFicha({ f, cambiar, id, tipo, alAgregar }: { f: Ficha; cambiar: (p: Partial<Ficha>) => void; id: string | null; tipo: string; alAgregar: () => Promise<void> }) {
  const { habilitada } = useFuncionSeguridad("agregar_existencia");
  const [abrir, setAbrir] = useState(false);
  const [aviso, setAviso] = useState("");
  const fijar = (i: number, p: Partial<Ficha["sucursales"][number]>) => cambiar({ sucursales: f.sucursales.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  return (
    <div className="panel">
      <div className="encabezado-sub">
        <h3>Inventario por sucursal</h3>
        <span className="en-linea">
          {id && tipo === "INVENTARIABLE" && (
            <button className="boton" disabled={!habilitada} onClick={() => setAbrir(true)}
              title={habilitada ? "Sumar existencia con una entrada en el kardex" : "Desactivado. Un administrador puede activarlo en Sistema › Seguridad."}>Agregar existencia</button>
          )}
          <a className="enlace" href="#ajustes" onClick={() => setTimeout(() => location.reload(), 0)}>Corregir existencia con un ajuste</a>
        </span>
      </div>
      {aviso && <Aviso texto={aviso} tipo="ok" />}
      {id && tipo === "INVENTARIABLE" && !habilitada && <p className="suave pequeno">«Agregar existencia» está desactivado. Un administrador puede activarlo en Sistema › Seguridad.</p>}
      {abrir && id && <AgregarExistencia productoId={id} sucursales={f.sucursales} costo={f.costoReferencia} onCerrar={() => setAbrir(false)}
        onListo={async (m) => { setAbrir(false); setAviso(m); await alAgregar(); }} />}
      <p className="suave pequeno">Cada sucursal tiene su propio inventario. La existencia solo cambia con compras, ventas, traspasos o ajustes, para que el kardex cuadre siempre.</p>
      <table className="tabla tabla-edicion">
        <thead><tr><th>Sucursal</th><th className="der">Existencia</th><th className="der">Mínimo</th><th className="der">Máximo</th><th>Ubicación</th><th>Se vende</th></tr></thead>
        <tbody>
          {f.sucursales.map((s, i) => {
            const bajo = n(s.existencia) <= n(s.stockMinimo) && n(s.stockMinimo) > 0;
            return (
              <tr key={s.sucursalId}>
                <td><b>{s.sucursal}</b></td>
                <td className={"der " + (bajo ? "texto-alerta" : "")}><b>{num(s.existencia, n(s.existencia) % 1 ? 2 : 0)}</b>{bajo && <small className="suave"> bajo mínimo</small>}</td>
                <td className="der" style={{ width: 110 }}><input className="numero" inputMode="decimal" value={s.stockMinimo} onChange={(e) => fijar(i, { stockMinimo: e.target.value.replace(/[^\d.]/g, "") })} /></td>
                <td className="der" style={{ width: 110 }}><input className="numero" inputMode="decimal" value={s.stockMaximo ?? ""} onChange={(e) => fijar(i, { stockMaximo: e.target.value.replace(/[^\d.]/g, "") || null })} /></td>
                <td style={{ width: 160 }}><input value={s.ubicacion ?? ""} placeholder="Pasillo 3, góndola B" onChange={(e) => fijar(i, { ubicacion: e.target.value })} /></td>
                <td><input type="checkbox" checked={s.activo} onChange={(e) => fijar(i, { activo: e.target.checked })} aria-label={`Se vende en ${s.sucursal}`} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- Agregar existencia (requiere Seguridad) ---------- */
function AgregarExistencia({ productoId, sucursales, costo, onCerrar, onListo }: {
  productoId: string; sucursales: Ficha["sucursales"]; costo: string; onCerrar: () => void; onListo: (mensaje: string) => void | Promise<void>;
}) {
  const [sucursalId, setSucursalId] = useState(sucursales.find((x) => x.activo)?.sucursalId ?? sucursales[0]?.sucursalId ?? "");
  const [cantidad, setCantidad] = useState("");
  const [costoU, setCostoU] = useState(n(costo) > 0 ? String(n(costo)) : "");
  const [nota, setNota] = useState("");
  const [err, setErr] = useState("");
  const [guardando, setGuardando] = useState(false);
  const enviar = async () => {
    if (n(cantidad) <= 0) return setErr("Escriba una cantidad mayor que cero.");
    setGuardando(true); setErr("");
    try {
      await api("/central/productos-existencia", { cuerpo: { sucursalId, motivo: "Existencia agregada desde Productos", items: [{ productoId, cantidad: String(n(cantidad)), costoUnitario: costoU ? String(n(costoU)) : undefined, nota: nota || undefined }] } });
      await onListo(`Se agregaron ${cantidad} unidades a ${sucursales.find((x) => x.sucursalId === sucursalId)?.sucursal ?? "la sucursal"}.`);
    } catch (e) { setErr((e as Error).message); setGuardando(false); }
  };
  return (
    <div className="fondo-modal" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Agregar existencia" style={{ maxWidth: 420 }}>
        <h2>Agregar existencia</h2>
        <p className="suave pequeno">Se registra como una entrada en el kardex, con su usuario y fecha.</p>
        {err && <Aviso texto={err} tipo="error" />}
        <label className="campo"><span>Sucursal</span>
          <select value={sucursalId} onChange={(e) => setSucursalId(e.target.value)}>{sucursales.map((x) => <option key={x.sucursalId} value={x.sucursalId}>{x.sucursal}</option>)}</select></label>
        <label className="campo"><span>Cantidad a agregar</span><input autoFocus className="numero" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/[^\d.]/g, ""))} onKeyDown={(e) => e.key === "Enter" && enviar()} /></label>
        <label className="campo"><span>Costo unitario <em className="suave">(opcional)</em></span><input className="numero" inputMode="decimal" value={costoU} onChange={(e) => setCostoU(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="campo"><span>Nota <em className="suave">(opcional)</em></span><input value={nota} onChange={(e) => setNota(e.target.value)} /></label>
        <div className="acciones-modal"><button className="boton fantasma" onClick={onCerrar}>Cancelar</button><button className="boton primario" disabled={guardando} onClick={enviar}>{guardando ? "Guardando…" : "Agregar"}</button></div>
      </div>
    </div>
  );
}

/* ---------- Proveedores ---------- */
function ProveedoresFicha({ f, cambiar, aux, recargarAux }: { f: Ficha; cambiar: (p: Partial<Ficha>) => void; aux: Auxiliares; recargarAux: () => void }) {
  const [nuevo, setNuevo] = useState({ nombre: "", rnc: "" });
  const [err, setErr] = useState("");
  const libres = aux.proveedores.filter((p) => !f.proveedores.some((x) => x.proveedorId === p.id));
  const fijar = (i: number, p: Partial<Ficha["proveedores"][number]>) => cambiar({ proveedores: f.proveedores.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const crear = async () => {
    setErr("");
    try {
      const r = await api<{ id: string }>("/central/proveedores", { cuerpo: { nombre: nuevo.nombre, rnc: nuevo.rnc || null } });
      recargarAux();
      cambiar({ proveedores: [...f.proveedores, { proveedorId: r.id, nombre: nuevo.nombre, codigoProveedor: null, ultimoCosto: null, principal: !f.proveedores.length }] });
      setNuevo({ nombre: "", rnc: "" });
    } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="panel">
      <div className="encabezado-sub"><h3>Quién lo vende</h3>
        <select value="" onChange={(e) => { const p = aux.proveedores.find((x) => x.id === e.target.value); if (p) cambiar({ proveedores: [...f.proveedores, { proveedorId: p.id, nombre: p.nombre, codigoProveedor: null, ultimoCosto: null, principal: !f.proveedores.length }] }); }}>
          <option value="">Agregar proveedor…</option>
          {libres.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
      </div>
      {f.proveedores.length ? (
        <table className="tabla tabla-edicion">
          <thead><tr><th>Proveedor</th><th>Su código</th><th className="der">Último costo</th><th>Principal</th><th /></tr></thead>
          <tbody>
            {f.proveedores.map((p, i) => (
              <tr key={p.proveedorId}>
                <td><b>{p.nombre ?? aux.proveedores.find((x) => x.id === p.proveedorId)?.nombre}</b></td>
                <td><input value={p.codigoProveedor ?? ""} onChange={(e) => fijar(i, { codigoProveedor: e.target.value })} placeholder="Código en su factura" /></td>
                <td className="der" style={{ width: 130 }}><input className="numero" inputMode="decimal" value={p.ultimoCosto ?? ""} onChange={(e) => fijar(i, { ultimoCosto: e.target.value.replace(/[^\d.]/g, "") || null })} /></td>
                <td><input type="radio" name="principal" checked={p.principal} onChange={() => cambiar({ proveedores: f.proveedores.map((x, j) => ({ ...x, principal: j === i })) })} aria-label="Principal" /></td>
                <td><button className="boton fantasma" onClick={() => cambiar({ proveedores: f.proveedores.filter((_, j) => j !== i) })} aria-label="Quitar">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="suave">Sin proveedores. El principal se usa para sugerir órdenes de compra.</p>}
      <div className="fila-acciones nuevo-proveedor">
        <input value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })} placeholder="Proveedor nuevo" />
        <input value={nuevo.rnc} onChange={(e) => setNuevo({ ...nuevo, rnc: e.target.value.replace(/\D/g, "") })} placeholder="RNC (opcional)" style={{ width: 150 }} />
        <button className="boton" disabled={nuevo.nombre.trim().length < 2} onClick={crear}>Crear y agregar</button>
      </div>
      <Aviso texto={err} />
    </div>
  );
}

/* ---------- Combo ---------- */
function ComboFicha({ f, cambiar, productos, id, tasa }: { f: Ficha; cambiar: (p: Partial<Ficha>) => void; productos: { id: string; nombre: string; sku: string }[]; id: string | null; tasa: number }) {
  const [elegido, setElegido] = useState("");
  const agregar = async (pid: string) => {
    const p = productos.find((x) => x.id === pid);
    if (!p || pid === id || f.componentes.some((c) => c.productoId === pid)) return;
    // Trae su costo y su unidad para mostrar el costo de la receta
    const d = await api<{ costoReferencia?: string | number; unidadBase?: string }>(`/central/productos/${pid}`).catch(() => null);
    const componentes = [...f.componentes, { productoId: pid, nombre: p.nombre, sku: p.sku, cantidad: "1", unidad: d?.unidadBase, costo: d?.costoReferencia != null ? String(d.costoReferencia) : undefined }];
    // El nombre del combo se arma solo con sus componentes mientras no se haya escrito uno propio
    const auto = (l: typeof componentes) => l.map((c) => c.nombre).join(" + ").slice(0, 120);
    const sugerido = !f.nombre.trim() || f.nombre === auto(f.componentes);
    cambiar(sugerido ? { componentes, nombre: auto(componentes) } : { componentes });
    setElegido("");
  };
  const costoTotal = f.componentes.reduce((a, c) => a + n(c.cantidad) * n(c.costo), 0);
  const precio1 = n(f.presentaciones[0]?.precios["1"]);
  const mg = precio1 > 0 ? margen(precio1, costoTotal, tasa, f.precioIncluyeItbis) : null;
  return (
    <div className="panel">
      <div className="encabezado-sub"><h3>Componentes del combo / receta</h3></div>
      <p className="suave pequeno">Al vender el combo se descuenta del inventario cada componente. La existencia del combo es lo que alcanza con sus componentes, y su costo es la suma de ellos.</p>
      <div style={{ maxWidth: 420, marginBottom: 12 }}><SelectorProducto valor={elegido} onCambio={agregar} placeholder="Agregar producto al combo…" /></div>
      {f.componentes.length ? (
        <table className="tabla tabla-edicion">
          <thead><tr><th>Producto</th><th className="der">Cantidad</th><th className="der">Costo</th><th /></tr></thead>
          <tbody>
            {f.componentes.map((c, i) => (
              <tr key={c.productoId}>
                <td><b>{c.nombre}</b> <span className="suave">{c.sku}{c.unidad ? ` · en ${c.unidad}` : ""}</span></td>
                <td className="der" style={{ width: 120 }}><input className="numero" inputMode="decimal" value={c.cantidad} onChange={(e) => cambiar({ componentes: f.componentes.map((x, j) => (j === i ? { ...x, cantidad: e.target.value.replace(/[^\d.]/g, "") } : x)) })} /></td>
                <td className="der suave">{n(c.costo) > 0 ? (n(c.cantidad) * n(c.costo)).toFixed(2) : "—"}</td>
                <td><button className="boton fantasma" onClick={() => cambiar({ componentes: f.componentes.filter((_, j) => j !== i) })} aria-label="Quitar">✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="texto-alerta pequeno">Agregue al menos un componente.</p>}
      {f.componentes.length > 0 && (
        <p className="pequeno" style={{ marginTop: 10 }}>
          <b>Costo de la receta: RD$ {costoTotal.toFixed(2)}</b>
          {mg != null && <> · Margen con el precio 1: <b>{mg.toFixed(1)}%</b></>}
        </p>
      )}
      <p className="suave pequeno">Licores por onza: cree el licor con unidad base «oz» y la botella como presentación (una de 750 ml ≈ 25 oz). Luego ponga aquí 1.5 (oz) por trago y cada venta descuenta de la botella.</p>
    </div>
  );
}

/* ---------- Vista previa e imagen ---------- */
/* =================================================================== */
/* Ventana de creación directa: lo mínimo para vender, con los 3 niveles de precio. */
type Niv = { precio: string; pct: string; origen: "pct" | "monto" | null };
const limpiar = (v: string) => v.replace(/[^\d.]/g, "");
const nivVacio = (): Record<string, Niv> => ({ "1": { precio: "", pct: "", origen: null }, "2": { precio: "", pct: "", origen: null }, "3": { precio: "", pct: "", origen: null } });

/** Recalcula los niveles cuando cambia el costo, el ITBIS o su inclusión: los definidos por % ajustan el precio; los fijos ajustan el %. */
function recalcular(nv: Record<string, Niv>, costo: number, tasa: number, incluye: boolean) {
  return Object.fromEntries(NIVELES.map((k) => {
    const x = nv[k];
    if (x.origen === "pct" && x.pct !== "") return [k, { ...x, precio: costo > 0 ? desdePorcentaje(costo, n(x.pct), tasa, incluye, 5).toFixed(2) : "" }];
    if (x.origen === "monto" && x.precio) { const p = sobreCosto(n(x.precio), costo, tasa, incluye); return [k, { ...x, pct: p == null ? "" : p.toFixed(1) }]; }
    return [k, x];
  })) as Record<string, Niv>;
}

/** Abre la misma ventana compacta de «Nuevo producto» para modificar uno existente. Combos y precio libre van directo a la ficha completa. */
function EditarRapido({ id, aux, recargarAux, onCerrar, onFichaCompleta, onGuardado }: {
  id: string; aux: Auxiliares; recargarAux: () => void; onCerrar: () => void; onFichaCompleta: (pestana?: Pestana) => void; onGuardado: (nombre: string) => void;
}) {
  const [ficha, setFicha] = useState<Ficha | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    api<Ficha>(`/central/productos/${id}`).then((d) => {
      if (d.tipo === "COMBO" || d.precioVariable) return onFichaCompleta();
      setFicha({ ...d, id, costoReferencia: String(Number(d.costoReferencia).toFixed(2)) });
    }).catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  if (error) return <div className="fondo-modal" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}><div className="modal"><Aviso texto={error} tipo="error" /><button className="boton" onClick={onCerrar}>Cerrar</button></div></div>;
  if (!ficha) return null;
  return <ProductoRapido aux={aux} recargarAux={recargarAux} onCerrar={onCerrar} onCreado={onGuardado} onCompleta={() => onFichaCompleta()} editar={ficha} />;
}

function ProductoRapido({ aux, recargarAux, onCerrar, onCreado, onCompleta, editar }: {
  aux: Auxiliares; recargarAux: () => void; onCerrar: () => void; onCreado: (nombre: string) => void; onCompleta: (borrador: Ficha) => void; editar?: Ficha;
}) {
  const { sucursales } = useCatalogo();
  const p0e = editar?.presentaciones[0];
  const [codigo, setCodigo] = useState(p0e?.codigos[0] ?? "");
  const [nombre, setNombre] = useState(editar?.nombre ?? "");
  const [marca, setMarca] = useState(editar?.marca ?? "");
  const [imagen, setImagen] = useState<string | null>(editar?.imagen ?? null);
  const [tipo, setTipo] = useState<Tipo>(editar?.tipo ?? "INVENTARIABLE");
  const [categoriaId, setCategoriaId] = useState(editar?.categoriaId ?? "");
  const [nuevaCat, setNuevaCat] = useState<string | null>(null);
  const [impuestoId, setImpuestoId] = useState(() => editar?.impuestoId ?? aux.impuestos.find((i) => i.tasa === 0.18)?.id ?? aux.impuestos[0]?.id ?? "");
  const [incluye, setIncluye] = useState(editar?.precioIncluyeItbis ?? true);
  const [costo, setCosto] = useState(editar && n(editar.costoReferencia) > 0 ? n(editar.costoReferencia).toFixed(2) : "");
  const minimoInicial = editar && n(editar.sucursales[0]?.stockMinimo) > 0 ? String(n(editar.sucursales[0].stockMinimo)) : "";
  const [minimo, setMinimo] = useState(minimoInicial);
  const [sinExistencia, setSinExistencia] = useState(editar?.permiteSinExistencia ?? false);
  const [existencia, setExistencia] = useState("");
  // Al modificar: existencia por sucursal; la diferencia se registra como ajuste en el kardex al guardar
  const existenciaInicial = (sid: string) => { const e = editar?.sucursales.find((x) => x.sucursalId === sid)?.existencia; return e == null ? "0" : String(n(e)); };
  const [existNuevas, setExistNuevas] = useState<Record<string, string>>(() => Object.fromEntries((editar?.sucursales ?? []).map((x) => [x.sucursalId, x.existencia == null ? "0" : String(n(x.existencia))])));
  const [sucExist, setSucExist] = useState("");
  const [nv, setNv] = useState<Record<string, Niv>>(() => {
    const v = nivVacio();
    if (!editar || !p0e) return v;
    const precio = p0e.precios["1"] ? n(p0e.precios["1"]).toFixed(2) : "";
    const tasaE = aux.impuestos.find((i) => i.id === editar.impuestoId)?.tasa ?? 0;
    const pctGuardado = p0e.porcentajes?.["1"];
    const m = precio ? margen(n(precio), n(editar.costoReferencia), tasaE, editar.precioIncluyeItbis) : null;
    v["1"] = { precio, pct: pctGuardado != null && pctGuardado !== "" ? String(n(pctGuardado)) : m == null ? "" : m.toFixed(1), origen: precio ? (pctGuardado != null && pctGuardado !== "" ? "pct" : "monto") : null };
    return v;
  });
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" | "info" } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const refCodigo = useRef<HTMLInputElement>(null);
  const [dupCodigo, setDupCodigo] = useState<{ codigo: string; nombre: string } | null>(null);

  const tasa = aux.impuestos.find((i) => i.id === impuestoId)?.tasa ?? 0;
  const c = n(costo);
  const nombreNivel = (k: string) => aux.listas.find((l) => String(l.nivel) === k)?.nombre ?? NOMBRE_NIVEL[k];

  useEffect(() => {
    const t = (e: KeyboardEvent) => e.key === "Escape" && onCerrar();
    window.addEventListener("keydown", t);
    return () => window.removeEventListener("keydown", t);
  }, [onCerrar]);

  const reajustar = (costoN: number, tasaN: number, incluyeN: boolean) => setNv((x) => recalcular(x, costoN, tasaN, incluyeN));
  const cambiarCosto = (v: string) => { const s = limpiar(v); setCosto(s); reajustar(n(s), tasa, incluye); };
  const cambiarImpuesto = (id: string) => { setImpuestoId(id); reajustar(c, aux.impuestos.find((i) => i.id === id)?.tasa ?? 0, incluye); };
  const cambiarIncluye = (v: boolean) => { setIncluye(v); reajustar(c, tasa, v); };
  const cambiarPct = (k: string, v: string) => {
    const s = limpiar(v);
    setNv((x) => ({ ...x, [k]: { origen: s ? "pct" : null, pct: s, precio: s && c > 0 ? desdePorcentaje(c, n(s), tasa, incluye, 5).toFixed(2) : "" } }));
  };
  const cambiarPrecio = (k: string, v: string) => {
    const s = limpiar(v);
    const p = s ? sobreCosto(n(s), c, tasa, incluye) : null;
    setNv((x) => ({ ...x, [k]: { origen: s ? "monto" : null, precio: s, pct: p == null ? "" : p.toFixed(1) } }));
  };

  const buscarCodigo = async () => {
    const d = codigo.trim();
    if (!d || (editar && d === (p0e?.codigos[0] ?? ""))) return;
    if (!/^\d{6,14}$/.test(d)) return setMsg({ t: "El código debe tener de 6 a 14 dígitos.", tipo: "error" });
    try {
      const r = await api<{ existe: boolean; producto?: { nombre: string }; sugerencia?: { nombre: string | null; marca: string | null; imagen: string | null; fuente: string } | null; sinConexion?: boolean }>(`/central/productos/codigo/${d}`);
      if (r.existe) { setDupCodigo({ codigo: d, nombre: r.producto!.nombre }); return setMsg({ t: `Ese código ya pertenece a “${r.producto!.nombre}”.`, tipo: "error" }); }
      setDupCodigo(null);
      const s = r.sugerencia;
      if (s) { setNombre((x) => x || s.nombre || ""); setMarca((x) => x || s.marca || ""); setImagen((x) => x || s.imagen); }
      setMsg(s ? { t: `Datos sugeridos por ${s.fuente}. Revíselos.`, tipo: "info" } : { t: r.sinConexion ? "Sin internet para buscar el código; complete los datos." : "Código nuevo. Complete los datos.", tipo: "info" });
      document.getElementById("pr-nombre")?.focus();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  const crearCategoria = async () => {
    if (!nuevaCat?.trim()) return;
    try {
      const r = await api<{ id: string }>("/central/categorias", { cuerpo: { nombre: nuevaCat.trim() } });
      recargarAux(); setCategoriaId(r.id); setNuevaCat(null);
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };

  /** Ficha completa a partir de lo escrito aquí (sirve para guardar y para seguir en el editor avanzado). */
  const armar = (): Ficha => {
    const base0 = fichaNueva(aux, sucursales);
    return {
      ...base0, permiteSinExistencia: tipo === "INVENTARIABLE" && sinExistencia, tipo, nombre: nombre.trim(), marca: marca.trim() || null, imagen, categoriaId: categoriaId || null,
      sku: codigo.trim() || "", impuestoId, precioIncluyeItbis: incluye, costoReferencia: costo || "0",
      presentaciones: [{
        nombre: "Unidad", factor: "1", codigos: codigo.trim() ? [codigo.trim()] : [],
        precios: Object.fromEntries(NIVELES.map((k) => [k, nv[k].precio || null])),
        porcentajes: Object.fromEntries(NIVELES.map((k) => [k, nv[k].origen === "pct" && nv[k].precio ? n(nv[k].pct) : null])),
      }],
      sucursales: base0.sucursales.map((s) => ({ ...s, stockMinimo: tipo === "INVENTARIABLE" && minimo ? minimo : "0" })),
    };
  };

  const crear = async (otro: boolean) => {
    if (nombre.trim().length < 2) return setMsg({ t: "Escriba el nombre del producto.", tipo: "error" });
    if (!impuestoId) return setMsg({ t: "No hay ITBIS configurado.", tipo: "error" });
    if (n(nv["1"].precio) <= 0) return setMsg({ t: `Falta el precio ${nombreNivel("1").toLowerCase()}: es el que se cobra por defecto en caja.`, tipo: "error" });
    setGuardando(true); setMsg(null);
    try {
      const f = armar();
      const cuerpo = {
        ...f, sku: f.sku || "P" + Date.now().toString(36).slice(-6).toUpperCase(),
        presentaciones: f.presentaciones.map((p) => ({
          ...p,
          precios: Object.fromEntries(NIVELES.map((k) => [k, p.precios[k] ? n(p.precios[k]).toFixed(2) : null])),
          porcentajes: Object.fromEntries(NIVELES.map((k) => [k, p.porcentajes?.[k] != null ? n(p.porcentajes[k]) : null])),
        })),
        sucursales: f.sucursales.map(({ sucursalId, stockMinimo, stockMaximo, ubicacion, activo }) => ({ sucursalId, stockMinimo: stockMinimo || "0", stockMaximo, ubicacion, activo })),
        costoReferencia: String(n(f.costoReferencia)),
      };
      const creado = await api<{ id: string }>("/central/productos", { metodo: "POST", cuerpo });
      if (tipo === "INVENTARIABLE" && n(existencia) > 0) {
        try {
          await api("/central/productos-existencia", { cuerpo: { sucursalId: sucExist || sucursales[0]?.id, motivo: "Existencia inicial", items: [{ productoId: creado.id, cantidad: String(n(existencia)), costoUnitario: n(costo) > 0 ? String(n(costo)) : undefined }] } });
        } catch (e) {
          onCreado(f.nombre);
          setGuardando(false);
          return setMsg({ t: `“${f.nombre}” se creó, pero no se pudo agregar la existencia: ${(e as Error).message}`, tipo: "error" });
        }
      }
      onCreado(f.nombre);
      if (otro) {
        setCodigo(""); setNombre(""); setMarca(""); setImagen(null); setCosto(""); setMinimo(""); setExistencia(""); setSinExistencia(false); setNv(nivVacio());
        setMsg({ t: `“${f.nombre}” creado. Siguiente producto:`, tipo: "ok" });
        refCodigo.current?.focus();
      } else onCerrar();
    } catch (e) {
      setMsg({ t: (e as Error).message, tipo: "error" });
    } finally { setGuardando(false); }
  };

  const guardarCambios = async () => {
    if (!editar) return;
    if (nombre.trim().length < 2) return setMsg({ t: "Escriba el nombre del producto.", tipo: "error" });
    if (n(nv["1"].precio) <= 0) return setMsg({ t: `Falta el precio ${nombreNivel("1").toLowerCase()}: es el que se cobra por defecto en caja.`, tipo: "error" });
    setGuardando(true); setMsg(null);
    try {
      const p0 = editar.presentaciones[0];
      const codigos = [...new Set([codigo.trim(), ...p0.codigos.slice(1)].filter(Boolean))];
      const n1 = nv["1"];
      const pres0 = derivar({ ...p0, codigos, precios: { ...p0.precios, "1": n1.precio || null }, porcentajes: { ...p0.porcentajes, "1": n1.origen === "pct" && n1.precio ? n(n1.pct) : null } });
      const f: Ficha = {
        ...editar, nombre: nombre.trim(), marca: marca.trim() || null, imagen, categoriaId: categoriaId || null, impuestoId, precioIncluyeItbis: incluye,
        costoReferencia: costo || "0", permiteSinExistencia: tipo === "INVENTARIABLE" && sinExistencia,
        presentaciones: editar.presentaciones.map((x, i) => (i === 0 ? pres0 : x)),
        sucursales: minimo !== minimoInicial ? editar.sucursales.map((s) => ({ ...s, stockMinimo: minimo || "0" })) : editar.sucursales,
      };
      await api(`/central/productos/${editar.id}`, { metodo: "PUT", cuerpo: cuerpoGuardar(f) });
      // Cambio de existencia = ajuste de inventario (entrada o salida) con su línea en el kardex
      if (tipo === "INVENTARIABLE") {
        const cambios = editar.sucursales.map((x) => ({ sid: x.sucursalId, dif: n(existNuevas[x.sucursalId] ?? existenciaInicial(x.sucursalId)) - n(existenciaInicial(x.sucursalId)) })).filter((x) => Math.abs(x.dif) > 0.00001);
        try {
          for (const c of cambios) {
            await api("/central/ajustes", { cuerpo: {
              sucursalId: c.sid, usuarioId: sesionActual().usuarioId, motivo: "Ajuste de existencia desde Modificar producto",
              items: [{ productoId: editar.id, tipo: c.dif > 0 ? "AJUSTE_ENTRADA" : "AJUSTE_SALIDA", cantidad: Math.abs(c.dif).toFixed(4).replace(/\.?0+$/, ""), costoUnitario: c.dif > 0 && n(costo) > 0 ? n(costo).toFixed(2) : undefined, nota: `Existencia ${existenciaInicial(c.sid)} → ${n(existNuevas[c.sid])}` }],
            } });
          }
        } catch (e) {
          onCreado(f.nombre);
          return setMsg({ t: `“${f.nombre}” se guardó, pero no se pudo ajustar la existencia: ${(e as Error).message}`, tipo: "error" });
        }
      }
      onCreado(f.nombre);
      onCerrar();
    } catch (e) {
      setMsg({ t: (e as Error).message, tipo: "error" });
    } finally { setGuardando(false); }
  };

  const pasos: { v: Tipo; t: string }[] = [{ v: "INVENTARIABLE", t: "Inventariable" }, { v: "SERVICIO", t: "Servicio" }, { v: "COMBO", t: "Combo" }];

  return (
    <div className="fondo-modal" onMouseDown={(e) => e.target === e.currentTarget && onCerrar()}>
      <div className="modal producto-rapido" role="dialog" aria-modal="true" aria-label={editar ? "Modificar producto" : "Nuevo producto"}>
        <div className="pr-cabecera">
          <div><h2>{editar ? "Modificar producto" : "Nuevo producto"}</h2><p className="suave">{editar ? `SKU ${editar.sku} · lo demás (presentaciones, proveedores, lotes) está en la ficha completa.` : "Lo necesario para venderlo. Lo demás se completa después en la ficha."}</p></div>
          <button className="boton fantasma" onClick={onCerrar} aria-label="Cerrar">✕</button>
        </div>
        {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}

        {!editar && (
          <div className="pr-tipos" role="radiogroup" aria-label="Tipo de producto">
            {pasos.map((p) => (
              <button key={p.v} role="radio" aria-checked={tipo === p.v} className={tipo === p.v ? "activo" : ""}
                onClick={() => (p.v === "COMBO" ? onCompleta({ ...armar(), tipo: "COMBO" }) : setTipo(p.v))}>
                {p.t}{p.v === "COMBO" && <small>ficha completa →</small>}
              </button>
            ))}
          </div>
        )}

        <div className="pr-fila pr-fila-2">
          <label className="campo"><span>Código de barras <em className="suave">(opcional)</em></span>
            <input ref={refCodigo} autoFocus value={codigo} inputMode="numeric" placeholder="Escanee o escriba"
              onChange={(e) => { setCodigo(e.target.value.replace(/\D/g, "")); setDupCodigo(null); }} onBlur={buscarCodigo} onKeyDown={(e) => e.key === "Enter" && buscarCodigo()} />
            {dupCodigo && <div className="aviso-linea error" role="alert">⚠ El código <b className="mono">{dupCodigo.codigo}</b> ya existe: pertenece al producto <b>“{dupCodigo.nombre}”</b>.</div>}
          </label>
          <label className="campo"><span>Nombre</span>
            <input id="pr-nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </label>
        </div>
        <div className="pr-fila pr-fila-2">
          <label className="campo"><span>Categoría</span>
            {nuevaCat === null ? (
              <select value={categoriaId} onChange={(e) => (e.target.value === "+" ? setNuevaCat("") : setCategoriaId(e.target.value))}>
                <option value="">Sin categoría</option>
                {aux.categorias.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                <option value="+">+ Nueva categoría…</option>
              </select>
            ) : (
              <span className="en-linea"><input autoFocus value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && crearCategoria()} placeholder="Nombre" />
                <button className="boton" onClick={crearCategoria}>Crear</button><button className="boton fantasma" onClick={() => setNuevaCat(null)}>✕</button></span>
            )}
          </label>
          <label className="campo"><span>Marca <em className="suave">(opcional)</em></span><input value={marca} onChange={(e) => setMarca(e.target.value)} /></label>
        </div>

        <div className="pr-bloque">
          <div className="pr-fila pr-fila-costo">
            <label className="campo"><span>Costo (sin ITBIS)</span><input className="numero" inputMode="decimal" value={costo} placeholder="0.00" onChange={(e) => cambiarCosto(e.target.value)} /></label>
            <label className="campo"><span>ITBIS</span>
              <select value={impuestoId} onChange={(e) => cambiarImpuesto(e.target.value)}>{aux.impuestos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}</select>
            </label>
            <label className="pr-check"><input type="checkbox" checked={incluye} onChange={(e) => cambiarIncluye(e.target.checked)} /><span>El precio ya incluye ITBIS</span></label>
          </div>

          <div className="pr-niveles">
            <div className="pr-nivel pr-nivel-cab"><span>Precio de venta</span><span>% ganancia (sobre la venta)</span><span>Precio</span><span>Margen</span></div>
            {(["1"] as const).map((k) => {
              const x = nv[k];
              const m = x.precio ? margen(n(x.precio), c, tasa, incluye) : null;
              const bajo = x.precio && c > 0 && base(n(x.precio), tasa, incluye) < c;
              return (
                <div key={k} className={"pr-nivel" + (bajo ? " alerta" : "")}>
                  <span className="pr-nombre"><b>{nombreNivel(k)}</b><small className="suave">{k === "1" ? "obligatorio" : "opcional"}</small></span>
                  <span className="con-sufijo"><input className="numero" inputMode="decimal" value={x.pct} placeholder="—" aria-label={`% de ganancia ${nombreNivel(k)}`} onChange={(e) => cambiarPct(k, e.target.value)} /><i>%</i></span>
                  <span className="con-sufijo con-rd"><input className={"numero" + (bajo ? " alerta" : "")} inputMode="decimal" value={x.precio} placeholder="0.00" aria-label={`Precio ${nombreNivel(k)}`} onChange={(e) => cambiarPrecio(k, e.target.value)} /><i>RD$</i></span>
                  <span className={"pr-margen" + (bajo ? " texto-alerta" : " suave")}>{bajo ? "bajo el costo" : m == null ? "—" : `${m.toFixed(1)} %`}</span>
                </div>
              );
            })}
            <small className="suave">La ganancia es sobre el precio de venta sin ITBIS: con 25 % el margen que se ve es 25 %. Escriba el % para que el precio se calcule, o escriba el precio y verá su ganancia. Los precios 2 y 3 se calculan solos como descuento sobre este precio (Precios › Precios).</small>
          </div>
        </div>

        {tipo === "INVENTARIABLE" && (
          <div className="pr-fila pr-fila-2">
            <label className="campo"><span>Existencia mínima <em className="suave">(alerta de reposición)</em></span>
              <input className="numero" inputMode="decimal" value={minimo} placeholder="0" onChange={(e) => setMinimo(limpiar(e.target.value))} /></label>
            {editar && (
              <div className="campo"><span>Existencia actual <em className="suave">(si la cambia, se registra como ajuste en el kardex)</em></span>
                <span className="en-linea" style={{ flexWrap: "wrap" }}>
                  {editar.sucursales.map((x) => (
                    <label key={x.sucursalId} className="en-linea" style={{ gap: 6 }}>
                      {editar.sucursales.length > 1 && <small className="suave">{x.sucursal ?? "Sucursal"}</small>}
                      <input className="numero" inputMode="decimal" style={{ maxWidth: 120 }} value={existNuevas[x.sucursalId] ?? ""} aria-label={`Existencia${x.sucursal ? " en " + x.sucursal : ""}`}
                        onChange={(e) => setExistNuevas((c) => ({ ...c, [x.sucursalId]: limpiar(e.target.value) }))} />
                      {n(existNuevas[x.sucursalId]) !== n(existenciaInicial(x.sucursalId)) && <small className="suave">antes {num(n(existenciaInicial(x.sucursalId)), n(existenciaInicial(x.sucursalId)) % 1 ? 2 : 0)} · {n(existNuevas[x.sucursalId]) > n(existenciaInicial(x.sucursalId)) ? "entra" : "sale"} {num(Math.abs(n(existNuevas[x.sucursalId]) - n(existenciaInicial(x.sucursalId))), 2)}</small>}
                    </label>
                  ))}
                </span>
              </div>
            )}
            {!editar && (
              <label className="campo"><span>Existencia actual <em className="suave">(queda en el kardex como existencia inicial)</em></span>
                <span className="en-linea">
                  <input className="numero" inputMode="decimal" value={existencia} placeholder="0" onChange={(e) => setExistencia(limpiar(e.target.value))} />
                  {sucursales.length > 1 && <select value={sucExist || sucursales[0]?.id} onChange={(e) => setSucExist(e.target.value)} aria-label="Sucursal de la existencia">{sucursales.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}</select>}
                </span></label>
            )}
            <label className="pr-check" style={{ gridColumn: "1 / -1" }}><input type="checkbox" checked={sinExistencia} onChange={(e) => setSinExistencia(e.target.checked)} /><span>Permitir facturar sin existencia <em className="suave">(desactivado: no se factura lo que no hay)</em></span></label>
          </div>
        )}

        <div className="acciones-modal pr-acciones">
          <button className="boton fantasma" onClick={() => onCompleta(editar ?? armar())} title="Imágenes, presentaciones, proveedores, lotes y más">Ficha completa…</button>
          <span className="pr-espacio" />
          {!editar && <button className="boton" disabled={guardando || !!dupCodigo} onClick={() => crear(true)}>Crear y agregar otro</button>}
          <button className="boton primario" disabled={guardando || !!dupCodigo} onClick={() => (editar ? guardarCambios() : crear(false))}>{guardando ? "Guardando…" : editar ? "Guardar cambios" : "Crear producto"}</button>
        </div>
      </div>
    </div>
  );
}


/**
 * Botella con tragos: la unidad del inventario pasa a ser el trago, y la botella son N tragos. Así la botella cerrada y el trago salen
 * del MISMO inventario, sin decimales (la existencia queda en tragos: 48 = 3 botellas). Solo para productos nuevos o sin existencia.
 */
function MedidasLicor({ principal, onAplicar }: { principal: Presentacion; onAplicar: (p: Presentacion[]) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [tragos, setTragos] = useState("16");
  const nTragos = Number(tragos);
  const valido = Number.isInteger(nTragos) && nTragos >= 2 && nTragos <= 100;
  if (!abierto) {
    return <p className="suave" style={{ margin: "0 0 8px" }}>¿Es una botella que también se vende por tragos? <button className="enlace" onClick={() => setAbierto(true)}>Configurar botella con tragos</button></p>;
  }
  return (
    <div className="aviso" style={{ margin: "0 0 10px" }}>
      <b>Botella con tragos</b>
      <p className="suave" style={{ margin: "4px 0" }}>La existencia pasa a contarse en tragos y la botella equivale a varios. Úselo en productos nuevos o sin existencia: si ya tiene existencia en botellas, la cantidad quedaría mal interpretada.</p>
      <label className="campo"><span>¿Cuántos tragos tiene una botella? <span className="suave">(750 ml ≈ 16 de 1.5 oz o 25 de 30 ml)</span></span>
        <input className="numero" inputMode="numeric" value={tragos} onChange={(e) => setTragos(e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
      <button className="boton primario" disabled={!valido} onClick={() => {
        const base = { codigos: [] as string[], precios: {} };
        onAplicar([{ ...principal, nombre: "Trago", factor: "1" }, { ...base, nombre: "Doble", factor: "2" }, { ...base, nombre: "Botella", factor: String(nTragos) }]);
        setAbierto(false);
      }}>Crear medidas: Trago, Doble y Botella</button>
      <button className="enlace" onClick={() => setAbierto(false)}>Cancelar</button>
    </div>
  );
}

/** Farmacias: tableta, blíster y caja de un mismo medicamento. La existencia se cuenta en tabletas y cada presentación descuenta las que contiene. */
function FraccionFarmacia({ principal, onAplicar }: { principal: Presentacion; onAplicar: (p: Presentacion[]) => void }) {
  const [esFarmacia, setEsFarmacia] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [porBlister, setPorBlister] = useState("10");
  const [porCaja, setPorCaja] = useState("100");
  useEffect(() => { api<{ tipoNegocio: string }>("/central/empresa/tipo-negocio").then((r) => setEsFarmacia(r.tipoNegocio === "FARMACIA")).catch(() => {}); }, []);
  if (!esFarmacia) return null;
  if (!abierto) return <p className="suave" style={{ margin: "0 0 8px" }}>¿Se vende por tableta, blíster y caja? <button className="enlace" onClick={() => setAbierto(true)}>Configurar fraccionamiento</button></p>;
  const b = Number(porBlister), c = Number(porCaja);
  const valido = Number.isInteger(c) && c >= 2 && c <= 10000 && (!porBlister || (Number.isInteger(b) && b >= 2 && b < c && c % b === 0));
  return (
    <div className="aviso" style={{ margin: "0 0 10px" }}>
      <b>Tableta, blíster y caja</b>
      <p className="suave" style={{ margin: "4px 0" }}>La existencia pasa a contarse en tabletas (o unidades) y cada presentación descuenta las que contiene. Úselo en productos nuevos o sin existencia: si ya hay existencia en cajas, la cantidad quedaría mal interpretada. Después ponga el precio de cada presentación.</p>
      <div className="dos-col">
        <label className="campo"><span>Tabletas por blíster <span className="suave">(vacío = no se vende por blíster)</span></span>
          <input className="numero" inputMode="numeric" value={porBlister} onChange={(e) => setPorBlister(e.target.value.replace(/\D/g, "").slice(0, 4))} /></label>
        <label className="campo"><span>Tabletas por caja</span>
          <input className="numero" inputMode="numeric" value={porCaja} onChange={(e) => setPorCaja(e.target.value.replace(/\D/g, "").slice(0, 5))} /></label>
      </div>
      {!valido && <p className="suave" style={{ margin: "4px 0" }}>La caja debe tener más tabletas que el blíster y ser un múltiplo exacto (por ejemplo, blíster de 10 y caja de 100).</p>}
      <button className="boton primario" disabled={!valido} onClick={() => {
        const base = { codigos: [] as string[], precios: {} };
        onAplicar([{ ...principal, nombre: "Tableta", factor: "1" }, ...(porBlister ? [{ ...base, nombre: "Blíster", factor: String(b) }] : []), { ...base, nombre: "Caja", factor: String(c) }]);
        setAbierto(false);
      }}>Crear presentaciones</button>
      <button className="enlace" onClick={() => setAbierto(false)}>Cancelar</button>
    </div>
  );
}

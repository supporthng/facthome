import { useState, type ReactNode } from "react";
import { useDatos } from "./ui";
import { Icono, type NombreIcono } from "./Iconos";

/**
 * FactHome Lite: así se ve la administración con el plan Básico (solo la tienda principal).
 * En vez de las áreas con sus submenús, un menú lateral con lo que la mueblería pequeña usa cada día, y un Inicio con
 * las ventas, las cuotas cobradas y la cartera atrasada. Las pantallas son las mismas de FactHome; «Más» lleva al resto.
 */
export type ItemLite = { id: string; titulo: string; grupo: string; i: NombreIcono };

const MENU: readonly { id: string; titulo: string; i: NombreIcono }[] = [
  { id: "inicio", titulo: "Inicio", i: "inicio" },
  { id: "vender", titulo: "Vender", i: "venta" },
  { id: "cxc", titulo: "Cobrar cuotas", i: "caja" },
  { id: "cartera-contratos", titulo: "Contratos", i: "cxc" },
  { id: "clientela", titulo: "Clientes", i: "clientes" },
  { id: "productos", titulo: "Inventario", i: "productos" },
  { id: "entregas", titulo: "Entregas", i: "traspasos" },
  { id: "cierres", titulo: "Cierres", i: "reportes" },
  { id: "empresa", titulo: "Mi negocio", i: "ajustes" },
];
export const ID_MAS = "lite-mas";
const EN_MENU = new Set(MENU.map((m) => m.id));

export function LayoutLite({ seccion, irA, visibles, nombre, empresa, logo, onSalir, onClave, children }: {
  seccion: string; irA: (id: string) => void; visibles: readonly ItemLite[]; nombre: string; empresa: string; logo: string | null;
  onSalir: () => void; onClave: () => void; children: ReactNode;
}) {
  const [menuUsuario, setMenuUsuario] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const puedeVer = new Set(visibles.map((v) => v.id));
  const items = MENU.filter((m) => m.id === "inicio" || puedeVer.has(m.id));
  const enMas = !EN_MENU.has(seccion) && seccion !== "inicio";
  const ir = (id: string) => { irA(id); setAbierto(false); };
  const iniciales = nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("") || "?";
  return (
    <div className={"lite" + (abierto ? " lite-abierto" : "")}>
      <aside className="lite-menu">
        <div className="lite-marca">
          {logo ? <img src={logo} alt="Logo" /> : <><b>Fact<span>Home</span></b><small>LITE</small></>}
        </div>
        <nav aria-label="Menú">
          {items.map((m) => (
            <button key={m.id} className={seccion === m.id ? "on" : ""} onClick={() => ir(m.id)}><Icono n={m.i} tamano={19} /><span>{m.titulo}</span></button>
          ))}
          <button className={enMas ? "on" : ""} onClick={() => ir(ID_MAS)}><Icono n="menu" tamano={19} /><span>Más</span></button>
        </nav>
      </aside>
      <div className="lite-cuerpo">
        <header className="lite-barra">
          <button className="lite-hamburguesa" aria-label="Menú" onClick={() => setAbierto(!abierto)}><Icono n="menu" /></button>
          <span className="suave pequeno lite-empresa">{empresa}</span>
          <div className="lite-usuario">
            <button className="lite-avatar" onClick={() => setMenuUsuario(!menuUsuario)} aria-haspopup="menu" aria-expanded={menuUsuario}><span>{iniciales}</span>{nombre.split(" ")[0]}</button>
            {menuUsuario && (
              <>
                <div className="menu-usuario-fondo" onClick={() => setMenuUsuario(false)} />
                <div className="menu-usuario-lista" role="menu">
                  <button role="menuitem" onClick={() => { setMenuUsuario(false); onClave(); }}>Cambiar contraseña</button>
                  {puedeVer.has("licencia") && <button role="menuitem" onClick={() => { setMenuUsuario(false); irA("licencia"); }}>Mi plan</button>}
                  <button role="menuitem" onClick={onSalir}>Salir</button>
                </div>
              </>
            )}
          </div>
        </header>
        <main className="lite-contenido">{children}</main>
      </div>
      {abierto && <div className="lite-fondo" onClick={() => setAbierto(false)} />}
    </div>
  );
}

/** «Más»: lo demás que trae el plan (compras, reportes, lo fiscal, usuarios…), agrupado */
export function MasLite({ visibles, irA }: { visibles: readonly ItemLite[]; irA: (id: string) => void }) {
  const resto = visibles.filter((v) => !EN_MENU.has(v.id));
  const grupos = [...new Set(resto.map((v) => v.grupo))];
  return (
    <div>
      <h1 className="lite-titulo">Más opciones</h1>
      {grupos.map((g) => (
        <section key={g} className="lite-mas">
          <h2>{g}</h2>
          <div className="lite-mas-lista">
            {resto.filter((v) => v.grupo === g).map((v) => (
              <button key={v.id} onClick={() => irA(v.id)}><Icono n={v.i} tamano={18} /><span>{v.titulo}</span></button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

type Inicio = {
  hoy: string;
  ventas: { total: string; facturas: number; financiadas: number };
  cobros: { total: string; recibos: number };
  cartera: { contratos: number; conAtraso: number; atrasado: string; venceHoy: string; cuotasHoy: number };
  atrasados: { contratoId: string; contrato: string; cliente: string; cuota: number; de: number; debe: string; dias: number }[];
  entregasManana: { cliente: string; franja: string; articulos: string | null }[];
  bajoMinimo: { nombre: string; existencia: string; minimo: string }[];
};
const rd = (v: string | number) => `RD$${Number(v).toLocaleString("es-DO", { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const saludo = () => { const h = new Date().getHours(); return h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches"; };

export function InicioLite({ nombre, irA, puedeVer }: { nombre: string; irA: (id: string) => void; puedeVer: (id: string) => boolean }) {
  const r = useDatos<Inicio>("/central/lite/inicio");
  const d = r.datos;
  const fecha = new Date().toLocaleDateString("es-DO", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const accesos = ([
    { id: "vender", titulo: "Vender", texto: "Contado, crédito o a plazos", i: "venta", c: "#1559B5" },
    { id: "cxc", titulo: "Cobrar cuota", texto: "Cuotas y abonos de clientes", i: "caja", c: "#E9A23B" },
    { id: "clientela", titulo: "Nuevo cliente", texto: "Con el padrón de la DGII", i: "clientes", c: "#0F2744" },
    { id: "compras", titulo: "Nueva compra", texto: "Entrada de mercancía", i: "compras", c: "#5b6b7e" },
  ] as const).filter((a) => puedeVer(a.id));
  const avisos: { color: string; texto: string; detalle: string; ir?: string }[] = [];
  for (const a of d?.atrasados ?? []) {
    avisos.push({ color: "#c0392b", texto: `${a.cliente} · cuota ${a.cuota} de ${a.de} vencida`, detalle: `${rd(a.debe)} · ${plural(a.dias, "día", "días")}`, ir: "cartera-contratos" });
  }
  if (d && d.cartera.cuotasHoy) avisos.push({ color: "#E9A23B", texto: `Vencen hoy ${plural(d.cartera.cuotasHoy, "cuota", "cuotas")}`, detalle: rd(d.cartera.venceHoy), ir: "cartera-contratos" });
  if (d && d.entregasManana.length) {
    avisos.push({ color: "#1559B5", texto: `Mañana: ${plural(d.entregasManana.length, "entrega", "entregas")} a domicilio`,
      detalle: d.entregasManana.map((e) => e.articulos ?? e.cliente).join(", ").slice(0, 60), ir: "entregas" });
  }
  for (const b of d?.bajoMinimo ?? []) avisos.push({ color: "#E9A23B", texto: `${b.nombre}: quedan ${Number(b.existencia)}`, detalle: `Mínimo ${Number(b.minimo)}`, ir: "inventario" });

  return (
    <div className="lite-inicio">
      <p className="suave pequeno lite-fecha">{fecha}</p>
      <h1 className="lite-titulo">{saludo()}, {nombre.split(" ")[0]}</h1>
      {r.error && <p className="texto-alerta">{r.error}</p>}
      <div className="lite-cifras">
        <div className="lite-cifra"><span>Ventas de hoy</span><b className="azul">{d ? rd(d.ventas.total) : "…"}</b>
          <small>{d ? `${plural(d.ventas.facturas, "factura", "facturas")} · ${d.ventas.financiadas} financiada${d.ventas.financiadas === 1 ? "" : "s"}` : ""}</small></div>
        <div className="lite-cifra"><span>Cuotas cobradas hoy</span><b>{d ? rd(d.cobros.total) : "…"}</b>
          <small>{d ? plural(d.cobros.recibos, "recibo", "recibos") : ""}</small></div>
        <div className="lite-cifra"><span>Cartera atrasada</span><b className={d && Number(d.cartera.atrasado) > 0 ? "miel" : ""}>{d ? rd(d.cartera.atrasado) : "…"}</b>
          <small>{d ? `${plural(d.cartera.conAtraso, "contrato", "contratos")} con cuotas vencidas de ${d.cartera.contratos}` : ""}</small></div>
      </div>
      <div className="lite-accesos">
        {accesos.map((a) => (
          <button key={a.id} style={{ "--c": a.c } as React.CSSProperties} onClick={() => irA(a.id)}>
            <span className="lite-acceso-icono"><Icono n={a.i} tamano={20} /></span><b>{a.titulo}</b><small>{a.texto}</small>
          </button>
        ))}
      </div>
      <div className="lite-paneles">
        <section className="lite-panel">
          <h2>Requiere atención</h2>
          {!d ? <p className="suave">Cargando…</p> : !avisos.length ? <p className="suave">Todo al día: no hay cuotas vencidas, entregas para mañana ni productos bajo el mínimo.</p> : (
            <ul className="lite-avisos">
              {avisos.map((a, k) => (
                <li key={k}><button onClick={() => a.ir && puedeVer(a.ir) && irA(a.ir)}>
                  <span className="lite-punto" style={{ background: a.color }} /><span className="lite-aviso-texto">{a.texto}</span><small>{a.detalle}</small>
                </button></li>
              ))}
            </ul>
          )}
        </section>
        <section className="lite-panel">
          <h2>Su plan</h2>
          <p className="lite-plan">FactHome Lite · Mueblería<br />Solo la tienda principal<br />Venta a plazos, cobros, inventario y entregas<br />e-CF, NCF y 606/607/608 incluidos</p>
          {puedeVer("licencia") && <button className="enlace" onClick={() => irA("licencia")}>Ver lo que trae el plan siguiente ›</button>}
        </section>
      </div>
    </div>
  );
}

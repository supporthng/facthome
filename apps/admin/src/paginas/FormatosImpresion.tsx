import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FORMATO_TICKET_BASE, POLITICA_DEVOLUCIONES_BASE, PAPELES_TICKET, esHoja, esMatricial, formatoTicket, medidasTicket, paginaTicket, type FormatoTicket } from "@facthome/compartido";
import { api } from "../api";
import { Aviso, Encabezado } from "../ui";

/**
 * Diseño del ticket impreso: papel, tamaño de letra y de logo, qué datos salen y los textos del encabezado y el pie.
 * La vista previa se actualiza al instante; al guardar, todas las cajas usan el formato nuevo.
 */
interface Marca { nombre: string; logo: string | null; logoEnTicket: boolean; formato: Partial<FormatoTicket> }

export function FormatosImpresion() {
  const [m, setM] = useState<Marca | null>(null);
  const [f, setF] = useState<FormatoTicket>(FORMATO_TICKET_BASE);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [guardando, setGuardando] = useState(false);
  useEffect(() => { api<Marca>("/central/marca").then((d) => { setM(d); setF(formatoTicket(d.formato)); }).catch((e) => setMsg({ t: e.message, tipo: "error" })); }, []);
  if (!m) return <Aviso texto={msg?.t ?? ""} />;

  const set = (p: Partial<FormatoTicket>) => setF({ ...f, ...p });
  const med = medidasTicket(f);
  const guardar = async () => {
    setGuardando(true); setMsg(null);
    try { await api("/central/marca/formato", { metodo: "PUT", cuerpo: f }); setMsg({ t: "Formato guardado. Las cajas lo usan en el próximo ticket (si una caja está abierta, cierre y abra su turno o recargue su catálogo).", tipo: "ok" }); }
    catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); } finally { setGuardando(false); }
  };
  const Op = ({ k, texto }: { k: keyof FormatoTicket; texto: string }) => (
    <label className="interruptor"><input type="checkbox" checked={f[k] as boolean} onChange={(e) => set({ [k]: e.target.checked } as Partial<FormatoTicket>)} /><span>{texto}</span></label>
  );

  return (
    <>
      <Encabezado titulo="Formatos de impresión" descripcion="Diseñe el ticket que imprimen las cajas: papel, logo, datos del negocio, encabezado y pie." />
      <div className="detalle-grid" style={{ alignItems: "start" }}>
        <div>
          <div className="panel">
            <h3>Logo de la empresa</h3>
            {m.logo ? <img src={m.logo} alt="Logo" style={{ maxHeight: 70, maxWidth: "100%", background: "#fff", padding: 6, borderRadius: 8 }} /> : <p className="suave">Todavía no hay logo.</p>}
            <div className="fila-acciones">
              <button className="boton" onClick={() => { location.hash = "marca"; }}>{m.logo ? "Cambiar el logo" : "Subir el logo"}</button>
              <span className="suave pequeno">Se sube en «Logo y colores».</span>
            </div>
            <label className="campo" style={{ marginTop: 12 }}><span>Tamaño del logo en el ticket</span>
              <select value={f.logoTamano} onChange={(e) => set({ logoTamano: e.target.value as FormatoTicket["logoTamano"] })}>
                <option value="pequeno">Pequeño</option><option value="mediano">Mediano</option><option value="grande">Grande</option>
              </select>
            </label>
            <p className="suave pequeno">Para que el logo salga en el ticket, active «Imprimir el logo en el ticket» en «Logo y colores».</p>
          </div>

          <div className="panel">
            <h3>Papel y letra</h3>
            <div className="dos-col">
              <label className="campo"><span>Tamaño del papel</span>
                <select value={f.papel} onChange={(e) => set({ papel: e.target.value as FormatoTicket["papel"] })}>{PAPELES_TICKET.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
                {esMatricial(f) && <GuiaMatricial media={f.papel === "matricialmedia"} />}
                {esHoja(f) && !esMatricial(f) && <span className="suave pequeno">Para impresoras de hojas (láser o inyección): se imprime por el driver de Windows; en la caja, elija esa impresora en «Impresión».</span>}</label>
              <label className="campo"><span>Tamaño de la letra</span>
                <select value={f.letra} onChange={(e) => set({ letra: e.target.value as FormatoTicket["letra"] })}><option value="pequena">Pequeña</option><option value="normal">Normal</option><option value="grande">Grande</option></select></label>
            </div>
          </div>

          <div className="panel">
            <h3>Encabezado</h3>
            <Op k="mostrarRnc" texto="RNC de la empresa" />
            <Op k="mostrarSucursal" texto="Nombre de la sucursal" />
            <Op k="mostrarDireccion" texto="Dirección de la sucursal" />
            <Op k="mostrarTelefono" texto="Teléfono de la sucursal" />
            <label className="campo" style={{ marginTop: 10 }}><span>Líneas extra bajo el nombre (una por renglón)</span>
              <textarea rows={3} maxLength={240} value={f.encabezadoExtra} onChange={(e) => set({ encabezadoExtra: e.target.value })} placeholder={"www.minegocio.com\nLunes a sábado 8:00 a. m. – 8:00 p. m."} /></label>
          </div>

          <div className="panel">
            <h3>Cuerpo y pie</h3>
            <Op k="mostrarCajero" texto="Nombre del cajero" />
            <Op k="mostrarCliente" texto="Datos del cliente (si lo hay)" />
            <Op k="mostrarAhorro" texto="«Usted ahorró» cuando hay descuentos" />
            <Op k="mostrarQr" texto="Código QR de la factura electrónica" />
            <label className="campo" style={{ marginTop: 10 }}><span>Mensaje final</span>
              <input maxLength={120} value={f.pie} onChange={(e) => set({ pie: e.target.value })} /></label>
            <label className="campo"><span>Texto adicional al final (garantía, horario…)</span>
              <textarea rows={2} maxLength={400} value={f.pieExtra} onChange={(e) => set({ pieExtra: e.target.value })} placeholder="Horario: lunes a sábado de 8:00 a. m. a 7:00 p. m." /></label>
          </div>

          <div className="panel">
            <h3>Política de cambios y devoluciones</h3>
            <Op k="mostrarPolitica" texto="Imprimirla al final de las facturas" />
            <label className="campo" style={{ marginTop: 8 }}><span>Texto de la política (una regla por renglón)</span>
              <textarea rows={9} maxLength={1500} value={f.politica} onChange={(e) => set({ politica: e.target.value })} /></label>
            <div className="fila-acciones" style={{ justifyContent: "space-between" }}>
              <span className="suave pequeno">{f.politica.length} / 1500 · Es un modelo: ajústelo a su tienda y revíselo con su abogado.</span>
              <button className="enlace" onClick={() => set({ politica: POLITICA_DEVOLUCIONES_BASE })}>Usar la de fábrica</button>
            </div>
          </div>

          <div className="fila-acciones">
            <button className="boton primario" disabled={guardando} onClick={guardar}>Guardar formato</button>
            <button className="enlace" onClick={() => setF(FORMATO_TICKET_BASE)}>Volver al formato original</button>
          </div>
          {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
        </div>

        <VistaPapel f={f} m={m} />
      </div>
    </>
  );
}

/** Cómo dejar lista una Epson LX (LX-350, LX-310 y parecidas) con papel continuo para que la factura salga entera y sin hojas en blanco. */
function GuiaMatricial({ media }: { media: boolean }) {
  const largo = media ? "5½" : "11";
  return (
    <details className="suave pequeno" open>
      <summary><b>Configurar la impresora matricial (Epson LX)</b></summary>
      <ol style={{ paddingLeft: 18, margin: "6px 0", display: "grid", gap: 4 }}>
        <li>Instale el controlador de Epson para su modelo (LX-350, LX-310…), descargado de la página de Epson, y conecte la impresora por USB.</li>
        <li>Cree el tamaño del papel en Windows: <i>Impresoras y escáneres › Propiedades del servidor de impresión › Formularios</i>, marque «Crear un formulario nuevo»
          y póngale <b>{media ? "Continuo media 9.5 x 5.5" : "Continuo 9.5 x 11"}</b>, ancho <b>24.13 cm</b> y alto <b>{media ? "13.97" : "27.94"} cm</b>, con márgenes en 0.</li>
        <li>En <i>Preferencias de impresión</i> de la Epson: tamaño del papel el formulario que creó, origen <b>Tractor</b> (papel continuo), orientación vertical y,
          para que salga más rápido, calidad <b>Borrador</b> (Draft).</li>
        <li>En la impresora: largo de página del tractor en <b>{largo} pulg.</b> y <b>Auto tear off</b> encendido (el modo de ajustes se entra con el botón Font o Tear Off
          al encenderla, según el manual), para que el papel suba hasta la barra de corte al terminar y vuelva solo en la siguiente factura.</li>
        <li>Coloque el papel con la perforación justo en el borde de inicio (botón Load/Eject y Micro Adjust si hace falta).</li>
        <li>En la caja: <i>Configuración de esta terminal › Impresión</i>, elija la Epson y pulse <b>Imprimir prueba</b>; debe salir una sola página y terminar en la perforación.</li>
      </ol>
      La factura sale con letra de máquina y sin grises. El código QR del comprobante electrónico se imprime igual, aunque tarda un poco más.
      Si la factura es larga, sigue en la página siguiente del papel continuo. Hace falta la caja de escritorio versión 1.4 o más nueva.
    </details>
  );
}

/* ---------------- Vista previa en el papel ---------------- */

type Doc = "contado" | "plazos" | "recibo" | "cotizacion";
const DOCS: [Doc, string][] = [["contado", "Factura de contado"], ["plazos", "Factura a plazos"], ["recibo", "Recibo de pago"], ["cotizacion", "Cotización"]];
const mmPx = 96 / 25.4;
const n2 = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const Fila = ({ a, b, fuerte }: { a: ReactNode; b?: ReactNode; fuerte?: boolean }) => (
  <div className="vt-fila" style={fuerte ? { fontWeight: 800, fontSize: "1.2em" } : undefined}><span>{a}</span><span>{b}</span></div>
);

/**
 * Cómo sale en la impresora: la hoja (o el rollo) a escala, con sus márgenes y el contenido en su ancho real, con datos de muestra
 * de una mueblería. En las hojas, una raya roja marca dónde empieza la siguiente si el documento es largo. Se puede imprimir de prueba.
 */
function VistaPapel({ f, m }: { f: FormatoTicket; m: Marca }) {
  const [doc, setDoc] = useState<Doc>("contado");
  const caja = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(440);
  useLayoutEffect(() => {
    const el = caja.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAncho(el.clientWidth));
    ro.observe(el);
    setAncho(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const med = medidasTicket(f);
  const pag = paginaTicket(f);
  const [pw, ph] = pag.size.split(" ");
  const anchoMm = parseFloat(pw!);
  const altoMm = ph === "auto" ? null : parseFloat(ph!);
  const [mv, mh = mv] = pag.margen.split(" ").map((x) => parseFloat(x) || 0);
  const escala = Math.min(1, (ancho - 4) / (anchoMm * mmPx));
  const papel = PAPELES_TICKET.find((p) => p.id === f.papel)?.nombre ?? f.papel;
  const corte = pag.corteMm ?? null;
  const tamano = corte ? "hoja carta derecha; el documento va en la mitad de arriba (8½ × 5½ pulg.)" : altoMm ? `${(anchoMm / 25.4).toFixed(1).replace(".0", "")} × ${(altoMm / 25.4).toFixed(1).replace(".0", "")} pulg.` : `rollo de ${anchoMm} mm`;
  const hoja = !!altoMm;
  const imprimir = () => window.print();

  const encabezado = (
    <div className="vt-centro">
      {m.logo && m.logoEnTicket && <img src={m.logo} alt="" style={{ maxWidth: med.logoAncho, maxHeight: med.logoAlto }} />}
      <b style={{ fontSize: "1.25em" }}>{m.nombre}</b>
      {f.mostrarSucursal && <div>Sucursal Principal</div>}
      {f.mostrarRnc && <div>RNC 1-31-00000-0</div>}
      {f.mostrarDireccion && <div>Av. Duarte #100, Santo Domingo</div>}
      {f.mostrarTelefono && <div>Tel. 809-555-0100</div>}
      {f.encabezadoExtra.split("\n").filter((l) => l.trim()).map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
  const cliente = f.mostrarCliente && <><Fila a="Cliente" b="Juan Pérez Santos" /><Fila a="RNC/Cédula" b="001-0000000-1" /></>;
  const lineas = (xs: [string, number, number][]) => xs.map(([d, c, p]) => (
    <div key={d}><div>{d}</div><Fila a={`${c} × ${n2(p)}`} b={n2(c * p)} /></div>
  ));
  const pie = (
    <div className="vt-centro">
      {f.pie && <div style={{ marginTop: 6 }}>{f.pie}</div>}
      {f.pieExtra && <div style={{ marginTop: 4, fontSize: ".92em" }}>{f.pieExtra}</div>}
    </div>
  );
  const fiscal = (
    <div className="vt-centro">
      {f.mostrarQr && <div className="vt-qr">QR</div>}
      <div>Código de seguridad: <b>A1B2C3</b></div>
      <div>Fecha de firma: 11/12/2026 10:42</div>
    </div>
  );
  const venta = (items: [string, number, number][], descuento: number) => {
    const sub = items.reduce((a, [, c, p]) => a + c * p, 0);
    const itbis = Math.round((sub - descuento) * 18 / 118 * 100) / 100;
    return { sub, itbis, total: sub - descuento };
  };

  let cuerpo: ReactNode;
  if (doc === "contado" || doc === "plazos") {
    const items: [string, number, number][] = doc === "contado"
      ? [["Juego de sala 3-2-1 Toscana", 1, 72240], ["Mesa de centro Nogal", 1, 6995], ["Flete a domicilio", 1, 1500]]
      : [["Nevera 18 pies no frost NF-18 · Serie FM18-00427", 1, 47995], ["Armado e instalación", 1, 800]];
    const descuento = doc === "contado" ? 2000 : 0;
    const t = venta(items, descuento);
    cuerpo = (
      <>
        <div className="vt-centro"><b>Factura de Consumo Electrónica</b></div>
        <Fila a="e-NCF" b={<b>E320000001024</b>} />
        <Fila a="Fecha" b="11/12/2026 10:42" />
        <Fila a="Caja 1 · #1024" b={f.mostrarCajero ? "María" : ""} />
        {cliente}
        <div className="vt-linea" />
        {lineas(items)}
        <div className="vt-linea" />
        <Fila a="Subtotal" b={n2(t.sub)} />
        {descuento > 0 && f.mostrarAhorro && <Fila a="Usted ahorró" b={n2(descuento)} />}
        <Fila a="ITBIS incluido" b={n2(t.itbis)} />
        <Fila a="TOTAL" b={n2(t.total)} fuerte />
        {doc === "contado" ? <><Fila a="Efectivo" b={n2(85000)} /><Fila a="Cambio" b={n2(85000 - t.total)} /></> : (
          <>
            <Fila a="Efectivo (inicial)" b={n2(12000)} />
            <div className="vt-linea" />
            <div className="vt-centro"><b>VENTA A PLAZOS · 6 meses</b></div>
            <Fila a="Inicial pagada (REC-S01-000124)" b={n2(12000)} />
            <Fila a="Financiado" b={n2(t.total - 12000)} />
            <Fila a="Interés 12 %" b={n2(Math.round((t.total - 12000) * 0.12 * 100) / 100)} />
            <Fila a="A pagar en 6 cuotas" b={n2(Math.round((t.total - 12000) * 1.12 * 100) / 100)} fuerte />
            {[1, 2, 3, 4, 5, 6].map((q) => <div key={q}><Fila a={`Cuota ${q} · 11/${String(q).padStart(2, "0")}/2027`} b={n2(Math.round((t.total - 12000) * 1.12 / 6 * 100) / 100)} /></div>)}
            <div style={{ marginTop: 4, fontSize: ".92em" }}>Garante: Pedro Martínez · 001-0000000-9</div>
          </>
        )}
        <div className="vt-linea" />
        {fiscal}
        {pie}
        {f.mostrarPolitica && f.politica.trim() && <><div className="vt-linea" /><div style={{ whiteSpace: "pre-line", fontSize: ".85em", lineHeight: 1.3 }}>{f.politica.trim()}</div></>}
      </>
    );
  } else if (doc === "recibo") {
    cuerpo = (
      <>
        <div className="vt-centro"><b>RECIBO DE PAGO</b><div>No. REC-S01-000123</div></div>
        <Fila a="Fecha" b="11/12/2026 10:42" />
        <Fila a="Cliente" b="Juan Pérez Santos" />
        <Fila a="Documento" b="001-0000000-1" />
        <Fila a="Contrato" b="CON-0012" />
        <Fila a="Incluye mora" b={n2(405)} />
        <div className="vt-linea" />
        <div className="vt-centro"><b>FACTURAS AFECTADAS</b></div>
        <Fila a="E320000000980 (queda 16,200.00)" b={n2(8505)} />
        <div className="vt-linea" />
        <Fila a="Saldo anterior" b={n2(38855)} />
        <Fila a="ABONO" b={n2(8505)} fuerte />
        <Fila a="Saldo pendiente" b={n2(30350)} />
        <div className="vt-linea" />
        <Fila a="Tarjeta 482913" b={n2(5000)} />
        <Fila a="Efectivo" b={n2(3505)} />
        {f.mostrarCajero && <Fila a="Cajero" b="María" />}
        <div className="vt-centro" style={{ marginTop: 6 }}>Documento no fiscal · Gracias por su pago</div>
      </>
    );
  } else {
    const items: [string, number, number][] = [["Juego de comedor Roma (mesa + 6 sillas)", 1, 44995], ["Colchón ortopédico queen", 1, 21995], ["Flete a domicilio", 1, 1500]];
    const t = venta(items, 0);
    cuerpo = (
      <>
        <div className="vt-centro"><b>COTIZACIÓN</b><div>Documento no fiscal · no válido como factura</div></div>
        <Fila a="Fecha" b="11/12/2026" />
        <Fila a="Válida hasta" b="18/12/2026" />
        {cliente}
        <div className="vt-linea" />
        {lineas(items)}
        <div className="vt-linea" />
        <Fila a="ITBIS incluido" b={n2(t.itbis)} />
        <Fila a="TOTAL" b={n2(t.total)} fuerte />
        <Fila a="A plazos: 6 cuotas de" b={n2(Math.round(t.total * 0.8 * 1.12 / 6 * 100) / 100)} />
        <div className="vt-centro" style={{ marginTop: 6 }}>Precios sujetos a existencia y a cambio después de la fecha de validez.</div>
      </>
    );
  }

  return (
    <div className="panel vp-panel" style={{ position: "sticky", top: 76 }}>
      <style>{`@media print {
        @page { size: ${pag.size}; margin: ${pag.margen}; }
        body * { visibility: hidden !important; }
        .vp-hoja, .vp-hoja * { visibility: visible !important; }
        .vp-escala { zoom: 1 !important; }
        .vp-hoja { position: fixed !important; left: 0; top: 0; padding: 0 !important; box-shadow: none !important; background: #fff !important; min-height: 0 !important; width: auto !important; }
      }`}</style>
      <div className="fila-acciones" style={{ justifyContent: "space-between", alignItems: "baseline", marginTop: 0 }}>
        <h3 style={{ margin: 0 }}>Vista previa</h3>
        <button className="boton chico" onClick={imprimir} title="Imprime esta muestra con la impresora que elija">Imprimir prueba</button>
      </div>
      <p className="suave pequeno" style={{ margin: "4px 0 8px" }}>{papel} · {tamano}{hoja ? `, márgenes de ${mv} mm` : ""} · así sale en la impresora, con datos de muestra.</p>
      <div className="vp-docs">
        {DOCS.map(([id, t]) => <button key={id} className={"chip" + (doc === id ? " activo" : "")} onClick={() => setDoc(id)}>{t}</button>)}
      </div>
      <div ref={caja} className="vp-mesa">
        <div className="vp-escala" style={{ zoom: escala }}>
          <div className={"vp-hoja" + (hoja ? " es-hoja" : " es-rollo")}
            style={{ position: "relative", width: `${anchoMm}mm`, minHeight: altoMm ? `${altoMm}mm` : undefined, padding: hoja ? `${mv}mm ${mh}mm` : "3mm 0",
              ...(altoMm ? { backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent calc(${altoMm}mm - 1px), #e53935 calc(${altoMm}mm - 1px), #e53935 ${altoMm}mm)` } : {}) }}>
            <div className={"vista-ticket" + (esMatricial(f) ? " vt-matricial" : "")} style={{ width: med.ancho, fontSize: med.letra, margin: hoja ? 0 : "0 auto", padding: 0, boxShadow: "none" }}>
              {encabezado}
              <div className="vt-linea" />
              {cuerpo}
            </div>
            {corte && <div className="vp-corte" style={{ top: `${corte}mm` }}><span>✂ corte · mitad de la hoja</span></div>}
          </div>
        </div>
      </div>
      {hoja && <p className="suave pequeno" style={{ marginBottom: 0 }}>{corte
        ? "Se pone en la impresora una hoja carta derecha; el documento sale en la mitad de arriba y se corta por la línea punteada. Si es más largo, sigue en la mitad de abajo."
        : "La raya roja marca dónde termina la hoja: lo que pase de ahí sale en la siguiente."}</p>}
      {!hoja && <p className="suave pequeno" style={{ marginBottom: 0 }}>En rollo, el papel se corta justo debajo del último renglón.</p>}
    </div>
  );
}

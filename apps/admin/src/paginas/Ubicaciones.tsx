import { useEffect, useState } from "react";
import { api } from "../api";
import { Aviso, Encabezado, useDatos } from "../ui";

/**
 * Ubicaciones del almacén: estante › nivel › posición (por ejemplo A-2-5). Al recibir una compra se anota dónde se guardó
 * cada artículo, para encontrar rápido una nevera o un juego de sala en la bodega.
 */
interface Ubic { id: string; almacenId: string; almacen: string; estante: string; nivel: number; posicion: string; activo: boolean; productos: number }

export function Ubicaciones() {
  return (
    <>
      <Encabezado titulo="Ubicaciones del almacén" />
      <p className="suave" style={{ marginTop: 0 }}>Estantes, niveles y posiciones de cada almacén. Al recibir una compra se elige dónde se guarda cada artículo; el número junto a cada posición es cuántos productos tiene.</p>
      <ListaUbicaciones />
    </>
  );
}

function ListaUbicaciones() {
  const lista = useDatos<Ubic[]>("/central/ubicaciones", []);
  const almacenes = useDatos<{ id: string; nombre: string }[]>("/central/ubicaciones/almacenes", []);
  const [almacenId, setAlmacenId] = useState("");
  const [estante, setEstante] = useState("");
  const [nivel, setNivel] = useState("1");
  const [posiciones, setPosiciones] = useState("10");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  useEffect(() => { if (!almacenId && almacenes.datos?.[0]) setAlmacenId(almacenes.datos[0].id); }, [almacenes.datos, almacenId]);
  const crear = async () => {
    setMsg(null);
    try {
      const r = await api<{ creadas: number }>("/central/ubicaciones", { cuerpo: { almacenId, estante, nivel: Number(nivel), posiciones: Number(posiciones) } });
      setMsg({ t: `Listo: ${r.creadas} ubicación(es) nueva(s) en el estante ${estante.toUpperCase()}, nivel ${nivel}.`, tipo: "ok" });
      lista.recargar();
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  const alternar = async (u: Ubic) => {
    try { await api(`/central/ubicaciones/${u.id}`, { metodo: "PUT", cuerpo: { activo: !u.activo } }); lista.recargar(); } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
  };
  // Se agrupan por estante: un estante, sus niveles y sus posiciones
  const porEstante = new Map<string, Ubic[]>();
  for (const u of lista.datos ?? []) { const k = `${u.almacen} · Estante ${u.estante}`; porEstante.set(k, [...(porEstante.get(k) ?? []), u]); }
  return (
    <>
      <div className="tarjeta" style={{ marginTop: 10 }}>
        <b>Crear ubicaciones</b>
        <p className="suave" style={{ margin: "4px 0 8px" }}>Cada ubicación es estante › nivel › posición (por ejemplo A-2-5 es el estante A, nivel 2, posición 5). Escriba cuántas posiciones tiene ese nivel y se crean todas de una vez. Luego, en la ficha de cada producto, elija dónde está.</p>
        <div className="panel cab-compra" style={{ flexWrap: "wrap" }}>
          <label className="campo"><span>Almacén</span><select value={almacenId} onChange={(e) => setAlmacenId(e.target.value)}>{(almacenes.datos ?? []).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}</select></label>
          <label className="campo"><span>Estante</span><input value={estante} onChange={(e) => setEstante(e.target.value)} placeholder="A" style={{ width: 90 }} /></label>
          <label className="campo"><span>Nivel</span><input className="numero" inputMode="numeric" value={nivel} onChange={(e) => setNivel(e.target.value.replace(/\D/g, ""))} style={{ width: 80 }} /></label>
          <label className="campo"><span>Posiciones</span><input className="numero" inputMode="numeric" value={posiciones} onChange={(e) => setPosiciones(e.target.value.replace(/\D/g, ""))} style={{ width: 90 }} /></label>
          <button className="boton primario" disabled={!almacenId || !estante.trim() || !Number(nivel) || !Number(posiciones)} onClick={crear}>Crear</button>
        </div>
        {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      </div>
      <Aviso texto={lista.error} />
      {[...porEstante.entries()].map(([titulo, us]) => (
        <div key={titulo} className="tarjeta" style={{ marginTop: 10 }}>
          <b>{titulo}</b>
          {[...new Set(us.map((u) => u.nivel))].sort((a, b) => a - b).map((nv) => (
            <div key={nv} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", marginTop: 8 }}>
              <span className="suave" style={{ width: 70 }}>Nivel {nv}</span>
              {us.filter((u) => u.nivel === nv).map((u) => (
                <button key={u.id} className="boton chico" onClick={() => alternar(u)} title={u.activo ? "Clic para desactivar" : "Clic para activar"}
                  style={{ opacity: u.activo ? 1 : 0.4, textDecoration: u.activo ? undefined : "line-through" }}>
                  {u.posicion}{u.productos > 0 ? ` · ${u.productos}` : ""}
                </button>))}
            </div>))}
        </div>))}
      {(lista.datos ?? []).length === 0 && !lista.cargando && <p className="suave">Todavía no hay ubicaciones: cree la primera arriba.</p>}
    </>
  );
}


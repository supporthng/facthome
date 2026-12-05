import { Fragment, useState } from "react";
import { api, sesionActual } from "../api";
import { Aviso, ElegirOpcion, Encabezado, Tabla, useCatalogo, useDatos } from "../ui";

interface Usuario { id: string; nombre: string; usuario: string; activo: boolean; rolId: string; rol: string; tienePin: boolean; tieneClave: boolean; sucursales: string[] | null }
interface Rol { id: string; nombre: string; permisos: string[]; usuarios: number }
interface Permiso { id: string; grupo: "Caja" | "Administración"; nombre: string }

/**
 * Quién entra y qué puede hacer.
 *  - Contraseña: para la Administración.
 *  - PIN (4 a 6 números): para entrar a la caja y para aprobar como supervisor.
 */
export function Usuarios() {
  const [pestana, setPestana] = useState<"usuarios" | "roles" | "permisos">("usuarios");
  return (
    <>
      <Encabezado titulo="Usuarios y permisos" descripcion="La contraseña sirve para la Administración; el PIN, para entrar a la caja y aprobar como supervisor." />
      <div className="pestanas">
        <button className={pestana === "usuarios" ? "activa" : ""} onClick={() => setPestana("usuarios")}>Usuarios</button>
        <button className={pestana === "roles" ? "activa" : ""} onClick={() => setPestana("roles")}>Roles</button>
        <button className={pestana === "permisos" ? "activa" : ""} onClick={() => setPestana("permisos")}>Permisos</button>
      </div>
      {pestana === "usuarios" ? <ListaUsuarios /> : pestana === "roles" ? <Roles /> : <MatrizPermisos />}
    </>
  );
}

function ListaUsuarios() {
  const usuarios = useDatos<Usuario[]>("/central/usuarios");
  const roles = useDatos<Rol[]>("/central/roles");
  const [editar, setEditar] = useState<Usuario | "nuevo" | null>(null);
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const { sucursales } = useCatalogo();
  const nombresSucursales = (ids: string[] | null) =>
    !ids ? <span className="suave">Todas</span> : ids.map((id) => sucursales.find((s) => s.id === id)?.nombre ?? "otra").join(", ");
  return (
    <>
      <div className="fila-acciones" style={{ marginTop: 0, marginBottom: 12 }}>
        <span className="flex" />
        <button className="boton primario" onClick={() => setEditar("nuevo")}>Nuevo usuario</button>
      </div>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <Tabla
        filas={usuarios.datos ?? []}
        clave={(u) => u.id}
        columnas={[
          { titulo: "Nombre", valor: (u) => <span className={u.activo ? "" : "suave"}><b>{u.nombre}</b>{!u.activo && " (inactivo)"}</span> },
          { titulo: "Usuario", valor: (u) => <span className="mono">{u.usuario}</span> },
          { titulo: "Rol", valor: (u) => u.rol },
          { titulo: "Sucursales", valor: (u) => nombresSucursales(u.sucursales) },
          { titulo: "Administración", valor: (u) => (u.tieneClave ? "Con contraseña" : <span className="suave">Sin contraseña</span>) },
          { titulo: "Caja", valor: (u) => (u.tienePin ? "Con PIN" : <span className="suave">Sin PIN</span>) },
          { titulo: "", valor: (u) => <button className="enlace" onClick={() => setEditar(u)}>Editar</button> },
        ]}
      />
      {editar && roles.datos && (
        <EditarUsuario
          usuario={editar === "nuevo" ? null : editar}
          roles={roles.datos}
          onCerrar={() => setEditar(null)}
          onListo={(t) => { setEditar(null); setMsg({ t, tipo: "ok" }); usuarios.recargar(); }}
        />
      )}
    </>
  );
}

function EditarUsuario({ usuario, roles, onCerrar, onListo }: { usuario: Usuario | null; roles: Rol[]; onCerrar: () => void; onListo: (t: string) => void }) {
  const [nombre, setNombre] = useState(usuario?.nombre ?? "");
  const [nick, setNick] = useState(usuario?.usuario ?? "");
  const [rolId, setRolId] = useState(usuario?.rolId ?? roles.find((r) => !r.permisos.includes("*"))?.id ?? roles[0]?.id ?? "");
  const [clave, setClave] = useState("");
  const [pin, setPin] = useState("");
  const [quitarPin, setQuitarPin] = useState(false);
  const [activo, setActivo] = useState(usuario?.activo ?? true);
  const { sucursales: todas } = useCatalogo();
  const [soloAlgunas, setSoloAlgunas] = useState(!!usuario?.sucursales);
  const [elegidas, setElegidas] = useState<Set<string>>(new Set(usuario?.sucursales ?? []));
  const alternarSucursal = (id: string) => { const n = new Set(elegidas); if (n.has(id)) n.delete(id); else n.add(id); setElegidas(n); };
  const sucursalesElegidas = soloAlgunas ? [...elegidas] : null;
  const [error, setError] = useState("");
  const yo = usuario?.id === sesionActual().usuarioId;
  const rol = roles.find((r) => r.id === rolId);
  const usaCaja = rol?.permisos.some((p) => p === "*" || !p.startsWith("admin."));
  const usaAdmin = rol?.permisos.some((p) => p === "*" || p.startsWith("admin."));

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      if (!usuario) {
        await api("/central/usuarios", { cuerpo: { nombre, usuario: nick, rolId, clave: clave || undefined, pin: pin || undefined, sucursales: sucursalesElegidas } });
        onListo(`${nombre} creado.${pin ? " Ya puede entrar a la caja con su PIN." : ""}`);
      } else {
        await api(`/central/usuarios/${usuario.id}`, {
          metodo: "PATCH",
          cuerpo: {
            nombre, ...(yo ? {} : { rolId, activo, sucursales: sucursalesElegidas }),
            ...(clave ? { clave } : {}),
            ...(quitarPin ? { pin: null } : pin ? { pin } : {}),
          },
        });
        onListo(`Cambios de ${nombre} guardados.`);
      }
    } catch (e) { setError((e as Error).message); }
  };

  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <form className="modal" onMouseDown={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2 style={{ marginTop: 0 }}>{usuario ? `Editar ${usuario.nombre}` : "Nuevo usuario"}</h2>
        <div className="dos-col">
          <label className="campo"><span>Nombre completo</span><input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} /></label>
          <label className="campo"><span>Usuario</span><input value={nick} disabled={!!usuario} onChange={(e) => setNick(e.target.value.toLowerCase().replace(/\s/g, ""))} autoCapitalize="none" placeholder="maria.perez" /></label>
        </div>
        <label className="campo"><span>Rol</span>
          <ElegirOpcion valor={rolId} disabled={yo} onCambiar={setRolId} ariaLabel="Rol" opciones={roles.map((r) => ({ id: r.id, texto: r.nombre }))} />
        </label>
        <div className="dos-col">
          <label className="campo">
            <span>{usuario?.tieneClave ? "Nueva contraseña (vacía = no cambia)" : "Contraseña de la Administración"}</span>
            <input type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="new-password" disabled={!usaAdmin} placeholder={usaAdmin ? "8 o más caracteres" : "Su rol no usa la Administración"} />
          </label>
          <label className="campo">
            <span>{usuario?.tienePin ? "Nuevo PIN (vacío = no cambia)" : "PIN de caja"}</span>
            <input type="text" inputMode="numeric" pattern="[0-9]*" name="pin-caja" value={pin} disabled={quitarPin || !usaCaja} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder={usaCaja ? "4 a 6 números" : "Su rol no usa la caja"} autoComplete="off" />
          </label>
        </div>
        {usaCaja && !quitarPin && (
          <div className="pin-pad" aria-label="Teclado numérico para el PIN">
            <span className="suave pequeno">PIN de caja con el teclado en pantalla:</span>
            <div className="pin-pad-teclas">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button type="button" key={d} onPointerDown={(e) => e.preventDefault()} onClick={() => setPin((x) => (x + d).slice(0, 6))}>{d}</button>
              ))}
              <button type="button" className="aux" onPointerDown={(e) => e.preventDefault()} onClick={() => setPin("")}>Borrar todo</button>
              <button type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => setPin((x) => (x + "0").slice(0, 6))}>0</button>
              <button type="button" className="aux" onPointerDown={(e) => e.preventDefault()} onClick={() => setPin((x) => x.slice(0, -1))}>⌫</button>
            </div>
          </div>
        )}
        <fieldset className="grupo-permisos acceso-sucursales" disabled={yo}>
          <legend>Sucursales a las que tiene acceso</legend>
          <label className="interruptor"><input type="radio" name="acceso" checked={!soloAlgunas} onChange={() => setSoloAlgunas(false)} /><span>Todas, incluidas las que se creen después</span></label>
          <label className="interruptor"><input type="radio" name="acceso" checked={soloAlgunas} onChange={() => setSoloAlgunas(true)} /><span>Solo estas:</span></label>
          {soloAlgunas && (
            <div className="lista-sucursales">
              {todas.map((s) => (
                <label key={s.id} className="interruptor"><input type="checkbox" checked={elegidas.has(s.id)} onChange={() => alternarSucursal(s.id)} /><span>{s.nombre}{s.tipo === "ALMACEN" ? " (almacén)" : ""}</span></label>
              ))}
            </div>
          )}
          <p className="suave pequeno" style={{ margin: "4px 0 0" }}>
            {yo ? "Su propio acceso lo cambia otro administrador." : "Solo podrá entrar a las cajas de esas sucursales y, en la Administración, solo verá y operará esas sucursales."}
          </p>
        </fieldset>
        {usuario?.tienePin && <label className="interruptor"><input type="checkbox" checked={quitarPin} onChange={(e) => setQuitarPin(e.target.checked)} /><span>Quitarle el PIN (ya no entra a la caja)</span></label>}
        {usuario && !yo && <label className="interruptor"><input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} /><span>{activo ? "Activo" : "Inactivo: no puede entrar"}</span></label>}
        {usuario && !yo && <OtrasEmpresas usuario={usuario} />}
        {error && <Aviso texto={error} />}
        <div className="acciones-modal">
          <button type="button" className="boton" onClick={onCerrar}>Cancelar</button>
          <button className="boton primario" disabled={nombre.trim().length < 2 || nick.length < 3 || !rolId || (soloAlgunas && !elegidas.size)}>{usuario ? "Guardar" : "Crear usuario"}</button>
        </div>
      </form>
    </div>
  );
}

/** Dar acceso a esta persona en otras empresas del grupo (mismo usuario y contraseña, sin PIN). */
function OtrasEmpresas({ usuario }: { usuario: Usuario }) {
  const { datos } = useDatos<{ id: string; nombre: string; rnc: string; actual: boolean }[]>("/central/empresas");
  const [elegidas, setElegidas] = useState<Set<string>>(new Set());
  const [clave, setClave] = useState("");
  const [msg, setMsg] = useState<{ t: string; tipo: "ok" | "error" } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const otras = (datos ?? []).filter((e) => !e.actual);
  if (otras.length === 0) return null;
  const dar = async () => {
    setOcupado(true); setMsg(null);
    try {
      const r = await api<{ creados: number; omitidos: number }>(`/central/usuarios/${usuario.id}/compartir`, { cuerpo: { empresaIds: [...elegidas], clave } });
      setMsg({ t: `Listo: acceso creado en ${r.creados} empresa(s)${r.omitidos ? `, ${r.omitidos} ya tenían un usuario con ese nombre` : ""}. Su PIN de caja se asigna en cada empresa.`, tipo: "ok" });
      setClave(""); setElegidas(new Set());
    } catch (e) { setMsg({ t: (e as Error).message, tipo: "error" }); }
    setOcupado(false);
  };
  return (
    <fieldset className="grupo-permisos">
      <legend>Dar acceso en otras empresas</legend>
      {otras.map((e) => (
        <label key={e.id} className="interruptor"><input type="checkbox" checked={elegidas.has(e.id)} onChange={() => { const n = new Set(elegidas); if (n.has(e.id)) n.delete(e.id); else n.add(e.id); setElegidas(n); }} /><span>{e.nombre} · RNC {e.rnc}</span></label>
      ))}
      <input type="password" autoComplete="current-password" placeholder="Su contraseña" value={clave} onChange={(e) => setClave(e.target.value)} />
      <button type="button" className="boton" disabled={ocupado || !clave || !elegidas.size} onClick={dar}>Dar acceso</button>
      {msg && <Aviso texto={msg.t} tipo={msg.tipo} />}
      <p className="suave pequeno" style={{ margin: "4px 0 0" }}>Se crea con el mismo usuario y contraseña y un rol del mismo nombre. El PIN de caja es de cada empresa.</p>
    </fieldset>
  );
}

function Roles() {
  const roles = useDatos<Rol[]>("/central/roles");
  const permisos = useDatos<Permiso[]>("/central/roles/permisos");
  const [editar, setEditar] = useState<Rol | "nuevo" | null>(null);
  const nombreDe = (id: string) => permisos.datos?.find((p) => p.id === id)?.nombre ?? id;
  return (
    <>
      <div className="fila-acciones" style={{ marginTop: 0, marginBottom: 12 }}>
        <span className="suave">Un rol es un conjunto de permisos. Cada usuario tiene un rol.</span>
        <span className="flex" />
        <button className="boton primario" onClick={() => setEditar("nuevo")}>Nuevo rol</button>
      </div>
      <div className="lista-roles">
        {(roles.datos ?? []).map((r) => (
          <div key={r.id} className="panel">
            <div className="encabezado-sub">
              <h3>{r.nombre} <span className="suave pequeno">· {r.usuarios} usuario(s)</span></h3>
              {!r.permisos.includes("*") && <button className="enlace" onClick={() => setEditar(r)}>Editar</button>}
            </div>
            <p className="suave pequeno">{r.permisos.includes("*") ? "Todos los permisos" : r.permisos.map(nombreDe).join(" · ") || "Sin permisos"}</p>
          </div>
        ))}
      </div>
      {editar && permisos.datos && (
        <EditarRol rol={editar === "nuevo" ? null : editar} permisos={permisos.datos} onCerrar={() => setEditar(null)} onListo={() => { setEditar(null); roles.recargar(); }} />
      )}
    </>
  );
}

/** Qué permiso tiene cada rol, en una sola tabla. Marcar o desmarcar guarda al instante. */
function MatrizPermisos() {
  const roles = useDatos<Rol[]>("/central/roles");
  const permisos = useDatos<Permiso[]>("/central/roles/permisos");
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState("");
  if (!roles.datos || !permisos.datos) return <p className="suave">Cargando…</p>;
  const cambiar = async (r: Rol, permiso: string) => {
    const nuevos = r.permisos.includes(permiso) ? r.permisos.filter((x) => x !== permiso) : [...r.permisos, permiso];
    setOcupado(r.id + permiso); setMsg("");
    try { await api(`/central/roles/${r.id}`, { metodo: "PATCH", cuerpo: { nombre: r.nombre, permisos: nuevos } }); roles.recargar(); }
    catch (e) { setMsg((e as Error).message); }
    setOcupado("");
  };
  return (
    <>
      <p className="suave">Cada columna es un rol. Marque o desmarque para cambiar lo que puede hacer; se guarda al momento y aplica la próxima vez que la persona inicie sesión. El rol con todos los permisos no se edita.</p>
      {msg && <Aviso texto={msg} />}
      <div className="tabla-contenedor">
        <table className="tabla">
          <thead><tr><th>Permiso</th>{roles.datos.map((r) => <th key={r.id} style={{ textAlign: "center" }}>{r.nombre}<div className="suave pequeno" style={{ textTransform: "none", letterSpacing: 0 }}>{r.usuarios} usuario(s)</div></th>)}</tr></thead>
          <tbody>
            {(["Caja", "Administración"] as const).map((g) => (
              <Fragment key={g}>
                <tr><td colSpan={roles.datos!.length + 1} style={{ background: "var(--fondo)", fontWeight: 600 }}>{g}</td></tr>
                {permisos.datos!.filter((p) => p.grupo === g).map((p) => (
                  <tr key={p.id}>
                    <td>{p.nombre}</td>
                    {roles.datos!.map((r) => {
                      const todo = r.permisos.includes("*");
                      return (
                        <td key={r.id} style={{ textAlign: "center" }}>
                          <input type="checkbox" aria-label={`${r.nombre}: ${p.nombre}`} checked={todo || r.permisos.includes(p.id)} disabled={todo || ocupado === r.id + p.id} onChange={() => cambiar(r, p.id)} />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** Rol «Encargado»: aprueba en la caja (descuentos, anulaciones, retiros, cerrar la caja con turno abierto) y maneja productos, precios e inventario.
 *  Las sucursales que ve las decide el usuario (sin limitarlas, ve todas). */
const PLANTILLA_ENCARGADO = ["venta.crear", "venta.descuento", "venta.precio", "venta.anular", "venta.corregir", "cliente.precio", "caja.retiro", "caja.gasto",
  "caja.salir", "cxc.abono", "admin.productos", "admin.precios", "admin.inventario", "admin.traspasos", "admin.recibir"];

/** Rol «Cajero de cobros» (mueblería): vende, cobra abonos en caja y, en la administración, ve las cuentas de los clientes, cobra y da seguimiento a la mora.
 *  No anula abonos, no ajusta saldos, no cambia planes ni intereses ni recupera mercancía. */
const PLANTILLA_COBROS = ["venta.crear", "turno.abrir", "cxc.abono", "admin.cobros"];

/** Rol «Mesero»: entra a la caja solo al salón con su PIN, toma pedidos de sus mesas y pide la pre-cuenta (no abre turno ni cobra). */
const PLANTILLA_MESERO = ["salon.mesero"];

function EditarRol({ rol, permisos, onCerrar, onListo }: { rol: Rol | null; permisos: Permiso[]; onCerrar: () => void; onListo: () => void }) {
  const [nombre, setNombre] = useState(rol?.nombre ?? "");
  const [marcados, setMarcados] = useState<Set<string>>(new Set(rol?.permisos ?? ["venta.crear"]));
  const [error, setError] = useState("");
  const alternar = (id: string) => { const n = new Set(marcados); if (n.has(id)) n.delete(id); else n.add(id); setMarcados(n); };
  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (rol) await api(`/central/roles/${rol.id}`, { metodo: "PATCH", cuerpo: { nombre, permisos: [...marcados] } });
      else await api("/central/roles", { cuerpo: { nombre, permisos: [...marcados] } });
      onListo();
    } catch (e) { setError((e as Error).message); }
  };
  return (
    <div className="fondo-modal" onMouseDown={onCerrar}>
      <form className="modal ancho" onMouseDown={(e) => e.stopPropagation()} onSubmit={guardar}>
        <h2 style={{ marginTop: 0 }}>{rol ? `Rol ${rol.nombre}` : "Nuevo rol"}</h2>
        <label className="campo"><span>Nombre del rol</span><input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Encargado de tienda" /></label>
        {!rol && <button type="button" className="boton" style={{ marginBottom: 10 }} onClick={() => { setNombre("Encargado"); setMarcados(new Set(PLANTILLA_ENCARGADO)); }}>Usar plantilla «Encargado»</button>}
        {!rol && <button type="button" className="boton" style={{ marginBottom: 10, marginLeft: 8 }} onClick={() => { setNombre("Mesero"); setMarcados(new Set(PLANTILLA_MESERO)); }}>Usar plantilla «Mesero»</button>}
        {!rol && <button type="button" className="boton" style={{ marginBottom: 10, marginLeft: 8 }} onClick={() => { setNombre("Cajero de cobros"); setMarcados(new Set(PLANTILLA_COBROS)); }}>Usar plantilla «Cajero de cobros»</button>}
        <div className="dos-col">
          {(["Caja", "Administración"] as const).map((g) => (
            <fieldset key={g} className="grupo-permisos">
              <legend>{g}</legend>
              {permisos.filter((p) => p.grupo === g).map((p) => (
                <label key={p.id} className="casilla-permiso"><input type="checkbox" checked={marcados.has(p.id)} onChange={() => alternar(p.id)} /><span>{p.nombre}</span></label>
              ))}
            </fieldset>
          ))}
        </div>
        {error && <Aviso texto={error} />}
        <div className="acciones-modal">
          <button type="button" className="boton" onClick={onCerrar}>Cancelar</button>
          <button className="boton primario" disabled={nombre.trim().length < 2}>Guardar rol</button>
        </div>
      </form>
    </div>
  );
}

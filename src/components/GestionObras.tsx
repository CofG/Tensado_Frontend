import React, { useEffect, useMemo, useState } from "react";
import { AlertBanner } from "./AlertBanner";
import { crmListOportunidadesTensado, esOportunidadTensado, type Oportunidad } from "../services/apiCrm";
import { apiListUsuariosTensado, type UsuarioTensado } from "../services/apiService";
import { apiGetObrasDisponibles } from "../services/appApi";
import { MODULOS, puede } from "../services/permisos";
import {
  tensadoCrearObra,
  tensadoActualizarEstadoObra,
  tensadoListObraUsuarios,
  tensadoAsignarUsuario,
  tensadoRetirarUsuario,
  tensadoListClientesEmpresas,
  type Obra,
  type ObraUsuario,
  type EstadoObra
} from "../services/apiTensado";

const ESTADOS: EstadoObra[] = ["ACTIVA", "INACTIVA", "FINALIZADA"];

// Gestión de obras (solo administrador): crea obras desde oportunidades ganadas del CRM
export const GestionObras: React.FC<{ permisos?: any }> = ({ permisos }) => {
  // Gestión de Obras: CREAR -> crear obra; EDITAR -> cambiar estado y asignar/quitar usuarios
  const puedeCrear = puede(permisos, MODULOS.OBRAS, "CREAR");
  const puedeEditar = puede(permisos, MODULOS.OBRAS, "EDITAR");
  const [oportunidades, setOportunidades] = useState<Oportunidad[]>([]);
  const [obras, setObras] = useState<Obra[]>([]);
  const [seleccionada, setSeleccionada] = useState<string>("");
  const [cargando, setCargando] = useState(false);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [usuariosTensado, setUsuariosTensado] = useState<UsuarioTensado[]>([]);
  const [obraSeleccionada, setObraSeleccionada] = useState<Obra | null>(null);
  const [asignaciones, setAsignaciones] = useState<ObraUsuario[]>([]);
  const [usuarioAAsignar, setUsuarioAAsignar] = useState("");
  const [empresasPorUsuario, setEmpresasPorUsuario] = useState<Record<number, string>>({});

  const extraerEmpresas = (raw: unknown): Record<number, string> => {
    const mapa: Record<number, string> = {};
    const agregar = (id: unknown, empresa: unknown) => {
      const uid = Number(id);
      const emp = typeof empresa === "string" ? empresa.trim() : "";
      if (Number.isFinite(uid) && uid > 0 && emp) mapa[uid] = emp;
    };
    const procesarLista = (lista: unknown[]) => {
      lista.forEach((item) => {
        if (item && typeof item === "object") {
          const obj = item as Record<string, any>;
          agregar(obj.usuario_id ?? obj.id, obj.empresa);
        }
      });
    };
    const procesarObjeto = (obj: Record<string, any>) => {
      Object.entries(obj).forEach(([k, v]) => {
        if (typeof v === "string") agregar(k, v);
        else if (v && typeof v === "object") agregar((v as any).usuario_id ?? k, (v as any).empresa);
      });
    };
    if (Array.isArray(raw)) procesarLista(raw);
    else if (raw && typeof raw === "object") {
      const obj = raw as Record<string, any>;
      const lista = [obj.empresas, obj.items, obj.clientes].find(Array.isArray);
      if (lista) procesarLista(lista);
      else if (obj.empresas && typeof obj.empresas === "object") procesarObjeto(obj.empresas);
      else procesarObjeto(obj);
    }
    return mapa;
  };

  const cargar = async () => {
    setCargando(true);
    setError("");
    const errores: string[] = [];
    try {
      const [opsRes, obrasRes, usuariosRes, empresasRes] = await Promise.allSettled([
        crmListOportunidadesTensado(),
        apiGetObrasDisponibles(),
        apiListUsuariosTensado(),
        tensadoListClientesEmpresas()
      ]);

      if (opsRes.status === "fulfilled") {
        setOportunidades(Array.isArray(opsRes.value) ? opsRes.value : []);
      } else {
        errores.push(opsRes.reason?.message || "No se pudieron cargar las oportunidades del CRM.");
      }

      if (obrasRes.status === "fulfilled") {
        setObras(Array.isArray(obrasRes.value) ? obrasRes.value : []);
      } else {
        errores.push(obrasRes.reason?.message || "No se pudieron cargar las obras.");
      }

      if (usuariosRes.status === "fulfilled") {
        setUsuariosTensado(Array.isArray(usuariosRes.value) ? usuariosRes.value : []);
      } else {
        errores.push(usuariosRes.reason?.message || "No se pudieron cargar los usuarios de Tensado.");
      }

      if (empresasRes.status === "fulfilled" && empresasRes.value) {
        setEmpresasPorUsuario(extraerEmpresas(empresasRes.value));
      }

      if (errores.length > 0) {
        setError(errores.join(" "));
      }
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargar();
  }, []);

  // Oportunidades elegibles que todavía no tienen obra en Tensado
  const disponibles = useMemo(() => {
    const conObra = new Set(obras.map((o) => Number(o.oportunidad_id)));
    return oportunidades.filter((o) => esOportunidadTensado(o) && !conObra.has(Number(o.id)));
  }, [oportunidades, obras]);

  const crearObra = async () => {
    if (!seleccionada) return;
    setCreando(true);
    setError("");
    setMensaje("");
    try {
      const nueva = await tensadoCrearObra(Number(seleccionada));
      setObras((prev) => [nueva, ...prev.filter((o) => o.obra_id !== nueva.obra_id)]);
      setMensaje(`Obra "${nueva.nombre_obra}" creada (${nueva.codigo_seguimiento}).`);
      setSeleccionada("");
      await cargar();
    } catch (e: any) {
      setError(e.message || "No se pudo crear la obra.");
    } finally {
      setCreando(false);
    }
  };

  const cambiarEstado = async (obra: Obra, estado: EstadoObra) => {
    setError("");
    setMensaje("");
    try {
      await tensadoActualizarEstadoObra(obra.obra_id, estado);
      setObras((prev) => prev.map((o) => (o.obra_id === obra.obra_id ? { ...o, estado } : o)));
    } catch (e: any) {
      setError(e.message || "No se pudo actualizar el estado.");
    }
  };

  const nombreUsuario = (id: number, empresaObra?: string | null) => {
    const u = usuariosTensado.find((x) => x.usuario_id === id);
    const emp = (empresaObra || empresasPorUsuario[id] || "").trim();
    const base = u ? `${u.nombre} (${u.username})` : `Usuario #${id}`;
    return emp ? `${base} — ${emp}` : base;
  };

  const cargarAsignaciones = async (obra: Obra) => {
    setError("");
    try {
      const lista = await tensadoListObraUsuarios(obra.obra_id);
      setAsignaciones(lista.filter((a) => a.activo));
    } catch (e: any) {
      setError(e.message || "No se pudieron cargar los usuarios de la obra.");
    }
  };

  const seleccionarObra = async (obra: Obra) => {
    setObraSeleccionada(obra);
    setUsuarioAAsignar("");
    setMensaje("");
    await cargarAsignaciones(obra);
  };

  // Solo usuarios con acceso a TENSADO que todavía no están asignados a la obra
  const candidatos = usuariosTensado.filter((u) => !asignaciones.some((a) => a.usuario_id === u.usuario_id));

  const asignarUsuario = async () => {
    if (!obraSeleccionada || !usuarioAAsignar) return;
    setError("");
    setMensaje("");
    try {
      await tensadoAsignarUsuario(obraSeleccionada.obra_id, Number(usuarioAAsignar));
      setMensaje(`Usuario asignado a "${obraSeleccionada.nombre_obra}".`);
      setUsuarioAAsignar("");
      await cargarAsignaciones(obraSeleccionada);
    } catch (e: any) {
      setError(e.message || "No se pudo asignar el usuario.");
    }
  };

  const quitarUsuario = async (asignacion: ObraUsuario) => {
    if (!obraSeleccionada) return;
    setError("");
    setMensaje("");
    try {
      await tensadoRetirarUsuario(obraSeleccionada.obra_id, asignacion.obra_usuario_id);
      setMensaje("Acceso retirado.");
      await cargarAsignaciones(obraSeleccionada);
    } catch (e: any) {
      setError(e.message || "No se pudo retirar el acceso.");
    }
  };

  return (
    <div className="space-y-6 text-slate-100 w-full min-w-0">
      <div>
        <h2 className="text-lg font-bold text-white font-mono uppercase">Gestión de Obras</h2>
        <p className="text-xs text-slate-400">Crea obras a partir de oportunidades ganadas del CRM.</p>
      </div>

      {error && <AlertBanner variant="error">{error}</AlertBanner>}
      {mensaje && <AlertBanner variant="success">{mensaje}</AlertBanner>}

      {puedeCrear && (
      <div className="p-4 bg-[#111827]/40 border border-slate-800 rounded-xl space-y-3 overflow-hidden w-full min-w-0">
        <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
          Oportunidad del CRM
        </label>
        <div className="flex flex-col sm:flex-row gap-3 w-full min-w-0">
          <select
            value={seleccionada}
            onChange={(e) => setSeleccionada(e.target.value)}
            disabled={cargando || creando}
            className="w-full min-w-0 max-w-full flex-1 truncate text-xs px-3 py-2 bg-[#090d16] border border-slate-700 text-white rounded-lg focus:outline-none focus:border-amber-400 font-mono"
          >
            <option value="">
              {cargando ? "Cargando oportunidades..." : disponibles.length ? "Selecciona una oportunidad" : "No hay oportunidades disponibles"}
            </option>
            {disponibles.map((o) => (
              <option key={o.id} value={o.id}>
                {`${o.codigo_seguimiento} — ${o.nombre_proyecto}`}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={crearObra}
            disabled={!seleccionada || creando}
            className="w-full sm:w-auto shrink-0 whitespace-nowrap px-4 py-2 bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-black rounded-lg text-xs uppercase tracking-wider cursor-pointer"
          >
            {creando ? "Creando..." : "Crear obra"}
          </button>
        </div>
      </div>
      )}

      {/* -------------------------------------
          MODIFICADO - Gary Choquehuanca
          Soluciona: Gestión de Obras en tarjetas, sin desfase en el celular.
          ------------------------------------- */}
      <div className="md:hidden space-y-3">
        {obras.length === 0 && (
          <p className="p-4 text-center text-xs text-slate-500 border border-slate-200 rounded-xl bg-white">
            {cargando ? "Cargando obras..." : "Todavía no hay obras."}
          </p>
        )}
        {obras.map((o) => (
          <article key={o.obra_id} className="obra-card bg-white border border-slate-200 rounded-xl p-3 space-y-2.5 text-xs shadow-sm">
            <div>
              <p className="font-bold text-sm text-slate-900 leading-tight break-words">{o.nombre_obra}</p>
              <p className="font-mono text-[11px] text-slate-600">{o.codigo_seguimiento} · Inicio: {o.fecha_inicio_proyecto || "—"}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                aria-label={`Estado de ${o.nombre_obra}`}
                value={o.estado}
                onChange={(e) => cambiarEstado(o, e.target.value as EstadoObra)}
                disabled={!puedeEditar}
                className="w-full min-w-0 text-xs px-2 py-2 bg-white border border-slate-300 text-slate-900 rounded-lg"
              >
                {ESTADOS.map((est) => (
                  <option key={est} value={est}>
                    {est}
                  </option>
                ))}
              </select>
              <button
                onClick={() => seleccionarObra(o)}
                className={`w-full py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                  obraSeleccionada?.obra_id === o.obra_id ? "bg-red-600 border-red-600 text-white" : "bg-white border-red-300 text-red-700"
                }`}
              >
                Gestionar
              </button>
            </div>
          </article>
        ))}
      </div>
      {/* ------------------- FIN MODIFICACION ------------------- */}

      <div className="hidden md:block bg-[#111827]/40 border border-slate-800 rounded-xl overflow-x-auto w-full min-w-0">
        <table className="w-full text-xs font-mono">
          <thead className="text-slate-400 uppercase text-[10px] border-b border-slate-800">
            <tr>
              <th className="text-left px-3 py-2">Código</th>
              <th className="text-left px-3 py-2">Obra</th>
              <th className="text-left px-3 py-2">Inicio</th>
              <th className="text-left px-3 py-2">Estado</th>
              <th className="text-left px-3 py-2">Usuarios</th>
            </tr>
          </thead>
          <tbody>
            {obras.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                  {cargando ? "Cargando obras..." : "Todavía no hay obras."}
                </td>
              </tr>
            )}
            {obras.map((o) => (
              <tr key={o.obra_id} className="border-b border-slate-800/60">
                <td className="px-3 py-2 text-amber-300">{o.codigo_seguimiento}</td>
                <td className="px-3 py-2">{o.nombre_obra}</td>
                <td className="px-3 py-2">{o.fecha_inicio_proyecto || "—"}</td>
                <td className="px-3 py-2">
                  <select
                    value={o.estado}
                    onChange={(e) => cambiarEstado(o, e.target.value as EstadoObra)}
                    disabled={!puedeEditar}
                    className="text-xs px-2 py-1 bg-[#090d16] border border-slate-700 text-white rounded focus:outline-none focus:border-amber-400"
                  >
                    {ESTADOS.map((est) => (
                      <option key={est} value={est}>
                        {est}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-3 py-2">
                  <button
                    onClick={() => seleccionarObra(o)}
                    className={`px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer transition ${
                      obraSeleccionada?.obra_id === o.obra_id
                        ? "bg-red-600 border-red-600 text-white hover:bg-red-700"
                        : "bg-white border-red-300 text-red-700 hover:bg-red-50"
                    }`}
                  >
                    Gestionar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {obraSeleccionada && (
        <div className="p-4 bg-white border border-slate-300 rounded-xl space-y-4 shadow-sm overflow-hidden w-full min-w-0">
          <div>
            <h3 className="text-sm font-bold text-slate-900 font-mono">Usuarios de "{obraSeleccionada.nombre_obra}"</h3>
            <p className="text-[11px] text-slate-600">Solo aparecen usuarios con acceso a TENSADO en Gestión de Usuarios.</p>
          </div>

          <div className="space-y-2">
            {asignaciones.length === 0 && <p className="text-xs text-slate-600 font-mono">Ningún usuario asignado.</p>}
            {asignaciones.map((a) => (
              <div key={a.obra_usuario_id} className="flex items-center justify-between gap-3 text-xs font-mono border-b border-slate-200 pb-2">
                <span className="text-slate-900 font-semibold min-w-0 break-words">{nombreUsuario(a.usuario_id, a.empresa)}</span>
                {puedeEditar && (
                <button
                  type="button"
                  onClick={() => quitarUsuario(a)}
                  className="shrink-0 whitespace-nowrap px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white border border-red-600 rounded font-bold cursor-pointer transition"
                >
                  Quitar
                </button>
                )}
              </div>
            ))}
          </div>

          {puedeEditar && (
          <div className="flex flex-col sm:flex-row gap-3 w-full min-w-0">
            <select
              value={usuarioAAsignar}
              onChange={(e) => setUsuarioAAsignar(e.target.value)}
              className="w-full min-w-0 max-w-full flex-1 truncate text-xs px-3 py-2 bg-[#090d16] border border-slate-700 text-white rounded-lg focus:outline-none focus:border-amber-400 font-mono"
            >
              <option value="">{candidatos.length ? "Selecciona un usuario" : "No hay usuarios disponibles"}</option>
              {candidatos.map((u) => {
                const emp = (empresasPorUsuario[u.usuario_id] || "").trim();
                return (
                  <option key={u.usuario_id} value={u.usuario_id}>
                    {emp ? `${u.nombre} (${u.username}) — ${emp}` : `${u.nombre} (${u.username})`}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={asignarUsuario}
              disabled={!usuarioAAsignar}
              className="w-full sm:w-auto shrink-0 whitespace-nowrap px-4 py-2 bg-amber-400 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-black rounded-lg text-xs uppercase tracking-wider cursor-pointer"
            >
              Asignar
            </button>
          </div>
          )}
        </div>
      )}
    </div>
  );
};

export default GestionObras;

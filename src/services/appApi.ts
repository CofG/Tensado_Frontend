// ============================================================================
// ADAPTADOR DE LA APLICACIÓN
// Expone a la interfaz las funciones que usaba antes (solicitudes, clientes),
// pero respaldadas por la API de Tensado (8006) y la de usuarios (8003).
// ============================================================================

import {
  apiLogin as authLogin,
  apiLogout as authLogout,
  apiGetAdminClients as apiGetClientesBase,
  apiGetPendingUsers as apiGetPendingUsersBase,
  apiActivateUser,
  apiSaveAdminClient as apiSaveAdminClientBase,
  apiRegisterUser,
  apiListUsuariosTensado,
  guardarEmpresaLocal,
  obtenerEmpresaLocal
} from "./apiService";
import {
  tensadoGetYo,
  tensadoListObras,
  tensadoListSolicitudes,
  tensadoCrearSolicitud,
  tensadoEditarSolicitud,
  tensadoCambiarEstadoSolicitud,
  tensadoGetSolicitud,
  tensadoListObraUsuarios,
  tensadoAsignarUsuario,
  tensadoRetirarUsuario,
  tensadoListClientesEmpresas,
  tensadoGuardarEmpresaCliente,
  type Obra,
  type Solicitud,
  type EstadoSolicitud
} from "./apiTensado";
import { limpiarCacheNotificacionesLeidas } from "./novedades";

export { apiActivateUser, apiRegisterUser };

// ---------------------------------------------------------------------------
// Caché: obras, solicitudes (para saber a qué obra pertenece cada una), nombres y empresas
// ---------------------------------------------------------------------------
const obrasById = new Map<number, Obra>();
const solicitudObra = new Map<number, number>();
const solicitudesPrevias = new Map<number, any>();
const nombresUsuarios = new Map<number, string>();
const emailsUsuarios = new Map<number, string>();
const empresasUsuarios = new Map<number, string>();

export function apiLogout() {
  authLogout();
  obrasById.clear();
  solicitudObra.clear();
  solicitudesPrevias.clear();
  nombresUsuarios.clear();
  emailsUsuarios.clear();
  empresasUsuarios.clear();
  limpiarCacheNotificacionesLeidas();
}

function extraerMapaEmpresas(raw: unknown): Map<number, string> {
  const mapa = new Map<number, string>();
  const agregar = (id: unknown, empresa: unknown) => {
    const uid = Number(id);
    const emp = typeof empresa === "string" ? empresa.trim() : "";
    if (Number.isFinite(uid) && uid > 0 && emp) {
      mapa.set(uid, emp);
    }
  };

  const procesarLista = (lista: unknown[]) => {
    for (const item of lista) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, any>;
      agregar(obj.usuario_id ?? obj.id, obj.empresa);
    }
  };

  const procesarObjeto = (obj: Record<string, any>) => {
    for (const [k, v] of Object.entries(obj)) {
      if (typeof v === "string") {
        agregar(k, v);
      } else if (v && typeof v === "object") {
        agregar((v as any).usuario_id ?? k, (v as any).empresa);
      }
    }
  };

  if (Array.isArray(raw)) {
    procesarLista(raw);
    return mapa;
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, any>;
    const lista = [obj.empresas, obj.items, obj.clientes].find(Array.isArray);
    if (lista) {
      procesarLista(lista);
      return mapa;
    }
    if (obj.empresas && typeof obj.empresas === "object") {
      procesarObjeto(obj.empresas);
      return mapa;
    }
    procesarObjeto(obj);
  }
  return mapa;
}

async function cargarEmpresasClientes(): Promise<Map<number, string>> {
  try {
    const raw = await tensadoListClientesEmpresas();
    const mapa = extraerMapaEmpresas(raw);
    for (const [uid, emp] of mapa.entries()) {
      empresasUsuarios.set(uid, emp);
      guardarEmpresaLocal(uid, emailsUsuarios.get(uid), emp);
    }
    return mapa;
  } catch (_) {
    // Un cliente puede no tener acceso a este listado o el endpoint puede estar offline
    return new Map<number, string>();
  }
}

async function listarTodo<T>(fetchPage: (skip: number, limit: number) => Promise<T[]>): Promise<T[]> {
  const LIMIT = 100;
  const out: T[] = [];
  for (let skip = 0; ; skip += LIMIT) {
    const page = await fetchPage(skip, LIMIT);
    out.push(...page);
    if (page.length < LIMIT) break;
  }
  return out;
}

async function obtenerObras(): Promise<Obra[]> {
  const obras = await listarTodo((skip, limit) => tensadoListObras(skip, limit));
  obrasById.clear();
  obras.forEach((o) => obrasById.set(o.obra_id, o));
  return obras;
}

// La interfaz usa ACEPTADO/RECHAZADO; la API usa APROBADA/RECHAZADA
const estadoParaInterfaz = (e: string) => (e === "APROBADA" ? "ACEPTADO" : e === "RECHAZADA" ? "RECHAZADO" : e);
const estadoParaApi = (e: string): EstadoSolicitud =>
  (e === "ACEPTADO" || e === "APROBADO" ? "APROBADA" : e === "RECHAZADO" ? "RECHAZADA" : e) as EstadoSolicitud;

const hhmm = (h: string) => (h || "").substring(0, 5);

// "YYYY-MM-DD HH:MM[:SS]" (formato de la interfaz) -> "YYYY-MM-DDTHH:MM:SS" (formato de la API)
const aIsoConfirmada = (v: string | null | undefined): string | null => {
  const m = (v || "").trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/);
  return m ? `${m[1]}T${m[2]}:${m[3] ?? "00"}` : null;
};
// "YYYY-MM-DDTHH:MM:SS" (API) -> "YYYY-MM-DD HH:MM" (interfaz)
const desdeIsoConfirmada = (v: string | null): string | null => (v ? `${v.substring(0, 10)} ${v.substring(11, 16)}` : null);
const hhmmss = (h: string) => {
  const v = (h || "08:00").trim();
  return v.length === 5 ? `${v}:00` : v;
};

function resolverTipoElemento(s: Solicitud): {
  tipo_elemento: string;
  tipos_elemento: string[];
  es_mixto: boolean;
} {
  const tipoBackend = typeof s.tipo_elemento === "string" ? s.tipo_elemento.trim() : "";
  const tiposBackend = Array.isArray(s.tipos_elemento)
    ? s.tipos_elemento.map((t) => String(t).trim()).filter(Boolean)
    : [];

  // Priorizar los campos que ya devuelve SolicitudRespuesta desde el backend
  if (tipoBackend || tiposBackend.length > 0) {
    const tipoFinal =
      tipoBackend && !/^mixto$/i.test(tipoBackend)
        ? tipoBackend
        : tiposBackend.length > 0
        ? tiposBackend.join(" / ")
        : tipoBackend;
    const tiposFinal =
      tiposBackend.length > 0
        ? tiposBackend
        : tipoFinal
            .split(/[/,]+/)
            .map((p) => p.trim())
            .filter(Boolean);
    const esMixto = tiposBackend.length > 1 || /[/,]/.test(tipoBackend) || /mixto/i.test(tipoBackend);
    return {
      tipo_elemento: tipoFinal,
      tipos_elemento: tiposFinal,
      es_mixto: esMixto
    };
  }

  // Fallback para respuestas antiguas sin tipo_elemento / tipos_elemento
  const anclajes = s.cantidad_tensados || 0;
  const arriostres = s.cantidad_arrioste || 0;
  const pernos = s.cantidad_pernos || 0;

  const tipos: string[] = [];
  if (anclajes > 0) tipos.push("Tensado");
  if (pernos > 0) tipos.push("Pernos");
  if (arriostres > 0) tipos.push("Arriostres");

  if (tipos.length === 0 && Array.isArray(s.nomenclaturas) && s.nomenclaturas.length > 0) {
    const noms = s.nomenclaturas.map((n) => String(n).toUpperCase());
    if (noms.some((n) => n.startsWith("ANC-"))) tipos.push("Tensado");
    if (noms.some((n) => n.startsWith("PER-"))) tipos.push("Pernos");
    if (noms.some((n) => n.startsWith("ARR-"))) tipos.push("Arriostres");
  }

  if (tipos.length === 0) return { tipo_elemento: "Elementos", tipos_elemento: [], es_mixto: false };
  return {
    tipo_elemento: tipos.join(" / "),
    tipos_elemento: tipos,
    es_mixto: tipos.length > 1
  };
}

function toInterfaz(s: Solicitud): any {
  const obra = obrasById.get(s.obra_id);
  // La solicitud puede incluir anclajes, arriostres y pernos: la cantidad es el total enviado
  const total = (s.cantidad_tensados || 0) + (s.cantidad_arrioste || 0) + (s.cantidad_pernos || 0);
  const resumenBackend = typeof s.resumen_elementos === "string" ? s.resumen_elementos.trim() : "";
  const resumenTipos =
    resumenBackend ||
    `Anclajes ${s.cantidad_tensados || 0} · Arriostres ${s.cantidad_arrioste || 0} · Pernos ${s.cantidad_pernos || 0}`;
  const { tipo_elemento, tipos_elemento, es_mixto } = resolverTipoElemento(s);

  const empresaBackend = (s.empresa || s.empresa_cliente || "").trim();
  if (empresaBackend) {
    empresasUsuarios.set(s.solicitado_por_usuario_id, empresaBackend);
    guardarEmpresaLocal(
      s.solicitado_por_usuario_id,
      emailsUsuarios.get(s.solicitado_por_usuario_id),
      empresaBackend
    );
  }
  const empresaCliente =
    empresaBackend ||
    empresasUsuarios.get(s.solicitado_por_usuario_id) ||
    obtenerEmpresaLocal(s.solicitado_por_usuario_id, emailsUsuarios.get(s.solicitado_por_usuario_id)) ||
    "";

  const item = {
    id: s.solicitud_id,
    cliente_id: s.solicitado_por_usuario_id,
    nombre_cliente: nombresUsuarios.get(s.solicitado_por_usuario_id) || `Cliente #${s.solicitado_por_usuario_id}`,
    empresa_cliente: empresaCliente,
    obra_id: s.obra_id,
    nombre_obra: obra?.nombre_obra || `Obra #${s.obra_id}`,
    fecha_tentativa: s.fecha_solicitada,
    hora_tentativa: hhmm(s.hora_solicitada),
    cantidad_tensados: total,
    resumen_tipos: resumenTipos,
    resumen_elementos: resumenBackend || resumenTipos,
    desglose_elementos: {
      anclajes: s.cantidad_tensados || 0,
      arriostres: s.cantidad_arrioste || 0,
      pernos: s.cantidad_pernos || 0
    },
    anclajes: s.cantidad_tensados || 0,
    cantidad_arrioste: s.cantidad_arrioste,
    cantidad_pernos: s.cantidad_pernos,
    nomenclaturas: Array.isArray(s.nomenclaturas) ? s.nomenclaturas.join(", ") : s.observaciones_solicitante || "",
    tipo_elemento,
    tipos_elemento,
    es_mixto,
    tipo_programacion: "Día Único",
    estado: estadoParaInterfaz(s.estado),
    fecha_hora_definitiva: desdeIsoConfirmada(s.fecha_hora_confirmada),
    notas_admin: s.observaciones_administrador,
    motivo_rechazo: s.motivo_rechazo,
    created_at: s.created_at,
    updated_at: s.updated_at
  };
  solicitudObra.set(s.solicitud_id, s.obra_id);
  solicitudesPrevias.set(s.solicitud_id, item);
  return item;
}

// Carga las solicitudes de todas las obras accesibles
async function cargarSolicitudes(): Promise<any[]> {
  const obras = await obtenerObras();
  try {
    const usuarios = await apiListUsuariosTensado();
    usuarios.forEach((u) => {
      nombresUsuarios.set(u.usuario_id, u.nombre);
      if (u.email) emailsUsuarios.set(u.usuario_id, u.email);
      if (u.empresa?.trim()) empresasUsuarios.set(u.usuario_id, u.empresa.trim()); // MODIFICADO - Gary Choquehuanca: usa la empresa del usuario si ya viene
    });
  } catch (_) {
    // Un cliente puede no tener acceso al listado de usuarios
  }
  await cargarEmpresasClientes();
  const listas = await Promise.all(
    obras.map((o) => listarTodo((skip, limit) => tensadoListSolicitudes(o.obra_id, skip, limit)))
  );
  return listas.flat().map(toInterfaz).sort((a, b) => Number(b.id) - Number(a.id));
}

// ---------------------------------------------------------------------------
// Login: además de la sesión, consulta /api/autenticacion/yo (empresa) y obras
// ---------------------------------------------------------------------------
export async function apiLogin(identificador: string, password: string) {
  const data = await authLogin(identificador, password);
  await Promise.all([
    (async () => {
      try {
        const yo = await tensadoGetYo();
        const empresaYo = (yo?.empresa || "").trim();
        if (empresaYo) {
          data.usuario.empresa = empresaYo;
          empresasUsuarios.set(data.usuario.id, empresaYo);
          guardarEmpresaLocal(data.usuario.id, data.usuario.correo, empresaYo);
        }
      } catch (_) {
        // Mantiene el valor de authLogin / localStorage como respaldo offline
      }
    })(),
    (async () => {
      try {
        const obras = await obtenerObras();
        data.usuario.obras_asignadas = obras.map((o) => o.nombre_obra);
      } catch (_) {
        data.usuario.obras_asignadas = [];
      }
    })()
  ]);
  return data;
}

// ---------------------------------------------------------------------------
// Solicitudes
// ---------------------------------------------------------------------------
export async function apiGetAdminSolicitudesAll() {
  return cargarSolicitudes();
}

export async function apiGetClientSolicitudes(clienteId: number) {
  const todas = await cargarSolicitudes();
  return todas.filter((s) => Number(s.cliente_id) === Number(clienteId));
}

// "ANC-1, ARR-1" -> ["ANC-1", "ARR-1"]
// "ANC-0.12" y "ANC-1,5" (coma decimal) se conservan completos: la coma solo separa
// cuando no va seguida de un dígito.
const listaCodigos = (texto: string | string[] | null | undefined): string[] => {
  if (Array.isArray(texto)) {
    return texto.map((c) => String(c).trim()).filter((c) => c.length > 0);
  }
  return (texto || "")
    .split(/\n|,(?!\d)/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
};

// Crea una solicitud simple en la obra indicada por nombre
export async function apiCreateSolicitud(data: any) {
  if (data.tipo_programacion === "Semana Completa") {
    throw new Error("La programación semanal no está disponible con la API de Tensado.");
  }
  const nombre = (data.nombre_obra || "").trim();
  let obra = [...obrasById.values()].find((o) => o.nombre_obra === nombre);
  if (!obra) {
    await obtenerObras();
    obra = [...obrasById.values()].find((o) => o.nombre_obra === nombre);
  }
  if (!obra) throw new Error(`La obra "${nombre}" no está disponible para tu usuario.`);

  const cant = Number(data.cantidad_tensados) || 0;
  const tipo = String(data.tipo_elemento || "").toLowerCase();
  const esArrioste = tipo.includes("arr");
  const esPerno = tipo.includes("perno");

  // Puntos por tipo: una solicitud puede incluir anclajes, arriostres y pernos
  const porTipo = data.puntos_anclaje !== undefined;
  const anclajes = porTipo ? Number(data.puntos_anclaje) || 0 : esArrioste || esPerno ? 0 : cant;
  const arriostres = porTipo ? Number(data.puntos_arrioste) || 0 : esArrioste ? cant : 0;
  const pernos = porTipo ? Number(data.puntos_perno) || 0 : esPerno ? cant : 0;
  if (anclajes + arriostres + pernos <= 0) {
    throw new Error("Indica la cantidad de puntos de al menos un tipo de elemento.");
  }

  const creada = await tensadoCrearSolicitud(obra.obra_id, {
    fecha_solicitada: data.fecha_tentativa,
    hora_solicitada: hhmmss(data.hora_tentativa),
    cantidad_tensados: anclajes,
    cantidad_arrioste: arriostres,
    cantidad_pernos: pernos,
    nomenclaturas: listaCodigos(data.nomenclaturas),
    observaciones_solicitante: null
  });
  return toInterfaz(creada);
}

// Cambia el estado (PENDIENTE → APROBADA|RECHAZADA|CANCELADA; APROBADA → EJECUTADA|CANCELADA)
// Al aprobar se envía la fecha y hora confirmadas; si el admin no indicó una, se usa la solicitada.
export async function apiResponderSolicitud(
  id: number,
  params: { estado: string; fecha_hora_definitiva?: string | null; notas_admin?: string | null; nomenclaturas?: string | null }
) {
  const obraId = solicitudObra.get(id) ?? (await localizarObra(id));
  const estado = estadoParaApi(params.estado);
  let actualizada: Solicitud;

  if (estado === "APROBADA") {
    let confirmada = aIsoConfirmada(params.fecha_hora_definitiva);
    if (!confirmada) {
      const actual = await tensadoGetSolicitud(obraId, id);
      confirmada = `${actual.fecha_solicitada}T${hhmmss(actual.hora_solicitada)}`;
    }
    actualizada = await tensadoCambiarEstadoSolicitud(obraId, id, {
      estado: "APROBADA",
      fecha_hora_confirmada: confirmada,
      observaciones_administrador: params.notas_admin || null
    });
  } else if (estado === "RECHAZADA") {
    actualizada = await tensadoCambiarEstadoSolicitud(obraId, id, {
      estado: "RECHAZADA",
      motivo_rechazo: params.notas_admin?.trim() || "Sin motivo indicado",
      observaciones_administrador: params.notas_admin || null
    });
  } else {
    actualizada = await tensadoCambiarEstadoSolicitud(obraId, id, {
      estado: estado as "CANCELADA" | "EJECUTADA",
      observaciones_administrador: params.notas_admin || null
    });
  }
  return toInterfaz(actualizada);
}

// Corrige una aprobación equivocada: vuelve la solicitud a PENDIENTE para nueva revisión.
// Requiere que la API de Tensado permita la transición APROBADA → PENDIENTE.
export async function apiRevertirAprobacion(id: number, notas?: string | null) {
  const obraId = solicitudObra.get(id) ?? (await localizarObra(id));
  const actualizada = await tensadoCambiarEstadoSolicitud(obraId, id, {
    estado: "PENDIENTE",
    observaciones_administrador: notas || null
  });
  return toInterfaz(actualizada);
}

// Guarda cambios de una solicitud:
// - Fecha, hora, cantidades y códigos: solo si la solicitud está PENDIENTE.
// - Estado: por el endpoint de estado (dictamen).
export async function apiUpdateSolicitud(id: number, data: any) {
  const previa = solicitudesPrevias.get(id);
  if (previa && data.nombre_obra && data.nombre_obra.trim() !== previa.nombre_obra) {
    throw new Error("No se puede cambiar la obra de una solicitud.");
  }

  const anclajes = data.puntos_anclaje ?? previa?.anclajes ?? 0;
  const arriostres = data.puntos_arrioste ?? previa?.cantidad_arrioste ?? 0;
  const pernos = data.puntos_perno ?? previa?.cantidad_pernos ?? 0;
  // Las planillas (Semana Completa) envían JSON en nomenclaturas: no son códigos, se conservan los actuales
  const nomStr = typeof data.nomenclaturas === "string" ? data.nomenclaturas : undefined;
  const esPlanilla = nomStr !== undefined && /^\s*[\[{]/.test(nomStr);
  const codigos = listaCodigos(nomStr !== undefined && !esPlanilla ? nomStr : previa?.nomenclaturas);
  const fecha = data.fecha_tentativa ?? previa?.fecha_tentativa;
  const hora = data.hora_tentativa ?? previa?.hora_tentativa;

  const cambioEdicion =
    !previa ||
    fecha !== previa.fecha_tentativa ||
    hhmm(hora) !== previa.hora_tentativa ||
    anclajes !== previa.anclajes ||
    arriostres !== previa.cantidad_arrioste ||
    pernos !== previa.cantidad_pernos ||
    codigos.join(",") !== listaCodigos(previa.nomenclaturas).join(",");

  let resultado: any = previa ?? null;
  if (cambioEdicion) {
    if (!previa || previa.estado !== "PENDIENTE") {
      throw new Error("Solo se puede editar una solicitud PENDIENTE. Si ya fue aprobada, primero revierte la aprobación.");
    }
    const obraId = solicitudObra.get(id) ?? (await localizarObra(id));
    const editada = await tensadoEditarSolicitud(obraId, id, {
      fecha_solicitada: fecha,
      hora_solicitada: hhmmss(hora),
      cantidad_tensados: anclajes,
      cantidad_arrioste: arriostres,
      cantidad_pernos: pernos,
      nomenclaturas: codigos
    });
    resultado = toInterfaz(editada);
  }

  if (data.estado && previa && estadoParaInterfaz(estadoParaApi(data.estado)) !== previa.estado) {
    resultado = await apiResponderSolicitud(id, {
      estado: data.estado,
      fecha_hora_definitiva: data.fecha_hora_definitiva,
      notas_admin: data.notas_admin
    });
  }
  return resultado;
}

async function localizarObra(solicitudId: number): Promise<number> {
  const obras = await obtenerObras();
  for (const obra of obras) {
    try {
      const s = await tensadoGetSolicitud(obra.obra_id, solicitudId);
      solicitudObra.set(solicitudId, s.obra_id);
      return s.obra_id;
    } catch (_) {}
  }
  throw new Error(`No se encontró la solicitud #${solicitudId} en tus obras.`);
}

// ---------------------------------------------------------------------------
// Funciones sin equivalente en la API actual (la interfaz las tiene ocultas)
// ---------------------------------------------------------------------------
const noDisponible = async (..._args: any[]): Promise<never> => {
  throw new Error("Esta función no está disponible con la API actual.");
};
export const apiGetDbState = noDisponible;
export const apiGetDbDiagnostics = noDisponible;
export const apiGetClientNotificaciones = async (_clienteId: number) => [] as any[];
export const apiMarkNotificationAsRead = noDisponible;

// ---------------------------------------------------------------------------
// Obras y empresas de clientes (asignaciones y empresas en Tensado)
// ---------------------------------------------------------------------------
// Todas las obras creadas en Tensado (para elegirlas al dar de alta un cliente)
export async function apiGetObrasDisponibles(): Promise<Obra[]> {
  return obtenerObras();
}

// IDs de las obras a las que el cliente tiene acceso activo
export async function apiGetObrasDeCliente(usuarioId: number): Promise<number[]> {
  const obras = await obtenerObras();
  const listas = await Promise.all(
    obras.map(async (o) => {
      const asign = await tensadoListObraUsuarios(o.obra_id);
      return asign.some((a) => a.activo && a.usuario_id === usuarioId) ? [o.obra_id] : [];
    })
  );
  return listas.flat();
}

// Deja al cliente asignado exactamente a las obras indicadas (asigna las nuevas y retira las quitadas)
export async function apiSyncObrasCliente(usuarioId: number, obraIds: number[]) {
  const obras = await obtenerObras();
  const deseadas = new Set(obraIds);
  for (const o of obras) {
    const asign = (await tensadoListObraUsuarios(o.obra_id)).filter((a) => a.activo && a.usuario_id === usuarioId);
    const debe = deseadas.has(o.obra_id);
    if (debe && asign.length === 0) {
      await tensadoAsignarUsuario(o.obra_id, usuarioId);
    } else if (!debe) {
      for (const a of asign) await tensadoRetirarUsuario(o.obra_id, a.obra_usuario_id);
    }
  }
}

// Listado de clientes con obras asignadas y empresa real desde Sistema_Tensado
export async function apiGetAdminClients() {
  const [clientes, obras, empresasMap] = await Promise.all([
    apiGetClientesBase(),
    obtenerObras(),
    cargarEmpresasClientes()
  ]);
  const asignaciones = await Promise.all(
    obras.map(async (o) => ({ obra: o, asign: await tensadoListObraUsuarios(o.obra_id) }))
  );
  const porUsuario = new Map<number, string[]>();
  const empresaPorObraUsuario = new Map<number, string>();
  for (const { obra, asign } of asignaciones) {
    for (const a of asign) {
      const empAsign = (a.empresa || "").trim();
      if (empAsign && !empresaPorObraUsuario.has(a.usuario_id)) {
        empresaPorObraUsuario.set(a.usuario_id, empAsign);
      }
      if (!a.activo) continue;
      const lista = porUsuario.get(a.usuario_id) ?? [];
      lista.push(obra.nombre_obra);
      porUsuario.set(a.usuario_id, lista);
    }
  }
  return clientes.map((c) => {
    const empresaBackend = (empresasMap.get(c.id) || empresaPorObraUsuario.get(c.id) || "").trim();
    if (empresaBackend) {
      empresasUsuarios.set(c.id, empresaBackend);
      guardarEmpresaLocal(c.id, c.correo, empresaBackend);
    }
    return {
      ...c,
      empresa: empresaBackend || c.empresa || "",
      obras_asignadas: porUsuario.get(c.id) ?? []
    };
  });
}

// Usuarios pendientes enriquecidos con su empresa desde Sistema_Tensado
export async function apiGetPendingUsers() {
  const [pendientes, empresasMap] = await Promise.all([
    apiGetPendingUsersBase(),
    cargarEmpresasClientes()
  ]);
  return pendientes.map((u) => {
    const empresaBackend = (empresasMap.get(u.id) || "").trim();
    if (empresaBackend) {
      empresasUsuarios.set(u.id, empresaBackend);
      guardarEmpresaLocal(u.id, u.correo, empresaBackend);
    }
    return {
      ...u,
      empresa: empresaBackend || u.empresa || ""
    };
  });
}

// Crea o actualiza un cliente y persiste su empresa en Sistema_Tensado (PUT /api/clientes/{usuario_id}/empresa)
export async function apiSaveAdminClient(payload: any, editingId?: number | null) {
  const guardado = await apiSaveAdminClientBase(payload, editingId);
  const empresa = (payload.empresa || "").trim();
  if (empresa) {
    empresasUsuarios.set(guardado.id, empresa);
    guardarEmpresaLocal(guardado.id, guardado.correo, empresa);
    try {
      const resp = await tensadoGuardarEmpresaCliente(guardado.id, empresa);
      const empresaFinal = (resp?.empresa || empresa).trim();
      empresasUsuarios.set(guardado.id, empresaFinal);
      guardarEmpresaLocal(guardado.id, guardado.correo, empresaFinal);
      return { ...guardado, empresa: empresaFinal };
    } catch (err) {
      console.warn("No se pudo guardar la empresa en Sistema_Tensado; se mantiene el respaldo local.", err);
    }
  }
  return guardado;
}

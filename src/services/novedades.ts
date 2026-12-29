// ============================================================================
// NOVEDADES PARA EL CLIENTE
// Avisa cuando una solicitud fue aprobada, rechazada o cancelada desde la última
// vez que el cliente confirmó el aviso. Sincroniza las claves leídas con el
// backend (Sistema_Tensado) y mantiene localStorage solo como respaldo offline.
// ============================================================================

import { tensadoGetNotificacionesLeidas, tensadoMarcarNotificacionesLeidas } from "./apiTensado";

const CLAVE = "tensado_novedades_vistas";
const CLAVE_LISTA = "tensado_notificaciones_leidas_claves";
// Estados (en la forma que usa la interfaz) que generan aviso
const ESTADOS_AVISO = ["ACEPTADO", "RECHAZADO", "CANCELADA"];

export interface Novedad {
  id: number;
  estado: string; // ACEPTADO | RECHAZADO | CANCELADA | REVERTIDA
  estadoActual: string;
  nombre_obra: string;
  fecha_confirmada: string;
  motivo: string | null;
}

// Estado sincronizado en memoria (fuente de verdad una vez que responde el backend)
let clavesSincronizadas: Set<string> | null = null;
// Claves con POST en vuelo para evitar que un GET concurrente revierta un clic reciente
const clavesPendientes = new Set<string>();

function estadoCanonico(estado: string): string {
  const e = String(estado || "").trim().toUpperCase();
  if (e === "ACEPTADO" || e === "ACEPTADA" || e === "APROBADO" || e === "APROBADA") return "APROBADA";
  if (e === "RECHAZADO" || e === "RECHAZADA") return "RECHAZADA";
  if (e === "CANCELADO" || e === "CANCELADA") return "CANCELADA";
  if (e === "PENDIENTE" || e === "REVERTIDA" || e === "REVERTIDO") return "PENDIENTE";
  if (e === "EJECUTADO" || e === "EJECUTADA") return "EJECUTADA";
  return e;
}

export function claveNotificacion(solicitudId: number | string, estado: string): string {
  return `${solicitudId}:${estadoCanonico(estado)}`;
}

function normalizarClave(raw: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const match = trimmed.match(
    /(?:^|[:_-])(\d+)[:_-](APROBAD[AO]|ACEPTAD[AO]|RECHAZAD[AO]|CANCELAD[AO]|PENDIENTE|EJECUTAD[AO]|REVERTID[AO])$/i
  );
  if (match) {
    return `${match[1]}:${estadoCanonico(match[2])}`;
  }
  return trimmed;
}

function leerVistas(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) || "{}");
  } catch (_) {
    return {};
  }
}

function leerClavesLocal(): Set<string> {
  const set = new Set<string>();
  try {
    const rawLista = JSON.parse(localStorage.getItem(CLAVE_LISTA) || "[]");
    if (Array.isArray(rawLista)) {
      for (const item of rawLista) {
        const norm = normalizarClave(String(item));
        if (norm) set.add(norm);
      }
    }
  } catch (_) {}

  const mapa = leerVistas();
  for (const [id, estado] of Object.entries(mapa)) {
    if (!id || !estado) continue;
    set.add(claveNotificacion(id, estado));
  }
  return set;
}

function guardarSnapshotLocal(claves: Set<string>, actualizaciones?: Array<{ id: number | string; estado: string }>) {
  try {
    localStorage.setItem(CLAVE_LISTA, JSON.stringify(Array.from(claves)));
  } catch (_) {}

  const mapa = leerVistas();
  if (actualizaciones && actualizaciones.length > 0) {
    for (const { id, estado } of actualizaciones) {
      mapa[String(id)] = estado;
    }
  } else {
    for (const clave of claves) {
      const m = clave.match(/^(\d+):([A-Z_]+)$/);
      if (!m) continue;
      const [, id, est] = m;
      const uiEst = est === "APROBADA" ? "ACEPTADO" : est === "RECHAZADA" ? "RECHAZADO" : est;
      if (!mapa[id]) mapa[id] = uiEst;
    }
  }
  try {
    localStorage.setItem(CLAVE, JSON.stringify(mapa));
  } catch (_) {}
}

function obtenerSetClavesLeidas(): Set<string> {
  const base = clavesSincronizadas ? new Set(clavesSincronizadas) : leerClavesLocal();
  for (const p of clavesPendientes) base.add(p);
  return base;
}

// Sincroniza las claves leídas desde GET /api/notificaciones/leidas.
// Retorna true si el backend respondió, false si se mantiene localStorage como fallback.
export async function sincronizarNotificacionesLeidas(): Promise<boolean> {
  try {
    const res = await tensadoGetNotificacionesLeidas();
    const rawClaves = Array.isArray(res)
      ? res
      : Array.isArray((res as any)?.claves)
      ? (res as any).claves
      : [];
    const nuevas = new Set<string>();
    for (const raw of rawClaves) {
      const norm = normalizarClave(String(raw));
      if (norm) nuevas.add(norm);
    }
    for (const p of clavesPendientes) nuevas.add(p);
    clavesSincronizadas = nuevas;
    guardarSnapshotLocal(nuevas);
    return true;
  } catch (err) {
    console.warn("No se pudieron sincronizar las notificaciones leídas con el backend; usando respaldo local.", err);
    return false;
  }
}

// Limpia el estado en memoria al cerrar sesión
export function limpiarCacheNotificacionesLeidas(): void {
  clavesSincronizadas = null;
  clavesPendientes.clear();
}

function fueLeida(claves: Set<string>, id: number | string, estado: string): boolean {
  return claves.has(claveNotificacion(id, estado));
}

// Solicitudes con un estado de aviso que el cliente todavía no vio.
// Una aprobación que vuelve a PENDIENTE también genera aviso (REVERTIDA).
export function calcularNovedades(solicitudes: any[]): Novedad[] {
  const claves = obtenerSetClavesLeidas();
  const avisoDe = (s: any): string | null => {
    if (s.estado === "PENDIENTE" && fueLeida(claves, s.id, "APROBADA") && !fueLeida(claves, s.id, "PENDIENTE")) {
      return "REVERTIDA";
    }
    if (ESTADOS_AVISO.includes(s.estado) && !fueLeida(claves, s.id, s.estado)) return s.estado;
    return null;
  };
  return solicitudes
    .map((s) => ({ s, aviso: avisoDe(s) }))
    .filter((x) => x.aviso !== null)
    .map(({ s, aviso }) => ({
      id: s.id,
      estado: aviso as string,
      estadoActual: s.estado,
      nombre_obra: s.nombre_obra,
      fecha_confirmada: s.fecha_hora_definitiva || `${s.fecha_tentativa} ${s.hora_tentativa}`,
      motivo: s.motivo_rechazo || s.notas_admin || null
    }));
}

// Marca los avisos como vistos (actualiza UI/localStorage al instante y persiste en BD)
export async function marcarNovedadesVistas(novedades: Novedad[]): Promise<void> {
  if (!novedades.length) return;
  const clavesUnicas = Array.from(new Set(novedades.map((n) => claveNotificacion(n.id, n.estadoActual))));
  const actual = obtenerSetClavesLeidas();
  for (const c of clavesUnicas) {
    actual.add(c);
    clavesPendientes.add(c);
  }
  if (clavesSincronizadas) {
    for (const c of clavesUnicas) clavesSincronizadas.add(c);
  }
  guardarSnapshotLocal(
    actual,
    novedades.map((n) => ({ id: n.id, estado: n.estadoActual }))
  );

  try {
    await tensadoMarcarNotificacionesLeidas({ claves: clavesUnicas });
  } catch (err) {
    console.warn("No se pudieron guardar las novedades leídas en el backend; se conservan en localStorage.", err);
  } finally {
    for (const c of clavesUnicas) clavesPendientes.delete(c);
  }
}

// ---------------------------------------------------------------------------
// Pestaña de Notificaciones: una notificación por solicitud, con su estado actual
// ---------------------------------------------------------------------------
export interface Notificacion {
  id: number; // id de la solicitud
  mensaje: string;
  leida: boolean;
  fecha_creacion: string;
  orden: string;
}

const mensajeDe = (estado: string, s: any): string => {
  const fecha = s.fecha_hora_definitiva || `${s.fecha_tentativa} ${s.hora_tentativa}`;
  if (estado === "ACEPTADO") return `✅ Tu solicitud #${s.id} (${s.nombre_obra}) fue APROBADA para ${fecha}.`;
  if (estado === "RECHAZADO")
    return `❌ Tu solicitud #${s.id} (${s.nombre_obra}) fue RECHAZADA. Motivo: ${s.motivo_rechazo || s.notas_admin || "Sin motivo indicado"}.`;
  if (estado === "CANCELADA") return `⚠️ Tu solicitud #${s.id} (${s.nombre_obra}) fue CANCELADA.`;
  return `↩️ La aprobación de tu solicitud #${s.id} (${s.nombre_obra}) fue revertida y queda PENDIENTE de una nueva revisión.`;
};

export function construirNotificaciones(solicitudes: any[]): Notificacion[] {
  const claves = obtenerSetClavesLeidas();
  const out: Notificacion[] = [];
  for (const s of solicitudes) {
    let aviso: string | null = null;
    if (s.estado === "PENDIENTE" && fueLeida(claves, s.id, "APROBADA")) aviso = "REVERTIDA";
    else if (ESTADOS_AVISO.includes(s.estado)) aviso = s.estado;
    if (!aviso) continue;
    out.push({
      id: s.id,
      mensaje: mensajeDe(aviso, s),
      leida: fueLeida(claves, s.id, s.estado),
      fecha_creacion: String(s.updated_at || s.created_at || "").substring(0, 16).replace("T", " "),
      orden: String(s.updated_at || s.created_at || "")
    });
  }
  return out.sort((a, b) => (a.orden < b.orden ? 1 : -1));
}

// Marca como leída la notificación de una solicitud (actualiza UI/localStorage al instante y persiste en BD)
export async function marcarNotificacionLeida(solicitud: { id: number; estado: string }): Promise<void> {
  const clave = claveNotificacion(solicitud.id, solicitud.estado);
  const actual = obtenerSetClavesLeidas();
  actual.add(clave);
  clavesPendientes.add(clave);
  if (clavesSincronizadas) clavesSincronizadas.add(clave);
  guardarSnapshotLocal(actual, [{ id: solicitud.id, estado: solicitud.estado }]);

  try {
    await tensadoMarcarNotificacionesLeidas({ clave_notificacion: clave });
  } catch (err) {
    console.warn("No se pudo marcar la notificación como leída en el backend; se conserva en localStorage.", err);
  } finally {
    clavesPendientes.delete(clave);
  }
}

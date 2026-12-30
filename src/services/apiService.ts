// ============================================================================
// CLIENTE DE GESTIÓN DE USUARIOS (puerto 8003)
// Login, usuarios y permisos. Base: VITE_AUTH_API_URL.
// ============================================================================

import { esVistaAdministrador, tieneAlgunModulo } from "./permisos";

const AUTH_URL = (import.meta.env.VITE_AUTH_API_URL || "").replace(/\/+$/, "").replace(/\/api$/i, "");
const SISTEMA_CODIGO = "TENSADO";
const TOKEN_KEY = "tensado_token";
const EMPRESAS_KEY = "tensado_empresas_usuarios";

function leerEmpresasLocal(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(EMPRESAS_KEY) || "{}");
  } catch (_) {
    return {};
  }
}

export function guardarEmpresaLocal(usuarioId: number | undefined, email: string | undefined, empresa: string | undefined) {
  const emp = (empresa || "").trim();
  if (!emp) return;
  const mapa = leerEmpresasLocal();
  if (usuarioId) mapa[`id:${usuarioId}`] = emp;
  if (email) mapa[`email:${email.trim().toLowerCase()}`] = emp;
  try {
    localStorage.setItem(EMPRESAS_KEY, JSON.stringify(mapa));
  } catch (_) {}
}

export function obtenerEmpresaLocal(usuarioId: number | undefined, email: string | undefined): string {
  const mapa = leerEmpresasLocal();
  if (usuarioId && mapa[`id:${usuarioId}`]) return mapa[`id:${usuarioId}`];
  if (email && mapa[`email:${email.trim().toLowerCase()}`]) return mapa[`email:${email.trim().toLowerCase()}`];
  return "";
}

let authToken: string | null = null;
try {
  authToken = localStorage.getItem(TOKEN_KEY);
} catch (_) {}

export function getAuthToken(): string | null {
  return authToken;
}

export function setAuthToken(token: string | null) {
  authToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch (_) {}
}

// FastAPI responde { detail: string | [{ msg }] }
function extractErrorMessage(data: any, status: number): string {
  if (data && typeof data === "object") {
    const d = data.detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d)) return d.map((x: any) => x?.msg || JSON.stringify(x)).join("; ");
    if (data.error || data.message) return data.error || data.message;
  }
  if (typeof data === "string" && data) return data;
  return `Error HTTP ${status}`;
}

export async function authRequest<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (authToken) headers["Authorization"] = `Bearer ${authToken}`;

  let res: Response;
  try {
    res = await fetch(`${AUTH_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });
  } catch (_) {
    throw new Error(`No se pudo conectar con la API de usuarios (${AUTH_URL || "sin VITE_AUTH_API_URL"}).`);
  }

  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (_) {
      data = text;
    }
  }
  if (!res.ok) throw new Error(extractErrorMessage(data, res.status));
  return data as T;
}

// Forma real de /api/autenticacion/mis-permisos:
// { usuario_id, username, sistemas: [{ codigo, nombre, rol: { nombre }, modulos: [...] }] }
type SistemaPermiso = { codigo?: string; rol?: { nombre?: string } };

export function sistemaTensado(permisos: any): SistemaPermiso | undefined {
  const sistemas: SistemaPermiso[] = Array.isArray(permisos?.sistemas) ? permisos.sistemas : [];
  return sistemas.find((s) => s.codigo?.toUpperCase() === SISTEMA_CODIGO);
}

export function tieneSistema(permisos: any, codigo: string): boolean {
  const sistemas: SistemaPermiso[] = Array.isArray(permisos?.sistemas) ? permisos.sistemas : [];
  return sistemas.some((s) => s.codigo?.toUpperCase() === codigo.toUpperCase());
}

// Rol dentro de TENSADO: "Administrador" da la vista de administrador; cualquier otro, la de cliente
export function esAdministrador(permisos: any): boolean {
  const nombre = sistemaTensado(permisos)?.rol?.nombre ?? "";
  return /admin/i.test(nombre);
}

// ---------------------------------------------------------------------------
// Login: iniciar sesión + permisos + verificación de acceso a TENSADO
// ---------------------------------------------------------------------------
export async function apiLogin(identificador: string, password: string) {
  const login = await authRequest<{ access_token: string; user: any }>(
    "POST",
    "/api/autenticacion/iniciar-sesion",
    { identificador: identificador.trim(), password }
  );
  setAuthToken(login.access_token);

  let permisos: any;
  try {
    permisos = await authRequest("GET", "/api/autenticacion/mis-permisos");
  } catch (err: any) {
    setAuthToken(null);
    throw new Error(`No se pudieron obtener los permisos del usuario: ${err.message}`);
  }
  if (!tieneSistema(permisos, SISTEMA_CODIGO)) {
    setAuthToken(null);
    throw new Error(`Tu usuario no tiene asignado el sistema ${SISTEMA_CODIGO}.`);
  }
  if (!tieneAlgunModulo(permisos)) {
    setAuthToken(null);
    throw new Error("Tu usuario no tiene módulos asignados en el sistema de Tensado. Pide acceso al administrador.");
  }

  const u = login.user;
  return {
    token: login.access_token,
    usuario: {
      id: u.usuario_id,
      nombre: u.nombre,
      username: u.username,
      correo: u.email,
      // Vista según los módulos de TENSADO asignados al usuario
      rol: esVistaAdministrador(permisos) ? "ADMINISTRADOR" : "CLIENTE",
      empresa: (u.empresa || obtenerEmpresaLocal(u.usuario_id, u.email) || "").trim(),
      estado: u.activo ? "ACTIVO" : "INACTIVO",
      obras_asignadas: [] as string[],
      permisos
    }
  };
}

export function apiLogout() {
  setAuthToken(null);
}

// ---------------------------------------------------------------------------
// Usuarios del sistema TENSADO. El administrador solo puede administrar usuarios
// que tengan acceso a TENSADO en Gestión de Usuarios (no toca otros sistemas).
// ---------------------------------------------------------------------------
export interface UsuarioApi {
  usuario_id: number;
  username: string;
  nombre: string;
  email: string;
  empresa?: string | null; // MODIFICADO - Gary Choquehuanca: campo empresa del usuario
  activo: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface UsuarioTensado {
  usuario_id: number;
  username: string;
  nombre: string;
  email: string;
  empresa?: string | null; // MODIFICADO - Gary Choquehuanca: campo empresa del usuario
  rol: { rol_id: number; nombre: string };
}

const esAdminRol = (u: UsuarioTensado) => /admin/i.test(u.rol?.nombre ?? "");

let sistemaIdTensadoCache: number | null = null;
async function getSistemaIdTensado(): Promise<number> {
  if (sistemaIdTensadoCache) return sistemaIdTensadoCache;
  const sistemas = await authRequest<any[]>("GET", "/api/sistemas");
  const sistema = sistemas.find((x) => x.codigo?.toUpperCase() === SISTEMA_CODIGO && x.activo);
  if (!sistema) throw new Error(`El sistema ${SISTEMA_CODIGO} no existe o está inactivo en Gestión de Usuarios.`);
  sistemaIdTensadoCache = sistema.sistema_id;
  return sistema.sistema_id;
}

async function getRolClienteTensadoId(): Promise<number> {
  const sistemaId = await getSistemaIdTensado();
  const roles = await authRequest<any[]>("GET", "/api/roles");
  const rol = roles.find((x) => x.sistema_id === sistemaId && x.activo && /cliente/i.test(x.nombre));
  if (!rol) throw new Error(`No existe un rol "Cliente" activo en ${SISTEMA_CODIGO}.`);
  return rol.rol_id;
}

// Usuarios con acceso a TENSADO (incluye administradores y clientes)
export async function apiListUsuariosTensado(): Promise<UsuarioTensado[]> {
  const r = await authRequest<{ codigo_sistema: string; usuarios: UsuarioTensado[] }>(
    "GET",
    `/api/usuarios/por-sistema/${SISTEMA_CODIGO}`
  );
  return r.usuarios;
}

export async function apiListUsuarios(): Promise<UsuarioApi[]> {
  return authRequest<UsuarioApi[]>("GET", "/api/usuarios");
}

// Clientes de TENSADO (usuarios con acceso a TENSADO que no son administradores), con estado de activación
async function clientesTensado() {
  const [tensado, todos] = await Promise.all([apiListUsuariosTensado(), apiListUsuarios()]);
  const activo = new Map(todos.map((u) => [u.usuario_id, u.activo]));
  return tensado
    .filter((u) => !esAdminRol(u))
    .map((u) => ({ ...u, activo: activo.get(u.usuario_id) ?? false }));
}

// Lanza error si el usuario no tiene acceso a TENSADO
async function assertUsuarioTensado(usuarioId: number) {
  const ids = new Set((await apiListUsuariosTensado()).map((u) => u.usuario_id));
  if (!ids.has(usuarioId)) {
    throw new Error("Solo puedes administrar usuarios con acceso a TENSADO.");
  }
}

const mapCliente = (u: { usuario_id: number; nombre: string; email: string; activo: boolean; empresa?: string | null }) => ({
  id: u.usuario_id,
  nombre: u.nombre,
  correo: u.email,
  contrasena: "",
  empresa: (u.empresa || obtenerEmpresaLocal(u.usuario_id, u.email) || "").trim(),
  estado: u.activo ? "ACTIVO" : "INACTIVO",
  rol: "CLIENTE",
  obras_asignadas: [] as string[]
});

export async function apiGetAdminClients() {
  return (await clientesTensado()).map(mapCliente);
}

export async function apiGetPendingUsers() {
  return (await clientesTensado()).filter((u) => !u.activo).map(mapCliente);
}

export async function apiActivateUser(userId: number) {
  await assertUsuarioTensado(userId);
  await authRequest("PUT", `/api/usuarios/${userId}`, { activo: true });
  return { success: true };
}

// Crea el usuario en Gestión de Usuarios y le da acceso a TENSADO con rol Cliente.
// Si la asignación falla, se elimina el usuario para no dejar una cuenta sin acceso.
async function crearClienteTensado(data: { nombre: string; correo: string; contrasena: string; empresa?: string; activo: boolean }) {
  const email = data.correo.trim().toLowerCase();
  const empresa = (data.empresa || "").trim();
  const creado = await authRequest<UsuarioApi>("POST", "/api/usuarios", {
    username: email.split("@")[0],
    nombre: data.nombre.trim(),
    email,
    password: data.contrasena.trim(),
    ...(empresa ? { empresa } : {}),
    activo: data.activo
  });
  guardarEmpresaLocal(creado.usuario_id, email, empresa);
  try {
    await authRequest("POST", "/api/asignaciones/usuarios", {
      usuario_id: creado.usuario_id,
      sistema_id: await getSistemaIdTensado(),
      rol_id: await getRolClienteTensadoId()
    });
  } catch (err) {
    await authRequest("DELETE", `/api/usuarios/${creado.usuario_id}`).catch(() => {});
    throw err;
  }
  return mapCliente({ ...creado, empresa: creado.empresa || empresa, activo: data.activo });
}

export async function apiSaveAdminClient(payload: any, editingId?: number | null) {
  const empresa = (payload.empresa || "").trim();
  if (editingId) {
    await assertUsuarioTensado(editingId);
    const body: any = {
      nombre: payload.nombre?.trim(),
      email: payload.correo?.trim().toLowerCase()
    };
    if (empresa) body.empresa = empresa;
    if (payload.contrasena && payload.contrasena.trim()) body.password = payload.contrasena.trim();
    const u = await authRequest<UsuarioApi>("PUT", `/api/usuarios/${editingId}`, body);
    guardarEmpresaLocal(editingId, body.email, empresa);
    return mapCliente({ ...u, empresa: u.empresa || empresa });
  }
  return crearClienteTensado({
    nombre: payload.nombre,
    correo: payload.correo,
    contrasena: payload.contrasena,
    empresa,
    activo: true
  });
}

// Autoregistro: la cuenta queda inactiva con acceso a TENSADO hasta que un administrador la active
export async function apiRegisterUser(data: { nombre: string; correo: string; contrasena: string; empresa?: string }) {
  return crearClienteTensado({ ...data, activo: false });
}

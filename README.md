# Tensado Batalla de Junín — Front-End

SPA en React + Vite que consume una API REST externa.

## Configuración

1. Instalar dependencias: `npm install`
2. Copiar `.env.example` a `.env` y definir:
   - `VITE_AUTH_API_URL`: Gestión de Usuarios (login, usuarios, permisos), por ejemplo `http://localhost:8003`.
   - `VITE_TENSADO_API_URL`: API de Tensado (obras, solicitudes, auditoría), por ejemplo `http://localhost:8006`.
   - `VITE_CRM_API_URL`: CRM (oportunidades para crear obras), por ejemplo `http://localhost:8004`.
3. Desarrollo: `npm run dev` (http://localhost:3000)
4. Producción: `npm run build` → sube la carpeta `dist/` a cualquier hosting estático.

> Las variables de `.env` se incrustan al compilar: si las cambiás, volvé a ejecutar `npm run build`.

## Autenticación

1. `POST {VITE_AUTH_API_URL}/api/autenticacion/iniciar-sesion` con `{ identificador, password }` (usuario o correo). Devuelve `access_token` y `user`.
2. `GET {VITE_AUTH_API_URL}/api/autenticacion/mis-permisos` con `Authorization: Bearer <access_token>`. Se verifica que el usuario tenga el sistema `TENSADO`.
3. El token se guarda en el navegador y se envía en todas las peticiones a ambas APIs.

No hay usuarios de prueba en el código: todo login pasa por la API.

## Capas de datos

- `src/services/apiService.ts`: login, permisos y usuarios (8003).
- `src/services/apiTensado.ts`: endpoints de Tensado (8006).
- `src/services/apiCrm.ts`: oportunidades del CRM (8004). Solo se usan las activas, con probabilidad 100% y `estado_cierre` "Ganada".
- `src/components/GestionObras.tsx`: pestaña del admin para crear obras desde una oportunidad y cambiar el estado de cada obra.
- `src/services/appApi.ts`: adaptador que expone a la interfaz las solicitudes y clientes sobre esas APIs.

### Limitaciones con la API actual

- Las solicitudes son simples (fecha, hora, cantidades y observaciones). La programación semanal (Semana Completa) está oculta.
- Solo se puede cambiar el estado de una solicitud; fecha, hora, cantidad y obra no son editables.
- Notificaciones y diagnóstico de base de datos están ocultos (`MOSTRAR_FUNCIONES_LEGACY` en `src/App.tsx`).
- Las obras de un cliente son las que devuelve `GET /api/obras`.

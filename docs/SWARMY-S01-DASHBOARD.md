# Swarmy S01 · Dashboard (Kevin) — detalle de nodo: General · Extensions · Runs

Rama: `feat/s01-dashboard` → PR hacia `feat/swarmy-s01` (no a `main`, sin despliegue).

## Qué hace
Al seleccionar un agente en el Agent Office (`/agents/office`), el panel **Agent Controls** muestra tres pestañas:

- **General**: intención (del arnés, o la estratégica de la sesión), origen del arnés (badge MOCK/REAL/SIN ORIGEN) y enlace al código cuando existe.
- **Extensions**: catálogo del workspace con su estado por agente. Un interruptor habilita/deshabilita la extensión. El estado mostrado siempre se relee del servidor tras cada cambio (no hay estado optimista).
- **Runs**: ejecuciones reales de extensiones del agente: herramienta, estado (OK / Error / Rechazada), origen mock/real, HTTP, resultado o error. Se refresca cada 20 s (más un botón «Actualizar») y se pausa con la pestaña oculta o ante un 429; así respeta el rate limit del backend (por IP, ventana de 5 min). Los secretos se ocultan.

## Contrato que consume (Alejandro · `feat/s01-backend`)
| Uso | Endpoint |
|---|---|
| Listar extensiones + estado por agente | `GET /api/orchestration/swarmy/extensions?agentKey=` |
| Habilitar / deshabilitar | `POST /api/orchestration/swarmy/extensions` `{ action:'toggle', agentKey, extensionId, enabled }` |
| Cargar catálogo por defecto (solo si está vacío) | `POST …/extensions` `{ action:'seed_defaults' }` |
| Runs | `GET /api/orchestration/swarmy/runs` y `GET /api/orchestration/swarmy/run?runId=` |
| Intención | `GET /api/orchestration/intentions?sessionId=` (S00) |

Un run de extensión es un evento de `orchestratorEvents` con `payload.extensionId` y `payload.agentKey`:
`tool.call.completed` = OK; `error.reported` con `status: BLOCKED` = rechazada (deshabilitada, permisos o aprobación); otro `error.reported` = error de ejecución.

> Esta rama **no incluye** el backend. Hasta que el PR de Alejandro esté en `feat/swarmy-s01`, las pestañas Extensions/Runs muestran el aviso «El backend de extensiones … todavía no está en esta rama».

## Casos que distingue Runs
| Caso | Cómo se muestra |
|---|---|
| Éxito (`tool.call.completed`) | OK + resultado saneado |
| `completed` con `errorKind` o `isError` (p. ej. `rate_limited` con HTTP 200) | **Error** (nunca éxito), con aclaración |
| Error de autenticación / MCP / proveedor (`error.reported` ≠ BLOCKED) | Error + `errorKind`, `errorSource`, `rpcCode`, HTTP |
| Extensión deshabilitada / sin permiso (`error.reported` BLOCKED) | Rechazada |

Campos opcionales que se muestran si el backend los envía (no se inventan): `provider`, `errorKind`, `errorSource`, `rpcCode`, `requestId`, `latencyMs`. No se cambió el contrato del backend.

**Ejemplo simulado:** el botón «Ver ejemplo simulado» (pestaña Runs) muestra 4 eventos de muestra bajo un aviso explícito, sin red ni escritura. No simula ningún proveedor alternativo.

## Seguridad
- Secretos: se ocultan por nombre de clave (`api_key`, `token`, `password`, `authorization`, `credentialRef`…) y por patrón en texto (`sk-…`, `Bearer …`, `token=…`). La UI nunca recibe valores de credenciales (el backend solo expone `hasCredentialRef`).
- Enlaces: solo `http(s)`; abren con `rel="noopener noreferrer"`.
- Sin estado en `localStorage`; sin credenciales productivas.

## Archivos
- `src/lib/agentExtensionsView.ts` — lógica pura (runs, secretos, normalización).
- `src/components/office/AgentNodeDetail.tsx` — panel con las 3 pestañas.
- `app/(app)/agents/office/page.tsx` — integra el panel en Agent Controls (12 líneas).
- `script/agent-extensions-view-check.mjs` — pruebas.

## Probar
```bash
node --test script/agent-extensions-view-check.mjs
npx tsc --noEmit
```

## Demo (recorrido de aceptación)
1. Agent Office → seleccionar un agente en el mapa.
2. **Extensions** → habilitar una (p. ej. Fetch de Iván o You.com de Valeria).
3. Chat del agente → pedirle que use la extensión.
4. **Runs** → ver herramienta, estado y resultado real.
5. Deshabilitar → refrescar la página: sigue deshabilitada.
6. Pedirle de nuevo que la use → aparece como **Rechazada** (`EXTENSION_DISABLED`) en Runs.

## Pendiente / límites
- Verificación de punta a punta contra Convex real con el backend de Alejandro integrado (requiere entorno con credenciales de desarrollo).
- Pruebas de resiliencia completas quedan fuera del slice (según el spec).

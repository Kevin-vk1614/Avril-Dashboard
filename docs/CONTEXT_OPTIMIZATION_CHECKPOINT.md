# Checkpoint · Optimización de contexto y lobby operativo

Fecha: 2026-12-04 (America/Mexico_City)
Alcance: prompt del orquestador, activación de equipo desde el chat (`team_picker`), atribución de `extension_invoke`, cierre cuando una actividad queda en cola y cierre por presupuesto.

**Publicado en producción el 2026-12-05. El presupuesto de 48k no cambió. No se integró RootRouter. El lobby se limita al selector y a la activación por el endpoint existente de Team.**

## 1. Optimización de contexto

### Qué se cambió

- El system prompt se ordenó **estático primero, dinámico después**:
  1. identidad, misión, límites, reglas y formato;
  2. taxonomía de capacidades;
  3. las 32 tools compactas;
  4. GenUI;
  5. respuesta;
  6. sesión, equipo, capacidades asignadas, intención, Blueprint, actividades y traza.
- Las tools conservan **nombre, argumentos obligatorios/opcionales y propósito**. El detalle extenso vive en `toolCatalog.ts`, los errores de validación y las tools de consulta.
- Una sola política operativa reemplaza las reglas duplicadas de tools, política general y respuesta.
- Bajo demanda:
  - contratos completos con `get_harness_contract`;
  - Blueprint completo con `get_company_blueprint`;
  - estado operativo con `get_operating_state`;
  - argumentos de capacidades con `list_extension_tools`;
  - resultado de actividades con `get_activity_result`.
- Se compactaron el bloque de Blueprint, el recordatorio de intención y el catálogo GenUI.
- El catálogo de actividades muestra claves por arnés y marca `[SIN AGENTE ACTIVO]`; **no oculta tools ni bloquea planificación por la etapa**. Las 32 tools siguen disponibles.

### Medición antes / después

Conversación real equivalente, misma sesión y modelo:

| Métrica | Antes | Después | Variación |
|---|---:|---:|---:|
| System prompt | 40,099 chars | 15,844 chars | −60.5% |
| System prompt estimado | 10,025 tok | 3,961 tok | −60.5% |
| Primera inferencia | 11,562 tok | 5,218 tok | −54.9% |
| Prompt total con tools (antes de las últimas instrucciones) | 47,749 tok | 27,008 tok | −43.4% |
| Entrada no cacheada | 24,517 tok | 5,728 tok | −76.6% |
| Cacheado | 23,232 (48.7%) | 21,280 (78.8%) | Mejor caché |
| Tool calls inválidas | 0 | 0 | Sin regresión |

Medición del mismo turno histórico con ventana de memoria real: **17,243 → 10,224 tokens (−40.7%)**, con 20 mensajes de historial en vez de 10.

La corrida final (con lobby/cola) respondió directo desde el contexto: **1 llamada, 5,218 tokens** (−89.1% frente al total de 4 llamadas del baseline). La ruta con tools se midió en 27,008 tokens antes de las últimas instrucciones (+~450 caracteres); la comparación conservadora sigue siendo −43%.

### Capacidad y calidad

- Las **32 tools** están presentes; todos los argumentos obligatorios aparecen en el prompt.
- Una prueba real emitió un `propose_plan` válido con 3 tareas, objetivos, supuestos y criterios de aceptación, **sin ejecutarlo**.
- Caso CRM/equipo: el modelo respondió que **no hay CRM**, que no hay arneses activos, y recomendó marketing/prospección; distinguió `web-fetch` como capacidad de lectura asignada.
- La primera versión compacta produjo un formato inválido (`list_agents()` en vez de JSON). Se corrigió con la regla de **una tool, bloque JSON**; la corrida final quedó en 0 llamadas inválidas.

## 2. Lobby operativo con `team_picker`

### Flujo

1. El orquestador emite un bloque `team_picker` con arneses del catálogo.
2. El usuario selecciona y pulsa **“Activar y continuar”**.
3. El cliente llama a `activateNativeAgents`, que reutiliza **una petición por arnés** al endpoint existente `POST /api/orchestration/agents/native`.
4. La ruta y Convex aplican la autorización existente: organización de la cookie, sesión de la organización, rol `operator+`; `viewer` recibe 403.
5. La creación es idempotente: si el agente ya existe, Convex devuelve `created: false` y el cliente lo reporta como “ya estaba activo”.
6. Si hay al menos un arnés activo, el chat envía automáticamente:
   > “Equipo activo: … Define la intención particular de cada arnés activo y propón el plan de trabajo. No asignes actividades sin mi confirmación.”
7. El orquestador recibe el equipo actualizado desde Convex y continúa con intenciones/planificación usando las tools existentes.

### Archivos

- `src/modules/generativeUi/schema.ts`: `team_picker`, enum cerrado de arneses.
- `components/generative/team-picker.tsx`: selección, estados y activación.
- `components/generative/registry.tsx`: render del bloque.
- `components/generative/actions-context.tsx`: sesión, agentes activos y continuación.
- `src/lib/activateNativeAgents.ts`: helper compartido con Team; mensaje de continuación.
- `src/components/office/TeamSetupCard.tsx`: usa el mismo helper.
- `src/components/office/OfficeAgentChat.tsx`: `sendText` y auto-continuación.
- `src/modules/generativeUi/prompt.ts`: `team_picker` solo para el orquestador.

No se creó otra tabla, endpoint, servicio de agentes ni sistema de permisos.

## 3. Correcciones de ejecución

### Atribución de `extension_invoke`

Antes, `convex/extensions.ts` hacía fallback a `support` cuando el llamador no tenía `harnessType`, por lo que el orquestador aparecía como Soporte (`run_support_*`).

Ahora `resolveExtensionHarnessType`:

- conserva el arnés solicitado o el rol del agente;
- atribuye al **orquestador** cuando `agent.role === 'orchestrator'`;
- solo usa `support` si no hay rol reconocible.

Verificado en una llamada real: `run_orchestrator_mx9zhfyc_yn5utj`.

### Actividad en cola

- `isPendingCapabilityOutcome` detecta `queued`/`running` en `invoke_extension` y `get_activity_result`.
- El loop se detiene en ese punto: **no hace una segunda inferencia** para consultar de nuevo.
- El cierre es determinista y honesto: incluye `activityId`/`runId`, dice “en cola (no iniciada)” y **no la presenta como completada**.
- La instrucción de onboarding y la nota de `invoke_extension` dejaron de pedir consultar en el mismo turno.
- El parser tolera además `<tool>…</tool>` como compatibilidad, pero el contrato sigue siendo el bloque ` ```tool `.

Verificado con una llamada real: 1 inferencia, `stopReason: final`, respuesta humana, actividad `queued` y sin bucle.

### Cierre por presupuesto

- Se añadió `budgetClosingText`.
- Cuando el turno se corta por `turn_budget`, `inference_limit`, `timeout` o `max_steps`, la respuesta conserva el último resultado real y explica el motivo en lenguaje humano.
- Ya no se muestra la nota técnica con “entrada 34694/48000 tokens” como respuesta principal.
- Los contadores siguen disponibles en `meta.budget` para telemetría.

## 4. Verificación ejecutada

| Verificación | Resultado |
|---|---|
| `npm run orchestrator:check` | 11/11 |
| `npm run genui:check` | 15/15 |
| `node --test script/agent-tool-protocol-check.mjs` | 37/37 |
| `node --test script/team-picker-check.mjs` | 3/3 |
| `node --test script/extension-attribution-check.mjs` | 3/3 |
| `node --test script/turn-closing-check.mjs` | 3/3 |
| `npm run genui:ui:check` | 10/10 |
| `npx tsc --noEmit` | limpio |
| `git diff --check` | limpio |

Casos reales comprobados:

- El modelo emitió un `team_picker` válido con las cuatro opciones, sin activar nada.
- Una lectura `invoke_extension` real quedó en cola y el turno cerró con **1 sola inferencia**, atribuida a `orchestrator`.
- La activación desde el helper se probó con fetch simulado: idempotencia, `created: false` y fallo 403 parcial. La UI real (Playwright con API interceptada) verificó el selector, la llamada al endpoint de Team y el mensaje automático de continuación a intenciones/plan.
- La planificación sigue disponible con 0 arneses activos: `propose_plan` válido sin ejecutar.

No se ejecutaron suites completas ni un deploy de producción. Se sincronizó el deployment **dev** de Convex para probar la atribución; no se desplegó a producción.

## 5. Límites y siguientes pasos

- `team_picker` se apoya en la UI y el endpoint actuales; no hay activación automática por texto.
- El arnés inactivo no es asignable; el selector lo refleja, pero la planificación puede seguir mostrando sus claves.
- El cierre por presupuesto es determinista; no intenta una última inferencia “barata”.
- El Blueprint sigue siendo el bloque dinámico más grande; otra compactación requeriría medir calidad de nuevo.
- El worker debe estar activo para que una actividad `queued` avance; el turno ya no finge lo contrario.


## 6. Publicación

- Commit: `04a9501` — `feat(agent-office): lobby team_picker y contexto operativo compacto`.
- Rama: `feat/progressive-onboarding`, empujada a `origin`.
- Build de producción: `npm run build` en verde tras detener el dev server y limpiar `.next`.
- Vercel Production: https://app.avril.life (deployment `avril-dashboard-qgfueqd6z-avril-systems-projects.vercel.app`), HTTP 200 verificado.
- Convex Production: `outstanding-swordfish-684`, funciones e índices desplegados con `npx convex deploy -y`.
- El alias de producción responde; no se cambió el presupuesto de 48k.

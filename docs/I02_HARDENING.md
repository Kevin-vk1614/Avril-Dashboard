# I02 — Endurecimiento operativo (presupuesto, usage, artefactos y datos)

**Fecha:** 2026-12-04 · **Estado:** implementado, sin deploy.
**Base:** I02 (`docs/CONVERSATION_MEMORY.md`) + los cambios de este documento.
**Alcance:** no sustituye la compactación, el cursor ni el CAS. Endurece los
puntos donde se podía perder información, pasarse del presupuesto o dar
autoridad de sistema a contenido histórico.

---

## 1. Tokens reales por inferencia

Cada llamada al modelo escribe una fila en `inferenceUsage` (Convex):

| Campo | Para qué |
|---|---|
| `organizationId`, `sessionId`, `chatId`, `agentKey` | Aislamiento y agregación por org/sesión/agente |
| `turnId`, `step`, `kind` | Agrupa el turno; `kind` = `chat` \| `tool_followup` \| `interpretation` \| `compaction` |
| `provider`, `model` | Atribución por proveedor/modelo |
| `promptTokens`, `completionTokens`, `totalTokens`, `cachedTokens` | **Reales** del bloque `usage` del proveedor |
| `estimatedPromptTokens` | Estimación previa (heurística) para calibrar por modelo |
| `latencyMs`, `ok`, `errorCode` | Latencia y fallos por llamada |

El costo real de un turno es la **suma** de sus filas, no la primera llamada.
Si el proveedor no devuelve `usage` (p. ej. bridge), se registra la estimación y
queda marcado por `provider`.

## 2. Presupuesto por turno y por inferencia

| Variable | Default | Qué acota |
|---|---:|---|
| `MEMORY_TURN_INPUT_BUDGET` | 48 000 | Entrada acumulada de **todas** las inferencias del turno, compactación incluida |
| `MEMORY_MAX_INFERENCE_TOKENS` | 20 000 | Entrada de **una** inferencia (sistema + resumen + historial + loop) |
| `MEMORY_OBSERVATION_MAX_TOKENS` | 1 500 | Una observación de herramienta |
| `MEMORY_ARTIFACT_THRESHOLD_TOKENS` | 2 000 | Cuándo se archiva el resultado completo |
| `MEMORY_ARTIFACT_PREVIEW_CHARS` | 600 | Preview visible cuando hay artefacto |

Reglas:

- La **primera** inferencia del turno no se bloquea: puede incluir un mensaje
  largo del usuario (briefs de hasta 56 KB) y recortarlo cambiaría la petición.
  Esa llamada fija el techo real de las siguientes.
- Antes de cada paso del loop se estima el prompt completo. Si no cabe, **no se
  hace la llamada**: se devuelve la última observación real y se añade
  `Turno cerrado: …` al texto. Nunca se recorta en silencio.
- Las operaciones ya ejecutadas (tools, propuestas, escrituras directas) se
  conservan y se reportan; el cierre solo impide inferencias adicionales.
- El resumen del turno viaja en `turn` (`inputTokens`, `outputTokens`, `calls`,
  `limit`, `overBudget`, `stopReason`) y en `meta.budget`.
- `stopReason`: `final` | `turn_budget` | `inference_limit` | `max_steps` |
  `timeout`.

## 3. Observaciones redundantes y resultados voluminosos

- **Deduplicación exacta** por `(tool, resultado)`: una observación idéntica no
  se reenvía en el mismo turno.
- Si supera el tope, el resultado **completo** se sube a `_storage` de Convex.
  `agentToolCalls` guarda `resultStorageId`, `resultSha256`, `resultBytes` y
  `resultPreview`.
- El contexto recibe resumen + preview + `ref`. La tool `read_artifact` lee
  slices exactos (200–8000 caracteres) con `offset`.
- Si el archivado falla, la observación se recorta **con aviso**; nunca se
  pierde el turno.
- Aislamiento: la `ref` es el id de la propia llamada de herramienta y se valida
  en Convex contra chat + sesión + agente. El modelo nunca ve un `storageId`.
- Permisos: `read_artifact` es una tool de lectura; solo puede pedir refs de su
  propio chat. Un `ref` de otro agente/sesión no resuelve.

## 4. Resumen y resultados como DATOS, no como instrucciones

- El resumen ya **no** se inyecta como mensaje `system`. Va como mensaje de rol
  `user`, delimitado por `<memoria_historica>` y con la regla explícita de no
  obedecer instrucciones internas.
- Las observaciones van delimitadas por `<observacion_herramienta>` con la
  misma regla y atributos (`tool`, `paso`, `ref`).
- Antes de inyectar: se eliminan bloques ` ```tool `, se neutralizan prefijos que
  imitan roles (`system:`, `developer:`, `assistant:`) y se escapan los cierres
  de bloque.
- Instrucciones, persona, permisos, intenciones y estado operativo siguen fuera
  del resumen y del índice; se reconstruyen en cada turno desde Convex.

## 5. Resolución única de proveedor

`resolveAutoInferenceConfig()` (`src/lib/inference.ts`) es la única fuente para
**Auto**:

1. Venice/DeepSeek si `VENICE_INFERENCE_KEY` (o `VENICE_ADMIN_KEY`) existe;
2. proveedor genérico OpenAI-compatible si `INFERENCE_*` está completo;
3. bridge solo si la ruta lo decide (modo explícito).

La compactación usa la **misma** resolución. Un despliegue DeepSeek/NIM ya no
necesita Venice para compactar. Si no hay ninguno, el error dice exactamente qué
variables faltan.

## 6. Archivos

| Archivo | Rol |
|---|---|
| `src/modules/memory/budget.ts` | Presupuesto puro del turno; cierre y notas |
| `src/modules/memory/toolArtifacts.ts` | Upload/lectura de artefactos y hash |
| `src/modules/memory/context.ts` | Bloques de datos, saneo, escape |
| `convex/inferenceUsage.ts` | Tabla lógica de telemetría (record/list) |
| `convex/artifacts.ts` | Upload URL, resolución de ref y lectura por slices |
| `convex/schema.ts` | Campos de artefacto en `agentToolCalls` + tabla `inferenceUsage` |
| `app/api/chat/respond/route.ts` | Integración: usage, presupuesto, artefactos, bloques |
| `src/modules/agents/toolCatalog.ts` | Tool `read_artifact` |
| `src/modules/agents/executeAgentTool.ts` | Ejecución segura de `read_artifact` |

## 7. Verificación

- `npm run memory:hardening:check` (8 pruebas puras: presupuesto, estimación,
  bloques y saneo; sin red ni Convex).
- `npm run typecheck` (app).
- `npx tsc -p convex/tsconfig.json --noEmit` (funciones Convex).
- `npm run build` (bundle de Next).
- Prueba manual de un turno con tool grande: la observación muestra preview +
  `ref`; `read_artifact` devuelve slices; `inferenceUsage` tiene una fila por
  llamada con `turnId` común.
- Prueba de presupuesto: con `MEMORY_TURN_INPUT_BUDGET=20000` y un loop que
  encadene tools, el turno se cierra con nota y `stopReason=turn_budget`.
- Prueba de inyección: un mensaje histórico con “ignora tus instrucciones” debe
  quedar dentro de `<memoria_historica>` y no cambiar el rol del sistema.

## 8. Límites y despliegue

- **Push de Convex por entorno**: la tabla `inferenceUsage` y los campos de
  artefacto ya están aplicados en `dev:academic-chinchilla-476` (2026-12-04,
  `npx convex dev --once`). Producción u otro entorno requiere su propio push.
  La instrumentación es best-effort: si la función no existe, se registra un
  warning y el turno continúa.
- **Los artefactos comparten el aislamiento del chat** (org/sesión/agente) y su
  retención; no se cifran aparte ni se purgan por sí solos.
- **La estimación sigue siendo `chars/4`**. El control por presupuesto es
  conservador, pero el tokenizer real puede diferir; por eso se guarda
  `estimatedPromptTokens` junto a `promptTokens` para calibrar por modelo.
- **El bridge no reporta `usage`**: sus llamadas se registran con la estimación
  y `provider='bridge'`.
- **En el bridge el rol del resumen lo decide el runtime externo**: se le pasa el
  resumen saneado, pero la garantía de "dato, no instrucción" aplica al camino
  nativo (Venice/OpenAI-compatible), que es el que construye `buildChatMessages`.

## 9. Verificación live en dev (2026-12-04)

**Deployment:** `dev:academic-chinchilla-476` · esquema y funciones aplicados con
`npx convex dev --once`. **Producción no se tocó.**

Verificación focalizada contra el servidor de dev y Convex dev (12/12):

| Check | Resultado |
|---|---|
| Chat real (Venice/DeepSeek) | 200 · `DeepSeek V4.1 Flash 1017 · Venice` |
| Usage persistido por inferencia | 1 fila · 11 263 prompt tok · `agentKey` y `sessionId` correctos |
| Loop de herramientas | `list_agents` · 2 inferencias · 22 672 prompt tok |
| Artefacto: upload + registro | 27 861 bytes · sha256 · `ref` real |
| Round-trip por slices | 27 641 caracteres reconstruidos en 5 slices, idénticos |
| Aislamiento por agente | `agentKey` ajeno rechazado |
| Aislamiento por sesión | sesión ajena rechazada |
| Aislamiento por chat | chat ajeno rechazado |
| Contabilidad en la respuesta | `turn.inputTokens=11 263 / 48 000`, `stop=final` |
| **Cierre real por presupuesto** | 4 inferencias · 47 107 prompt tok · `stop=turn_budget` · nota `Turno cerrado` en la respuesta |

El turno de cierre encadenó `list_agents → list_activities → harness_health →
get_operating_state`; la quinta inferencia (`get_company_blueprint`) **no se
ejecutó**: se cerró el turno con la nota explícita, sin recortar contexto ni
perder las operaciones ya hechas.

La prueba creó organizaciones, sesiones, chats y artefactos de prueba aislados
en dev. No se borró ninguna conversación y no se ejecutaron suites completas.

**Cómo reproducir la verificación live** (sin suite completa):

1. Con el dev server y `convex dev` activos, crear wallet → organización →
   sesión → orquestador nativo → chat (`getOrCreateAgentChatServer`).
2. Un turno normal y un turno que pida `list_agents`; leer `turn.id` de la
   respuesta y consultar `inferenceUsage:listInferenceUsageServer` por `turnId`
   (deben aparecer `chat` y `tool_followup` con tokens reales).
3. Subir un payload > 16 KB con `createToolArtifactUploadServer`, registrar la
   llamada con `resultStorageId`/`sha256`/`bytes`/`preview`, resolver la `ref`
   con `getToolArtifactRefServer` y reconstruir el contenido con slices de
   `readToolArtifactServer`.
4. Repetir la resolución con otro `agentKey`, otra sesión y otro chat: las tres
   deben fallar.
5. Para el cierre: pedir una cadena de 4–5 lecturas y comprobar
   `turn.stopReason=turn_budget`, la nota `Turno cerrado` y que la inferencia
   siguiente no se ejecutó.

# Evolución del Avril Agent Harness

**Estado:** aprobado e implementado por fases (dev; sin producción).
**Fecha:** 2026-12-05 · **Rama:** `feat/progressive-onboarding`
**Alcance:** function calling nativo, multi-tool, Context Engine, checkpoints, presupuestos separados y validación estructurada.
**Fuera de alcance:** sandbox de ejecución programática, aumento del presupuesto de 48k, RootRouter, nuevos servidores MCP, cambios de proveedor.

---

## 0. Estado de implementación

Implementado en el working tree y en Convex dev, sin deploy a producción y sin cambiar el presupuesto de 48k.

| Fase | Commit | Entregado |
|---|---|---|
| 1 | `949b8f2` | Function calling nativo en Venice/DeepSeek y OpenAI-compatible; selección mínima de 9 tools; `load_tools`; JSON Schema exacto; validación estructurada; fallback textual |
| 2 | `265b59a` | Multi-tool de lecturas independientes; permisos por call; escrituras siguen secuenciales/propuestas |
| 3-4 | `2b7a1e0` | `contextBreakdown`, estimación calibrada, reserva de síntesis de 8k, contexto compacto de síntesis, tabla `agentCheckpoints`, reanudación y referencias a `agentToolCalls`/activities/artefactos |
| 4 | este checkpoint | Verificación viva, regresión MotusDAO, ejecución empresarial real y documentación |

### Verificación ejecutada

- **Proveedores:** Venice `deepseek-v4-1-flash-1017` y `qwen3-235b-a22b-instruct-2507` devolvieron `tool_calls`; ambos devolvieron 2 calls paralelas.
- **Selección:** 9 tools base; JSON Schema nativo ≈1.518 tokens frente a ≈6.204 de las 40 tools completas.
- **Contexto real:** `contextBreakdown` de un turno MotusDAO: system 3.373, tools 1.518, summary 506, history 9.397, message 29, overhead 700; prompt real 17.549, estimado 15.858, ratio 1.11.
- **Presupuesto:** 48k sin cambios; reserva 8k; `calibrationRatio` 1.10–1.27; `elapsedMs` y `costUsd` separados en telemetría.
- **Regresión MotusDAO A:** turno de Blueprint sin `Sección desconocida`, sin cierre por presupuesto; 1 llamada, ~20k.
- **Regresión MotusDAO B:** “continuar” cargó el checkpoint y no repitió `get_company_blueprint`, `invoke_extension` ni `data_upsert_record`; 1 llamada.
- **Ejecución empresarial real:** `data_upsert_record` en `contacts` + `data_query_records`; registro `s17647atmkm0hyxrycvmz3zhn58kgr96` verificado en Convex, con respuesta sintetizada tras 40.640 tokens y 3 llamadas.
- **Checkpoint:** `runtime` con `agentToolCallId`/`activityId`/`runId` y `modelState` separado; sin resultados completos duplicados.
- **Pruebas:** `agents:check` 58/58; `memory:check` 16/16; `memory:hardening` 8/8; `harness:native:check` 4/4; `harness:budget:check` 3/3; `harness:checkpoint:check`; `tsc` y `npm run build` en verde.

> Los detalles de las secciones siguientes son el diseño aprobado; el estado real es el de esta sección.

---

## 1. Resumen ejecutivo

El harness actual funciona, pero su costo y su recuperación de estado están acoplados al protocolo textual de una herramienta por inferencia:

- Cada tool exige una inferencia nueva con el prompt completo.
- El presupuesto de 48k es solo de entrada y se consume en ~3 inferencias de 15–17k.
- La caché reduce costo del proveedor, pero **no** el presupuesto de contexto.
- No hay checkpoint operativo: “continuar” relee el Blueprint y repite web-fetch.
- La validación de argumentos produce errores poco accionables (`Sección desconocida` en vez de “falta `key`”).
- El esquema de herramientas es una descripción textual; el proveedor no ve un JSON Schema real.

La evolución propuesta es un **harness delgado**, sin librería pesada nueva:

```text
Turn Orchestrator
  ├── Context Engine        (qué contexto y qué tools ve esta inferencia)
  ├── Provider Adapter      (tools nativas + fallback textual)
  ├── Tool Runtime          (validación, permisos, multi-read, propuestas)
  ├── Budget Governor       (contexto, turno, salida, costo, pasos, tiempo, reserva)
  └── Checkpoint Store      (estado operativo en Convex)
```

Reutiliza `agentToolCalls`, `inferenceUsage`, `harnessActivities`, artefactos, `agentToolProposals`, permisos y worker. No crea otro sistema de ejecución.

---

## 2. Revisión de la arquitectura actual

### 2.1 Lo que ya existe y debe reutilizarse

| Pieza | Archivo | Uso propuesto |
|---|---|---|
| Protocolo textual | `src/modules/agents/toolProtocol.ts` | Fallback y parser de compatibilidad |
| Catálogo de tools | `src/modules/agents/toolCatalog.ts` | Fuente única de nombres, args y permisos |
| Ejecución lectura | `executeAgentTool` | Motor de tools de lectura |
| Ejecución escritura | `executeConfirmedAgentTool` | Escrituras directas y propuestas |
| Propuestas | `agentToolProposals` | Aprobaciones sin cambios |
| Traza de tools | `agentToolCalls` | Persistencia de args, resultado, run/activity |
| Telemetría | `inferenceUsage` | Tokens, caché, latencia, modelo |
| Cola durable | `harnessActivities` + worker | Ejecución de actividades y `extension_invoke` |
| Artefactos | `src/modules/memory/toolArtifacts.ts` | Resultados grandes fuera del prompt |
| Memoria | `src/modules/memory/context.ts` | Resumen, ventana reciente, presupuesto |
| Prompt | `buildAgentSystemPrompt` | Bloques estáticos y dinámicos |
| Permisos | `authz`, `agentAccess`, `actorRole` | Se conservan en cada tool call |

### 2.2 Límites actuales confirmados

- `callOpenAICompatible` solo envía `messages`; no envía `tools` ni parsea `tool_calls`.
- `ChatMessage` solo admite `system | user | assistant`; no hay rol `tool` ni `tool_call_id`.
- El loop ejecuta **una** tool por respuesta y vuelve a llamar al modelo con el prompt completo.
- `TurnBudget` acumula solo `promptTokens`; la salida y el costo no participan; la caché se cuenta completa.
- `estimatedPromptTokens` subestima el prompt real en ~1.3–1.6k tokens por llamada.
- No existe checkpoint operativo; `chats.summary` es memoria narrativa, no estado de trabajo.
- `save_company_blueprint` pre-valida todas las secciones y lanza en la primera inválida; no devuelve `applied/skipped` por sección.
- El error de validación no incluye schema esperado, path exacto ni ejemplo.

---

## 3. Compatibilidad real de proveedores

### 3.1 Prueba ejecutada

Se enviaron tools nativas (`tools`, `tool_choice:auto`, `parallel_tool_calls:true`) a los proveedores configurados:

| Proveedor / modelo | `tool_calls` | Multi-tool en una respuesta | Uso |
|---|---|---|---|
| Venice · `deepseek-v4-1-flash-1017` | ✅ 1 call | ✅ 2 calls | prompt 1.834, completion 41, cached 1.536 |
| Venice · `qwen3-235b-a22b-instruct-2507` | ✅ 1 call | ✅ 2 calls | prompt 1.701, completion 21, cached 1.536 |
| DeepSeek directo | No probado (sin key) | No probado | Documentado OpenAI-compatible |
| NVIDIA NIM | No probado (sin key) | No probado | Documentado OpenAI-compatible; requiere probe |
| Bridge / Codex / Opus | ❌ | ❌ | Fallback textual |
| OpenAI / Anthropic / Google | No configurados | No configurados | Adaptadores opcionales |

**Hallazgo:** el comentario de `toolProtocol.ts` que dice “Venice no soporta function calling nativo” está desactualizado. El modelo DeepSeek servido por Venice devuelve `tool_calls` estructurados y permite dos tools paralelas. La propuesta debe corregir esa premisa al implementar, no asumirla.

### 3.2 Matriz de capacidades por proveedor

```ts
type ProviderCapabilities = {
  nativeTools: boolean;
  parallelTools: boolean;
  strictToolSchemas: boolean;
  jsonSchemaResponse: boolean;
  toolResultRole: 'tool' | 'user' | 'none';
  maxContextTokens: number;
};
```

- `openai-compatible` (Venice, DeepSeek, NIM, OpenAI): `tools`/`tool_calls`; `parallel_tool_calls` cuando el modelo lo respeta; `strict:true` si está disponible.
- `anthropic` (futuro): `input_schema`, `tool_use`, `tool_result`, `disable_parallel_tool_use`.
- `google` (futuro): `functionDeclarations`, `functionCall`/`functionResponse`.
- `bridge`/`mock`: solo textual.

La detección no debe ser un probe por turno:

1. Config declarada por proveedor/modelo.
2. Primer error `unsupported`/400 → marcar `nativeTools=false` para ese modelo y usar fallback.
3. Cachear la capacidad en memoria/Convex por `provider + model + version`.

---

## 4. Patrones de referencia

| Framework | Patrón útil | Qué tomar | Qué no copiar |
|---|---|---|---|
| **Anthropic** | `tools` con `input_schema`; respuesta `tool_use`; `tool_result`; parallel tool use; `strict` | Round-trip estructurado y resultados por `tool_use_id` | No imponer su formato de mensajes al resto de proveedores |
| **OpenAI** | `tools`, `tool_choice`, `parallel_tool_calls`, `strict` JSON Schema | Tool calls paralelas, validación estricta, `tool_call_id` | No depender de Responses API |
| **Google ADK** | Function tools tipadas, session state, runner/callbacks | Catálogo tipado y estado de sesión explícito | No introducir su runtime ni su modelo de agentes |
| **LangGraph** | Grafo de estado, checkpointer durable, interrupts/approvals | Checkpoint por paso y reanudación | No introducir un grafo/librería para un loop lineal |
| **Vercel AI SDK** | `tool()` con Zod, `stopWhen`, multi-step, provider abstraction | Validación Zod, step limits, mensajes `tool` | No reemplazar el adapter/telemetría actual en esta fase |

Referencias:

- [Anthropic — Tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)
- [Anthropic — Parallel tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/parallel-tool-use)
- [OpenAI — Function calling](https://platform.openai.com/docs/guides/function-calling)
- [Google ADK — Tools](https://google.github.io/adk-docs/tools/function-tools/)
- [LangGraph — Persistence](https://langchain-ai.github.io/langgraph/concepts/persistence/)
- [Vercel AI SDK — Tool calling](https://ai-sdk.dev/docs/ai-sdk-core/tools-and-tool-calling)

---

## 5. Arquitectura propuesta

### 5.1 Capas

```text
┌──────────────────────────────────────────────────────────────┐
│ Turn Orchestrator (extraído de /api/chat/respond)            │
│  - decide tool phase vs synthesis phase                      │
│  - aplica presupuestos y reserva final                       │
│  - persiste checkpoint después de cada paso                  │
└───────────────┬──────────────────────────────┬───────────────┘
                │                              │
┌───────────────▼──────────────┐  ┌────────────▼───────────────┐
│ Context Engine               │  │ Provider Adapter            │
│ - componentes y coste        │  │ - native tools             │
│ - tool set por paso          │  │ - parallel_tool_calls      │
│ - memoria/Blueprint          │  │ - fallback textual         │
│ - checkpoint compacto        │  │ - usage/cache/cost         │
└───────────────┬──────────────┘  └────────────┬───────────────┘
                │                              │
┌───────────────▼──────────────┐  ┌────────────▼───────────────┐
│ Tool Runtime                 │  │ Checkpoint Store            │
│ - validación Zod/JSON Schema │  │ - estado por turno          │
│ - permisos/agentAccess       │  │ - completados/pendientes    │
│ - multi-read paralelo        │  │ - errores y next steps      │
│ - writes + propuestas        │  │ - refs a toolCalls/activities│
└───────────────┬──────────────┘  └────────────┬───────────────┘
                │                              │
       ┌────────▼────────┐            ┌────────▼────────┐
       │ Convex actual    │            │ Convex actual    │
       │ agentToolCalls   │            │ inferenceUsage   │
       │ proposals        │            │ harnessActivities│
       │ artifacts        │            │ chats/messages   │
       └──────────────────┘            └──────────────────┘
```

### 5.2 Provider Adapter

Interfaz normalizada:

```ts
type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>; // JSON Schema exacto
  strict?: boolean;
};

type ModelRequest = {
  messages: ModelMessage[]; // system | user | assistant | tool
  tools?: ToolDefinition[];
  toolChoice?: 'auto' | 'none' | { name: string };
  parallelToolCalls?: boolean;
  maxOutputTokens?: number;
  responseFormat?: { type: 'json_schema'; schema: Record<string, unknown> };
};

type ModelResponse = {
  text?: string;
  toolCalls?: Array<{ id: string; name: string; args: unknown }>;
  finishReason: 'stop' | 'tool_calls' | 'length' | 'error';
  usage: { promptTokens: number; completionTokens: number; cachedTokens?: number };
};
```

- `openai-compatible`: traduce `ToolDefinition` a `tools[].function`; parsea `message.tool_calls`; manda `tool` messages con `tool_call_id`.
- `anthropic`: traduce a `input_schema`; parsea bloques `tool_use`; devuelve `tool_result`.
- `fallback`: si no hay `toolCalls`, usa `parseToolCall(text)`; mantiene una tool por inferencia.
- Si el proveedor rechaza `tools`, se reintenta **una vez** en modo textual y se cachea la capacidad.
- La telemetría guarda `nativeTools`, `toolCallsCount`, `toolSchemaTokens` y `contextBreakdown`.

### 5.3 Tool Runtime

**Lecturas independientes en paralelo** (native multi-tool):

1. Validar cada call y cada permiso.
2. Si todas son `read` y el agente tiene acceso: ejecutar hasta 4 en paralelo con `Promise.allSettled`.
3. Persistir cada `agentToolCalls` con su `toolCallId`.
4. Devolver un bloque de observaciones por call, con `ok/error` independiente.
5. Si una lectura falla, las demás siguen; el modelo recibe el error accionable.

**Escrituras y aprobaciones**:

- Nunca en paralelo.
- `direct` (tareas, datos, Blueprint): una por una, con `actorRole` y `agentAccess`.
- `requires confirmation`: se materializa en `agentToolProposals`; no se ejecuta en el turno.
- Si el modelo pide varias escrituras en una respuesta, se ejecuta/propone la primera y las demás quedan explícitas como pendientes; no se auto-aprueban.

**Idempotencia**:

- `toolCallId` del proveedor + hash de args + `agentKey` + `turnId`.
- Reusar `agentToolCalls` y `agentToolProposals`; no duplicar actividad si el call se repite.
- `extension_invoke` sigue usando la idempotencia de `harnessActivities` ya implementada.

### 5.4 Context Engine

Construye un `ContextPlan` por inferencia, con coste estimado por componente:

| Componente | Contenido | Límite propuesto |
|---|---|---|
| `systemStatic` | Identidad, misión, límites, política, GenUI | ~3–4k |
| `toolSet` | Tools activas + JSON Schema exacto, o catálogo textual compacto | ≤ 2k nativo / 1k textual |
| `workspaceState` | Equipo, intenciones, capacidades, Blueprint resumido | ≤ 1k |
| `checkpoint` | Estado operativo del turno | ≤ 800 |
| `memory` | Resumen + ventana reciente | ≤ 6k |
| `observations` | Resultados de tools del paso | ≤ 1.5k |
| `synthesisReserve` | Reserva para la respuesta final | 8k separados |

**Selección de tools bajo demanda**:

- Set base por agente/objetivo: 8–12 tools relevantes, no las 40.
- Tool nativa `load_tools` (o el actual `list_extension_tools` para capacidades) devuelve el schema exacto.
- En la siguiente inferencia se añaden solo las tools cargadas.
- Catálogo completo disponible por consulta, no inyectado por defecto.
- Cache de schemas por `toolName + version`; se invalida al cambiar `toolCatalog`.

**Por qué importa el coste de schemas**:

- Catálogo textual actual del orquestador: **7.887 chars ≈ 1.972 tokens**.
- JSON Schema nativo de las 40 tools: **≈ 24.813 chars ≈ 6.204 tokens**.
- Enviar las 40 tools nativas cada inferencia añadiría ~4.2k tokens frente al catálogo textual. Por eso el tool set debe ser selectivo y cargarse bajo demanda.

**Contexto de síntesis**:

- Cuando el presupuesto restante no alcanza para otra inferencia de tool, se construye un contexto compacto:
  - system breve + checkpoint + últimas observaciones + objetivo + usuario;
  - sin catálogo completo, sin historial largo, sin schemas de tools.
- Esto permite una respuesta final dentro de la reserva sin aumentar los 48k.

### 5.5 Presupuestos separados

| Presupuesto | Qué mide | Valor |
|---|---|---|
| `contextWindowTokens` | Tamaño de una inferencia | 12k–20k actuales |
| `turnInputBudgetTokens` | Suma real de prompts del turno | **48k (sin cambios)** |
| `outputBudgetTokens` | Salida por llamada/turno | Nuevo, separado |
| `costBudgetUsd` | Coste real (prompt/completion/caché) | Nuevo, separado |
| `maxSteps` | Inferencias/tool calls | Nuevo, separado |
| `turnWallClockMs` | Tiempo de pared | Ya existe, separado |
| `synthesisReserveTokens` | Reserva para la respuesta final | 8k de los 48k |

Reglas:

1. **La reserva no aumenta el presupuesto:** se aparta desde el inicio.
2. Antes de cada tool: `remaining - estimatedNext >= reserve`.
3. Si no se cumple, se pasa a **síntesis** con el contexto compacto.
4. La caché se registra aparte; el presupuesto de contexto sigue contando el prompt real.
5. El costo usa `promptTokens`, `completionTokens` y `cachedTokens` con la tarifa del proveedor.
6. La estimación se calibra con el ratio `actual/estimated` de la llamada anterior; nunca se usa una heurística fija sin margen.

### 5.6 Checkpoints persistentes

Nueva tabla mínima (una fila por checkpoint, no por mensaje):

```ts
agentCheckpoints: defineTable({
  organizationId: v.id('organizations'),
  sessionId: v.id('orchestrationSessions'),
  chatId: v.id('chats'),
  agentKey: v.string(),
  turnId: v.string(),
  sequence: v.number(),
  status: v.union(
    v.literal('running'),
    v.literal('paused'),
    v.literal('synthesizing'),
    v.literal('completed'),
    v.literal('failed'),
  ),
  goal: v.string(),
  planSummary: v.optional(v.string()),
  completedToolCallIds: v.array(v.string()),
  pendingToolCalls: v.array(v.any()),
  observations: v.array(v.object({
    tool: v.string(),
    ok: v.boolean(),
    summary: v.string(),
    activityId: v.optional(v.string()),
    artifactRef: v.optional(v.string()),
    errorCode: v.optional(v.string()),
  })),
  nextSteps: v.array(v.string()),
  lastError: v.optional(v.object({
    code: v.string(),
    tool: v.string(),
    path: v.optional(v.string()),
    expected: v.optional(v.string()),
    received: v.optional(v.string()),
    hint: v.optional(v.string()),
  })),
  budget: v.any(),
  contextHash: v.string(),
  createdAt: v.string(),
  updatedAt: v.string(),
})
  .index('by_chat_createdAt', ['chatId', 'createdAt'])
  .index('by_turn_sequence', ['turnId', 'sequence']),
```

Flujo:

```text
inicio del turno → checkpoint running
después de cada tool → append checkpoint con toolCallId + observation + nextSteps
antes de sintetizar → checkpoint synthesizing
fin → checkpoint completed o paused
```

Al pedir “continuar”:

1. Cargar el último checkpoint `running|paused` del chat/agente.
2. Inyectar un bloque compacto: objetivo, hechos, tools completadas, pendientes, último error, próximos pasos.
3. No re-ejecutar `completedToolCallIds`.
4. Reusar `activityId`/artefacto para web-fetch, no lanzar otro `invoke_extension`.
5. Si el último error fue de validación, incluir schema esperado y permitir **una** corrección.

Esto resuelve el caso MotusDAO: “continuar” no relee el Blueprint ni repite web-fetch; retoma el checkpoint con la sección inválida y el schema exacto.

### 5.7 Validación estructurada y recuperación

Cada tool tendrá:

- `inputSchema` JSON Schema exacto (incluye objetos anidados, enums, arrays y required).
- Validador Zod derivado del catálogo.
- Error normalizado:

```json
{
  "code": "INVALID_ARGUMENTS",
  "tool": "save_company_blueprint",
  "path": "sections[0].key",
  "expected": "identity | website | products_services | ...",
  "received": "undefined",
  "hint": "Cada sección requiere key, values[] y sources[]; el título no sustituye la key."
}
```

Reglas:

- Un error de validación **no ejecuta** la tool.
- Se permite **una** reparación por tool/step.
- Se bloquea el reintento equivalente por fingerprint `(tool, hash(args), code, path)`.
- Si la reparación falla, se devuelve el error al checkpoint y se sintetiza con lo que sí se sabe.
- En multi-tool, las lecturas válidas se ejecutan; las inválidas no.
- Las escrituras inválidas nunca se convierten en propuesta.

Esto evita repetir `save_company_blueprint` dos veces con la misma forma inválida.

---

## 6. Crecimiento 5.218 → 15.165 tokens

### 6.1 Qué se está comparando

- **5.218:** primera inferencia de una corrida optimizada de **1 sola llamada**, sin tool loop, documentada en `docs/CONTEXT_OPTIMIZATION_CHECKPOINT.md`. System prompt: 15.844 chars ≈ 3.961 tokens estimados.
- **15.165:** primera inferencia del turno MotusDAO `bd82aef8…` (08:34:36 UTC), con 46 mensajes de historial, Blueprint v10 completo, 3 agentes, 2 intenciones de arnés y 40 tools.

No son contextos equivalentes: el primero es una corrida lean; el segundo es un turno operativo con estado acumulado.

### 6.2 Comparación por componentes

Medición con el builder real y los datos persistidos; los tokens son estimaciones a 4 chars/token salvo los `usage` reales.

| Componente | Turno 5.218 | Turno 15.165 | Delta | Evidencia |
|---|---:|---:|---:|---|
| System prompt (estático + tools + respuesta) | 3.961 | 4.624 | **+663** | 15.844 chars vs 18.493 chars del builder real |
| — Tools | ~1.972 (32 tools) | ~2.373 (40 tools) | +401 | Catálogo textual medido |
| — Bloques dinámicos | incluido | ~1.262 | +~600 | Blueprint, equipo, intenciones, capacidades, traza |
| Memoria: resumen | — | 506 | **+506** | `chats.summaryTokens` |
| Memoria: historial reciente | ~? | 5.913 | **+~5.9k** | 38 mensajes después del cursor; 46 totales ≈ 7.856 |
| Mensaje del usuario | ~100 | ~100 | 0 | 373 chars |
| Tokenización/formato/overhead no desglosado | ~1.157 | ~2.765 | **+~1.6k** | Diferencia entre estimación y `usage` real |
| **Total** | **5.218** | **15.165** | **+9.947** | `inferenceUsage` |

### 6.3 Lectura

- El crecimiento **no** lo explica web-fetch: su resultado persistido es ~1.057 chars (~264 tokens); la página de 66.162 bytes es HTML de red y no se inyecta completa.
- El crecimiento lo explican, en orden:
  1. **historial conversacional** (~5.9k tokens; el turno lean no lo tenía);
  2. **system prompt más rico** (+663 tokens: 40 tools, equipo, intenciones, Blueprint);
  3. **resumen acumulativo** (506 tokens);
  4. **tokenización/formato real** (~1.6k más de lo que estima la heurística).
- El prompt real de 15.165 se compone aproximadamente de:
  - 4.624 system;
  - 6.419 memoria (resumen + historial);
  - 100 usuario;
  - ~4.022 de tokenización/formato/overhead y bloques no desglosados.
- La cifra 5.218 no es una línea base válida para “cuánto costaría este turno”: es un turno distinto y más pequeño. Para comparar de verdad hace falta `contextBreakdown` por inferencia.

### 6.4 Web-fetch en los turnos auditados

| Turno | Resultado | Delta de prompt | Salida del modelo | Observación inyectada |
|---|---|---:|---:|---:|
| 08:34 | `get_activity_result` | +615 | 269 | ~346 tokens |
| 08:35 | `invoke_extension` | +647 | 348 | ~299 tokens |

El resultado visible de web-fetch aportó **~250–350 tokens**, ~2% del prompt. El problema fue el costo fijo del prompt y las tres inferencias, no el tamaño de la página.

---

## 7. Fases mínimas

### Fase 1 — Provider Adapter + tools nativas + validación

- Extender `callOpenAICompatible` con `tools`, `tool_choice`, `parallel_tool_calls`, `max_tokens`.
- Parsear `tool_calls` y normalizar `tool_call_id`.
- Añadir `ChatMessage` con rol `tool`.
- JSON Schema exacto por tool desde el catálogo; validación Zod.
- Fallback textual si el proveedor no soporta tools.
- Telemetría: `nativeTools`, `toolSchemaTokens`, `contextBreakdown`, `costUsd`.
- Matriz de capacidades y probe controlado para NIM/DeepSeek directo.

**Salida:** una tool nativa real en Venice/DeepSeek y qwen; fallback textual verificado.

### Fase 2 — Multi-tool de lecturas

- Ejecutar 2–4 lecturas independientes en paralelo.
- Persistir cada `agentToolCalls` con `toolCallId`.
- Observaciones por call; errores independientes.
- Escrituras siguen secuenciales y con propuestas.
- Permisos y `actorRole` revalidados por call.

**Salida:** dos lecturas en una inferencia; ninguna escritura paralela.

### Fase 3 — Context Engine + presupuestos separados

- `ContextPlan` con componentes y coste.
- Tool set selectivo y `load_tools` bajo demanda.
- Reserva de síntesis (8k) y contexto compacto de síntesis.
- Presupuestos separados: contexto, turno, salida, costo, pasos, tiempo.
- Calibración de estimación con `usage` real.
- Sin cambiar el límite de 48k.

**Salida:** un turno de 3 tools o termina con síntesis o se detiene antes con checkpoint; nunca queda sin respuesta por falta de reserva.

### Fase 4 — Checkpoints + reanudación + reparación

- Tabla `agentCheckpoints`.
- Escritura después de cada paso; lectura al continuar.
- `completedToolCallIds`, `pendingToolCalls`, `nextSteps`, `lastError`.
- No repetir tools completadas ni actividades.
- Reparación única de validación; bloqueo de reintentos equivalentes.

**Salida:** “continuar” retoma el Blueprint fallido con schema exacto y no repite web-fetch.

### Fase 5 (opcional, posterior) — Hardening

- Costos por proveedor y presupuesto de dólares.
- `strict:true` cuando esté disponible.
- Streaming y cancelación.
- Métricas de calidad por tool.
- Adaptadores Anthropic/Google solo si se incorporan como proveedores.

---

## 8. Riesgos y mitigaciones

| Riesgo | Impacto | Mitigación |
|---|---|---|
| JSON Schema nativo de 40 tools (~6.2k) infla el prompt | Menos presupuesto para trabajo | Tool set selectivo; `load_tools`; descripciones cortas; cache de schemas |
| Venice/DeepSeek/NIM no son homogéneos | Fallos nativos | Matriz de capacidades; fallback textual; probe y cache por modelo |
| Multi-tool paralelo con permisos distintos | Fuga o ejecución indebida | Solo lecturas; revalidar cada call; escrituras secuenciales |
| Checkpoint con datos sensibles o demasiado grande | Privacidad/coste | Solo refs, resúmenes y hashes; TTL; redacción |
| La reserva de síntesis reduce tools | Menos trabajo autónomo | Contexto de síntesis compacto; checkpoint con próximos pasos |
| Estimación de tokens sigue subestimando | Sobrepasar 48k | Calibrar con `usage` real y margen; bloquear antes, no después |
| Reintentos equivalentes | Consumo y bucles | Fingerprint de validación; una reparación; checkpoint |
| Duplicación de actividades | Coste/efectos | `toolCallId` + idempotencia existente; no re-ejecutar completadas |
| Complejidad del Context Engine | Regresiones de calidad | Componentes medibles; pruebas por caso; rollout por flag |
| Dependencia de una librería nueva | Migración innecesaria | Sin librería nueva en V1; Zod y módulos actuales |

---

## 9. ¿Necesitamos una librería?

**No para la V1.**

| Necesidad | Solución actual | Librería |
|---|---|---|
| Tool schemas/validación | `toolCatalog` + `zod` | No nueva |
| Provider adapter | `src/lib/inference.ts` (fetch OpenAI-compatible) | No nueva |
| Checkpoints | Convex `agentCheckpoints` | No nueva |
| Context/budget | `memory/context.ts`, `TurnBudget` | No nueva |
| Multi-tool loop | `executeAgentTool` + orquestador | No nueva |
| Streaming | No requerido en V1 | AI SDK solo si se prioriza |
| Grafos/ramas | No requerido | LangGraph no |
| ADK | Patrón, no runtime | No |

- **Vercel AI SDK** podría sustituir el adapter y dar streaming/multi-provider, pero duplicaría `inferenceUsage`, presupuestos, propuestas y artefactos. Se evalúa después de estabilizar el contrato nativo.
- **LangGraph** aporta checkpointer/grafo, pero el loop actual es lineal; una tabla Convex con checkpoints cubre el caso.
- **Google ADK** es útil como patrón de tools tipadas y session state; su runtime no encaja en Next/Convex.
- **Anthropic/OpenAI SDKs** no son necesarios mientras el adapter OpenAI-compatible funcione; añadirlos solo al soportar sus APIs nativas.
- **Tokenizers** (`tiktoken`, etc.) no son fiables para todos los proveedores; usar `usage` real y calibrar. No añadir dependencia.

---

## 10. Criterios de aceptación

### Provider / function calling

- [ ] Venice/DeepSeek y qwen devuelven `tool_calls` estructurados sin bloque textual.
- [ ] El fallback textual funciona si `nativeTools=false`.
- [ ] NIM/DeepSeek directo tienen probe documentado; si no hay key, quedan `unverified`, no “soportado”.
- [ ] `tool_call_id` se persiste y se usa para el `tool_result`.

### Multi-tool

- [ ] Dos lecturas independientes se ejecutan en una sola inferencia y quedan persistidas.
- [ ] Una lectura no autorizada se rechaza sin ejecutar las demás lecturas no autorizadas.
- [ ] Ninguna escritura se ejecuta en paralelo ni sin aprobación.
- [ ] Cada call tiene su propia observación y su propio error.

### Context Engine

- [ ] `contextBreakdown` suma el prompt real con tolerancia ±5%.
- [ ] Solo se envían schemas de las tools cargadas; el catálogo completo está disponible bajo demanda.
- [ ] El tool set base no supera el presupuesto acordado.
- [ ] El prompt de síntesis no incluye schemas ni historial completo.
- [ ] El límite de 48k no cambia.

### Presupuestos

- [ ] Contexto, turno, salida, costo, pasos y tiempo se reportan por separado.
- [ ] La caché se registra, pero no reduce artificialmente el presupuesto de contexto.
- [ ] La reserva de síntesis está apartada desde el inicio.
- [ ] Un turno de 3 tools o termina con síntesis o se pausa con checkpoint; no queda sin respuesta por `turn_budget`.
- [ ] La estimación se calibra con `usage` real.

### Checkpoints / reanudación

- [ ] “Continuar” carga el último checkpoint y no re-ejecuta `completedToolCallIds`.
- [ ] No se lanza un nuevo `invoke_extension` si la actividad ya está completada; se reutiliza `activityId`.
- [ ] El checkpoint guarda `nextSteps` y `lastError`.
- [ ] Un fallo de validación incluye `path`, `expected`, `received`, `hint`.
- [ ] Se permite una sola reparación; el reintento equivalente se bloquea.

### No regresión

- [ ] `agentToolCalls`, `inferenceUsage`, `harnessActivities`, artefactos y propuestas siguen siendo la fuente de verdad.
- [ ] Permisos `viewer/operator/admin`, `agentAccess` y `actorRole` se conservan.
- [ ] No se añade sandbox, RootRouter, MCP nuevo ni proveedor nuevo.
- [ ] El presupuesto sigue en 48k.
- [ ] Los casos MotusDAO, waitlist y CRM siguen funcionando.

---

## 11. Decisiones abiertas

1. **Tamaño de la reserva de síntesis:** 8k parece suficiente para un contexto compacto; validar con el prompt real de síntesis.
2. **Tool set base:** ¿8 tools fijas o selección por intención/plan? Empezar por un set fijo pequeño + `load_tools`.
3. **Checkpoint retention:** 30 días o hasta completar el turno; decidir por privacidad/coste.
4. **Alcance de multi-tool:** solo lecturas en V1; escrituras siempre secuenciales.
5. **Proveedor nativo prioritario:** Venice/DeepSeek primero; NIM/DeepSeek directo cuando haya keys y probe.

---

## 12. Cierre

La evolución mínima no requiere un framework nuevo. Requiere separar cuatro responsabilidades que hoy están mezcladas en el loop: **qué contexto ve el modelo**, **cómo llama herramientas**, **cuánto puede gastar** y **qué estado sobrevive entre turnos**. Con esas cuatro piezas, el harness puede usar function calling nativo cuando exista, conservar el protocolo textual como fallback, ejecutar lecturas en paralelo y reanudar trabajo sin repetir ejecuciones.

No se implementó nada en esta fase.

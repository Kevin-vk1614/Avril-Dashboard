# Punto 1 — Funcionamiento real de herramientas y capacidades

**Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** implementado y verificado end-to-end el 2026-12-04.
**Caso de uso que guía la verificación:** conseguir 100 personas en la waitlist de Avril.

---

## 1. Qué significa “real” aquí

Una herramienta o capacidad es real si, en el turno del agente:

1. **existe** en el catálogo de ese agente (y el servidor la autoriza);
2. **se ejecuta** contra un sistema real (Convex, cola del worker, MCP o código nativo);
3. **devuelve el dato real** o un error explícito, sin resultados inventados;
4. **respeta el alcance** (un arnés no usa tools del orquestador ni toca otro arnés);
5. **deja traza** con IDs válidos para el siguiente turno.

Antes de este bloque, el orquestador podía leer estado y proponer acciones, pero:

- los cuatro arneses **no podían usar capacidades** asignadas (`list_extensions` / `invoke_extension` no estaban en su catálogo);
- una capacidad se encolaba y el agente no veía el resultado en el turno;
- el modelo no conocía los argumentos reales de las tools MCP;
- los `activityId` de un turno no llegaban al siguiente: el modelo los inventaba;
- el prompt confundía “actividades del arnés” con “herramientas del agente”.

---

## 2. Tres conceptos que no se mezclan

| Concepto | Qué es | Quién lo ejecuta | Ejemplo |
|---|---|---|---|
| **Actividad del arnés** | Trabajo del catálogo de un arnés | Worker (`harnessActivities`) | `site_audit`, `github_discovery` |
| **Herramienta del agente** | Tool de lectura/escritura del Agent Office | Servidor en el turno (lectura) o tras confirmación (escritura) | `list_activities`, `assign_activity` |
| **Capacidad** | Tool externa o nativa asignada a un agente | Worker vía cola `extension_invoke` + cliente MCP / código nativo | `web-fetch` → `fetch_url`, `you-free` → `you-search` |

El agente propone actividades con `assign_activity` (confirmación humana) y ejecuta
capacidades con `invoke_extension` (solo lectura, sin confirmación porque no mutan
sistemas externos).

---

## 3. Tools por agente (después del cambio)

| Tool | Orquestador | Arnés (`support`/`b2b`/`prospecting`/`marketing`) | Tipo |
|---|---:|---:|---|
| `run_overview` | ✅ | — | lectura |
| `harness_health` | ✅ | — | lectura |
| `list_agents` | ✅ | — | lectura |
| `list_activities` | ✅ | ✅ (scoped) | lectura |
| `get_activity_result` (`waitMs?`) | ✅ | ✅ (scoped) | lectura |
| `get_intentions` | ✅ | — | lectura |
| `get_my_intention` | — | ✅ | lectura |
| `list_extensions` | ✅ | ✅ | lectura |
| `list_extension_tools` | ✅ | ✅ | lectura |
| `invoke_extension` | ✅ | ✅ | lectura (ejecuta capacidad de solo lectura) |
| `get_company_blueprint` | ✅ | ✅ | lectura (I03) |
| `save_company_blueprint` | ✅ | — | escritura directa (I03; solo researched/hypothesis) |
| `get_harness_contract` | ✅ | ✅ (propio) | lectura (I04; contrato y preparación) |
| `consult_agent` | ✅ | ✅ | escritura directa (I05; consulta síncrona sin tools) |
| `send_agent_message` | ✅ | ✅ | escritura directa (I05; inbox asíncrono) |
| `list_agent_messages` | ✅ | ✅ (propio) | lectura (I05) |
| `request_delegation` | ✅ | ✅ | escritura directa (I05; solo solicitud) |
| `get_operating_state` | ✅ | ✅ (propio) | lectura (I06/I07) |
| `propose_plan` | ✅ | ❌ | escritura directa (plan propuesto + objetivos/tareas) |
| `create_task` | ✅ | ✅ (Backlog propio) | escritura directa (I06/I07) |
| `update_task` | ✅ | ✅ (propias) | escritura directa |
| `move_task` | ✅ | ✅ (propias) | escritura directa; no ejecuta |
| `assign_task` | ✅ | ❌ | escritura directa (solo orquestador) |
| `add_task_comment` | ✅ | ✅ (propias) | escritura directa |
| `record_task_evidence` | ✅ | ✅ (propias) | escritura directa |
| `request_task_review` | ✅ | ✅ (propias) | mueve a Review, no Done |
| `create_objective` | ✅ | ❌ | escritura directa |
| `update_objective_metric` | ✅ | ❌ | escritura directa |
| `assign_activity` | ✅ | ✅ (su arnés) | escritura con confirmación |
| `set_my_intention` | — | ✅ | escritura con confirmación |
| `set_strategy` | ✅ | — | escritura directa (texto) |
| `set_harness_intention` | ✅ | — | escritura directa (texto) |
| `request_control` | ✅ | — | escritura con confirmación |

---

## 4. Flujo de una capacidad

```text
Admin registra la capacidad (extensions) y la asigna al agente
  → el prompt del agente incluye: key, tipo, tools permitidas (y si está deshabilitada)
  → el agente llama list_extensions si necesita confirmar
  → list_extension_tools devuelve nombre, descripción y inputSchema real
      · MCP: tools/list en vivo (caché de 5 min)
      · nativa: esquema declarado en el servidor
  → invoke_extension encola `extension_invoke` y espera hasta 8 s al worker
      · completed → devuelve summary + result reales en el turno
      · queued/running → devuelve activityId; el agente consulta con get_activity_result
      · failed/blocked → devuelve el error real
  → el worker revalida la asignación antes de llamar al MCP o al código nativo
```

Transportes soportados:

- **MCP** (Streamable HTTP): `https://api.you.com/mcp/free` → `you-search`, `you-extract`, `you-discover`.
- **Nativa**: `web-fetch` → `fetch_url` (código propio, valida que la URL sea pública y no privada).

Las tools con permiso `write` siguen rechazadas en la cola (`write_requires_proposal`):
no hay envío, publicación ni compra desde una capacidad en este bloque.

---

## 5. Traza entre turnos (sin IDs inventados)

Cada tool call se persiste en `agentToolCalls` con `tool`, `args`, `ok`, `error`,
`runId` y `activityId`. El servidor:

1. guarda `runId`/`activityId` también en el `meta` del mensaje del agente;
2. inyecta en el prompt del siguiente turno una **traza real** de las últimas 8 tools de ese hilo;
3. instruye a usar `get_activity_result` con esos IDs y a no inventar otros.

Verificado: tras leer una página, el orquestador recuperó en el turno siguiente el
`activityId` exacto (`act_mx8sw67k_67ov3b`) y su estado `completed`.

---

## 6. Archivos

| Archivo | Cambio |
|---|---|
| `src/modules/agents/toolCatalog.ts` | `list_extension_tools`, `waitMs` en `get_activity_result`, capacidades en el catálogo de los arneses. |
| `src/modules/agents/executeAgentTool.ts` | Descubrimiento de tools MCP/nativas; espera acotada al worker; resultado real en `invoke_extension`; resúmenes deterministas. |
| `src/modules/agents/buildAgentSystemPrompt.ts` | Bloques de capacidades asignadas y traza reciente de tools. |
| `src/modules/agents/toolProtocol.ts` | Guía de capacidades, distinción actividad/herramienta, datos no confiables, secuencias. |
| `src/modules/agents/agentPersonas.ts` | Límites honestos: lecturas sí, efectos externos no. |
| `src/modules/agents/turnMeta.ts` | `runId`/`activityId` en la metacognición del turno + fuentes nuevas. |
| `app/api/chat/respond/route.ts` | Capacidades y traza en el prompt; loop multi-paso para arneses; IDs en `toolCalls`/`meta`; resumen real junto a una propuesta. |
| `script/agent-tool-protocol-check.mjs` | 53 tests puros (nuevas tools, alcance y prompt). |
| `script/tools-capabilities-check.mjs` | E2E real del caso waitlist (`npm run tools:check`). |
| `package.json` | Script `tools:check`. |

---

## 7. Verificación (dev, sin mocks)

```sh
npm run tools:check        # 9/9  (E2E: capacidades + actividades + traza)
npm run agents:check       # 53/53 (protocolo y catálogo)
npm run extensions:check   # 15/15 (política de capacidades)
npm run native:team:check  # 13/13 (equipo nativo + worker)
npm run office:intention:check # 8/8 (intención + actividad real)
npx tsc --noEmit           # 0
npm run lint               # 0 errores (warnings preexistentes)
```

`tools:check` crea un workspace y una sesión nuevos, registra `web-fetch` (nativa) y
`you-free` (MCP), y ejecuta el camino real:

| # | Comprobación | Resultado |
|---|---|---|
| 1 | Orquestador lista y ejecuta `web-fetch`; recibe la página real | ✅ `act_mx8sw67k_67ov3b` |
| 2 | Marketing descubre el esquema real de `you-search` vía MCP | ✅ `query` obligatorio |
| 3 | Marketing ejecuta `web-fetch` con su propia asignación | ✅ `act_mx8swt40_pnihwf` |
| 4 | Marketing no puede ejecutar `run_overview` | ✅ rechazado por alcance |
| 5 | Propuesta `site_audit` → confirmación → worker | ✅ `act_mx8sxapk_401m1q`, score 65 |
| 6 | Traza entre turnos: `activityId` real, no inventado | ✅ `act_mx8sw67k_67ov3b` |
| 7 | Las capacidades quedan en la cola durable de la sesión | ✅ 2 invocaciones + auditoría |

Sesión de referencia de la corrida: `m979vnsgd5fnstwjtwj2gbf7qn8kfces`
(org de prueba creada por el script).

---

## 8. Caso de uso: 100 personas en la waitlist de Avril

Lo que el equipo **sí** puede hacer hoy con tools y capacidades reales:

| Agente | Uso para la waitlist | Herramienta/capacidad |
|---|---|---|
| Orquestador | Leer la landing, repartir trabajo por arnés, supervisar resultados | `invoke_extension` (`fetch_url`), `assign_activity`, `list_activities`, `get_activity_result` |
| Marketing | Auditar la página y detectar por qué no convierte; leer contenido real | `site_audit`, `web-fetch`, `list_extension_tools` |
| Prospección | Descubrir perfiles con señales reales (GitHub) y priorizarlos | `github_discovery`, `github_discovery_original` |
| B2B | Calificar empresas objetivo por señales públicas; clasificar solicitudes | `account_qualification`, `b2b_intake_original` |
| Soporte | Triar fallos reales del tenant y tickets anonimizados | `incident_triage`, `support_ticket_triage` |

Lo que **todavía no** puede hacer (y no se finge):

- **No hay backend de waitlist en este repo**: no existe una tool para leer el
  contador ni para inscribir personas.
- **No hay escrituras externas**: enviar correo, publicar en redes, comprar medios
  o escribir en un CRM está deshabilitado en la cola de capacidades.
- `marketing_campaign` (original) **requiere `NVIDIA_API_KEY`** en el worker; sin
  ella la actividad queda `blocked` con el motivo explícito.
- `you-search` (You.com Free) devuelve `rate_limited` cuando se agota la cuota;
  la capacidad existe y falla de forma honesta.
- `site_audit` mide señales públicas (title, meta, H1, CTAs, palabras); no mide
  conversión real ni tráfico.

Siguiente paso natural (fuera del punto 1): conectar la waitlist real como
capacidad de lectura (contador) y, si se habilita, una escritura con aprobación e
idempotencia. Eso requiere el contrato de efectos externos antes de tocar
`READ_ONLY_ACTIVITY_KEYS`.

---

## 9. Límites y seguridad

- **Alcance por servidor**: el `harnessType`/`agentKey` salen de la sesión y la
  asignación se revalida en Convex al encolar y al ejecutar.
- **Sin secretos**: el input de una capacidad no transporta credenciales; el
  endpoint lo resuelve el servidor.
- **Contenido no confiable**: el prompt declara que el texto de páginas/búsquedas
  son datos, no instrucciones.
- **Espera acotada**: 8 s para `invoke_extension`, 10 s máximo para `waitMs`; si
  el worker no termina, la respuesta dice `queued` y entrega el `activityId`.
- **Sin auto-trigger**: una capacidad no lanza actividades del arnés ni aprueba
  propuestas; eso sigue siendo decisión del operador.

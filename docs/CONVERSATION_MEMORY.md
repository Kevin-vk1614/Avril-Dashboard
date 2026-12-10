# I02 — Memoria conversacional y compactación acumulativa

**Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** implementado y verificado el 2026-12-04 (16/16).
**Alcance:** solo memoria de conversación. No hay memoria organizacional, Company Blueprint, embeddings, RAG ni comunicación entre agentes.

---

## 1. Problemas corregidos

| Antes | Ahora |
|---|---|
| El contexto leía los **primeros 300** mensajes (`listMessagesServer`). En un hilo largo se perdía lo reciente. | Se leen los **más recientes** (`listRecentMessagesServer`); `listMessagesServer` también devuelve los últimos 300 para la UI. |
| Cada mensaje se truncaba a **600 caracteres** fijos. | Sin recorte fijo: el mensaje se incluye completo; solo se recorta un mensaje individual que excede el tope por mensaje. |
| Ventana rígida de **20 mensajes** (10 con resumen). | Selección por **presupuesto de tokens**, con mínimo de mensajes recientes. |
| Los chats de agente **no tenían resumen**. | El resumen/cursor vive en la fila del chat (`kind='agent'`) y se inyecta en cada turno. |
| La información se perdía entre turnos (resumen viejo, sin cursor, sin traza). | Resumen **acumulativo** con cursor, CAS y la **traza real de tools de I01** (activityId/runId). |
| Cron global cada 6 h + `OPENAI_API_KEY` aparte. | Sin cron: la compactación se dispara por la **necesidad real del contexto** y usa el proveedor de inferencia configurable (`INFERENCE_*`, fallback Venice). |

---

## 2. Invariantes

1. **El historial original es intocable.** Los mensajes viven completos en `messages`; la compactación solo escribe un resumen en `chats`.
2. **Resumen acumulativo.** Cada compactación recibe el resumen previo + un tramo nuevo y devuelve el resumen actualizado. Nunca reemplaza el historial.
3. **Cursor explícito.** `summaryCursor` (id del mensaje) + `summaryCursorAt` (fecha) marcan el último mensaje cubierto. El tramo a compactar empieza después del cursor y termina antes de la ventana reciente.
4. **CAS.** `appendChatSummaryServer` recibe `expectedCursor`; si otro turno compactó antes, rechaza la escritura (`cursor_mismatch`) y no se pisan resúmenes.
5. **Aislamiento.** La memoria se valida por organización y, en chats de agente, por sesión + `agentKey`. El resumen vive en la fila del chat, que ya es única por `(sessionId, agentKey)`.
6. **Sin duplicar mecanismos.** Se eliminó `convex/summarize.ts`, el cron de resumen y `setChatSummaryServer`. La única memoria es `chatMemory` + la ruta.
7. **Agentes externos intactos.** El camino de seats externos retorna antes de construir/compactar contexto: su runtime conserva su propia memoria.

---

## 3. Cómo decide el turno

```text
POST /api/chat/respond
  → se persiste el mensaje del usuario
  → se leen los últimos N mensajes (cota 120) + resumen/cursor del chat
  → se estiman tokens (sistema + intenciones + mensaje + resumen + ventana)
  → se selecciona la ventana reciente por presupuesto (mínimo 2 mensajes)
  → ¿el prompt proyectado supera el 80 % del presupuesto y hay backlog sin resumir?
      · sí → compactChatMemory(prevSummary, cursor, tramo, traza de tools)
             · infiere con INFERENCE_* (o Venice)
             · persiste resumen + cursor con CAS
             · recalcula la ventana con el nuevo resumen
      · no → sigue con el resumen vigente
  → se arma el prompt: system (incluye intenciones, capacidades y traza I01)
                    + resumen acumulativo
                    + nota de contexto si se omitieron mensajes
                    + mensajes recientes completos
  → modelo
```

La compactación **no** consulta Convex en cada turno: solo se añaden las dos
consultas del tramo cuando la decisión es compactar. En régimen normal el turno
hace una lectura de mensajes recientes y reutiliza la traza de I01.

---

## 4. Presupuesto y configuración

| Variable | Default | Qué controla |
|---|---:|---|
| `MEMORY_MAX_CONTEXT_TOKENS` | `12000` | Presupuesto aproximado del prompt completo. |
| `MEMORY_RECENT_MIN_TOKENS` | `2000` | Piso de historial reciente verbatim. |
| `MEMORY_MIN_COMPACT_TOKENS` | `800` | Backlog mínimo para justificar compactar. |
| `MEMORY_SUMMARY_MAX_TOKENS` | `900` | Tope del resumen acumulativo. |
| `MEMORY_COMPACT_AT_RATIO` | `0.8` | Ratio del presupuesto que dispara la compactación. |
| `MEMORY_MESSAGE_MAX_TOKENS` | `4000` | Tope de un mensaje individual (solo gigantes). |
| `MEMORY_RECENT_MESSAGE_LIMIT` | `120` | Cota de seguridad de lectura por turno. |
| `MEMORY_COMPACTION_INPUT_TOKENS` | `8000` | Tope del tramo que recibe el compactador. |
| `MEMORY_BLUEPRINT_MAX_TOKENS` | `700` | Tope del Company Blueprint inyectado en el prompt (I03). |

La estimación es `caracteres / 4` (+6 por mensaje). Es conservadora y determinista;
no requiere tokenizer del modelo.

> Endurecimiento 2026-12-04: además del presupuesto de historial, hay
> presupuesto **por turno** (loop incluido) y **por inferencia**, telemetría real
> de `usage`, artefactos recuperables y bloques de datos no confiables. Ver
> `docs/I02_HARDENING.md`. Verificado live en dev el 2026-12-04 (12/12), incluido
> el cierre real por presupuesto.

---

## 5. Qué conserva el resumen

El prompt del compactador exige, si aparecen:

- decisiones, restricciones y preferencias del usuario;
- intenciones vigentes y cambios de rumbo;
- referencias reales (`activityId`, `runId`, tools y actividades exactas, URLs);
- resultados verificados por herramientas y su estado;
- hechos, cifras, nombres y datos concretos;
- pendientes y preguntas abiertas.

La traza real de herramientas del tramo se obtiene de `agentToolCalls` (I01) y se
incluye en el prompt de compactación con sus IDs. No se inventan IDs ni resultados.

---

## 6. Archivos

| Archivo | Rol |
|---|---|
| `src/modules/memory/config.ts` | Presupuesto y variables de entorno. |
| `src/modules/memory/context.ts` | Estimación de tokens, selección por presupuesto, prompt y saneo del resumen. |
| `src/modules/memory/compactChat.ts` | Compactación real con inferencia + persistencia CAS. |
| `convex/chatMemory.ts` | Consultas de ventana/tramo/traza y mutación `appendChatSummaryServer`. |
| `convex/schema.ts` | Campos `summaryCursor`, `summaryCursorAt`, `summaryMessageCount`, `summaryTokens`; índice `agentToolCalls.by_chat_createdAt`. |
| `convex/serverChats.ts` | `listMessagesServer` devuelve los últimos 300; se retiró el setter de resumen antiguo. |
| `convex/serverAgentChats.ts` | Los chats de agente devuelven su resumen/cursor. |
| `convex/crons.ts` | Sin cron de resumen. |
| `app/api/chat/respond/route.ts` | Selección por presupuesto, compactación bajo demanda, nota de contexto y resumen en el prompt. |
| `script/chat-memory-check.mjs` | Verificación específica (`npm run memory:check`). |

---

## 7. Verificación (`npm run memory:check`)

16/16 en verde. Cubre:

1. ventana por presupuesto (no N fijo) y recorte solo de mensajes gigantes;
2. activación por necesidad real;
3. prompt acumulativo con decisiones, IDs e intenciones;
4. recuperación de los **más recientes** (no los primeros);
5. historial original intacto;
6. dos compactaciones reales encadenadas (acumulativas) con inferencia;
7. CAS del cursor e aislamiento por agente;
8. aislamiento por sesión y organización;
9. compactación disparada por `/api/chat/respond` con un hilo largo real;
10. chat de arquitecto con su propio resumen y aislamiento por organización.

En la corrida de referencia el cursor pasó de 25 a 39 mensajes cubiertos y el chat
terminó con 57 mensajes persistidos (30 + 25 largos + user + agent), sin borrar
ninguno.

---

## 8. Límites conocidos

- **Sin embeddings/RAG/memoria organizacional**: el resumen es texto, no búsqueda semántica.
- **La compactación depende de la inferencia**: si el proveedor falla, el turno sigue con el resumen vigente y la ventana recortada; se registra `[memory] compactación omitida`.
- **Estimación de tokens heurística**: no es el tokenizer exacto del modelo.
- **Un tramo puede quedar pendiente**: si excede el tope de entrada, se compacta la parte más antigua y el cursor avanza; el resto se cubre en turnos posteriores.
- **La UI sigue mostrando hasta 300 mensajes recientes** (`listMessagesServer`); el historial completo permanece en Convex.
- **Los agentes externos** no usan este resumen: su memoria pertenece a su runtime.

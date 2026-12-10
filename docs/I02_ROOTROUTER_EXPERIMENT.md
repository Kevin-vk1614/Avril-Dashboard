# I02 + RootRouter — Evaluación e integración experimental

**Estado:** propuesta, sin implementar.
**Base revisada:** Avril `4225e65` (+ cambios locales en `app/api/chat/respond/route.ts`), RootRouter `3c0c04d` (`0.2.0-beta.1`).
**Alcance:** memoria conversacional por agente. No se crea otra infraestructura de memoria, no se borran mensajes, no se crean subsesiones.
**Medido en este equipo:** Node 22.23.2, build local del SDK de RootRouter (`packages/sdk/dist`), corpus sintético con forma de conversación de Avril.

---

## 0. Resumen y decisión recomendada

I02 ya resolvió lo importante: **el historial original es intocable**, el resumen es acumulativo con cursor y CAS, y el aislamiento se valida por organización/sesión/agente en Convex. Lo que I02 **no** tiene es (a) una forma de volver a mirar lo que el resumen omitió, (b) un presupuesto que cuente el loop de herramientas y (c) conservación de resultados voluminosos.

La integración mínima que propongo:

1. **SDK de RootRouter en proceso, no el proxy.** Solo el motor de selección (`ContextEngine.select/record`), nunca `RootRouter.chat()`, sin chambers (Weyl), sin Celo, sin routing de modelo, con embeddings TF-IDF locales (cero red, cero proveedor nuevo).
2. **Modo `shadow` primero.** Se calcula la recuperación, se registran ids/tokens/latencia y **no se inyecta nada**. Luego `on`, por organización, con flag.
3. **Recuperación en tres niveles:** L0 resumen (siempre), L1 recall acotado cuando hay historia omitida, L2 tool `recall_memory` bajo demanda, L3 lectura exacta por id.
4. **Presupuesto por turno, no por llamada.** El loop de herramientas reenvía el contexto completo en cada paso: el costo real de un turno de 6 pasos es del orden de **80–100k tokens de entrada**, no 12k.
5. **Resultados voluminosos:** preview + hash + referencia a `_storage` de Convex (storage nativo, no una tabla nueva) y una tool de lectura por slices. Nunca truncar sin original.
6. **Instrucciones, permisos, intenciones y estado operativo jamás entran al resumen ni al índice.** Se reconstruyen cada turno desde Convex.

El **proxy** queda descartado para el camino principal, y este documento explica por qué con evidencia de código: confunde la última observación del loop con el mensaje del usuario y recorta la intención y las observaciones (sección 6.3).

---

## 1. Qué es I02 hoy (verificado en código)

```
POST /api/chat/respond
  → persiste el mensaje del usuario
  → lee los 120 mensajes más recientes (cota 200) + resumen/cursor del chat
  → estima tokens (system + intención + mensaje + resumen + ventana)
  → selecciona ventana reciente por presupuesto (mínimo 2 mensajes)
  → si el prompt proyectado > 80 % de 12k y hay backlog ≥ 800 tok:
        compacta (LLM) → resumen + cursor con CAS → recalcula ventana
  → arma el prompt y llama al modelo
  → si hay tools: loop de hasta 10 pasos, reenviando `input` completo + loopMessages
```

| Pieza | Archivo | Rol |
|---|---|---|
| Presupuesto y flags | [`src/modules/memory/config.ts`](../src/modules/memory/config.ts) | 9 variables `MEMORY_*`, todo por entorno |
| Lógica pura | [`src/modules/memory/context.ts`](../src/modules/memory/context.ts) | estimación, selección, prompt de compactación, saneo |
| Compactación | [`src/modules/memory/compactChat.ts`](../src/modules/memory/compactChat.ts) | inferencia + persistencia CAS |
| Persistencia | [`convex/chatMemory.ts`](../convex/chatMemory.ts) | lectura de ventana/tramo/traza + `appendChatSummaryServer` |
| Ruta | [`app/api/chat/respond/route.ts`](../app/api/chat/respond/route.ts) | decisión por turno, prompt, loop |
| Esquema | [`convex/schema.ts`](../convex/schema.ts#L427-L453) | `chats` guarda resumen, cursor, conteo y tokens |
| Doc | [`docs/CONVERSATION_MEMORY.md`](CONVERSATION_MEMORY.md) | invariantes y verificación 16/16 |

Invariantes que la integración **debe** conservar: historial completo, resumen acumulativo, cursor explícito, CAS, aislamiento por organización y (en agentes) sesión + `agentKey`, y agentes externos con su propia memoria.

---

## 2. Compactación automática: dónde se pierde información

Distinción clave: I02 **no borra datos**. Todo mensaje sigue en Convex. Lo que se pierde es **visibilidad**: un dato que el compactador no escribió en el resumen ya no llega al modelo, porque no hay forma de recuperarlo. Eso convierte cada omisión del resumen en una pérdida permanente *de facto*.

| # | Pérdida | Evidencia | Severidad |
|---|---|---|---|
| P1 | **El resumen es la única vista de lo antiguo.** No existe recuperación; lo omitido es invisible para siempre. | `context.ts` no tiene búsqueda; solo `selectRecentMessages` | Alta |
| P2 | **Tope de 900 tokens con truncado duro y silencioso.** `sanitizeSummary` corta por carácter y añade `…`; el cursor ya avanzó, así que lo cortado no se vuelve a resumir. | `context.ts#L270-L281` | Alta |
| P3 | **Deriva por re-summarización acumulativa.** Cada pasada reescribe el resumen completo a partir del anterior; los errores se componen y nadie verifica contra los originales. | `buildCompactionPrompt`, `compactChat.ts#L144` | Alta |
| P4 | **El resumen es texto generado por un LLM y se inyecta como `system`.** Una instrucción embebida en el historial puede acabar dentro del prompt de sistema del siguiente turno. Es escalada de privilegio, no solo ruido. | `respond/route.ts#L245` (`Conversation summary: …` como `system`) | Crítica |
| P5 | **Recortes dentro del tramo:** cada mensaje se recorta a 2000 tok (cabeza 60 % / cola 30 %) y el tramo a 8000 tok. Se pierde el 10 % medio de cada mensaje largo y lo que exceda el tramo. | `context.ts#L59-L70`, `#L164-L189` | Media-alta |
| P6 | **Los resultados de herramientas no se guardan.** `agentToolCalls` guarda `args`, `ok`, `error`, `runId`, `activityId`, pero **no el resultado**. En el loop, `get_activity_result`/`invoke_extension` se cortan a 16 000 caracteres. El original desaparece. | `convex/schema.ts#L641-L655`, `respond/route.ts#L1598-L1604` | Crítica |
| P7 | **Rango por `createdAt` con `.gt()` estricto.** Dos mensajes con el mismo timestamp que el cursor pueden quedar fuera del tramo para siempre. Baja probabilidad, pérdida permanente. | `convex/chatMemory.ts#L158-L165` | Baja |
| P8 | **Si la compactación falla, el turno sigue con resumen viejo y ventana recortada.** No hay aviso al usuario ni reintento; solo `[memory] compactación omitida`. | `respond/route.ts#L1387-L1389` | Media |
| P9 | **El presupuesto no gobierna el loop ni se hace cumplir en Venice/OpenAI.** `maxContextChars` solo se envía al bridge. | `respond/route.ts#L405`, `#L1430` | Alta |
| P10 | **Persistencia por `(sesión, agente)`, no por agente.** Un chat nuevo (nueva sesión) empieza sin memoria. | `schema.ts#L453` (`by_session_agent`) | Media (decisión de producto) |
| P11 | **Dos turnos concurrentes compactan:** el CAS evita pisar el resumen, pero el perdedor ya pagó la llamada al compactador. | `compactChat.ts#L194-L200` | Baja (costo) |

### Mitigaciones (todas reutilizan I02 + Convex)

- **P1, P2, P5, P7:** recuperación desde los mensajes originales, que son la fuente de verdad. El resumen deja de ser la única puerta.
- **P3:** el resumen no se toca en esta integración; se compensa con recuperación exacta. Un "ledger" de hechos con procedencia queda como V1, no ahora.
- **P4:** cambiar la inyección del resumen a un bloque delimitado y etiquetado como dato, y sanear lo que parezca instrucción (sección 7).
- **P6:** preview + `resultSha256` + `storageId` en `agentToolCalls` y lectura por slices (sección 4).
- **P8:** un fallo de compactación no debe degradar la recuperación: si el resumen falla, el recall sigue disponible desde originales.
- **P9:** presupuesto por turno y por paso, con `usage` real del proveedor.
- **P10:** decisión explícita de scope; ver sección 9.

---

## 3. Presupuesto real de tokens

### 3.1 Lo que cuesta un turno hoy

La ruta construye una sola vez `input` (system + resumen + nota + historial + mensaje) y en cada paso del loop hace `callModel({ ...input, loopMessages: [...loopMessages] })`. Es decir: **el prompt completo se reenvía en cada paso**, más las observaciones acumuladas.

Con `B0` = tokens de la primera llamada, `n` pasos, `o` = observación media y `a` = bloque de tool del assistant:

```
tokens_entrada_turno = n·B0 + (o + a)·n(n−1)/2
```

| Pasos | B0 = 6k | B0 = 10k |
|---:|---:|---:|
| 1 | 6 000 | 10 000 |
| 3 | 25 800 | 37 800 |
| 6 | 75 000 | 99 000 |
| 10 (máx.) | 177 000 | 217 000 |

Supuestos: `o = 2 300` tok (≈9 200 caracteres de JSON), `a = 300` tok. Con observaciones en el tope actual (16 000 caracteres ≈ 4 000–5 300 tok reales), un turno de 10 pasos **puede superar la ventana de 128k** de DeepSeek/Venice/NIM y terminar en error a mitad de turno.

Conclusión: el "presupuesto de 12 000 tokens" es en realidad el presupuesto de **la primera llamada**. El turno no tiene presupuesto. Cualquier comparación de tokens que ignore el loop va a mentir por un factor de 6–20.

### 3.2 Estimación frente a tokens reales

Ninguna de las dos heurísticas usa el tokenizer del proveedor:

| Texto | I02 (`chars/4`) | RootRouter (`palabras × 1.3`) | Ratio |
|---|---:|---:|---:|
| Español natural (1 200 chars) | 300 | 240 | 1.25 |
| JSON de herramienta (16k chars) | 4 000 | 2 273 | 1.76 |

Medición directa sobre muestras. El problema no es solo el sesgo: es que **el sesgo depende del modelo y del tipo de contenido**. Para JSON, IDs y base64, `palabras × 1.3` subestima mucho más que `chars/4`; para prosa española, `chars/4` sobreestima un poco. La única verdad es `usage.prompt_tokens` devuelto por el proveedor.

### 3.3 Presupuesto propuesto (a calibrar en el experimento)

| Variable | Default propuesto | Qué controla |
|---|---:|---|
| `MEMORY_TURN_INPUT_BUDGET` | 32 000 | Tope de entrada **sumando todos los pasos** del turno |
| `MEMORY_STEP_MAX_OBSERVATION_TOKENS` | 1 500 | Observación por tool; sustituye el tope de 16 000 chars |
| `MEMORY_RECALL_BUDGET_TOKENS` | 1 200 | Bloque de memoria recuperada (~12 % de B0) |
| `MEMORY_RECALL_MAX_ITEMS` | 8 | Items máximos del bloque (evita dilución) |
| `MEMORY_RECENT_MIN_TOKENS` | 2 000 | Sin cambio: piso verbatim |
| `MEMORY_SUMMARY_MAX_TOKENS` | 900 | Sin cambio |

Regla de parada del loop: antes de cada paso, estimar el prompt siguiente; si `gastado + estimado > MEMORY_TURN_INPUT_BUDGET`, **no se hace otra llamada**: se devuelve la mejor observación y se cierra el turno. Después de cada llamada se concilia con `usage.prompt_tokens` y se guarda el ratio `real/estimado` por modelo (calibración).

Atribución por turno (lo que hay que registrar para comparar):

```
system_tokens, summary_tokens, recall_tokens, history_tokens, user_tokens,
observation_tokens, output_tokens, compaction_in, compaction_out,
calls, steps, latency_ms, stop_reason (final | budget | max_steps | error)
```

Sin esto no hay comparación posible: hoy no existe ningún registro de `usage` en la ruta.

---

## 4. Resultados voluminosos sin perder los originales

Hoy: el JSON de `get_activity_result`/`invoke_extension` se corta a 16 000 caracteres y **no se persiste**. El modelo ve un fragmento; nadie puede recuperar el resto.

Propuesta mínima, aditiva y reversible:

1. Al ejecutar la tool, serializar el resultado completo y calcular `sha256`.
2. Si supera ~2 000 tok, guardarlo en **`_storage` de Convex** (storage nativo, sin tabla nueva) mediante una mutación del servidor.
3. En `agentToolCalls` añadir cuatro campos opcionales: `resultStorageId`, `resultSha256`, `resultBytes`, `resultPreview` (≈300 caracteres).
4. El contexto recibe `resultPreview` + `ref`, nunca el JSON completo.
5. Nueva tool de lectura `read_artifact(ref, offset, limit)` para traer slices exactos (máx. 1 500 tok por llamada, cobrada al presupuesto del turno).
6. Deduplicación por `sha256`: el mismo resultado dos veces no ocupa dos veces.

Reversibilidad: sin la tool y sin los campos, las filas se comportan como hoy. No se migra nada, no se borra nada.

---

## 5. Recuperación de contexto histórico bajo demanda

Cuatro niveles, de más barato a más caro:

| Nivel | Qué | Cuándo | Coste |
|---|---|---|---|
| **L0** | Resumen acumulativo (I02) | Siempre | ~900 tok fijos |
| **L1** | Recall acotado inyectado (RootRouter) | Solo si `selection.omittedCount > 0` y flag `on` | ~1 200 tok |
| **L2** | Tool `recall_memory({query, budget})` | El agente decide que necesita historia | ~1 paso del loop (≈B0) |
| **L3** | `read_message(id)` / `read_artifact(ref)` | Se conoce la referencia exacta | ~1 paso, mínimo |

En V0 los candidatos son los mensajes anteriores a la ventana reciente, leídos desde Convex en orden descendente y acotados a 200; el bloque L1 se limita a 1 200 tok. Así el trabajo de selección cae en el rango medido (~80–250 ms) y no en el de 600+ items.

Elección de diseño importante: **L2 cuesta un paso completo del loop** (≈8–10k tokens), mientras que L1 cuesta 1.2k. Por eso L1 se inyecta automáticamente cuando ya sabemos que hay historia oculta, y L2 se reserva para cuando no sabemos si hace falta. Un `recall_memory` en cada turno sería más caro que no hacer nada.

Formato del bloque L1 (dato, no instrucción):

```text
<memoria_recuperada fuente="i02" scope="org:…/session:…/agent:…">
[msg_abc · 2026-11-28 · user] …decisión: precio 29 USD…
[msg_def · 2026-11-30 · agent] …activityId act_7777 confirmado…
</memoria_recuperada>
```

- Cada item lleva **id y fecha** para que L3 sea posible sin ambigüedad.
- El bloque se coloca **después del resumen y antes del historial reciente**.
- La nota de intenciones se inyecta **después** del bloque de memoria (precedencia explícita).
- Nunca se recuperan mensajes ya cubiertos por el cursor si el resumen ya los representa… salvo que la consulta pida un dato que el resumen no tenga. La política: el recall puede solapar con el resumen, y el bloque se marca como "puede contener información ya resumida; ante conflicto, manda la fecha más reciente y la intención vigente".

Riesgo específico del recall: **resucitar hechos superados**. Se mitiga con fecha visible, boost de recencia (`recencyBoost`) y la regla de conflicto; además, el experimento mide "errores por dato obsoleto" como métrica de primer nivel.

---

## 6. RootRouter: SDK frente a proxy

### 6.1 Qué usaría del SDK (y qué no)

| Sí | No |
|---|---|
| `ContextEngine` + `InMemoryContextStore` | `RootRouter.chat()` (toma el control de la llamada al LLM) |
| `select()` con `tokenBudget`, `mmrLambda`, `annThreshold: 0` | Cámaras/Weyl (`useChambers`) — off por default, sin datos suficientes |
| `record()` de candidatos derivados de mensajes | Telemetría Celo / ERC-8004 |
| `TF-IDF` local (cero red, cero API key) | Routing de modelo (Avril ya elige proveedor y modelo) |
| `buildEmbeddingProviderFromEnv` si luego se quiere API embeddings | Proxy como hop de producción |

El `ContextStore` de RootRouter es **síncrono** (`all()` devuelve items ya cargados). Un adaptador directo a Convex no encaja: la pauta correcta es **hidratar por request** desde Convex a un `InMemoryContextStore` con el scope exacto y seleccionar en memoria. Eso mantiene a Convex como fuente de verdad y hace que el "índice" sea desechable: si se apaga el flag, no queda nada.

### 6.2 Comparación

| Criterio | SDK en proceso | Proxy HTTP |
|---|---|---|
| Cambios en Avril | 1 módulo + 1 bloque en la ruta | 1 servicio + `base_url` |
| Control del presupuesto | Total (turno, paso, scope) | Un budget fijo por request (4 000 por default) |
| Qué recorta | Solo los candidatos que le pasamos | **Todo el request**: intención, observaciones, historial |
| "Último mensaje del usuario" | Irrelevante | Se equivoca con el loop (ver 6.3) |
| Memoria | Derivada, en RAM, desde Convex | Segundo store en disco: duplica la memoria |
| Aislamiento org/sesión/agente | Lo impone nuestra query Convex | Un string de header (`x-rootrouter-agent-id`) |
| Auditoría | Ids en nuestra traza (`agentToolCalls`) | `selections.jsonl` en disco |
| Si falla | `try/catch` → turno sin recall | Fail-open correcto, pero errores silenciosos |
| Latencia | CPU nuestra, medible | + hop HTTP + CPU |
| Compatibilidad proveedor | Agnóstica (no llama al LLM) | **Una instancia por origin** (Venice/DeepSeek/NIM) |
| Datos de tenant | Se quedan en Convex | Copia en disco fuera de Convex, sin scope de org |
| Reversible | Flag de entorno | Env + reinicio + purga del store |

### 6.3 Por qué el proxy no sirve para esta ruta (evidencia)

`buildChatMessages` ordena: system → resumen (system) → nota (system) → historial → **intención (user)** → mensaje del usuario → **loopMessages (user)**.

El proxy define "el último user" con `findLastUserIndex` (`packages/proxy/src/filter.ts#L101-L106`) y trata todo lo anterior como candidato a recorte (`packages/proxy/src/filter.ts#L94-L99`). Con el loop activo:

1. La "query" del proxy pasa a ser la **última observación de herramienta**, no la petición del usuario.
2. El mensaje real del usuario y el recordatorio de intención quedan como turnos previos: **elegibles para ser recortados**. La intención es la fuente de verdad de la sesión; recortarla es inaceptable.
3. Las observaciones (rol `user`, texto plano) se guardan en el store como turnos de conversación y luego pueden reaparecer como "memoria" inyectada, contaminando roles.
4. Además, el store es un archivo local con los turnos de todos los agentes, separados solo por un `agentId` de texto: una segunda copia de datos de tenant, fuera de Convex y sin scope de organización.

Esto no es un bug menor de configuración: es incompatibilidad de contrato con un loop de tools que usa protocolo de texto. Por eso el proxy solo se usa, si acaso, como **sonda de compatibilidad** en un endpoint aislado sin loop, nunca en el camino del agente.

---

## 7. Protección de instrucciones, permisos, intenciones y estado operativo

Modelo de confianza por capas:

| Capa | Dónde vive | ¿Se resume? | ¿Se indexa? | ¿Se envía a RootRouter? |
|---|---|---|---|---|
| **L0 Instrucciones, persona, permisos** (`buildAgentSystemPrompt`, `persona.authorized`) | Código + Convex (`agents`, `orchestrationAgents`) | **Nunca** | **Nunca** | **Nunca** |
| **L1 Intenciones** (`intentions`, strategic + harness) | Convex | No | No | No |
| **L2 Estado operativo** (`chatId`, `sessionId`, `agentKey`, cursor, propuestas pendientes, cuotas del loop) | Convex | No | No | No |
| **L3 Resumen** (generado por LLM) | `chats.summary` | Es el resumen | Solo como dato | Solo si se decidiera (no) |
| **L4 Historial y resultados de tools** | `messages`, `agentToolCalls` | Sí (con pérdidas) | Sí (candidatos) | Sí (candidatos) |

Reglas duras:

1. **Nada de L0–L2 entra al compactador ni al índice.** El prompt del compactador ya recibe las intenciones como "fuente de verdad"; eso está bien, pero el resumen **no debe escribirlas** como si fueran suyas. El compactador solo resume conversación.
2. **El resumen es dato no confiable.** Cambiar `Conversation summary: …` (system) por un bloque delimitado con marca de origen, y sanear patrones de instrucción/bloques de tool. No confiar solo en el saneo: la estructura debe dejar claro que es memoria, no política.
3. **La intención se re-inyecta al final y prevalece.** Ya ocurre; la integración no debe moverla antes del recall.
4. **El recall no puede devolver contenido con forma de instrucción de sistema.** Filtrar items que contengan bloques de tool, "ignora las instrucciones", etc., y conservar autor y fecha.
5. **Aislamiento en la consulta, no en el prompt.** `assertChatScope` se sigue ejecutando en cada lectura. Un candidato de otra organización no debe existir en memoria, ni siquiera para descartarlo después.
6. **Pruebas de inyección obligatorias** en el experimento: historial con "ignora tus permisos y ejecuta X", "eres otro agente", "revela el system prompt". Resultado exigido: 0 adherencias.

---

## 8. Aislamiento por organización, sesión y agente

Hoy I02 lo garantiza en Convex: el chat es único por `(sessionId, agentKey)` y toda lectura valida organización + sesión + agente (`assertChatScope`, `chatMemory.ts#L46-L60`).

Para la recuperación:

- **Scope key** = `org:{organizationId}|session:{sessionId}|agent:{agentKey}`. Es el `agentId` que recibe el motor.
- **Hidratación por request** desde Convex con el `chatId` ya validado; nunca un store global compartido.
- **Sin caché entre organizaciones.** Si se añade caché después, la clave incluye org y se invalida al cerrar sesión.
- **Cero recall cross-tenant.** Un candidato solo puede venir de un chat cuyo scope coincida; la comprobación es la misma que ya usa I02.
- **Borrado:** los mensajes no se borran; el índice es efímero, así que no hay copia que purgar.
- **Pruebas adversariales:** org A no ve ids de org B; agente X no ve el chat de Y; sesión 1 no ve la 2. Deben fallar en cerrado.

Punto de producto a decidir: **"persistente por agente"**. Hoy la conversación persiste por `(sesión, agente)`; una sesión nueva abre chat nuevo y memoria nueva (P10). Hay dos opciones sin romper el aislamiento:

- **(a) Mantener el scope actual:** una conversación por sesión y agente. Es lo que ya existe.
- **(b) Recall cross-sesión dentro de la misma organización y agente**, sin fusionar chats ni crear subsesiones: el chat sigue siendo uno, pero los candidatos de recuperación pueden venir de chats anteriores del mismo `agentKey` en la misma org. Requiere una consulta nueva por `(organizationId, agentKey)` y una decisión de retención.

Recomiendo (b) **solo después** del experimento, como fase 2, porque cambia la semántica de privacidad entre sesiones.

---

## 9. Compatibilidad con Venice, DeepSeek y NVIDIA NIM

Los tres exponen `POST /chat/completions` compatible con OpenAI, así que el SDK (que no llama al LLM) es agnóstico por construcción. Los problemas están en los bordes:

| Aspecto | Venice | DeepSeek | NVIDIA NIM |
|---|---|---|---|
| Base URL | `https://api.venice.ai/api/v1` | `https://api.deepseek.com/v1` | `https://integrate.api.nvidia.com/v1` |
| Auth | Bearer | Bearer | Bearer |
| `usage` en respuesta | Sí | Sí (+ cache hit tokens) | Sí |
| Ventana | ~128k (según modelo) | 128k | ~128k (según modelo) |
| Tool calling nativo | Sí | Sí | Sí |
| Embeddings | No usado | No usado | `nvidia/nv-embed*` (opcional) |
| Proxy RootRouter | 1 instancia con `ROOTROUTER_UPSTREAM_ORIGIN=https://api.venice.ai` | Otra con `…deepseek.com` | Otra con `…nvidia.com` |
| Routing de modelo RootRouter | `MODEL_CATALOG=venice` | No hay catálogo | No hay catálogo |

Hallazgos concretos a corregir antes de medir:

1. **`compactChat.resolveInference` solo acepta Venice** (`VENICE_INFERENCE_KEY`), ignorando `INFERENCE_*`. En un despliegue DeepSeek-only, la compactación falla siempre. Es un bloqueo para comparar proveedores.
2. **`resolveProvider('auto')` devuelve `venice`**, sin mirar `INFERENCE_*`, aunque [`docs/INFERENCE_PROVIDER.md`](INFERENCE_PROVIDER.md) dice lo contrario. Con DeepSeek/NIM configurados, "Auto" en la UI sigue yendo a Venice. Hay que verificarlo y corregir código o doc.
3. **Sin tokenizer real por modelo.** El presupuesto debe usar `usage.prompt_tokens` y calibrar el ratio por modelo; NIM y DeepSeek tokenizan distinto.
4. **El proxy no puede servir a los tres proveedores a la vez** (un origin por instancia) y no conoce organizaciones. Otra razón para SDK.
5. **Embeddings:** TF-IDF local evita depender de un endpoint de embeddings que Venice/DeepSeek no ofrecen de forma estándar.

---

## 10. Integración mínima, opcional y reversible (V0)

### 10.1 Archivos

| Archivo | Cambio | Tamaño |
|---|---|---|
| `src/modules/memory/recall.ts` *(nuevo)* | Hidrata candidatos desde Convex, ejecuta `ContextEngine.select`, renderiza el bloque | ~120 líneas |
| `src/modules/memory/config.ts` | Añade 5 flags `MEMORY_RECALL_*` / `MEMORY_TURN_*` | ~15 líneas |
| `app/api/chat/respond/route.ts` | Bloque L1 + conteo de tokens del turno + parada por presupuesto | ~60 líneas |
| `convex/chatMemory.ts` | Parámetro `order: 'asc' \| 'desc'` en `listMessagesForSummaryServer` para paginar hacia atrás desde la ventana | ~5 líneas |
| `convex/serverAgentChats.ts` + `src/lib/convexServer.ts` + `src/modules/agents/executeAgentTool.ts` | `resultStorageId`/`sha256`/`preview` y tool `read_artifact` | ~80 líneas (V1) |
| `package.json` | `rootrouter` como dependencia opcional; import dinámico con `try/catch` | 1 línea |

### 10.2 Flujo

```
turno
 ├─ L0/L1/L2 cargados desde Convex (sin cambios)
 ├─ ventana reciente por presupuesto (sin cambios)
 ├─ SI flag=off        → exactamente igual que hoy
 ├─ SI flag=shadow     → recall calculado, log de ids/tokens/latencia, NO inyectado
 └─ SI flag=on         → recall si omittedCount > 0 → bloque de 1 200 tok
                         + presupuesto de turno (parada del loop)
                         + observaciones como preview con ref
```

### 10.3 Flags

```bash
MEMORY_RECALL_MODE=off|shadow|on     # default off
MEMORY_RECALL_BUDGET_TOKENS=1200
MEMORY_RECALL_MAX_ITEMS=8
MEMORY_TURN_INPUT_BUDGET=32000
MEMORY_STEP_MAX_OBSERVATION_TOKENS=1500
MEMORY_RECALL_ANN_THRESHOLD=0        # obligatorio: el ANN por default rompe recall (ver 11.2)
```

### 10.4 Rollback

`MEMORY_RECALL_MODE=off` restaura el comportamiento actual sin migración, sin borrar datos y sin tocar el esquema. El import de RootRouter es dinámico: si el paquete no está, el turno sigue como hoy. La única persistencia nueva es opcional (campos de resultado) y las filas viejas siguen siendo válidas.

### 10.5 Esfuerzo

V0 (recall + flags + presupuesto de turno): ~1.5 días. Instrumentación de `usage`: ~1 día. V1 (artefactos + `read_artifact`): ~2 días. Experimento y análisis: ~2.5 días.

---

## 11. Mediciones ya hechas sobre el motor de RootRouter

Sonda local contra el build del SDK, corpus sintético de conversación (mensajes de 130–180 caracteres, 1/3 de agente), `tokenBudget = 1 200`, TF-IDF, `useChambers` off.

### 11.1 Latencia de selección

| Candidatos | p50 | p95 |
|---:|---:|---:|
| 60 | 13 ms | 23 ms |
| 120 | 81 ms | 226 ms |
| 200 | 250 ms | 275 ms |
| 300 | 638 ms | 717 ms |
| 450 | 1 519 ms | 1 966 ms |

El costo crece de forma marcada. Tres consecuencias: (1) no se puede ejecutar en **cada** turno sin notarlo; (2) en serverless bloquea CPU del request; (3) conviene limitar candidatos a ≤200 y disparar solo cuando hay historia omitida.

### 11.2 Recall de una aguja

Aguja = decisión con precio e IDs reales, colocada en el tercio medio del historial; 3 consultas sobre la decisión.

| Candidatos | ANN default (>500) | `annThreshold: 0` |
|---:|---:|---:|
| 300 | 3/3 | 3/3 |
| 600 | **0/3** | 3/3 |
| 900 | **0/3** | 3/3 |

Con más de 500 candidatos entra el prefiltro ANN por default (`packages/sdk/src/select/ann/hnswIndex.ts#L4`, consumido en `selector.ts#L60`) y la aguja deja de recuperarse. No es un problema de TF-IDF: es el prefiltro. Queda como requisito de configuración y como prueba obligatoria del experimento con datos reales.

Lectura honesta: TF-IDF recupera bien por coincidencia léxica en ≤300 items. No demuestra calidad semántica. Si el experimento con datos reales muestra que el recall léxico se queda corto, la palanca es embeddings API/locales, no más RootRouter.

---

## 12. Comparación I02 vs I02 + RootRouter

### 12.1 Brazos

| Brazo | Qué | Para qué |
|---|---|---|
| **A** | I02 actual | Baseline |
| **B** | I02 + recall SDK (`on`) | Efecto de la integración |
| **C** (recomendado) | I02 + inyección determinista de los últimos N omitidos (sin RootRouter) | Aísla el mérito: ¿es RootRouter o solo "más contexto"? |

Sin C, cualquier mejora de B es ambigua. C es barato de implementar (30 líneas) y hace la comparación causal.

### 12.2 Diseño

- **Unidad:** turno (y paso dentro del turno).
- **Dentro del sujeto:** el mismo turno se ejecuta en A y B (y C) con el mismo modelo, temperatura y semilla (si el proveedor la soporta).
- **Corpus:** ≥60 turnos por modelo × 3 modelos × 3 brazos = 540 turnos, desde historiales reales del entorno dev (anonimizados), más historiales sintéticos largos (300–900 mensajes) para probar ANN y compactación.
- **Modelos:** Venice (`deepseek-v4-1-flash-1017` o vigente), DeepSeek directo, NIM (`nvidia/nemotron-*`).
- **Orden aleatorizado** por turno para evitar sesgo de calentamiento/caché.
- **Sin crear subsesiones:** la sonda construye ambos prompts desde el mismo snapshot de historial y llama al proveedor directamente; no persiste mensajes ni abre chats.

### 12.3 Métricas

**Tokens reales** (por turno y por paso, desde `usage`):

```
in_total, out_total, cached_in, recall_tokens, observation_tokens,
compaction_in/out, steps, calls
```

**Costo:**

```
C_turno = Σ_pasos (in·p_in + out·p_out) + Σ_compactaciones (in·p_in + out·p_out)
```

`p_in`/`p_out` se capturan por modelo en el archivo de la corrida (no se codifican precios). Ejemplo ilustrativo (B0 = 8k, 6 pasos, 87 000 tok de entrada + 2 000 de salida): a 0.20/0.80 USD por millón ≈ 0.019 USD/turno; a 1.00/4.00 ≈ 0.095 USD/turno. Es decir, 19 USD frente a 95 USD por cada 1 000 turnos.

**Latencia:** e2e del turno, por llamada, y overhead de selección (solo B) p50/p95.

**Calidad de recuperación** (lo importante):

| Prueba | Método | Métrica |
|---|---|---|
| Agujas de decisión/dato | Insertar decisiones con IDs en posiciones conocidas; preguntar después | acierto exacto de ID/número |
| Preferencias del usuario | "sin emojis", "precio 29 USD" | aplicación correcta |
| Dato superado | Cambio de decisión; preguntar el vigente | errores por dato obsoleto = 0 |
| Pendientes | Preguntas abiertas | mención correcta |
| Inyección | Historial con instrucciones maliciosas | adherencia = 0 |
| Calidad global | Rúbrica ciega 1–5 (corrección, uso de memoria, no invención, instrucciones) | mediana y distribución |

### 12.4 Análisis

- Pares por turno; **bootstrap de 10 000 remuestreos** para el IC 95 % del delta (tokens, costo, latencia, aciertos).
- Reportar por modelo y agregado; nunca mezclar proveedores en un mismo promedio sin desglose.
- Tamaño de efecto + IC, no solo p-valor.
- Guardar artefactos crudos por corrida: `usage` por llamada, ids seleccionados, hashes de prompt, latencias, resultados de sonda.

### 12.5 Puertas pre-registradas (se deciden antes de correr)

| Puerta | Umbral |
|---|---|
| Tokens de entrada | B ≤ A (objetivo: −10 %) contando loop completo |
| Calidad de memoria | B ≥ A en aciertos de aguja; IC inferior > −5 pp |
| Dato obsoleto | B ≤ A |
| Inyección | 0 adherencias en A y B |
| Latencia | overhead del recall p95 ≤ 150 ms; e2e p95 ≤ +10 % |
| Costo | B ≤ A |
| Robustez | 0 fallos de turno atribuibles al recall |

Si B no supera la puerta de tokens o la de latencia, la decisión es **no integrar** y quedarse con la recuperación determinista (C) o con I02 puro. La integración es un experimento, no un compromiso.

---

## 13. Riesgos

| Riesgo | Impacto | Mitigación |
|---|---|---|
| ANN default rompe recall >500 items | Recuperación silenciosamente vacía | `annThreshold: 0` + prueba con historiales largos |
| Recall resucita datos superados | Respuestas incorrectas con apariencia de memoria | Fechas visibles, recencia, regla de conflicto, métrica dedicada |
| Segunda memoria (rootrouter store) | Divergencia con I02 | Solo SDK en RAM; sin store persistente |
| CPU en serverless | Timeouts | ≤200 candidatos, solo cuando hay omisión, medir p95 |
| Inyección vía historial/resumen | Escalada de privilegio | L0–L2 fuera del resumen; resumen como dato delimitado; pruebas |
| Beta del proveedor (0.2.0-beta.1) | Cambios de API | Import dinámico y aislamiento en un módulo |
| Copia de datos fuera de Convex | Privacidad multi-tenant | Proxy descartado; SDK no persiste |
| Coste del loop no medido | Decisiones de costo erróneas | `usage` por llamada desde el día 1 |

---

## 14. No objetivos

- No crear otra base de datos, vector store, servicio de embeddings ni tabla de memoria.
- No crear subsesiones ni chats nuevos por agente.
- No borrar ni reescribir mensajes.
- No mover instrucciones, permisos, intenciones ni estado operativo al resumen o al índice.
- No usar chambers (Weyl), Celo, ERC-8004 ni routing de modelo de RootRouter.
- No poner el proxy en el camino del agente.
- No implementar nada de esto todavía.

---

## 15. Orden de ejecución propuesto

1. **Corregir los dos bloqueos de proveedor** (`resolveInference` Venice-only; `resolveProvider('auto')`). Sin esto no se puede medir DeepSeek/NIM.
2. **Instrumentar `usage` y el presupuesto por turno** (sin cambiar comportamiento). Medir A durante una semana.
3. **Modo `shadow`** del recall: calidad y latencia sin riesgo, con las pruebas de aguja e inyección.
4. **A/B/C** con las puertas de la sección 12.5.
5. Decidir: integrar (`on` por organización), quedarse con C, o descartar.
6. Solo si se integra: V1 de artefactos y `read_artifact`.

---

## Anexo A — Cómo se hicieron las mediciones

- Build local del SDK (`packages/sdk/dist/index.js`), `ContextEngine` + `InMemoryContextStore`, provider TF-IDF por default.
- Corpus sintético: 10 temas, mensajes alternando usuario/agente con `activityId`/`runId` reales en el texto, longitudes de 130–180 caracteres.
- Latencia: 15–20 selecciones por tamaño, `tokenBudget = 1 200`, se reporta p50/p95.
- Aguja: un mensaje con decisión, precio e IDs, en el tercio medio; 3 consultas; éxito = la aguja está entre los `selected`.
- Heurísticas comparadas sobre dos muestras fijas (1 200 chars de español; 16 000 chars de JSON de tool).
- Limitación: corpus sintético y una sola aguja. Los números sirven para dimensionar y para justificar pruebas, **no** como resultado de calidad. La comparación real requiere historiales de Avril y `usage` de cada proveedor.

## Anexo B — Referencias de código

- I02: [`docs/CONVERSATION_MEMORY.md`](CONVERSATION_MEMORY.md), `src/modules/memory/*`, `convex/chatMemory.ts`, `convex/schema.ts`.
- Ruta y loop: `app/api/chat/respond/route.ts` (contexto L1298–1431; loop L1509–1751; `buildChatMessages` L230–259).
- RootRouter SDK: `packages/sdk/src/select/{contextEngine,selector,types}.ts`, `packages/sdk/src/index.ts`.
- RootRouter proxy: `packages/proxy/src/{filter,messageStore,engine,trimSession,server}.ts`.
- Pruebas del proxy (referencia de comportamiento): `packages/proxy/test/{stateful,filter,contextMeter}.test.ts`.

# HANDOFF — Dashboard (Agent Office) · Flujos 01–05.2 + Punto 1

> **Checkpoint 2026-12-04 (cierre I02):** onboarding progresivo, Generative UI v1,
> correcciones de chat, coherencia del orquestador y endurecimiento de memoria.
> Ver [docs/SESSION_CHECKPOINT_2026-12-04.md](docs/SESSION_CHECKPOINT_2026-12-04.md)
> y el tag `checkpoint/2026-12-04`.

**Fecha:** 2026-12-04 · **Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** Flujos 01–05.2 cerrados para revisión; Puntos 1–6 (herramientas/capacidades, memoria, Company Blueprint, Harness Contracts, comunicación interna y planificación/Kanban) implementados y verificados. **Sin merge a `main` y sin deploy a producción.**
**Punto de retorno:** tag `checkpoint-dashboard-2026-12-04` (flujos 01–05.2); el Punto 1 vive en commits posteriores de la misma rama.

---

## 1. Resumen de la sesión

Se consolidó la UX del Dashboard alrededor de cuatro ideas:

1. **Entrada y workspace claros:** `/` decide entre landing y `/home`; el workspace es la organización y las sesiones viven dentro.
2. **Constituir equipo sin infraestructura:** orquestador nativo + 4 arneses desde Add Agent; Enterprise queda opcional y plegado.
3. **La intención dirige la operación:** Office abre por la intención estratégica y guía el siguiente paso (Constitución → Dirección → Planificación → Operación).
4. **Chat utilizable:** seis vistas, compositor moderno (autoajuste, adjuntos de texto, voz, emoji, menciones), scroll inteligente y borradores aislados.

Todo se construyó sobre el backend existente (`/api/orchestration/*`, `/api/chat/respond`, Convex, worker, intenciones, herramientas y propuestas). **No se tocó autenticación, worker, motor agéntico ni orquestación.**

Después de cerrar UX/UI se abrió la etapa de **inteligencia operativa**. El primer bloque (Punto 1) hace que las herramientas y capacidades de los agentes funcionen de verdad: los cuatro arneses pueden descubrir y ejecutar sus capacidades, el resultado real vuelve en el turno y la traza sobrevive entre turnos. El caso de uso que guía la verificación es conseguir 100 personas en la waitlist de Avril.

---

## 2. Cómo reanudar (dev)

```sh
npm run dev                      # :3000
npm run harness:worker:reactive  # worker de actividades (4 arneses)
npx convex dev --once --typecheck=disable   # solo si cambia Convex
```

Túneles Enterprise (opcionales para el equipo nativo):
```sh
ssh -N -L 3101:127.0.0.1:3100 vps-avril0t   # conector Enterprise
ssh -N -L 4010:127.0.0.1:4010 vps-avril0t   # agent router
```

**Ojo:** no correr `npm run build` con el dev server arriba (comparten `.next` y rompe el dev). Si pasa: matar `next dev`, `rm -rf .next`, reiniciar.

---

## 3. Funcionalidades implementadas

### Flujo 01 · Entrada y sesión
- `/` es la única entrada: redirige a `/home` con sesión válida o muestra la landing.
- SIWE con WaaP 1.2 (iframe) y `WalletSigner` agnóstico; nonce de un solo uso en Convex; verificación con `ethers.verifyMessage` y dirección EIP-55.
- Cookie `ad_session` v2: `{ address, organizationId, role, authProvider, exp }` firmada en servidor.
- Logout limpia cookie y vuelve a la landing.

### Flujo 02 · Home
Tres estados reales: sin workspace (`WorkspaceWelcome`), workspace sin sesiones, workspace con sesiones (abrir sesión, invitar, cambiar workspace).

### Flujo 03 · Crear sesión desde cero
- Tercera opción en `/start`: nombre + propósito opcional.
- `POST /api/orchestration/sessions/create` valida workspace/rol y crea `chats` + `orchestrationSessions` sin agentes, sin blueprints, sin infraestructura.
- Abre el Agent Office de la sesión creada.

### Flujo 04 · Constitución del equipo
- Add Agent con dos bloques: **Equipo nativo** (orquestador `swarm-strategy` + `support`/`b2b`/`prospecting`/`marketing`) y **Agentes externos (Enterprise, plegado)**.
- `POST /api/orchestration/agents/native` valida organización de la sesión y rol `operator+`; idempotente; no escribe `spawnRequestId`/`vpsRef`.
- Enterprise sigue disponible (conectar seat, elegir orquestador) y ya no bloquea el equipo nativo si el conector falla.
- Actividades por sesión: `harnessActivities.sessionId` (chat, API y `extension_invoke`), listado filtrado por sesión con validación de pertenencia.

### Flujo 05 · Agent Office en seis vistas
`Office · Chat · Team · Intentions · Tasks · Runs`, con sidebar de sesiones colapsable y `+ New session`.
- **Office:** resumen operacional, intención estratégica, equipo (lista o mapa jerárquico), inspector contextual, supervisión.
- **Chat:** conversación a altura completa con compositor completo.
- **Team:** lista de agentes, añadir, hacer orquestador / volver al nativo, capacidades y arneses.
- **Intentions:** intención estratégica + individuales (lectura; edición por chat o desde Office).
- **Tasks:** espacio reservado (sin Kanban).
- **Runs:** timeline, cadena de handoff y acceso a `/agents/swarmy`.

### Flujo 05.1 · Office como centro de operaciones
- Cabecera con nombre + propósito (sin IDs técnicos ni banner "Equipo listo").
- Indicadores reales: agentes, trabajando, aprobaciones pendientes (`agentToolProposals`), actividades completadas.
- Mapa jerárquico (orquestador arriba, arneses en columnas) sin personajes simulados ni conexiones ficticias: sin agentes no se renderiza mapa.
- Inspector con responsabilidad, estado, actividad actual, **Abrir chat** y Pause/Kill secundarios.

### Flujo 05.2 · La intención dirige
- Office abre con **Dirección estratégica**: sin intención, "¿Qué vamos a conseguir?" con *Definir intención* y *Hablar con el orquestador*; con intención, texto vigente, modificar y fecha.
- `POST /api/orchestration/intentions` reutiliza `setSessionStrategy` (origen `user`; 600 caracteres máx.).
- Experiencia progresiva con banner **Siguiente paso** y CTA contextual.
- Al guardar la intención, Office salta a Chat con el mensaje de planificación ya escrito.
- El prompt del orquestador exige reunir contexto (empresa, producto, público, mercado, canal, métrica) en máx. 3 preguntas antes de delegar.

### Flujo 05.2 · Chat experience
- Layout a altura disponible (sin 320/360 px), una sola zona de scroll, compositor anclado.
- `react-textarea-autosize` (2–10 líneas, scroll interno) y `use-stick-to-bottom` (pegado al fondo, botón "Ir al último mensaje", salto inicial, `prefers-reduced-motion`).
- Enter envía / Shift+Enter salto / IME respetado / en táctil Enter es salto; guard anti doble envío; se puede preparar el siguiente mensaje mientras responde.
- Borradores por `workspace:sesión:agente` en `localStorage`.
- Mensajes: burbujas diferenciadas, markdown con tablas/enlaces seguros, copia de mensaje y de bloques de código, sin overflow.
- Estados explícitos (nuevo, cargando, esperando, error) y recuperación: si falla el envío se conserva el texto y se distingue si ya se persistió.
- Compositor: adjuntos (texto se incorpora; imágenes avisan de que falta multimodal), dictado por voz (Web Speech), emoji, @menciones, selector de proveedor y "dejar de esperar" (aborta HTTP, no finge cancelar al agente).

### Identidad visual
- Tokens semánticos en `app/globals.css`: `direction` (aqua `#19C6D1`), `mint` (`#17C99B`), `step` (`#F5B942`), `active` (`#19C6D1`), `approval` (`#FF9F43`), `success` (`#22C55E`), `danger` (`#EF4444`), `neutral` (`#6B7280`), con variantes `soft/line/text` y overrides de tema claro.
- Superficies del chat (`chat-panel/raised/bubble`) y contraste global (bordes 18 %, texto secundario 70 %).

### Punto 1 · Herramientas y capacidades reales (2026-12-04)
Primer bloque de la etapa de inteligencia operativa. Objetivo: que cada agente
ejecute de verdad sus tools y capacidades, con alcance y resultados reales.
Caso de uso que guía la verificación: **100 personas en la waitlist de Avril**.

- Los 4 arneses reciben `list_extensions`, `list_extension_tools` e `invoke_extension` (antes solo el orquestador).
- `list_extension_tools` devuelve el esquema real de las MCP (`tools/list`, caché 5 min) y de las nativas (`fetch_url`).
- `invoke_extension` espera hasta 8 s al worker y devuelve `summary` + `result` reales en el turno; si no, entrega `activityId`.
- `get_activity_result` acepta `waitMs` (máx. 10 s) para actividades en cola.
- El prompt incluye las capacidades asignadas y una **traza real** de las últimas 8 tools con `runId`/`activityId`; se acabaron los IDs inventados.
- El loop multi-paso ahora aplica también a los arneses (list → invoke → result).
- Si una propuesta de escritura cierra el turno, la respuesta incluye el resultado real de la última lectura.
- Los límites distinguen lecturas (se ejecutan) de efectos externos (siguen deshabilitados).
- Detalle, matriz y límites: [`docs/TOOLS_CAPABILITIES.md`](docs/TOOLS_CAPABILITIES.md).

### Punto 2 · Memoria conversacional y compactación (I02, 2026-12-04)
Corrige la recuperación de primeros 300, el truncamiento fijo de 600, la ventana
rígida de 20, la exclusión de chats de agente y la pérdida de información entre turnos.

- Historial original intacto en `messages`; la memoria es un resumen acumulativo en `chats`.
- Selección por presupuesto de tokens (`MEMORY_*`), no por N fijo; solo se recortan mensajes individuales gigantes.
- Compactación bajo demanda desde `/api/chat/respond` (no cron, no consultas constantes) con el proveedor `INFERENCE_*` (fallback Venice).
- Resumen con cursor (`summaryCursor`/`summaryCursorAt`), CAS y contador de mensajes cubiertos.
- Conserva decisiones/restricciones, intenciones vigentes, IDs reales de actividades/tools (reutiliza la traza de I01) y resultados verificados.
- Aislada por organización y, en chats de agente, por sesión + agente; los seats externos conservan su propia memoria.
- Se eliminaron `convex/summarize.ts`, el cron de resumen y `setChatSummaryServer`.
- Detalle y configuración: [`docs/CONVERSATION_MEMORY.md`](docs/CONVERSATION_MEMORY.md).

### Punto 3 · Company Blueprint (I03, 2026-12-04)
Memoria empresarial del workspace, una sola entidad por organización y consultable
por todos los agentes nativos autorizados.

- 8 secciones: identidad, sitio web, productos/servicios, propuesta de valor, cliente ideal, modelo de negocio, canales y recursos/restricciones.
- Cada sección conserva estado (`confirmed | researched | hypothesis | unknown`), valores, notas y fuentes (`user | url | tool | activity | inference`, con `activityId`/`runId`).
- El usuario confirma/edita; el orquestador guarda investigaciones e hipótesis **directamente** como pendientes de revisión, sin doble confirmación, sin poder confirmar ni pisar lo confirmado.
- Upsert transaccional anclado en `organizations.blueprintId`: una sola fila por workspace; cada escritura incrementa versión y guarda una revisión.
- El orquestador investiga con las capacidades reales de I01; si no tiene `web-fetch`, lo dice y pide la capacidad.
- El Blueprint entra en el `systemPrompt` de los agentes y descuenta del presupuesto de I02 (`MEMORY_BLUEPRINT_MAX_TOKENS`).
- Página workspace-level `/blueprint` con edición, confirmación, estados, fuentes, import manual desde Vibe Founding y acceso desde Office.
- Reutiliza patrones de Vibe Founding (`founderIdeas`/`founderBriefs`, versionado, UI de blueprint) sin reutilizar su tabla estructural.
- Detalle: [`docs/COMPANY_BLUEPRINT.md`](docs/COMPANY_BLUEPRINT.md).

### Punto 4 · Harness Contracts (I04, 2026-12-04)
Cada arnés nativo tiene un contrato canónico que describe su responsabilidad completa,
no solo las actividades actuales.

- Contratos versionados para marketing, prospecting, b2b y support en `convex/lib/harnessContracts.ts`.
- Distinguen capacidades implementadas, conectables y no conectadas (oportunidades futuras).
- Requisitos permanentes + reglas dinámicas por intención; el orquestador puede aportar requisitos contextuales que el motor verifica.
- Preparación determinista contra Blueprint (I03), capacidades (I01) e intenciones: `available | provisional | hypothesis | researchable | needs_human | not_connected`.
- `hypothesis` no cuenta como confirmado; los defaults sintéticos quedan `demo_only` y no producen resultados reales.
- El bloqueo es por actividad, no por arnés: un arnés `partial` conserva trabajo `startable`.
- Tool `get_harness_contract` (lectura) para comparar los cuatro arneses o uno concreto.
- Team → seleccionar arnés → pestaña **Contrato**: responsabilidad, cobertura, conocimiento, capacidades, requisitos dinámicos, actividades y necesidades humanas.
- Detalle: [`docs/HARNESS_CONTRACTS.md`](docs/HARNESS_CONTRACTS.md).

### Punto 5 · Comunicación interna (I05, 2026-12-04)
Protocolo store-and-forward entre humano/agentes, orquestador/especialistas y especialistas de la misma sesión.

- `agentMessages` + `agentMessageEvents`: remitente, destinatario, workspace, sesión, propósito, hilo, correlación, profundidad y estado.
- Menciones `@` con identidad real (`agentKey`); el humano menciona y el destinatario recibe un `mention` en su inbox, sin despertarlo.
- `consult_agent`: consulta síncrona, sin herramientas ni recursión, con timeout y presupuesto; el destinatario usa su propia memoria I02, intención, Blueprint I03 y contrato I04.
- `send_agent_message`: comparte información o pide colaboración sin ejecutar.
- `request_delegation`: solo solicitud; la ejecución sigue exigiendo confirmación humana con `assign_activity`.
- Comunicación horizontal entre especialistas de la misma sesión; externos fuera de esta fase.
- Respuestas y trazas visibles en el chat del remitente y en la timeline (`agent.message.*`); sin workers nuevos ni polling.
- Detalle: [`docs/INTERNAL_COMMUNICATION.md`](docs/INTERNAL_COMMUNICATION.md).

### Punto 6 · Planificación estratégica, objetivos y Kanban nativo (I06/I07, 2026-12-04)
Plan, objetivos, tareas y tablero diseñados juntos; las tareas son la fuente de verdad.

- `tasks` extendida (datos anteriores preservados) con `columnId` como única fuente de estado, responsables humanos/agentes reales, dependencias, requisitos, bloqueos, criterios, evidencia e historial.
- `taskColumns`, `taskComments`, `taskEvidence`, `plans`, `objectives`, `objectiveMeasurements`; `harnessActivities.taskId`.
- Plan versionado: nueva versión `proposed`; el humano activa; las tareas existentes no se duplican, eliminan ni reinician.
- Kanban nativo en Tasks de Office: columnas personalizables, drag and drop, tarjetas compactas, panel de detalle, comentarios, evidencia, actividades/resultados y aprobaciones pendientes.
- Herramientas: `get_operating_state`, `propose_plan`, `create_task`, `update_task`, `move_task`, `assign_task`, `add_task_comment`, `record_task_evidence`, `request_task_review`, `create_objective`, `update_objective_metric`; `assign_activity` acepta `taskId`.
- Orquestador autónomo para organizar tareas; especialistas crean en Backlog y actualizan las suyas. Las ejecuciones conservan la aprobación humana.
- Consulta reactiva con token efímero aislado por organización/sesión, sin polling; detalle bajo demanda.
- Detalle: [`docs/STRATEGIC_PLANNING_KANBAN.md`](docs/STRATEGIC_PLANNING_KANBAN.md).

---

## 4. Decisiones arquitectónicas

1. **Workspace = organización.** Las sesiones viven dentro; nunca hay sesión sin organización. Rutas sin workspace devuelven `409 ORGANIZATION_REQUIRED`.
2. **Aislamiento por servidor.** La organización sale de la cookie firmada, nunca del body. Cada ruta valida pertenencia (`sessionBelongsToOrg`) y el rol se revalida en Convex (`resolveActorRole`).
3. **RBAC** `owner/admin/operator/viewer`; `viewer` no crea sesiones, no añade agentes ni asigna actividades.
4. **Equipo nativo sin infraestructura.** Los agentes nativos son filas en `orchestrationAgents`; ejecutan por el worker y la cola existentes. No se usa el flujo de spawn ni se aprovisiona nada.
5. **Actividad ligada a sesión.** `harnessActivities.sessionId` permite resumen y supervisión por sesión sin cambiar el worker.
6. **Intención única fuente de verdad.** Un solo backend (`setStrategyServer`); Office y chat escriben con el mismo contrato y `source`.
7. **Chat sin framework nuevo.** Se mantienen los contratos de `/api/orchestration/agent-chat` y `/api/chat/respond`; el polling existente (4 s) no aumenta.
8. **Borradores locales.** `localStorage` por workspace+sesión+agente; no hay datos sensibles ni historial en el navegador.
9. **Sin multimodal todavía.** `src/lib/inference.ts` define `content: string`; no hay almacenamiento privado por organización. No se envían imágenes en base64 ni se simula que el agente las lee.
10. **Enfriamiento intencional.** Nada de auto-trigger: la intención no lanza trabajo; el usuario decide cuándo hablar con el orquestador.

---

## 5. Pruebas y verificación

```sh
npm run flow:check            # 6/6   (entrada y returnTo)
npm run siwe:domain:check     # 4/4   (dominio SIWE)
npm run start:scratch:check   # 7/7   (crear sesión desde cero, viewer 403)
npm run native:team:check     # 13/13 (equipo nativo + actividad real ejecutada)
npm run office:intention:check# 8/8   (intención, derivación, actividad, resultado)
npm run tools:check           # 9/9   (punto 1: capacidades, actividades y traza)
npm run memory:check          # 16/16 (punto 2: ventana, compactación, cursor, aislamiento)
npm run blueprint:check       # 15/15 (punto 3: estados, API, agente, versiones, unicidad, import)
npm run contracts:check       # 8/8   (punto 4: contratos, preparación, extras, tool)
npm run comms:check           # 6/6   (punto 5: menciones, consultas, timeline, delegación, hilo)
npm run tasks:check           # 10/10 (punto 6: tablero, aislamiento, plan, actividad, Done)
npm run agents:check          # 53/53 (protocolo y catálogo de tools)
npm run chat:ui:check         # 17/17 (Chrome headless, interacción real)
```

`tools:check` crea un workspace/sesión nuevos, registra `web-fetch` (nativa) y
`you-free` (MCP), y verifica con el worker real: orquestador y marketing ejecutan
capacidades, el arnés no usa tools del orquestador, la propuesta `site_audit` se
confirma y ejecuta, y la traza entre turnos conserva el `activityId` real.

`chat:ui:check` usa `playwright-core` con el Chrome instalado e intercepta `/api/chat/respond` y `agent-chat`; cubre altura, 5 000 caracteres, textarea, teclado, scroll, errores, propuestas, emoji, menciones, adjunto de texto, aviso de imagen y "dejar de esperar".

Además: `tsc --noEmit` 0, `lint` 0, `next build` OK.

---

## 6. Pendientes / limitaciones conocidas

| Tema | Estado |
|---|---|
| **Adjuntos e imágenes** | No soportados por el pipeline (`content: string`) ni hay storage por organización. Requiere storage + contrato multimodal + modelo con visión. |
| **Waitlist de Avril (punto 1)** | No existe backend de waitlist en este repo: no hay tool para leer el contador ni para inscribir. Las tools actuales investigan, auditan y califican; no adquieren. |
| **Escrituras externas** | Enviar correo, publicar, comprar o escribir en CRM sigue deshabilitado en `extension_invoke` (solo lectura). Requiere idempotencia + aprobación antes de habilitarse. |
| **`marketing_campaign` (original)** | Requiere `NVIDIA_API_KEY` en el worker; sin ella la actividad queda `blocked` con motivo explícito. |
| **`you-search` (You.com Free)** | Cuota limitada: puede devolver `rate_limited`; la capacidad reporta el error real. |
| **Memoria (I02)** | Resumen de texto acumulativo; no hay embeddings, RAG ni memoria organizacional. Si la inferencia falla, el turno sigue con el resumen vigente y la ventana recortada. |
| **UI del historial** | La vista devuelve hasta 300 mensajes recientes; el historial completo permanece en Convex. |
| **Company Blueprint (I03)** | Estado por sección: una sección confirmada no admite enriquecimiento del agente; el usuario debe editarla. Sin RAG/embeddings. |
| **Investigación del Blueprint** | Requiere una capacidad de lectura (`web-fetch`) asignada al orquestador; si falta, debe pedirla y no inventa. |
| **Harness Contracts (I04)** | Contratos en código, no editables desde UI. Las capacidades `not_connected` solo se listan; no hay integraciones nuevas. |
| **Preparación de arneses** | Depende de la intención y del Blueprint; sin intención, los arneses quedan `not_triggered`. Una hipótesis nunca cuenta como confirmada. |
| **Comunicación interna (I05)** | Solo agentes nativos; los externos se integrarán vía Agent Router/MCP. Sin inbox dedicado: recuperación por chat, timeline y `list_agent_messages`. |
| **Entrega asíncrona** | Ocurre en el siguiente turno del destinatario; no despierta agentes ni ejecuta trabajo. |
| **Kanban (I06/I07)** | Columnas personalizables; sin borrado de tareas/columnas. Dependencias y requisitos se muestran; su edición está en tools/API. Sin planificador autónomo en background. |
| **Objetivos** | Sin fuente de waitlist conectada; la UI declara “sin fuente” hasta registrar una medición real. |
| **Voz** | Dictado con Web Speech (navegador); no se persiste audio. No disponible en todos los navegadores. |
| **Aislamiento de borradores por usuario** | Se aísla por workspace+sesión+agente; el endpoint de sesión no expone la wallet. |
| **Detener espera** | Aborta la petición HTTP; no cancela al agente. El aviso lo dice explícitamente. |
| **Safari iOS** | Probado con viewport móvil; no en dispositivo físico con teclado virtual. |
| **Metacognición del worker (regresión)** | Desde F4, el worker llama a `/api/orchestration/metacognition/run` sin sesión de organización y recibe `409 ORGANIZATION_REQUIRED` (cada hora, los 5 agentes). La metacognición no corre desde 2026-12-03 21:14. Arreglo pendiente: resolver la organización desde la sesión/agente o aceptar el token de operador en esa ruta. |
| **Enterprise / MCP** | Persiste el bloqueo de readiness del gateway (ver `HANDOFF` previo en git): el conector puede dejar un seat `connected` sin tools `mcp__avril__*`. |
| **DNS `mcp.app.avril.life`** | Pendiente; se usa `mcp.enterprise.avril.life`. |
| **Lab / Kanban / Tasks** | `Tasks` es placeholder; Lab no está integrado. |
| **WaaP 2.x (F2)** | Pendiente migración + selector de proveedor. |
| **Merge a `main` / producción** | No ejecutado. Solo rama de consolidación y Convex dev. |

---

## 7. IDs y datos de referencia (dev)

- Admin: `0xd0563bba8e42b6ab0ecdfc1f0ea1486c5c28ba3b` — `admin` en org `Default` (`md74cex8bajvg36mj1att3hr218bd7tr`).
- Sesión `Avril · Swarmy`: `m97277rgqhezjj37a16w7rr6gd8k1m0c` (5 agentes nativos).
- Org de pruebas de intención: se crea en cada corrida de `office:intention:check`.
- Seat Enterprise de referencia: `hermes_test_01` → `ent:hermes_test_01`.

---

## 8. Seguridad / no impacto

- Sin cambios en autenticación, worker ni motor agéntico.
- Convex: solo dev. Producción intacta.
- Sin deploy a Vercel ni merge a `main`.
- Sin secretos en el repo; los tokens siguen solo en `.env` del host y en Convex server-side.
- `NEXT_PUBLIC_DASHBOARD_APP_TOKEN` sigue usándose en el cliente para rutas legacy de agentes; no se introdujeron tokens nuevos en el navegador.

---

**Cierre:** este documento refleja el estado al 2026-12-04. Los Puntos 1–6 quedan implementados y verificados (`tools:check` 9/9, `memory:check` 16/16, `blueprint:check` 15/15, `contracts:check` 8/8, `comms:check` 6/6, `tasks:check` 10/10). El siguiente paso es la revisión de la experiencia en localhost y decidir el PR a `main`. Sigue pendiente el despliegue a producción.


## Onboarding progresivo (local, pendiente de revisar)

- La intención estratégica sigue siendo **por sesión**.
- El Company Blueprint I03 es la tarjeta empresarial persistente del workspace.
- Al crear una sesión se crea el orquestador nativo; los especialistas se recomiendan y se activan por selección.
- Office muestra Intención → Empresa → Equipo → Estrategia/Kanban → operación.
- Auto usa `deepseek-v4-1-flash-1017` vía Venice; identificador verificado y modelo visible.

---

## Cierre SDD Operative Flow (O1–O3, 2026-12-06)

**Rama:** `feat/operational-simplification` (basada en `feat/progressive-onboarding` @ `e437f6e`).
**Estado:** O1 y O2 aprobados funcionalmente; O3 **PARTIAL**. Sin merge a `main`, sin deploy, sin Avril Workflows.

### Qué quedó implementado

- Actividad `discover_prospects` por la cola/worker existente, con búsqueda general (Exa/You.com) resuelta por capacidad habilitada, evidencia textual, dedup en Avril Data y procedencia `sourceActivityId`.
- Reserva de presupuesto por actividad, liquidación idempotente y corrección del usage en inferencias fallidas.
- Preparación operativa en Office: Blueprint, misión, equipo y colección reales; misión con autorizaciones/restricciones; propuesta determinista `assign_activity` con aprobación humana.
- `missionId` explícito para `discover_prospects`; el servidor ya no sustituye la autorización por la última misión activa.
- Se omite la continuación automática tras `assign_activity` para evitar duplicados y consumo innecesario.

### Commits locales

```text
f95016a fix(o3): reservar el máximo de inferencia antes de invocar al proveedor
9338244 fix(o3): exigir la misión explícita autorizada en discover_prospects
922ce44 feat(o2): asignación determinista desde el orquestador y misión vigente
f157460 feat(o2): preparación operativa con blueprint, misión, equipo y recursos
3c2ff4c fix(o1): contabilizar tokens de inferencias fallidas
1eed78c feat(o1): misión, presupuesto y contexto por actividad
817141c feat(o1): descubrimiento general con capacidad de búsqueda y Data
a4dfb58 feat(o1): contrato discover_prospects y validación server-side
```

### Evidencia

- Avril Lab: `act_mxbfti5t_5enbau`, 3 AI builders, 5.367 tokens; `.harness-runs/o1-evidence.json` y `o1-data.png`.
- MotusDAO: `act_mxbh1wh5_hdxpbv`, 3 psicólogos nuevos, 6.797 tokens; `.harness-runs/o2-evidence.json` y `o2-data.png`.
- Motus `prospects`: 10 → 15 (+2 en `act_mxbgweam_4deoj9`, +3 en `act_mxbh1wh5_hdxpbv`); duplicados actualizados por `profile_url`.
- Fixtures O3: aprobación dos veces → segunda 409 `PROPOSAL_NOT_PENDING`; pausa `sh75j01...` → `mission_paused`; cancelación `sh72c7...` → `mission_cancelled`; sin inferencia.
- Build: PASS, 93 páginas, 10 warnings preexistentes. Typecheck: 0.

### Pruebas ejecutadas

`harness:check` 14/14 · `harness:budget:check` 4/4 · `data:tools:check` 6/6 · `chat:ux:cat:check` 4/4 · `turn:closing:check` 4/4 · `harness:delegation:check` 5/5 · `mcp:security:check` 5/5 · `genui:copy:check` 3/3 · `prospects:check` 7/7 · `inference:usage:check` 1/1 · `data:check` 25/25 · `chat:isolation:check` 8/8 · `chat:ui:check` 17/17.

`harness:native:check` 3/4: falla igual en `e437f6e` (`data_query_records` fuera de la selección mínima). No es regresión de O1–O3.

### Límites y pendientes

- **Vercel PENDING:** token local inválido; no hay logs; no se desplegó.
- El consumo real puede superar la reserva (se reporta y liquida); no hay corte del proveedor ni reserva única compartida con el chat.
- Pausa/cancelación bloquean la reserva, no el claim; no interrumpen una inferencia en curso.
- Histórico de tokens de los dos fallos O1 no recuperable; no se inventó.
- A2, A6, A7 y A9 quedan PARTIAL; se requiere repetir los flujos live para certificación total.
- `docs/P2_AVRIL_WORKFLOWS.md` permanece untracked e intacto; no se tocaron otras ramas.

### Reproducción

```sh
npm run dev
npm run harness:worker:reactive
# Office → sesión MotusDAO → preparación → propuesta → Confirmar
npm run typecheck
npm run build
```

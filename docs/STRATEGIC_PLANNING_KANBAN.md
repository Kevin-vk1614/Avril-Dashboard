# I06 + I07 — Planificación estratégica, objetivos y Kanban nativo

**Estado:** implementado en local, pendiente de revisión de experiencia y commit.
**Base:** I01–I05 (`573606f`).
**Principio:** las tareas son la fuente de verdad del trabajo operativo; el Kanban es una proyección de la misma tabla. No existe un sistema paralelo de tarjetas.

```text
Intención → Plan versionado → Objetivo medible → Tarea → Actividad → Resultado/evidencia
                                                └──────── Kanban ────────┘
```

---

## 1. Modelo de datos

### `tasks` (extendida, datos antiguos preservados)

Campos nuevos: `sessionId`, `description`, `columnId`, `assigneeKind`, `assigneeAgentKey`, `assigneeAddress`, `collaborators`, `objectiveId`, `planId`, `labels`, `dependencies`, `requirements`, `blockers`, `acceptanceCriteria`, `communicationRefs`, `createdBy`, `updatedAt`, `archived`.

- `columnId` es la **única fuente de verdad** del estado operativo.
- `status` (`todo`/`in_progress`/`done`) se conserva solo como fallback de filas legacy.
- Las filas antiguas sin `sessionId` no se borran ni se reescriben: se muestran como “tareas anteriores” y se pueden **adoptar** en la sesión.
- Los responsables se validan contra `orchestrationAgents` de la sesión o contra `users` + `memberships` de la organización.

### Nuevas tablas

| Tabla | Rol |
|---|---|
| `taskColumns` | Columnas por sesión; categorías backlog/ready/in_progress/review/done/custom; orden. |
| `taskComments` | Comentarios humanos/agentes con autoría. |
| `taskEvidence` | Evidencia verificable/manual/actividad/URL/mensaje. |
| `taskEvents` | Historial de creación, edición, movimiento, comentario, evidencia, adopción. |
| `plans` | Versiones inmutables del plan; `proposed`/`active`/`superseded`; versión por sesión. |
| `objectives` | Objetivos con métrica, fuente y `measurementStatus`. |
| `objectiveMeasurements` | Historial de mediciones reales. |
| `boardTokens` | Token efímero de lectura reactiva del tablero. |

`harnessActivities` gana `taskId` e índices `by_task` y `by_session_createdAt`. `assign_activity` acepta `taskId`.

---

## 2. Plan y objetivos

- `propose_plan` crea una **versión nueva** en `proposed`; no activa ni ejecuta.
- El humano activa el plan desde Kanban; la versión activa anterior pasa a `superseded`. **Las tareas existentes no se duplican, eliminan ni reinician.**
- Un plan puede incluir objetivos y tareas iniciales; las tareas nacen en Backlog y pueden quedar sin plan/objetivo.
- `create_objective` exige métrica. Si no hay fuente, se declara `sourceKind: none` y `measurementStatus: unavailable`; la UI muestra “Sin fuente”.
- `update_objective_metric` registra `current`, fuente y evidencia; el progreso del objetivo **no** se deriva del número de tareas Done.

---

## 3. Kanban

- Pestaña **Tasks** de Office; reemplaza el placeholder.
- Columnas iniciales: Backlog, Ready, In Progress, Review, Done; se pueden añadir columnas personalizadas.
- Tarjetas compactas estilo Linear/Trello: prioridad, etiquetas, responsable, objetivo, bloqueos, actividades y aprobaciones pendientes.
- Drag and drop actualiza `columnId` y deja `task.moved`; **no ejecuta actividades**.
- Panel de detalle: edición, responsable, prioridad, etiquetas, criterios, bloqueos, dependencias, requisitos I04, actividades/resultados, evidencia, comentarios, historial y aprobaciones.
- Filtros por responsable/búsqueda; vista de tareas antiguas con adopción.
- Un movimiento a Done con criterios exige que todos los criterios estén marcados como cumplidos; un humano puede forzar la transición. Una actividad completada nunca marca Done por sí sola.

---

## 4. Herramientas de agentes

| Tool | Permiso |
|---|---|
| `get_operating_state` | Todos; especialista ve sus tareas + Backlog/Ready sin responsable. |
| `propose_plan` | Orquestador; plan + objetivos + tareas en Backlog. |
| `create_task` | Orquestador cualquiera; especialista solo Backlog y para sí. |
| `update_task` | Orquestador cualquiera; especialista solo propias. |
| `move_task` | Orquestador cualquiera; especialista solo propias. No ejecuta. |
| `assign_task` | Solo orquestador; identidades reales. |
| `add_task_comment` | Orquestador/own. |
| `record_task_evidence` | Orquestador/own. |
| `request_task_review` | Mueve a Review y comenta; no Done. |
| `create_objective` | Solo orquestador. |
| `update_objective_metric` | Solo orquestador. |
| `assign_activity` (extendida) | Propuesta + confirmación humana; `taskId` vincula la ejecución. |

Las operaciones organizativas son directas y auditadas: no requieren aprobación humana. Las **ejecuciones** que la requieran conservan `agentToolProposals` y la confirmación existente.

---

## 5. Consultas reactivas y aislamiento

- `/api/orchestration/tasks/token` emite un token de 30 min ligado a organización + sesión + rol.
- `getBoardServer({token})` valida el token y devuelve únicamente esa sesión.
- `useQuery` de Convex se monta solo con la pestaña Tasks activa; el detalle solo cuando hay tarjeta seleccionada. No hay polling ni suscripciones globales.
- `getTaskDetailServer` rechaza tareas de otra sesión. Verificado en `tasks:check`.

---

## 6. Uso waitlist

El orquestador puede proponer un plan con:

- objetivo “100 personas en la waitlist”, sin fuente conectada;
- tareas de auditoría de landing, mensaje/CTA, distribución y medición;
- responsables Marketing/Prospecting/humanos;
- requisitos y huecos de capacidad I04;
- actividades reales enlazadas por `taskId`;
- evidencia y revisión, sin confundir tareas con registros.

---

## 7. Archivos principales

| Archivo | Rol |
|---|---|
| `convex/tasks.ts` | Tablero, tareas, columnas, planes, objetivos, métricas, tokens. |
| `convex/schema.ts` | Tablas y `taskId` en actividades. |
| `app/api/orchestration/tasks/route.ts` | Mutaciones humanas. |
| `app/api/orchestration/tasks/token/route.ts` | Token reactivo. |
| `src/lib/tasksServer.ts` | Wrappers server-only. |
| `src/components/office/TasksBoard.tsx` | Kanban y panel de detalle. |
| `src/modules/agents/toolCatalog.ts` | Tools de operaciones. |
| `src/modules/agents/executeAgentTool.ts` | Ejecución, permisos y resúmenes. |
| `script/tasks-kanban-check.mjs` | Verificación `tasks:check`. |

---

## 8. Verificación

```text
npm run tasks:check   10/10 ✅
npm run agents:check   57/57 ✅
npx tsc --noEmit       0
npm run lint           0 errores (warnings preexistentes)
```

Cubre: columnas iniciales, token e aislamiento entre sesiones, tarea independiente, responsables reales, columna personalizada, plan versionado sin reiniciar tareas, métrica independiente, actividad completada enlazada sin Done automático, comentarios/evidencia/historial y Done con criterios cumplidos.

También se probó por chat: el orquestador ejecutó `propose_plan` con objetivo y tres tareas; Marketing ejecutó `create_task` y `move_task` sobre su propia tarea.

---

## 9. Límites de esta fase

- Sin edición visual de dependencias/requisitos en el panel (se muestran; se gestionan por tools/API).
- Sin borrado de columnas/tareas; se conserva el historial.
- Sin planificador autónomo en background ni nueva cola.
- Sin medición automática de waitlist: se declara la falta de fuente hasta conectar el contador.
- La adopción de tareas legacy es explícita, no automática.

# SDD — Chat, orquestación y delegaciones (cierre funcional)

- **Fecha:** 2026-12-05
- **Repo:** Avril-Systems/Avril-Dashboard
- **Rama de trabajo:** `feat/progressive-onboarding`
- **Baseline de referencia:** P3.0 + P3.1, último HEAD reportado `527b046`. Verificar HEAD real antes de implementar; no resetear cambios posteriores.
- **Estado:** implementado y certificado en dev por S0–S4; pendiente de aceptación humana final. Sin merge a main ni despliegue.

## 1. Objetivo

Cerrar el flujo operativo real de Swarmy, no diseñar otro sistema:

> El usuario habla con el orquestador, éste comprende el objetivo y delega el trabajo al especialista adecuado. El especialista ejecuta con su propio contexto, herramientas y presupuesto, persiste resultados cuando corresponde y devuelve evidencia. El orquestador recupera el resultado, continúa si queda trabajo autorizado y se detiene al cumplir el objetivo o alcanzar un límite/bloqueo.

El usuario debe poder conversar directamente con cada agente, supervisar el progreso, intervenir o pausar/reanudar una misión usando los mecanismos existentes, sin que el trabajo autónomo contamine su conversación. Las conversaciones humanas y las ejecuciones deben ser observables y diferenciables.

El caso que motiva el cierre: una misión de 10 prospectos obtuvo 7 autónomamente y requirió intervención manual para 3; el historial de otras delegaciones contaminó el contexto del especialista. No resolverlo aumentando arbitrariamente los límites de tokens ni agregando nuevos prompts cada vez.

## 2. Baseline y límites

Preservar la arquitectura existente: Agent Office, chat, Agent Harness, `delegate_to_agent`, `get_delegation_result`, `cancel_delegation`, `agentDelegations`, `agentMissions`, `agentMissionUsage`, checkpoints, `harnessActivities`, worker reactivo, cuatro especialistas (support, b2b, prospecting, marketing), Blueprint, memoria/compactación, intenciones, Kanban, comunicación interna y Avril Data.

La persistencia actual de `chats` distingue architect/agent y usa un índice por sesión y agente. `agentDelegations` ya tiene `childChatId`, capsule, missionId, presupuesto, activityId, runId y checkpointId. Aprovechar ese contrato y los mecanismos existentes; no crear otro runtime, worker, cola, sistema de planificación o almacenamiento paralelo.

**Fuera de alcance:** recurrencia/event-driven, multi-hop, nuevos especialistas, nuevos workflows de negocio, CRM nuevo, cambios de proveedores/RootRouter, integrations MCP externas/Hermes, rediseño de onboarding/Office, cambios al Lab, compra de infraestructura, merge a main o despliegue de producción. Un fallo de MCP externo o falta de una integración no debe bloquear pruebas del flujo nativo cuando no sea una dependencia real del caso. No fingir ejecución real con mocks.

## 3. Contrato funcional e invariantes

- **Chat humano:** identidad de organización + sesión + agente + conversación; mensajes, resumen y cursor de compactación propios. Abrir/reanudar el chat no inicia una delegación automáticamente. Conservar historial previo; no mezclar los mensajes operativos del hijo con el chat humano ni usarlo como transcript del run.
- **Memoria persistente:** Blueprint/contexto autorizado de organización, identidad, intención, conocimiento y memoria pertinente del agente siguen disponibles. No borrar aprendizaje ni datos existentes para lograr aislamiento. Una observación operativa no asciende a memoria compartida por accidente.
- **Contexto operativo:** identidad estable de delegación + organización/sesión/agente + cápsula: objetivo concreto, criterios de éxito, entradas/referencias explícitas, permisos/restricciones, misión/presupuesto, mensajes operativos, tool calls y checkpoints de ESA ejecución. Dos delegaciones al mismo agente conservan contextos independientes. Reanudar la misma delegación recupera su propio contexto, no inicia otro trabajo.
- **Orquestador:** coordina y valida resultados; delega el trabajo especializado en lugar de realizarlo él mismo silenciosamente. Una asignación, mensaje de inbox o texto afirmando que delegó no equivale a ejecución. La ejecución existe cuando se crea y procesa la delegación real. El padre no sintetiza un resultado inexistente.
- **Autonomía acotada:** la misión autorizada gobierna objetivos y presupuesto entre turnos; conservar límite por turno, herramientas permitidas y reserva para síntesis. No permitir que el modelo autorice o expanda su propio presupuesto, cambie permisos, apruebe acciones externas o cree delegaciones de segundo salto. Una delegación necesita presupuesto efectivamente autorizado (misión o mecanismo de autorización explícito ya existente). No inventar presupuestos implícitos.
- **Resultados:** distinguir conversación, información reportada, resultado verificable, bloqueo y error. El estado terminal y la evidencia del worker deben ser coherentes con lo que muestra el chat/Office. No declarar completada una misión si no cumple criterios verificables; aceptar finalización parcial explícita si está bloqueada, sin ocultarla.
- **Durabilidad:** entrega lógica única por idempotency key; claim/lease existentes, reanudación y settlement idempotentes, sin repetir escrituras completadas. Si un side effect externo no tiene garantía de idempotencia, reconciliar antes de reintentar o marcar bloqueo; no prometer exactly-once universal. Mantener aislamiento de organización/sesión y RBAC en servidor.
- **Intervención:** respetar pausa/cancelación y aprobación existente. No iniciar nuevos trabajos de misión pausada/cancelada/agotada; no reanimar terminales por mensajes tardíos. Reanudar sólo trabajo pendiente autorizado; explicar qué ocurrirá con operaciones ya iniciadas.

## 4. Slices (secuenciales, sin aprobación humana intermedia)

### S0 — Preflight y baseline

1. Leer AGENTS.md y convex/_generated/ai/guidelines.md antes de tocar Convex; leer SDDs/hand-offs P3.0/P3.1 y código vigente.
2. Verificar rama, HEAD, remote, estado limpio, entorno dev/test y configuración actual. No sobrescribir trabajo local ajeno ni asumir que el HEAD reportado es el actual.
3. Mapear ruta real chat → orquestador → delegación → worker → hijo → resultado/retorno → misión; reproducir o construir test de regresión de contaminación sin afectar datos reales.
4. Ejecutar checks base relevantes y registrar resultados/fallos preexistentes. Identificar dependencias y comandos reales. No hacer una auditoría de arquitectura completa.

**Gate:** baseline y causa raíz documentados; test reproduce el fallo de aislamiento o demuestra que ya fue resuelto. Ningún cambio de producción. Si ya hay código equivalente, verificarlo en vez de duplicarlo.

### S1 — P3.2: aislamiento de conversación y run

- Separar búsqueda/creación de chat humano de contexto operativo; el worker resuelve el contexto por delegationId, no por el chat humano del binomio sessionId+agentKey.
- Reutilizar `childChatId` y almacenamiento/checkpoints existentes si es suficiente; si requiere cambio de schema, hacerlo mínimo, aditivo, retrocompatible y documentado. Los chats operativos no aparecen como conversaciones humanas.
- Construir contexto inicial limpio con capsule, memoria relevante permitida y herramientas del especialista. Aislar compaction, mensajes, tool calls y checkpoints. La reanudación del mismo ID conserva progreso.
- No reinterpretar chats históricos ambiguos como nuevos runs ni borrar información.

**Gate:** tests con dos delegaciones sucesivas al mismo especialista (A/B, objetivos incompatibles); B no recibe mensajes/resultados/checkpoints de A salvo referencia autorizada explícita; reanudar A no lee B; chat humano original intacto; contexto persistente permitido disponible. Prueba negativa de acceso cruzado entre organizaciones/sesiones, y de filtrado de chats operativos.

### S2 — P3.2: integridad de ejecución, presupuesto y cierre

- Verificar que el padre llama la delegación real, el worker reclama la actividad correspondiente y el hijo usa su propio contexto. No sustituir el worker ni implementar un segundo camino de ejecución.
- Cerrar huecos de reserva/settlement de misión y presupuesto de hijo; contabilizar consumo real una vez, también en fallos/cancelaciones, usando contratos existentes.
- Asegurar que repetición de request, claim concurrente, recuperación tras interrupción y reanudación no crean otro trabajo lógico ni duplican escrituras; padre notificado/reanudado de forma idempotente.
- El resultado debe estar persistido y recuperable por ID; vincular delegación, actividad, run, checkpoint, referencias de Data (si aplica), consumo y estado. Respetar terminales y motivos de bloqueo.

**Gate:** un pedido → una delegación → una actividad lógica → un resultado recuperable → un cierre coherente. Tests positivos, rechazo sin autorización/presupuesto, agotamiento, pausa/reanudación, cancelación, error, redelivery/lease y settlement sin duplicados. No ejecutar acciones externas irreversibles en tests.

### S3 — P3.3: coordinación y chat observable

- Ajustar routing/tool selection/instrucciones del orquestador sólo donde haga falta: delega por capacidad; conserva objetivo y criterio de éxito; espera estado durable sin polling/inferencia infinita; interpreta evidencia del hijo, delega otro trabajo de un salto si el objetivo autorizado lo necesita, y termina o pide intervención si existe bloqueo real.
- Mantener conversación directa con cada especialista; los resultados operativos se consultan explícitamente y no se vuelcan como historial humano.
- Hacer visibles en las superficies EXISTENTES de chat/Office las transiciones relevantes (en cola, ejecutando, resultado, fallo, bloqueo/cancelación) y referencias recuperables. No añadir pantallas nuevas. Mostrar progreso verificable, no etiquetas cosméticas que simulan ejecución. Permitir control de misión conforme al contrato existente.
- Mantener las aprobaciones, intenciones, tareas y datos asociados; no autoaprobar escrituras externas.

**Gate:** prueba de conversación normal sin actividad falsa; orden especialista sí despierta al hijo; devolución al padre y respuesta basada en resultado; segundo trabajo autorizado si queda criterio pendiente y stop cuando se cumple; bloqueo honesto si falta permiso o presupuesto. Verificar supervisión y ausencia de contaminación con interacción humana durante el run.

### S4 — Certificación integral y entrega

En dev/test y usando worker real, probar:
1. Usuario inicia misión de prospecting con tres registros de prueba, criterios claros y presupuesto autorizado (primero con 3, no ampliar alcance si no es necesario).
2. Orquestador selecciona prospecting; especialista ejecuta sin intervención manual, consulta deduplicación en Avril Data, guarda resultados autorizados en colección/organización de prueba y devuelve referencias.
3. Verificar 3 resultados únicos válidos, cero duplicados en Data, trazas coherentes, actividad/delegación completadas y misión cumplida. Si el servicio real necesario no está disponible, reportar bloqueo y no fabricar prospectos ni contar resultados simulados como éxito.
4. Ejecutar una segunda delegación independiente; verificar aislamiento y consistencia del aprendizaje persistente. Verificar recuperación/redelivery sin duplicados.
5. Smoke de selección y ejecución representativa de support, b2b y marketing con acciones seguras, sin publicar, enviar correos/mensajes a terceros, gastar créditos innecesariamente o modificar información real. Verificar que los cuatro agentes permanecen registrados y operativos. No exigir cuatro VPS.
6. Verificar UI desde perspectiva operador: chat del orquestador, chat del especialista, estados/resultados, controles existentes y vínculo a Data. Guardar evidencia reproducible (IDs sanitizados, logs, capturas cuando proceda).
7. Regresiones relevantes de permisos, memoria, herramientas, misiones, checkpoints, worker, data, extensiones y UI; typecheck y build finales.

**Gate final:** flujo certificado con evidencia real de punta a punta, sin intervención manual para completar los tres prospectos, sin contaminación, duplicados, falsas finalizaciones ni regresiones. Entregar instrucciones mínimas de prueba manual para Gerry, no entregar nuevo trabajo de arquitectura.

## 5. Protocolo de ejecución autónoma (obligatorio)

Este archivo es el plan de trabajo para un agente de código. Ejecutar S0 → S1 → S2 → S3 → S4 en la rama indicada; no esperar un nuevo prompt ni aprobación de Gerry entre slices normales.

En CADA slice:

1. Leer objetivo/gate y revisar cambios del slice anterior.
2. Implementar el delta mínimo y agregar tests de regresión que realmente fallen con el defecto correspondiente.
3. Ejecutar pruebas enfocadas y regresiones impactadas. Corregir fallos introducidos antes de continuar; no desactivar asserts, saltar typecheck para esconder errores propios ni alterar tests para aceptar comportamiento incorrecto.
4. **Parada técnica:** inspeccionar diff, resultados, invariantes y criterios. Si PASS, actualizar este SDD (tabla de progreso) y documentación operativa pertinente, registrar comandos y evidencia reproducible; commit atómico con prefijo `sdd(chat): S<n> ...` y push a `origin/feat/progressive-onboarding`.
5. Confirmar push y avanzar automáticamente. Si hay un bloqueo real que no puede solucionarse dentro del alcance, parar, conservar cambios seguros, documentar causa, evidencia, último commit verde y decisión mínima requerida. No marcar PASS sin evidencia ni continuar un slice dependiente.

No requerir aprobación humana para decisiones reversibles dentro del SDD. Sí detenerse ante cambio de arquitectura/alcance, credenciales faltantes imprescindibles, gasto no autorizado, riesgo de datos reales, cambios incompatibles, conflicto de trabajo ajeno o necesidad de producción. No hacer merge, force push, reset destructivo, despliegue de producción, cambio de VPS ni de secretos. No volcar env vars/tokens/PII a docs, logs o commits.

### Checks de referencia (confirmar package.json y entorno)

`npm run agents:check`, `npm run harness:delegation:check`, `npm run harness:native:check`, `npm run harness:budget:check`, `npm run harness:checkpoint:check`, `npm run harness:check`, `npm run worker:reactive:check`, `npm run memory:check`, `npm run memory:hardening:check`, `npm run orchestrator:check`, `npm run tools:check`, `npm run extensions:check`, `npm run comms:check`, `npm run tasks:check`, `npm run data:tools:check`, `npm run data:check`, `npm run data:chat:check`, `npm run chat:ui:check`, `npm run data:ui:check`, `npm run org:check`, `npm run typecheck`, `npm run build`. Seleccionar según impacto por slice; ejecutar regresiones acumuladas y E2E al cierre, añadiendo checks necesarios para las nuevas garantías. Distinguir pruebas unitarias, integración simulada y E2E real; no reportar unas como otras. Ejecutar checks live sólo en entorno autorizado de desarrollo, con presupuesto acotado y datos de prueba.

## 6. Registro de progreso (actualizar después de cada gate)

| Slice | Estado | Evidencia / pruebas | Commit |
|---|---|---|---|
| S0 | PASS | baseline + test de aislamiento en rojo (6 msgs operativos en chat humano) · `docs/S0_BASELINE_CHAT_ORCHESTRATION.md` | (este commit) |
| S1 | PASS | `chat:isolation:check` 8/8 · `harness:delegation:check` 5/5 · `docs/P3_2_RUN_ISOLATION.md` | (este commit) |
| S2 | PASS | `delegation:integrity:check` 9/9 · `delegation:live:check` OK (5.146 tok/8.000) · `docs/P3_2_EXECUTION_INTEGRITY.md` | (este commit) |
| S3 | PASS | `orchestrator:delegation:check` S3 OK · `orchestrator:check` 12/12 · `docs/P3_3_COORDINATION.md` | (este commit) |
| S4 | PASS | `s4:certify` S4 OK · 3 únicos/0 duplicados · UI+transcript · `docs/S4_CERTIFICATION.md` | (este commit) |

## 7. Handoff final

Una vez concluido: reportar rama y HEAD, commits de los slices, cambios breves, matriz PASS/FAIL/BLOCKED con evidencia, comandos para iniciar el entorno local y worker, prueba manual de máximo cinco pasos (misión, delegación real, resultado, Data, cierre), limitaciones pendientes y confirmación de que no se tocó producción. Gerry valida el producto completo al final; no se requiere su intervención en cada slice.

No ampliar el roadmap al terminar. El criterio de éxito es que el sistema actual funcione consistentemente como un equipo de agentes, no el número de archivos o nuevas funcionalidades.

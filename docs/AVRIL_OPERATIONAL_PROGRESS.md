# Avril — Progreso de consolidación operativa

**SDD:** `docs/SDD_AVRIL_OPERATIONAL_CONSOLIDATION.md`
**Rama:** `feat/operational-simplification`
**Baseline inicial:** `f009006` (SDD recuperado de `origin` en `cdd89ac`)
**Última actualización:** 2026-12-07 · S1–S4 implementados, validación integral pendiente

> Registro breve de implementación. No es una transcripción del chat. La
> validación integral sigue pendiente de revisión humana del flujo en localhost.

## Estado por slice

| Slice | Estado | Commit | Checks focalizados |
|---|---|---|---|
| S1 — Estado de sesión, consultas y atribución | Implementado · checks focalizados OK | `d0dd759` | `node --test script/operational-consolidation-check.mjs` (10/10), parse check de archivos tocados, `git diff --check` |
| S2 — Team limpio y operación directa | Implementado · checks focalizados OK | `838fef1` | `node --test script/operational-consolidation-check.mjs` (16/16), parse check de archivos tocados, `git diff --check` |
| S3 — Runs y trazabilidad real | Implementado · checks focalizados OK | `e0b0e46` | `node --test script/operational-consolidation-check.mjs` (19/19), parse check de archivos tocados, `git diff --check` |
| S4 — Misiones, presupuesto y artefactos | Implementado · checks focalizados OK | `540fe38` | `node --test script/operational-consolidation-check.mjs` (27/27), parse check de archivos tocados, `git diff --check` |

## S4 — Misiones, presupuesto y artefactos

**Implementado**

- `getLatestAgentMissionServer` + `getLatestAgentMission`: una continuación
  vinculada ve la última misión aunque esté exhausted/paused/cancelled.
- `missionGuard` decide antes de proveedor/worker: misión no activa, sin saldo
  o inexistente bloquea con mensaje que apunta a **Office (Misiones)** y no
  crea/amplía nada. Conversación y delegación con reserva propia conservan su
  camino.
- Continuaciones tras aprobación sólo se consideran vinculadas a misión cuando
  la acción confirmada es operativa (`assign_activity`, `propose_mission`,
  `delegate_to_agent`, `invoke_extension`).
- `assignHarnessActivity` valida la misión antes de encolar; `reserveAgentMission…`
  usa la misma regla pura `decideMissionReservation` (consumo + reservas vivas),
  sin doble reserva en carreras serializadas por Convex.
- El texto de bloqueo dice Office (Misiones), no Team.
- `resolveCheckpointArtifactRef`: sólo anuncia artefacto cuando hay
  `agentToolCallId` + `artifactRef`; un storageId antiguo no se presenta como
  referencia válida de `read_artifact`.
- `artifactReferenceIssue` centraliza el aislamiento chat/sesión/agente y la
  ausencia de storage; `getToolArtifactRefServer` la aplica.
- `isDuplicateToolSignature`/`toolCallSignature` conservan el guard de tools
  repetidas sin reejecutar; un error de `read_artifact` sigue siendo tratable.

**Pruebas ejecutadas**

- `node --test script/operational-consolidation-check.mjs` → 27/27 PASS
  (S1 10 + S2 6 + S3 3 + S4 8: bloqueo por estado/saldo, mensaje Office,
  lookup explícito/última/activa, reservas concurrentes, pausada sin reserva,
  aislamiento de artefacto, checkpoint legacy y guard de duplicados).
- Parse/syntax check con `typescript.transpileModule` → OK.
- `git diff --check` → OK.

**Pendientes / notas**

- `getLatestAgentMissionServer` es una función Convex nueva: para probar en
  localhost hay que sincronizar el deployment dev (`npx convex dev`) o el
  backend responderá que la función no existe.
- No se ejecutó typecheck global, build, suite completa, E2E ni ninguna
  inferencia con gasto real.
- Queda pendiente la revisión humana del flujo Office → Team → Tasks → Data →
  Runs y, sólo después de su aprobación, la validación integral de §5.2.

## S3 — Runs y trazabilidad real

**Implementado**

- `RunsOverview` ya no pide `includeResult=true` para 50 actividades: la lista
  usa resumen público y el JSON/resultado completo se carga al abrir la fila.
- Ruta `GET /api/orchestration/harness/runs/events?sessionId=&runId=` valida
  organización → sesión → actividad del run antes de devolver eventos. Mezcla
  eventos reales del worker (`orchestratorEvents`) y de la traza de sesión
  (`orchestrationEvents`) por `runId`/`activityId` persistidos, deduplica por
  `_id` y conserva el orden cronológico. No usa coincidencia textual.
- El detalle muestra autor, ejecutor, carril, runId, worker/intento, enlace a la
  consola técnica y conteo de eventos por fuente. El JSON truncado se avisa
  explícitamente; el resultado ausente se distingue de un error de lectura.
- Paginación con `before` y botón “Cargar runs anteriores”; error de lectura se
  muestra como error, no como lista vacía. Fallback de agente legacy se marca
  como “sin agente atribuible” en vez de inventar identidad.
- Delegaciones y `HarnessPanel` viven en Runs; el timeline de sesión y la cadena
  de handoff se conservan.

**Pruebas ejecutadas**

- `node --test script/operational-consolidation-check.mjs` → 19/19 PASS
  (S1 10 + S2 6 + S3 3: aislamiento/mezcla por runId y activityId, dedupe y
  orden, paginación de actividades).
- Parse/syntax check con `typescript.transpileModule` → OK.
- `git diff --check` → OK.

**Pendientes / notas**

- La prueba con datos legacy reales y eventos ausentes queda para la validación
  integral; los fixtures cubren ambos caminos en la lógica pura.
- No se ejecutó typecheck global, build ni suites completas.

## S2 — Team limpio y operación directa

**Implementado**

- Navegación superior restaurada: Office / Team / Tasks / Data / Runs. El
  tablero Tasks vuelve a ser una pestaña independiente y ya no se duplica
  debajo del organigrama.
- `TeamActivityPreflight`: el botón **Iniciar** de una actividad concreta abre
  el formulario de esa actividad para ese agente dentro de Team. Precarga la
  URL del Blueprint cuando está confirmada, muestra requisitos faltantes
  concretos, exige misión existente cuando el catálogo la requiere y no crea
  nada al cancelar.
- Confirmación con POST real y `agentKey`; el servidor valida pertenencia y
  arnés. El doble clic queda bloqueado con un ref además del estado de React.
- El chat por agente conserva borradores e historial; contraer/ampliar ya no
  desmonta el hilo. Un cambio de agente/sesión aborta e invalida la respuesta
  en vuelo (helper `shouldApplyChatResponse`).
- El contexto de revisión queda ligado al agente destinatario: una revisión
  preparada para Avril no se envía como conversación al especialista B.
- Delegaciones y diagnóstico HarnessPanel se movieron a Runs; el cambio de
  coordinador quedó en Office avanzado. Team conserva el inspector de
  capacidades/extensiones del agente.
- Resultados y actividades usan nombres humanos del catálogo, no claves
  internas.
- Finalizar el wizard sin actividad es explícito: no crea una ejecución.

**Pruebas ejecutadas**

- `node --test script/operational-consolidation-check.mjs` → 16/16 PASS
  (10 de S1 + 6 de S2: prefill, URL obligatoria, confirmación bloqueada,
  requisito de misión, defaults y aislamiento de respuesta de chat).
- Parse/syntax check con `typescript.transpileModule` sobre los archivos
  tocados → OK.
- `git diff --check` → OK.

**Pendientes / notas**

- La comprobación visual de escritorio y pantalla estrecha queda para la
  revisión humana del flujo en localhost.
- No se ejecutó build, suite completa ni typecheck global.

## S1 — Estado de sesión, consultas y atribución

**Implementado**

- `listHarnessActivities` aplica organización/sesión/arnés/estado/agente y
  `before` en la consulta (`filter`) antes de `take`; la rama con `sessionId`
  usa el índice `by_session_createdAt`. No hay `take` seguido de filtro.
- Validación servidor de que la sesión pertenece a la organización antes de
  leer; se conserva el alcance autorizado de la consola S00 sin organización.
- Regla única de atribución en `src/lib/activityAttribution.ts`: `agentKey`
  persistido primero; fallback por carril sólo con un agente inequívoco y
  marcado; `createdBy` nunca se usa como ejecutor. Carril y autor se muestran
  por separado.
- Las nuevas asignaciones aceptan `agentKey`; el servidor valida que el agente
  pertenezca a la sesión y que su arnés coincida con el carril. Las
  asignaciones manuales por arnés siguen funcionando sin `agentKey`.
- Team y el organigrama comparten una sola lectura de actividades por sesión
  (`useSessionActivities`), sin `includeResult`; se descartan respuestas de la
  sesión anterior y no se sondea con la pestaña oculta.
- La membresía del agente ya no se infiere del estado de su última ejecución:
  un agente completado/error sigue visible. El trabajo actual sale de
  `queued`/`running`; el último resultado se etiqueta aparte.
- Runs muestra ejecutor verificable, carril y autor solicitante por separado.

**Pruebas ejecutadas**

- `node --test script/operational-consolidation-check.mjs` → 10/10 PASS:
  dos sesiones intercaladas con volumen ajeno, aislamiento cross-org, scope
  antes del límite, paginación `before`, atribución explícita, arnés ambiguo,
  fallback por carril, agente genérico, estado actual vs. completado y nombres
  humanos.
- Parse/syntax check con `typescript.transpileModule` sobre los 10 archivos
  TS/TSX tocados → OK.
- `git diff --check` → OK.

**Pendientes / notas**

- No se ejecutó typecheck global, build ni suites completas (protocolo §5.1).
- La validación de índices contra un deployment dev queda para la validación
  integral; no se hizo push ni migración.
- `docs/P2_AVRIL_WORKFLOWS.md` permanece sin trackear y fuera de los commits.

## Ajustes de cierre

- `1564008` — tipado del arnés del agente en el preflight de Team.
- `fffa6a8` — coordinador configurado visible en el organigrama; resultado
  completo de Team cargado bajo demanda; un agente en error no inicia
  actividades nuevas, sin ocultarlo del equipo.

## Release Alpha — preparación de producción

Se añadió `docs/RELEASE_ALPHA_READINESS.md` con el estado de correcciones,
evidencia de validación, inventario de producción, respaldo, despliegue
coordinado y rollback. El reporte queda **NO-GO condicionado** por el triage de
dos suites live y la confirmación de configuración de producción/worker.

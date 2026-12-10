# P3.2 — Integridad de ejecución, presupuesto y cierre

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** S2 del `docs/SDD_CHAT_ORCHESTRATION.md`
- **Estado:** implementado y verificado en dev. Sin merge a main, sin producción.

## 1. Problema

S1 aisló el contexto, pero el cierre seguía siendo optimista:

- el worker marcaba `agent_delegate_turn` como `completed` al **lanzar** el proceso, no al terminar el run;
- un segundo runner podía volver a ejecutar la misma delegación;
- un cierre tardío podía reescribir un estado terminal;
- el presupuesto del hijo sólo acotaba la **entrada** estimada; la salida real no se comparaba con la reserva;
- un fallo de `spawn` dejaba la delegación en cola con la reserva tomada;
- no había reconciliación de un run cuyo proceso muere.

## 2. Cambios

### 2.1 Actividad ligada al run real

- `script/harness-activity-adapters.mjs`: el adapter espera el evento `spawn`, devuelve
  `deferredActivity: true` y, si el spawn falla, falla la delegación y liquida la
  reserva antes de propagar el error.
- `script/harness-worker.mjs`: si la actividad es diferida, **no** la cierra; el
  worker queda libre para atender las actividades MCP del hijo.
- `convex/serverOrchestration.ts`: al reclamar `agent_delegate_turn` el lease se
  extiende a 30 min (el runner tiene `maxDuration = 600 s`).
- `convex/agentDelegations.ts` → `completeAgentDelegationActivityServer`: el runner
  cierra la actividad con el estado **realmente persistido** de la delegación
  (`completed`/`failed`/`blocked`/`cancelled`) y los eventos de traza. Idempotente.

### 2.2 Claim lógico y estados terminales

- `markAgentDelegationRunningServer`: sólo `queued → running`. Si ya está `running`
  devuelve `alreadyRunning`; si es terminal, `terminal`. Dos entregas del mismo
  trabajo no ejecutan dos veces.
- `completeAgentDelegationServer`: un terminal no se reescribe. Un `failed` tardío
  sobre un `completed` devuelve el `completed` con `idempotent: true`.
- `markParentResumedServer`: idempotente.

### 2.3 Presupuesto

- `MemoryConfig.turnTotalBudgetTokens`: tope acumulado de **input + output** cuando
  existe presupuesto autorizado (misión/delegación). `TurnBudget.reserve/record`
  lo aplican y exponen `totalLimit`/`remainingTotalTokens`.
- El endpoint usa el presupuesto de la delegación como tope del run hijo, incluso
  si el llamador no manda `delegationBudgetTokens` (lo lee de la delegación).
- Piso de reserva del hijo: **8.000 tokens**. Por debajo, la creación falla con
  `delegation_budget_too_small`; así el primer prompt no desborda la reserva.
- `delegationBudgetTokens` del hijo se valida contra la delegación; una
  delegación de otra misión/sesión se rechaza.
- `turnId` estable (`delegation:<id>:child` / `:parent`) enviado por el runner con
  el secreto interno: reintentos de reanudación no duplican consumo en
  `agentMissionUsage`.

### 2.4 Recuperación

- `recoverStaleDelegationsServer` (Convex) + llamada desde el `reconcile()` del
  worker:
  - `running` con `updatedAt` más viejo que `DELEGATION_STALE_MS` (20 min) →
    `blocked` con `lease_expired_requires_human_review`;
  - actividad terminal que no actualizó la delegación → la delegación adopta ese
    estado;
  - actividad abierta (`queued`/`running`) → se cierra con el estado honesto;
  - libera la reserva y liquida una sola vez. **No re-ejecuta** el run.
- `harnessActivities` tiene índice `by_activity` para resolver la actividad de
  una delegación sin escanear la sesión.
- `orchestratorEvents` acepta `activity.cancelled` y `delegation.recovered`.

### 2.5 Catálogo

`agent_delegate_turn` se registró como actividad de sistema
(`convex/lib/harnessActivities.ts`) con su propia definición. Esto corrige una
inconsistencia preexistente entre el catálogo y los adaptadores y deja
`npm run harness:check` en verde.

## 3. Evidencia

### Contratos (Convex dev, sin modelo)

`npm run delegation:integrity:check` → **9/9 PASS**:

1. reserva antes de ejecutar (`reserved=8000`);
2. claim lógico (segundo intento `alreadyRunning`);
3. terminal inmutable (`completed` no se convierte en `failed`);
4. settlement idempotente (consumo 1.500 una sola vez);
5. cancelación en cola libera reserva y liquida;
6. run abandonado → `blocked` + reserva liberada + actividad `blocked`;
7. cierre de actividad diferida idempotente;
8. actividad terminal reconcilia la delegación sin re-ejecutar;
9. rechazos: saldo insuficiente, presupuesto bajo el piso y misión pausada.

### Run real (worker + runner + Agent Harness)

`npm run delegation:live:check` → **LIVE OK**:

```text
PASS  Run real completado — 5068+78 tok · activity=completed · parent=2026-12-05T22:41:22.597Z
PASS  Chat operativo aislado del humano
PASS  Segunda delegación independiente con chat propio
PASS  Misión liquidada — consumed=17660 reserved=0
```

El run A consumió **5.146 tokens** con reserva de **8.000** (sin overshoot),
la actividad quedó `completed` cuando terminó el run (no al lanzarlo) y el padre
se reanudó después del resultado.

### Regresiones

- `npm run harness:delegation:check`: 5/5.
- `npm run harness:budget:check`: 4/4 (incluye el tope total input+output).
- `npm run harness:check`: 14/14.
- `npm run orchestrator:check`: 11/11.
- `npm run worker:reactive:check`: exit 0 (lease/reclaim/heartbeat reactivo).
- `npm run chat:isolation:check`: 8/8 (S1 sigue verde).
- `npx tsc --noEmit`: OK.
- `npx convex dev --once`: schema/índices/funciones desplegados en dev.

## 4. Límites honestos

- La primera inferencia de un run no puede recortarse sin cambiar la petición. El
  piso de 8k cubre el prompt real observado (≈5k en prospecting); si un especialista
  tuviera un prompt mayor, el proveedor reportaría el exceso, se registraría como
  consumo real y la misión quedaría `exhausted`. No se oculta.
- La cancelación sigue siendo cooperativa: un turno ya en inferencia termina; el
  runner no reanuda al padre y la actividad queda `cancelled`.
- Un run interrumpido se marca `blocked` para revisión humana: no se reintenta a
  ciegas porque el efecto externo pudo aplicarse.
- No hay exactly-once universal para side effects externos; el contrato es
  idempotencia lógica por delegación/turno y reconciliación explícita.

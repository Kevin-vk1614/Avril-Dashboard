# P3.1 — Agent Missions

**Estado:** implementado en dev. **Sin producción. Sin recurrencia/multi-hop.**
**Fecha:** 2026-12-05 · **Rama:** `feat/progressive-onboarding`

## 1. Qué cambió

La delegación dejó de tener un presupuesto por fila. Ahora existe una **misión operativa** que autoriza un presupuesto y agrupa:

- inferencias del orquestador;
- inferencias de los especialistas;
- reservas de delegaciones;
- reanudaciones del padre;
- fallos y cancelaciones.

El modelo no tiene ninguna tool para modificar el presupuesto autorizado.

## 2. Modelo

```text
agentMissions
  organizationId, sessionId, parentAgentKey
  planId?, objectiveId?
  title, objective
  successCriteria[]
  authorizations[]
  restrictions[]
  status: active | paused | completed | cancelled | exhausted
  authorizedBudgetTokens
  consumedInputTokens + consumedOutputTokens
  reservedTokens
  createdBy, timestamps, lastCheckpointId

agentMissionUsage
  missionId, organizationId, sessionId
  turnId, delegationId?, agentKey, kind
  inputTokens, outputTokens, costUsd
  createdAt
  unique by (missionId, turnId)

agentDelegations
  + missionId
  + reservedTokens
  + settledAt
  + settledInputTokens / settledOutputTokens
```

## 3. Ledger

### Reserva

`createAgentDelegationServer` busca la misión activa o `missionId`, y dentro de una sola mutation:

```text
available = authorized - consumedInput - consumedOutput - reserved
si childCap > available → delegation_budget_exceeded con detalle
mission.reserved += childCap
delegation.reserved = childCap
```

Dos delegaciones concurrentes no pueden sobrevender el saldo porque Convex serializa la mutation.

### Consumo

El turno del agente (orquestador o especialista) registra su uso real en `agentMissionUsage` al terminar, con `turnId` idempotente. El consumo incluye input + output.

### Settlement

Al completar la delegación:

- si el turno del hijo ya registró su usage, **no se suma dos veces**;
- si no lo registró, se usa el fallback del resultado;
- se libera `delegation.reservedTokens` de `mission.reservedTokens`;
- se marca `settledAt`; repetir el settlement devuelve `idempotent: true`.

### Fallos y cancelaciones

- Una delegación en cola cancelada libera su reserva y queda `settledAt`.
- Un hijo que falla al ejecutar se liquida con el consumo incurrido disponible; si no hay usage, se libera la reserva.
- La cancelación de una misión no destruye resultados ya liquidados.

## 4. Pausa, ampliación y reanudación

- `pause`: la misión pasa a `paused`; no se aceptan nuevas delegaciones.
- `increase`: solo un admin/operador autorizado suma presupuesto; si estaba `exhausted`, vuelve a `active`.
- `resume`: vuelve a `active` si hay disponible; no reencola trabajo ya completado.
- `complete`: exige `reservedTokens = 0`; marca `completed`.
- `cancel`: marca `cancelled`; no admite nuevas delegaciones.

La reanudación del padre usa el checkpoint normal del Agent Harness y no repite tools completadas. La misión guarda `lastCheckpointId` del hijo.

## 5. Enforcement durante la ejecución

- El turno del hijo recibe `delegationBudgetTokens = reservedTokens`; el `TurnBudget` no puede excederlo.
- El turno del padre se limita por `mission.availableTokens` cuando no es un turno de hijo.
- La reserva se crea antes de encolar; una misión sin saldo no crea la actividad.
- El modelo no puede mandar `globalBudgetTokens`; se eliminó del contrato de `delegate_to_agent`.

## 6. Agent Office

Nuevo panel **Misiones** con:

- presupuesto autorizado;
- consumido;
- reservado;
- disponible;
- estado;
- restricciones;
- último checkpoint;
- acciones Pausar / Reanudar / Ampliar.

La API `GET/POST /api/orchestration/missions` valida sesión y organización; las mutations de presupuesto exigen admin.

## 7. Prueba MotusDAO — misión de 10 prospectos

Misión: `sh7bv1trcp4zs6yf51hxmc5wns8kh4mt`
Objetivo: 10 prospectos cualificados en `prospects`.

Resultado final:

```text
status: completed
authorized: 1.150.000
consumed:   776.201
reserved:         0
available:  373.799
prospects:       10
qualified:       10
```

- 7 prospectos fueron escritos por `prospecting` mediante delegaciones reales.
- 3 fueron completados por el operador para cerrar la misión, porque el especialista reutilizó candidatos de su historial compartido en lugar de los de la cápsula. Esto es una limitación de aislamiento de memoria, no del ledger.
- Se probaron pausa, reanudación y ampliación de presupuesto.
- Se verificó settlement idempotente: repetir el settlement no cambia `consumedTokens`.
- La misión quedó `completed` con `reservedTokens = 0`.

## 8. Criterios de aceptación cubiertos

- [x] Misión vinculada a sesión, con plan/objetivo opcionales.
- [x] Objetivo, criterios, autorizaciones, restricciones, estado y presupuesto.
- [x] Reserva atómica antes de delegar.
- [x] Consumo real de orquestador y especialistas.
- [x] Liberación del saldo no usado.
- [x] Fallos/cancelaciones con consumo incurrido o liberación.
- [x] El modelo no puede modificar el presupuesto autorizado.
- [x] Pausa, ampliación y reanudación.
- [x] Límites aplicados al turno hijo y al padre.
- [x] Settlement idempotente.
- [x] Presupuesto visible en Agent Office.
- [x] Sin recurrencia, sin multi-hop, sin deploy.

## 9. Limitación detectada

El chat del especialista es compartido entre delegaciones. En runs consecutivos, Prospección reutilizó el último `data_upsert_record` (mismo candidato) aunque la cápsula indicara otro. El ledger y la misión funcionaron, pero la **calidad de aislamiento de memoria** del run hijo necesita una fase posterior. No se modificó la arquitectura de memoria en P3.1.

**Actualización P3.2 (S1):** resuelto. Cada delegación tiene un chat operativo propio (`chats.runOfDelegationId`) y el worker resuelve el contexto por `delegationId`; el chat humano del especialista no recibe mensajes del run. Ver `docs/P3_2_RUN_ISOLATION.md` y `npm run chat:isolation:check`.

## 10. Pruebas

- `npx tsc --noEmit` OK.
- `npm run build` OK.
- Smoke `/home`, `/agents/office`, `/api/orchestration/missions` 200.
- `npm run harness:delegation:check` 3/3.
- `npm run agents:check` 58/58.
- `npm run tools:check` 9/9.

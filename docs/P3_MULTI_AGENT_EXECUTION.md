# P3.0 — Multi-Agent Execution

**Estado:** implementado en dev. **Sin producción. Sin recurrencia/multi-hop.**
**Fecha:** 2026-12-05 · **Rama:** `feat/progressive-onboarding`

## 1. Decisión

P3.0 convierte la delegación en una ejecución real de un especialista:

- `delegate_to_agent` crea un run hijo y devuelve un `delegationId`.
- El worker reclama una actividad `agent_delegate_turn` y lanza un proceso aislado.
- Ese proceso invoca el **mismo Agent Harness** del endpoint de chat (`runAgentTurn`).
- El hijo tiene su chat/memoria, intención, tools, presupuesto, checkpoint y telemetría.
- Al terminar, el orquestador se reanuda de forma reactiva y sintetiza el resultado.

No se añadió otro motor de ejecución: el turno hijo usa el mismo loop, tools, permisos y telemetría. El proceso separado existe solo para no bloquear al worker mientras el hijo ejecuta MCP/actividades.

## 2. Flujo

```text
Orquestador
  └─ delegate_to_agent(agentKey, objective, context, budgets)
       ├─ agentDelegations (queued)  +  harnessActivities.agent_delegate_turn
       ├─ worker reclama y lanza script/delegation-runner.mjs
       │    └─ POST /api/orchestration/delegations/run
       │         ├─ runAgentTurn(childAgentKey, capsule, budget)
       │         │    ├─ tools del hijo (lecturas directas, escrituras permitidas)
       │         │    ├─ inferenceUsage + TurnBudget
       │         │    └─ agentCheckpoints
       │         └─ completeAgentDelegation + resume del padre
       └─ get_delegation_result(delegationId) / cancel_delegation
```

El worker queda libre: si el hijo llama `invoke_extension`, encola `extension_invoke` y el worker la ejecuta mientras el proceso hijo espera. No hay deadlock.

## 3. Tools

| Tool | Semántica |
|---|---|
| `delegate_to_agent` | Crea un run independiente. Devuelve `delegationId`, `activityId`, `runId`. Solo orquestador. |
| `get_delegation_result` | Lee estado/resultado/checkpoint; `waitMs` acotado. |
| `cancel_delegation` | Cancela en cola o marca `cancelRequestedAt` si está corriendo. |

Las tools existentes conservan su semántica:

- `assign_task`: solo tablero.
- `assign_activity`: actividad predefinida con aprobación.
- `send_agent_message`: inbox, no despierta.
- `consult_agent`: consulta síncrona sin tools.
- `request_delegation`: solicitud, no ejecuta.

## 4. Presupuestos y límites

- Global de la delegación: `globalBudgetTokens` (default 96k), validado contra el trabajo previo de la sesión.
- Hijo: `childBudgetTokens` (default/máx. 48k), aplicado al `TurnBudget` del run hijo.
- El padre conserva su propio presupuesto de turno.
- `inferenceUsage` del hijo usa el `turnId` normal del turno; el resultado agrega tokens, costo y calls en `agentDelegations`.
- Profundidad máxima: **1**. Las tools de delegación no están en el catálogo de los arneses hijos; `load_tools` tampoco puede cargarlas.
- Idempotencia: hash de sesión/padre/hijo/objetivo/contexto; una delegación equivalente en curso se reutiliza. `forceNew` crea otra.

## 5. Aislamiento y permisos

- La delegación valida organización, sesión, padre, hijo activo y que el hijo sea un especialista.
- El hijo corre con una sesión server-side de rol `operator` y su propio `agentKey`; las tools siguen aplicando `agentAccess`, alcance de arnés y propuestas.
- Las escrituras directas permitidas (por ejemplo `data_upsert_record`) se ejecutan dentro del mandato.
- Las operaciones sensibles/estructurales/destructivas siguen pasando por propuestas/aprobación.
- El padre no recibe el historial privado del hijo: recibe objetivo/cápsula y resultado.

## 6. Checkpoints y observabilidad

Cada run hijo crea su checkpoint vía el Harness normal. `agentDelegations` guarda:

- `status`: queued/running/completed/failed/cancelled/blocked.
- `checkpointId`, `childChatId`, `activityId`, `runId`.
- tokens, costo, calls, resultado y error.
- `parentResumedAt`.

Agent Office muestra el panel **Delegaciones** con padre → hijo, estado, presupuesto, checkpoint y resumen. La lista se actualiza cada 4 s; la reanudación del padre no depende de ese polling.

## 7. Reanudación reactiva

Al completar el hijo, el endpoint interno:

1. guarda el resultado;
2. construye un mensaje de sistema con el resumen y las tool calls;
3. invoca `runAgentTurn` del padre;
4. marca `parentResumedAt`.

No hay polling continuo ni intervención humana. Si la reanudación falla, el resultado queda persistido y el padre puede consultarlo con `get_delegation_result`.

## 8. Verificación real MotusDAO

Flujo ejecutado:

- Delegación: `s97c0ge4asj0ybv1thsn37yvjx8kgt5c`.
- Padre: `swarm-strategy`; hijo: `prospecting`.
- El hijo hizo 3 tool calls y usó Exa; presupuesto 28.886 tokens.
- Registro creado en `research_sources`: `s179kp3rct2w8nvfz853xcnxc18kg3gv`.
- URL: `https://comepsi.mx/directorio-nacional-de-psicologos/`.
- `activity_id`: `act_mxa9udju_k2q932`.
- Checkpoint del hijo: `s572c58q9z7hrh2ztwjs00bqjn8kgt5c`.
- Padre reanudado: `2026-12-05T10:30:44.813Z`.
- El worker procesó `extension_invoke` de Exa mientras el hijo esperaba; no hubo deadlock.

También se verificó:

- Delegación corta sin tools: `s973dsr573nm78wxjkwdt494td8khpqz`, completada y padre reanudado.
- `get_delegation_result` devolvió estado, checkpoint y el registro creado.
- Cancelación en cola y `cancelRequestedAt` implementados (cooperativa).
- API de Office: `GET /api/orchestration/delegations?sessionId=...` devuelve estados reales.

## 9. Pruebas

- `harness:delegation:check` 3/3.
- `agents:check` 58/58.
- `tools:check` 9/9.
- `extensions:check` 16/16.
- `tsc --noEmit` OK.
- `npm run build` OK.
- Smoke: `/home`, `/agents/office`, `/data` 200.

## 10. Límites deliberados

- Sin recurrencia ni multi-hop: el hijo no puede delegar.
- Sin nuevas integraciones.
- Cancelación cooperativa: un run ya en inferencia puede terminar; se ignora y no se resume al padre.
- El mensaje de reanudación se persiste como mensaje de sistema/humano en el chat del padre; no se inventó un rol nuevo.
- Sin deploy a producción.

**Actualización P3.2 (S2):** el worker ya no marca `agent_delegate_turn` como `completed` al lanzar el runner. La actividad queda `running` con lease extendido y el runner la cierra con el estado real del run (`completed`/`failed`/`blocked`/`cancelled`). Ver `docs/P3_2_EXECUTION_INTEGRITY.md`.

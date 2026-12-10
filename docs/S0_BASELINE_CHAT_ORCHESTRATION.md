# S0 — Baseline y causa raíz (chat, orquestación y delegaciones)

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **HEAD al iniciar S0:** `8ea3402` (después de `git pull --ff-only` desde `origin`; el SDD citaba `527b046` como baseline P3.0/P3.1).
- **Entorno:** Next dev local (`http://127.0.0.1:3000`), Convex dev (`NEXT_PUBLIC_CONVEX_URL`), worker reactivo local (`node script/harness-worker.mjs`).
- **Cambios de producción:** ninguno.
- **Configuración:** `.env.local` presente; no se copiaron secretos a este documento.

## 1. Estado verificado

- `git status` limpio; rama sincronizada con `origin/feat/progressive-onboarding` (se hizo fast-forward de 1 commit: el propio SDD).
- `convex/_generated/ai/guidelines.md` **no existe** en este checkout. Se siguió `AGENTS.md` y las guías vigentes del repo (`convex/lib/*`, `docs/HARNESS_CONTRACTS.md`). No se inventaron APIs de Convex; se reutilizaron patrones existentes (índices, mutations serializadas, `requireServerSecret`, validación de organización/sesión).
- Node `v22.23.2`, npm `10.9.8`, Convex CLI `1.32.0`.

## 2. Checks base ejecutados

| Check | Resultado | Notas |
|---|---|---|
| `npm run agents:check` | PASS 58/58 | catálogo, protocolo, intenciones |
| `npm run harness:delegation:check` | PASS 3/3 | tools de delegación |
| `npm run harness:budget:check` | PASS 3/3 | `TurnBudget` |
| `npm run orchestrator:check` | PASS 11/11 | coherencia del orquestador |
| `npm run memory:check` | PASS 16/16 | historial, compactación, aislamiento por sesión/org |
| `npm run tools:check` | PASS 9/9 | integración viva con worker; el primer intento tuvo un fallo transitorio de cola, el rerun quedó verde |
| `npm run typecheck` | PASS | `tsc --noEmit` |

No se detectaron fallos preexistentes reproducibles. No se hizo auditoría arquitectónica completa.

## 3. Ruta real mapeada

```text
UI OfficeAgentChat
  └─ POST /api/chat/respond {sessionId, agentKey, message}
       └─ getOrCreateAgentChat(sessionId, agentKey)         ← chat HUMANO
            └─ runAgentTurn = POST /api/chat/respond (mismo endpoint)
                 └─ delegate_to_agent (tool del orquestador)
                      └─ createAgentDelegationServer
                           ├─ agentDelegations (queued) + reserva de misión
                           └─ harnessActivities.agent_delegate_turn
                                └─ worker reactivo (claim + lease)
                                     └─ script/delegation-runner.mjs
                                          └─ POST /api/orchestration/delegations/run
                                               ├─ internalTurn(child): POST /api/chat/respond
                                               │    {sessionId, agentKey, delegationId,
                                               │     missionId, delegationBudgetTokens}
                                               ├─ completeAgentDelegation + settle
                                               └─ internalTurn(parent): resume reactivo
```

### Puntos clave del código

- `app/api/chat/respond/route.ts:1040` resuelve **siempre** el chat con `getOrCreateAgentChat({sessionId, agentKey})`, incluso cuando el body trae `delegationId`.
- `convex/serverAgentChats.ts:94` crea/busca **un único** chat por `(orchestrationSessionId, agentKey)` con `by_session_agent`.
- `app/api/orchestration/delegations/run/route.ts` pasa `delegationId` al turno hijo, pero el endpoint no lo usa para resolver el contexto.
- `convex/agentDelegations.ts:791` (`schema`) ya tiene `childChatId`, pero el runner lo escribe **después** del turno leyendo el chat humano.
- `convex/serverAgentChats.ts` no valida que una delegación pertenezca a la sesión/agente del turno.

## 4. Causa raíz (reproducida)

El turno hijo no tiene identidad de contexto propia: reutiliza el chat humano del binomio
`(sessionId, agentKey)`. Por eso:

1. Los mensajes operativos del hijo (objetivo, cápsula, tool calls, respuesta) se **persisten en la conversación humana** del especialista.
2. El historial, el resumen acumulativo y los checkpoints de runs anteriores se reinyectan en el siguiente run del mismo especialista.
3. Dos delegaciones sucesivas al mismo agente comparten `chatId`; la segunda ve la primera.
4. El `delegationId` no se valida contra la sesión/agente, así que un turno podría apuntar a una delegación ajena.

### Test de regresión (falla en el baseline)

`script/run-isolation-check.mjs` (nuevo, `npm run chat:isolation:check`) crea una organización y sesión nuevas con wallet aleatoria, activa `prospecting`, crea una misión y dos delegaciones A/B con objetivos incompatibles, y ejecuta un turno `model: 'mock'` por delegación (sin gastar inferencia real). Después verifica:

- el chat humano del especialista no contiene mensajes operativos;
- cada delegación tiene `childChatId` propio y distinto;
- A solo ve A y B solo ve B;
- los chats operativos no aparecen en el listado humano;
- acceso cruzado entre organizaciones y turno con delegación ajena se rechazan.

Resultado en el baseline (HEAD `8ea3402`, sin cambios de producción):

```text
FATAL  AssertionError: el chat humano recibió 6 mensaje(s) operativos del run
6 !== 0
```

El test reproduce el fallo de aislamiento. Ningún dato real se modificó: la organización es nueva y aleatoria; el modelo es `mock`; no se ejecutaron acciones externas.

## 5. Conclusión del gate S0

- Baseline y causa raíz documentados.
- Test de regresión reproducible y en rojo por el defecto correcto (6 mensajes operativos en el chat humano).
- Sin cambios de producción en este slice.
- Se procede a S1: separar chat humano de contexto operativo por `delegationId`, reutilizando `chats`, `messages`, `agentCheckpoints` y `childChatId`.

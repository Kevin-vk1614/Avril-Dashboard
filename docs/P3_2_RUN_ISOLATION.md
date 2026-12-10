# P3.2 — Aislamiento de conversación y run

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** S1 del `docs/SDD_CHAT_ORCHESTRATION.md`
- **Estado:** implementado y verificado en dev. Sin merge a main, sin producción.

## 1. Problema

Una delegación reutilizaba el chat humano del especialista:

```text
run hijo → /api/chat/respond {sessionId, agentKey, delegationId}
         → getOrCreateAgentChat(sessionId, agentKey)   ← chat humano
```

Consecuencias:

- los mensajes operativos del run quedaban en la conversación humana;
- el historial, resumen y checkpoints de runs anteriores se reinyectaban en el siguiente run;
- dos delegaciones al mismo especialista compartían contexto;
- el `delegationId` no se validaba contra sesión/agente.

## 2. Decisión

Separar **dos identidades de contexto** sin crear otro almacenamiento ni otro runtime:

| Contexto | Identidad | Almacenamiento |
|---|---|---|
| Conversación humana 1:1 | `sessionId + agentKey` | `chats` (sin `runOfDelegationId`) |
| Run operativo de una delegación | `delegationId` | `chats` con `runOfDelegationId` + `messages`/`agentCheckpoints`/`agentToolCalls` por `chatId` |

El chat operativo sigue siendo una fila de `chats` con `kind='agent'`, por lo que
mensajes, compactación, checkpoints, tool calls y telemetría reutilizan los
contratos existentes sin migración de datos. `agentDelegations.childChatId` es el
vínculo canónico delegación → chat y se escribe **antes** del turno.

## 3. Cambios

### Schema (aditivo y retrocompatible)

`convex/schema.ts` → `chats`:

```ts
runOfDelegationId: v.optional(v.string())
// índice nuevo
.index('by_run_delegation', ['runOfDelegationId'])
```

Las filas existentes no cambian (`runOfDelegationId` ausente = chat humano/arquitecto).

### Convex

- `convex/lib/chatScope.ts` (nuevo, puro): `isHumanAgentChat`, `isRunChat`, `isChatOfDelegation`.
- `convex/serverAgentChats.ts`:
  - `getAgentChatServer` / `getOrCreateAgentChatServer` buscan explícitamente la fila **humana**; ya no usan `.first()` sobre `by_session_agent` (que ahora puede devolver runs).
  - `getOrCreateDelegationChatServer` (nuevo): valida delegación ↔ sesión ↔ agente ↔ organización; recupera o crea el chat por `delegationId`; escribe `childChatId` antes del turno; idempotente.
  - `getDelegationChatServer` (nuevo): lectura del chat operativo para observabilidad, sin crear nada.

### Servidor Next

- `app/api/chat/respond/route.ts`: si el body trae `delegationId`, resuelve el chat
  operativo por delegación; si no, el chat humano. Una delegación de otra
  sesión/agente/organización responde 403 y no ejecuta el turno.
- `app/api/orchestration/delegations/run/route.ts`: resuelve/crea el chat operativo
  antes de marcar el run como `running`, y usa `childChatId` de la delegación
  (no vuelve a leer el chat humano).
- `src/lib/convexServer.ts`: wrappers `getOrCreateDelegationChat` y `getDelegationChat`.

### UI

Sin pantallas nuevas. `OfficeAgentChat` sigue leyendo el chat humano; el panel de
Delegaciones ya muestra el `checkpointId` del run. Los chats operativos no
aparecen en el listado de chats (`listChatsServer` filtra `kind='agent'`).

## 4. Garantías verificadas

`npm run chat:isolation:check` (integración real contra Next dev + Convex dev,
modelo `mock`, organización/sesión nuevas con wallet aleatoria):

1. El chat humano del especialista queda intacto (0 mensajes operativos).
2. Cada delegación tiene `childChatId` propio y distinto del humano.
3. A solo ve A; B solo ve B (objetivos incompatibles).
4. Reanudar la misma delegación reutiliza su chat y conserva su historial.
5. Los checkpoints de A y B viven en chats/turnos distintos.
6. Los chats operativos no aparecen en el listado humano.
7. Acceso cruzado entre organizaciones: 403.
8. Turno con delegación ajena: 403.

Resultado: **8 PASS · 0 FAIL**.

Regresiones:

- `npm run harness:delegation:check`: 5/5 (incluye casos de `chatScope`).
- `npm run agents:check`: 58/58.
- `npm run memory:check`: 16/16.
- `npm run typecheck`: OK.
- `npx convex dev --once`: schema/índice desplegados en dev.

## 5. Lo que NO cambió

- No se borraron ni reinterpretaron chats históricos.
- No se tocó el chat del arquitecto.
- No se añadió otro runtime, cola, worker ni almacenamiento.
- Blueprint, intención, equipo, capacidades, misiones, checkpoints y metacognición
  siguen disponibles como contexto persistente permitido.
- El chat humano no inicia delegaciones automáticamente.

## 6. Límite conocido que resuelve S2

El chat ya está aislado, pero la **integridad de cierre** (actividad del worker
abierta hasta que termina el run, claim concurrente, terminales idempotentes,
recuperación tras interrupción y settlement en fallos de spawn) se aborda en S2.

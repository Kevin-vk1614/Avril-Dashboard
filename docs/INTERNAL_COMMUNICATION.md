# I05 — Comunicación interna entre agentes

**Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** implementado y verificado el 2026-12-04 (6/6).
**Alcance:** comunicación nativa entre humano y agentes, orquestador y especialistas, y especialistas de la misma sesión. Sin workers nuevos, sin polling y sin planificación autónoma.

---

## 1. Principios

1. **Comunicación ≠ ejecución.** Un mensaje, mención o consulta no autoriza acciones externas ni crea actividades.
2. **Sin otra cola.** Los mensajes asíncronos se persisten y se entregan en el siguiente turno. La ejecución sigue usando `harnessActivities` + worker.
3. **Contexto explícito, no historial completo.** El remitente comparte una cápsula y referencias; el destinatario usa su propia memoria, no el chat privado ajeno.
4. **Trazabilidad.** Remitente, destinatario, workspace, sesión, propósito, hilo, correlación, estado y respuestas.
5. **Sin bucles.** Consulta de un solo salto y sin herramientas; profundidad máxima de hilo 2; sin auto-respuestas.

---

## 2. Envelope (`agentMessages`)

```ts
{
  organizationId, sessionId,
  threadId, parentMessageId?, correlationId, causationId?,
  fromKind: 'human' | 'agent', fromAgentKey?, fromAddress?,
  toAgentKey,
  purpose: 'mention' | 'consult' | 'share' | 'collaboration' |
           'delegation_request' | 'reply' | 'result',
  subject?, body,
  contextRefs?: { blueprintKeys?, activityIds?, runIds?, constraints?, includeSenderSummary? },
  status: 'sent' | 'delivered' | 'acknowledged' | 'answered' |
          'declined' | 'expired' | 'blocked',
  depth, requiresReply, expiresAt?,
  sourceMessageId?, metadata?,
  createdAt, updatedAt
}
```

`agentMessageEvents` guarda transiciones (`agent.message.sent`, `consult.requested`, `consult.replied`, etc.).

---

## 3. Operaciones

| Operación | Cómo | Efecto |
|---|---|---|
| **Mention** | `@` en el compositor con identidad real (`agentKey`) | Persiste `mentions` en el mensaje y crea un `mention` en el inbox del otro agente. No lo despierta. |
| **Share** | `send_agent_message` (share/collaboration/result) | Mensaje asíncrono en el inbox. Traza en el chat del remitente y evento de timeline. |
| **Consult** | `consult_agent` | Consulta síncrona, sin herramientas, sin recursión, con timeout y presupuesto. Devuelve la respuesta real. |
| **Delegation** | `request_delegation` | Solo crea un `delegation_request`. No encola. La ejecución sigue requiriendo confirmación humana con `assign_activity`. |
| **Retrieve** | `list_agent_messages` | Inbox, enviados, hilo o sesión, con estados y referencias. |

---

## 4. Contexto de una consulta

El destinatario recibe:

- su persona, contrato I04, intención vigente y Company Blueprint I03;
- su propia memoria acumulativa y ventana reciente I02;
- una cápsula del remitente: pregunta, referencias de Blueprint, actividades/runs y, opcionalmente, un extracto del resumen del remitente (`includeSenderSummary`).

Nunca recibe el historial privado completo del remitente. La consulta:

- no tiene herramientas;
- no puede consultar a otro agente (sin recursión);
- tiene timeout de 35 s y tope de respuesta de 600 tokens;
- no ejecuta acciones ni crea actividades.

La respuesta se persiste como `reply` y se marca `delivered`; además queda una traza visible en el chat del remitente y eventos en la timeline.

---

## 5. Comunicación asíncrona

- Se entrega en el siguiente turno del destinatario: `/api/chat/respond` consulta su inbox `sent`, lo inyecta como bloque de sistema y lo marca `delivered`.
- Una mención humana a otro agente crea el mensaje `mention` sin despertarlo.
- Un `share`/`collaboration` queda en el inbox; el agente puede responder con `send_agent_message` y el `threadId`.
- No hay auto-respuestas ni polling.

---

## 6. Autorización y aprobaciones

| Desde → Hacia | Permitido |
|---|---|
| Humano → cualquier agente de la sesión | ✅ mention |
| Orquestador → especialista | ✅ consult/share/collaboration/delegation |
| Especialista → orquestador | ✅ consult/share/result |
| Especialista ↔ especialista | ✅ misma sesión (horizontal) |
| Otro workspace/sesión | ❌ |
| Delegación | Solo solicitud; ejecución con confirmación humana mediante `assign_activity` |

La sesión y el workspace salen del servidor. Convex valida que remitente y destinatario pertenezcan a la sesión y que un humano tenga rol `operator+`. Los agentes externos todavía no participan en la consulta interna.

---

## 7. Límites anti-bucle y coste

- Profundidad máxima de hilo: 2.
- Consulta: un destinatario, sin herramientas, sin recursión, timeout 35 s.
- Máximo dos escrituras directas por turno (permite consultar a dos especialistas).
- Sin broadcast inicial.
- Deduplicación por hilo/profundidad y validación de que la actividad delegada pertenece al arnés destino.
- Una consulta no cuenta como aprobación ni como ejecución.

---

## 8. UI y timeline

- **Composer**: el picker de `@` añade identidad real; el mensaje muestra chips de mención.
- **Chat**: las consultas, shares y solicitudes de delegación dejan una tarjeta de **Comunicación interna** con destinatario, propósito y estado.
- **Timeline**: eventos `agent.message.mention.sent`, `agent.message.consult.requested`, `agent.message.consult.replied`, `agent.message.share.sent`, `agent.message.delegation_requested`.
- La vista de Runs ya consume `orchestrationEvents`; no se añadió una consola nueva.

---

## 9. Archivos

| Archivo | Rol |
|---|---|
| `convex/agentMessages.ts` | Tabla, eventos, validación de sesión/destinatario, profundidad y estados. |
| `src/lib/communicationServer.ts` | Wrappers server-only, trazas y eventos de timeline. |
| `src/modules/communication/consult.ts` | Consulta síncrona con memoria propia del destinatario, sin tools. |
| `src/modules/agents/toolCatalog.ts` | `consult_agent`, `send_agent_message`, `list_agent_messages`, `request_delegation`. |
| `src/modules/agents/executeAgentTool.ts` | Ejecución, resúmenes y trazas. |
| `app/api/chat/respond/route.ts` | Menciones estructuradas, entrega de inbox y trazas. |
| `src/components/office/OfficeAgentChat.tsx` | Chips de mención y tarjeta de comunicación. |
| `convex/schema.ts` | `agentMessages`, `agentMessageEvents`, `messages.mentions`. |
| `script/internal-communication-check.mjs` | Verificación específica (`npm run comms:check`). |

---

## 10. Verificación (`npm run comms:check`)

6/6 en verde:

1. mención estructurada persistida y mensaje `mention` en inbox;
2. dos consultas reales a Marketing y Prospecting con respuestas persistidas;
3. trazas visibles en el chat y eventos `consult.replied` en la timeline;
4. solicitud de delegación que **no** encola actividades;
5. comunicación horizontal entre especialistas de la misma sesión;
6. profundidad máxima de hilo.

La corrida real de referencia duró ~45 s para las dos consultas y la síntesis, con la sesión `m970jfxztbmqhj62k899nq04es8kfp16`.

---

## 11. Compatibilidad futura (Hermes / OpenClaw / DSH)

El envelope y la cápsula se mapearán a `Agent Router /run` y a tools MCP (`send_agent_message`, `list_agent_messages`, `consult_agent`) con `workspace`, `session`, `purpose` y `correlationId`. El runtime externo conserva su memoria; no se copia el historial del remitente. Esta integración no se implementó en I05.

---

## 12. Límites

- Solo agentes nativos; externos rechazados en comunicación interna.
- Sin UI de inbox dedicada: la recuperación es por chat/timeline y la tool.
- Sin adjuntos, audio ni multimodal en mensajes internos.
- La entrega asíncrona ocurre en el siguiente turno; no hay despertar automático.
- La delegación no ejecuta: conserva la aprobación humana existente.

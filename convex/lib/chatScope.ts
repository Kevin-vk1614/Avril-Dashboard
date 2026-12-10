/**
 * P3.2 — Alcance de un chat de agente.
 *
 * `chats` guarda dos clases de fila indistinguibles por `kind`:
 *   - conversación HUMANA 1:1 del operador con un agente (sessionId + agentKey);
 *   - chat OPERATIVO de un run delegado (sessionId + agentKey + delegationId).
 *
 * La segunda no es una conversación: el worker la resuelve por `delegationId`,
 * tiene su propio historial/compactación/checkpoints y nunca aparece en el
 * listado de chats del operador.
 *
 * Módulo puro (sin imports de Convex) para poder probarlo desde Node.
 */

export type ChatScopeRow = {
  kind?: string | null;
  orchestrationSessionId?: string | null;
  agentKey?: string | null;
  runOfDelegationId?: string | null;
};

/** Chat humano 1:1 de un agente (nunca uno operativo). */
export function isHumanAgentChat(chat: ChatScopeRow): boolean {
  return chat.kind === 'agent' && !chat.runOfDelegationId;
}

/** Chat operativo de un run delegado. */
export function isRunChat(chat: ChatScopeRow): boolean {
  return chat.kind === 'agent' && typeof chat.runOfDelegationId === 'string' && chat.runOfDelegationId.length > 0;
}

/** Un chat operativo pertenece a la delegación indicada. */
export function isChatOfDelegation(chat: ChatScopeRow, delegationId: string): boolean {
  return isRunChat(chat) && chat.runOfDelegationId === delegationId;
}

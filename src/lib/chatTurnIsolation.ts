/**
 * S2 — aislamiento de un turno de chat.
 *
 * Una respuesta asíncrona sólo puede aplicarse al hilo y a la secuencia que la
 * pidieron. Si el operador cambió de agente/sesión, el fetch se descarta.
 */
export type ChatTurnIdentity = {
  requestedThreadKey: string | null;
  currentThreadKey: string | null;
  requestSeq: number;
  currentSeq: number;
};

export function shouldApplyChatResponse(identity: ChatTurnIdentity): boolean {
  if (identity.requestedThreadKey !== identity.currentThreadKey) return false;
  return identity.requestSeq === identity.currentSeq;
}

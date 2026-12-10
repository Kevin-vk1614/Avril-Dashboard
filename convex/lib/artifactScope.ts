/**
 * S4 — scope puro de una referencia de artefacto.
 *
 * Se valida antes de revelar un `storageId`: la llamada debe pertenecer al chat,
 * sesión y agente solicitados, y debe tener un artefacto guardado. Es la misma
 * regla que aplica `getToolArtifactRefServer`.
 */
export type ArtifactReferenceRow = {
  chatId: string;
  sessionId: string;
  agentKey: string;
  resultStorageId?: string | null;
};

export function artifactReferenceIssue(input: {
  row: ArtifactReferenceRow;
  chatId: string;
  sessionId: string;
  agentKey: string;
}): string | null {
  if (input.row.chatId !== input.chatId) return 'La referencia no pertenece a este chat.';
  if (input.row.sessionId !== input.sessionId) {
    return 'La referencia no pertenece a esta sesión.';
  }
  if (input.row.agentKey !== input.agentKey) {
    return 'La referencia no pertenece a este agente.';
  }
  if (!input.row.resultStorageId) {
    return 'Esa llamada no tiene un resultado guardado como artefacto.';
  }
  return null;
}


/**
 * S4 — normaliza una referencia antes de `ctx.db.get`.
 *
 * `normalizeId` rechaza IDs de otras tablas (incluido un storageId de
 * `_storage`) y devuelve `null`, evitando que `db.get` intente resolver una
 * tabla de sistema con una referencia ajena.
 */
export function resolveArtifactRefId(
  ref: string,
  normalize: (table: 'agentToolCalls', id: string) => string | null,
): string | null {
  const value = String(ref ?? '').trim();
  if (!value || value.length > 128) return null;
  return normalize('agentToolCalls', value);
}

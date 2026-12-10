/**
 * S4 — referencia de artefacto en un checkpoint.
 *
 * `read_artifact` acepta el id de `agentToolCalls`, nunca un `storageId` crudo.
 * Un checkpoint antiguo puede tener `artifactRef` con storageId; si no hay
 * `agentToolCallId`, el artefacto no es recuperable por esta vía y no se anuncia
 * como si lo fuera.
 */
export type CheckpointArtifactEntry = {
  agentToolCallId?: string;
  artifactRef?: string;
};

export function resolveCheckpointArtifactRef(entry: CheckpointArtifactEntry): string | null {
  const callId = String(entry.agentToolCallId ?? '').trim();
  const artifactRef = String(entry.artifactRef ?? '').trim();
  if (!callId || !artifactRef) return null;
  return callId;
}

/**
 * S4 — guard de tool duplicada.
 *
 * Una firma repetida en el mismo turno no se vuelve a ejecutar; el loop
 * conserva el error/observación pertinente en lugar de reintentar a ciegas.
 */
export function toolCallSignature(tool: string, args: unknown): string {
  return `${tool}:${JSON.stringify(args ?? {})}`;
}

export function isDuplicateToolSignature(seen: ReadonlySet<string>, signature: string): boolean {
  return seen.has(signature);
}

/** Fresh state and turn-local tool loading may be requested again on continuation. */
export function checkpointSeenSignatures(entries: ReadonlyArray<{ tool: string; signature: string }>): string[] {
  const refreshable = new Set([
    'list_activities', 'get_activity_result', 'get_operating_state',
    'get_mission_state', 'read_artifact', 'load_tools',
  ]);
  return entries.filter((entry) => !refreshable.has(entry.tool)).map((entry) => entry.signature);
}

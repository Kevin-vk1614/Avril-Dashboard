/**
 * S3 — merge de eventos de un run.
 *
 * Dos fuentes persistidas:
 *   - `orchestratorEvents` (worker/actividad, por runId);
 *   - `orchestrationEvents` (traza de sesión, payload con runId/activityId).
 *
 * Se asocian por identidad exacta (`runId`/`activityId` persistidos), nunca por
 * coincidencia textual, y se deduplican por `_id`. El resultado queda en orden
 * cronológico para el timeline.
 */

export type PersistedRunEvent = {
  _id: string;
  type: string;
  payload?: unknown;
  createdAt: string;
  runId?: string;
  version?: string;
  patchRef?: string;
  prRef?: string;
};

export type MergedRunEvent = PersistedRunEvent & { source: 'worker' | 'session' };

function payloadRecord(event: PersistedRunEvent): Record<string, unknown> {
  return event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
    ? (event.payload as Record<string, unknown>)
    : {};
}

function eventMatchesRun(
  event: PersistedRunEvent,
  runId: string,
  activityIds: Set<string>,
): boolean {
  // Si el evento declara runId, esa identidad manda: un activityId de otro run
  // en el payload no debe ampliar el scope.
  if (event.runId) return event.runId === runId;
  const payload = payloadRecord(event);
  if (typeof payload.runId === 'string' && payload.runId) return payload.runId === runId;
  const activityId = typeof payload.activityId === 'string' ? payload.activityId : '';
  return Boolean(activityId && activityIds.has(activityId));
}

export function mergeRunEvents(input: {
  workerEvents: PersistedRunEvent[];
  sessionEvents: PersistedRunEvent[];
  runId: string;
  activityIds: string[];
}): MergedRunEvent[] {
  const requestedRun = String(input.runId ?? '').trim();
  if (!requestedRun) return [];
  const activityIds = new Set(input.activityIds.filter(Boolean));
  const seen = new Set<string>();
  const merged: MergedRunEvent[] = [];

  for (const event of input.workerEvents) {
    if (!eventMatchesRun(event, requestedRun, activityIds)) continue;
    if (seen.has(event._id)) continue;
    seen.add(event._id);
    merged.push({ ...event, source: 'worker' });
  }
  for (const event of input.sessionEvents) {
    if (!eventMatchesRun(event, requestedRun, activityIds)) continue;
    if (seen.has(event._id)) continue;
    seen.add(event._id);
    merged.push({ ...event, source: 'session' });
  }

  return merged.sort((a, b) => {
    const at = Date.parse(a.createdAt);
    const bt = Date.parse(b.createdAt);
    if (!Number.isFinite(at) && !Number.isFinite(bt)) return 0;
    if (!Number.isFinite(at)) return 1;
    if (!Number.isFinite(bt)) return -1;
    return at - bt;
  });
}

/** Conteo por fuente para mostrar que no se mezclaron silenciosamente. */
export function countRunEventsBySource(events: MergedRunEvent[]) {
  return events.reduce(
    (acc, event) => {
      acc[event.source] += 1;
      return acc;
    },
    { worker: 0, session: 0 },
  );
}

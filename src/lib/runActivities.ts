/**
 * S3 — paginación de actividades de Runs.
 *
 * La lista se ordena por `createdAt` descendente y se deduplica por
 * `activityId`. Cargar historial anterior no repite filas ni reordena las ya
 * visibles.
 */
export type ActivityPageRow = {
  activityId: string;
  createdAt: string;
};

export function mergeActivityPage<T extends ActivityPageRow>(current: T[], page: T[]): T[] {
  const byId = new Map<string, T>();
  for (const row of current) byId.set(row.activityId, row);
  for (const row of page) {
    if (!byId.has(row.activityId)) byId.set(row.activityId, row);
  }
  return [...byId.values()].sort((a, b) => {
    const at = Date.parse(a.createdAt);
    const bt = Date.parse(b.createdAt);
    if (!Number.isFinite(at) && !Number.isFinite(bt)) return 0;
    if (!Number.isFinite(at)) return 1;
    if (!Number.isFinite(bt)) return -1;
    return bt - at;
  });
}

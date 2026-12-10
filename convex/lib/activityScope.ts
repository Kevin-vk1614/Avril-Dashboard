/**
 * S1 — scope de actividades.
 *
 * Regla única: el tenant/organización/sesión y los filtros se aplican ANTES de
 * recortar la ventana de resultados. Las consultas de Convex usan índices y
 * `filter` para lograrlo; este módulo concentra la comparación pura para que el
 * worker de lectura aplique una última barrera defensiva y para poder probarla
 * con fixtures sin red.
 *
 * No sustituye la autorización del servidor: la ruta valida organización y
 * sesión antes de llamar a la consulta.
 */

export type ActivityScope = {
  organizationId?: string;
  sessionId?: string;
  harnessType?: string;
  status?: string;
  agentKey?: string;
  /** Sólo actividades con `createdAt` estrictamente anterior (paginación). */
  before?: string;
};

export type ScopedActivityRow = {
  organizationId?: string;
  sessionId?: string;
  harnessType: string;
  status: string;
  agentKey?: string;
  createdAt: string;
};

function sameId(left: unknown, right: string | undefined) {
  if (!right) return true;
  return String(left ?? '') === String(right);
}

/** Verdadero sólo si la fila cumple TODO el scope solicitado. */
export function activityMatchesScope(row: ScopedActivityRow, scope: ActivityScope): boolean {
  if (scope.organizationId && !sameId(row.organizationId, scope.organizationId)) return false;
  if (scope.sessionId && !sameId(row.sessionId, scope.sessionId)) return false;
  if (scope.harnessType && row.harnessType !== scope.harnessType) return false;
  if (scope.status && row.status !== scope.status) return false;
  if (scope.agentKey && !sameId(row.agentKey, scope.agentKey)) return false;
  if (scope.before) {
    const before = Date.parse(scope.before);
    const created = Date.parse(row.createdAt);
    // Una fecha inválida no debe ampliar la ventana silenciosamente.
    if (!Number.isFinite(before) || !Number.isFinite(created) || created >= before) return false;
  }
  return true;
}

/** Orden estable (más reciente primero) y ventana acotada. */
export function orderAndLimitActivities<T extends { createdAt: string }>(rows: T[], limit: number): T[] {
  const take = Math.max(1, Math.min(Math.trunc(limit) || 1, 200));
  return [...rows]
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
    .slice(0, take);
}

/** Helper de fixtures/pruebas: scope completo antes del límite. */
export function selectScopedActivities<T extends ScopedActivityRow>(
  rows: T[],
  scope: ActivityScope,
  limit: number,
): T[] {
  return orderAndLimitActivities(
    rows.filter((row) => activityMatchesScope(row, scope)),
    limit,
  );
}

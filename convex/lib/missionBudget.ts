/**
 * S4 — contrato puro de presupuesto de misión.
 *
 * La reserva real vive en una mutación Convex serializada; este módulo define
 * la misma regla para que asignación, worker y pruebas usen una sola verdad:
 * el saldo disponible descuenta consumo y reservas vivas, y una misión no
 * `active` no autoriza trabajo nuevo.
 */

export type MissionBudgetRow = {
  status: string;
  authorizedBudgetTokens: number;
  consumedInputTokens?: number;
  consumedOutputTokens?: number;
  reservedTokens?: number;
};

export function availableMissionTokens(mission: MissionBudgetRow): number {
  return Math.max(
    0,
    mission.authorizedBudgetTokens -
      (mission.consumedInputTokens ?? 0) -
      (mission.consumedOutputTokens ?? 0) -
      (mission.reservedTokens ?? 0),
  );
}

/** Motivo por el que la misión no puede financiar una operación nueva. */
export function missionOperationIssue(mission: MissionBudgetRow | null): string | null {
  if (!mission) return null;
  if (mission.status !== 'active') return `mission_${mission.status}`;
  if (availableMissionTokens(mission) <= 0) return 'mission_budget_exhausted';
  return null;
}

export type ReservationDecision =
  | { ok: true; available: number; reserved: number }
  | { ok: false; reason: string; available: number; requested: number };

/** Reserva atómica simulada: nunca autoriza más que el saldo disponible. */
export function decideMissionReservation(
  mission: MissionBudgetRow,
  estimatedTokens: number,
): ReservationDecision {
  const available = availableMissionTokens(mission);
  if (mission.status !== 'active') {
    return { ok: false, reason: `mission_${mission.status}`, available, requested: estimatedTokens };
  }
  const requested = Math.max(1, Math.trunc(estimatedTokens) || 1);
  if (available < requested) {
    return { ok: false, reason: 'mission_budget_exhausted', available, requested };
  }
  return { ok: true, available: available - requested, reserved: requested };
}

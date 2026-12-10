/**
 * S4 — guard de misión para un turno operativo.
 *
 * No bloquea conversación ni delegaciones con reserva propia. Sí bloquea una
 * continuación/operación vinculada a una misión pausada, cancelada, completada
 * o sin saldo, antes de llamar al proveedor o encolar trabajo.
 */
import type { AgentMission } from './missionServer.ts';

export type MissionTurnContext = {
  conversational: boolean;
  delegation: boolean;
};

export type MissionLookup = 'explicit' | 'latest' | 'active';

/** Una continuación vinculada debe mirar también la última misión no activa. */
export function resolveMissionLookup(input: {
  hasExplicitMission: boolean;
  continuation: boolean;
}): MissionLookup {
  if (input.hasExplicitMission) return 'explicit';
  return input.continuation ? 'latest' : 'active';
}

export function missionExecutionIssue(
  mission: Pick<AgentMission, 'status' | 'availableTokens'> | null,
  context: MissionTurnContext,
): string | null {
  if (!mission) return null;
  if (context.conversational) return null;
  // El run hijo ya tiene su reserva; su settlement es responsabilidad de la
  // delegación (P3.2), no de este guard.
  if (context.delegation) return null;
  if (mission.status !== 'active') return `mission_${mission.status}`;
  if (mission.availableTokens <= 0) return 'mission_budget_exhausted';
  return null;
}

/** Mensaje operativo: indica dónde se corrige y no auto-crea ni amplía nada. */
export function missionBlockMessage(mission: Pick<AgentMission, 'title' | 'status' | 'availableTokens'>): string {
  const budget =
    mission.status === 'active'
      ? `disponible ${mission.availableTokens}`
      : `estado ${mission.status}`;
  return (
    `La misión «${mission.title}» no puede financiar esta operación (${budget}). ` +
    'Amplía o reanuda la misión en Office (Misiones) antes de continuar. ' +
    'No se crea ni se amplía automáticamente.'
  );
}


/** Una consulta fallida de una misión vinculada no puede degradar a presupuesto general. */
export function missionLookupFailureIsFatal(lookup: MissionLookup, failed: boolean): boolean {
  if (!failed) return false;
  return lookup === 'explicit' || lookup === 'latest';
}

/**
 * Presupuesto autorizado del turno. La fuente es el registro del servidor
 * (delegación) o el saldo de la misión; nunca el valor enviado por el cliente.
 */
export function authoritativeTurnBudget(input: {
  serverDelegationBudget?: number | null;
  missionAvailableTokens?: number | null;
}): number | undefined {
  const server = Number(input.serverDelegationBudget);
  if (Number.isFinite(server) && server > 0) return Math.trunc(server);
  const mission = Number(input.missionAvailableTokens);
  if (Number.isFinite(mission) && mission > 0) return Math.trunc(mission);
  return undefined;
}

/** Motivo legible para el bloqueo de reserva concurrente. */
export function missionReservationBlockMessage(reason: string | null): string | null {
  if (!reason) return null;
  if (reason === 'mission_budget_exhausted') {
    return 'La misión no tiene saldo disponible para este turno. Amplía o reanuda la misión en Office (Misiones).';
  }
  if (reason === 'mission_turn_already_closed') {
    return 'Este turno ya fue liquidado; no se vuelve a ejecutar ni a reservar saldo.';
  }
  if (reason.startsWith('mission_')) {
    return 'La misión no está activa para financiar este turno. Revisa su estado en Office (Misiones).';
  }
  return 'No se pudo reservar presupuesto de misión para este turno.';
}

/**
 * S1 — regla única de atribución de una actividad.
 *
 * Orden:
 *   1. identidad persistida del ejecutor (`agentKey`), si existe;
 *   2. fallback por carril (`executionHarnessType`/`harnessType`) SOLO cuando
 *      hay exactamente un agente de la sesión para ese carril, marcado como
 *      fallback;
 *   3. sin atribución. Nunca se usa `createdBy` como ejecutor.
 *
 * `createdBy` es autor de la solicitud; el carril es ejecución. Son campos
 * independientes y la UI debe mostrarlos por separado.
 */
import { harnessKeyOfAgent } from '../modules/agents/activeTeam.ts';

export type AttributionAgent = {
  agentKey: string;
  name?: string;
  role?: string | null;
  status?: string | null;
  meta?: unknown;
};

export type AttributableActivity = {
  agentKey?: string;
  harnessType: string;
  executionHarnessType?: string;
  createdBy?: string;
  status?: string;
};

export type ActivityAttribution = {
  /** Identidad persistida o fallback inequívoco. `null` = no atribuible. */
  agentKey: string | null;
  /** Cómo se obtuvo la identidad. */
  source: 'agent' | 'lane' | 'none';
  /** Carril de ejecución real, si está declarado. */
  lane: string | null;
  /** `agentKey` explícito que no pertenece a la sesión leída. */
  unknownAgentKey: boolean;
  /** Varios agentes comparten el carril; no se elige arbitrariamente. */
  ambiguous: boolean;
};

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveActivityAttribution(
  activity: AttributableActivity,
  agents: AttributionAgent[],
): ActivityAttribution {
  const lane = clean(activity.executionHarnessType) || clean(activity.harnessType) || null;
  const explicit = clean(activity.agentKey);

  if (explicit) {
    const known = agents.some((agent) => agent.agentKey === explicit);
    return {
      agentKey: explicit,
      source: 'agent',
      lane,
      unknownAgentKey: !known,
      ambiguous: false,
    };
  }

  if (!lane) {
    return { agentKey: null, source: 'none', lane: null, unknownAgentKey: false, ambiguous: false };
  }

  const matches = agents.filter((agent) => harnessKeyOfAgent(agent) === lane);
  if (matches.length === 1) {
    return {
      agentKey: matches[0].agentKey,
      source: 'lane',
      lane,
      unknownAgentKey: false,
      ambiguous: false,
    };
  }
  return {
    agentKey: null,
    source: 'none',
    lane,
    unknownAgentKey: false,
    ambiguous: matches.length > 1,
  };
}

/** Actividades atribuidas a un agente concreto (no mezcla otros especialistas). */
export function pickAgentActivities<T extends AttributableActivity>(
  activities: T[],
  agentKey: string,
  agents: AttributionAgent[],
): T[] {
  const key = clean(agentKey);
  if (!key) return [];
  return activities.filter((activity) => {
    const attribution = resolveActivityAttribution(activity, agents);
    return attribution.agentKey === key;
  });
}

export function isCurrentActivity(status: string | undefined): boolean {
  return status === 'queued' || status === 'running';
}

export function isTerminalActivity(status: string | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'blocked' || status === 'cancelled';
}

/** La ejecución en curso manda; si no hay, se muestra el último resultado. */
export function pickCurrentAndLastResult<T extends AttributableActivity & { updatedAt?: string }>(
  activities: T[],
) {
  const ordered = [...activities].sort(
    (a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? ''),
  );
  return {
    current: ordered.find((activity) => isCurrentActivity(activity.status)) ?? null,
    lastResult: ordered.find((activity) => isTerminalActivity(activity.status)) ?? null,
  };
}

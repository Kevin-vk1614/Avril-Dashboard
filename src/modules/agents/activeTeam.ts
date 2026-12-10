/**
 * Equipo activo vs catálogo de arneses.
 *
 * Un arnés puede existir en el catálogo (`HARNESS_TYPES`) y no tener agente en
 * la sesión. Esta distinción es la que faltaba: el catálogo describe lo que el
 * producto puede hacer; los agentes activos describen lo que ESTA sesión puede
 * ejecutar hoy.
 *
 * Módulo puro (sin Convex/React) para poder testearlo y reutilizarlo en el
 * prompt, el ejecutor y la UI.
 */
import { HARNESS_TYPES, isHarnessType } from '../../../convex/lib/harnessActivities.ts';
import type { HarnessType } from '../../../convex/lib/harnessActivities.ts';

export type ActiveAgentLike = {
  agentKey: string;
  name?: string;
  role?: string | null;
  status?: string | null;
  meta?: unknown;
};

/** Arnés al que pertenece un agente, si es un agente de arnés. */
export function harnessKeyOfAgent(agent: ActiveAgentLike): HarnessType | null {
  if (isHarnessType(agent.agentKey)) return agent.agentKey;
  if (isHarnessType(agent.role)) return agent.role;

  const meta =
    agent.meta && typeof agent.meta === 'object' && !Array.isArray(agent.meta)
      ? (agent.meta as Record<string, unknown>)
      : null;
  if (meta && isHarnessType(meta.harnessType)) return meta.harnessType;
  if (meta && isHarnessType(meta.harness)) return meta.harness;
  return null;
}

export function activeHarnessKeysFromAgents(agents: ActiveAgentLike[]): HarnessType[] {
  const keys = new Set<HarnessType>();
  for (const agent of agents) {
    const key = harnessKeyOfAgent(agent);
    if (key) keys.add(key);
  }
  return [...keys];
}

export function inactiveHarnessKeys(activeKeys: Iterable<string>): HarnessType[] {
  const active = new Set(activeKeys);
  return HARNESS_TYPES.filter((key) => !active.has(key));
}

export function activeAgentKeysFromAgents(agents: ActiveAgentLike[]): string[] {
  return agents.map((agent) => agent.agentKey.trim()).filter(Boolean);
}

export function partitionHarnessIntentions<T extends { harnessType: string }>(
  intentions: T[],
  activeKeys: Iterable<string>
): { applied: T[]; skipped: T[] } {
  const active = new Set(activeKeys);
  const applied: T[] = [];
  const skipped: T[] = [];
  for (const intention of intentions) {
    if (active.has(intention.harnessType)) applied.push(intention);
    else skipped.push(intention);
  }
  return { applied, skipped };
}

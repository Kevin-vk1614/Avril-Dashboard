import { TEAM_HARNESS_KEYS } from '../modules/generativeUi/schema.ts';

export type TeamActivationKind = 'orchestrator' | (typeof TEAM_HARNESS_KEYS)[number];

export type NativeAgentActivationResult = {
  key: TeamActivationKind;
  status: 'activated' | 'already_active' | 'failed';
  error?: string;
};

export type NativeAgentActivationOutcome = {
  results: NativeAgentActivationResult[];
  activated: TeamActivationKind[];
  alreadyActive: TeamActivationKind[];
  failed: Array<{ key: TeamActivationKind; error: string }>;
};

const VALID_KINDS = new Set<string>(['orchestrator', ...TEAM_HARNESS_KEYS]);

/**
 * Reutiliza el endpoint existente de Team, una petición por `kind`.
 * La autorización real (organización, sesión, rol operator+) vive en la ruta y
 * en Convex; aquí solo se recoge el resultado y se conserva la idempotencia.
 */
export async function activateNativeAgents(
  sessionId: string,
  kinds: TeamActivationKind[]
): Promise<NativeAgentActivationOutcome> {
  const unique = [...new Set(kinds)].filter((kind): kind is TeamActivationKind => VALID_KINDS.has(kind));
  const outcome: NativeAgentActivationOutcome = { results: [], activated: [], alreadyActive: [], failed: [] };

  for (const key of unique) {
    try {
      const res = await fetch('/api/orchestration/agents/native', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, kind: key }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        created?: boolean;
        error?: { message?: string };
      };
      if (!res.ok || !data.ok) {
        const error = data?.error?.message ?? `No se pudo activar ${key} (HTTP ${res.status}).`;
        outcome.results.push({ key, status: 'failed', error });
        outcome.failed.push({ key, error });
        continue;
      }
      if (data.created) {
        outcome.results.push({ key, status: 'activated' });
        outcome.activated.push(key);
      } else {
        outcome.results.push({ key, status: 'already_active' });
        outcome.alreadyActive.push(key);
      }
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : `No se pudo activar ${key}.`;
      outcome.results.push({ key, status: 'failed', error });
      outcome.failed.push({ key, error });
    }
  }

  return outcome;
}

/** Mensaje determinista con el que el chat retoma intenciones y planificación. */
export function buildTeamContinuationMessage(keys: string[]): string {
  const names = keys.length ? keys.join(', ') : 'los arneses disponibles';
  return `Equipo activo: ${names}. Define la intención particular de cada arnés activo y propón el plan de trabajo. No asignes actividades sin mi confirmación.`;
}

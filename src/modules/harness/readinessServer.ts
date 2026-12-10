/**
 * Composición server-only del motor de preparación (I04).
 *
 * Reúne las fuentes reales (Blueprint I03, capacidades I01, intenciones) y
 * delega la evaluación en el motor determinista.
 */
import { getWorkspaceBlueprint } from '@/src/lib/blueprintServer';
import { getOrchestrationSession, getSessionIntentions, listOrchestrationAgents } from '@/src/lib/convexServer';
import { harnessKeyOfAgent } from '@/src/modules/agents/activeTeam';
import { listSessionExtensions } from '@/src/lib/swarmyServer';
import { HARNESS_TYPES } from '@/convex/lib/harnessActivities';
import { assessHarnessReadiness } from './readiness';
import type {
  AssignedCapability,
  HarnessReadiness,
  OrchestratorRequirement,
  ReadinessConfig,
} from './readiness';
import type { HarnessKey } from '@/convex/lib/harnessContracts';

const ALL_HARNESSES: HarnessKey[] = [...HARNESS_TYPES];

function readinessConfig(): ReadinessConfig {
  return {
    nvidiaApiKey: Boolean(process.env.NVIDIA_API_KEY?.trim()),
    githubToken: Boolean(process.env.GITHUB_TOKEN?.trim()),
  };
}

export async function assessHarnessContractsForSession(input: {
  sessionId: string;
  organizationId: string;
  actorAddress: string;
  harnessTypes?: HarnessKey[];
  additionalRequirements?: OrchestratorRequirement[];
  requestedActivity?: string;
}): Promise<HarnessReadiness[]> {
  const [{ blueprint }, intentions, session, agents] = await Promise.all([
    getWorkspaceBlueprint({ organizationId: input.organizationId }),
    getSessionIntentions({ sessionId: input.sessionId }).catch(() => null),
    getOrchestrationSession({ sessionId: input.sessionId }).catch(() => null),
    listOrchestrationAgents({ sessionId: input.sessionId })
      .then((rows) => ({ known: true as const, rows }))
      .catch(() => ({ known: false as const, rows: [] as any[] })),
  ]);
  const config = readinessConfig();
  const teamKnown = agents.known;

  const activeByHarness = new Map<string, { status?: string | null; name?: string }>();
  for (const agent of agents.rows) {
    const key = harnessKeyOfAgent(agent);
    if (key && !activeByHarness.has(key)) {
      activeByHarness.set(key, { status: agent.status ?? null, name: agent.name });
    }
  }

  // El orquestador puede investigar por el equipo aunque un arnés no tenga la
  // capacidad asignada. Se refleja como researchable, no como capacidad del arnés.
  let teamResearchAvailable = false;
  const orchestratorAgentKey =
    (session as { orchestratorAgentKey?: string } | null)?.orchestratorAgentKey ?? 'swarm-strategy';
  try {
    const orchestratorCapabilities = await listSessionExtensions({
      sessionId: input.sessionId,
      agentKey: orchestratorAgentKey,
      actorAddress: input.actorAddress,
    });
    teamResearchAvailable = orchestratorCapabilities.some(
      (row) => row.key === 'web-fetch' && row.extensionEnabled && row.assignmentEnabled
    );
  } catch {
    teamResearchAvailable = false;
  }
  const types = input.harnessTypes?.length ? input.harnessTypes : ALL_HARNESSES;

  return await Promise.all(
    types.map(async (harnessType) => {
      let capabilities: AssignedCapability[] = [];
      try {
        const rows = await listSessionExtensions({
          sessionId: input.sessionId,
          agentKey: harnessType,
          actorAddress: input.actorAddress,
        });
        capabilities = rows.map((row) => ({
          key: row.key,
          enabled: row.extensionEnabled && row.assignmentEnabled,
          type: row.type,
          allowedTools: row.allowedTools,
        }));
      } catch {
        capabilities = [];
      }

      const assessment = assessHarnessReadiness({
        harnessType,
        blueprint: blueprint ?? null,
        capabilities,
        intentions,
        config,
        teamResearchAvailable,
        ...(input.additionalRequirements && input.additionalRequirements.length
          ? { additionalRequirements: input.additionalRequirements }
          : {}),
        ...(input.requestedActivity ? { requestedActivity: input.requestedActivity } : {}),
      });
      const activeAgent = activeByHarness.get(harnessType);
      return {
        ...assessment,
        // Si no se pudo leer el equipo, no afirmamos que el arnés está inactivo.
        ...(teamKnown
          ? { active: Boolean(activeAgent), agentStatus: activeAgent?.status ?? null }
          : {}),
      };
    })
  );
}

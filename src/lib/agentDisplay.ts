/**
 * Identidad visible del orquestador nativo.
 *
 * Solo presentación: la clave interna, configuración, herramientas, memoria y
 * comportamiento siguen siendo `swarm-strategy`.
 */
export const NATIVE_ORCHESTRATOR_KEY = 'swarm-strategy';
export const NATIVE_ORCHESTRATOR_NAME = 'Avril';
export const NATIVE_ORCHESTRATOR_DESCRIPTION = 'Asistente empresarial y coordinador';

type DisplayAgent = {
  agentKey?: string | null;
  name?: string | null;
  role?: string | null;
};

export function isNativeOrchestrator(
  agent: DisplayAgent | string | null | undefined
): boolean {
  const key = typeof agent === 'string' ? agent : agent?.agentKey;
  return key === NATIVE_ORCHESTRATOR_KEY;
}

export function displayAgentName(agent: DisplayAgent | null | undefined): string {
  if (!agent) return NATIVE_ORCHESTRATOR_NAME;
  if (isNativeOrchestrator(agent)) return NATIVE_ORCHESTRATOR_NAME;
  return agent.name?.trim() || agent.agentKey?.trim() || NATIVE_ORCHESTRATOR_NAME;
}

export function displayAgentKeyName(agentKey: string | null | undefined): string {
  if (!agentKey) return NATIVE_ORCHESTRATOR_NAME;
  return agentKey === NATIVE_ORCHESTRATOR_KEY ? NATIVE_ORCHESTRATOR_NAME : agentKey;
}

export function displayAgentRole(agent: DisplayAgent | null | undefined): string {
  if (!agent) return NATIVE_ORCHESTRATOR_DESCRIPTION;
  if (isNativeOrchestrator(agent)) return NATIVE_ORCHESTRATOR_DESCRIPTION;
  return agent.role?.trim() || 'Especialista';
}

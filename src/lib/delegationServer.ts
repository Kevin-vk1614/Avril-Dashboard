/**
 * P3.0 — Delegaciones agénticas de un salto.
 * El run hijo reutiliza el Agent Harness (mismo endpoint de chat) y guarda su
 * estado en `agentDelegations`; esta capa solo orquesta y referencia.
 */
import { createHash } from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE_ID = process.env.SWARMY_WORKSPACE_ID || '';

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

export type DelegationStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'blocked';

export type AgentDelegation = {
  _id: string;
  organizationId: string;
  sessionId: string;
  parentAgentKey: string;
  childAgentKey: string;
  childChatId: string | null;
  status: DelegationStatus;
  objective: string;
  capsule: Record<string, unknown> | null;
  depth: number;
  missionId: string | null;
  reservedTokens: number;
  settledAt: string | null;
  globalBudgetTokens: number;
  childBudgetTokens: number;
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
  calls: number | null;
  activityId: string | null;
  runId: string | null;
  checkpointId: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  cancelRequestedAt: string | null;
  parentResumedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

function delegationKey(input: {
  sessionId: string;
  parentAgentKey: string;
  childAgentKey: string;
  objective: string;
  capsule: unknown;
}): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 40);
}

export async function createAgentDelegation(input: {
  organizationId: string;
  sessionId: string;
  parentAgentKey: string;
  childAgentKey: string;
  objective: string;
  capsule: Record<string, unknown>;
  actorAddress: string;
  globalBudgetTokens?: number;
  childBudgetTokens?: number;
  missionId?: string;
  forceNew?: boolean;
}): Promise<AgentDelegation & { idempotent: boolean }> {
  if (!TENANT_ID || !WORKSPACE_ID) throw new Error('Missing SWARMY_TENANT_ID/SWARMY_WORKSPACE_ID.');
  return (await (client() as any).mutation('agentDelegations:createAgentDelegationServer', {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    workspaceId: WORKSPACE_ID,
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    parentAgentKey: input.parentAgentKey,
    childAgentKey: input.childAgentKey,
    objective: input.objective,
    capsule: input.capsule,
    actorAddress: input.actorAddress.toLowerCase(),
    idempotencyKey: delegationKey(input),
    ...(input.globalBudgetTokens !== undefined ? { globalBudgetTokens: input.globalBudgetTokens } : {}),
    ...(input.childBudgetTokens !== undefined ? { childBudgetTokens: input.childBudgetTokens } : {}),
    ...(input.missionId ? { missionId: input.missionId } : {}),
    ...(input.forceNew ? { forceNew: true } : {}),
  })) as AgentDelegation & { idempotent: boolean };
}

export async function getAgentDelegationForRunner(delegationId: string): Promise<(AgentDelegation & { actorAddress: string }) | null> {
  return (await (client() as any).query('agentDelegations:getAgentDelegationRunnerServer', {
    serverSecret: SERVER_SECRET,
    delegationId,
  })) as (AgentDelegation & { actorAddress: string }) | null;
}

export async function getAgentDelegation(delegationId: string): Promise<AgentDelegation | null> {
  return (await (client() as any).query('agentDelegations:getAgentDelegationServer', {
    serverSecret: SERVER_SECRET,
    delegationId,
  })) as AgentDelegation | null;
}

export async function listAgentDelegations(input: {
  sessionId?: string;
  parentAgentKey?: string;
  limit?: number;
}): Promise<AgentDelegation[]> {
  return (await (client() as any).query('agentDelegations:listAgentDelegationsServer', {
    serverSecret: SERVER_SECRET,
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.parentAgentKey ? { parentAgentKey: input.parentAgentKey } : {}),
    limit: input.limit ?? 30,
  })) as AgentDelegation[];
}

export async function markAgentDelegationRunning(input: {
  delegationId: string;
  childChatId?: string;
}): Promise<AgentDelegation & { alreadyRunning?: boolean; terminal?: boolean }> {
  return (await (client() as any).mutation('agentDelegations:markAgentDelegationRunningServer', {
    serverSecret: SERVER_SECRET,
    delegationId: input.delegationId,
    ...(input.childChatId ? { childChatId: input.childChatId } : {}),
  })) as AgentDelegation & { alreadyRunning?: boolean; terminal?: boolean };
}

/**
 * P3.2 — Cierra la actividad `agent_delegate_turn` cuando termina el run.
 * El worker no la cierra al lanzar el proceso: queda `running` con lease hasta
 * que el runner reporta el estado real de la delegación.
 */
export async function completeAgentDelegationActivity(input: {
  delegationId: string;
  status: 'completed' | 'failed' | 'blocked' | 'cancelled';
  result?: Record<string, unknown>;
  error?: string;
}): Promise<{ ok: boolean; status?: string; idempotent?: boolean }> {
  return (await (client() as any).mutation('agentDelegations:completeAgentDelegationActivityServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as { ok: boolean; status?: string; idempotent?: boolean };
}

export async function completeAgentDelegation(input: {
  delegationId: string;
  status: 'completed' | 'failed' | 'cancelled' | 'blocked';
  childChatId?: string;
  checkpointId?: string;
  result?: Record<string, unknown>;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  calls?: number;
}): Promise<AgentDelegation> {
  return (await (client() as any).mutation('agentDelegations:completeAgentDelegationServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as AgentDelegation;
}

export async function cancelAgentDelegation(delegationId: string): Promise<AgentDelegation> {
  return (await (client() as any).mutation('agentDelegations:cancelAgentDelegationServer', {
    serverSecret: SERVER_SECRET,
    delegationId,
  })) as AgentDelegation;
}

export async function markParentResumed(delegationId: string): Promise<void> {
  await (client() as any).mutation('agentDelegations:markParentResumedServer', {
    serverSecret: SERVER_SECRET,
    delegationId,
  });
}

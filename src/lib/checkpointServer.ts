/**
 * Checkpoints operativos del Agent Harness.
 *
 * `runtime` = hechos verificables (referencias a agentToolCalls, activities y
 * artefactos). `modelState` = interpretación del modelo (plan/próximos pasos).
 * No se guardan resultados completos aquí: se referencian.
 */
import { getClient, requireServerSecret } from './convexServer.ts';

export type CheckpointRuntime = {
  completedToolCalls: Array<{
    signature: string;
    tool: string;
    toolCallId?: string;
    agentToolCallId?: string;
    ok: boolean;
    activityId?: string;
    runId?: string;
    artifactRef?: string;
    summary?: string;
  }>;
  pendingApprovals: Array<{ id: string; tool: string; summary: string }>;
  observationRefs: string[];
};

export type CheckpointModelState = {
  goal: string;
  planSummary?: string;
  nextSteps: string[];
  lastError?: {
    code: string;
    tool: string;
    path?: string;
    expected?: string;
    received?: string;
    hint?: string;
  };
};

export type AgentCheckpoint = {
  _id: string;
  organizationId: string;
  sessionId: string;
  chatId: string;
  agentKey: string;
  turnId: string;
  sequence: number;
  status: string;
  runtime: CheckpointRuntime;
  modelState: CheckpointModelState;
  contextHash: string;
  budget: unknown;
  createdAt: string;
  updatedAt: string;
};

export async function createAgentCheckpoint(args: {
  organizationId: string;
  sessionId: string;
  chatId: string;
  agentKey: string;
  turnId: string;
  sequence: number;
  status: string;
  runtime: CheckpointRuntime;
  modelState: CheckpointModelState;
  contextHash: string;
  budget: unknown;
}): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('agentCheckpoints:createAgentCheckpointServer', {
    serverSecret,
    ...args,
  })) as string;
}

export async function updateAgentCheckpoint(args: {
  checkpointId: string;
  status?: string;
  runtime?: CheckpointRuntime;
  modelState?: CheckpointModelState;
  contextHash?: string;
  budget?: unknown;
}): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('agentCheckpoints:updateAgentCheckpointServer', {
    serverSecret,
    checkpointId: args.checkpointId,
    ...(args.status ? { status: args.status } : {}),
    ...(args.runtime ? { runtime: args.runtime } : {}),
    ...(args.modelState ? { modelState: args.modelState } : {}),
    ...(args.contextHash ? { contextHash: args.contextHash } : {}),
    ...(args.budget !== undefined ? { budget: args.budget } : {}),
  })) as string;
}

export async function getLatestAgentCheckpoint(args: {
  chatId: string;
  status?: string;
}): Promise<AgentCheckpoint | null> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).query('agentCheckpoints:getLatestAgentCheckpointServer', {
    serverSecret,
    chatId: args.chatId,
    ...(args.status ? { status: args.status } : {}),
  })) as AgentCheckpoint | null;
}

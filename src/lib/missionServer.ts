/**
 * P3.1 — Misiones operativas y ledger.
 * El presupuesto autorizado solo lo modifica un operador; el modelo no tiene
 * una tool para tocarlo.
 */
import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

export type AgentMission = {
  _id: string;
  organizationId: string;
  sessionId: string;
  parentAgentKey: string;
  planId: string | null;
  objectiveId: string | null;
  title: string;
  objective: string;
  successCriteria: string[];
  authorizations: string[];
  restrictions: string[];
  status: 'active' | 'paused' | 'completed' | 'cancelled' | 'exhausted';
  authorizedBudgetTokens: number;
  consumedInputTokens: number;
  consumedOutputTokens: number;
  consumedTokens: number;
  reservedTokens: number;
  availableTokens: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  pausedAt: string | null;
  resumedAt: string | null;
  completedAt: string | null;
  cancelReason: string | null;
  lastCheckpointId: string | null;
};

export async function createAgentMission(input: {
  organizationId: string;
  sessionId: string;
  parentAgentKey: string;
  title: string;
  objective: string;
  successCriteria: string[];
  authorizations: string[];
  restrictions: string[];
  authorizedBudgetTokens: number;
  actorAddress: string;
  planId?: string;
  objectiveId?: string;
}): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:createAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as AgentMission;
}

export async function getAgentMission(missionId: string): Promise<AgentMission | null> {
  return (await (client() as any).query('agentMissions:getAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    missionId,
  })) as AgentMission | null;
}

export async function getLatestAgentMission(sessionId: string): Promise<AgentMission | null> {
  return (await (client() as any).query('agentMissions:getLatestAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    sessionId,
  })) as AgentMission | null;
}

export async function getActiveAgentMission(sessionId: string): Promise<AgentMission | null> {
  return (await (client() as any).query('agentMissions:getActiveAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    sessionId,
  })) as AgentMission | null;
}

export async function listAgentMissions(sessionId: string, limit = 20): Promise<AgentMission[]> {
  return (await (client() as any).query('agentMissions:listAgentMissionsServer', {
    serverSecret: SERVER_SECRET,
    sessionId,
    limit,
  })) as AgentMission[];
}

export async function increaseAgentMissionBudget(missionId: string, additionalBudgetTokens: number, actorAddress: string): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:increaseAgentMissionBudgetServer', {
    serverSecret: SERVER_SECRET,
    missionId,
    additionalBudgetTokens,
    actorAddress,
  })) as AgentMission;
}

export async function pauseAgentMission(missionId: string, actorAddress: string): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:pauseAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    missionId,
    actorAddress,
  })) as AgentMission;
}

export async function resumeAgentMission(missionId: string, actorAddress: string): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:resumeAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    missionId,
    actorAddress,
  })) as AgentMission;
}

export async function cancelAgentMission(missionId: string, actorAddress: string, reason?: string): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:cancelAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    missionId,
    actorAddress,
    ...(reason ? { reason } : {}),
  })) as AgentMission;
}

export async function completeAgentMission(missionId: string, actorAddress: string): Promise<AgentMission> {
  return (await (client() as any).mutation('agentMissions:completeAgentMissionServer', {
    serverSecret: SERVER_SECRET,
    missionId,
    actorAddress,
  })) as AgentMission;
}

export type MissionTurnReservation = {
  reserved: number;
  idempotent: boolean;
  blocked: string | null;
  available: number;
  requested?: number;
  mission: AgentMission;
};

export async function reserveAgentMissionTurn(input: {
  missionId: string;
  turnId: string;
  agentKey: string;
  estimatedTokens: number;
  ttlMs?: number;
}): Promise<MissionTurnReservation> {
  return (await (client() as any).mutation('agentMissions:reserveAgentMissionTurnServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as MissionTurnReservation;
}

export async function releaseAgentMissionTurn(input: {
  missionId: string;
  turnId: string;
}): Promise<{ released: number; idempotent: boolean; mission: AgentMission }> {
  return (await (client() as any).mutation('agentMissions:releaseAgentMissionTurnServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as { released: number; idempotent: boolean; mission: AgentMission };
}

export async function recordAgentMissionUsage(input: {
  missionId: string;
  turnId: string;
  delegationId?: string;
  agentKey: string;
  kind: string;
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
}): Promise<{ idempotent: boolean; mission: AgentMission }> {
  return (await (client() as any).mutation('agentMissions:recordAgentMissionUsageServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as { idempotent: boolean; mission: AgentMission };
}

export async function settleAgentMissionDelegation(input: {
  delegationId: string;
  fallbackInputTokens?: number;
  fallbackOutputTokens?: number;
  fallbackCostUsd?: number;
}): Promise<{ settled: boolean; idempotent?: boolean; mission?: AgentMission }> {
  return (await (client() as any).mutation('agentMissions:settleAgentMissionDelegationServer', {
    serverSecret: SERVER_SECRET,
    ...input,
  })) as { settled: boolean; idempotent?: boolean; mission?: AgentMission };
}

/**
 * SOLO SERVIDOR (rutas de Next). Lee/escribe en el backend de Alejandro (orchestratorEvents) con
 * CONVEX_SERVER_SECRET. Ese secreto NUNCA debe salir al navegador ni a los logs.
 *
 * Usa anyApi (referencias por nombre) para no depender de convex/_generated hasta que el PR de
 * Alejandro (schema + serverOrchestration) esté integrado. En tiempo de ejecución las funciones
 * deben existir en el deployment al que apunta CONVEX_URL.
 *
 * Variables (solo NOMBRES; los valores no van en el repo):
 *   SWARMY_CONVEX_URL, SWARMY_CONVEX_SERVER_SECRET, SWARMY_TENANT_ID, SWARMY_WORKSPACE_ID
 * Los dos primeros son DISTINTOS de CONVEX_URL / CONVEX_SERVER_SECRET a propósito: las rutas existentes de
 * /api/orchestration usan esas variables para tu Convex de desarrollo, y no deben chocar con el staging de Swarmy.
 * Si no se definen, se usan como respaldo CONVEX_URL / NEXT_PUBLIC_CONVEX_URL y CONVEX_SERVER_SECRET.
 */
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, swarmyOperatorStatus } from '@/src/lib/apiSecurity';

export class SwarmyConfigError extends Error {
  missing: string[];
  constructor(missing: string[]) {
    super(`Falta configuración: ${missing.join(', ')}`);
    this.name = 'SwarmyConfigError';
    this.missing = missing;
  }
}

export type SwarmyConfig = { url: string; serverSecret: string; tenantId: string; workspaceId: string };

export function getSwarmyConfig(): SwarmyConfig {
  const url = process.env.SWARMY_CONVEX_URL ?? process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL ?? '';
  const serverSecret = process.env.SWARMY_CONVEX_SERVER_SECRET ?? process.env.CONVEX_SERVER_SECRET ?? '';
  const tenantId = process.env.SWARMY_TENANT_ID ?? '';
  const workspaceId = process.env.SWARMY_WORKSPACE_ID ?? '';
  const missing: string[] = [];
  if (!url) missing.push('SWARMY_CONVEX_URL');
  if (!serverSecret) missing.push('SWARMY_CONVEX_SERVER_SECRET');
  if (!tenantId) missing.push('SWARMY_TENANT_ID');
  if (!workspaceId) missing.push('SWARMY_WORKSPACE_ID');
  if (missing.length) throw new SwarmyConfigError(missing);
  return { url, serverSecret, tenantId, workspaceId };
}

export type SwarmyEventRow = {
  _id: string;
  type: string;
  createdAt: string;
  payload?: unknown;
  runId?: string;
  version?: string;
  patchRef?: string;
  prRef?: string;
};

export type SwarmyConnectionRow = {
  agentKey: string;
  name: string;
  status: string;
  meta?: unknown;
};

const SAFE_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
export function isSafeId(v: unknown): v is string {
  return typeof v === 'string' && SAFE_ID.test(v);
}

function redact(message: string, secret?: string) {
  return secret ? message.split(secret).join('[REDACTED]') : message;
}

export async function listTenantEvents(limit = 300): Promise<SwarmyEventRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.serverOrchestration.listEventsByTenant, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
    limit,
  })) as SwarmyEventRow[];
}

export async function getRunEvents(runId: string): Promise<SwarmyEventRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.serverOrchestration.getEventsByRun, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
    runId,
  })) as SwarmyEventRow[];
}

export async function getHarnessConnections(): Promise<SwarmyConnectionRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.serverOrchestration.getActiveConnections, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
  })) as SwarmyConnectionRow[];
}

/** Registra la SOLICITUD. No confirma nada: la confirmación debe llegar como evento agent.paused/agent.stopped. */
export async function sendRunCommand(input: { runId: string; agentKey: string; command: 'pause' | 'kill' }) {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  const sentAt = new Date().toISOString();
  const res = (await client.mutation(anyApi.serverOrchestration.ingestEvent, {
    serverSecret: c.serverSecret,
    version: 'v1.0',
    tenantId: c.tenantId,
    workspaceId: c.workspaceId,
    runId: input.runId,
    eventType: 'agent.command.sent',
    payload: { agentKey: input.agentKey, command: input.command, isMock: false, requestedVia: 'dashboard' },
    idempotencyKey: `cmd_${input.runId}_${input.agentKey}_${input.command}_${Date.now()}`,
    humanApprovalRequired: false,
  })) as { status: string; eventId: string };
  return { commandId: res.eventId, status: res.status, sentAt };
}

/** Autenticación + rate limit comunes. Devuelve una respuesta de error o null si todo bien. */
export function guardRequest(req: Request, bucket: string, limit: number): Response | null {
  const operator = swarmyOperatorStatus(req);
  if (operator === 'unauthenticated') {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 });
  }
  if (operator === 'forbidden') {
    return NextResponse.json(
      { ok: false, error: { code: 'OPERATOR_REQUIRED', message: 'Se requiere un operador autorizado.' } },
      { status: 403 }
    );
  }
  if (hitRateLimit(`swarmy:${bucket}:${getClientIp(req)}`, limit)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } }, { status: 429 });
  }
  return null;
}

export function errorResponse(err: unknown, code: string): Response {
  if (err instanceof SwarmyConfigError) {
    return NextResponse.json(
      { ok: false, error: { code: 'CONFIG_MISSING', message: err.message, missing: err.missing } },
      { status: 503 }
    );
  }
  const raw = err instanceof Error ? err.message : 'Error desconocido';
  return NextResponse.json(
    {
      ok: false,
      error: {
        code,
        message: redact(
          redact(raw, process.env.SWARMY_CONVEX_SERVER_SECRET),
          process.env.CONVEX_SERVER_SECRET
        ),
      },
    },
    { status: 500 }
  );
}

// ---------------------------------------------------------------------------
// Actividades por arnés (cola durable en Convex, ejecutadas por el worker)
// ---------------------------------------------------------------------------

export type HarnessActivityRow = {
  activityId: string;
  runId: string;
  harnessType: string;
  executionHarnessType?: string;
  agentKey?: string;
  activity: string;
  title: string;
  input?: unknown;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  summary?: unknown;
  result?: unknown;
  error?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  organizationId?: string;
  sessionId?: string;
  missionId?: string;
  taskId?: string;
  budgetReservedTokens?: number;
  claimedBy?: string;
  leaseExpiresAt?: number;
  attempt?: number;
};

export async function listTenantActivities(input: {
  organizationId?: string;
  sessionId?: string;
  runId?: string;
  harnessType?: string;
  status?: HarnessActivityRow['status'];
  agentKey?: string;
  before?: string;
  includeResult?: boolean;
  limit?: number;
} = {}): Promise<HarnessActivityRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.serverOrchestration.listHarnessActivities, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.harnessType ? { harnessType: input.harnessType } : {}),
    ...(input.status ? { status: input.status } : {}),
    ...(input.agentKey ? { agentKey: input.agentKey } : {}),
    ...(input.before ? { before: input.before } : {}),
    includeResult: input.includeResult === true,
    limit: input.limit ?? 50,
  })) as HarnessActivityRow[];
}

/** Resultado completo de UNA actividad persistida (bajo demanda). */
export async function getHarnessActivityResult(args: { activityId: string }): Promise<HarnessActivityRow | null> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
    activityId: args.activityId,
  })) as HarnessActivityRow | null;
}

export async function listRunActivities(runId: string): Promise<HarnessActivityRow[]> {
  return listTenantActivities({ runId, includeResult: true, limit: 50 });
}

export async function assignHarnessActivity(input: {
  organizationId?: string;
  sessionId?: string;
  taskId?: string;
  missionId?: string;
  agentKey?: string;
  harnessType: string;
  activity: string;
  title?: string;
  input: Record<string, unknown>;
  createdBy?: string;
}): Promise<{ activityId: string; runId: string; status: 'queued' }> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.mutation(anyApi.serverOrchestration.assignHarnessActivity, {
    serverSecret: c.serverSecret,
    tenantId: c.tenantId,
    workspaceId: c.workspaceId,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.missionId ? { missionId: input.missionId } : {}),
    ...(input.agentKey ? { agentKey: input.agentKey } : {}),
    harnessType: input.harnessType,
    activity: input.activity,
    title: input.title,
    input: input.input,
    createdBy: input.createdBy ?? 'dashboard',
  })) as { activityId: string; runId: string; status: 'queued' };
}

// ─── Capacidades (P3) ────────────────────────────────────────────────────────
// Las funciones viven en convex/extensions.ts y exigen serverSecret + actorAddress.
// El rol se resuelve en Convex desde memberships: aquí no se afirma nada.

export type SessionExtensionRow = {
  assignmentId: string;
  extensionId: string;
  key: string;
  name: string;
  type: string;
  endpointUrl?: string;
  extensionEnabled: boolean;
  assignmentEnabled: boolean;
  allowedTools: string[];
};

export async function listSessionExtensions(input: {
  organizationId?: string;
  sessionId: string;
  agentKey: string;
  actorAddress: string;
}): Promise<SessionExtensionRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.extensions.listSessionExtensionsServer, {
    serverSecret: c.serverSecret,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    actorAddress: input.actorAddress,
  })) as SessionExtensionRow[];
}

export async function enqueueExtensionInvocation(input: {
  organizationId?: string;
  sessionId: string;
  agentKey: string;
  extensionId: string;
  toolId: string;
  args: Record<string, unknown>;
  actorAddress: string;
  harnessType?: string;
  forceNew?: boolean;
}): Promise<{ activityId: string; runId: string; status: 'queued' | 'running'; idempotent: boolean }> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    tenantId: c.tenantId,
    workspaceId: c.workspaceId,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    toolId: input.toolId,
    args: input.args,
    harnessType: input.harnessType,
    ...(input.forceNew ? { forceNew: true } : {}),
  })) as { activityId: string; runId: string; status: 'queued' | 'running'; idempotent: boolean };
}

export async function resolveExtensionInvocation(input: {
  organizationId: string;
  sessionId: string;
  agentKey: string;
  extensionId: string;
  toolId: string;
}): Promise<Record<string, unknown>> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.extensions.resolveExtensionInvocationServer, {
    serverSecret: c.serverSecret,
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    toolId: input.toolId,
  })) as Record<string, unknown>;
}

export type AgentCapabilityRow = {
  extensionId: string;
  assignmentId: string | null;
  key: string;
  name: string;
  type: string;
  tools: Array<{ name: string; permission: string; requiresHumanApproval: boolean }>;
  extensionEnabled: boolean;
  assigned: boolean;
  assignmentEnabled: boolean;
  allowedTools: string[];
  updatedAt: string;
};

export async function listAgentCapabilities(input: {
  sessionId: string;
  agentKey: string;
  actorAddress: string;
}): Promise<AgentCapabilityRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.extensions.listAgentCapabilitiesServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    sessionId: input.sessionId,
    agentKey: input.agentKey,
  })) as AgentCapabilityRow[];
}

export type ExtensionRunRow = {
  activityId: string;
  runId: string;
  status: string;
  toolId: string;
  extensionKey: string;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: Record<string, unknown> | null;
};

export async function listExtensionRuns(input: {
  sessionId: string;
  agentKey: string;
  actorAddress: string;
  limit?: number;
}): Promise<ExtensionRunRow[]> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.query(anyApi.extensions.listExtensionRunsServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    tenantId: c.tenantId,
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    limit: input.limit,
  })) as ExtensionRunRow[];
}

export async function upsertExtension(input: {
  organizationId: string;
  key: string;
  name: string;
  type: 'mcp' | 'api' | 'tool' | 'skill';
  endpointUrl?: string;
  authMode?: 'none' | 'api_key';
  authHeaderName?: string;
  tools: Array<{ name: string; permission: 'read' | 'write'; requiresHumanApproval: boolean }>;
  defaultCredentialRef?: string;
  enabled: boolean;
  actorAddress: string;
}): Promise<{ extensionId: string; created: boolean }> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  return (await client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    organizationId: input.organizationId,
    key: input.key,
    name: input.name,
    type: input.type,
    ...(input.endpointUrl ? { endpointUrl: input.endpointUrl } : {}),
    ...(input.authMode ? { authMode: input.authMode } : {}),
    ...(input.authHeaderName ? { authHeaderName: input.authHeaderName } : {}),
    tools: input.tools,
    ...(input.defaultCredentialRef ? { defaultCredentialRef: input.defaultCredentialRef } : {}),
    enabled: input.enabled,
    actor: input.actorAddress.toLowerCase(),
  })) as { extensionId: string; created: boolean };
}

export async function assignExtensionToAgent(input: {
  sessionId: string;
  agentKey: string;
  extensionId: string;
  enabled: boolean;
  allowedTools: string[];
  actorAddress: string;
}): Promise<{ assignmentId: string }> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  const result = (await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    sessionId: input.sessionId,
    agentKey: input.agentKey,
    extensionId: input.extensionId,
    enabled: input.enabled,
    allowedTools: input.allowedTools,
    actor: input.actorAddress.toLowerCase(),
  })) as { assignmentId: string };
  return { assignmentId: result.assignmentId };
}

export async function setAssignmentEnabled(input: {
  assignmentId: string;
  enabled: boolean;
  actorAddress: string;
}): Promise<void> {
  const c = getSwarmyConfig();
  const client = new ConvexHttpClient(c.url);
  await client.mutation(anyApi.extensions.setAssignmentEnabledServer, {
    serverSecret: c.serverSecret,
    actorAddress: input.actorAddress,
    assignmentId: input.assignmentId,
    enabled: input.enabled,
    actor: input.actorAddress.toLowerCase(),
  });
}

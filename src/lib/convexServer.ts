import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL;
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET;

export function getClient(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing Convex URL (NEXT_PUBLIC_CONVEX_URL or CONVEX_URL).');
  return new ConvexHttpClient(CONVEX_URL);
}

export function requireServerSecret(): string {
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET in server environment.');
  return SERVER_SECRET;
}

/**
 * Resolves the default organization id for server-side Convex calls.
 * Creates the default org if it does not exist. Use this before any chat operations.
 */
export async function getDefaultOrganizationId(): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();

  let orgId: string | null = await (client as any).query('bootstrap:getDefaultOrganizationId', {
    serverSecret,
  });

  if (orgId == null) {
    orgId = await (client as any).mutation('bootstrap:createDefaultOrganizationIfMissing', {
      serverSecret,
    });
  }

  if (!orgId) throw new Error('Failed to resolve default organization.');
  return orgId;
}

/**
 * Server-only Convex chat API. Call only from API routes after requireDashboardToken.
 * Requires CONVEX_SERVER_SECRET to be set in env and in Convex deployment.
 * Optionally pass area and subArea to create the backing agent with chosen area/sub-area.
 */
export async function createChat(args: {
  title?: string;
  organizationId?: string;
  area?: 'Research' | 'Ops' | 'General';
  subArea?: 'Grants' | 'Competitors' | 'Deploy' | 'Alerts';
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());

  return await (client as any).mutation('serverChats:createChatServer', {
    title: args.title ?? 'New Chat',
    organizationId,
    serverSecret,
    area: args.area,
    subArea: args.subArea,
  });
}

export async function updateChatTitle(args: { chatId: string; title: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverChats:updateChatTitleServer', {
    chatId: args.chatId,
    title: args.title,
    serverSecret,
  });
}

/**
 * List chats for the default (or given) organization.
 */
export async function listChats(args: { organizationId?: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());

  return await (client as any).query('serverChats:listChatsServer', {
    organizationId,
    serverSecret,
  });
}

/**
 * List sub-agents (workers) for the default (or given) organization. Includes area, sub-area, status, last activity, chatId.
 */
export async function listAgents(args: { organizationId?: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());

  return await (client as any).query('serverChats:listAgentsServer', {
    organizationId,
    serverSecret,
  });
}

/**
 * Add a human message to a chat.
 */
export async function sendMessage(args: {
  chatId: string;
  content: string;
  authorId?: string;
  mentions?: Array<{ agentKey: string; name: string }>;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();

  return await (client as any).mutation('serverChats:sendMessageServer', {
    chatId: args.chatId,
    content: args.content,
    authorId: args.authorId,
    ...(args.mentions && args.mentions.length ? { mentions: args.mentions } : {}),
    serverSecret,
  });
}

/**
 * Add an agent message to a chat.
 */
export async function sendAgentMessage(args: {
  chatId: string;
  content: string;
  authorId?: string;
  /** Metacognición del turno (S06): fuentes, confianza, límites. */
  meta?: unknown;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();

  return await (client as any).mutation('serverChats:sendAgentMessageServer', {
    chatId: args.chatId,
    content: args.content,
    authorId: args.authorId ?? 'AvrilAgent',
    ...(args.meta !== undefined ? { meta: args.meta } : {}),
    serverSecret,
  });
}

/**
 * List messages for a chat.
 */
export async function listMessages(args: { chatId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();

  return await (client as any).query('serverChats:listMessagesServer', {
    chatId: args.chatId,
    serverSecret,
  });
}

/** Mensaje tal como lo consume el armado de contexto (sin meta para no inflar). */
export type ChatMessageRow = {
  _id: string;
  authorType: 'human' | 'agent';
  authorId: string;
  content: string;
  createdAt: string;
};

export type ChatMemoryRow = ChatMemorySnapshot & {
  chatId: string;
  kind: 'architect' | 'agent';
  organizationId: string | null;
  sessionId: string | null;
  agentKey: string | null;
};

type ChatScope = {
  organizationId?: string;
  sessionId?: string;
  agentKey?: string;
};

export async function getChatMemory(args: { chatId: string } & ChatScope): Promise<ChatMemoryRow> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('chatMemory:getChatMemoryServer', {
    chatId: args.chatId,
    serverSecret,
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
  });
}

/** Últimos N mensajes (ascendentes). La selección fina la hace el presupuesto de tokens. */
export async function listRecentMessages(
  args: { chatId: string; limit?: number } & ChatScope
): Promise<ChatMessageRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('chatMemory:listRecentMessagesServer', {
    chatId: args.chatId,
    serverSecret,
    limit: args.limit,
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
  });
}

/** Tramo de mensajes aún no cubierto por el resumen (solo al compactar). */
export async function listMessagesForSummary(args: {
  chatId: string;
  afterCreatedAt?: string;
  beforeCreatedAt?: string;
  limit?: number;
} & ChatScope): Promise<ChatMessageRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('chatMemory:listMessagesForSummaryServer', {
    chatId: args.chatId,
    serverSecret,
    ...(args.afterCreatedAt ? { afterCreatedAt: args.afterCreatedAt } : {}),
    ...(args.beforeCreatedAt ? { beforeCreatedAt: args.beforeCreatedAt } : {}),
    ...(args.limit ? { limit: args.limit } : {}),
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
  });
}

export type AgentToolCallInRange = {
  _id: string;
  tool: string;
  ok: boolean;
  error: string | null;
  runId: string | null;
  activityId: string | null;
  createdAt: string;
};

/** Traza real de tools dentro del tramo que se compacta (reutiliza I01). */
export async function listAgentToolCallsInRange(args: {
  chatId: string;
  afterCreatedAt?: string;
  beforeCreatedAt?: string;
  limit?: number;
} & ChatScope): Promise<AgentToolCallInRange[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('chatMemory:listAgentToolCallsInRangeServer', {
    chatId: args.chatId,
    serverSecret,
    ...(args.afterCreatedAt ? { afterCreatedAt: args.afterCreatedAt } : {}),
    ...(args.beforeCreatedAt ? { beforeCreatedAt: args.beforeCreatedAt } : {}),
    ...(args.limit ? { limit: args.limit } : {}),
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
  });
}

/** Persiste el resumen acumulativo con CAS sobre el cursor. */
export async function appendChatSummary(args: {
  chatId: string;
  summary: string;
  cursorMessageId: string;
  cursorAt: string;
  messageCount: number;
  tokens: number;
  expectedCursor: string | null;
} & ChatScope): Promise<
  | { ok: true; summaryUpdatedAt: string; cursor: string }
  | { ok: false; reason: 'cursor_mismatch'; currentCursor: string | null; currentSummary: string | null }
> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('chatMemory:appendChatSummaryServer', {
    chatId: args.chatId,
    serverSecret,
    summary: args.summary,
    cursorMessageId: args.cursorMessageId,
    cursorAt: args.cursorAt,
    messageCount: args.messageCount,
    tokens: args.tokens,
    expectedCursor: args.expectedCursor ?? '',
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
  });
}

export type OrchestrationSessionStatus = 'queued' | 'spawning' | 'active' | 'failed' | 'completed';
export type OrchestrationAgentStatus = 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';

export async function createOrchestrationSession(args: {
  organizationId?: string;
  chatId: string;
  companyName?: string;
  status?: OrchestrationSessionStatus;
  spawnRequestId?: string;
  vpsRef?: string;
  containerRef?: string;
  error?: string;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());

  return await (client as any).mutation('serverOrchestration:createSessionServer', {
    organizationId,
    chatId: args.chatId,
    companyName: args.companyName,
    status: args.status,
    spawnRequestId: args.spawnRequestId,
    vpsRef: args.vpsRef,
    containerRef: args.containerRef,
    error: args.error,
    serverSecret,
  });
}

export async function setOrchestrationSessionStatus(args: {
  sessionId: string;
  status: OrchestrationSessionStatus;
  spawnRequestId?: string;
  vpsRef?: string;
  containerRef?: string;
  error?: string;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();

  return await (client as any).mutation('serverOrchestration:setSessionStatusServer', {
    sessionId: args.sessionId,
    status: args.status,
    spawnRequestId: args.spawnRequestId,
    vpsRef: args.vpsRef,
    containerRef: args.containerRef,
    error: args.error,
    serverSecret,
  });
}

export async function appendOrchestrationEvent(args: {
  sessionId: string;
  type: string;
  payload?: unknown;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverOrchestration:appendSessionEventServer', {
    sessionId: args.sessionId,
    type: args.type,
    payload: args.payload,
    serverSecret,
  });
}

export async function upsertOrchestrationAgents(args: {
  sessionId: string;
  agents: Array<{
    agentKey: string;
    parentAgentKey?: string;
    name: string;
    role?: string;
    status: OrchestrationAgentStatus;
    x?: number;
    y?: number;
    meta?: unknown;
  }>;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverOrchestration:upsertAgentsSnapshotServer', {
    sessionId: args.sessionId,
    agents: args.agents,
    serverSecret,
  });
}

export async function setSessionOrchestrator(args: {
  sessionId: string;
  agentKey?: string | null;
}): Promise<{ ok: boolean; orchestratorAgentKey: string | null }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverOrchestration:setSessionOrchestratorServer', {
    sessionId: args.sessionId,
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
    serverSecret,
  });
}

export async function updateOrchestrationAgentStatus(args: {
  sessionId: string;
  agentKey: string;
  status: OrchestrationAgentStatus;
  name?: string;
  role?: string;
  parentAgentKey?: string;
  meta?: unknown;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverOrchestration:updateAgentStatusServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    status: args.status,
    name: args.name,
    role: args.role,
    parentAgentKey: args.parentAgentKey,
    meta: args.meta,
    serverSecret,
  });
}

export async function getOrchestrationSession(args: { sessionId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverOrchestration:getSessionServer', {
    sessionId: args.sessionId,
    serverSecret,
  });
}

export async function getOrchestrationSessionByChat(args: { chatId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverOrchestration:getSessionByChatServer', {
    chatId: args.chatId,
    serverSecret,
  });
}

export async function listOrchestrationAgents(args: { sessionId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverOrchestration:listSessionAgentsServer', {
    sessionId: args.sessionId,
    serverSecret,
  });
}

export async function listOrchestrationEvents(args: { sessionId: string; limit?: number }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverOrchestration:listSessionEventsServer', {
    sessionId: args.sessionId,
    limit: args.limit,
    serverSecret,
  });
}

export async function listOrchestrationSessions(args?: { organizationId?: string; limit?: number }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args?.organizationId ?? (await getDefaultOrganizationId());
  return await (client as any).query('serverOrchestration:listSessionsByOrgServer', {
    organizationId,
    limit: args?.limit,
    serverSecret,
  });
}

/** Identidad canónica de un agente de orquestación (la dueña de su conversación). */
export type AgentChatAgent = {
  agentKey: string;
  name: string;
  role: string | null;
  meta: unknown;
};

/** Memoria acumulativa de un chat: resumen + cursor del último mensaje cubierto. */
export type ChatMemorySnapshot = {
  /** Época del contexto conversacional; los mensajes anteriores están archivados lógicamente. */
  contextResetAt: string | null;
  summary: string | null;
  summaryUpdatedAt: string | null;
  summaryCursor: string | null;
  summaryCursorAt: string | null;
  summaryMessageCount: number;
  summaryTokens: number;
};

/** Reinicia el contexto conversacional del chat humano de un agente. */
export async function resetAgentChatContext(args: {
  sessionId: string;
  agentKey: string;
}): Promise<
  | { ok: true; chatId: string; resetAt: string }
  | { ok: false; reason: 'chat_not_found' | 'turn_running' }
> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:resetAgentChatContextServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

/** Deshace el último reinicio de contexto del chat humano del agente. */
export async function restoreAgentChatContext(args: {
  sessionId: string;
  agentKey: string;
}): Promise<
  | { ok: true; chatId: string; restoredAt: string }
  | { ok: false; reason: 'chat_not_found' | 'turn_running' }
> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:restoreAgentChatContextServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

/** Chat 1:1 existente de un agente (o null). */
export async function getAgentChat(args: {
  sessionId: string;
  agentKey: string;
}): Promise<({ chatId: string | null; agent: AgentChatAgent } & Partial<ChatMemorySnapshot>) | null> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverAgentChats:getAgentChatServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

/** Chat 1:1 del agente, creándolo si es la primera vez. */
export async function getOrCreateAgentChat(args: {
  sessionId: string;
  agentKey: string;
}): Promise<{ chatId: string; agent: AgentChatAgent } & ChatMemorySnapshot> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:getOrCreateAgentChatServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

/**
 * P3.2 — Chat operativo del run delegado. Identidad: delegationId.
 * Nunca devuelve el chat humano del binomio (sessionId, agentKey).
 */
export async function getOrCreateDelegationChat(args: {
  sessionId: string;
  agentKey: string;
  delegationId: string;
}): Promise<
  {
    chatId: string;
    agent: AgentChatAgent;
    delegationId: string;
    status: string;
    missionId: string | null;
    childBudgetTokens: number;
    reservedTokens: number;
    capsule?: unknown;
  } & ChatMemorySnapshot
> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:getOrCreateDelegationChatServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    delegationId: args.delegationId,
    serverSecret,
  });
}

/** Chat operativo existente de una delegación (sin crear). */
export async function getDelegationChat(args: {
  delegationId: string;
}): Promise<
  | ({ chatId: string; delegationId: string; sessionId: string; agentKey: string; status: string } &
      ChatMemorySnapshot)
  | null
> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverAgentChats:getDelegationChatServer', {
    delegationId: args.delegationId,
    serverSecret,
  });
}

/** Traza persistida de tools del orquestador (S03). */
export type AgentToolCallRow = {
  _id: string;
  tool: string;
  args: unknown;
  ok: boolean;
  error: string | null;
  runId: string | null;
  activityId: string | null;
  resultStorageId: string | null;
  resultSha256: string | null;
  resultBytes: number | null;
  resultPreview: string | null;
  createdAt: string;
};

export async function recordAgentToolCall(args: {
  chatId: string;
  sessionId: string;
  agentKey: string;
  tool: string;
  args: unknown;
  ok: boolean;
  error?: string;
  runId?: string;
  activityId?: string;
  resultStorageId?: string;
  resultSha256?: string;
  resultBytes?: number;
  resultPreview?: string;
}): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:recordAgentToolCallServer', {
    chatId: args.chatId,
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    tool: args.tool,
    args: args.args ?? {},
    ok: args.ok,
    error: args.error,
    runId: args.runId,
    activityId: args.activityId,
    resultStorageId: args.resultStorageId,
    resultSha256: args.resultSha256,
    resultBytes: args.resultBytes,
    resultPreview: args.resultPreview,
    serverSecret,
  });
}

export async function listAgentToolCalls(args: {
  chatId: string;
  limit?: number;
}): Promise<AgentToolCallRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverAgentChats:listAgentToolCallsServer', {
    chatId: args.chatId,
    limit: args.limit ?? 20,
    serverSecret,
  })) as AgentToolCallRow[];
  return Array.isArray(rows) ? rows : [];
}

/** Propuestas de ejecución persistidas (punto 2). */
export type AgentToolProposalRow = {
  _id: string;
  tool: string;
  args: unknown;
  summary: string;
  status: 'pending' | 'executing' | 'executed' | 'failed' | 'cancelled' | 'expired';
  result: unknown;
  error: string | null;
  createdAt: string;
  expiresAt: number;
};

export type ClaimedAgentProposal = {
  _id: string;
  chatId: string;
  sessionId: string;
  organizationId: string;
  agentKey: string;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
};

export type ClaimProposalResult =
  | { ok: true; proposal: ClaimedAgentProposal }
  | { ok: false; reason: 'not_found' | 'not_pending' | 'expired' | 'mismatch'; status?: string };

export async function createAgentToolProposal(args: {
  chatId: string;
  agentKey: string;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
}): Promise<{ proposalId: string; expiresAt: number }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:createAgentToolProposalServer', {
    chatId: args.chatId,
    agentKey: args.agentKey,
    tool: args.tool,
    args: args.args,
    summary: args.summary,
    serverSecret,
  });
}

export async function claimAgentToolProposal(args: {
  proposalId: string;
  sessionId: string;
  agentKey: string;
}): Promise<ClaimProposalResult> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:claimAgentToolProposalServer', {
    proposalId: args.proposalId,
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

export async function finishAgentToolProposal(args: {
  proposalId: string;
  status: 'executed' | 'failed';
  result?: unknown;
  error?: string;
}): Promise<{ ok: boolean; status?: string; reason?: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:finishAgentToolProposalServer', {
    proposalId: args.proposalId,
    status: args.status,
    ...(args.result !== undefined ? { result: args.result } : {}),
    ...(args.error ? { error: args.error } : {}),
    serverSecret,
  });
}

export async function cancelAgentToolProposal(args: {
  proposalId: string;
  sessionId: string;
  agentKey: string;
}): Promise<{ ok: boolean; status?: string; reason?: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverAgentChats:cancelAgentToolProposalServer', {
    proposalId: args.proposalId,
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  });
}

export async function listAgentToolProposals(args: {
  chatId: string;
  status?: string;
  limit?: number;
}): Promise<AgentToolProposalRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverAgentChats:listAgentToolProposalsServer', {
    chatId: args.chatId,
    ...(args.status ? { status: args.status } : {}),
    limit: args.limit ?? 20,
    serverSecret,
  })) as AgentToolProposalRow[];
  return Array.isArray(rows) ? rows : [];
}

/** Intención estratégica y particulares por arnés. */
export type SessionIntentions = {
  strategic: string | null;
  harness: Record<string, string>;
  updatedAt: string | null;
};

export async function getSessionIntentions(args: { sessionId: string }): Promise<SessionIntentions> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverIntentions:getIntentionsServer', {
    sessionId: args.sessionId,
    serverSecret,
  });
}

export async function setSessionStrategy(args: {
  sessionId: string;
  strategic?: string;
  harnessIntentions?: Array<{ harnessType: string; body: string }>;
  source: 'user' | 'orchestrator' | 'harness';
  updatedBy?: string;
}): Promise<SessionIntentions> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverIntentions:setStrategyServer', {
    sessionId: args.sessionId,
    ...(args.strategic !== undefined ? { strategic: args.strategic } : {}),
    ...(args.harnessIntentions !== undefined ? { harnessIntentions: args.harnessIntentions } : {}),
    source: args.source,
    ...(args.updatedBy ? { updatedBy: args.updatedBy } : {}),
    serverSecret,
  });
}

export async function setSessionHarnessIntention(args: {
  sessionId: string;
  harnessType: string;
  body: string;
  source: 'user' | 'orchestrator' | 'harness';
  updatedBy?: string;
}): Promise<{ harnessType: string; body: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverIntentions:setHarnessIntentionServer', {
    sessionId: args.sessionId,
    harnessType: args.harnessType,
    body: args.body,
    source: args.source,
    ...(args.updatedBy ? { updatedBy: args.updatedBy } : {}),
    serverSecret,
  });
}

/** Metacognition v0.1 (host storage). */
export type MetacognitionStateRow = {
  agentKey: string;
  enabled: boolean;
  cadenceMs: number;
  lastCycleAt: string | null;
  lastProcessedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  leaseOwner: string | null;
  leaseExpiresAt: number | null;
};

export type MetacognitionLessonRow = {
  _id: string;
  lesson: string;
  status: 'tentative' | 'observed';
  sourceCycleId: string;
  experienceRefs: string[];
  createdAt: string;
};

export type MetacognitionExperienceRow = {
  _id: string;
  role: string;
  authorId: string;
  content: string;
  createdAt: string;
};

export async function enableMetacognition(args: {
  sessionId: string;
  agentKey: string;
  enabled: boolean;
  cadenceMs?: number;
}): Promise<{ enabled: boolean; cadenceMs: number }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverMetacognition:enableMetacognitionServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    enabled: args.enabled,
    ...(args.cadenceMs !== undefined ? { cadenceMs: args.cadenceMs } : {}),
    serverSecret,
  });
}

export async function listMetacognitionStates(args: {
  sessionId: string;
}): Promise<MetacognitionStateRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverMetacognition:listMetacognitionStatesServer', {
    sessionId: args.sessionId,
    serverSecret,
  })) as MetacognitionStateRow[];
  return Array.isArray(rows) ? rows : [];
}

export async function getMetacognitionLessons(args: {
  sessionId: string;
  agentKey: string;
}): Promise<MetacognitionLessonRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverMetacognition:getMetacognitionLessonsServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  })) as MetacognitionLessonRow[];
  return Array.isArray(rows) ? rows : [];
}

export type MetacognitionClaim =
  | { ok: true; cycleId: string; cursor: string | null; cadenceMs: number }
  | { ok: false; reason: 'disabled' | 'leased' | 'not_due' };

export async function claimMetacognitionCycle(args: {
  sessionId: string;
  agentKey: string;
  leaseOwner: string;
}): Promise<MetacognitionClaim> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverMetacognition:claimMetacognitionCycleServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    leaseOwner: args.leaseOwner,
    serverSecret,
  });
}

export async function listMetacognitionExperience(args: {
  sessionId: string;
  agentKey: string;
  since?: string | null;
  limit?: number;
  tenantId?: string | null;
}): Promise<MetacognitionExperienceRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverMetacognition:listMetacognitionExperienceServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    ...(args.since ? { since: args.since } : {}),
    limit: args.limit ?? 12,
    ...(args.tenantId ? { tenantId: args.tenantId } : {}),
    serverSecret,
  })) as MetacognitionExperienceRow[];
  return Array.isArray(rows) ? rows : [];
}

export async function skipMetacognitionCycle(args: {
  cycleId: string;
  leaseOwner: string;
  inputCount: number;
}): Promise<{ ok: boolean; reason?: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverMetacognition:skipMetacognitionCycleServer', {
    cycleId: args.cycleId,
    leaseOwner: args.leaseOwner,
    inputCount: args.inputCount,
    serverSecret,
  });
}

export async function completeMetacognitionCycle(args: {
  cycleId: string;
  leaseOwner: string;
  lessons: Array<{ lesson: string; status: 'tentative' | 'observed'; experienceRefs?: string[] }>;
  cursorAfter: string;
  inputCount: number;
  model?: string;
}): Promise<{ ok: boolean; added?: number; active?: number; reason?: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverMetacognition:completeMetacognitionCycleServer', {
    cycleId: args.cycleId,
    leaseOwner: args.leaseOwner,
    lessons: args.lessons,
    cursorAfter: args.cursorAfter,
    inputCount: args.inputCount,
    ...(args.model ? { model: args.model } : {}),
    serverSecret,
  });
}

export async function failMetacognitionCycle(args: {
  cycleId: string;
  leaseOwner: string;
  error: string;
  inferenceCalls: number;
  inputCount: number;
}): Promise<{ ok: boolean; reason?: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverMetacognition:failMetacognitionCycleServer', {
    cycleId: args.cycleId,
    leaseOwner: args.leaseOwner,
    error: args.error,
    inferenceCalls: args.inferenceCalls,
    inputCount: args.inputCount,
    serverSecret,
  });
}

export type MetacognitionCycleRow = {
  _id: string;
  status: 'running' | 'success' | 'skipped' | 'failed';
  inferenceCalls: number;
  inputCount: number;
  cursorAfter: string | null;
  model: string | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export async function listMetacognitionCycles(args: {
  sessionId: string;
  agentKey: string;
  limit?: number;
}): Promise<MetacognitionCycleRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('serverMetacognition:listMetacognitionCyclesServer', {
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    limit: args.limit ?? 10,
    serverSecret,
  })) as MetacognitionCycleRow[];
  return Array.isArray(rows) ? rows : [];
}

export async function getControlPlaneState(args: { organizationId?: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());
  return await (client as any).query('serverControlPlane:getControlPlaneStateServer', {
    organizationId,
    serverSecret,
  });
}

export async function ensureWalletUser(walletAddress: string): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const normalized = walletAddress.trim().toLowerCase();
  return await (client as any).mutation('serverUsers:ensureWalletUserServer', {
    walletAddress: normalized,
    serverSecret,
  });
}

export async function createFounderIdea(args: {
  organizationId?: string;
  founderUserId?: string;
  founderWallet?: string;
  title: string;
  ideaText: string;
  targetUser?: string;
  problem?: string;
  monetizationPreference?: string;
  businessModelPreference?: string;
  desiredAutomationLevel?: string;
  skillsResources?: string;
  timeAvailable?: string;
  country?: string;
  language?: string;
  channelPreferences?: string[];
  riskTolerance?: string;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args.organizationId ?? (await getDefaultOrganizationId());
  return await (client as any).mutation('serverFounder:createFounderIdeaServer', {
    organizationId,
    founderUserId: args.founderUserId,
    founderWallet: args.founderWallet,
    title: args.title,
    ideaText: args.ideaText,
    targetUser: args.targetUser,
    problem: args.problem,
    monetizationPreference: args.monetizationPreference,
    businessModelPreference: args.businessModelPreference,
    desiredAutomationLevel: args.desiredAutomationLevel,
    skillsResources: args.skillsResources,
    timeAvailable: args.timeAvailable,
    country: args.country,
    language: args.language,
    channelPreferences: args.channelPreferences,
    riskTolerance: args.riskTolerance,
    serverSecret,
  });
}

export async function selectCompanyOption(args: {
  ideaId: string;
  selectedOptionKey: string;
  selectedProfile: 'conservative' | 'balanced' | 'ambitious';
  rationale?: string;
  selectedByUserId?: string;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverFounder:selectCompanyOptionServer', {
    ideaId: args.ideaId,
    selectedOptionKey: args.selectedOptionKey,
    selectedProfile: args.selectedProfile,
    rationale: args.rationale,
    selectedByUserId: args.selectedByUserId,
    serverSecret,
  });
}

export async function generateFounderBrief(args: { ideaId?: string }) {
  const client = getClient();
  return await (client as any).action('founderGeneration:generateFounderBrief', {
    ideaId: args.ideaId,
  });
}

export async function generateCompanyOptions(args: { ideaId?: string }) {
  const client = getClient();
  return await (client as any).action('founderGeneration:generateCompanyOptions', {
    ideaId: args.ideaId,
  });
}

export async function generateBusinessBlueprint(args: { ideaId?: string }) {
  const client = getClient();
  return await (client as any).action('founderGeneration:generateBusinessBlueprint', {
    ideaId: args.ideaId,
  });
}

export async function generateIgnitionPrompt(args: { ideaId?: string }) {
  const client = getClient();
  return await (client as any).action('founderGeneration:generateIgnitionPrompt', {
    ideaId: args.ideaId,
  });
}

export async function deployOpenClawInstance(args: { ideaId?: string }) {
  const client = getClient();
  return await (client as any).action('deployments:deployOpenClawInstance', {
    ideaId: args.ideaId,
  });
}

export async function upsertChatIgnitionDraft(args: {
  organizationId: string;
  chatId: string;
  phase?: string;
  captured?: unknown;
  ignitionPrompt?: string;
  handoffPayload?: unknown;
  lastArchitectPayload?: unknown;
  nextStatus: 'collecting' | 'ready';
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverChatIgnition:upsertChatIgnitionDraftServer', {
    organizationId: args.organizationId,
    chatId: args.chatId,
    serverSecret,
    phase: args.phase,
    captured: args.captured,
    ignitionPrompt: args.ignitionPrompt,
    handoffPayload: args.handoffPayload,
    lastArchitectPayload: args.lastArchitectPayload,
    nextStatus: args.nextStatus,
  });
}

export async function getChatIgnitionDraft(args: { chatId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).query('serverChatIgnition:getChatIgnitionDraftServer', {
    chatId: args.chatId,
    serverSecret,
  });
}

export async function markChatIgnitionSpawned(args: { chatId: string; sessionId: string }) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return await (client as any).mutation('serverChatIgnition:markChatIgnitionSpawnedServer', {
    chatId: args.chatId,
    sessionId: args.sessionId,
    serverSecret,
  });
}

export async function healOrchestrationSessionNames(args?: {
  organizationId?: string;
  limit?: number;
}) {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const organizationId = args?.organizationId ?? (await getDefaultOrganizationId());
  return await (client as any).mutation('serverOrchestration:healSessionDisplayNamesServer', {
    organizationId,
    limit: args?.limit,
    serverSecret,
  });
}

/**
 * Crea una sesión de trabajo vacía en la organización activa (Flujo 03).
 * Sin blueprints, sin agentes provisionados, sin launcher.
 */
export async function createSessionFromScratch(input: {
  organizationId: string;
  actorAddress: string;
  name: string;
  purpose?: string;
}): Promise<{ sessionId: string; chatId: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('sessions:createSessionFromScratchServer', {
    serverSecret,
    actorAddress: input.actorAddress,
    organizationId: input.organizationId,
    name: input.name,
    purpose: input.purpose,
  })) as { sessionId: string; chatId: string };
}

/** Danger Zone: borra una sesión y su trabajo asociado (owner/admin). */
export async function deleteSession(input: {
  organizationId: string;
  sessionId: string;
  actorAddress: string;
}): Promise<{ ok: true; sessionId: string; counts: Record<string, number> }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('sessions:deleteSessionServer', {
    serverSecret,
    organizationId: input.organizationId,
    sessionId: input.sessionId,
    actorAddress: input.actorAddress,
  })) as { ok: true; sessionId: string; counts: Record<string, number> };
}

/** Registra el orquestador nativo o un arnés en una sesión (Flujo 04). */
export async function addNativeAgent(input: {
  sessionId: string;
  kind: 'orchestrator' | 'support' | 'b2b' | 'prospecting' | 'marketing' | 'research';
  actorAddress: string;
}): Promise<{ agentKey: string; created: boolean }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('nativeAgents:addNativeAgentServer', {
    serverSecret,
    actorAddress: input.actorAddress,
    sessionId: input.sessionId,
    kind: input.kind,
  })) as { agentKey: string; created: boolean };
}

// ── Artefactos de herramientas (I02 endurecido) ─────────────────────────────

export type ToolArtifactRef = {
  storageId: string;
  sha256: string | null;
  bytes: number | null;
  preview: string | null;
  tool: string;
  createdAt: string;
};

/** URL de subida ligada a un chat/sesión/agente ya validados en Convex. */
export async function createToolArtifactUpload(args: {
  chatId: string;
  sessionId: string;
  agentKey: string;
}): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const result = (await (client as any).mutation('artifacts:createToolArtifactUploadServer', {
    chatId: args.chatId,
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    serverSecret,
  })) as { uploadUrl?: string };
  if (!result?.uploadUrl) throw new Error('Convex no devolvió una URL de subida.');
  return result.uploadUrl;
}

/** Resuelve `ref` (agentToolCalls._id) a su artefacto, validando alcance. */
export async function getToolArtifactRef(args: {
  chatId: string;
  sessionId: string;
  agentKey: string;
  ref: string;
}): Promise<ToolArtifactRef> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).query('artifacts:getToolArtifactRefServer', {
    chatId: args.chatId,
    sessionId: args.sessionId,
    agentKey: args.agentKey,
    ref: args.ref,
    serverSecret,
  })) as ToolArtifactRef;
}

/** Lee un slice del artefacto desde Convex storage. */
export async function readToolArtifactStorage(args: {
  storageId: string;
  offset: number;
  limit: number;
}): Promise<{
  content: string;
  offset: number;
  limit: number;
  totalChars: number;
  nextOffset: number;
  done: boolean;
}> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).action('artifacts:readToolArtifactServer', {
    storageId: args.storageId,
    offset: args.offset,
    limit: args.limit,
    serverSecret,
  })) as {
    content: string;
    offset: number;
    limit: number;
    totalChars: number;
    nextOffset: number;
    done: boolean;
  };
}

// ── Telemetría de inferencia (I02 endurecido) ───────────────────────────────

export type InferenceUsageInput = {
  organizationId: string;
  sessionId?: string;
  chatId?: string;
  agentKey?: string;
  turnId: string;
  step: number;
  kind: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  estimatedPromptTokens: number;
  nativeTools?: boolean;
  toolSchemaTokens?: number;
  costUsd?: number;
  contextBreakdown?: {
    system: number;
    tools: number;
    summary: number;
    history: number;
    loop: number;
    message: number;
    overhead: number;
  };
  latencyMs: number;
  ok: boolean;
  errorCode?: string;
};

export async function recordInferenceUsage(args: InferenceUsageInput): Promise<string> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('inferenceUsage:recordInferenceUsageServer', {
    serverSecret,
    organizationId: args.organizationId,
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.chatId ? { chatId: args.chatId } : {}),
    ...(args.agentKey ? { agentKey: args.agentKey } : {}),
    turnId: args.turnId,
    step: args.step,
    kind: args.kind,
    provider: args.provider,
    model: args.model,
    promptTokens: args.promptTokens,
    completionTokens: args.completionTokens,
    totalTokens: args.totalTokens,
    ...(args.cachedTokens ? { cachedTokens: args.cachedTokens } : {}),
    estimatedPromptTokens: args.estimatedPromptTokens,
    ...(args.nativeTools !== undefined ? { nativeTools: args.nativeTools } : {}),
    ...(args.toolSchemaTokens !== undefined ? { toolSchemaTokens: args.toolSchemaTokens } : {}),
    ...(args.costUsd !== undefined ? { costUsd: args.costUsd } : {}),
    ...(args.contextBreakdown ? { contextBreakdown: args.contextBreakdown } : {}),
    latencyMs: args.latencyMs,
    ok: args.ok,
    ...(args.errorCode ? { errorCode: args.errorCode } : {}),
  })) as string;
}

export type InferenceUsageRow = InferenceUsageInput & {
  _id: string;
  createdAt: string;
};

export async function listInferenceUsage(args: {
  organizationId: string;
  sessionId?: string;
  chatId?: string;
  turnId?: string;
  limit?: number;
}): Promise<InferenceUsageRow[]> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  const rows = (await (client as any).query('inferenceUsage:listInferenceUsageServer', {
    serverSecret,
    organizationId: args.organizationId,
    ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    ...(args.chatId ? { chatId: args.chatId } : {}),
    ...(args.turnId ? { turnId: args.turnId } : {}),
    limit: args.limit ?? 100,
  })) as InferenceUsageRow[];
  return Array.isArray(rows) ? rows : [];
}

// ---------------------------------------------------------------------------
// R3 — Perfiles Custom de Research (organización autenticada; versión servidor)
// ---------------------------------------------------------------------------

export type ResearchProfileRow = {
  _id?: string;
  id?: string;
  organizationId: string;
  profileId: string;
  version: number;
  label: string;
  checks: Array<{ key: string; description: string }>;
  questions: string[];
  preferredSources: string[];
  criteria: string[];
  restrictions: string[];
  deliverables: string[];
  createdBy: string;
  createdAt: string;
};

export async function listResearchProfiles(organizationId: string): Promise<ResearchProfileRow[]> {
  const client = getClient();
  return (await (client as any).query('researchProfiles:listResearchProfilesServer', {
    serverSecret: requireServerSecret(),
    organizationId,
  })) as ResearchProfileRow[];
}

export async function saveResearchProfile(args: {
  organizationId: string;
  actorAddress: string;
  profileId: string;
  label: string;
  checks: Array<{ key: string; description: string }>;
  questions: string[];
  preferredSources: string[];
  criteria: string[];
  restrictions: string[];
  deliverables: string[];
}): Promise<ResearchProfileRow> {
  const client = getClient();
  return (await (client as any).mutation('researchProfiles:saveResearchProfileServer', {
    serverSecret: requireServerSecret(),
    ...args,
  })) as ResearchProfileRow;
}

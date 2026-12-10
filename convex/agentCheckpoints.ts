import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const runtimeValidator = v.object({
  completedToolCalls: v.array(
    v.object({
      signature: v.string(),
      tool: v.string(),
      toolCallId: v.optional(v.string()),
      agentToolCallId: v.optional(v.string()),
      ok: v.boolean(),
      activityId: v.optional(v.string()),
      runId: v.optional(v.string()),
      artifactRef: v.optional(v.string()),
      summary: v.optional(v.string()),
    }),
  ),
  pendingApprovals: v.array(
    v.object({ id: v.string(), tool: v.string(), summary: v.string() }),
  ),
  observationRefs: v.array(v.string()),
});

const modelStateValidator = v.object({
  goal: v.string(),
  planSummary: v.optional(v.string()),
  nextSteps: v.array(v.string()),
  lastError: v.optional(
    v.object({
      code: v.string(),
      tool: v.string(),
      path: v.optional(v.string()),
      expected: v.optional(v.string()),
      received: v.optional(v.string()),
      hint: v.optional(v.string()),
    }),
  ),
});

export const createAgentCheckpointServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    chatId: v.id('chats'),
    agentKey: v.string(),
    turnId: v.string(),
    sequence: v.number(),
    status: v.string(),
    runtime: runtimeValidator,
    modelState: modelStateValidator,
    contextHash: v.string(),
    budget: v.any(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    /**
     * Un checkpoint solo puede pertenecer a un workspace/sesión/chat vivos.
     * Esto cierra la ventana en la que un turno ya iniciado intenta escribir
     * después de que el workspace o la sesión fueron eliminados.
     */
    const organization = requireEntity(await ctx.db.get(args.organizationId), 'Organization');
    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    if (String(session.organizationId) !== String(organization._id)) {
      throw new Error('checkpoint_org_mismatch');
    }
    if (String(chat.orchestrationSessionId ?? '') !== String(args.sessionId)) {
      throw new Error('checkpoint_session_mismatch');
    }
    if (chat.organizationId && String(chat.organizationId) !== String(organization._id)) {
      throw new Error('checkpoint_chat_org_mismatch');
    }

    const now = new Date().toISOString();
    return await ctx.db.insert('agentCheckpoints', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      chatId: args.chatId,
      agentKey: args.agentKey.slice(0, 128),
      turnId: args.turnId,
      sequence: Math.max(0, Math.trunc(args.sequence)),
      status: args.status.slice(0, 32),
      runtime: args.runtime,
      modelState: args.modelState,
      contextHash: args.contextHash.slice(0, 128),
      budget: args.budget,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateAgentCheckpointServer = mutation({
  args: {
    serverSecret: v.string(),
    checkpointId: v.id('agentCheckpoints'),
    status: v.optional(v.string()),
    runtime: v.optional(runtimeValidator),
    modelState: v.optional(modelStateValidator),
    contextHash: v.optional(v.string()),
    budget: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const current = await ctx.db.get(args.checkpointId);
    if (!current) throw new Error('Checkpoint not found.');
    await ctx.db.patch(args.checkpointId, {
      ...(args.status ? { status: args.status.slice(0, 32) } : {}),
      ...(args.runtime ? { runtime: args.runtime } : {}),
      ...(args.modelState ? { modelState: args.modelState } : {}),
      ...(args.contextHash ? { contextHash: args.contextHash.slice(0, 128) } : {}),
      ...(args.budget !== undefined ? { budget: args.budget } : {}),
      updatedAt: new Date().toISOString(),
    });
    return args.checkpointId;
  },
});

export const getLatestAgentCheckpointServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    status: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = await ctx.db.get(args.chatId);
    const resetAt =
      chat && typeof (chat as any).contextResetAt === 'string' && (chat as any).contextResetAt
        ? String((chat as any).contextResetAt)
        : null;
    const rows = await ctx.db
      .query('agentCheckpoints')
      .withIndex('by_chat_createdAt', (q) => q.eq('chatId', args.chatId))
      .order('desc')
      .take(20);
    const filtered = rows
      .filter((row) => !resetAt || row.createdAt > resetAt)
      .filter((row) => (args.status ? row.status === args.status : true));
    const row = filtered[0];
    if (!row) return null;
    return {
      _id: row._id,
      organizationId: row.organizationId,
      sessionId: row.sessionId,
      chatId: row.chatId,
      agentKey: row.agentKey,
      turnId: row.turnId,
      sequence: row.sequence,
      status: row.status,
      runtime: row.runtime,
      modelState: row.modelState,
      contextHash: row.contextHash,
      budget: row.budget,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  },
});

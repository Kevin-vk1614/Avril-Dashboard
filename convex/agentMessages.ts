/**
 * Comunicación interna (I05).
 *
 * Mensajes entre humano y agentes, orquestador y especialistas, y especialistas
 * autorizados dentro de la misma sesión/workspace. Es store-and-forward: NO es
 * una cola de ejecución. La ejecución sigue viviendo en `harnessActivities`.
 *
 * Cada mensaje declara remitente, destinatario, propósito, contexto explícito,
 * profundidad y trazabilidad. Un mensaje nunca autoriza acciones externas.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';
import { requireOrgRole } from './lib/extensionAccess';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const MAX_BODY_CHARS = 4_000;
const MAX_SUBJECT_CHARS = 200;
const MAX_CONTEXT_BYTES = 16_000;
const MAX_DEPTH = 2;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const purposeValidator = v.union(
  v.literal('mention'),
  v.literal('consult'),
  v.literal('share'),
  v.literal('collaboration'),
  v.literal('delegation_request'),
  v.literal('reply'),
  v.literal('result')
);

const statusValidator = v.union(
  v.literal('sent'),
  v.literal('delivered'),
  v.literal('acknowledged'),
  v.literal('answered'),
  v.literal('declined'),
  v.literal('expired'),
  v.literal('blocked')
);

function safeKey(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value.trim());
}

function messagePublic(row: any) {
  return {
    _id: String(row._id),
    threadId: row.threadId,
    parentMessageId: row.parentMessageId ?? null,
    correlationId: row.correlationId,
    fromKind: row.fromKind,
    fromAgentKey: row.fromAgentKey ?? null,
    fromAddress: row.fromAddress ?? null,
    toAgentKey: row.toAgentKey,
    purpose: row.purpose,
    subject: row.subject ?? null,
    body: row.body,
    contextRefs: row.contextRefs ?? null,
    status: row.status,
    depth: row.depth,
    requiresReply: row.requiresReply === true,
    sourceMessageId: row.sourceMessageId ?? null,
    metadata: row.metadata ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function agentInSession(ctx: any, sessionId: any, agentKey: string) {
  return await ctx.db
    .query('orchestrationAgents')
    .withIndex('by_session_agentKey', (q: any) => q.eq('sessionId', sessionId).eq('agentKey', agentKey))
    .first();
}

function isExternal(agent: any): boolean {
  const meta = agent?.meta && typeof agent.meta === 'object' ? agent.meta : {};
  return Boolean(meta.external && (meta.external.connected !== undefined || meta.external.seatRef));
}

export const createAgentMessageServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    organizationId: v.optional(v.id('organizations')),
    fromKind: v.union(v.literal('human'), v.literal('agent')),
    fromAgentKey: v.optional(v.string()),
    fromAddress: v.optional(v.string()),
    toAgentKey: v.string(),
    purpose: purposeValidator,
    subject: v.optional(v.string()),
    body: v.string(),
    contextRefs: v.optional(v.any()),
    threadId: v.optional(v.string()),
    parentMessageId: v.optional(v.id('agentMessages')),
    correlationId: v.optional(v.string()),
    sourceMessageId: v.optional(v.string()),
    requiresReply: v.optional(v.boolean()),
    metadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    if (args.organizationId && session.organizationId !== args.organizationId) {
      throw new Error('session_org_mismatch');
    }
    if (!safeKey(args.toAgentKey)) throw new Error('invalid_to_agent');
    const toAgentKey = args.toAgentKey.trim().toLowerCase();
    const toAgent = await agentInSession(ctx, args.sessionId, toAgentKey);
    if (!toAgent) throw new Error('to_agent_not_in_session');
    if (isExternal(toAgent)) throw new Error('external_agent_not_supported');

    if (args.fromKind === 'agent') {
      if (!safeKey(args.fromAgentKey)) throw new Error('invalid_from_agent');
      const fromAgentKey = args.fromAgentKey.trim().toLowerCase();
      const fromAgent = await agentInSession(ctx, args.sessionId, fromAgentKey);
      if (!fromAgent) throw new Error('from_agent_not_in_session');
      if (fromAgentKey === toAgentKey) throw new Error('self_message_not_allowed');
    } else {
      if (!args.fromAddress) throw new Error('missing_from_address');
      await requireOrgRole(ctx, session.organizationId, args.fromAddress, 'operator');
    }

    const body = args.body.trim();
    if (!body) throw new Error('empty_body');
    if (body.length > MAX_BODY_CHARS) throw new Error('body_too_large');
    const subject = args.subject?.trim().slice(0, MAX_SUBJECT_CHARS);
    const contextJson = JSON.stringify(args.contextRefs ?? {});
    if (contextJson.length > MAX_CONTEXT_BYTES) throw new Error('context_too_large');

    let depth = 1;
    let threadId = args.threadId?.trim() || '';
    let correlationId = args.correlationId?.trim() || '';
    if (args.parentMessageId) {
      const parent = await ctx.db.get(args.parentMessageId);
      if (!parent || parent.sessionId !== args.sessionId) throw new Error('parent_not_in_session');
      depth = parent.depth + 1;
      if (depth > MAX_DEPTH) throw new Error('max_thread_depth');
      threadId = threadId || parent.threadId;
      correlationId = correlationId || parent.correlationId;
    }
    if (!threadId) {
      threadId = `thr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }
    if (!correlationId) {
      correlationId = `cor_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const messageId = await ctx.db.insert('agentMessages', {
      organizationId: session.organizationId,
      sessionId: args.sessionId,
      threadId,
      ...(args.parentMessageId ? { parentMessageId: args.parentMessageId } : {}),
      correlationId,
      fromKind: args.fromKind,
      ...(args.fromKind === 'agent' && args.fromAgentKey
        ? { fromAgentKey: args.fromAgentKey.trim().toLowerCase() }
        : {}),
      ...(args.fromAddress ? { fromAddress: args.fromAddress.toLowerCase() } : {}),
      toAgentKey,
      purpose: args.purpose,
      ...(subject ? { subject } : {}),
      body,
      ...(args.contextRefs !== undefined ? { contextRefs: args.contextRefs } : {}),
      status: 'sent',
      depth,
      requiresReply: args.requiresReply === true,
      expiresAt: now + TTL_MS,
      ...(args.sourceMessageId ? { sourceMessageId: args.sourceMessageId } : {}),
      ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await ctx.db.insert('agentMessageEvents', {
      messageId,
      sessionId: args.sessionId,
      type: 'agent.message.sent',
      actor: args.fromKind === 'agent' ? `agent:${args.fromAgentKey}` : `human:${args.fromAddress}`,
      payload: {
        threadId,
        purpose: args.purpose,
        toAgentKey,
        correlationId,
        depth,
      },
      createdAt: nowIso,
    });

    const created = await ctx.db.get(messageId);
    return messagePublic(created);
  },
});

export const updateAgentMessageStatusServer = mutation({
  args: {
    serverSecret: v.string(),
    messageId: v.id('agentMessages'),
    status: statusValidator,
    actor: v.string(),
    metadata: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const message = requireEntity(await ctx.db.get(args.messageId), 'Agent message');
    const now = new Date().toISOString();
    await ctx.db.patch(args.messageId, {
      status: args.status,
      updatedAt: now,
      ...(args.metadata !== undefined
        ? { metadata: { ...(message.metadata ?? {}), ...(args.metadata as Record<string, unknown>) } }
        : {}),
    });
    await ctx.db.insert('agentMessageEvents', {
      messageId: args.messageId,
      sessionId: message.sessionId,
      type: `agent.message.${args.status}`,
      actor: args.actor,
      payload: args.metadata ?? null,
      createdAt: now,
    });
    return messagePublic({ ...message, status: args.status, updatedAt: now, ...(args.metadata !== undefined ? { metadata: { ...(message.metadata ?? {}), ...(args.metadata as Record<string, unknown>) } } : {}) });
  },
});

export const listAgentMessagesServer = query({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    direction: v.union(v.literal('inbox'), v.literal('sent'), v.literal('thread'), v.literal('session')),
    agentKey: v.optional(v.string()),
    threadId: v.optional(v.string()),
    limit: v.optional(v.number()),
    status: v.optional(statusValidator),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const take = Math.max(1, Math.min(args.limit ?? 40, 100));

    let rows: any[] = [];
    if (args.direction === 'thread') {
      if (!args.threadId) throw new Error('thread_id_required');
      rows = await ctx.db
        .query('agentMessages')
        .withIndex('by_thread', (q) => q.eq('threadId', args.threadId as string))
        .order('asc')
        .take(take);
      rows = rows.filter((row) => row.sessionId === args.sessionId);
    } else if (args.direction === 'inbox') {
      if (!safeKey(args.agentKey)) throw new Error('agent_key_required');
      rows = await ctx.db
        .query('agentMessages')
        .withIndex('by_session_to', (q) =>
          q.eq('sessionId', args.sessionId).eq('toAgentKey', args.agentKey as string)
        )
        .order('desc')
        .take(take);
    } else if (args.direction === 'sent') {
      if (!safeKey(args.agentKey)) throw new Error('agent_key_required');
      rows = await ctx.db
        .query('agentMessages')
        .withIndex('by_session_from', (q) =>
          q.eq('sessionId', args.sessionId).eq('fromAgentKey', args.agentKey as string)
        )
        .order('desc')
        .take(take);
    } else {
      rows = await ctx.db
        .query('agentMessages')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', args.sessionId))
        .order('desc')
        .take(take);
    }

    if (args.status) rows = rows.filter((row) => row.status === args.status);
    return rows.reverse().map(messagePublic);
  },
});

export const listAgentMessageEventsServer = query({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const take = Math.max(1, Math.min(args.limit ?? 60, 200));
    const rows = await ctx.db
      .query('agentMessageEvents')
      .withIndex('by_session', (q) => q.eq('sessionId', args.sessionId))
      .order('desc')
      .take(take);
    return rows.reverse();
  },
});

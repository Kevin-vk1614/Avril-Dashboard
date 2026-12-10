import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';
import { ensureWebFetchCapability } from './lib/onboarding';
import { isHumanAgentChat, isRunChat } from './lib/chatScope';

/**
 * Conversaciones por agente (S01).
 *
 * Cada agente del Agent Office (identificado por `orchestrationAgents.agentKey`
 * dentro de una sesión) tiene su propio chat 1:1 en la tabla `chats`:
 *   kind='agent', orchestrationSessionId=<session>, agentKey=<agentKey>.
 *
 * El chat NO reutiliza el hilo del fundador (ese sigue siendo kind='architect')
 * y NO crea filas en `agents` (esa tabla es el registro de workers por chat).
 * La identidad del agente sale siempre de `orchestrationAgents`, validada aquí
 * en el servidor: el cliente no puede inventar un agentKey ajeno a la sesión.
 */

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function requireSafeKey(value: string, field: string) {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new Error(`Identificador inválido para ${field}.`);
  }
}

const agentSnapshot = (agent: {
  agentKey: string;
  name: string;
  role?: string;
  meta?: unknown;
}) => ({
  agentKey: agent.agentKey,
  name: agent.name,
  role: agent.role ?? null,
  meta: agent.meta ?? null,
});

const contextResetAt = (chat: any): string | null =>
  typeof chat?.contextResetAt === 'string' && chat.contextResetAt ? chat.contextResetAt : null;

const summaryIsCurrent = (chat: any): boolean => {
  const resetAt = contextResetAt(chat);
  if (!resetAt) return true;
  return typeof chat?.summaryUpdatedAt === 'string' && chat.summaryUpdatedAt > resetAt;
};

/** Memoria acumulativa del chat (resumen + cursor). Vive en la fila del chat. */
const chatMemorySnapshot = (chat: any) => {
  const current = summaryIsCurrent(chat);
  const resetAt = contextResetAt(chat);
  return {
    contextResetAt: resetAt,
    summary: current && typeof chat.summary === 'string' && chat.summary.trim() ? chat.summary : null,
    summaryUpdatedAt: current ? chat.summaryUpdatedAt ?? null : null,
    summaryCursor: current ? chat.summaryCursor ?? null : null,
    summaryCursorAt: current ? chat.summaryCursorAt ?? null : null,
    summaryMessageCount: current ? chat.summaryMessageCount ?? 0 : 0,
    summaryTokens: current ? chat.summaryTokens ?? 0 : 0,
  };
};

/** Chat humano 1:1 del agente (ignora chats operativos de runs). */
async function findHumanAgentChat(ctx: any, sessionId: any, agentKey: string) {
  const rows = await ctx.db
    .query('chats')
    .withIndex('by_session_agent', (q: any) =>
      q.eq('orchestrationSessionId', sessionId).eq('agentKey', agentKey)
    )
    .collect();
  return rows.find((chat: any) => isHumanAgentChat(chat)) ?? null;
}

/** Chat existente del agente (o null). Devuelve también la identidad canónica del agente. */
export const getAgentChatServer = query({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) return null;

    const chat = await findHumanAgentChat(ctx, args.sessionId, args.agentKey);

    return {
      chatId: chat?._id ?? null,
      agent: agentSnapshot(agent),
      ...(chat ? chatMemorySnapshot(chat) : {}),
    };
  },
});

/**
 * Devuelve el chat HUMANO del agente (creándolo la primera vez).
 *
 * P3.2: los chats operativos (`runOfDelegationId`) comparten índice
 * `by_session_agent`, así que NUNCA se usa `.first()` a ciegas. Se busca
 * explícitamente la fila humana.
 */
export const getOrCreateAgentChatServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('Unknown agent for this session.');

    // Backfill idempotente para sesiones creadas antes del onboarding: el
    // orquestador necesita lectura web para investigar la URL inicial.
    if (args.agentKey === 'swarm-strategy') {
      await ensureWebFetchCapability(
        ctx,
        session.organizationId,
        args.sessionId,
        args.agentKey,
        'system:onboarding',
        new Date().toISOString()
      );
    }

    const existing = await findHumanAgentChat(ctx, args.sessionId, args.agentKey);
    if (existing) {
      return { chatId: existing._id, agent: agentSnapshot(agent), ...chatMemorySnapshot(existing) };
    }

    const now = new Date().toISOString();
    const title = `${agent.name}${agent.role ? ` · ${agent.role}` : ''}`.slice(0, 120);
    const chatId = await ctx.db.insert('chats', {
      organizationId: session.organizationId,
      title: title || agent.agentKey,
      kind: 'agent',
      orchestrationSessionId: args.sessionId,
      agentKey: agent.agentKey,
      createdAt: now,
      updatedAt: now,
    });

    return { chatId, agent: agentSnapshot(agent), ...chatMemorySnapshot({}) };
  },
});

/**
 * Reinicia únicamente el contexto conversacional del chat humano de un agente.
 *
 * No borra mensajes, resúmenes ni checkpoints: fija `contextResetAt` y los
 * lectores excluyen todo lo anterior. Si hay un turno con checkpoint `running`,
 * no reinicia (la UI debe esperar o detenerlo con el mecanismo existente).
 */
export const resetAgentChatContextServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('Unknown agent for this session.');

    const chat = await findHumanAgentChat(ctx, args.sessionId, args.agentKey);
    if (!chat) {
      const now = new Date().toISOString();
      const title = `${agent.name}${agent.role ? ` · ${agent.role}` : ''}`.slice(0, 120);
      const chatId = await ctx.db.insert('chats', {
        organizationId: session.organizationId,
        title: title || agent.agentKey,
        kind: 'agent',
        orchestrationSessionId: args.sessionId,
        agentKey: agent.agentKey,
        contextResetAt: now,
        createdAt: now,
        updatedAt: now,
      });
      return { ok: true as const, chatId, resetAt: now };
    }

    const resetAt = contextResetAt(chat);
    const latestCheckpoint = await ctx.db
      .query('agentCheckpoints')
      .withIndex('by_chat_createdAt', (q) => q.eq('chatId', chat._id))
      .order('desc')
      .take(1);
    const latest = latestCheckpoint[0];
    if (latest?.status === 'running' && (!resetAt || latest.createdAt > resetAt)) {
      return { ok: false as const, reason: 'turn_running' as const };
    }

    const now = new Date().toISOString();
    await ctx.db.patch(chat._id, {
      contextResetAt: now,
      updatedAt: now,
    });
    return { ok: true as const, chatId: chat._id, resetAt: now };
  },
});

/**
 * Deshace el último reinicio del contexto del chat humano del agente.
 *
 * Solo retira `contextResetAt`; mensajes, resúmenes, checkpoints y propuestas
 * siguen intactos. No se permite si hay un turno running después del reinicio.
 */
export const restoreAgentChatContextServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('Unknown agent for this session.');

    const chat = await findHumanAgentChat(ctx, args.sessionId, args.agentKey);
    if (!chat) return { ok: false as const, reason: 'chat_not_found' as const };

    const resetAt = contextResetAt(chat);
    if (!resetAt) {
      return { ok: true as const, chatId: chat._id, restoredAt: new Date().toISOString() };
    }

    const latestCheckpoint = await ctx.db
      .query('agentCheckpoints')
      .withIndex('by_chat_createdAt', (q) => q.eq('chatId', chat._id))
      .order('desc')
      .take(1);
    const latest = latestCheckpoint[0];
    if (latest?.status === 'running' && latest.createdAt > resetAt) {
      return { ok: false as const, reason: 'turn_running' as const };
    }

    const now = new Date().toISOString();
    await ctx.db.patch(chat._id, {
      contextResetAt: undefined,
      updatedAt: now,
    });
    return { ok: true as const, chatId: chat._id, restoredAt: now };
  },
});

/**
 * P3.2 — Chat OPERATIVO de una delegación.
 *
 * El worker resuelve el contexto del run por `delegationId`, no por el binomio
 * humano `(sessionId, agentKey)`. La fila vive en `chats` (mismo almacenamiento,
 * mismos mensajes/checkpoints) pero se marca con `runOfDelegationId` y queda
 * fuera de las conversaciones humanas.
 *
 * Idempotente: repetir el turno de la misma delegación recupera el mismo chat.
 */
export const getOrCreateDelegationChatServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    delegationId: v.id('agentDelegations'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');

    const delegation = requireEntity(await ctx.db.get(args.delegationId), 'Delegation');
    if (delegation.sessionId !== args.sessionId) throw new Error('delegation_session_mismatch');
    if (delegation.childAgentKey !== args.agentKey) throw new Error('delegation_agent_mismatch');

    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    if (String(session.organizationId) !== String(delegation.organizationId)) {
      throw new Error('delegation_org_mismatch');
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('Unknown agent for this session.');

    const existing = await ctx.db
      .query('chats')
      .withIndex('by_run_delegation', (q) => q.eq('runOfDelegationId', args.delegationId))
      .first();

    if (existing) {
      // Defensa: un chat operativo nunca se reutiliza para otra sesión/agente/org.
      if (
        existing.kind !== 'agent' ||
        existing.orchestrationSessionId !== args.sessionId ||
        String(existing.organizationId ?? '') !== String(delegation.organizationId) ||
        existing.agentKey !== args.agentKey
      ) {
        throw new Error('delegation_chat_mismatch');
      }
      if (!delegation.childChatId) {
        await ctx.db.patch(delegation._id, {
          childChatId: existing._id,
          updatedAt: new Date().toISOString(),
        });
      }
      return {
        chatId: existing._id,
        agent: agentSnapshot(agent),
        delegationId: delegation._id,
        status: delegation.status,
        missionId: delegation.missionId ?? null,
        childBudgetTokens: delegation.childBudgetTokens,
        reservedTokens: delegation.reservedTokens ?? 0,
        capsule: delegation.capsule ?? null,
        ...chatMemorySnapshot(existing),
      };
    }

    const now = new Date().toISOString();
    const suffix = String(args.delegationId).slice(-8);
    const title = `${agent.name}${agent.role ? ` · ${agent.role}` : ''} · run ${suffix}`.slice(0, 120);
    const chatId = await ctx.db.insert('chats', {
      organizationId: delegation.organizationId,
      title: title || `run ${suffix}`,
      kind: 'agent',
      orchestrationSessionId: args.sessionId,
      agentKey: agent.agentKey,
      runOfDelegationId: args.delegationId,
      createdAt: now,
      updatedAt: now,
    });

    // El vínculo canónico delegación → chat se escribe ANTES del turno, para que
    // Office y el resultado puedan referenciarlo aunque el run falle.
    await ctx.db.patch(delegation._id, { childChatId: chatId, updatedAt: now });

    return {
      chatId,
      agent: agentSnapshot(agent),
      delegationId: delegation._id,
      status: delegation.status,
      missionId: delegation.missionId ?? null,
      childBudgetTokens: delegation.childBudgetTokens,
      reservedTokens: delegation.reservedTokens ?? 0,
      capsule: delegation.capsule ?? null,
      ...chatMemorySnapshot({}),
    };
  },
});

/** Chat operativo existente de una delegación (observabilidad; no crea nada). */
export const getDelegationChatServer = query({
  args: {
    serverSecret: v.string(),
    delegationId: v.id('agentDelegations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const delegation = requireEntity(await ctx.db.get(args.delegationId), 'Delegation');
    const chat = await ctx.db
      .query('chats')
      .withIndex('by_run_delegation', (q) => q.eq('runOfDelegationId', args.delegationId))
      .first();
    if (!chat) return null;
    if (!isRunChat(chat)) throw new Error('delegation_chat_mismatch');
    return {
      chatId: chat._id,
      delegationId: delegation._id,
      sessionId: delegation.sessionId,
      agentKey: delegation.childAgentKey,
      status: delegation.status,
      ...chatMemorySnapshot(chat),
    };
  },
});

/**
 * Traza de tools del orquestador (S03). Se escribe SIEMPRE en servidor, después de
 * ejecutar (o de proponer) una tool, para que la conversación sea auditable tras
 * una recarga y se pueda enlazar el run creado.
 */
export const recordAgentToolCallServer = mutation({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    tool: v.string(),
    args: v.any(),
    ok: v.boolean(),
    error: v.optional(v.string()),
    runId: v.optional(v.string()),
    activityId: v.optional(v.string()),
    resultStorageId: v.optional(v.string()),
    resultSha256: v.optional(v.string()),
    resultBytes: v.optional(v.number()),
    resultPreview: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    requireSafeKey(args.tool, 'tool');

    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    if (chat.orchestrationSessionId !== args.sessionId || chat.kind !== 'agent') {
      throw new Error('El chat no corresponde a la sesión/agente indicados.');
    }
    if (String(chat.agentKey ?? '') !== args.agentKey) {
      throw new Error('El chat no pertenece al agente indicado.');
    }

    return await ctx.db.insert('agentToolCalls', {
      chatId: args.chatId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      tool: args.tool,
      args: args.args ?? {},
      ok: args.ok,
      error: args.error?.slice(0, 500),
      runId: args.runId?.slice(0, 128),
      activityId: args.activityId?.slice(0, 128),
      ...(args.resultStorageId ? { resultStorageId: args.resultStorageId.slice(0, 128) } : {}),
      ...(args.resultSha256 ? { resultSha256: args.resultSha256.slice(0, 64) } : {}),
      ...(typeof args.resultBytes === 'number' && args.resultBytes > 0
        ? { resultBytes: Math.trunc(args.resultBytes) }
        : {}),
      ...(args.resultPreview ? { resultPreview: args.resultPreview.slice(0, 600) } : {}),
      createdAt: new Date().toISOString(),
    });
  },
});

const toolCallPublic = (row: {
  _id: string;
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
  createdAt: string;
}) => ({
  _id: row._id,
  tool: row.tool,
  args: row.args,
  ok: row.ok,
  error: row.error ?? null,
  runId: row.runId ?? null,
  activityId: row.activityId ?? null,
  resultStorageId: row.resultStorageId ?? null,
  resultSha256: row.resultSha256 ?? null,
  resultBytes: row.resultBytes ?? null,
  resultPreview: row.resultPreview ?? null,
  createdAt: row.createdAt,
});

/** Últimas tools de un chat de agente (para pintar la traza persistida). */
export const listAgentToolCallsServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    const resetAt = contextResetAt(chat);

    const take = Math.max(1, Math.min(args.limit ?? 20, 50));
    const rows = await ctx.db
      .query('agentToolCalls')
      .withIndex('by_chat_createdAt', (q) =>
        resetAt
          ? q.eq('chatId', args.chatId).gt('createdAt', resetAt)
          : q.eq('chatId', args.chatId)
      )
      .order('desc')
      .take(take);

    return rows.map(toolCallPublic);
  },
});

/**
 * Propuestas de ejecución (punto 2).
 * Una propuesta se persiste con su chat/sesión/organización/agente. La confirmación
 * llega por `proposalId`; el claim (mutación) es atómico y solo una confirmación
 * puede pasar de `pending` a `executing`. Así no hay ejecuciones duplicadas.
 */

const PROPOSAL_TTL_MS = 15 * 60 * 1000;

function proposalPublic(row: {
  _id: string;
  tool: string;
  args: unknown;
  summary: string;
  status: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  expiresAt: number;
}) {
  return {
    _id: row._id,
    tool: row.tool,
    args: row.args,
    summary: row.summary,
    status: row.status,
    result: row.result ?? null,
    error: row.error ?? null,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

/** Persiste una propuesta de escritura. La crea el servidor tras validar el chat. */
export const createAgentToolProposalServer = mutation({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    agentKey: v.string(),
    tool: v.string(),
    args: v.any(),
    summary: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');
    requireSafeKey(args.tool, 'tool');

    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    if (chat.kind !== 'agent' || !chat.orchestrationSessionId) {
      throw new Error('El chat no es una conversación de agente.');
    }

    const session = requireEntity(await ctx.db.get(chat.orchestrationSessionId), 'Orchestration session');
    if (chat.organizationId && chat.organizationId !== session.organizationId) {
      throw new Error('El chat no pertenece a la organización de la sesión.');
    }
    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) =>
        q.eq('sessionId', chat.orchestrationSessionId as NonNullable<typeof chat.orchestrationSessionId>).eq('agentKey', args.agentKey)
      )
      .first();
    if (!agent) throw new Error('Unknown agent for this session.');

    const now = Date.now();
    const expiresAt = now + PROPOSAL_TTL_MS;
    const proposalId = await ctx.db.insert('agentToolProposals', {
      chatId: args.chatId,
      sessionId: session._id,
      organizationId: session.organizationId,
      agentKey: args.agentKey,
      tool: args.tool,
      args: args.args ?? {},
      summary: args.summary.slice(0, 500),
      status: 'pending',
      createdAt: new Date(now).toISOString(),
      expiresAt,
    });

    return { proposalId, expiresAt };
  },
});

/**
 * Consume una propuesta: pending -> executing. Si dos confirmaciones compiten,
 * Convex serializa y solo una ve `pending`; la otra recibe el estado actual.
 */
export const claimAgentToolProposalServer = mutation({
  args: {
    serverSecret: v.string(),
    proposalId: v.id('agentToolProposals'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');

    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal) return { ok: false as const, reason: 'not_found' as const };

    if (proposal.status !== 'pending') {
      return { ok: false as const, reason: 'not_pending' as const, status: proposal.status };
    }

    const now = Date.now();
    if (proposal.expiresAt <= now) {
      await ctx.db.patch(proposal._id, {
        status: 'expired',
        finishedAt: new Date(now).toISOString(),
      });
      return { ok: false as const, reason: 'expired' as const, status: 'expired' as const };
    }

    if (proposal.sessionId !== args.sessionId || proposal.agentKey !== args.agentKey) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const chat = requireEntity(await ctx.db.get(proposal.chatId), 'Chat');
    if (
      chat.kind !== 'agent' ||
      chat.orchestrationSessionId !== proposal.sessionId ||
      (chat.organizationId && chat.organizationId !== proposal.organizationId)
    ) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const session = requireEntity(await ctx.db.get(proposal.sessionId), 'Orchestration session');
    if (session.organizationId !== proposal.organizationId) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) =>
        q.eq('sessionId', proposal.sessionId).eq('agentKey', proposal.agentKey)
      )
      .first();
    if (!agent) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const claimedAt = new Date(now).toISOString();
    await ctx.db.patch(proposal._id, { status: 'executing', claimedAt });

    return {
      ok: true as const,
      proposal: {
        _id: proposal._id,
        chatId: proposal.chatId,
        sessionId: proposal.sessionId,
        organizationId: proposal.organizationId,
        agentKey: proposal.agentKey,
        tool: proposal.tool,
        args: proposal.args,
        summary: proposal.summary,
      },
    };
  },
});

/** Cierra el claim. Solo se puede cerrar una propuesta en `executing`. */
export const finishAgentToolProposalServer = mutation({
  args: {
    serverSecret: v.string(),
    proposalId: v.id('agentToolProposals'),
    status: v.union(v.literal('executed'), v.literal('failed')),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const proposal = requireEntity(await ctx.db.get(args.proposalId), 'Proposal');
    if (proposal.status !== 'executing') {
      return { ok: false as const, reason: 'not_executing' as const, status: proposal.status };
    }

    await ctx.db.patch(proposal._id, {
      status: args.status,
      ...(args.result !== undefined ? { result: args.result } : {}),
      ...(args.error ? { error: args.error.slice(0, 500) } : {}),
      finishedAt: new Date().toISOString(),
    });

    return { ok: true as const, status: args.status };
  },
});

/** Cancela una propuesta pendiente (no toca las ya reclamadas/ejecutadas). */
export const cancelAgentToolProposalServer = mutation({
  args: {
    serverSecret: v.string(),
    proposalId: v.id('agentToolProposals'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeKey(args.agentKey, 'agentKey');

    const proposal = await ctx.db.get(args.proposalId);
    if (!proposal) return { ok: false as const, reason: 'not_found' as const };
    if (proposal.status !== 'pending') {
      return { ok: false as const, reason: 'not_pending' as const, status: proposal.status };
    }
    if (proposal.sessionId !== args.sessionId || proposal.agentKey !== args.agentKey) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const now = Date.now();
    if (proposal.expiresAt <= now) {
      await ctx.db.patch(proposal._id, {
        status: 'expired',
        finishedAt: new Date(now).toISOString(),
      });
      return { ok: false as const, reason: 'expired' as const, status: 'expired' as const };
    }

    const chat = requireEntity(await ctx.db.get(proposal.chatId), 'Chat');
    if (
      chat.kind !== 'agent' ||
      chat.orchestrationSessionId !== proposal.sessionId ||
      (chat.organizationId && chat.organizationId !== proposal.organizationId)
    ) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const session = requireEntity(await ctx.db.get(proposal.sessionId), 'Orchestration session');
    if (session.organizationId !== proposal.organizationId) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) =>
        q.eq('sessionId', proposal.sessionId).eq('agentKey', proposal.agentKey)
      )
      .first();
    if (!agent) {
      return { ok: false as const, reason: 'mismatch' as const, status: proposal.status };
    }

    await ctx.db.patch(proposal._id, {
      status: 'cancelled',
      finishedAt: new Date(now).toISOString(),
    });
    return { ok: true as const, status: 'cancelled' as const };
  },
});

/** Propuestas de un chat (por defecto las pendientes vigentes). */
export const listAgentToolProposalsServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    status: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    const resetAt = contextResetAt(chat);

    const take = Math.max(1, Math.min(args.limit ?? 20, 50));
    const rows = await ctx.db
      .query('agentToolProposals')
      .withIndex('by_chat', (q) => q.eq('chatId', args.chatId))
      .order('desc')
      .take(Math.max(take, 100));

    const now = Date.now();
    return rows
      .filter((row) => !resetAt || row.createdAt > resetAt)
      .filter((row) => (args.status ? row.status === args.status : true))
      .filter((row) => (row.status !== 'pending' || row.expiresAt > now))
      .slice(0, take)
      .map(proposalPublic);
  },
});

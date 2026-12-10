/**
 * Memoria conversacional acumulativa (I02).
 *
 * El historial original NUNCA se borra ni se reescribe: vive completo en
 * `messages`. Lo que se persiste aquí es el resumen acumulativo y su cursor
 * (último mensaje cubierto), siempre en la fila del chat. Así la memoria queda
 * aislada por organización y, en chats de agente, por sesión + agente.
 *
 * Este archivo solo lee/escribe datos. La compactación (inferencia) ocurre en
 * `src/modules/memory/compactChat.ts`, cuando el contexto real de un turno lo
 * necesita. No hay cron ni resumen periódico.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const MAX_RECENT_LIMIT = 200;
const MAX_RANGE_LIMIT = 200;
const MAX_SUMMARY_CHARS = 20_000;

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

type ChatRow = {
  _id: string;
  organizationId?: string;
  kind?: 'architect' | 'agent';
  orchestrationSessionId?: string;
  agentKey?: string;
};

function scopeError(message: string): never {
  throw new Error(message);
}

/**
 * Valida el aislamiento de una fila de chat contra el alcance solicitado.
 * - arquitecto: organización
 * - agente: organización + sesión + agentKey (los tres, si el chat es de agente)
 */
function assertChatScope(chat: ChatRow, scope: { organizationId?: string; sessionId?: string; agentKey?: string }) {
  if (scope.organizationId && String(chat.organizationId ?? '') !== scope.organizationId) {
    scopeError('chat_org_mismatch');
  }
  if (chat.kind === 'agent') {
    if (scope.sessionId && String(chat.orchestrationSessionId ?? '') !== scope.sessionId) {
      scopeError('chat_session_mismatch');
    }
    if (scope.agentKey && String(chat.agentKey ?? '') !== scope.agentKey) {
      scopeError('chat_agent_mismatch');
    }
  } else if (scope.sessionId || scope.agentKey) {
    scopeError('chat_not_agent_scoped');
  }
}

function contextResetAt(chat: any): string | null {
  return typeof chat?.contextResetAt === 'string' && chat.contextResetAt ? chat.contextResetAt : null;
}

function summaryIsCurrent(chat: any): boolean {
  const resetAt = contextResetAt(chat);
  if (!resetAt) return true;
  return typeof chat?.summaryUpdatedAt === 'string' && chat.summaryUpdatedAt > resetAt;
}

function memoryPublic(chat: any) {
  const current = summaryIsCurrent(chat);
  return {
    chatId: String(chat._id),
    kind: chat.kind ?? 'architect',
    organizationId: chat.organizationId ? String(chat.organizationId) : null,
    sessionId: chat.orchestrationSessionId ? String(chat.orchestrationSessionId) : null,
    agentKey: chat.agentKey ?? null,
    contextResetAt: contextResetAt(chat),
    summary: current && typeof chat.summary === 'string' && chat.summary.trim() ? chat.summary : null,
    summaryUpdatedAt: current ? chat.summaryUpdatedAt ?? null : null,
    summaryCursor: current ? chat.summaryCursor ?? null : null,
    summaryCursorAt: current ? chat.summaryCursorAt ?? null : null,
    summaryMessageCount: current ? chat.summaryMessageCount ?? 0 : 0,
    summaryTokens: current ? chat.summaryTokens ?? 0 : 0,
  };
}

function messagePublic(row: any) {
  return {
    _id: String(row._id),
    authorType: row.authorType,
    authorId: row.authorId ?? '',
    content: row.content ?? '',
    createdAt: row.createdAt,
  };
}

/** Resumen acumulativo + cursor de un chat, con validación de alcance. */
export const getChatMemoryServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    organizationId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    assertChatScope(chat as ChatRow, args);
    return memoryPublic(chat);
  },
});

/**
 * Últimos N mensajes del chat (ascendentes). Es la ventana que se evalúa en
 * cada turno; el límite es una cota de seguridad, no una ventana rígida: la
 * selección real la decide el presupuesto de tokens en el servidor.
 */
export const listRecentMessagesServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    limit: v.optional(v.number()),
    organizationId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    assertChatScope(chat as ChatRow, args);

    const take = Math.min(MAX_RECENT_LIMIT, Math.max(1, Math.trunc(args.limit ?? 80)));
    const resetAt = contextResetAt(chat);
    const rows = await ctx.db
      .query('messages')
      .withIndex('by_chat_createdAt', (q) =>
        resetAt
          ? q.eq('chatId', args.chatId).gt('createdAt', resetAt)
          : q.eq('chatId', args.chatId)
      )
      .order('desc')
      .take(take);

    return rows.reverse().map(messagePublic);
  },
});

/**
 * Mensajes de un tramo aún no cubierto por el resumen: después del cursor y
 * antes del inicio de la ventana reciente. Solo se consulta al compactar.
 */
export const listMessagesForSummaryServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    afterCreatedAt: v.optional(v.string()),
    beforeCreatedAt: v.optional(v.string()),
    limit: v.optional(v.number()),
    organizationId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    assertChatScope(chat as ChatRow, args);

    const take = Math.min(MAX_RANGE_LIMIT, Math.max(1, Math.trunc(args.limit ?? 120)));
    const resetAt = contextResetAt(chat);
    const after = [args.afterCreatedAt, resetAt].filter(Boolean).sort().pop() ?? '';
    const rows = await ctx.db
      .query('messages')
      .withIndex('by_chat_createdAt', (q) =>
        q
          .eq('chatId', args.chatId)
          .gt('createdAt', after)
          .lt('createdAt', args.beforeCreatedAt ?? '9999')
      )
      .order('asc')
      .take(take);

    return rows.map(messagePublic);
  },
});

/** Traza real de herramientas del tramo a compactar (reutiliza I01). */
export const listAgentToolCallsInRangeServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    afterCreatedAt: v.optional(v.string()),
    beforeCreatedAt: v.optional(v.string()),
    limit: v.optional(v.number()),
    organizationId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    assertChatScope(chat as ChatRow, args);

    const take = Math.min(MAX_RANGE_LIMIT, Math.max(1, Math.trunc(args.limit ?? 60)));
    const resetAt = contextResetAt(chat);
    const after = [args.afterCreatedAt, resetAt].filter(Boolean).sort().pop() ?? '';
    const rows = await ctx.db
      .query('agentToolCalls')
      .withIndex('by_chat_createdAt', (q) =>
        q
          .eq('chatId', args.chatId)
          .gt('createdAt', after)
          .lt('createdAt', args.beforeCreatedAt ?? '9999')
      )
      .order('asc')
      .take(take);

    return rows.map((row) => ({
      _id: String(row._id),
      tool: row.tool,
      ok: row.ok,
      error: row.error ?? null,
      runId: row.runId ?? null,
      activityId: row.activityId ?? null,
      createdAt: row.createdAt,
    }));
  },
});

/**
 * Guarda el resumen acumulativo de forma atómica con su cursor.
 *
 * `expectedCursor` implementa compare-and-set: si otro turno compactó antes,
 * la escritura se rechaza y el llamador conserva el resumen vigente. Nunca
 * duplica ni borra mensajes.
 */
export const appendChatSummaryServer = mutation({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    summary: v.string(),
    cursorMessageId: v.id('messages'),
    cursorAt: v.string(),
    messageCount: v.number(),
    tokens: v.number(),
    expectedCursor: v.optional(v.string()),
    organizationId: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    assertChatScope(chat as ChatRow, args);

    // Un chat de agente exige sesión + agente explícitos: la memoria no puede
    // escribirse sin declarar a quién pertenece.
    if (chat.kind === 'agent') {
      if (!args.sessionId || !args.agentKey) scopeError('agent_chat_scope_required');
      if (String(chat.orchestrationSessionId ?? '') !== args.sessionId) scopeError('chat_session_mismatch');
      if (String(chat.agentKey ?? '') !== args.agentKey) scopeError('chat_agent_mismatch');
    }

    const summary = args.summary.trim();
    if (!summary) scopeError('empty_summary');
    if (summary.length > MAX_SUMMARY_CHARS) scopeError('summary_too_large');

    const resetAt = contextResetAt(chat);
    const summaryCurrent = summaryIsCurrent(chat);
    const currentCursor = summaryCurrent ? chat.summaryCursor ?? null : null;
    // `''` representa "sin cursor" para poder hacer CAS también del primer resumen.
    const expectedCursor =
      args.expectedCursor === undefined ? undefined : args.expectedCursor === '' ? null : args.expectedCursor;
    if (expectedCursor !== undefined && currentCursor !== expectedCursor) {
      return {
        ok: false as const,
        reason: 'cursor_mismatch' as const,
        currentCursor,
        currentSummary: summaryCurrent ? chat.summary ?? null : null,
      };
    }

    // El cursor debe ser un mensaje real de ESTE chat y con la fecha declarada.
    const cursorMessage = await ctx.db.get(args.cursorMessageId);
    if (!cursorMessage || cursorMessage.chatId !== args.chatId) {
      scopeError('cursor_message_not_in_chat');
    }
    if (cursorMessage.createdAt !== args.cursorAt) {
      scopeError('cursor_timestamp_mismatch');
    }
    if (resetAt && args.cursorAt <= resetAt) {
      scopeError('cursor_before_context_reset');
    }

    const messageCount = Math.max(0, Math.trunc(args.messageCount));
    const tokens = Math.max(0, Math.trunc(args.tokens));
    const now = new Date().toISOString();

    await ctx.db.patch(args.chatId, {
      summary,
      summaryUpdatedAt: now,
      summaryCursor: String(args.cursorMessageId),
      summaryCursorAt: args.cursorAt,
      summaryMessageCount: messageCount,
      summaryTokens: tokens,
    });

    return { ok: true as const, summaryUpdatedAt: now, cursor: String(args.cursorMessageId) };
  },
});

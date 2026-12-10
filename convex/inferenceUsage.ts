import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';

/**
 * Telemetría de inferencia (I02).
 *
 * Una fila por llamada al modelo. Se escribe desde el servidor (Next.js) con
 * `CONVEX_SERVER_SECRET`, nunca desde el cliente. Guarda los tokens REALES que
 * reporta el proveedor (`usage.prompt_tokens` / `completion_tokens`), además de
 * la estimación previa, para poder calibrar la heurística por modelo.
 *
 * `turnId` agrupa todas las inferencias de un turno, incluidas las del loop de
 * herramientas y la compactación. El costo real de un turno es la suma de sus
 * filas, no el de la primera llamada.
 */

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

export const recordInferenceUsageServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    chatId: v.optional(v.id('chats')),
    agentKey: v.optional(v.string()),
    turnId: v.string(),
    step: v.number(),
    kind: v.string(),
    provider: v.string(),
    model: v.string(),
    promptTokens: v.number(),
    completionTokens: v.number(),
    totalTokens: v.number(),
    cachedTokens: v.optional(v.number()),
    estimatedPromptTokens: v.number(),
    nativeTools: v.optional(v.boolean()),
    toolSchemaTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    contextBreakdown: v.optional(
      v.object({
        system: v.number(),
        tools: v.number(),
        summary: v.number(),
        history: v.number(),
        loop: v.number(),
        message: v.number(),
        overhead: v.number(),
      }),
    ),
    latencyMs: v.number(),
    ok: v.boolean(),
    errorCode: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.organizationId), 'Organization');

    if (!args.turnId || args.turnId.length > 128) {
      throw new Error('turnId inválido.');
    }

    const clamp = (value: number) =>
      Number.isFinite(value) && value > 0 ? Math.min(Math.trunc(value), 100_000_000) : 0;

    return await ctx.db.insert('inferenceUsage', {
      organizationId: args.organizationId,
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      ...(args.chatId ? { chatId: args.chatId } : {}),
      ...(args.agentKey ? { agentKey: args.agentKey.slice(0, 128) } : {}),
      turnId: args.turnId,
      step: clamp(args.step),
      kind: args.kind.slice(0, 64),
      provider: args.provider.slice(0, 64),
      model: args.model.slice(0, 128),
      promptTokens: clamp(args.promptTokens),
      completionTokens: clamp(args.completionTokens),
      totalTokens: clamp(args.totalTokens),
      ...(args.cachedTokens && args.cachedTokens > 0 ? { cachedTokens: clamp(args.cachedTokens) } : {}),
      estimatedPromptTokens: clamp(args.estimatedPromptTokens),
      ...(args.nativeTools !== undefined ? { nativeTools: args.nativeTools } : {}),
      ...(args.toolSchemaTokens !== undefined ? { toolSchemaTokens: clamp(args.toolSchemaTokens) } : {}),
      ...(args.costUsd !== undefined ? { costUsd: args.costUsd } : {}),
      ...(args.contextBreakdown ? { contextBreakdown: args.contextBreakdown } : {}),
      latencyMs: clamp(args.latencyMs),
      ok: args.ok,
      ...(args.errorCode ? { errorCode: args.errorCode.slice(0, 96) } : {}),
      createdAt: new Date().toISOString(),
    });
  },
});

/** Lectura para verificación (servidor). Agrega por turno/sesión en el llamador. */
export const listInferenceUsageServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    chatId: v.optional(v.id('chats')),
    turnId: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.organizationId), 'Organization');

    const take = Math.max(1, Math.min(args.limit ?? 100, 500));
    const rows = args.chatId
      ? await ctx.db
          .query('inferenceUsage')
          .withIndex('by_chat_time', (q) => q.eq('chatId', args.chatId))
          .order('desc')
          .take(take)
      : args.sessionId
        ? await ctx.db
            .query('inferenceUsage')
            .withIndex('by_session_time', (q) => q.eq('sessionId', args.sessionId))
            .order('desc')
            .take(take)
        : await ctx.db
            .query('inferenceUsage')
            .withIndex('by_org_time', (q) => q.eq('organizationId', args.organizationId))
            .order('desc')
            .take(take);

    const filtered = args.turnId ? rows.filter((row) => row.turnId === args.turnId) : rows;
    return filtered.map((row) => ({
      _id: row._id,
      organizationId: row.organizationId,
      sessionId: row.sessionId ?? null,
      chatId: row.chatId ?? null,
      agentKey: row.agentKey ?? null,
      turnId: row.turnId,
      step: row.step,
      kind: row.kind,
      provider: row.provider,
      model: row.model,
      promptTokens: row.promptTokens,
      completionTokens: row.completionTokens,
      totalTokens: row.totalTokens,
      cachedTokens: row.cachedTokens ?? null,
      estimatedPromptTokens: row.estimatedPromptTokens,
      nativeTools: row.nativeTools ?? null,
      toolSchemaTokens: row.toolSchemaTokens ?? null,
      costUsd: row.costUsd ?? null,
      contextBreakdown: row.contextBreakdown ?? null,
      latencyMs: row.latencyMs,
      ok: row.ok,
      errorCode: row.errorCode ?? null,
      createdAt: row.createdAt,
    }));
  },
});

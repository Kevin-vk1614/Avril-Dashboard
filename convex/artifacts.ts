import { action, mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';
import { artifactReferenceIssue, resolveArtifactRefId } from './lib/artifactScope';
import type { Id } from './_generated/dataModel';

/**
 * Artefactos de herramientas (I02 endurecido).
 *
 * Cuando el resultado de una tool excede el presupuesto de contexto, el ORIGINAL
 * completo se guarda en `_storage` de Convex y `agentToolCalls` conserva
 * `resultStorageId` + hash + bytes + preview. El contexto solo ve el preview y
 * una referencia; el agente puede pedir slices exactos con `read_artifact`.
 *
 * Aislamiento: la subida y la resolución de la referencia validan chat, sesión,
 * agente y organización. El `storageId` nunca se acepta desde el modelo: el
 * modelo solo maneja `ref` (el id de su propia llamada de herramienta).
 */

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const MAX_READ_CHARS = 8_000;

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

async function requireAgentChatScope(
  ctx: any,
  args: { chatId: Id<'chats'>; sessionId: Id<'orchestrationSessions'>; agentKey: string }
) {
  requireSafeKey(args.agentKey, 'agentKey');
  const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
  if (chat.kind !== 'agent' || chat.orchestrationSessionId !== args.sessionId) {
    throw new Error('El chat no corresponde a la sesión/agente indicados.');
  }
  if (String(chat.agentKey ?? '') !== args.agentKey) {
    throw new Error('El chat no pertenece al agente indicado.');
  }

  const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
  if (chat.organizationId && chat.organizationId !== session.organizationId) {
    throw new Error('El chat no pertenece a la organización de la sesión.');
  }

  return { chat, session };
}

/** URL de subida de un solo uso, ligada a un chat/sesión/agente ya validados. */
export const createToolArtifactUploadServer = mutation({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireAgentChatScope(ctx, args);
    return { uploadUrl: await ctx.storage.generateUploadUrl() };
  },
});

/**
 * Resuelve la referencia (`agentToolCalls._id`) a su storageId. El modelo NUNCA
 * recibe un storageId; solo puede pedir refs de su propio chat/sesión/agente.
 */
export const getToolArtifactRefServer = query({
  args: {
    serverSecret: v.string(),
    chatId: v.id('chats'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    ref: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireAgentChatScope(ctx, args);

    // S4 — normalizar antes de consultar: un storageId o un ID de otra tabla
    // no debe llegar a `db.get` ni provocar un error de tablas de sistema.
    const normalizedRef = resolveArtifactRefId(args.ref, (table, id) =>
      ctx.db.normalizeId(table, id),
    );
    if (!normalizedRef) {
      throw new Error('La referencia no pertenece a este chat.');
    }
    const row = await ctx.db.get(normalizedRef as Id<'agentToolCalls'>);
    if (!row) {
      throw new Error('La referencia no pertenece a este chat.');
    }
    const issue = artifactReferenceIssue({
      row: {
        chatId: String(row.chatId),
        sessionId: String(row.sessionId),
        agentKey: row.agentKey,
        resultStorageId: row.resultStorageId,
      },
      chatId: String(args.chatId),
      sessionId: String(args.sessionId),
      agentKey: args.agentKey,
    });
    if (issue) throw new Error(issue);

    return {
      storageId: row.resultStorageId,
      sha256: row.resultSha256 ?? null,
      bytes: row.resultBytes ?? null,
      preview: row.resultPreview ?? null,
      tool: row.tool,
      createdAt: row.createdAt,
    };
  },
});

/**
 * Lectura por slices. Va en una action porque `storage.get()` solo está
 * disponible ahí. El llamador ya validó la referencia contra Convex.
 */
export const readToolArtifactServer = action({
  args: {
    serverSecret: v.string(),
    storageId: v.string(),
    offset: v.number(),
    limit: v.number(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const blob = await ctx.storage.get(args.storageId as Id<'_storage'>);
    if (!blob) throw new Error('El artefacto ya no existe.');

    const text = await blob.text();
    const offset = Math.max(0, Math.min(Math.trunc(args.offset) || 0, text.length));
    const limit = Math.max(1, Math.min(Math.trunc(args.limit) || 2_000, MAX_READ_CHARS));
    const content = text.slice(offset, offset + limit);
    const nextOffset = offset + content.length;

    return {
      content,
      offset,
      limit,
      totalChars: text.length,
      nextOffset,
      done: nextOffset >= text.length,
    };
  },
});

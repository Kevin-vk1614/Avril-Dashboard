/**
 * Compactación acumulativa de la memoria de un chat (I02).
 *
 * Se ejecuta SOLO cuando el turno lo necesita (ver `decideCompaction`), nunca
 * por cron. Usa el proveedor de inferencia configurable (`INFERENCE_*`) o, si
 * falta, Venice; no llama a OpenAI con una key distinta.
 *
 * Invariantes:
 * - No borra ni reescribe `messages`: el historial original queda completo.
 * - El resumen es acumulativo y lleva cursor al último mensaje cubierto.
 * - La escritura es CAS sobre el cursor: dos turnos no se pisan.
 * - El alcance (organización/sesión/agente) lo revalida Convex.
 */
import { readMemoryConfig } from './config.ts';
import type { MemoryConfig } from './config.ts';
import {
  buildCompactionPrompt,
  buildCompactionTranscript,
  estimateTokens,
  formatIntentionsText,
  sanitizeSummary,
} from './context.ts';
import type { ToolCallForSummary } from './context.ts';
import {
  appendChatSummary,
  listAgentToolCallsInRange,
  listMessagesForSummary,
} from '../../lib/convexServer.ts';
import { callOpenAICompatible, resolveAutoInferenceConfig } from '../../lib/inference.ts';
import type { InferenceUsage } from '../../lib/inference.ts';

export type CompactChatScope = {
  organizationId?: string;
  sessionId?: string;
  agentKey?: string;
};

export type CompactChatInput = {
  chatId: string;
  /** Resumen vigente antes de esta compactación. */
  previousSummary: string | null;
  /** Cursor vigente (id del último mensaje cubierto) y su fecha. */
  previousCursor: string | null;
  previousCursorAt: string | null;
  previousMessageCount: number;
  /** Primer mensaje que se conserva verbatim; el tramo termina justo antes. */
  recentStartAt: string;
  intentions?: { strategic?: string | null; harness?: Record<string, string> } | null;
  scope: CompactChatScope;
  config?: MemoryConfig;
};

export type CompactChatResult =
  | {
      ok: true;
      summary: string;
      cursor: string;
      cursorAt: string;
      messageCount: number;
      tokens: number;
      includedCount: number;
      remaining: number;
      applied: boolean;
      provider: string;
      model: string;
      /** Estimación del prompt del compactador (para contabilidad del turno). */
      estimatedInputTokens: number;
      usage?: InferenceUsage;
    }
  | {
      ok: false;
      reason: 'no_messages' | 'inference' | 'config' | 'cursor_mismatch';
      message?: string;
      currentSummary?: string | null;
    };

/**
 * Compacta el tramo pendiente (después del cursor, antes de la ventana reciente)
 * y persiste el resumen acumulativo. No lanza: devuelve un resultado explícito.
 */
export async function compactChatMemory(input: CompactChatInput): Promise<CompactChatResult> {
  const config = input.config ?? readMemoryConfig();

  let messages;
  try {
    messages = await listMessagesForSummary({
      chatId: input.chatId,
      ...(input.previousCursorAt ? { afterCreatedAt: input.previousCursorAt } : {}),
      beforeCreatedAt: input.recentStartAt,
      limit: 200,
      ...input.scope,
    });
  } catch (error) {
    return {
      ok: false,
      reason: 'config',
      message: error instanceof Error ? error.message : 'No se pudieron leer los mensajes.',
    };
  }

  if (!messages.length) return { ok: false, reason: 'no_messages' };

  const transcript = buildCompactionTranscript(messages, config.compactionInputMaxTokens);
  const lastIncluded = transcript.lastIncluded;
  if (!lastIncluded) return { ok: false, reason: 'no_messages' };

  let toolCalls: ToolCallForSummary[] = [];
  try {
    const rows = await listAgentToolCallsInRange({
      chatId: input.chatId,
      ...(input.previousCursorAt ? { afterCreatedAt: input.previousCursorAt } : {}),
      beforeCreatedAt: input.recentStartAt,
      limit: 60,
      ...input.scope,
    });
    toolCalls = rows
      .filter((row) => !lastIncluded.createdAt || row.createdAt <= lastIncluded.createdAt)
      .map((row) => ({
        tool: row.tool,
        ok: row.ok,
        error: row.error,
        runId: row.runId,
        activityId: row.activityId,
        createdAt: row.createdAt,
      }));
  } catch {
    toolCalls = [];
  }

  // El prompt definitivo usa la transcripción y la traza ya acotadas.
  const finalPrompt = buildCompactionPrompt({
    previousSummary: input.previousSummary,
    messages: transcript.included,
    toolCalls,
    intentionsText: formatIntentionsText(input.intentions),
    summaryMaxTokens: config.summaryMaxTokens,
    transcriptMaxTokens: config.compactionInputMaxTokens,
  });

  // Misma resolución que el chat: Auto = Venice/DeepSeek, luego genérico.
  // Así un despliegue DeepSeek/NIM no depende de Venice para compactar.
  const estimatedInputTokens =
    estimateTokens(finalPrompt.system) + estimateTokens(finalPrompt.user) + 700;

  const inference = resolveAutoInferenceConfig();
  if (!inference.ok) {
    return {
      ok: false,
      reason: 'config',
      message: `Falta configuración de inferencia: ${inference.missing.join(', ')}.`,
    };
  }

  const completion = await callOpenAICompatible({
    config: inference.config,
    messages: [
      { role: 'system', content: finalPrompt.system },
      { role: 'user', content: finalPrompt.user },
    ],
    temperature: 0.2,
    maxTokens: config.summaryMaxTokens,
    timeoutMs: 45_000,
  });
  if (!completion.ok) {
    return { ok: false, reason: 'inference', message: completion.message };
  }

  const summary = sanitizeSummary(completion.text, config.summaryMaxTokens);
  if (!summary) return { ok: false, reason: 'inference', message: 'El compactador devolvió un resumen vacío.' };

  const tokens = estimateTokens(summary);
  const messageCount = input.previousMessageCount + transcript.included.length;

  try {
    if (!lastIncluded._id) {
      return { ok: false, reason: 'config', message: 'El mensaje cursor no tiene identificador.' };
    }

    const saved = await appendChatSummary({
      chatId: input.chatId,
      summary,
      cursorMessageId: String(lastIncluded._id),
      cursorAt: lastIncluded.createdAt,
      messageCount,
      tokens,
      expectedCursor: input.previousCursor,
      ...input.scope,
    });

    if (!saved.ok) {
      return {
        ok: false,
        reason: 'cursor_mismatch',
        currentSummary: saved.currentSummary,
      };
    }

    return {
      ok: true,
      summary,
      cursor: saved.cursor,
      cursorAt: lastIncluded.createdAt,
      messageCount,
      tokens,
      includedCount: transcript.included.length,
      remaining: transcript.remaining,
      applied: true,
      provider: inference.provider === 'venice' ? 'venice' : 'openai-compatible',
      model: inference.config.model,
      estimatedInputTokens,
      ...(completion.usage ? { usage: completion.usage } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      reason: 'config',
      message: error instanceof Error ? error.message : 'No se pudo persistir el resumen.',
    };
  }
}

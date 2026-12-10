/**
 * Verificación viva de checkpoints y telemetría de contexto.
 * Requiere Convex dev con al menos un turno del agente MotusDAO.
 */
import assert from 'node:assert/strict';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');
const chatId = process.env.HARNESS_CHAT_ID || 'jx76bfdvb6dwnvtmrj3shr0dkn8kfe6f';
const organizationId = process.env.HARNESS_ORG_ID || 'md7494ne7q39wzm0zm31q02aa98kfnnr';
const client = new ConvexHttpClient(process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL);
const secret = process.env.CONVEX_SERVER_SECRET;

const checkpoint = await client.query(anyApi.agentCheckpoints.getLatestAgentCheckpointServer, {
  serverSecret: secret,
  chatId,
});
assert.ok(checkpoint, 'no hay checkpoint');
assert.ok(checkpoint.runtime && checkpoint.modelState, 'runtime/modelState deben existir por separado');
assert.ok(typeof checkpoint.modelState.goal === 'string' && checkpoint.modelState.goal.length > 0);
assert.ok(Array.isArray(checkpoint.runtime.completedToolCalls));
for (const entry of checkpoint.runtime.completedToolCalls) {
  assert.ok(entry.signature && entry.tool && typeof entry.ok === 'boolean');
  assert.equal('data' in entry, false, 'el checkpoint no debe duplicar el resultado completo');
  assert.equal('result' in entry, false, 'el checkpoint no debe duplicar el resultado completo');
}
console.log('OK checkpoint:', checkpoint.status, 'tools=', checkpoint.runtime.completedToolCalls.length, 'next=', checkpoint.modelState.nextSteps.length);

const rows = await client.query(anyApi.inferenceUsage.listInferenceUsageServer, {
  serverSecret: secret,
  organizationId,
  chatId,
  limit: 5,
});
const withBreakdown = rows.find((row) => row.contextBreakdown);
assert.ok(withBreakdown, 'falta contextBreakdown en inferenceUsage');
assert.ok(withBreakdown.nativeTools === true || withBreakdown.nativeTools === false);
assert.ok(typeof withBreakdown.toolSchemaTokens === 'number');
console.log('OK telemetría:', {
  prompt: withBreakdown.promptTokens,
  estimated: withBreakdown.estimatedPromptTokens,
  native: withBreakdown.nativeTools,
  tools: withBreakdown.toolSchemaTokens,
  breakdown: withBreakdown.contextBreakdown,
});

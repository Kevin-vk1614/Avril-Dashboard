import test from 'node:test';
import assert from 'node:assert/strict';
import { callOpenAICompatible } from '../src/lib/inference.ts';

test('un fallo sin texto conserva el usage real del proveedor', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: '', reasoning_content: 'x' }, finish_reason: 'length' }],
        usage: { prompt_tokens: 983, completion_tokens: 1, total_tokens: 984 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const result = await callOpenAICompatible({
    config: { baseUrl: 'https://inference.test/v1', apiKey: 'test', model: 'test-model' },
    messages: [{ role: 'user', content: 'responde' }],
    maxTokens: 1,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'INFERENCE_ERROR');
  assert.equal(result.usage?.promptTokens, 983);
  assert.equal(result.usage?.completionTokens, 1);
});

/**
 * Team picker · verifica que la activación reutiliza el endpoint de Team,
 * respeta idempotencia y reporta fallos por arnés. No llama a la red real.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { activateNativeAgents, buildTeamContinuationMessage } from '../src/lib/activateNativeAgents.ts';

function mockFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(String(init?.body ?? '{}')) });
    return handler(calls.length, calls[calls.length - 1]);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

test('activa en el endpoint existente y distingue created/already_active', async () => {
  const mock = mockFetch((index) =>
    new Response(JSON.stringify({ ok: true, agentKey: index === 1 ? 'marketing' : 'prospecting', created: index === 1 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  );
  try {
    const result = await activateNativeAgents('session-1', ['marketing', 'prospecting', 'marketing']);
    assert.deepEqual(mock.calls.map((call) => call.body.kind), ['marketing', 'prospecting']);
    assert.deepEqual(result.activated, ['marketing']);
    assert.deepEqual(result.alreadyActive, ['prospecting']);
    assert.deepEqual(result.failed, []);
    assert.ok(mock.calls.every((call) => call.url === '/api/orchestration/agents/native'));
    assert.ok(mock.calls.every((call) => call.body.sessionId === 'session-1'));
  } finally {
    mock.restore();
  }
});

test('un fallo de permisos no oculta los arneses que sí se activaron', async () => {
  const mock = mockFetch((index) =>
    index === 1
      ? new Response(JSON.stringify({ ok: false, error: { message: 'Tu rol no permite añadir agentes.' } }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        })
      : new Response(JSON.stringify({ ok: true, agentKey: 'marketing', created: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
  );
  try {
    const result = await activateNativeAgents('session-1', ['support', 'marketing']);
    assert.deepEqual(result.activated, ['marketing']);
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].key, 'support');
    assert.match(result.failed[0].error, /rol/i);
  } finally {
    mock.restore();
  }
});

test('la activación continúa directamente con intenciones y planificación', () => {
  const message = buildTeamContinuationMessage(['marketing', 'prospecting']);
  assert.match(message, /Equipo activo: marketing, prospecting/);
  assert.match(message, /intención particular/i);
  assert.match(message, /plan de trabajo/i);
  assert.match(message, /No asignes actividades sin mi confirmación/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveExtensionExecutionLane,
  resolveExtensionHarnessType,
} from '../convex/lib/extensionAttribution.ts';
import { buildExtensionIdempotencyKey } from '../convex/lib/activityIdempotency.ts';

test('extension_invoke del orquestador se atribuye al orquestador', () => {
  assert.equal(resolveExtensionHarnessType(undefined, 'orchestrator'), 'orchestrator');
  assert.equal(resolveExtensionHarnessType(null, 'orchestrator'), 'orchestrator');
});

test('extension_invoke de un arnés conserva el arnés solicitado o su rol', () => {
  assert.equal(resolveExtensionHarnessType('marketing', 'marketing'), 'marketing');
  assert.equal(resolveExtensionHarnessType(undefined, 'prospecting'), 'prospecting');
});

test('solo cae en support si no hay rol reconocible', () => {
  assert.equal(resolveExtensionHarnessType(undefined, undefined), 'support');
  assert.equal(resolveExtensionHarnessType('crm', 'viewer'), 'support');
});

test('el carril de ejecución del orquestador es support, no un HARNESS_TYPE nuevo', () => {
  assert.equal(resolveExtensionExecutionLane(undefined, 'orchestrator'), 'support');
  assert.equal(resolveExtensionExecutionLane(null, 'orchestrator'), 'support');
});

test('un arnés conserva su propio carril de ejecución', () => {
  assert.equal(resolveExtensionExecutionLane(undefined, 'marketing'), 'marketing');
  assert.equal(resolveExtensionExecutionLane(undefined, 'prospecting'), 'prospecting');
  assert.equal(resolveExtensionExecutionLane('b2b', 'viewer'), 'b2b');
});

test('la clave de idempotencia es estable y distingue solicitudes', () => {
  const base = {
    sessionId: 's1',
    agentKey: 'swarm-strategy',
    extensionId: 'e1',
    toolId: 'fetch_url',
    args: { url: 'https://example.com', headers: { a: 1, b: 2 } },
  };
  const reordered = {
    ...base,
    args: { headers: { b: 2, a: 1 }, url: 'https://example.com' },
  };
  assert.equal(buildExtensionIdempotencyKey(base), buildExtensionIdempotencyKey(reordered));
  assert.notEqual(
    buildExtensionIdempotencyKey(base),
    buildExtensionIdempotencyKey({ ...base, args: { url: 'https://example.com/other' } }),
  );
  assert.notEqual(
    buildExtensionIdempotencyKey(base),
    buildExtensionIdempotencyKey({ ...base, agentKey: 'marketing' }),
  );
});

// Pruebas de agentExtensionsView (S01 · detalle de nodo). Sin red ni secretos.
// Ejecutar: node --test script/agent-extensions-view-check.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extensionRunsFromEvents,
  normalizeExtensions,
  pickIntent,
  redactText,
  redactValue,
  safeDisplay,
  safeHttpUrl,
} from '../src/lib/agentExtensionsView.ts';
import { simulatedRunEvents } from '../src/lib/agentExtensionsFixtures.ts';

const ev = (type, payload, s = 0, extra = {}) => ({
  _id: `e${s}${type}`,
  type,
  runId: 'run_1',
  payload,
  createdAt: new Date(Date.parse('2026-12-01T10:00:00.000Z') + s * 1000).toISOString(),
  ...extra,
});

test('tool.call.completed de una extensión -> ok con resultado real y origen real', () => {
  const runs = extensionRunsFromEvents(
    [ev('tool.call.completed', { extensionId: 'ext-ivan-fetch', extensionName: 'Fetch', tool: 'fetch_url', agentKey: 'b2b', isMock: false, httpStatus: 200, output: { title: 'Hola' }, codeUrl: 'https://github.com/x/y' })],
    'b2b'
  );
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'ok');
  assert.equal(runs[0].origin, 'real');
  assert.equal(runs[0].tool, 'fetch_url');
  assert.match(runs[0].output, /Hola/);
  assert.equal(runs[0].error, undefined);
  assert.equal(runs[0].codeUrl, 'https://github.com/x/y');
});

test('error.reported BLOCKED -> blocked; otros errores -> failed; no se mezclan', () => {
  const runs = extensionRunsFromEvents(
    [
      ev('error.reported', { status: 'BLOCKED', code: 'EXTENSION_DISABLED', reason: 'Extensión deshabilitada', extensionId: 'ext-valeria-youcom', tool: 'you_search', agentKey: 'b2b' }, 1),
      ev('error.reported', { status: 'FAILED', code: 'EXECUTION_ERROR', reason: 'Rate limit', extensionId: 'ext-valeria-youcom', tool: 'you_search', agentKey: 'b2b' }, 2),
    ],
    'b2b'
  );
  assert.deepEqual(runs.map((r) => r.status), ['failed', 'blocked']); // más reciente primero
  assert.equal(runs[1].code, 'EXTENSION_DISABLED');
  assert.equal(runs[0].output, undefined);
  assert.match(runs[0].error, /Rate limit/);
});

test('ignora eventos de otro agente y eventos que no son de extensiones', () => {
  const runs = extensionRunsFromEvents(
    [
      ev('tool.call.completed', { extensionId: 'ext-ivan-fetch', tool: 'fetch_url', agentKey: 'support' }),
      ev('tool.call.completed', { tool: 'otra', agentKey: 'b2b' }),
      ev('handoff.created', { extensionId: 'ext-ivan-fetch', agentKey: 'b2b' }),
    ],
    'b2b'
  );
  assert.equal(runs.length, 0);
});

test('isMock true -> mock; sin dato -> unknown (no se inventa)', () => {
  const [a, b] = extensionRunsFromEvents(
    [
      ev('tool.call.completed', { extensionId: 'x', tool: 't', agentKey: 'b2b', isMock: true, output: 1 }, 2),
      ev('tool.call.completed', { extensionId: 'y', tool: 't', agentKey: 'b2b', output: 1 }, 1),
    ],
    'b2b'
  );
  assert.equal(a.origin, 'mock');
  assert.equal(b.origin, 'unknown');
});

test('no muestra secretos en resultados ni errores', () => {
  const [ok] = extensionRunsFromEvents(
    [ev('tool.call.completed', { extensionId: 'x', tool: 't', agentKey: 'b2b', output: { api_key: 'sk-abcdefghijklmnopqrstuvwxyz', nota: 'Bearer abcdefghijkl123', ok: true } })],
    'b2b'
  );
  assert.doesNotMatch(ok.output, /sk-abcdef|abcdefghijkl123/);
  assert.match(ok.output, /\(oculto\)/);
  const [err] = extensionRunsFromEvents(
    [ev('error.reported', { status: 'FAILED', reason: 'fallo con token=supersecreto123 en la llamada', extensionId: 'x', tool: 't', agentKey: 'b2b' })],
    'b2b'
  );
  assert.doesNotMatch(err.error, /supersecreto123/);
});

test('redactValue oculta claves sensibles por nombre, también anidadas', () => {
  const r = redactValue({ a: { password: 'x', authorization: 'y', credentialRef: 'YOU_API_KEY' }, b: [{ token: 'z' }], ok: 'visible' });
  assert.equal(r.a.password, '(oculto)');
  assert.equal(r.a.authorization, '(oculto)');
  assert.equal(r.a.credentialRef, '(oculto)');
  assert.equal(r.b[0].token, '(oculto)');
  assert.equal(r.ok, 'visible');
});

test('safeDisplay trunca salidas enormes', () => {
  assert.ok(safeDisplay('a'.repeat(5000)).length < 1600);
});

test('safeHttpUrl rechaza esquemas peligrosos', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(safeHttpUrl('ftp://x'), undefined);
  assert.ok(safeHttpUrl('https://github.com/a/b'));
  assert.equal(safeHttpUrl(undefined), undefined);
});

test('normalizeExtensions tolera campos faltantes y ordena por nombre', () => {
  const list = normalizeExtensions([
    { extensionId: 'b', name: 'Zeta', type: 'MCP', enabled: true, assigned: true, tools: [{ id: 't1', permission: 'write' }] },
    { extensionId: 'a', name: 'Alfa' },
    { name: 'sin id' },
  ]);
  assert.deepEqual(list.map((x) => x.extensionId), ['a', 'b']);
  assert.equal(list[0].enabled, false);
  assert.equal(list[1].tools[0].permission, 'write');
  assert.equal(list[0].harnessOrigin, 'Sin origen declarado');
  assert.deepEqual(normalizeExtensions(null), []);
});

test('pickIntent prefiere la del arnés y cae a la estratégica', () => {
  const i = { strategic: 'Crecer ventas', harness: { b2b: 'Prospectar 10 cuentas' } };
  assert.deepEqual(pickIntent(i, 'b2b'), { text: 'Prospectar 10 cuentas', scope: 'harness' });
  assert.deepEqual(pickIntent(i, 'support'), { text: 'Crecer ventas', scope: 'strategic' });
  assert.equal(pickIntent({ strategic: null, harness: {} }, 'b2b'), null);
  assert.equal(pickIntent(null, 'b2b'), null);
});

test('redactText no toca texto normal', () => {
  assert.equal(redactText('Resultado correcto de la búsqueda'), 'Resultado correcto de la búsqueda');
});

test('completed con errorKind (rate_limited con HTTP 200) se muestra como error, no como éxito', () => {
  const [r] = extensionRunsFromEvents(
    [ev('tool.call.completed', { extensionId: 'ext-valeria-youcom', tool: 'you-search', agentKey: 'b2b', httpStatus: 200, errorKind: 'rate_limited', errorSource: 'provider', output: { x: 1 } })],
    'b2b'
  );
  assert.equal(r.status, 'failed');
  assert.equal(r.httpStatus, 200);
  assert.equal(r.errorKind, 'rate_limited');
  assert.equal(r.output, undefined);
  assert.match(r.error, /rate_limited/);
  assert.ok(r.note);
});

test('completed con isError true también es error', () => {
  const [r] = extensionRunsFromEvents([ev('tool.call.completed', { extensionId: 'x', tool: 't', agentKey: 'b2b', isError: true })], 'b2b');
  assert.equal(r.status, 'failed');
});

test('extrae provider, errorKind, errorSource, rpcCode, requestId y latencia cuando existen', () => {
  const [r] = extensionRunsFromEvents(
    [ev('error.reported', { status: 'FAILED', extensionId: 'x', tool: 'you-search', agentKey: 'b2b', provider: 'you.com', errorKind: 'auth', errorSource: 'provider', rpcCode: -32001, requestId: 'abc-1', latencyMs: 120.4, httpStatus: 401, reason: 'no autorizado' })],
    'b2b'
  );
  assert.equal(r.provider, 'you.com');
  assert.equal(r.errorKind, 'auth');
  assert.equal(r.errorSource, 'provider');
  assert.equal(r.rpcCode, -32001);
  assert.equal(r.requestId, 'abc-1');
  assert.equal(r.latencyMs, 120);
  assert.equal(r.status, 'failed');
});

test('campos opcionales ausentes quedan undefined (no se inventan)', () => {
  const [r] = extensionRunsFromEvents([ev('tool.call.completed', { extensionId: 'x', tool: 't', agentKey: 'b2b', output: 1 })], 'b2b');
  for (const k of ['provider', 'errorKind', 'errorSource', 'rpcCode', 'requestId', 'latencyMs', 'note']) assert.equal(r[k], undefined);
});

test('los metadatos nuevos tampoco filtran secretos', () => {
  const [r] = extensionRunsFromEvents(
    [ev('error.reported', { status: 'FAILED', extensionId: 'x', tool: 't', agentKey: 'b2b', requestId: 'token=supersecreto999', errorSource: 'Bearer abcdefghijkl123', reason: 'x' })],
    'b2b'
  );
  assert.doesNotMatch(JSON.stringify(r), /supersecreto999|abcdefghijkl123/);
});

test('ejemplo simulado: 4 casos, todos mock, sin proveedor alternativo', () => {
  const runs = extensionRunsFromEvents(simulatedRunEvents('b2b'), 'b2b');
  assert.equal(runs.length, 4);
  assert.ok(runs.every((r) => r.origin === 'mock'));
  assert.deepEqual(runs.map((r) => r.status).sort(), ['blocked', 'failed', 'failed', 'ok']);
  assert.ok(runs.some((r) => r.errorKind === 'rate_limited' && r.httpStatus === 200 && r.status === 'failed'));
  assert.ok(runs.some((r) => r.errorKind === 'auth' && r.status === 'failed'));
  assert.ok(runs.some((r) => r.status === 'blocked' && r.code === 'EXTENSION_DISABLED'));
  assert.ok(!JSON.stringify(runs).toLowerCase().includes('brave'));
});

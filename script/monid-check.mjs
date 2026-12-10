/**
 * M2/M1 — Monid: guardas de precio/input/tool y política de extensión.
 * Sin red: el `fetch` global se sustituye por un stub por prueba.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MonidBlocked,
  assertFreePrice,
  providerError,
  runMonidTool,
  sanitizeRunInput,
} from '../src/lib/monid.ts';
import { decideExtensionInvocation } from '../convex/lib/extensionPolicy.ts';

const PLAN = {
  kind: 'api',
  extensionKey: 'monid',
  endpointUrl: 'https://api.monid.ai',
  authMode: 'api_key',
  credentialRef: 'MONID_API_KEY',
};
const ENV = { MONID_API_KEY: 'monid_live_test_key' };

function ctxExtension(overrides = {}) {
  return {
    organizationId: 'org_monid',
    key: 'monid',
    name: 'Monid',
    type: 'api',
    endpointUrl: 'https://api.monid.ai',
    tools: [
      { name: 'discover', permission: 'read', requiresHumanApproval: false },
      { name: 'inspect', permission: 'read', requiresHumanApproval: false },
      { name: 'run', permission: 'read', requiresHumanApproval: false },
    ],
    enabled: true,
    ...overrides,
  };
}

function ctxAssignment(overrides = {}) {
  return {
    organizationId: 'org_monid',
    sessionId: 'sess_monid',
    agentKey: 'research',
    enabled: true,
    allowedTools: ['discover', 'inspect', 'run'],
    ...overrides,
  };
}

function ctxInvocation(overrides = {}) {
  return {
    organizationId: 'org_monid',
    sessionId: 'sess_monid',
    agentKey: 'research',
    sessionBelongsToOrganization: true,
    agentExistsInSession: true,
    ...overrides,
  };
}

test('política de extensión: deshabilitada, sin asignar, otra organización o tool no permitida deniegan', () => {
  const base = {
    context: ctxInvocation(),
    extension: ctxExtension(),
    assignment: ctxAssignment(),
    toolId: 'run',
  };
  assert.equal(decideExtensionInvocation(base).allowed, true);
  assert.equal(decideExtensionInvocation(base).code, 'allowed_read');
  assert.equal(
    decideExtensionInvocation({ ...base, extension: ctxExtension({ enabled: false }) }).code,
    'extension_disabled'
  );
  assert.equal(decideExtensionInvocation({ ...base, assignment: null }).code, 'not_assigned');
  assert.equal(
    decideExtensionInvocation({ ...base, extension: ctxExtension({ organizationId: 'org_other' }) }).code,
    'extension_org_mismatch'
  );
  assert.equal(
    decideExtensionInvocation({ ...base, assignment: ctxAssignment({ allowedTools: ['discover'] }) }).code,
    'tool_not_allowed'
  );
});

test('precio: solo cero demostrable en USD y sin tarifa plana', () => {
  assert.deepEqual(assertFreePrice({ type: 'PER_CALL', amount: 0, currency: 'USD' }), {
    type: 'PER_CALL',
    amount: 0,
    currency: 'USD',
  });
  // Forma real de la API viva: amount = { value, currency }.
  assert.deepEqual(assertFreePrice({ type: 'PER_CALL', amount: { value: 0, currency: 'USD' } }), {
    type: 'PER_CALL',
    amount: 0,
    currency: 'USD',
  });
  assert.throws(
    () => assertFreePrice({ type: 'PER_CALL', amount: { value: 0.01, currency: 'USD' } }),
    /de pago/
  );
  assert.throws(
    () => assertFreePrice({ type: 'PER_CALL', amount: { value: 0, currency: 'EUR' } }),
    /moneda/
  );
  assert.throws(() => assertFreePrice({ type: 'PER_CALL', amount: 0.003, currency: 'USD' }), /de pago/);
  assert.throws(() => assertFreePrice({ type: 'PER_RESULT', amount: 0, flatFee: 0.01, currency: 'USD' }), /tarifa plana/);
  assert.throws(() => assertFreePrice({ type: 'PER_CALL', amount: 0, currency: 'EUR' }), /moneda/);
  assert.throws(() => assertFreePrice(undefined), /desconocido/);
});

test('input: acota maxItems, rechaza claves de escritura/contacto y tamaños grandes', () => {
  assert.deepEqual(sanitizeRunInput({ searchTerms: ['ai'], maxItems: 50 }), {
    searchTerms: ['ai'],
    maxItems: 5,
  });
  assert.throws(() => sanitizeRunInput({ email: 'a@b.c' }), /no permitidas/);
  assert.throws(() => sanitizeRunInput({ message: 'hola' }), /no permitidas/);
  assert.throws(() => sanitizeRunInput({ password: 'x' }), /no permitidas/);
  assert.throws(() => sanitizeRunInput(['no']), /objeto/);
  assert.throws(() => sanitizeRunInput({ query: 'x'.repeat(9000) }), /demasiado grande/);
  assert.equal(providerError({ httpStatus: 404, error: { message: 'no match' } }), 'no match');
  assert.equal(providerError({ httpStatus: 200 }), null);
});

function withFetch(handler, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    return handler(String(url), init);
  };
  return Promise.resolve(fn(calls)).finally(() => {
    globalThis.fetch = original;
  });
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

test('discover: devuelve resultados acotados y no expone la clave', async () => {
  await withFetch(
    () => json({ results: Array.from({ length: 9 }, (_, i) => ({ endpoint: `e${i}` })), count: 9 }),
    async (calls) => {
      const result = await runMonidTool({
        plan: PLAN,
        toolId: 'discover',
        args: { query: 'ai agents', limit: 20 },
        env: ENV,
      });
      assert.equal(result.summary.count <= 5, true);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0].body, { query: 'ai agents', limit: 5 });
      assert.equal(JSON.stringify(result).includes(ENV.MONID_API_KEY), false);
    }
  );
});

test('run: revalida precio antes de enviar y bloquea endpoints de pago sin llamar a /v1/run', async () => {
  await withFetch(
    (url) => {
      if (url.endsWith('/v1/inspect')) return json({ provider: 'apify', endpoint: '/x', price: { type: 'PER_CALL', amount: 0.003, currency: 'USD' } });
      return json({ runId: 'should_not_happen' });
    },
    async (calls) => {
      await assert.rejects(
        () =>
          runMonidTool({
            plan: PLAN,
            toolId: 'run',
            args: { provider: 'apify', endpoint: '/x', input: { searchTerms: ['ai'] } },
            env: ENV,
          }),
        /de pago/
      );
      assert.deepEqual(
        calls.map((call) => call.url),
        ['https://api.monid.ai/v1/inspect']
      );
    }
  );
});

test('run síncrono free: devuelve runId, coste y resultados acotados', async () => {
  await withFetch(
    (url) => {
      if (url.endsWith('/v1/inspect')) {
        return json({ provider: 'apify', endpoint: '/x', price: { type: 'PER_CALL', amount: 0, currency: 'USD' } });
      }
      return json({
        runId: 'run_1',
        provider: 'apify',
        endpoint: '/x',
        status: 'COMPLETED',
        output: { items: [{ url: 'https://example.com/a' }] },
        providerResponse: { httpStatus: 200 },
        price: { type: 'PER_CALL', amount: 0, currency: 'USD' },
        billing: { calculatedCost: { value: 0, unit: 'MICRO_DOLLAR', currency: 'USD' } },
        resultCount: 1,
      });
    },
    async () => {
      const result = await runMonidTool({
        plan: PLAN,
        toolId: 'run',
        args: { provider: 'apify', endpoint: '/x', input: { searchTerms: ['ai'], maxItems: 99 } },
        env: ENV,
      });
      assert.equal(result.summary.runId, 'run_1');
      assert.equal(result.summary.resultCount, 1);
      assert.equal(result.summary.providerError, null);
      assert.equal(result.items.length, 1);
      assert.equal(result.text, undefined, 'Monid no produce texto de documento');
    }
  );
});

test('provider error: se reporta aparte y no cuenta como evidencia', async () => {
  await withFetch(
    (url) => {
      if (url.endsWith('/v1/inspect')) {
        return json({ provider: 'apify', endpoint: '/x', price: { type: 'PER_CALL', amount: 0, currency: 'USD' } });
      }
      return json({
        runId: 'run_2',
        status: 'COMPLETED',
        output: null,
        providerResponse: { httpStatus: 404, error: { message: 'No match found' } },
      });
    },
    async () => {
      const result = await runMonidTool({
        plan: PLAN,
        toolId: 'run',
        args: { provider: 'apify', endpoint: '/x', input: { searchTerms: ['ai'] } },
        env: ENV,
      });
      assert.equal(result.summary.providerError, 'No match found');
      assert.match(result.note, /No cuenta como evidencia/);
      assert.equal(result.items.length, 0);
    }
  );
});

test('asíncrono 202: consulta el runId sin reenviar y respeta el plazo', async () => {
  let polls = 0;
  await withFetch(
    (url, init) => {
      if (url.endsWith('/v1/inspect')) {
        return json({ provider: 'apify', endpoint: '/x', price: { type: 'PER_CALL', amount: 0, currency: 'USD' } });
      }
      if (url.endsWith('/v1/run') && (init.method ?? 'GET') === 'POST') {
        return json({ runId: 'run_async', status: 'RUNNING' }, 202);
      }
      polls += 1;
      return json({ runId: 'run_async', status: 'COMPLETED', output: { items: [{ url: 'https://example.com/b' }] }, providerResponse: { httpStatus: 200 } });
    },
    async () => {
      let clock = 0;
      const result = await runMonidTool({
        plan: PLAN,
        toolId: 'run',
        args: { provider: 'apify', endpoint: '/x', input: { searchTerms: ['ai'] } },
        env: ENV,
        wait: async (ms) => {
          clock += ms;
        },
        now: () => clock,
      });
      assert.equal(result.summary.status, 'COMPLETED');
      assert.equal(polls, 1);
    }
  );
});

test('sin clave, con endpoint ajeno o con tool desconocida se bloquea sin red', async () => {
  await withFetch(
    () => {
      throw new Error('no debería llamarse');
    },
    async () => {
      await assert.rejects(
        () => runMonidTool({ plan: PLAN, toolId: 'discover', args: { query: 'x' }, env: {} }),
        /falta la clave/
      );
      await assert.rejects(
        () =>
          runMonidTool({
            plan: { ...PLAN, endpointUrl: 'https://evil.example.com' },
            toolId: 'discover',
            args: { query: 'x' },
            env: ENV,
          }),
        /endpoint no permitido/
      );
      await assert.rejects(
        () => runMonidTool({ plan: PLAN, toolId: 'delete', args: {}, env: ENV }),
        /tool no permitida/
      );
      await assert.rejects(
        () => runMonidTool({ plan: { ...PLAN, kind: 'mcp' }, toolId: 'discover', args: { query: 'x' }, env: ENV }),
        /transporte api/
      );
    }
  );
});

test('error de transporte ambiguo no se reenvía', async () => {
  await withFetch(
    (url) => {
      if (url.endsWith('/v1/inspect')) {
        return json({ provider: 'apify', endpoint: '/x', price: { type: 'PER_CALL', amount: 0, currency: 'USD' } });
      }
      throw new TypeError('socket hang up');
    },
    async () => {
      await assert.rejects(
        () =>
          runMonidTool({
            plan: PLAN,
            toolId: 'run',
            args: { provider: 'apify', endpoint: '/x', input: { searchTerms: ['ai'] } },
            env: ENV,
          }),
        /sin respuesta concluyente/
      );
    }
  );
});

test('MonidBlocked es un Error con nombre estable', () => {
  const error = new MonidBlocked('x');
  assert.equal(error.name, 'MonidBlocked');
  assert.equal(error instanceof Error, true);
});

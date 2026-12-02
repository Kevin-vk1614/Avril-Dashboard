import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

// Next resolves this marker to its empty server-side entry. Map it to that entry
// for direct Node tests, while preserving the production server-only marker.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return nextResolve(
        new URL('../node_modules/next/dist/compiled/server-only/empty.js', import.meta.url).href,
        context,
      );
    }
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z]+$/i.test(specifier) &&
      context.parentURL
    ) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { executeYouSearch } = await import('../src/lib/sharedMcpExecutor.ts');
const ENDPOINT = 'https://api.you.com/mcp/free';
const schema = {
  type: 'object',
  required: ['query'],
  properties: {
    query: { type: 'string', minLength: 1 },
    count: { type: 'integer', minimum: 1, maximum: 100 },
    extraction: { type: 'string', enum: ['none', 'highlights', 'full_page'] },
  },
};

function sse(payload, headers = {}) {
  return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...headers },
  });
}

function makeServer({ toolResult, callStatus, authBody, rpcError, inputSchema = schema, hangOnCall = false } = {}) {
  const requests = [];
  const fetchMock = async (url, init) => {
    const message = JSON.parse(init.body);
    requests.push({ url: String(url), message, headers: new Headers(init.headers) });

    if (message.method === 'initialize') {
      if (authBody !== undefined) return new Response(authBody, { status: 401 });
      return sse({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'fake-you', version: '1' },
        },
      }, { 'mcp-session-id': 'fake-session' });
    }
    if (message.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (message.method === 'tools/list') {
      return sse({
        jsonrpc: '2.0',
        id: message.id,
        result: { tools: [{ name: 'you-search', ...(inputSchema != null ? { inputSchema } : {}) }] },
      });
    }
    if (message.method === 'tools/call') {
      if (hangOnCall) {
        return await new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          }, { once: true });
        });
      }
      if (callStatus) return new Response('rate limit reached', { status: callStatus });
      if (rpcError) return sse({ jsonrpc: '2.0', id: message.id, error: rpcError });
      return sse({
        jsonrpc: '2.0',
        id: message.id,
        result: toolResult ?? {
          structuredContent: {
            metadata: { search_uuid: 'request-123' },
            results: { web: [{ title: 'A result', url: 'https://example.com', description: 'A short snippet', fullPage: 'private page body' }] },
          },
          content: [{ type: 'text', text: 'full MCP response with private page body' }],
        },
      });
    }
    throw new Error(`Unexpected method ${message.method}`);
  };
  return { fetchMock, requests };
}

async function withFetch(fetchMock, callback) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock;
  try {
    await callback();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('initializes, discovers and calls you-search on one session with bounded arguments', async () => {
  const { fetchMock, requests } = makeServer();
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('  S01 MCP  ');
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.deepEqual(result.data.results, [{ title: 'A result', url: 'https://example.com/', description: 'A short snippet' }]);
      assert.equal(result.data.requestId, 'request-123');
      assert.equal(JSON.stringify(result).includes('full MCP response'), false);
      assert.equal(JSON.stringify(result).includes('private page body'), false);
    }
  });

  assert.deepEqual(requests.map(({ message }) => message.method), [
    'initialize', 'notifications/initialized', 'tools/list', 'tools/call',
  ]);
  assert.equal(requests[0].url, ENDPOINT);
  assert.equal(requests[2].headers.get('mcp-session-id'), 'fake-session');
  assert.equal(requests[3].headers.get('mcp-session-id'), 'fake-session');
  assert.equal(requests[3].headers.get('mcp-protocol-version'), '2025-03-26');
  assert.equal(requests[3].message.params.name, 'you-search');
  assert.deepEqual(requests[3].message.params.arguments, { query: 'S01 MCP', count: 3, extraction: 'none' });
  for (const request of requests) {
    assert.equal(request.headers.has('authorization'), false);
    assert.equal(request.headers.has('cookie'), false);
  }
});

test('an HTTP 200 result.isError stays a classified failure', async () => {
  const { fetchMock } = makeServer({
    toolResult: { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded' }] },
  });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'rate_limited');
      assert.equal(result.errorSource, 'tool_isError');
      assert.equal(result.httpStatus, 200);
      assert.equal(result.message, 'MCP tool returned an error.');
    }
  });
});

test('JSON-RPC failure diagnostics survive the You search executor', async () => {
  const { fetchMock } = makeServer({ rpcError: { code: -32029, message: 'Rate limit exceeded' } });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'rate_limited');
      assert.equal(result.errorSource, 'jsonrpc_error');
      assert.equal(result.rpcCode, -32029);
      assert.equal(result.httpStatus, 200);
      assert.equal(result.message, 'JSON-RPC request failed.');
      assert.equal(result.message.includes('Rate limit'), false);
    }
  });
});

test('HTTP rate limits preserve the client classification', async () => {
  const { fetchMock } = makeServer({ callStatus: 429 });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'rate_limited');
      assert.equal(result.httpStatus, 429);
      assert.equal(result.errorSource, 'http_error');
    }
  });
});

test('arguments rejected by the discovered schema never reach tools/call', async () => {
  const restrictiveSchema = {
    ...schema,
    properties: { ...schema.properties, query: { type: 'string', minLength: 100 } },
  };
  const { fetchMock, requests } = makeServer({ inputSchema: restrictiveSchema });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'validation');
  });
  assert.equal(requests.some(({ message }) => message.method === 'tools/call'), false);
});

test('you-search without inputSchema is rejected before tools/call', async () => {
  const { fetchMock, requests } = makeServer({ inputSchema: null });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'protocol');
      assert.match(result.message, /usable input schema/i);
    }
  });
  assert.equal(requests.some(({ message }) => message.method === 'tools/call'), false);
});

test('recognized JSON-RPC authentication error remains an auth failure', async () => {
  const { fetchMock } = makeServer({ rpcError: { code: -32001, message: 'Authentication required' } });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'auth');
  });
});

test('timeouts preserve the client classification', async () => {
  const { fetchMock } = makeServer({ hangOnCall: true });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP', { timeoutMs: 10 });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'timeout');
  });
});

test('authentication errors are sanitized and do not expose response credentials', async () => {
  const { fetchMock } = makeServer({ authBody: 'Bearer top-secret Cookie: session=private' });
  await withFetch(fetchMock, async () => {
    const result = await executeYouSearch('MCP');
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'auth');
      assert.equal(result.message.includes('top-secret'), false);
      assert.equal(result.message.includes('private'), false);
    }
  });
});

test('missing query fails before initializing MCP', async () => {
  let calls = 0;
  await withFetch(async () => { calls += 1; throw new Error('fetch should not be called'); }, async () => {
    const result = await executeYouSearch('  ');
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'validation');
  });
  assert.equal(calls, 0);
});

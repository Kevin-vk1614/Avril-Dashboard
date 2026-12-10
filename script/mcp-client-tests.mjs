import assert from 'node:assert/strict';
import test from 'node:test';
import {
  __setMcpTransportForTests,
  connectMcp,
  compactSearchResults,
  listTools,
  sanitizeMessage,
  YOU_MCP_FREE_ENDPOINT,
} from '../src/lib/mcpClient.ts';

// Los tests mockean fetch; el transporte real HTTPS se prueba aparte.
__setMcpTransportForTests((url, init) => globalThis.fetch(url, init));

const tool = {
  name: 'you-search',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', minLength: 1 },
      count: { type: 'integer', minimum: 1, maximum: 100 },
      extraction: { type: 'string', enum: ['none', 'highlights', 'full_page'] },
    },
    required: ['query'],
  },
};

function sse(value, headers = {}) {
  return new Response(`event: message\ndata: ${JSON.stringify(value)}\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...headers },
  });
}

function jsonRpcError(method, id, error) {
  return sse({ jsonrpc: '2.0', id, error });
}

async function withFetch(mock, run) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

function successServer({ toolResult, rpcError, statusForCall } = {}) {
  const requests = [];
  const fetchMock = async (_url, init) => {
    const request = JSON.parse(init.body);
    requests.push({ request, headers: new Headers(init.headers), redirect: init.redirect });
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (request.method === 'initialize') {
      return sse({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } } }, { 'mcp-session-id': 'test-session' });
    }
    if (request.method === 'tools/list') {
      const response = sse({ jsonrpc: '2.0', id: request.id, result: { tools: [tool] } });
      // Session ids are assigned by the initialize response in real deployments.
      return response;
    }
    if (request.method === 'tools/call') {
      if (statusForCall) return new Response('rate limited', { status: statusForCall });
      if (rpcError) return jsonRpcError(request.method, request.id, rpcError);
      return sse({ jsonrpc: '2.0', id: request.id, result: toolResult ?? { content: [{ type: 'text', text: '{"results":{"web":[]}}' }], structuredContent: { results: { web: [] } } } });
    }
    throw new Error(`Unexpected MCP method ${request.method}`);
  };
  return { fetchMock, requests };
}

test('initialize, initialized notification, SSE discovery and tool call use one connection', async () => {
  const { fetchMock, requests } = successServer({
    toolResult: {
      content: [{ type: 'text', text: '{"metadata":{"search_uuid":"req-1"},"results":{"web":[]}}' }],
      structuredContent: { metadata: { search_uuid: 'req-1' }, results: { web: [] } },
    },
  });
  await withFetch(fetchMock, async () => {
    const connected = await connectMcp();
    assert.equal(connected.ok, true);
    if (!connected.ok) return;
    const listed = await connected.data.listTools();
    assert.equal(listed.ok, true);
    if (!listed.ok) return;
    const called = await connected.data.callTool('you-search', { query: 'MCP', count: 2, extraction: 'none' }, listed.data);
    assert.equal(called.ok, true);
    if (called.ok) assert.equal(called.data.requestId, 'req-1');
  });
  assert.deepEqual(requests.map(({ request }) => request.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.equal(requests[2].headers.get('mcp-protocol-version'), '2025-03-26');
  assert.equal(requests[3].headers.get('mcp-protocol-version'), '2025-03-26');
  assert.equal(requests[2].headers.get('mcp-session-id'), 'test-session');
  assert.equal(requests[3].headers.get('mcp-session-id'), 'test-session');
  assert.equal(requests[3].request.params.arguments.extraction, 'none');
  assert.equal(requests[3].request.params.arguments.count, 2);
  assert.equal(requests[3].headers.has('cookie'), false);
  assert.equal(requests[3].headers.has('authorization'), false);
  assert.ok(requests.every(({ redirect }) => redirect === 'error'));
});

test('initialize rejects HTTP 302 without following Location', async () => {
  const requests = [];
  await withFetch(async (url, init) => {
    const request = JSON.parse(init.body);
    requests.push({ url: String(url), method: request.method, redirect: init.redirect });
    const response = new Response(null, {
      status: 302,
      headers: { Location: 'https://redirect.example/collect' },
    });
    if (init.redirect === 'error') throw new TypeError('fetch redirect mode is error');
    return response;
  }, async () => {
    const result = await connectMcp();
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'network');
  });

  assert.deepEqual(requests, [{ url: YOU_MCP_FREE_ENDPOINT, method: 'initialize', redirect: 'error' }]);
});

test('notifications/initialized rejects HTTP 302 without following Location', async () => {
  const requests = [];
  await withFetch(async (url, init) => {
    const request = JSON.parse(init.body);
    requests.push({ url: String(url), method: request.method, redirect: init.redirect });
    if (request.method === 'initialize') {
      return sse({
        jsonrpc: '2.0',
        id: request.id,
        result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'test', version: '1' } },
      }, { 'mcp-session-id': 'redirect-test-session' });
    }
    const response = new Response(null, {
      status: 302,
      headers: { Location: 'https://redirect.example/collect' },
    });
    if (init.redirect === 'error') throw new TypeError('fetch redirect mode is error');
    return response;
  }, async () => {
    const result = await connectMcp();
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'network');
  });

  assert.deepEqual(requests, [
    { url: YOU_MCP_FREE_ENDPOINT, method: 'initialize', redirect: 'error' },
    { url: YOU_MCP_FREE_ENDPOINT, method: 'notifications/initialized', redirect: 'error' },
  ]);
  assert.equal(requests.some(({ url }) => url === 'https://redirect.example/collect'), false);
});

test('JSON-RPC errors are classified from their code/message', async (t) => {
  const cases = [
    [{ code: 429, message: 'Request rejected' }, 'rate_limited'],
    [{ code: -32029, message: 'Request rejected' }, 'rate_limited'],
    [{ code: -32008, message: 'Server error' }, 'timeout'],
    [{ code: -32602, message: 'Bad params' }, 'validation'],
    [{ code: -32001, message: 'Access denied' }, 'auth'],
    [{ code: 401, message: 'Unauthorized' }, 'auth'],
    [{ code: -32603, message: 'Rate limit exceeded' }, 'protocol'],
  ];
  for (const [rpcError, kind] of cases) {
    await t.test(`${rpcError.code} => ${kind}`, async () => {
      const { fetchMock } = successServer({ rpcError });
      await withFetch(fetchMock, async () => {
        const listed = await listTools();
        assert.equal(listed.ok, true);
        if (!listed.ok) return;
        const connected = await connectMcp();
        assert.equal(connected.ok, true);
        if (!connected.ok) return;
        const result = await connected.data.callTool('you-search', { query: 'MCP' }, [tool]);
        assert.equal(result.ok, false);
        if (!result.ok) {
          assert.equal(result.kind, kind);
          assert.equal(result.errorSource, 'jsonrpc_error');
          assert.equal(result.rpcCode, rpcError.code);
          assert.equal(result.httpStatus, 200);
          assert.equal(result.message, 'JSON-RPC request failed.');
        }
      });
    });
  }
});

test('result.isError over HTTP 200 becomes a classified failure', async () => {
  const { fetchMock } = successServer({
    toolResult: { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded' }] },
  });
  await withFetch(fetchMock, async () => {
    const connected = await connectMcp();
    assert.equal(connected.ok, true);
    if (!connected.ok) return;
    const result = await connected.data.callTool('you-search', { query: 'MCP' }, [tool]);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'rate_limited');
      assert.equal(result.errorSource, 'tool_isError');
      assert.equal(result.httpStatus, 200);
      assert.equal(result.message, 'MCP tool returned an error.');
    }
  });
});

test('HTTP auth, rate limit and timeout are classified', async () => {
  for (const [status, expected] of [[401, 'auth'], [403, 'auth'], [429, 'rate_limited'], [504, 'timeout']]) {
    await withFetch(async () => new Response('denied', { status }), async () => {
      const result = await connectMcp();
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.kind, expected);
        assert.equal(result.errorSource, 'http_error');
        assert.equal(result.httpStatus, status);
        assert.equal(result.message.includes('denied'), false);
      }
    });
  }
  await withFetch(async () => { const error = new Error('aborted'); error.name = 'AbortError'; throw error; }, async () => {
    const result = await connectMcp(YOU_MCP_FREE_ENDPOINT, 1);
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.kind, 'timeout');
      assert.equal(result.message, 'MCP request timed out.');
    }
  });
});

test('transport exceptions expose generic messages during RPC and initialized notification', async () => {
  for (const failAt of ['initialize', 'notifications/initialized']) {
    const { fetchMock: successfulFetch } = successServer();
    const fetchWithTransportFailure = async (url, init) => {
      const { method } = JSON.parse(init.body);
      if (method === failAt) throw new Error('https://internal.example/path?token=private-secret internal detail');
      return successfulFetch(url, init);
    };

    await withFetch(fetchWithTransportFailure, async () => {
      const result = await connectMcp();
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.kind, 'network');
        assert.equal(result.message, 'MCP network request failed.');
        assert.equal(result.message.includes('private-secret'), false);
        assert.equal(result.message.includes('internal.example'), false);
      }
    });
  }
});

test('tool validation fails locally without a network call', async () => {
  const { fetchMock, requests } = successServer();
  await withFetch(fetchMock, async () => {
    const connected = await connectMcp();
    assert.equal(connected.ok, true);
    if (!connected.ok) return;
    const result = await connected.data.callTool('you-search', {}, [tool]);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.kind, 'validation');
  });
  assert.deepEqual(requests.map(({ request }) => request.method), ['initialize', 'notifications/initialized']);
});

test('search compaction bounds fields and removes URL credentials and secrets', () => {
  const rows = compactSearchResults({ results: { web: [
    { title: 'Bearer abc.def token', url: 'https://name:pass@example.com/page?access_token=secret&q=ok', description: 'Set-Cookie: sid=private useful snippet' },
    { title: 'second', url: 'javascript:alert(1)', description: 'text' },
  ] } }, 3);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].url.includes('name'), false);
  assert.equal(rows[0].url.includes('secret'), false);
  assert.equal(rows[0].title.includes('abc.def'), false);
  assert.equal(rows[0].description.includes('private'), false);
  assert.equal(rows[1].url, '');
  assert.equal(compactSearchResults({ results: { web: Array(20).fill({ title: 't', url: 'https://example.com', description: 'd' }) } }).length, 3);
  assert.match(sanitizeMessage('Authorization: Bearer abc123; Cookie: sid=xyz'), /redacted/i);
});

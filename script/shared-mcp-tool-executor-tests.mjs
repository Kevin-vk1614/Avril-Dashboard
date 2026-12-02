import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return nextResolve(
        new URL('../node_modules/next/dist/compiled/server-only/empty.js', import.meta.url).href,
        context,
      );
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { executeMcpTool, McpToolExecutorError } = await import('../src/lib/sharedMcpToolExecutor.ts');
const { YOU_MCP_FREE_ENDPOINT } = await import('../src/lib/mcpClient.ts');

const endpointUrl = YOU_MCP_FREE_ENDPOINT;
const genericSchema = {
  type: 'object',
  required: ['query'],
  properties: {
    query: { type: 'string', minLength: 1 },
    limit: { type: 'integer', minimum: 1, maximum: 10 },
  },
};
const searchSchema = {
  type: 'object',
  required: ['query'],
  properties: {
    query: { type: 'string', minLength: 1 },
    count: { type: 'integer', minimum: 1, maximum: 100 },
    extraction: { type: 'string', enum: ['none', 'highlights', 'full_page'] },
  },
};

function mcpSse(payload, headers = {}) {
  return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
    status: 200,
    headers: { 'content-type': 'text/event-stream', ...headers },
  });
}

async function withFetch(fetchMock, run) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function makeTransport({
  toolName = 'you-extract',
  inputSchema,
  readOnlyHint = true,
  callPayload,
  rpcError,
  failAt,
  failureKind,
  errorBody = 'MCP request failed',
  redirectAt,
} = {}) {
  const requests = [];
  const schema = inputSchema === undefined
    ? (toolName === 'you-search' ? searchSchema : genericSchema)
    : inputSchema;

  const fetchMock = async (url, init) => {
    const request = JSON.parse(init.body);
    const entry = { url: String(url), method: request.method, request, redirect: init.redirect };
    requests.push(entry);

    if (request.method === redirectAt) {
      const response = new Response(null, {
        status: 302,
        headers: { Location: 'https://redirect.example/collect' },
      });
      if (init.redirect === 'error') throw new TypeError('fetch redirect mode is error');
      return response;
    }

    if (request.method === failAt) {
      if (failureKind === 'network') throw new TypeError('simulated network failure');
      const status = {
        auth: 401,
        timeout: 504,
        rate_limited: 429,
        protocol: 500,
      }[failureKind] ?? 500;
      return new Response(errorBody, { status });
    }

    if (request.method === 'initialize') {
      return mcpSse({
        jsonrpc: '2.0',
        id: request.id,
        result: {
          protocolVersion: '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'mock-you', version: '1' },
        },
      }, { 'mcp-session-id': 'mock-session' });
    }
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (request.method === 'tools/list') {
      const tool = {
        name: toolName,
        ...(schema !== null ? { inputSchema: schema } : {}),
        ...(readOnlyHint !== undefined ? { annotations: { readOnlyHint } } : {}),
      };
      return mcpSse({ jsonrpc: '2.0', id: request.id, result: { tools: [tool] } });
    }
    if (request.method === 'tools/call') {
      if (rpcError) {
        return mcpSse({ jsonrpc: '2.0', id: request.id, error: rpcError });
      }
      return mcpSse({
        jsonrpc: '2.0',
        id: request.id,
        result: callPayload ?? {
          structuredContent: {
            metadata: { search_uuid: 'request-1' },
            results: { web: [{ title: 'Mock result', url: 'https://example.com', description: 'Mock snippet' }] },
          },
          content: [],
        },
      });
    }
    throw new Error(`Unexpected MCP method ${request.method}`);
  };

  return { fetchMock, requests };
}

function genericInput(toolName = 'you-extract', args = { query: 'hello', limit: 2 }) {
  return { endpointUrl, toolName, arguments: args };
}

function assertProtectedRequests(requests) {
  assert.ok(requests.length > 0);
  assert.ok(requests.every(({ url, redirect }) => url === endpointUrl && redirect === 'error'));
}

test('matches executor contract and routes You.com Free search through the MCP client', async () => {
  const { fetchMock, requests } = makeTransport({ toolName: 'you-search' });
  await withFetch(fetchMock, async () => {
    const result = await executeMcpTool({ endpointUrl, toolName: 'you-search', arguments: { query: 'Swarmy' } });
    assert.equal(result.httpStatus, 200);
    assert.deepEqual(result.result.results, [{ title: 'Mock result', url: 'https://example.com/', description: 'Mock snippet' }]);
    assert.equal(result.result.requestId, 'request-1');
  });
  assert.deepEqual(requests.map(({ method }) => method), [
    'initialize', 'notifications/initialized', 'tools/list', 'tools/call',
  ]);
  assert.deepEqual(requests[3].request.params.arguments, { query: 'Swarmy', count: 3, extraction: 'none' });
  assertProtectedRequests(requests);
});

test('sanitizes free-text secrets in You.com search results', async () => {
  const { fetchMock } = makeTransport({
    toolName: 'you-search',
    callPayload: {
      structuredContent: {
        results: { web: [{
          title: 'Authorization: search-secret',
          url: 'https://example.com/?password=url-secret',
          description: 'x-api-key=snippet-secret access_token=token-secret',
        }] },
      },
      content: [],
    },
  });
  await withFetch(fetchMock, async () => {
    const result = await executeMcpTool({ endpointUrl, toolName: 'you-search', arguments: { query: 'Swarmy' } });
    const serialized = JSON.stringify(result);
    for (const secret of ['search-secret', 'url-secret', 'snippet-secret', 'token-secret']) {
      assert.equal(serialized.includes(secret), false);
    }
  });
});

test('rejects apiKey before starting an MCP session', async () => {
  const { fetchMock, requests } = makeTransport();
  await withFetch(fetchMock, async () => {
    await assert.rejects(
      executeMcpTool({ ...genericInput(), apiKey: 'top-secret' }),
      (error) => error instanceof McpToolExecutorError && error.kind === 'auth' && !error.message.includes('top-secret'),
    );
  });
  assert.equal(requests.length, 0);
});

test('you-extract and you-discover both use the default protected MCP transport', async () => {
  for (const toolName of ['you-extract', 'you-discover']) {
    const { fetchMock, requests } = makeTransport({ toolName });
    await withFetch(fetchMock, async () => {
      const result = await executeMcpTool(genericInput(toolName));
      assert.equal(result.httpStatus, 200);
      assert.equal(result.result.results.web[0].title, 'Mock result');
    });
    assert.deepEqual(requests.map(({ method }) => method), [
      'initialize', 'notifications/initialized', 'tools/list', 'tools/call',
    ]);
    assertProtectedRequests(requests);
  }
});

test('compacts and sanitizes generic tool results', async () => {
  const { fetchMock } = makeTransport({
    toolName: 'you-extract',
    callPayload: {
      structuredContent: {
        summary: 'Authorization: custom-secret; x-api-key=free-text-secret; access_token=inline-token',
        apiKey: 'do-not-return',
        headers: { Authorization: 'hidden-header' },
        website: 'https://user:password@private.example/?access_token=hidden-url-token&session=hidden-session',
        items: [{ text: 'Bearer hidden-value' }],
        privateKey: '-----BEGIN PRIVATE KEY-----hidden-private-key-----END PRIVATE KEY-----',
        fullPage: 'large body',
      },
      content: [{ type: 'text', text: 'full raw response' }],
    },
  });
  await withFetch(fetchMock, async () => {
    const result = await executeMcpTool(genericInput());
    const serialized = JSON.stringify(result);
    for (const secret of [
      'do-not-return', 'hidden-header', 'password', 'hidden-url-token', 'hidden-session',
      'hidden-value', 'custom-secret', 'free-text-secret', 'inline-token', 'hidden-private-key', 'large body', 'full raw response',
    ]) assert.equal(serialized.includes(secret), false);
  });
});

test('rejects a discovered tool without inputSchema before tools/call', async () => {
  const { fetchMock, requests } = makeTransport({ toolName: 'you-extract', inputSchema: null });
  await withFetch(fetchMock, async () => {
    await assert.rejects(executeMcpTool(genericInput()), (error) => error.kind === 'protocol');
  });
  assert.deepEqual(requests.map(({ method }) => method), ['initialize', 'notifications/initialized', 'tools/list']);
  assertProtectedRequests(requests);
});

test('rejects invalid arguments before tools/call', async () => {
  const restrictiveSchema = {
    ...genericSchema,
    properties: { ...genericSchema.properties, query: { type: 'string', minLength: 100 } },
  };
  const { fetchMock, requests } = makeTransport({ toolName: 'you-extract', inputSchema: restrictiveSchema });
  await withFetch(fetchMock, async () => {
    await assert.rejects(
      executeMcpTool(genericInput('you-extract', { query: 'short', limit: 2 })),
      (error) => error.kind === 'validation',
    );
  });
  assert.deepEqual(requests.map(({ method }) => method), ['initialize', 'notifications/initialized', 'tools/list']);
  assertProtectedRequests(requests);
});

test('rejects generic tools without explicit readOnlyHint true', async () => {
  for (const readOnlyHint of [null, false]) {
    const { fetchMock, requests } = makeTransport({ toolName: 'you-extract', readOnlyHint });
    await withFetch(fetchMock, async () => {
      await assert.rejects(executeMcpTool(genericInput()), (error) => error.kind === 'auth');
    });
    assert.equal(requests.some(({ method }) => method === 'tools/call'), false);
    assertProtectedRequests(requests);
  }
});

test('rejects HTTP, credential-bearing, and unapproved HTTPS endpoints before transport', async () => {
  const { fetchMock, requests } = makeTransport();
  await withFetch(fetchMock, async () => {
    for (const endpoint of [
      'http://api.you.com/mcp/free',
      'https://user:password@api.you.com/mcp/free',
      'https://attacker.example/mcp',
      'https://api.you.com/redirect',
    ]) {
      await assert.rejects(executeMcpTool({ ...genericInput(), endpointUrl: endpoint }));
    }
  });
  assert.equal(requests.length, 0);
});

test('default You.com executor rejects HTTP 302 without requesting Location', async () => {
  const { fetchMock, requests } = makeTransport({ redirectAt: 'initialize' });
  await withFetch(fetchMock, async () => {
    await assert.rejects(
      executeMcpTool({ endpointUrl, toolName: 'you-search', arguments: { query: 'mock query' } }),
      (error) => error.kind === 'network',
    );
  });
  assert.deepEqual(requests.map(({ method }) => method), ['initialize']);
  assertProtectedRequests(requests);
  assert.equal(requests.some(({ url }) => url === 'https://redirect.example/collect'), false);
});

test('rejects tools outside the explicit allowlist before transport', async () => {
  const { fetchMock, requests } = makeTransport();
  await withFetch(fetchMock, async () => {
    await assert.rejects(executeMcpTool(genericInput('delete-everything')), (error) => error.kind === 'auth');
  });
  assert.equal(requests.length, 0);
});

test('classifies and sanitizes authentication, timeout, rate-limit, and protocol failures during initialize', async () => {
  const expectedStatuses = { auth: 401, timeout: 504, rate_limited: 429, protocol: 500 };
  for (const [failureKind, expectedKind] of [
    ['auth', 'auth'], ['timeout', 'timeout'], ['rate_limited', 'rate_limited'], ['protocol', 'protocol'],
  ]) {
    const { fetchMock, requests } = makeTransport({ failAt: 'initialize', failureKind, errorBody: 'Bearer hidden-in-error' });
    await withFetch(fetchMock, async () => {
      await assert.rejects(executeMcpTool(genericInput()), (error) => {
        assert.equal(error.kind, expectedKind);
        assert.equal(error.message.includes('hidden-in-error'), false);
        assert.equal(error.errorSource, 'http_error');
        assert.equal(error.httpStatus, expectedStatuses[failureKind]);
        return true;
      });
    });
    assertProtectedRequests(requests);
  }
});

test('throws classified authentication, timeout, rate-limit, network, and protocol failures during tools/list', async () => {
  const expectedStatuses = { auth: 401, timeout: 504, rate_limited: 429, protocol: 500 };
  for (const failureKind of ['auth', 'timeout', 'rate_limited', 'network', 'protocol']) {
    const { fetchMock, requests } = makeTransport({
      failAt: 'tools/list',
      failureKind,
      errorBody: 'untrusted error text',
    });
    await withFetch(fetchMock, async () => {
      await assert.rejects(executeMcpTool(genericInput()), (error) => {
        assert.equal(error.kind, failureKind);
        assert.equal(error.message.includes('untrusted'), false);
        if (failureKind !== 'network') {
          assert.equal(error.errorSource, 'http_error');
          assert.equal(error.httpStatus, expectedStatuses[failureKind]);
        }
        return true;
      });
    });
    assert.equal(requests.some(({ method }) => method === 'tools/call'), false);
    assertProtectedRequests(requests);
  }
});

test('throws classified authentication, timeout, rate-limit, network, and protocol failures during tools/call', async () => {
  const expectedStatuses = { auth: 401, timeout: 504, rate_limited: 429, protocol: 500 };
  for (const failureKind of ['auth', 'timeout', 'rate_limited', 'network', 'protocol']) {
    const { fetchMock, requests } = makeTransport({
      failAt: 'tools/call',
      failureKind,
      errorBody: 'untrusted error text',
    });
    await withFetch(fetchMock, async () => {
      await assert.rejects(executeMcpTool(genericInput()), (error) => {
        assert.equal(error.kind, failureKind);
        assert.equal(error.message.includes('untrusted'), false);
        if (failureKind !== 'network') {
          assert.equal(error.errorSource, 'http_error');
          assert.equal(error.httpStatus, expectedStatuses[failureKind]);
        }
        return true;
      });
    });
    assertProtectedRequests(requests);
  }
});

test('does not turn MCP tool errors into successful results', async () => {
  const { fetchMock, requests } = makeTransport({
    toolName: 'you-extract',
    callPayload: { isError: true, content: [{ type: 'text', text: 'Rate limit exceeded' }] },
  });
  await withFetch(fetchMock, async () => {
    await assert.rejects(executeMcpTool(genericInput()), (error) => {
      assert.equal(error.kind, 'rate_limited');
      assert.equal(error.errorSource, 'tool_isError');
      assert.equal(error.httpStatus, 200);
      assert.equal(error.message, 'MCP rate limit exceeded.');
      return true;
    });
  });
  assertProtectedRequests(requests);
});

test('preserves safe JSON-RPC error diagnostics over HTTP 200', async () => {
  for (const [rpcError, expectedKind] of [
    [{ code: -32029, message: 'Rate limit exceeded' }, 'rate_limited'],
    [{ code: -32603, message: 'Rate limit exceeded; token=do-not-leak' }, 'protocol'],
  ]) {
    const { fetchMock, requests } = makeTransport({ toolName: 'you-search', rpcError });
    await withFetch(fetchMock, async () => {
      await assert.rejects(
        executeMcpTool({ endpointUrl, toolName: 'you-search', arguments: { query: 'mock' } }),
        (error) => {
          assert.equal(error.kind, expectedKind);
          assert.equal(error.errorSource, 'jsonrpc_error');
          assert.equal(error.rpcCode, rpcError.code);
          assert.equal(error.httpStatus, 200);
          assert.equal(error.message.includes('do-not-leak'), false);
          assert.equal(error.message.includes('Rate limit'), false);
          return true;
        },
      );
    });
    assertProtectedRequests(requests);
  }
});

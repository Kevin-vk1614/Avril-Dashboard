import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = new URL('../', import.meta.url);

function resolveTsCandidate(baseSpec, baseUrl) {
  const suffixes = /\.[a-z]+$/i.test(baseSpec) ? [''] : ['.ts', '/index.ts', '.js', ''];
  for (const suffix of suffixes) {
    const candidate = new URL(`${baseSpec}${suffix}`, baseUrl);
    if (fs.existsSync(fileURLToPath(candidate))) {
      return candidate.href;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'server-only') {
      return { shortCircuit: true, url: 'data:text/javascript,' };
    }
    if (specifier === 'next/server') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export class NextResponse { static json(body, init) { return { body, init }; } }',
      };
    }
    if (context.parentURL && context.parentURL.includes('/node_modules/')) {
      return nextResolve(specifier, context);
    }
    if (specifier.startsWith('@/')) {
      const resolved = resolveTsCandidate(specifier.slice(2), repoRoot);
      if (resolved) return nextResolve(resolved, context);
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL) {
      const resolved = resolveTsCandidate(specifier, context.parentURL);
      if (resolved) return nextResolve(resolved, context);
    }
    return nextResolve(specifier, context);
  },
});

process.env.SWARMY_CONVEX_URL = 'https://stub-convex.local';
process.env.SWARMY_CONVEX_SERVER_SECRET = 'stub_secret_for_unit_tests_123456';
process.env.SWARMY_TENANT_ID = 'tenant_swarmy_test';
process.env.SWARMY_WORKSPACE_ID = 'ws_swarmy_test';

const { ConvexHttpClient } = await import('convex/browser');
const {
  dispatchSharedMcp,
  invokeExtensionCapability,
  registerSharedMcpExecutor,
} = await import('../src/lib/swarmyExtensions.ts');
const swarmyRunsMod = await import('../src/lib/swarmyRuns.ts');
const buildRuns = Object.values(swarmyRunsMod).find((fn) => typeof fn === 'function');

const YOU_EXTENSION = {
  extensionId: 'ext-valeria-youcom',
  name: 'You.com Search (MCP Free W46)',
  type: 'MCP',
  harnessOrigin: 'Valeria ? You.com MCP (W46)',
  codeUrl: 'https://github.com/Avril-Systems/Avril-Dashboard/pull/6',
  endpointUrl: 'https://api.you.com/mcp/free',
  config: { sandbox: true, provider: 'you.com', profile: 'free', remoteToolName: 'you-search' },
};

function installConvexStub(effectiveCredentialRef = null) {
  const ingestedEvents = [];
  const origQuery = ConvexHttpClient.prototype.query;
  const origMutation = ConvexHttpClient.prototype.mutation;

  ConvexHttpClient.prototype.query = async () => ({
    authorized: true,
    effectiveCredentialRef,
    extension: YOU_EXTENSION,
  });

  ConvexHttpClient.prototype.mutation = async (_fn, args) => {
    const eventId = `evt_test_${ingestedEvents.length + 1}`;
    ingestedEvents.push({
      _id: eventId,
      _creationTime: Date.now(),
      runId: args.runId,
      eventType: args.eventType,
      payload: args.payload,
      idempotencyKey: args.idempotencyKey,
      humanApprovalRequired: args.humanApprovalRequired,
    });
    return { eventId };
  };

  return {
    ingestedEvents,
    restore() {
      ConvexHttpClient.prototype.query = origQuery;
      ConvexHttpClient.prototype.mutation = origMutation;
    },
  };
}

test('rechaza credentialRef en You.com Free con BLOCKED/CREDENTIAL_NOT_SUPPORTED antes de resolver secretos en process.env', async () => {
  const convex = installConvexStub('TRAP_YOU_SECRET_KEY');
  delete process.env.TRAP_YOU_SECRET_KEY;
  let executorCalls = 0;
  let fetchCount = 0;
  const origFetch = globalThis.fetch;

  registerSharedMcpExecutor(async () => {
    executorCalls += 1;
    throw new Error('NO_DEBIO_INVOCAR_EXECUTOR');
  });

  globalThis.fetch = async () => {
    fetchCount += 1;
    throw new Error('NO_DEBIO_INVOCAR_FETCH');
  };

  try {
    const outcome = await invokeExtensionCapability({
      agentKey: 'orchestrator',
      runId: 'run_you_cred_block',
      requestId: 'req_cred_block',
      extensionId: 'ext-valeria-youcom',
      toolId: 'you_search',
      args: { query: 'avril swarmy' },
    });

    assert.equal(executorCalls, 0);
    assert.equal(fetchCount, 0);
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      // Si hubiera intentado resolver TRAP_YOU_SECRET_KEY en process.env, fallaria con EXECUTION_ERROR
      assert.equal(outcome.error.code, 'CREDENTIAL_NOT_SUPPORTED');
    }

    assert.equal(convex.ingestedEvents.length, 1);
    assert.equal(convex.ingestedEvents[0].eventType, 'error.reported');
    assert.equal(convex.ingestedEvents[0].payload.status, 'BLOCKED');
    assert.equal(convex.ingestedEvents[0].payload.code, 'CREDENTIAL_NOT_SUPPORTED');
  } finally {
    globalThis.fetch = origFetch;
    registerSharedMcpExecutor(dispatchSharedMcp);
    convex.restore();
  }
});

test('no resuelve credenciales desde process.env para You.com Free aunque exista YOU_API_KEY en el entorno', async () => {
  const convex = installConvexStub(null);
  process.env.YOU_API_KEY = 'secret_env_must_never_be_used_987654';
  let executorCalls = 0;

  registerSharedMcpExecutor(async (params) => {
    executorCalls += 1;
    assert.equal(params.apiKey, undefined);
    assert.equal(params.toolName, 'you-search');
    return { httpStatus: 200, result: { query: 'test', results: [] } };
  });

  try {
    const outcome = await invokeExtensionCapability({
      agentKey: 'orchestrator',
      runId: 'run_you_no_env',
      requestId: 'req_no_env',
      extensionId: 'ext-valeria-youcom',
      toolId: 'you_search',
      args: { query: 'test' },
    });

    assert.equal(outcome.ok, true);
    assert.equal(executorCalls, 1);
    assert.equal(convex.ingestedEvents[0].eventType, 'tool.call.completed');
    assert.equal(convex.ingestedEvents[0].payload.credentialRef, 'NONE');
  } finally {
    delete process.env.YOU_API_KEY;
    registerSharedMcpExecutor(dispatchSharedMcp);
    convex.restore();
  }
});

test('falla explicitamente si falta sharedMcpExecutor y nunca invoca mcpJsonRpc ni fetch para You.com Free', async () => {
  const convex = installConvexStub(null);
  let fetchCount = 0;
  const origFetch = globalThis.fetch;

  globalThis.fetch = async () => {
    fetchCount += 1;
    throw new Error('NO_DEBIO_USAR_MCP_JSON_RPC_NI_FETCH');
  };

  registerSharedMcpExecutor(null);

  try {
    const outcome = await invokeExtensionCapability({
      agentKey: 'orchestrator',
      runId: 'run_you_no_executor',
      requestId: 'req_no_executor',
      extensionId: 'ext-valeria-youcom',
      toolId: 'you_search',
      args: { query: 'avril' },
    });

    assert.equal(fetchCount, 0);
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.error.code, 'EXECUTION_ERROR');
      assert.match(outcome.error.message, /ejecutor MCP compartido no esta registrado/i);
    }

    assert.equal(convex.ingestedEvents.length, 1);
    assert.equal(convex.ingestedEvents[0].eventType, 'error.reported');
    assert.equal(convex.ingestedEvents[0].payload.status, 'FAILED');
  } finally {
    globalThis.fetch = origFetch;
    registerSharedMcpExecutor(dispatchSharedMcp);
    convex.restore();
  }
});

test('registra rate_limited con HTTP 200 como error.reported FAILED en Runs y nunca como tool.call.completed', async () => {
  const convex = installConvexStub(null);

  registerSharedMcpExecutor(async () => {
    throw Object.assign(new Error('You.com MCP rate limit exceeded'), {
      kind: 'rate_limited',
      httpStatus: 200,
      errorSource: 'mcp_tool_result',
      rpcCode: -32029,
    });
  });

  try {
    const outcome = await invokeExtensionCapability({
      agentKey: 'orchestrator',
      runId: 'run_you_rate_limited',
      requestId: 'req_rate_limited',
      extensionId: 'ext-valeria-youcom',
      toolId: 'you_search',
      args: { query: 'rate limit test' },
    });

    assert.equal(outcome.ok, false);
    assert.equal(convex.ingestedEvents.length, 1);
    const ev = convex.ingestedEvents[0];
    assert.equal(ev.eventType, 'error.reported');
    assert.equal(ev.payload.status, 'FAILED');
    assert.equal(ev.payload.code, 'EXECUTION_ERROR');
    assert.equal(ev.payload.errorKind, 'rate_limited');
    assert.equal(ev.payload.httpStatus, 200);
    assert.equal(ev.payload.errorSource, 'mcp_tool_result');
    assert.equal(ev.payload.rpcCode, -32029);

    assert.equal(typeof buildRuns, 'function');
    const runs = buildRuns(convex.ingestedEvents);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].runId, 'run_you_rate_limited');
    assert.equal(runs[0].blocked, false);
  } finally {
    registerSharedMcpExecutor(dispatchSharedMcp);
    convex.restore();
  }
});

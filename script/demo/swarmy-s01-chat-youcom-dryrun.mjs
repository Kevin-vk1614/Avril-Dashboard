import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

const repoRoot = new URL('../../', import.meta.url);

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
        url: `data:text/javascript,
          export class NextResponse extends Response {
            static json(body, init = {}) {
              return new Response(JSON.stringify(body), {
                ...init,
                headers: { 'content-type': 'application/json', ...(init.headers || {}) },
              });
            }
          }
        `,
      };
    }
    if (specifier.endsWith('.json')) {
      const jsonTarget = specifier.startsWith('@/')
        ? new URL(specifier.slice(2), repoRoot)
        : context.parentURL
          ? new URL(specifier, context.parentURL)
          : null;
      if (jsonTarget && fs.existsSync(fileURLToPath(jsonTarget))) {
        const jsonText = fs.readFileSync(fileURLToPath(jsonTarget), 'utf8');
        return {
          shortCircuit: true,
          url: 'data:text/javascript,' + encodeURIComponent('export default ' + jsonText),
        };
      }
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

// Aislamiento total local: 0 escrituras a Convex staging y 0 llamadas reales a You.com
process.env.DASHBOARD_APP_TOKEN = 'dryrun_dashboard_token_local_only';
process.env.SWARMY_DRYRUN_MOCK = 'true';
process.env.NEXT_PUBLIC_CONVEX_URL = 'https://dryrun-convex.local';
process.env.CONVEX_URL = 'https://dryrun-convex.local';
process.env.SWARMY_CONVEX_URL = 'https://dryrun-convex.local';
process.env.CONVEX_SERVER_SECRET = 'dryrun_secret_local_only_1234567890';
process.env.SWARMY_CONVEX_SERVER_SECRET = 'dryrun_secret_local_only_1234567890';
process.env.SWARMY_TENANT_ID = 'tenant_swarmy_dryrun';
process.env.SWARMY_WORKSPACE_ID = 'ws_swarmy_dryrun';
process.env.INFERENCE_BASE_URL = 'https://dryrun-inference.local/v1';
process.env.INFERENCE_API_KEY = 'dryrun_inference_key_local_only';
process.env.INFERENCE_MODEL = 'dryrun-model';

const { ConvexHttpClient } = await import('convex/browser');
const {
  DEFAULT_W46_EXTENSIONS,
  dispatchSharedMcp,
  registerSharedMcpExecutor,
} = await import('../../src/lib/swarmyExtensions.ts');
const swarmyRunsMod = await import('../../src/lib/swarmyRuns.ts');
const buildRuns = Object.values(swarmyRunsMod).find((fn) => typeof fn === 'function');
const { POST } = await import('../../app/api/chat/respond/route.ts');

const recordedEvents = [];
const sessionId = `dryrun_s01_${Date.now().toString(36)}`;
const expectedRunId = `run_chat_${sessionId}`;
let inferenceTurn = 0;
let simulatedMcpCalls = 0;

ConvexHttpClient.prototype.query = async (_fn, args = {}) => {
  if (args && typeof args === 'object' && 'extensionId' in args) {
    return {
      authorized: true,
      effectiveCredentialRef: null,
      extension: DEFAULT_W46_EXTENSIONS.find((e) => e.extensionId === 'ext-valeria-youcom'),
    };
  }
  if (args && typeof args === 'object' && 'agentKey' in args) { return DEFAULT_W46_EXTENSIONS.map((ext) => ({ ...ext, enabled: true })); }
  return [];
};

ConvexHttpClient.prototype.mutation = async (_fn, args = {}) => {
  if (args && typeof args === 'object' && 'eventType' in args && 'runId' in args) {
    const eventId = `evt_dryrun_${recordedEvents.length + 1}`;
    recordedEvents.push({
      _id: eventId,
      _creationTime: Date.now(),
      runId: args.runId,
      eventType: args.eventType,
      payload: args.payload,
      idempotencyKey: args.idempotencyKey,
      humanApprovalRequired: args.humanApprovalRequired,
    });
    return { eventId };
  }
  if (args && typeof args === 'object' && 'sessionId' in args && 'agentKey' in args && !('tool' in args)) {
    return {
      chatId: `chat_${sessionId}`,
      agent: {
        agentKey: 'orchestrator',
        name: 'Avril Orquestador',
        role: 'orchestrator',
        meta: { kind: 'orchestrator', authorized: true },
      },
    };
  }
  return { ok: true };
};

const origFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const target = String(url);
  if (target.startsWith('https://dryrun-inference.local/')) {
    inferenceTurn += 1;
    const rawBody = String(init?.body ?? '{}');
    if (inferenceTurn === 1) {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                role: 'assistant',
                content:
                  'Consultando You.com en modo simulado.\n```tool\n{"tool":"invoke_extension","arguments":{"extensionId":"ext-valeria-youcom","toolId":"you_search","input":{"query":"estado arquitectura Avril Swarmy S01"}}}\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    assert.match(rawBody, /Resultado simulado de You\.com MCP Free/);
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              role: 'assistant',
              content:
                'Segun la consulta simulada en You.com MCP Free, la integracion S01 opera de forma aislada y registra trazabilidad en Runs.',
            },
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }

  throw new Error(`BLOQUEADO_EN_DRYRUN: intento de salida de red hacia ${target}`);
};

registerSharedMcpExecutor(async (params) => {
  simulatedMcpCalls += 1;
  assert.equal(params.endpointUrl, 'https://api.you.com/mcp/free');
  assert.equal(params.toolName, 'you-search');
  assert.equal(params.apiKey, undefined);
  return {
    httpStatus: 200,
    result: {
      provider: 'you.com',
      query: params.arguments.query,
      results: [
        {
          title: 'Resultado simulado de You.com MCP Free',
          url: 'https://example.org/avril-swarmy-s01-mock',
          snippet: 'Evidencia simulada sin llamadas externas para validar el ciclo de chat y Runs.',
        },
      ],
    },
  };
});

try {
  const req = new Request('http://localhost:3000/api/chat/respond', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-dashboard-token': 'dryrun_dashboard_token_local_only',
    },
    body: JSON.stringify({
      sessionId,
      agentKey: 'orchestrator',
      model: 'openai',
      message: 'Busca informacion sobre el estado de Avril Swarmy S01 (ensayo simulado).',
    }),
  });

  const res = await POST(req);
  const json = await res.json();

  assert.equal(res.status, 200, `HTTP inesperado: ${res.status} ${JSON.stringify(json)}`);
  assert.equal(inferenceTurn, 2, 'Debe completar ambos turnos de inferencia (herramienta + respuesta final)');
  assert.equal(simulatedMcpCalls, 1, 'Debe invocar exactamente una vez el transporte MCP simulado');
  assert.match(json.reply ?? '', /Segun la consulta simulada en You\.com MCP Free/);

  assert.equal(recordedEvents.length, 1);
  const ev = recordedEvents[0];
  assert.equal(ev.runId, expectedRunId);
  assert.equal(ev.eventType, 'tool.call.completed');
  assert.equal(ev.payload.isMock, true);
  assert.equal(ev.payload.provider, 'you.com');
  assert.equal(ev.payload.extensionId, 'ext-valeria-youcom');
  assert.equal(ev.payload.tool, 'you_search');

  const runs = buildRuns(recordedEvents);
  assert.equal(runs.length, 1);
  assert.equal(runs[0].hasMock, true);
  assert.equal(runs[0].hasReal, false);

  console.log('PASS: Ensayo simulado E2E /api/chat/respond -> invoke_extension -> respuesta final -> Runs (isMock: true)');
  console.log(
    JSON.stringify(
      {
        runId: ev.runId,
        eventType: ev.eventType,
        isMock: ev.payload.isMock,
        provider: ev.payload.provider,
        inferenceTurns: inferenceTurn,
        simulatedMcpCalls,
      },
      null,
      2
    )
  );
} finally {
  delete process.env.SWARMY_DRYRUN_MOCK;
  globalThis.fetch = origFetch;
  registerSharedMcpExecutor(dispatchSharedMcp);
}



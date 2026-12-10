/**
 * Prueba real de P3: registro → asignación → autorización por rol → cola →
 * worker → cliente MCP (You.com Free) → evento y resultado.
 *
 * No simula Convex ni el MCP: usa el deployment dev configurado en .env.local,
 * el worker real (`--once`) y el cliente MCP real.
 *
 * Uso: node script/extensions-e2e-check.mjs
 */
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile('.env.local');

const URL_ = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const SESSION = process.argv[2] || 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const ADMIN = '0xeeae6ccf3da51ff3531414fd1960a843ad3c5296';
const VIEWER = '0xe2e00000000000000000000000000000000000e2';
const AGENT = 'swarm-strategy';
const OTHER_AGENT = 'marketing';

if (!URL_ || !SECRET || !TENANT || !WORKSPACE) {
  console.error('Falta configuración: NEXT_PUBLIC_CONVEX_URL / CONVEX_SERVER_SECRET / SWARMY_TENANT_ID / SWARMY_WORKSPACE_ID');
  process.exit(2);
}

const client = new ConvexHttpClient(URL_);
const results = [];
function ok(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
}
function fail(name, error) {
  results.push({ name, ok: false, detail: String(error?.message ?? error) });
  console.log(`FAIL  ${name} — ${String(error?.message ?? error)}`);
}
function expectDenied(name, promise, pattern) {
  return promise.then(
    () => fail(name, new Error('se esperaba rechazo y la operación pasó')),
    (error) => {
      const text = String(error?.message ?? error);
      if (pattern && !text.includes(pattern)) return fail(name, new Error(`rechazo inesperado: ${text}`));
      ok(name, text.slice(0, 120));
    },
  );
}

const session = await client.query(anyApi.serverOrchestration.getSessionServer, {
  sessionId: SESSION,
  serverSecret: SECRET,
});
const organizationId = String(session.organizationId);
console.log(`\nSesión ${SESSION} · organización ${organizationId} · agente ${AGENT}\n`);

const READ_TOOLS = [{ name: 'you-search', permission: 'read', requiresHumanApproval: false }];
const WRITE_TOOLS = [{ name: 'you-search', permission: 'write', requiresHumanApproval: true }];

// 1. RBAC: un viewer no puede administrar capacidades.
await expectDenied(
  'RBAC: viewer no puede registrar capacidad',
  client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: VIEWER,
    organizationId,
    key: 'you-free-viewer',
    name: 'You.com Free (viewer)',
    type: 'mcp',
    endpointUrl: 'https://api.you.com/mcp/free',
    tools: READ_TOOLS,
    enabled: true,
    actor: 'e2e',
  }),
  'forbidden',
);

// 2. Un admin sí.
const upserted = await client.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  key: 'you-free',
  name: 'You.com Free',
  type: 'mcp',
  endpointUrl: 'https://api.you.com/mcp/free',
  tools: READ_TOOLS,
  enabled: true,
  actor: 'e2e',
});
ok('RBAC: admin registra capacidad', `extensionId=${upserted.extensionId}`);

// 3. El endpoint ya no usa una allowlist global; se exige HTTPS válido.
// La protección SSRF se verifica al conectar (DNS + IP pinneada).
await expectDenied(
  'Política: endpoint HTTP rechazado',
  client.mutation(anyApi.extensions.upsertExtensionServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    organizationId,
    key: 'evil',
    name: 'Evil MCP',
    type: 'mcp',
    endpointUrl: 'http://evil.example/mcp',
    tools: READ_TOOLS,
    enabled: true,
    actor: 'e2e',
  }),
  'invalid_extension',
);

// 4. Asignación por (sesión, agente).
const assigned = await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: upserted.extensionId,
  enabled: true,
  allowedTools: ['you-search'],
  actor: 'e2e',
});
ok('Asignación creada', `assignmentId=${assigned.assignmentId} tools=${assigned.allowedTools.join(',')}`);

// 5. Un viewer no puede solicitar ejecución (operator mínimo).
await expectDenied(
  'RBAC: viewer no puede ejecutar',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: VIEWER,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: upserted.extensionId,
    toolId: 'you-search',
    args: { query: 'MCP' },
  }),
  'forbidden',
);

// 6. Aislamiento: otro agente de la misma sesión no tiene la asignación.
await expectDenied(
  'Aislamiento: agente sin asignación rechazado',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: OTHER_AGENT,
    extensionId: upserted.extensionId,
    toolId: 'you-search',
    args: { query: 'MCP' },
  }),
  'not_assigned',
);

// 8. Encendido real: se encola y devuelve activityId.
const queued = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: upserted.extensionId,
  toolId: 'you-search',
  args: { query: 'Model Context Protocol specification', count: 2 },
  harnessType: 'support',
});
ok('Invocación encolada', `activityId=${queued.activityId} run=${queued.runId}`);

// 9. El worker real la ejecuta (sin simulación de Convex ni del MCP).
const worker = spawn(process.execPath, ['script/harness-worker.mjs', '--once', '--harness=support'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
let workerOut = '';
worker.stdout.on('data', (chunk) => { workerOut += chunk.toString(); });
worker.stderr.on('data', (chunk) => { workerOut += chunk.toString(); });
const workerExit = await new Promise((resolve) => worker.on('exit', resolve));
if (workerExit !== 0) {
  console.log(workerOut.split('\n').slice(-12).join('\n'));
  fail('Worker --once', new Error(`exit ${workerExit}`));
} else {
  ok('Worker ejecutó el ciclo', `exit ${workerExit}`);
}

// 10. Resultado y trazabilidad.
let activity = null;
for (let attempt = 0; attempt < 30; attempt += 1) {
  activity = await client.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId: queued.activityId,
  });
  if (activity && activity.status !== 'queued' && activity.status !== 'running') break;
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

if (!activity) {
  fail('Actividad recuperada', new Error('no existe la actividad'));
} else if (activity.status === 'failed' && /rate_limited/i.test(String(activity.error ?? ''))) {
  ok('Actividad con rate limit honesto', String(activity.error ?? '').slice(0, 160));
} else if (activity.status !== 'completed') {
  fail('Actividad completada', new Error(`status=${activity.status} error=${activity.error ?? ''}`));
} else {
  const items = Array.isArray(activity.result?.items) ? activity.result.items : [];
  const summary = activity.result?.summary ?? {};
  ok('Actividad completada', `items=${items.length} latencyMs=${summary.latencyMs ?? '—'} http=${summary.httpStatus ?? '—'}`);
  if (items.length === 0) fail('Resultado con datos reales', new Error('items vacío'));
  else ok('Resultado con datos reales', items[0]?.url ?? items[0]?.title ?? '');

  const events = await client.query(anyApi.serverOrchestration.getEventsByRun, {
    serverSecret: SECRET,
    tenantId: TENANT,
    runId: queued.runId,
  });
  const types = (events ?? []).map((event) => event.eventType ?? event.type);
  if (!types.includes('activity.assigned') || !types.includes('activity.completed')) {
    fail('Trazabilidad en Runs', new Error(`eventos: ${types.join(',')}`));
  } else {
    ok('Trazabilidad en Runs', types.join(' → '));
  }
}

// 11. Escrituras: no se pueden solicitar en este bloque.
const writeExtension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  key: 'you-free-write',
  name: 'You.com Free (write)',
  type: 'mcp',
  endpointUrl: 'https://api.you.com/mcp/free',
  tools: WRITE_TOOLS,
  enabled: true,
  actor: 'e2e',
});
await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: writeExtension.extensionId,
  enabled: true,
  allowedTools: ['you-search'],
  actor: 'e2e',
});
await expectDenied(
  'Escrituras bloqueadas: write exige propuesta',
  client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
    serverSecret: SECRET,
    actorAddress: ADMIN,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId,
    sessionId: SESSION,
    agentKey: AGENT,
    extensionId: writeExtension.extensionId,
    toolId: 'you-search',
    args: { query: 'MCP' },
  }),
  'write_requires_proposal',
);

// 12. Capacidad nativa: fetch web de solo lectura (PR #9, sin MCP stdio).
const fetchExtension = await client.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  key: 'web-fetch',
  name: 'Fetch Web (solo lectura)',
  type: 'tool',
  tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
  enabled: true,
  actor: 'e2e',
});
await client.mutation(anyApi.extensions.assignExtensionToAgentServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: fetchExtension.extensionId,
  enabled: true,
  allowedTools: ['fetch_url'],
  actor: 'e2e',
});

const publicFetch = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: fetchExtension.extensionId,
  toolId: 'fetch_url',
  args: { url: 'https://example.com/', max_length: 500 },
  harnessType: 'support',
});

const privateFetch = await client.mutation(anyApi.extensions.enqueueExtensionInvocationServer, {
  serverSecret: SECRET,
  actorAddress: ADMIN,
  tenantId: TENANT,
  workspaceId: WORKSPACE,
  organizationId,
  sessionId: SESSION,
  agentKey: AGENT,
  extensionId: fetchExtension.extensionId,
  toolId: 'fetch_url',
  args: { url: 'http://127.0.0.1/' },
  harnessType: 'support',
});

const worker2 = spawn(process.execPath, ['script/harness-worker.mjs', '--once', '--harness=support'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve) => worker2.on('exit', resolve));

async function waitActivity(activityId, until) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const row = await client.query(anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: SECRET,
      tenantId: TENANT,
      activityId,
    });
    if (row && until.includes(row.status)) return row;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return null;
}

const publicRow = await waitActivity(publicFetch.activityId, ['completed', 'failed', 'blocked']);
if (publicRow?.status === 'completed' && /Example Domain/i.test(String(publicRow.result?.text ?? ''))) {
  ok('Fetch real: ejemplo.com', `bytes=${publicRow.result?.summary?.bytes ?? '—'} redirects=${publicRow.result?.summary?.redirects ?? 0}`);
} else {
  fail('Fetch real: ejemplo.com', new Error(`status=${publicRow?.status} error=${publicRow?.error ?? ''}`));
}

const privateRow = await waitActivity(privateFetch.activityId, ['completed', 'failed', 'blocked']);
if (privateRow?.status === 'failed' && /fetch_blocked/.test(String(privateRow.error ?? ''))) {
  ok('Fetch bloquea red privada', String(privateRow.error).slice(0, 90));
} else {
  fail('Fetch bloquea red privada', new Error(`status=${privateRow?.status} error=${privateRow?.error ?? ''}`));
}

const failed = results.filter((entry) => !entry.ok);
console.log(`\n${results.length - failed.length}/${results.length} comprobaciones en verde`);
process.exit(failed.length === 0 ? 0 : 1);

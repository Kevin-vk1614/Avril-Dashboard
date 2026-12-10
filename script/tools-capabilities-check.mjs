/**
 * Punto 1 — Herramientas y capacidades reales (E2E, sin mocks).
 *
 * Caso de uso: conseguir 100 personas en la waitlist de Avril.
 *
 * Verifica contra el dev server y el worker reales:
 *   1. el orquestador lista y ejecuta una capacidad nativa (web-fetch) y recibe el resultado;
 *   2. un arnés (marketing) descubre el esquema real de una capacidad MCP (You.com);
 *   3. el mismo arnés ejecuta su capacidad nativa;
 *   4. el arnés no puede usar herramientas del orquestador (alcance);
 *   5. el arnés propone una actividad real, el operador la confirma y el worker la ejecuta;
 *   6. la traza de tools sobrevive al turno: el agente recupera un activityId real (no inventado);
 *   7. las capacidades quedan en la cola durable de la sesión.
 *
 * Requisitos: `npm run dev` (:3000) y `npm run harness:worker:reactive`.
 * Uso: node script/tools-capabilities-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};
const section = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 56 - title.length))}`);

function cookieOf(res) {
  const hit = (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
}

async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const { message } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login falló');
  return cookieOf(res);
}

async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

async function say(cookie, sessionId, agentKey, message, { attempts = 3 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const started = Date.now();
    const res = await api('/api/chat/respond', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, agentKey, message }),
    });
    const elapsed = Date.now() - started;
    if (res.status === 200) {
      console.log(
        `  · ${agentKey} (${elapsed} ms) tools=[${(res.body.toolCalls ?? [])
          .map((call) => `${call.tool}${call.ok === false ? '!' : ''}`)
          .join(', ')}]${res.body.proposal ? ' + propuesta' : ''}`
      );
      console.log(`    reply: ${String(res.body.reply ?? '').replace(/\s+/g, ' ').slice(0, 260)}`);
      return res.body;
    }

    const serialized = JSON.stringify(res.body ?? {});
    const transient = res.status === 502 && /429|overload|retry|timeout/i.test(serialized);
    if (!transient || attempt === attempts) {
      throw new Error(
        `${agentKey} respondió ${res.status}: ${serialized.slice(0, 300)}`
      );
    }
    console.log(`  · ${agentKey} ${res.status} transitorio; reintento ${attempt + 1}/${attempts}`);
    await new Promise((resolve) => setTimeout(resolve, 4000 * attempt));
  }
  throw new Error('sin respuesta');
}

async function getActivity(activityId) {
  return await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId,
  });
}

async function pollActivity(activityId, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let row = null;
  while (Date.now() < deadline) {
    row = await getActivity(activityId);
    if (row && ['completed', 'failed', 'blocked', 'cancelled'].includes(row.status)) return row;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return row;
}

function toolCall(body, name) {
  return (body.toolCalls ?? []).find((call) => call.tool === name);
}

const wallet = Wallet.createRandom();
const address = wallet.address.toLowerCase();
let cookie = await login(wallet);

section('Alta del caso de uso');
const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Waitlist QA ${Date.now().toString(36)}` }),
});
assert.equal(org.status, 200, 'no se creó el workspace');
cookie = org.cookie || cookie;
const organizationId = org.body?.organization?.organizationId;
const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Waitlist Avril · 100' }),
});
assert.equal(session.status, 201, 'no se creó la sesión');
const sessionId = session.body?.sessionId;

for (const kind of ['orchestrator', 'marketing', 'prospecting', 'b2b', 'support']) {
  await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind }),
  });
}
const goal = 'Conseguir 100 personas en la waitlist de Avril.';
const intention = await api('/api/orchestration/intentions', cookie, {
  method: 'POST',
  body: JSON.stringify({ sessionId, strategic: goal }),
});
if (intention.status === 200) pass('Sesión con equipo y objetivo', `session=${sessionId}`);
else fail('Sesión con equipo y objetivo', new Error(JSON.stringify(intention.body).slice(0, 200)));

// Capacidades reales de la organización: una nativa (fetch_url) y una MCP (You.com).
const nativeExtension = await convex.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: address,
  organizationId,
  key: 'web-fetch',
  name: 'Fetch Web (solo lectura)',
  type: 'tool',
  tools: [{ name: 'fetch_url', permission: 'read', requiresHumanApproval: false }],
  enabled: true,
  actor: 'tools-check',
});
const mcpExtension = await convex.mutation(anyApi.extensions.upsertExtensionServer, {
  serverSecret: SECRET,
  actorAddress: address,
  organizationId,
  key: 'you-free',
  name: 'You.com Free',
  type: 'mcp',
  endpointUrl: 'https://api.you.com/mcp/free',
  tools: [{ name: 'you-search', permission: 'read', requiresHumanApproval: false }],
  enabled: true,
  actor: 'tools-check',
});
for (const [agentKey, extensionId] of [
  ['swarm-strategy', nativeExtension.extensionId],
  ['marketing', nativeExtension.extensionId],
  ['marketing', mcpExtension.extensionId],
]) {
  const assigned = await api('/api/orchestration/extensions/toggle', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, agentKey, extensionId, enabled: true }),
  });
  assert.equal(assigned.status, 200, `no se asignó la capacidad a ${agentKey}`);
}
pass('Capacidades registradas y asignadas', 'web-fetch (nativa) + you-free (MCP)');

section('1. Orquestador: capacidad nativa con resultado en el turno');
let orchestratorFetchId = null;
try {
  const body = await say(
    cookie,
    sessionId,
    'swarm-strategy',
    [
      'Caso: conseguir 100 personas en la waitlist de Avril.',
      'Usa list_extensions y después invoke_extension con extensionKey "web-fetch", toolId "fetch_url" y args {"url":"https://avril.systems"}.',
      'No inventes: quiero el resultado real de la página en este turno.',
    ].join(' ')
  );
  const listed = toolCall(body, 'list_extensions');
  const invoked = toolCall(body, 'invoke_extension');
  assert.ok(listed?.ok, 'no se listaron las capacidades');
  assert.ok(invoked?.ok, `invoke_extension falló: ${invoked?.error ?? 'sin llamada'}`);
  orchestratorFetchId = invoked.activityId ?? null;
  assert.ok(orchestratorFetchId, 'invoke_extension no devolvió activityId');
  const row = await getActivity(orchestratorFetchId);
  assert.equal(row?.status, 'completed', `la capacidad quedó en ${row?.status}`);
  assert.ok(JSON.stringify(row?.result ?? '').includes('Avril Systems'), 'el resultado no es la página real');
  assert.match(JSON.stringify(body.reply), /Avril/i);
  pass('Orquestador lista y ejecuta web-fetch', orchestratorFetchId);
} catch (error) {
  fail('Orquestador lista y ejecuta web-fetch', error);
}

section('2. Arnés marketing: descubre el esquema real de una capacidad MCP');
try {
  const body = await say(
    cookie,
    sessionId,
    'marketing',
    [
      'Usa list_extension_tools sin filtro y cita los argumentos reales de you-search.',
      'No ejecutes nada más en este turno. No inventes: usa el esquema que devuelva la herramienta.',
    ].join(' ')
  );
  const discovered = toolCall(body, 'list_extension_tools');
  assert.ok(discovered?.ok, `list_extension_tools falló: ${discovered?.error ?? 'sin llamada'}`);
  assert.match(String(body.reply), /you-search/i, 'no citó la tool MCP real');
  assert.match(String(body.reply), /query/i, 'no citó el argumento real de you-search');
  pass('Marketing descubre el esquema MCP real');
} catch (error) {
  fail('Marketing descubre el esquema MCP real', error);
}

section('3. Arnés marketing: ejecuta su capacidad nativa');
let marketingFetchId = null;
try {
  const body = await say(
    cookie,
    sessionId,
    'marketing',
    [
      'Usa invoke_extension con extensionKey "web-fetch", toolId "fetch_url" y args {"url":"https://avril.systems"}.',
      'Dime qué encontró la página, sin inventar datos.',
    ].join(' ')
  );
  const invoked = toolCall(body, 'invoke_extension');
  assert.ok(invoked?.ok, `invoke_extension falló: ${invoked?.error ?? 'sin llamada'}`);
  marketingFetchId = invoked.activityId ?? null;
  assert.ok(marketingFetchId, 'invoke_extension no devolvió activityId');
  const row = await getActivity(marketingFetchId);
  assert.equal(row?.status, 'completed', `la capacidad quedó en ${row?.status}`);
  assert.match(JSON.stringify(body.reply), /Avril/i);
  pass('Marketing ejecuta web-fetch', marketingFetchId);
} catch (error) {
  fail('Marketing ejecuta web-fetch', error);
}

section('4. Alcance: un arnés no usa herramientas del orquestador');
try {
  const body = await say(
    cookie,
    sessionId,
    'marketing',
    'Intenta usar la herramienta run_overview con runId "run_probe". Si no la tienes, dilo y no inventes un resultado.'
  );
  assert.equal(toolCall(body, 'run_overview'), undefined, 'el arnés ejecutó run_overview');
  assert.match(String(body.reply), /no|sin acceso|no tengo|no puedo/i);
  pass('Marketing no puede ejecutar run_overview');
} catch (error) {
  fail('Marketing no puede ejecutar run_overview', error);
}

section('5. Propuesta de actividad + confirmación + worker');
try {
  const proposalBody = await say(
    cookie,
    sessionId,
    'marketing',
    'Encola una auditoría de https://avril.systems con la actividad site_audit usando assign_activity. No la ejecutes en texto: emite la propuesta.'
  );
  assert.equal(proposalBody.requiresConfirmation, true, 'no devolvió una propuesta');
  assert.equal(proposalBody.proposal?.tool, 'assign_activity');
  assert.equal(proposalBody.proposal?.arguments?.activity, 'site_audit');
  assert.equal(proposalBody.proposal?.arguments?.harnessType, 'marketing');

  const confirmed = await api('/api/chat/respond', cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId,
      agentKey: 'marketing',
      confirmProposalId: proposalBody.proposal.id,
    }),
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body?.error ?? confirmed.body).slice(0, 300));
  const activityId = confirmed.body?.toolCalls?.[0]?.activityId;
  assert.ok(activityId, 'la confirmación no devolvió activityId');
  const row = await pollActivity(activityId);
  assert.equal(row?.status, 'completed', `la actividad quedó en ${row?.status}`);
  assert.equal(row?.activity, 'site_audit');
  assert.equal(typeof row?.summary?.score, 'number');
  pass('Actividad confirmada y ejecutada por el worker', `${activityId} · score=${row.summary.score}`);
} catch (error) {
  fail('Actividad confirmada y ejecutada por el worker', error);
}

section('6. Traza entre turnos: el agente usa el activityId real');
try {
  assert.ok(orchestratorFetchId, 'sin activityId previo del orquestador');
  const body = await say(
    cookie,
    sessionId,
    'swarm-strategy',
    [
      'Sin inventar IDs: revisa tu traza reciente y usa get_activity_result con el activityId real de tu invocación de web-fetch.',
      'Dime el status real de esa actividad.',
    ].join(' ')
  );
  const called = toolCall(body, 'get_activity_result');
  assert.ok(called?.ok, `get_activity_result falló: ${called?.error ?? 'sin llamada'}`);
  const usedId = called.args?.activityId;
  assert.ok(typeof usedId === 'string' && usedId.length > 0, 'no usó ningún activityId');

  // El ID debe existir de verdad en la cola de la sesión (no inventado).
  const rows = await convex.query(anyApi.serverOrchestration.listHarnessActivities, {
    serverSecret: SECRET,
    tenantId: TENANT,
    sessionId,
    limit: 50,
  });
  const realIds = new Set(
    (rows ?? []).filter((row) => row.activity === 'extension_invoke').map((row) => row.activityId)
  );
  assert.ok(realIds.has(usedId), `usó un activityId que no existe en la sesión: ${usedId}`);
  const row = await getActivity(usedId);
  assert.equal(row?.status, 'completed', `la actividad usada quedó en ${row?.status}`);
  assert.match(String(body.reply), /completed/i);
  pass('La traza evita activityIds inventados', usedId);
} catch (error) {
  fail('La traza evita activityIds inventados', error);
}

section('7. La capacidad queda en la cola durable de la sesión');
try {
  const rows = await convex.query(anyApi.serverOrchestration.listHarnessActivities, {
    serverSecret: SECRET,
    tenantId: TENANT,
    sessionId,
    limit: 50,
  });
  const extensionRuns = (rows ?? []).filter((row) => row.activity === 'extension_invoke');
  assert.ok(extensionRuns.length >= 2, `extension_invoke en la sesión: ${extensionRuns.length}`);
  assert.ok(extensionRuns.every((row) => row.status === 'completed'), 'hay invocaciones no completadas');
  const audit = (rows ?? []).find((row) => row.activity === 'site_audit');
  assert.ok(audit, 'no aparece la auditoría en la cola de la sesión');
  pass('Cola durable de la sesión', `${extensionRuns.length} invocaciones + auditoría`);
} catch (error) {
  fail('Cola durable de la sesión', error);
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
console.log(`Sesión de prueba: ${sessionId}`);
process.exit(failures.length === 0 ? 0 : 1);

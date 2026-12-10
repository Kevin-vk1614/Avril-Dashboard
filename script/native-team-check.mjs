/**
 * Flujo 04: constituir el equipo nativo en un workspace nuevo y ejecutar una
 * actividad real por la cola existente.
 *
 * Cubre: orquestador nativo + 4 arneses, idempotencia, aislamiento por
 * organización, rechazo a viewers y una ejecución real del worker.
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

function cookieOf(res) {
  const hit = (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
}

async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const nonceRes = await fetch(`${BASE}/api/auth/nonce?address=${address}`);
  const { message } = await nonceRes.json();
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

const wallet = Wallet.createRandom();
let cookie = await login(wallet);

const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Native ${Date.now().toString(36)}` }),
});
if (org.status === 200) pass('Workspace nuevo', org.body.organization.name);
else fail('Workspace nuevo', new Error(JSON.stringify(org.body)));
cookie = org.cookie || cookie;

const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Equipo ${Date.now().toString(36)}` }),
});
const sessionId = session.body?.sessionId;
if (sessionId) pass('Sesión vacía creada', sessionId);
else fail('Sesión vacía creada', new Error(JSON.stringify(session.body)));

if (sessionId) {
  const orchestrator = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'orchestrator' }),
  });
  if (orchestrator.status === 200 && orchestrator.body?.created === false) {
    pass('Orquestador nativo ya existe', orchestrator.body.agentKey);
  } else {
    fail('Orquestador nativo ya existe', new Error(`${orchestrator.status} ${JSON.stringify(orchestrator.body)}`));
  }

  const kinds = ['support', 'b2b', 'prospecting', 'marketing'];
  for (const kind of kinds) {
    const added = await api('/api/orchestration/agents/native', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, kind }),
    });
    if (added.status === 200 && added.body?.created) pass(`Añadido ${kind}`, added.body.agentKey);
    else fail(`Añadido ${kind}`, new Error(`${added.status} ${JSON.stringify(added.body)}`));
  }

  const again = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'support' }),
  });
  if (again.status === 200 && again.body?.created === false) pass('Reañadir es idempotente');
  else fail('Reañadir es idempotente', new Error(JSON.stringify(again.body)));

  const agents = await convex.query(anyApi.serverOrchestration.listSessionAgentsServer, {
    serverSecret: SECRET,
    sessionId,
  });
  const keys = (agents ?? []).map((agent) => agent.agentKey).sort();
  if (keys.length === 5) pass('Equipo nativo completo', keys.join(', '));
  else fail('Equipo nativo completo', new Error(`keys=${keys.join(',')}`));

  const harnessMetas = (agents ?? [])
    .filter((agent) => agent.role !== 'orchestrator')
    .every((agent) => agent.meta?.harnessType === agent.role);
  if (harnessMetas) pass('Metadatos de arnés correctos');
  else fail('Metadatos de arnés correctos', new Error('meta.harnessType ausente'));

  // Actividad real por la cola existente.
  const assigned = await api('/api/orchestration/harness/activities', cookie, {
    method: 'POST',
    body: JSON.stringify({
      harnessType: 'marketing',
      activity: 'site_audit',
      title: 'Auditoría de example.com',
      input: { url: 'https://example.com' },
    }),
  });
  if (assigned.status === 201 && assigned.body?.activityId) pass('Actividad encolada', assigned.body.activityId);
  else fail('Actividad encolada', new Error(`${assigned.status} ${JSON.stringify(assigned.body)}`));

  if (assigned.body?.activityId) {
    let row = null;
    for (let attempt = 0; attempt < 45; attempt += 1) {
      row = await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
        serverSecret: SECRET,
        tenantId: TENANT,
        activityId: assigned.body.activityId,
      });
      if (row && (row.status === 'completed' || row.status === 'failed' || row.status === 'blocked')) break;
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    if (row?.status === 'completed') pass('El worker ejecutó la actividad', row.activity);
    else fail('El worker ejecutó la actividad', new Error(`status=${row?.status ?? 'null'} error=${row?.error ?? ''}`));
  }

  // Un viewer no puede constituir equipo.
  const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
  const viewerToken = createSessionToken('0xe2e00000000000000000000000000000000000e2', {
    organizationId: 'md74cex8bajvg36mj1att3hr218bd7tr',
    role: 'viewer',
    authProvider: 'injected',
  });
  const denied = await api('/api/orchestration/agents/native', `ad_session=${viewerToken}`, {
    method: 'POST',
    body: JSON.stringify({ sessionId: 'm97277rgqhezjj37a16w7rr6gd8k1m0c', kind: 'support' }),
  });
  if (denied.status === 403) pass('Viewer no añade agentes');
  else fail('Viewer no añade agentes', new Error(`HTTP ${denied.status}`));
}

const failures = results.filter((row) => !row.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);

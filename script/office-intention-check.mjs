/**
 * Flujo 05.2: la intención es el punto de partida.
 *
 * Verifica el camino completo de Office con datos reales: workspace nuevo →
 * sesión → equipo nativo → definir intención directa → chat del orquestador →
 * intención individual → delegar actividad → resultado supervisable.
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
  const hit = (res.headers.getSetCookie?.() ?? []).find((v) => v.startsWith('ad_session='));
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
  return cookieOf(res);
}

async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

const wallet = Wallet.createRandom();
let cookie = await login(wallet);

const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Intención ${Date.now().toString(36)}` }),
});
cookie = org.cookie || cookie;

const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Clientes Avril' }),
});
const sessionId = session.body?.sessionId;
if (sessionId) pass('Sesión creada', sessionId);

for (const kind of ['orchestrator', 'marketing', 'prospecting', 'b2b', 'support']) {
  await api('/api/orchestration/agents/native', cookie, { method: 'POST', body: JSON.stringify({ sessionId, kind }) });
}

// 1. Sin intención: la API devuelve vacío.
const before = await api(`/api/orchestration/intentions?sessionId=${sessionId}`, cookie);
if (before.status === 200 && !before.body.strategic) pass('Sin intención al inicio (Dirección)');
else fail('Sin intención al inicio (Dirección)', new Error(JSON.stringify(before.body).slice(0, 120)));

// 2. Definir intención directamente (Office).
const goal = 'Conseguir los primeros 10 clientes de Avril en México.';
const saved = await api('/api/orchestration/intentions', cookie, {
  method: 'POST',
  body: JSON.stringify({ sessionId, strategic: goal }),
});
if (saved.status === 200 && saved.body?.strategic === goal) pass('Definir intención desde Office');
else fail('Definir intención desde Office', new Error(`${saved.status} ${JSON.stringify(saved.body).slice(0, 120)}`));

// 3. Modificar la intención.
const updated = await api('/api/orchestration/intentions', cookie, {
  method: 'POST',
  body: JSON.stringify({ sessionId, strategic: 'Conseguir 25 clientes de Avril en México este trimestre.' }),
});
if (updated.status === 200 && updated.body?.strategic.includes('25')) pass('Modificar intención');
else fail('Modificar intención', new Error(JSON.stringify(updated.body).slice(0, 120)));

// 4. Intención individual por arnés (derivación).
const harnessIntention = await convex.mutation(anyApi.serverIntentions.setStrategyServer, {
  serverSecret: SECRET,
  sessionId,
  harnessIntentions: [{ harnessType: 'prospecting', body: 'Generar 200 leads de PyMEs en CDMX.' }],
  source: 'orchestrator',
  updatedBy: 'swarm-strategy',
});
if (harnessIntention?.harness?.prospecting?.includes('200')) pass('Intención individual derivada');
else fail('Intención individual derivada', new Error(JSON.stringify(harnessIntention).slice(0, 120)));

// 5. Delegar una actividad real y supervisar el resultado.
const assigned = await api('/api/orchestration/harness/activities', cookie, {
  method: 'POST',
  body: JSON.stringify({
    sessionId,
    harnessType: 'marketing',
    activity: 'site_audit',
    title: 'Auditoría para captación',
    input: { url: 'https://example.com' },
  }),
});
let activityId = assigned.body?.activityId;
if (assigned.status === 201 && activityId) pass('Actividad delegada', activityId);
else fail('Actividad delegada', new Error(`${assigned.status} ${JSON.stringify(assigned.body).slice(0, 120)}`));

if (activityId) {
  let row = null;
  for (let i = 0; i < 45; i += 1) {
    row = await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
      serverSecret: SECRET,
      tenantId: TENANT,
      activityId,
    });
    if (row && ['completed', 'failed', 'blocked'].includes(row.status)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (row?.status === 'completed') pass('Resultado supervisable', row.activity);
  else fail('Resultado supervisable', new Error(`status=${row?.status}`));

  const list = await api(`/api/orchestration/harness/activities?sessionId=${sessionId}&limit=20`, cookie);
  if ((list.body?.activities ?? []).some((a) => a.activityId === activityId)) pass('Aparece en la sesión (Operación)');
  else fail('Aparece en la sesión (Operación)', new Error('no está en el listado de la sesión'));
}

const failures = results.filter((r) => !r.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);

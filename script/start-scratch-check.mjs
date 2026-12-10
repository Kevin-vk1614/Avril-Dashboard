/**
 * Flujo 03: crear sesión desde cero.
 *
 * Verifica por HTTP real que una sesión nace vacía (sin agentes, sin spawn, sin
 * launcher) dentro del workspace activo, y que un viewer no puede crearla.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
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

// 1. Wallet nueva → workspace propio.
const wallet = Wallet.createRandom();
let cookie = await login(wallet);
const created = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Scratch ${Date.now().toString(36)}` }),
});
if (created.status === 200) pass('Workspace de prueba', created.body.organization.name);
else fail('Workspace de prueba', new Error(JSON.stringify(created.body)));
cookie = created.cookie || cookie;

// 2. Crear la sesión desde cero.
const name = `Sesión ${Date.now().toString(36)}`;
const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name, purpose: 'validar el flujo' }),
});
let sessionId = null;
if (session.status === 201 && session.body?.sessionId) {
  sessionId = session.body.sessionId;
  pass('POST /sessions/create', `${name} · ${sessionId}`);
} else {
  fail('POST /sessions/create', new Error(`${session.status} ${JSON.stringify(session.body)}`));
}

// 3. Aparece en el listado del workspace.
const list = await api('/api/orchestration/sessions?limit=50', cookie);
if ((list.body?.sessions ?? []).some((row) => String(row._id) === String(sessionId))) pass('La sesión aparece en Home');
else fail('La sesión aparece en Home', new Error('no está en el listado'));

// 4. Nace vacía: sin agentes, sin spawn, sin launcher.
if (sessionId) {
  const agents = await convex.query(anyApi.serverOrchestration.listSessionAgentsServer, {
    serverSecret: SECRET,
    sessionId,
  });
  const keys = (agents ?? []).map((agent) => agent.agentKey);
  if (keys.length === 1 && keys[0] === 'swarm-strategy') pass('Orquestador nativo por defecto');
  else fail('Orquestador nativo por defecto', new Error(`keys=${keys.join(',')}`));

  const doc = await convex.query(anyApi.serverOrchestration.getSessionServer, { serverSecret: SECRET, sessionId });
  const clean = !doc?.spawnRequestId && !doc?.vpsRef && !doc?.containerRef;
  if (clean) pass('Sin spawn ni infraestructura', `purpose=${doc?.purpose ?? '—'}`);
  else fail('Sin spawn ni infraestructura', new Error(JSON.stringify({ s: doc?.spawnRequestId, v: doc?.vpsRef })));

  if (doc?.purpose === 'validar el flujo') pass('Propósito persistido');
  else fail('Propósito persistido', new Error(String(doc?.purpose)));
}

// 5. Un viewer no puede crear sesiones (wallet de prueba con rol viewer en Default).
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
const viewerToken = createSessionToken('0xe2e00000000000000000000000000000000000e2', {
  organizationId: 'md74cex8bajvg36mj1att3hr218bd7tr',
  role: 'viewer',
  authProvider: 'injected',
});
const denied = await api('/api/orchestration/sessions/create', `ad_session=${viewerToken}`, {
  method: 'POST',
  body: JSON.stringify({ name: 'No permitida' }),
});
if (denied.status === 403 || denied.status === 401) pass('Viewer no crea sesiones', `HTTP ${denied.status}`);
else fail('Viewer no crea sesiones', new Error(`HTTP ${denied.status}`));

const failures = results.filter((row) => !row.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);

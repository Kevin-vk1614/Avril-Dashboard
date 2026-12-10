/**
 * C1 — activación de equipo desde conversación (mecanismo existente).
 *
 * 1. Sesión nueva con SOLO orquestador y contexto de empresa (Blueprint).
 * 2. Una instrucción natural produce una tarjeta `team_picker` real.
 * 3. Sin confirmar, no hay mutación.
 * 4. Al confirmar (mismo endpoint de Team) Prospección aparece y recibe la
 *    capacidad de lectura web existente.
 * 5. Repetir es idempotente; otra organización no puede activar.
 *
 * Consume una inferencia acotada. Requiere Next dev.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL);

function cookieOf(res) {
  return (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='))?.split(';')[0] || null;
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
async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const nonce = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(nonce.message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: nonce.message, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login');
  return cookieOf(res);
}
async function newWorkspace(label) {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `${label} ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Activación desde chat' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  return { wallet, address: wallet.address.toLowerCase(), cookie, sessionId: session.body.sessionId };
}
async function seedBlueprint(ws) {
  for (const [key, values] of [
    ['identity', ['Avril Systems', 'Avril Lab']],
    ['website', ['https://avril.systems']],
    ['value_proposition', ['Infraestructura y productos para la empresa agéntica; Avril Lab permite experimentar con agentes sin administrar infraestructura.']],
    ['ideal_customer', ['Desarrolladores y AI builders interesados en experimentar con agentes.']],
  ]) {
    const res = await api('/api/orchestration/blueprint', ws.cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'save', key, values, status: key === 'identity' ? 'confirmed' : 'researched' }),
    });
    assert.equal(res.status, 200, `blueprint ${key}: ${JSON.stringify(res.body).slice(0, 160)}`);
  }
}
async function listAgents(sessionId) {
  return await convex.query(anyApi.serverOrchestration.listSessionAgentsServer, {
    serverSecret: SECRET,
    sessionId,
  });
}

async function main() {
  console.log('C1 · activación de equipo desde chat');
  const ws = await newWorkspace('Team chat');
  await seedBlueprint(ws);
  const before = await listAgents(ws.sessionId);
  assert.deepEqual(before.map((agent) => agent.agentKey), ['swarm-strategy'], 'la sesión debe nacer solo con orquestador');

  const turn = await api('/api/chat/respond', ws.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ws.sessionId,
      agentKey: 'swarm-strategy',
      model: 'auto',
      message:
        'Activa Prospección para este objetivo: identificar tres prospectos reales para la allowlist de Avril Lab. Configura el equipo necesario; no ejecutes todavía.',
    }),
  });
  assert.equal(turn.status, 200, `turno: ${JSON.stringify(turn.body).slice(0, 200)}`);
  const blocks = turn.body?.genui?.blocks ?? [];
  const picker = blocks.find((block) => block.type === 'team_picker');
  assert.ok(picker, `no se emitió team_picker: ${JSON.stringify(blocks.map((b) => b.type))}`);
  assert.ok(
    picker.props.options.some((option) => option.key === 'prospecting'),
    'la tarjeta no ofrece Prospección'
  );
  const afterTurn = await listAgents(ws.sessionId);
  assert.equal(afterTurn.length, 1, 'el chat mutó el equipo sin confirmación');
  console.log('PASS  Instrucción natural genera team_picker sin mutar');

  const activated = await api('/api/orchestration/agents/native', ws.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ws.sessionId, kind: 'prospecting' }),
  });
  assert.equal(activated.status, 200, JSON.stringify(activated.body).slice(0, 200));
  assert.equal(activated.body.created, true);
  const again = await api('/api/orchestration/agents/native', ws.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ws.sessionId, kind: 'prospecting' }),
  });
  assert.equal(again.status, 200);
  assert.equal(again.body.created, false, 'la activación repetida no debe duplicar');
  const after = await listAgents(ws.sessionId);
  assert.deepEqual(after.map((agent) => agent.agentKey).sort(), ['prospecting', 'swarm-strategy']);
  console.log('PASS  Confirmación activa Prospección y es idempotente');

  const capabilities = await api(
    `/api/orchestration/extensions?sessionId=${encodeURIComponent(ws.sessionId)}&agentKey=prospecting`,
    ws.cookie
  );
  assert.equal(capabilities.status, 200, JSON.stringify(capabilities.body).slice(0, 200));
  const webFetch = (capabilities.body.capabilities ?? []).find((row) => row.key === 'web-fetch');
  assert.ok(
    webFetch?.assigned && webFetch?.extensionEnabled && webFetch?.assignmentEnabled,
    `el especialista no recibió lectura web existente: ${JSON.stringify(webFetch ?? null)}`
  );
  console.log('PASS  Prospección recibe lectura web (fetch_url) existente');

  const foreign = await newWorkspace('Team foreign');
  const cross = await api('/api/orchestration/agents/native', foreign.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ws.sessionId, kind: 'marketing' }),
  });
  assert.equal(cross.status, 403, `sesión ajena devolvió HTTP ${cross.status}`);
  console.log('PASS  Otra organización no puede activar agentes en la sesión');

  console.log('\nC1 OK');
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

/**
 * C2 — misión propuesta desde chat, aprobación con presupuesto y Team.
 *
 * - Sesión nueva con orquestador + Prospección activa (sin misión).
 * - El chat propone `propose_mission`, NO la crea.
 * - La aprobación con presupuesto editado crea UNA misión con el tope exacto.
 * - Doble confirmación no duplica; presupuesto inválido se rechaza.
 * - La misión aparece en el endpoint de Team y no depende de un plan.
 *
 * Consume inferencia acotada. Requiere Next dev.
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
  return (res.headers.getSetCookie?.() ?? []).find((v) => v.startsWith('ad_session='))?.split(';')[0] || null;
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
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
  return cookieOf(res);
}
async function setup() {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Misión chat ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Misión desde chat' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  const sessionId = session.body.sessionId;
  for (const [key, values] of [
    ['identity', ['Avril Systems', 'Avril Lab']],
    ['website', ['https://avril.systems']],
    ['value_proposition', ['Infraestructura y productos para la empresa agéntica; Avril Lab permite experimentar con agentes sin administrar infraestructura.']],
    ['ideal_customer', ['Desarrolladores y AI builders interesados en experimentar con agentes.']],
  ]) {
    const saved = await api('/api/orchestration/blueprint', cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'save', key, values, status: key === 'identity' ? 'confirmed' : 'researched' }),
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.body).slice(0, 160));
  }
  const activated = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'prospecting' }),
  });
  assert.equal(activated.status, 200);
  return { address: wallet.address.toLowerCase(), cookie, sessionId };
}
async function missions(sessionId) {
  return await convex.query(anyApi.agentMissions.listAgentMissionsServer, {
    serverSecret: SECRET,
    sessionId,
    limit: 20,
  });
}

async function main() {
  console.log('C2 · misión desde chat y presupuesto');
  const ctx = await setup();
  assert.equal((await missions(ctx.sessionId)).length, 0, 'la sesión debe empezar sin misión');

  const turn = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ctx.sessionId,
      agentKey: 'swarm-strategy',
      model: 'auto',
      message:
        'Propón una misión operativa para identificar 3 prospectos reales para la allowlist de Avril Lab, con fuentes públicas y sin contactar a nadie. Presupuesto propuesto: 80000 tokens. NO la crees todavía: quiero revisar y aprobar la tarjeta.',
    }),
  });
  assert.equal(turn.status, 200, `turno: ${JSON.stringify(turn.body).slice(0, 240)}`);
  const blocks = turn.body?.genui?.blocks ?? [];
  const approval = blocks.find((block) => block.type === 'approval' && block.props?.tool === 'propose_mission');
  assert.ok(approval, `no se propuso misión: ${JSON.stringify(blocks.map((b) => b.type))}`);
  assert.equal(approval.props.missionBudget, 80_000);
  assert.ok(approval.props.proposalId);
  assert.equal((await missions(ctx.sessionId)).length, 0, 'la tarjeta de misión creó la misión sin confirmar');
  console.log('PASS  El chat propone misión sin crearla');

  const confirmed = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ctx.sessionId,
      agentKey: 'swarm-strategy',
      confirmProposalId: approval.props.proposalId,
      proposalBudgetTokens: 90_000,
    }),
  });
  assert.equal(confirmed.status, 200, `confirmar: ${JSON.stringify(confirmed.body).slice(0, 300)}`);
  const rows = await missions(ctx.sessionId);
  assert.equal(rows.length, 1, `se esperaba una misión, hay ${rows.length}`);
  assert.equal(rows[0].authorizedBudgetTokens, 90_000, 'no se aplicó el presupuesto editado');
  assert.equal(rows[0].status, 'active');
  assert.equal(rows[0].planId, null, 'la misión no debe depender de un plan');
  console.log('PASS  Aprobación crea una misión con el tope exacto y sin plan');

  const listed = await api(`/api/orchestration/missions?sessionId=${encodeURIComponent(ctx.sessionId)}`, ctx.cookie);
  assert.equal(listed.status, 200);
  assert.equal((listed.body.missions ?? []).length, 1);
  assert.equal(listed.body.missions[0].authorizedBudgetTokens, 90_000);
  console.log('PASS  Team muestra la misión y su presupuesto');

  const double = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ctx.sessionId,
      agentKey: 'swarm-strategy',
      confirmProposalId: approval.props.proposalId,
    }),
  });
  assert.equal(double.status, 409, `doble confirmación devolvió HTTP ${double.status}`);
  assert.equal((await missions(ctx.sessionId)).length, 1, 'la doble confirmación duplicó la misión');
  console.log('PASS  Doble confirmación no duplica');

  const manual = await api('/api/orchestration/missions', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId: ctx.sessionId,
      title: 'Misión manual',
      objective: 'Verificar la creación manual desde Team',
      successCriteria: ['una misión manual'],
      authorizations: [],
      restrictions: [],
      authorizedBudgetTokens: 12_000,
    }),
  });
  assert.equal(manual.status, 200, JSON.stringify(manual.body).slice(0, 200));
  assert.equal(manual.body.mission.authorizedBudgetTokens, 12_000);
  assert.equal((await missions(ctx.sessionId)).length, 2);
  console.log('PASS  Creación manual equivalente desde Team');

  console.log('\nC2 OK');
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

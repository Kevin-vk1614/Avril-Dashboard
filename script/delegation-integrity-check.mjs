/**
 * S2 — Integridad de ejecución, presupuesto y cierre (P3.2).
 *
 * Integración real contra Convex dev (sin modelo, sin worker): ejercita los
 * contratos que garantizan
 *   - reserva atómica y settlement idempotente,
 *   - claim lógico (un run, un ejecutor),
 *   - estados terminales que no se reescriben,
 *   - cierre de la actividad `agent_delegate_turn` con el estado real,
 *   - reconciliación de un run abandonado sin re-ejecutarlo.
 *
 * Crea organización/sesión nuevas con wallet aleatoria: no toca datos reales.
 *
 *   node script/delegation-integrity-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || process.env.ISOLATION_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
if (!CONVEX_URL || !SECRET || !TENANT || !WORKSPACE) {
  console.error('Faltan CONVEX_URL/CONVEX_SERVER_SECRET/SWARMY_TENANT_ID/SWARMY_WORKSPACE_ID en .env.local');
  process.exit(2);
}

const convex = new ConvexHttpClient(CONVEX_URL);
let passed = 0;
let failed = 0;
const failures = [];

function pass(label, detail = '') {
  passed += 1;
  console.log(`PASS  ${label}${detail ? ` — ${detail}` : ''}`);
}
function fail(label, error) {
  failed += 1;
  const message = error instanceof Error ? error.message : String(error);
  failures.push(`${label}: ${message}`);
  console.error(`FAIL  ${label} — ${message}`);
}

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
async function setup() {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Integridad ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201, `organización: HTTP ${org.status}`);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Integridad session' }),
  });
  assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body).slice(0, 200)}`);
  const sessionId = session.body.sessionId;
  const agent = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'prospecting' }),
  });
  assert.equal(agent.status, 200, `agente: ${JSON.stringify(agent.body).slice(0, 200)}`);
  const missionRes = await api('/api/orchestration/missions', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId,
      title: 'Integridad',
      objective: 'Probar ledger, claim, cierre y recuperación.',
      successCriteria: ['sin duplicados'],
      authorizations: ['prospección'],
      restrictions: [],
      authorizedBudgetTokens: 24_000,
    }),
  });
  assert.equal(missionRes.status, 200, `misión: ${JSON.stringify(missionRes.body).slice(0, 200)}`);
  return {
    address: wallet.address.toLowerCase(),
    cookie,
    sessionId,
    mission: missionRes.body.mission,
    organizationId: missionRes.body.mission.organizationId,
  };
}

async function createDelegation(ctx, objective, childBudgetTokens) {
  return await convex.mutation(anyApi.agentDelegations.createAgentDelegationServer, {
    serverSecret: SECRET,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    parentAgentKey: 'swarm-strategy',
    childAgentKey: 'prospecting',
    objective,
    capsule: { objetivo: objective },
    actorAddress: ctx.address,
    idempotencyKey: `integrity-${randomUUID()}`,
    childBudgetTokens,
    missionId: ctx.mission._id,
  });
}
async function getMission(missionId) {
  return await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId,
  });
}
async function getDelegation(delegationId) {
  return await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId,
  });
}
async function getActivity(activityId) {
  return await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId,
  });
}

async function main() {
  console.log(`Integridad de delegaciones · app=${BASE}`);
  const ctx = await setup();

  // 1) Reserva atómica + claim lógico.
  const a = await createDelegation(ctx, 'Run A', 8_000);
  let mission = await getMission(ctx.mission._id);
  assert.equal(mission.reservedTokens, 8_000, 'reserva no registrada');
  pass('Reserva de misión antes de ejecutar', `reserved=${mission.reservedTokens}`);

  const claim1 = await convex.mutation(anyApi.agentDelegations.markAgentDelegationRunningServer, {
    serverSecret: SECRET,
    delegationId: a._id,
  });
  assert.equal(claim1.alreadyRunning, false);
  const claim2 = await convex.mutation(anyApi.agentDelegations.markAgentDelegationRunningServer, {
    serverSecret: SECRET,
    delegationId: a._id,
  });
  assert.equal(claim2.alreadyRunning, true, 'dos runners reclamaron el mismo run');
  pass('Claim lógico: un solo ejecutor por delegación');

  // 2) Terminales no se reescriben.
  const completed = await convex.mutation(anyApi.agentDelegations.completeAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: a._id,
    status: 'completed',
    result: { summary: 'ok', childChatId: 'chat_a' },
    inputTokens: 1_000,
    outputTokens: 500,
    costUsd: 0.01,
    calls: 2,
  });
  assert.equal(completed.status, 'completed');
  const overwrite = await convex.mutation(anyApi.agentDelegations.completeAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: a._id,
    status: 'failed',
    error: 'late_failure',
  });
  assert.equal(overwrite.status, 'completed', 'un cierre tardío reescribió el terminal');
  assert.equal(overwrite.idempotent, true);
  pass('Estado terminal inmutable', 'completed no se convierte en failed');

  // 3) Settlement con consumo real una sola vez.
  const settled1 = await convex.mutation(anyApi.agentMissions.settleAgentMissionDelegationServer, {
    serverSecret: SECRET,
    delegationId: a._id,
    fallbackInputTokens: 1_000,
    fallbackOutputTokens: 500,
    fallbackCostUsd: 0.01,
  });
  assert.equal(settled1.settled, true);
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.consumedTokens, 1_500);
  assert.equal(mission.reservedTokens, 0);
  const settled2 = await convex.mutation(anyApi.agentMissions.settleAgentMissionDelegationServer, {
    serverSecret: SECRET,
    delegationId: a._id,
    fallbackInputTokens: 1_000,
    fallbackOutputTokens: 500,
  });
  assert.equal(settled2.idempotent, true);
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.consumedTokens, 1_500, 'el settlement duplicó el consumo');
  pass('Settlement idempotente', `consumed=${mission.consumedTokens}`);

  // 4) Cancelación en cola libera la reserva.
  const b = await createDelegation(ctx, 'Run B', 8_000);
  const cancelled = await convex.mutation(anyApi.agentDelegations.cancelAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: b._id,
  });
  assert.equal(cancelled.status, 'cancelled');
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.reservedTokens, 0, 'la cancelación no liberó la reserva');
  const bAfter = await getDelegation(b._id);
  assert.ok(bAfter.settledAt, 'la cancelación en cola no quedó liquidada');
  pass('Cancelación en cola libera reserva y liquida');

  // 5) Run abandonado: se bloquea, no se re-ejecuta, libera reserva.
  const c = await createDelegation(ctx, 'Run C', 8_000);
  await convex.mutation(anyApi.agentDelegations.markAgentDelegationRunningServer, {
    serverSecret: SECRET,
    delegationId: c._id,
  });
  const recovered = await convex.mutation(anyApi.agentDelegations.recoverStaleDelegationsServer, {
    serverSecret: SECRET,
    maxAgeMs: 0,
    limit: 50,
  });
  assert.ok(recovered.changed >= 1, 'el run abandonado no se reconcilió');
  const cAfter = await getDelegation(c._id);
  assert.equal(cAfter.status, 'blocked');
  assert.ok(cAfter.settledAt, 'el run bloqueado no liberó la reserva');
  const cActivity = await getActivity(c.activityId);
  assert.equal(cActivity.status, 'blocked');
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.reservedTokens, 0);
  pass('Recuperación de run abandonado', 'blocked + reserva liberada');

  // 6) Actividad diferida: se cierra con el estado real y es idempotente.
  const d = await createDelegation(ctx, 'Run D', 8_000);
  await convex.mutation(anyApi.agentDelegations.markAgentDelegationRunningServer, {
    serverSecret: SECRET,
    delegationId: d._id,
  });
  // El runner puede cerrar la actividad aunque el worker aún no la haya reclamado
  // (p. ej. delegación fallida antes de que el adapter arranque).
  const closed = await convex.mutation(anyApi.agentDelegations.completeAgentDelegationActivityServer, {
    serverSecret: SECRET,
    delegationId: d._id,
    status: 'completed',
    result: { summary: 'run D ok' },
  });
  assert.equal(closed.ok, true);
  assert.equal(closed.idempotent, false);
  const dActivity = await getActivity(d.activityId);
  assert.equal(dActivity.status, 'completed');
  const closedAgain = await convex.mutation(anyApi.agentDelegations.completeAgentDelegationActivityServer, {
    serverSecret: SECRET,
    delegationId: d._id,
    status: 'failed',
    error: 'late',
  });
  assert.equal(closedAgain.idempotent, true);
  assert.equal((await getActivity(d.activityId)).status, 'completed');
  pass('Cierre de actividad diferida idempotente');

  // 7) La actividad terminal reconcilia la delegación sin re-ejecutarla.
  await convex.mutation(anyApi.agentDelegations.recoverStaleDelegationsServer, {
    serverSecret: SECRET,
    maxAgeMs: 0,
    limit: 50,
  });
  const dAfter = await getDelegation(d._id);
  assert.equal(dAfter.status, 'completed', 'la actividad completed no reconcilió la delegación');
  assert.ok(dAfter.settledAt);
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.reservedTokens, 0);
  assert.equal(mission.consumedTokens, 1_500, 'consumo inesperado en runs sin usage');
  pass('Actividad terminal reconcilia delegación', `mission consumed=${mission.consumedTokens}`);

  // 8) Rechazos: presupuesto insuficiente, piso de presupuesto y misión pausada.
  await assert.rejects(
    () => createDelegation(ctx, 'Run sin saldo', 48_000),
    /delegation_budget_exceeded/,
    'se aceptó una delegación sin saldo'
  );
  await assert.rejects(
    () => createDelegation(ctx, 'Run demasiado barato', 4_000),
    /delegation_budget_too_small/,
    'se aceptó un presupuesto por debajo del piso'
  );
  await convex.mutation(anyApi.agentMissions.pauseAgentMissionServer, {
    serverSecret: SECRET,
    missionId: ctx.mission._id,
    actorAddress: ctx.address,
  });
  await assert.rejects(
    () => createDelegation(ctx, 'Run con misión pausada', 8_000),
    /mission_not_active/,
    'se aceptó una delegación con la misión pausada'
  );
  const resumed = await convex.mutation(anyApi.agentMissions.resumeAgentMissionServer, {
    serverSecret: SECRET,
    missionId: ctx.mission._id,
    actorAddress: ctx.address,
  });
  assert.equal(resumed.status, 'active');
  pass('Rechazos de presupuesto y pausa', 'sin reservas fantasma');
  mission = await getMission(ctx.mission._id);
  assert.equal(mission.reservedTokens, 0);

  console.log(`\n${passed} PASS · ${failed} FAIL`);
  if (failed) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

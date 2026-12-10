/**
 * S2 — Verificación viva del run real (worker + runner + Agent Harness).
 *
 * NO sustituye al worker: crea una delegación real y espera a que el worker
 * reactivo la reclame, el runner ejecute el turno hijo con su propio chat y la
 * actividad se cierre con el estado real. Después comprueba:
 *   - delegación y actividad en estado terminal coherente;
 *   - chat operativo propio (aislado del chat humano);
 *   - reserva liquidada y consumo contabilizado una vez;
 *   - padre reanudado (o motivo honesto de no hacerlo).
 *
 * Consume inferencia real (acotada). Requiere worker y Next dev activos.
 *
 *   node script/delegation-live-check.mjs [http://127.0.0.1:3000]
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
const TIMEOUT_MS = Math.max(60_000, Number(process.env.LIVE_DELEGATION_TIMEOUT_MS) || 4 * 60_000);
if (!CONVEX_URL || !SECRET || !TENANT || !WORKSPACE) {
  console.error('Faltan variables de Convex/tenant en .env.local');
  process.exit(2);
}
const convex = new ConvexHttpClient(CONVEX_URL);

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
    body: JSON.stringify({ name: `Live ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Live delegation' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  const sessionId = session.body.sessionId;
  const agent = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'prospecting' }),
  });
  assert.equal(agent.status, 200, JSON.stringify(agent.body).slice(0, 200));
  const mission = await api('/api/orchestration/missions', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId,
      title: 'Live delegation',
      objective: 'Verificar un run real aislado.',
      successCriteria: ['un run completado con evidencia'],
      authorizations: ['lectura'],
      restrictions: ['sin escrituras externas', 'sin tools'],
      authorizedBudgetTokens: 40_000,
    }),
  });
  assert.equal(mission.status, 200, JSON.stringify(mission.body).slice(0, 200));
  return {
    address: wallet.address.toLowerCase(),
    cookie,
    sessionId,
    organizationId: mission.body.mission.organizationId,
    mission: mission.body.mission,
  };
}

async function createDelegation(ctx, objective, budget) {
  return await convex.mutation(anyApi.agentDelegations.createAgentDelegationServer, {
    serverSecret: SECRET,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    parentAgentKey: 'swarm-strategy',
    childAgentKey: 'prospecting',
    objective,
    capsule: {
      objetivo: objective,
      instrucciones: 'Responde en una frase. No uses herramientas. No escribas en Avril Data.',
      criterio: 'respuesta no vacía',
    },
    actorAddress: ctx.address,
    idempotencyKey: `live-${randomUUID()}`,
    childBudgetTokens: budget,
    missionId: ctx.mission._id,
  });
}
async function getDelegation(id) {
  return await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: id,
  });
}
async function waitTerminal(id) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < TIMEOUT_MS) {
    last = await getDelegation(id);
    if (['completed', 'failed', 'cancelled', 'blocked'].includes(last?.status)) return last;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return last;
}

/** La delegación se completa antes de que el padre termine de sintetizar. */
async function waitParentResumed(id) {
  const started = Date.now();
  let last = await getDelegation(id);
  while (Date.now() - started < 90_000) {
    last = await getDelegation(id);
    if (last?.parentResumedAt) return last;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return last;
}

async function main() {
  console.log(`Run real · app=${BASE} · timeout=${Math.round(TIMEOUT_MS / 1000)}s`);
  const ctx = await setup();

  const objectiveA = `Run live A ${Date.now()}`;
  const delegationA = await createDelegation(ctx, objectiveA, 8_000);
  const completedA = await waitTerminal(delegationA._id);
  const finalA = await waitParentResumed(delegationA._id);
  assert.ok(finalA, 'no se pudo leer la delegación');
  assert.equal(completedA.status, 'completed', `run A terminó ${completedA.status}: ${completedA.error ?? ''}`);
  assert.equal(finalA.status, 'completed', `run A terminó ${finalA.status}: ${finalA.error ?? ''}`);
  assert.ok(finalA.result?.summary, 'sin resumen persistido');
  assert.ok(finalA.childChatId, 'sin chat operativo');
  assert.ok(finalA.inputTokens + finalA.outputTokens > 0, 'sin consumo real');
  assert.ok(
    finalA.inputTokens + finalA.outputTokens <= finalA.childBudgetTokens,
    `consumo ${finalA.inputTokens + finalA.outputTokens} excede la reserva ${finalA.childBudgetTokens}`
  );
  const activityA = await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId: finalA.activityId,
  });
  assert.equal(activityA.status, 'completed', 'la actividad no cerró con el run');
  assert.ok(finalA.settledAt, 'la misión no liquidó la reserva');
  assert.ok(finalA.parentResumedAt, 'el padre no fue reanudado');
  console.log(
    `PASS  Run real completado — ${finalA.inputTokens}+${finalA.outputTokens} tok · activity=${activityA.status} · parent=${finalA.parentResumedAt}`
  );

  const runChat = await convex.query(anyApi.serverAgentChats.getDelegationChatServer, {
    serverSecret: SECRET,
    delegationId: delegationA._id,
  });
  assert.ok(runChat?.chatId, 'sin chat de delegación');
  assert.equal(String(runChat.chatId), String(finalA.childChatId));
  const human = await convex.query(anyApi.serverAgentChats.getAgentChatServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    agentKey: 'prospecting',
  });
  assert.equal(human?.chatId ?? null, null, 'el run escribió en el chat humano del especialista');
  console.log('PASS  Chat operativo aislado del humano');

  const objectiveB = `Run live B ${Date.now()}`;
  const delegationB = await createDelegation(ctx, objectiveB, 8_000);
  const finalB = await waitTerminal(delegationB._id);
  assert.equal(finalB?.status, 'completed', `run B terminó ${finalB?.status}`);
  assert.notEqual(finalB.childChatId, finalA.childChatId, 'A y B comparten chat');
  const runChatB = await convex.query(anyApi.serverAgentChats.getDelegationChatServer, {
    serverSecret: SECRET,
    delegationId: delegationB._id,
  });
  assert.ok(runChatB?.chatId);
  console.log('PASS  Segunda delegación independiente con chat propio');

  const mission = await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId: ctx.mission._id,
  });
  assert.equal(mission.reservedTokens, 0, 'quedó una reserva sin liquidar');
  assert.ok(mission.consumedTokens > 0, 'no se contabilizó consumo');
  console.log(`PASS  Misión liquidada — consumed=${mission.consumedTokens} reserved=${mission.reservedTokens}`);

  console.log('\nLIVE OK');
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

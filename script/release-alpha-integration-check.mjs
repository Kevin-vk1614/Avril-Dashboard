/**
 * Release Alpha — integración local contra Convex dev.
 *
 * No llama a un proveedor de pago. Crea una organización/sesión de prueba con
 * wallet aleatoria, valida:
 *   - reserva concurrente de presupuesto de misión (dos turnos, una sola reserva);
 *   - liquidación de la reserva y liberación de una reserva no consumida;
 *   - rechazo de un storageId como referencia de artefacto.
 *
 * No borra datos: deja el workspace de prueba identificable en dev.
 * Ejecutar: node script/release-alpha-integration-check.mjs
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

if (!String(process.env.CONVEX_DEPLOYMENT ?? '').startsWith('dev:')) {
  throw new Error('Este check sólo puede ejecutarse contra un deployment Convex dev.');
}

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '');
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
  const nonce = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(nonce.message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: nonce.message, signature, authProvider: 'injected' }),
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

async function main() {
  console.log('Release Alpha · integración dev');
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Release Alpha ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201, `organización: ${JSON.stringify(org.body)}`);
  cookie = org.cookie || cookie;
  const organizationId = org.body.organization?.organizationId;
  assert.ok(organizationId, 'falta organizationId');

  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Release Alpha · presupuesto' }),
  });
  assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body)}`);
  const sessionId = session.body.sessionId;
  pass('Workspace y sesión de prueba creados', sessionId);

  const mission = await convex.mutation(anyApi.agentMissions.createAgentMissionServer, {
    serverSecret: SECRET,
    organizationId,
    sessionId,
    parentAgentKey: 'swarm-strategy',
    title: 'Release Alpha · concurrencia',
    objective: 'Verificar que dos turnos no comprometan el mismo saldo.',
    successCriteria: [],
    authorizations: [],
    restrictions: [],
    authorizedBudgetTokens: 10_000,
    actorAddress: wallet.address.toLowerCase(),
  });
  assert.ok(mission?._id, 'no se creó la misión de prueba');
  pass('Misión de prueba creada', `reservado ${mission.reservedTokens}`);

  const reserve = (turnId, estimatedTokens) =>
    convex.mutation(anyApi.agentMissions.reserveAgentMissionTurnServer, {
      serverSecret: SECRET,
      missionId: mission._id,
      turnId,
      agentKey: 'swarm-strategy',
      estimatedTokens,
    });

  const turnA = `release-a-${Date.now()}`;
  const turnB = `release-b-${Date.now()}`;
  const [first, second] = await Promise.all([
    reserve(turnA, 6_000),
    reserve(turnB, 6_000),
  ]);
  const granted = [first, second].filter((row) => !row.blocked);
  const blocked = [first, second].find((row) => row.blocked);
  assert.equal(granted.length, 1, `se concedieron ${granted.length} reservas`);
  assert.equal(blocked?.blocked, 'mission_budget_exhausted');
  assert.equal(granted[0].reserved, 6_000);
  pass('Dos reservas concurrentes no superan el saldo', `bloqueo=${blocked.blocked}`);

  const afterReserve = await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId: mission._id,
  });
  assert.equal(afterReserve.reservedTokens, 6_000, 'la reserva no quedó reflejada');

  const winnerTurnId = first.blocked ? turnB : turnA;
  assert.ok(winnerTurnId, 'falta el turnId ganador');

  await convex.mutation(anyApi.agentMissions.recordAgentMissionUsageServer, {
    serverSecret: SECRET,
    missionId: mission._id,
    turnId: winnerTurnId,
    agentKey: 'swarm-strategy',
    kind: 'orchestrator_turn',
    inputTokens: 1_000,
    outputTokens: 500,
    costUsd: 0,
  });
  const afterSettle = await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId: mission._id,
  });
  assert.equal(afterSettle.reservedTokens, 0, 'la reserva no se liberó al liquidar');
  assert.equal(afterSettle.consumedInputTokens, 1_000);
  assert.equal(afterSettle.consumedOutputTokens, 500);
  pass('La liquidación libera la reserva y registra consumo real');

  const releaseTurnId = `release-c-${Date.now()}`;
  await reserve(releaseTurnId, 1_000);
  const released = await convex.mutation(anyApi.agentMissions.releaseAgentMissionTurnServer, {
    serverSecret: SECRET,
    missionId: mission._id,
    turnId: releaseTurnId,
  });
  assert.equal(released.released, 1_000);
  const afterRelease = await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId: mission._id,
  });
  assert.equal(afterRelease.reservedTokens, 0);
  pass('Una reserva no consumida se libera sin consumir saldo');

  // Chat mock (sin proveedor) para crear un hilo real y probar la referencia.
  const mockTurn = await api('/api/chat/respond', cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId,
      agentKey: 'swarm-strategy',
      message: 'Prueba de release: respuesta mock, sin proveedor.',
      model: 'mock',
      interactionMode: 'conversation',
    }),
  });
  assert.equal(mockTurn.status, 200, `chat mock: ${JSON.stringify(mockTurn.body).slice(0, 240)}`);
  const chatId = mockTurn.body.chatId;
  assert.ok(chatId, `el chat mock no devolvió chatId: ${JSON.stringify(mockTurn.body).slice(0, 240)}`);

  let artifactError = '';
  try {
    await convex.query(anyApi.artifacts.getToolArtifactRefServer, {
      serverSecret: SECRET,
      chatId,
      sessionId,
      agentKey: 'swarm-strategy',
      ref: 'kg_storage_id_no_es_agentToolCalls',
    });
  } catch (error) {
    artifactError = error instanceof Error ? error.message : String(error);
  }
  assert.match(artifactError, /referencia|no pertenece|no tiene/i);
  pass('Un storageId no se interpreta como agentToolCalls', artifactError.slice(0, 80));

  console.log(`\n${results.filter((row) => row.ok).length}/${results.length} PASS`);
  if (results.some((row) => !row.ok)) process.exit(1);
}

await main();

/**
 * S1 — Regresión de aislamiento chat humano vs. run operativo (P3.2).
 *
 * Reproduce el defecto reportado: dos delegaciones sucesivas al MISMO
 * especialista escribían sus mensajes operativos en el chat humano
 * (sessionId + agentKey), contaminando el contexto del especialista y la
 * conversación del operador.
 *
 * El test es de integración real contra el Next dev server y Convex dev, pero
 * usa el modelo `mock` (solo disponible fuera de producción) para no gastar
 * inferencia: lo que se verifica es el ENRUTADO DEL CONTEXTO, no la calidad del
 * modelo. Crea una organización/sesión nuevas con una wallet aleatoria: no toca
 * datos existentes.
 *
 * Uso:
 *   node script/run-isolation-check.mjs [http://127.0.0.1:3000]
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
  assert.ok(nonce?.message, 'nonce sin mensaje');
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
  const created = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `${label} ${Date.now().toString(36)}` }),
  });
  assert.ok(created.status === 200 || created.status === 201, `organización: HTTP ${created.status}`);
  cookie = created.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `${label} session` }),
  });
  assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body).slice(0, 200)}`);
  return { wallet, address: wallet.address.toLowerCase(), cookie, sessionId: session.body.sessionId };
}

async function createProspecting(workspace) {
  const added = await api('/api/orchestration/agents/native', workspace.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: workspace.sessionId, kind: 'prospecting' }),
  });
  assert.equal(added.status, 200, `activar prospecting: ${JSON.stringify(added.body).slice(0, 200)}`);
}

async function createMission(workspace) {
  const res = await api('/api/orchestration/missions', workspace.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId: workspace.sessionId,
      title: 'Misión de aislamiento',
      objective: 'Dos runs independientes del mismo especialista.',
      successCriteria: ['Run A y Run B con contexto propio'],
      authorizations: ['prospección'],
      restrictions: ['sin escrituras externas'],
      authorizedBudgetTokens: 24_000,
    }),
  });
  assert.equal(res.status, 200, `misión: ${JSON.stringify(res.body).slice(0, 200)}`);
  return res.body.mission;
}

async function createDelegation({ workspace, mission, objective, capsule, childBudgetTokens }) {
  return await convex.mutation(anyApi.agentDelegations.createAgentDelegationServer, {
    serverSecret: SECRET,
    tenantId: TENANT,
    workspaceId: WORKSPACE,
    organizationId: mission.organizationId,
    sessionId: workspace.sessionId,
    parentAgentKey: 'swarm-strategy',
    childAgentKey: 'prospecting',
    objective,
    capsule,
    actorAddress: workspace.address,
    idempotencyKey: `isolation-${randomUUID()}`,
    childBudgetTokens,
    missionId: mission._id,
  });
}

async function chatMessages(chatId) {
  if (!chatId) return [];
  return await convex.query(anyApi.serverChats.listMessagesServer, {
    serverSecret: SECRET,
    chatId,
  });
}

async function main() {
  console.log(`Aislamiento de runs · app=${BASE}`);

  const org1 = await newWorkspace('Isolation A');
  await createProspecting(org1);
  const mission = await createMission(org1);

  const objectiveA = `AISLAMIENTO-A ${Date.now()}`;
  const objectiveB = `AISLAMIENTO-B ${Date.now()}`;
  const delegationA = await createDelegation({
    workspace: org1,
    mission,
    objective: `Cerrar el objetivo ${objectiveA}`,
    capsule: { objetivo: objectiveA, criterio: 'solo A', restriccion: 'no usar datos de B' },
    childBudgetTokens: 8_000,
  });
  const delegationB = await createDelegation({
    workspace: org1,
    mission,
    objective: `Cerrar el objetivo ${objectiveB}`,
    capsule: { objetivo: objectiveB, criterio: 'solo B', restriccion: 'no usar datos de A' },
    childBudgetTokens: 8_000,
  });
  assert.notEqual(delegationA._id, delegationB._id);

  const turnA = await api('/api/chat/respond', org1.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: org1.sessionId,
      agentKey: 'prospecting',
      message: `Mensaje operativo ${objectiveA}`,
      model: 'mock',
      missionId: mission._id,
      delegationId: delegationA._id,
      delegationBudgetTokens: 8_000,
    }),
  });
  assert.equal(turnA.status, 200, `turno A: HTTP ${turnA.status} ${JSON.stringify(turnA.body).slice(0, 300)}`);

  const turnB = await api('/api/chat/respond', org1.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: org1.sessionId,
      agentKey: 'prospecting',
      message: `Mensaje operativo ${objectiveB}`,
      model: 'mock',
      missionId: mission._id,
      delegationId: delegationB._id,
      delegationBudgetTokens: 8_000,
    }),
  });
  assert.equal(turnB.status, 200, `turno B: HTTP ${turnB.status} ${JSON.stringify(turnB.body).slice(0, 300)}`);

  // 1) El chat humano del especialista no recibe mensajes operativos del run.
  const human = await convex.query(anyApi.serverAgentChats.getAgentChatServer, {
    serverSecret: SECRET,
    sessionId: org1.sessionId,
    agentKey: 'prospecting',
  });
  const humanMessages = await chatMessages(human?.chatId ?? null);
  const humanOperative = humanMessages.filter(
    (message) => String(message.content).includes('AISLAMIENTO-A') || String(message.content).includes('AISLAMIENTO-B')
  );
  assert.equal(
    humanOperative.length,
    0,
    `el chat humano recibió ${humanOperative.length} mensaje(s) operativos del run`
  );
  pass('El chat humano del especialista queda intacto', `${humanMessages.length} mensaje(s)`);

  // 2) Cada delegación tiene su propio chat operativo, distinto del humano.
  const afterA = await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: delegationA._id,
  });
  const afterB = await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: delegationB._id,
  });
  assert.ok(afterA?.childChatId, 'la delegación A no tiene childChatId');
  assert.ok(afterB?.childChatId, 'la delegación B no tiene childChatId');
  assert.notEqual(afterA.childChatId, afterB.childChatId, 'A y B comparten chat operativo');
  assert.notEqual(afterA.childChatId, human?.chatId ?? null, 'A usa el chat humano');
  assert.notEqual(afterB.childChatId, human?.chatId ?? null, 'B usa el chat humano');
  pass('Cada delegación tiene un chat operativo propio', `${afterA.childChatId.slice(0, 10)}… / ${afterB.childChatId.slice(0, 10)}…`);

  // 3) A sólo ve A; B sólo ve B. Reanudar A no lee B.
  const messagesA = await chatMessages(afterA.childChatId);
  const messagesB = await chatMessages(afterB.childChatId);
  const textA = messagesA.map((message) => String(message.content)).join('\n');
  const textB = messagesB.map((message) => String(message.content)).join('\n');
  assert.ok(textA.includes(objectiveA), 'el chat de A no contiene su objetivo');
  assert.ok(!textA.includes(objectiveB), 'el chat de A contiene el objetivo de B');
  assert.ok(textB.includes(objectiveB), 'el chat de B no contiene su objetivo');
  assert.ok(!textB.includes(objectiveA), 'el chat de B contiene el objetivo de A');
  pass('A/B conservan contextos independientes', `A=${messagesA.length} msg · B=${messagesB.length} msg`);

  // 3b) Reanudar la MISMA delegación conserva su chat y no lee el de B.
  const resumeA = await api('/api/chat/respond', org1.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: org1.sessionId,
      agentKey: 'prospecting',
      message: `Reanudo ${objectiveA}`,
      model: 'mock',
      missionId: mission._id,
      delegationId: delegationA._id,
      delegationBudgetTokens: 8_000,
    }),
  });
  assert.equal(resumeA.status, 200, `reanudar A: HTTP ${resumeA.status}`);
  const afterResumeA = await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: delegationA._id,
  });
  assert.equal(afterResumeA.childChatId, afterA.childChatId, 'reanudar A creó otro chat');
  const messagesA2 = await chatMessages(afterA.childChatId);
  const textA2 = messagesA2.map((message) => String(message.content)).join('\n');
  assert.ok(messagesA2.length > messagesA.length, 'reanudar A no conservó el historial previo');
  assert.ok(!textA2.includes(objectiveB), 'reanudar A leyó el contexto de B');
  pass('Reanudar la misma delegación conserva su contexto', `${messagesA.length} → ${messagesA2.length} msg`);

  // 3c) Checkpoints aislados: el último checkpoint de cada run pertenece a su chat.
  const checkpointA = await convex.query(anyApi.agentCheckpoints.getLatestAgentCheckpointServer, {
    serverSecret: SECRET,
    chatId: afterA.childChatId,
  });
  const checkpointB = await convex.query(anyApi.agentCheckpoints.getLatestAgentCheckpointServer, {
    serverSecret: SECRET,
    chatId: afterB.childChatId,
  });
  if (checkpointA && checkpointB) {
    assert.equal(checkpointA.chatId, String(afterA.childChatId));
    assert.equal(checkpointB.chatId, String(afterB.childChatId));
    assert.notEqual(checkpointA.turnId, checkpointB.turnId, 'A y B comparten turnId de checkpoint');
    pass('Checkpoints por chat de run', `${checkpointA._id.slice(0, 10)}… / ${checkpointB._id.slice(0, 10)}…`);
  } else {
    pass('Checkpoints por chat de run', 'no creados por el turno mock (no aplica)');
  }

  // 4) Los chats operativos no aparecen como conversaciones humanas.
  const listed = await convex.query(anyApi.serverChats.listChatsServer, {
    serverSecret: SECRET,
    organizationId: mission.organizationId,
  });
  const listedIds = new Set((listed ?? []).map((chat) => String(chat._id)));
  assert.equal(listedIds.has(String(afterA.childChatId)), false, 'el chat del run A aparece en el listado humano');
  assert.equal(listedIds.has(String(afterB.childChatId)), false, 'el chat del run B aparece en el listado humano');
  pass('Los chats operativos no aparecen en el listado humano');

  // 5) Acceso cruzado entre organizaciones: otra org no puede abrir el chat.
  const org2 = await newWorkspace('Isolation B');
  const cross = await api(
    `/api/orchestration/agent-chat?sessionId=${encodeURIComponent(org1.sessionId)}&agentKey=prospecting`,
    org2.cookie
  );
  assert.equal(cross.status, 403, `acceso cruzado devolvió HTTP ${cross.status}`);
  pass('Acceso cruzado entre organizaciones rechazado');

  // 6) Un turno del especialista no puede apuntar a una delegación de otra sesión.
  const foreignTurn = await api('/api/chat/respond', org2.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: org2.sessionId,
      agentKey: 'prospecting',
      message: 'intento cruzado',
      model: 'mock',
      delegationId: delegationA._id,
    }),
  });
  assert.ok(foreignTurn.status === 403 || foreignTurn.status === 404, `turno cruzado devolvió HTTP ${foreignTurn.status}`);
  pass('Turno con delegación ajena rechazado', `HTTP ${foreignTurn.status}`);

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

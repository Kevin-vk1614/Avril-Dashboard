/**
 * S3 — El orquestador delega de verdad (conversación normal vs. run real).
 *
 * 1. Una conversación normal (modelo mock) NO crea delegaciones ni actividad falsa.
 * 2. Una orden explícita al orquestador (modelo real) ejecuta `delegate_to_agent`
 *    y crea una delegación real que el worker procesa.
 * 3. El padre se reanuda con el resultado sin intervención humana.
 *
 * Consume inferencia real acotada. Requiere Next dev + worker activos.
 *
 *   node script/orchestrator-delegation-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || process.env.ISOLATION_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const TIMEOUT_MS = Math.max(120_000, Number(process.env.LIVE_DELEGATION_TIMEOUT_MS) || 5 * 60_000);
if (!CONVEX_URL || !SECRET || !TENANT) {
  console.error('Faltan variables de Convex en .env.local');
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
    body: JSON.stringify({ name: `Orquestador ${Date.now().toString(36)}` }),
  });
  assert.ok(org.status === 200 || org.status === 201);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Orquestador delegation' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  const sessionId = session.body.sessionId;
  for (const kind of ['prospecting']) {
    const added = await api('/api/orchestration/agents/native', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, kind }),
    });
    assert.equal(added.status, 200, JSON.stringify(added.body).slice(0, 200));
  }
  const mission = await api('/api/orchestration/missions', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId,
      title: 'Coordinación',
      objective: 'Verificar que el orquestador delega un run real y sintetiza.',
      successCriteria: ['delegación real completada', 'padre reanudado'],
      authorizations: ['prospección'],
      restrictions: ['sin escrituras externas'],
      authorizedBudgetTokens: 80_000,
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

async function say(ctx, message, model) {
  const res = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, agentKey: 'swarm-strategy', message, model }),
  });
  return res;
}

async function listDelegations(ctx) {
  return await convex.query(anyApi.agentDelegations.listAgentDelegationsServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    limit: 10,
  });
}
async function getDelegation(id) {
  return await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: id,
  });
}
async function waitDelegation(ctx) {
  const started = Date.now();
  while (Date.now() - started < TIMEOUT_MS) {
    const rows = await listDelegations(ctx);
    if (rows.length > 0) return rows[0];
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  return null;
}
async function waitTerminal(id) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < TIMEOUT_MS) {
    last = await getDelegation(id);
    if (['completed', 'failed', 'cancelled', 'blocked'].includes(last?.status)) {
      // El padre sintetiza después del cierre; esperar su reanudación.
      let waited = 0;
      while (!last.parentResumedAt && waited < 90_000) {
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        waited += 2_000;
        last = await getDelegation(id);
      }
      return last;
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return last;
}

async function main() {
  console.log(`Coordinación del orquestador · app=${BASE}`);
  const ctx = await setup();

  // 1) Conversación normal: no crea actividad ni delegación.
  const normal = await say(ctx, 'Hola. Contame en una frase qué podés hacer con el equipo. No delegues nada.', 'mock');
  assert.equal(normal.status, 200, `conversación normal: HTTP ${normal.status}`);
  assert.equal((await listDelegations(ctx)).length, 0, 'una conversación normal creó una delegación');
  console.log('PASS  Conversación normal sin actividad falsa');

  // 2) Orden explícita: el orquestador debe ejecutar delegate_to_agent.
  const order = await say(
    ctx,
    [
      'Delegá el siguiente trabajo al especialista prospecting usando la tool `delegate_to_agent`.',
      'Objetivo del run: "Responde exactamente OK y no uses herramientas".',
      'Cápsula: { "instruccion": "responde OK", "restriccion": "no usar tools, no escribir en Data" }.',
      'Presupuesto del hijo: 8000 tokens.',
      'No ejecutes vos el trabajo; delegalo y contame que quedó en curso.',
    ].join(' '),
    'auto'
  );
  assert.equal(order.status, 200, `orden: HTTP ${order.status} ${JSON.stringify(order.body).slice(0, 300)}`);
  const calls = Array.isArray(order.body?.toolCalls) ? order.body.toolCalls : [];
  assert.ok(
    calls.some((call) => call.tool === 'delegate_to_agent' && call.ok !== false),
    `el orquestador no llamó delegate_to_agent: ${JSON.stringify(calls)}`
  );
  console.log('PASS  El orquestador ejecutó delegate_to_agent');

  // 3) Delegación real procesada por el worker y padre reanudado.
  const created = await waitDelegation(ctx);
  assert.ok(created, 'no se creó la delegación');
  assert.equal(created.childAgentKey, 'prospecting');
  const final = await waitTerminal(created._id);
  assert.ok(final, 'no se pudo leer la delegación');
  assert.equal(final.status, 'completed', `el run terminó ${final.status}: ${final.error ?? ''}`);
  assert.ok(final.parentResumedAt, 'el padre no fue reanudado');
  assert.ok(final.childChatId, 'sin chat operativo');
  const parentChat = await convex.query(anyApi.serverAgentChats.getAgentChatServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    agentKey: 'swarm-strategy',
  });
  const parentMessages = parentChat?.chatId
    ? await convex.query(anyApi.serverChats.listMessagesServer, {
        serverSecret: SECRET,
        chatId: parentChat.chatId,
      })
    : [];
  assert.ok(
    parentMessages.some((message) => String(message.content).includes('[Sistema · delegación completada]')),
    'el padre no recibió el mensaje de cierre'
  );
  const childHuman = await convex.query(anyApi.serverAgentChats.getAgentChatServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    agentKey: 'prospecting',
  });
  assert.equal(childHuman?.chatId ?? null, null, 'el run contaminó el chat humano del especialista');
  console.log('PASS  Run real, reanudación del padre y chat humano intacto');

  // 4) Observabilidad: el transcript del run es recuperable desde Office.
  const detail = await api(
    `/api/orchestration/delegations?sessionId=${encodeURIComponent(ctx.sessionId)}&delegationId=${encodeURIComponent(created._id)}`,
    ctx.cookie
  );
  assert.equal(detail.status, 200, `detalle del run: HTTP ${detail.status}`);
  assert.equal(detail.body?.ok, true);
  assert.equal(String(detail.body?.chat?.chatId), String(final.childChatId));
  assert.ok(Array.isArray(detail.body?.messages) && detail.body.messages.length > 0, 'transcript del run vacío');
  console.log(`PASS  Transcript del run recuperable — ${detail.body.messages.length} mensaje(s)`);

  const mission = await convex.query(anyApi.agentMissions.getAgentMissionServer, {
    serverSecret: SECRET,
    missionId: ctx.mission._id,
  });
  assert.equal(mission.reservedTokens, 0, 'quedó reserva sin liquidar');
  assert.ok(mission.consumedTokens > 0, 'sin consumo contabilizado');
  console.log(`PASS  Misión liquidada — consumed=${mission.consumedTokens} reserved=${mission.reservedTokens}`);

  console.log('\nS3 OK');
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

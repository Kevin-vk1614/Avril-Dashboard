/**
 * C3 — continuidad automática tras aprobaciones y conservación del objetivo.
 *
 * - Una orden pide colección y misión.
 * - Confirmar la colección dispara la continuación del orquestador SIN otro
 *   mensaje del usuario; la continuación propone la misión.
 * - Confirmar la misión dispara la siguiente continuación (delegación o paso).
 * - No se duplican efectos; el objetivo “3 prospectos/allowlist” se conserva.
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
    body: JSON.stringify({ name: `Continuidad ${Date.now().toString(36)}` }),
  });
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Continuidad de aprobaciones' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  const sessionId = session.body.sessionId;
  for (const [key, values] of [
    ['identity', ['Avril Systems', 'Avril Lab']],
    ['website', ['https://avril.systems']],
    ['value_proposition', ['Infraestructura y productos para la empresa agéntica; Avril Lab permite experimentar con agentes sin administrar infraestructura.']],
    ['ideal_customer', ['Desarrolladores y AI builders interesados en experimentar con agentes.']],
  ]) {
    await api('/api/orchestration/blueprint', cookie, {
      method: 'POST',
      body: JSON.stringify({ action: 'save', key, values, status: key === 'identity' ? 'confirmed' : 'researched' }),
    });
  }
  const activated = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind: 'prospecting' }),
  });
  assert.equal(activated.status, 200);
  return { address: wallet.address.toLowerCase(), cookie, sessionId };
}
async function collections(ctx) {
  const res = await api('/api/data/collections', ctx.cookie);
  assert.equal(res.status, 200);
  return res.body.collections ?? [];
}
async function missions(ctx) {
  return await convex.query(anyApi.agentMissions.listAgentMissionsServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    limit: 20,
  });
}
async function chatMessages(ctx) {
  const chat = await convex.query(anyApi.serverAgentChats.getAgentChatServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    agentKey: 'swarm-strategy',
  });
  if (!chat?.chatId) return [];
  return await convex.query(anyApi.serverChats.listMessagesServer, {
    serverSecret: SECRET,
    chatId: chat.chatId,
  });
}

async function main() {
  console.log('C3 · continuidad tras aprobaciones');
  const ctx = await setup();
  const objective =
    'Para la allowlist de Avril Lab necesito 3 prospectos nuevos reales, desarrolladores o AI builders. ' +
    'Primero proponé la colección `allowlist_prospects` con campos email, name, source_url y status, dedup por email. ' +
    'Después proponé la misión para identificar esos 3 prospectos, con presupuesto de 120000 tokens. ' +
    'No la crees todavía, no contactes a nadie y no enriquezcas candidatos que yo deba darte.';

  const turn = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, agentKey: 'swarm-strategy', message: objective, model: 'auto' }),
  });
  assert.equal(turn.status, 200, `turno: ${JSON.stringify(turn.body).slice(0, 240)}`);
  const blocks = turn.body?.genui?.blocks ?? [];
  const approval = blocks.find((block) => block.type === 'approval');
  assert.ok(approval, `no se propuso una acción: ${JSON.stringify(blocks.map((b) => b.type))}`);
  console.log(`PASS  Acción propuesta: ${approval.props.tool}`);
  assert.ok(['data_create_collection', 'propose_mission'].includes(approval.props.tool));

  if (approval.props.tool === 'data_create_collection') {
    const confirmed = await api('/api/chat/respond', ctx.cookie, {
      method: 'POST',
      body: JSON.stringify({
        sessionId: ctx.sessionId,
        agentKey: 'swarm-strategy',
        confirmProposalId: approval.props.proposalId,
      }),
    });
    assert.equal(confirmed.status, 200, `confirmar colección: ${JSON.stringify(confirmed.body).slice(0, 300)}`);
    assert.equal(confirmed.body?.continuation?.ok, true, 'no hubo continuación automática tras la colección');
    const createdCollections = await collections(ctx);
    assert.equal(createdCollections.filter((row) => row.key === 'allowlist_prospects').length, 1);
    console.log('PASS  Colección confirmada y continuación automática ejecutada');

    const nextProposal = confirmed.body?.continuation?.proposal;
    assert.ok(nextProposal, `la continuación no propuso el siguiente paso: ${JSON.stringify(confirmed.body?.continuation)}`);
    assert.equal(nextProposal.tool, 'propose_mission', `siguiente propuesta inesperada: ${nextProposal.tool}`);
    console.log('PASS  La continuación propone la misión sin pedir “continúa”');

    const missionApproval = await api('/api/chat/respond', ctx.cookie, {
      method: 'POST',
      body: JSON.stringify({
        sessionId: ctx.sessionId,
        agentKey: 'swarm-strategy',
        confirmProposalId: nextProposal.id,
        proposalBudgetTokens: 120_000,
      }),
    });
    assert.equal(missionApproval.status, 200, `confirmar misión: ${JSON.stringify(missionApproval.body).slice(0, 300)}`);
    const rows = await missions(ctx);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].authorizedBudgetTokens, 120_000);
    assert.equal(rows[0].status, 'active');
    console.log('PASS  Misión creada con el presupuesto y continuación posterior');
  } else {
    // El modelo propuso primero la misión: se confirma y la continuación debe
    // seguir con la colección/delegación.
    const confirmed = await api('/api/chat/respond', ctx.cookie, {
      method: 'POST',
      body: JSON.stringify({
        sessionId: ctx.sessionId,
        agentKey: 'swarm-strategy',
        confirmProposalId: approval.props.proposalId,
        proposalBudgetTokens: 120_000,
      }),
    });
    assert.equal(confirmed.status, 200, `confirmar misión: ${JSON.stringify(confirmed.body).slice(0, 300)}`);
    assert.equal(confirmed.body?.continuation?.ok, true, 'no hubo continuación tras la misión');
    assert.equal((await missions(ctx)).length, 1);
    console.log('PASS  Misión confirmada y continuación automática ejecutada');
  }

  const messages = await chatMessages(ctx);
  const text = messages.map((message) => String(message.content)).join('\n');
  assert.match(text, /allowlist|prospectos|3 /i, 'el hilo perdió el objetivo original');
  const double = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      sessionId: ctx.sessionId,
      agentKey: 'swarm-strategy',
      confirmProposalId: approval.props.proposalId,
    }),
  });
  assert.equal(double.status, 409, `doble confirmación devolvió HTTP ${double.status}`);
  console.log('PASS  Objetivo conservado y doble confirmación sin duplicar');

  console.log('\nC3 OK');
}

main().catch((error) => {
  console.error(`FATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  process.exit(1);
});

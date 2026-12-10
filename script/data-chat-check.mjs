/**
 * P1 — verificación conversacional real (opcional, consume modelo):
 * prospecting escribe con data_upsert_record y marketing consulta con data_query_records.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');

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
  const { message } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login');
  return cookieOf(res);
}
async function say(cookie, sessionId, agentKey, message) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const res = await api('/api/chat/respond', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, agentKey, message }),
    });
    if (res.status === 200) {
      console.log(`  · ${agentKey} tools=[${(res.body.toolCalls ?? []).map((call) => `${call.tool}${call.ok === false ? '!' : ''}`).join(', ')}]`);
      console.log(`    reply: ${String(res.body.reply ?? '').replace(/\s+/g, ' ').slice(0, 300)}`);
      return res.body;
    }
    if (res.status !== 502 || attempt === 3) {
      throw new Error(`${agentKey}: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 4000 * attempt));
  }
  throw new Error('sin respuesta');
}

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
let res = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Data chat ${Date.now().toString(36)}` }),
});
cookie = res.cookie || cookie;
res = await api('/api/data/collections', cookie, {
  method: 'POST',
  body: JSON.stringify({ action: 'seed', bundle: 'waitlist' }),
});
assert.equal(res.status, 200);
res = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Data chat' }),
});
assert.equal(res.status, 201, JSON.stringify(res.body).slice(0, 200));
const sessionId = res.body.sessionId;
for (const kind of ['prospecting', 'marketing']) {
  const added = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind }),
  });
  assert.equal(added.status, 200, JSON.stringify(added.body).slice(0, 200));
}

const email = `chat-${Date.now().toString(36)}@acme.test`;
const write = await say(
  cookie,
  sessionId,
  'prospecting',
  [
    `Crea un registro en la colección waitlist_signups usando data_upsert_record.`,
    `values: {"email":"${email}","name":"Chat E2E","status":"confirmed"}. mode: "create".`,
    `No pidas confirmación: es una escritura directa.`,
    `Emite primero data_get_collection para leer el esquema y luego el bloque tool de escritura.`,
  ].join(' '),
);
const calls = Array.isArray(write.toolCalls) ? write.toolCalls : [];
assert.ok(calls.some((call) => call.tool === 'data_upsert_record' && call.ok === true), `sin upsert: ${JSON.stringify(calls)}`);

res = await api('/api/data/records?collection=waitlist_signups&filters=' + encodeURIComponent(JSON.stringify([{ field: 'email', op: 'eq', value: email }])), cookie);
assert.equal(res.status, 200);
assert.equal(res.body.total, 1, 'el registro del chat no está en la base');
console.log('PASS  prospecting registró desde el chat con data_upsert_record');

const read = await say(
  cookie,
  sessionId,
  'marketing',
  `Consulta la colección waitlist_signups con data_query_records, filtro status=eq=confirmed, límite 25. Dime cuántos registros confirmados hay y no escribas nada.`,
);
const readCalls = Array.isArray(read.toolCalls) ? read.toolCalls : [];
assert.ok(readCalls.some((call) => call.tool === 'data_query_records' && call.ok === true), `sin query: ${JSON.stringify(readCalls)}`);
console.log('PASS  marketing consultó desde el chat con data_query_records');

const proposal = await say(
  cookie,
  sessionId,
  'prospecting',
  [
    'Propón crear una colección llamada suppliers con data_create_collection.',
    'Campos: name (text, required, indexed) y email (email, indexed).',
    'dedupFields: ["email"], dedupMode: "block". key: "suppliers".',
    'No la crees directamente: debe quedar como propuesta pendiente de un admin.',
  ].join(' '),
);
assert.equal(proposal.requiresConfirmation, true, 'no devolvió propuesta estructural');
assert.equal(proposal.proposal?.tool, 'data_create_collection', JSON.stringify(proposal.proposal));
const confirmed = await api('/api/chat/respond', cookie, {
  method: 'POST',
  body: JSON.stringify({
    sessionId,
    agentKey: 'prospecting',
    confirmProposalId: proposal.proposal.id,
  }),
});
assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body).slice(0, 300));
const confirmedCalls = Array.isArray(confirmed.body.toolCalls) ? confirmed.body.toolCalls : [];
assert.ok(confirmedCalls.some((call) => call.tool === 'data_create_collection' && call.ok === true), JSON.stringify(confirmedCalls));
const collections = await api('/api/data/collections', cookie);
assert.ok(collections.body.collections.some((row) => row.key === 'suppliers'));
console.log('PASS  propuesta estructural aprobada y aplicada (data_create_collection)');

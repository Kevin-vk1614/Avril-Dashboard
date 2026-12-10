/**
 * I05 — Internal Communication: verificaciones específicas.
 *
 * Cubre menciones estructuradas, consulta síncrona sin herramientas, respuesta
 * real, trazabilidad en chat/timeline, delegación que no ejecuta y límites de
 * profundidad. Usa el caso waitlist: orquestador consulta a Marketing y Prospecting.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const DASHBOARD_TOKEN = process.env.DASHBOARD_APP_TOKEN || process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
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
const section = (title) => console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 56 - title.length))}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cookieOf(res) {
  const hit = (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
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
  assert.equal(res.status, 200, 'login falló');
  return cookieOf(res);
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}
async function say(cookie, sessionId, agentKey, message, extra = {}) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const started = Date.now();
    const response = await api('/api/chat/respond', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, agentKey, message, ...extra }),
    });
    if (response.status === 200) {
      console.log(`  · ${agentKey} (${Date.now() - started} ms) tools=[${(response.body.toolCalls ?? []).map((c) => `${c.tool}${c.ok === false ? '!' : ''}`).join(', ')}]`);
      return response.body;
    }
    const transient = response.status === 502 && /429|overload|retry|timeout/i.test(JSON.stringify(response.body));
    if (!transient || attempt === 3) {
      throw new Error(`${response.status}: ${JSON.stringify(response.body?.error ?? response.body).slice(0, 300)}`);
    }
    console.log(`  · ${agentKey} ${response.status} transitorio; reintento ${attempt + 1}/3`);
    await sleep(4000 * attempt);
  }
  throw new Error('sin respuesta');
}

section('1. Alta del escenario waitlist');

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Comms ${Date.now().toString(36)}` }),
});
assert.equal(org.status, 200);
cookie = org.cookie || cookie;
const organizationId = org.body.organization.organizationId;
const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Waitlist · comunicación interna' }),
});
const sessionId = session.body.sessionId;
for (const kind of ['orchestrator', 'marketing', 'prospecting', 'b2b', 'support']) {
  await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind }),
  });
}
await api('/api/orchestration/intentions', cookie, {
  method: 'POST',
  body: JSON.stringify({
    sessionId,
    strategic: 'Conseguir 100 personas en la waitlist de Avril.',
    harnessIntentions: [
      { harnessType: 'marketing', body: 'Conseguir registros en la waitlist desde la landing.' },
      { harnessType: 'prospecting', body: 'Encontrar audiencias afines a Avril para la waitlist.' },
    ],
  }),
});
for (const [key, values] of [
  ['identity', ['Avril Systems', 'Agentic Business OS']],
  ['website', ['https://avril.systems']],
  ['value_proposition', ['Equipos que quieren dirigir agentes con control humano.']],
  ['ideal_customer', ['Equipos pequeños de producto y founders técnicos.']],
]) {
  await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'save',
      key,
      values,
      status: key === 'identity' ? 'confirmed' : 'researched',
      ...(key === 'website' ? { sourceUrl: 'https://avril.systems' } : {}),
    }),
  });
}
pass('Sesión, equipo, intención y Blueprint listos', sessionId);

section('2. Mención estructurada');

try {
  const body = await say(cookie, sessionId, 'swarm-strategy', 'Gracias @Marketing, luego revisamos el plan.', {
    mentions: [{ agentKey: 'marketing', name: 'Marketing' }],
  });
  assert.equal(body.ok, true);
  const chat = await api(
    `/api/orchestration/agent-chat?sessionId=${encodeURIComponent(sessionId)}&agentKey=swarm-strategy`,
    cookie
  );
  assert.equal(chat.status, 200, JSON.stringify(chat.body).slice(0, 200));
  const human = (chat.body.messages ?? []).find(
    (message) =>
      message.authorType === 'human' && message.content.includes('Gracias @Marketing')
  );
  assert.ok(human, 'no se persistió el mensaje humano');
  assert.ok(Array.isArray(human.mentions) && human.mentions[0].agentKey === 'marketing');

  const messages = await convex.query(anyApi.agentMessages.listAgentMessagesServer, {
    serverSecret: SECRET,
    sessionId,
    direction: 'session',
    limit: 50,
  });
  assert.ok(
    messages.some((message) => message.purpose === 'mention' && message.toAgentKey === 'marketing'),
    'no se creó el mensaje mention'
  );
  pass('La mención guarda identidad real y entrega un mention al inbox');
} catch (error) {
  fail('La mención guarda identidad real y entrega un mention al inbox', error);
}

section('3. Consulta síncrona a Marketing y Prospecting');

try {
  const body = await say(
    cookie,
    sessionId,
    'swarm-strategy',
    [
      'Usa consult_agent exactamente dos veces, una con agentKey "marketing" y otra con agentKey "prospecting".',
      'Pregunta a cada uno cómo conseguir 100 registros en la waitlist de Avril.',
      'Incluye en contextRefs includeSenderSummary true y las claves de Blueprint value_proposition e ideal_customer.',
      'Después sintetiza las DOS respuestas reales en un plan breve. No inventes respuestas.',
    ].join(' ')
  );
  const calls = (body.toolCalls ?? []).filter((call) => call.tool === 'consult_agent');
  assert.equal(calls.length, 2, `consultas ejecutadas: ${JSON.stringify(body.toolCalls)}`);
  assert.ok(calls.every((call) => call.ok === true), 'alguna consulta falló');
  assert.match(String(body.reply ?? ''), /waitlist/i, 'la síntesis no menciona la waitlist');

  const messages = await convex.query(anyApi.agentMessages.listAgentMessagesServer, {
    serverSecret: SECRET,
    sessionId,
    direction: 'session',
    limit: 100,
  });
  const queries = messages.filter((message) => message.purpose === 'consult');
  const replies = messages.filter((message) => message.purpose === 'reply');
  assert.ok(queries.length >= 2, `consultas persistidas: ${queries.length}`);
  assert.ok(replies.length >= 2, `respuestas persistidas: ${replies.length}`);
  assert.ok(queries.every((message) => message.status === 'answered'));
  assert.ok(replies.every((message) => message.status === 'delivered'));

  const chat = await api(
    `/api/orchestration/agent-chat?sessionId=${encodeURIComponent(sessionId)}&agentKey=swarm-strategy`,
    cookie
  );
  assert.equal(chat.status, 200, JSON.stringify(chat.body).slice(0, 200));
  const traces = (chat.body.messages ?? []).filter(
    (message) => message.meta?.internalCommunication?.purpose === 'consult'
  );
  assert.ok(traces.length >= 2, `trazas en chat: ${traces.length}`);

  const events = await convex.query(anyApi.serverOrchestration.listSessionEventsServer, {
    serverSecret: SECRET,
    sessionId,
    limit: 100,
  });
  assert.ok(events.some((event) => event.type === 'agent.message.consult.replied'));
  pass('Dos consultas reales, respuestas persistidas y visibles en chat/timeline');
} catch (error) {
  fail('Dos consultas reales, respuestas persistidas y visibles en chat/timeline', error);
}


try {
  const horizontal = await convex.mutation(anyApi.agentMessages.createAgentMessageServer, {
    serverSecret: SECRET,
    sessionId,
    organizationId,
    fromKind: 'agent',
    fromAgentKey: 'marketing',
    toAgentKey: 'prospecting',
    purpose: 'share',
    subject: 'Contexto de waitlist',
    body: 'Comparto el ángulo de conversión para que lo uses en prospección.',
    contextRefs: { blueprintKeys: ['value_proposition'] },
  });
  assert.equal(horizontal.fromAgentKey, 'marketing');
  assert.equal(horizontal.toAgentKey, 'prospecting');
  assert.equal(horizontal.purpose, 'share');
  pass('Comunicación horizontal entre especialistas de la misma sesión');
} catch (error) {
  fail('Comunicación horizontal entre especialistas de la misma sesión', error);
}

section('4. Delegación sin ejecución y límites');

try {
  const before = await convex.query(anyApi.serverOrchestration.listHarnessActivities, {
    serverSecret: SECRET,
    tenantId: TENANT,
    sessionId,
    limit: 50,
  });
  const delegation = await convex.mutation(anyApi.agentMessages.createAgentMessageServer, {
    serverSecret: SECRET,
    sessionId,
    organizationId,
    fromKind: 'agent',
    fromAgentKey: 'swarm-strategy',
    toAgentKey: 'marketing',
    purpose: 'delegation_request',
    subject: 'Auditoría de landing',
    body: 'Solicitud de auditoría para la waitlist.',
    contextRefs: { activity: 'site_audit', input: { url: 'https://avril.systems' } },
    requiresReply: true,
  });
  assert.equal(delegation.purpose, 'delegation_request');
  const after = await convex.query(anyApi.serverOrchestration.listHarnessActivities, {
    serverSecret: SECRET,
    tenantId: TENANT,
    sessionId,
    limit: 50,
  });
  assert.equal(after.length, before.length, 'la delegación no debe encolar actividades');
  pass('La solicitud de delegación no ejecuta ni encola trabajo');
} catch (error) {
  fail('La solicitud de delegación no ejecuta ni encola trabajo', error);
}

try {
  const first = await convex.mutation(anyApi.agentMessages.createAgentMessageServer, {
    serverSecret: SECRET,
    sessionId,
    organizationId,
    fromKind: 'agent',
    fromAgentKey: 'swarm-strategy',
    toAgentKey: 'marketing',
    purpose: 'share',
    body: 'Mensaje raíz',
  });
  const second = await convex.mutation(anyApi.agentMessages.createAgentMessageServer, {
    serverSecret: SECRET,
    sessionId,
    organizationId,
    fromKind: 'agent',
    fromAgentKey: 'marketing',
    toAgentKey: 'swarm-strategy',
    purpose: 'reply',
    body: 'Respuesta',
    parentMessageId: first._id,
    threadId: first.threadId,
  });
  await convex.mutation(anyApi.agentMessages.createAgentMessageServer, {
    serverSecret: SECRET,
    sessionId,
    organizationId,
    fromKind: 'agent',
    fromAgentKey: 'prospecting',
    toAgentKey: 'marketing',
    purpose: 'reply',
    body: 'Tercer salto',
    parentMessageId: second._id,
    threadId: first.threadId,
  });
  fail('Profundidad máxima de hilo');
} catch (error) {
  assert.match(String(error.message), /max_thread_depth/);
  pass('Profundidad máxima de hilo');
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
console.log(`Sesión de prueba: ${sessionId}`);
process.exit(failures.length === 0 ? 0 : 1);

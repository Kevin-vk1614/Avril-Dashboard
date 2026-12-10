/**
 * S4 — Certificación integral (dev/test, worker real).
 *
 * Flujo:
 *   1. Misión de prospección con 3 registros de prueba (1 ya existe).
 *   2. El orquestador delega a prospecting con una cápsula verificable.
 *   3. El especialista consulta esquema, deduplica y guarda los que faltan.
 *   4. Se verifican 3 emails únicos, 0 duplicados, trazas y cierre de misión.
 *   5. Segunda delegación independiente (verificación, solo lectura).
 *   6. Redelivery del runner: no re-ejecuta ni duplica.
 *   7. Smoke de support/b2b/marketing con acciones de solo lectura.
 *   8. UI de operador: chat del orquestador, chat del especialista, panel de
 *      delegaciones con transcript y vínculo a Data. Captura reproducible.
 *
 * Requiere Next dev + worker reactivo. Consume inferencia real acotada.
 *
 *   node script/s4-certification.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { chromium } from 'playwright-core';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || process.env.ISOLATION_APP_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const TIMEOUT_MS = Math.max(180_000, Number(process.env.LIVE_DELEGATION_TIMEOUT_MS) || 8 * 60_000);
const EVIDENCE_DIR = '.harness-runs';
if (!CONVEX_URL || !SECRET || !TENANT) {
  console.error('Faltan variables de Convex en .env.local');
  process.exit(2);
}
const convex = new ConvexHttpClient(CONVEX_URL);
const evidence = {
  generatedAt: new Date().toISOString(),
  base: BASE,
  delegation: null,
  secondDelegation: null,
  data: null,
  redelivery: null,
  smoke: [],
  ui: null,
};

function short(value) {
  return value ? `${String(value).slice(0, 10)}…` : null;
}
function step(message) {
  console.log(`\n── ${message} ${'─'.repeat(Math.max(0, 58 - message.length))}`);
}
function pass(message) {
  console.log(`PASS  ${message}`);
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
  const suffix = Date.now().toString(36);
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `S4 Certificación ${suffix}` }),
  });
  assert.ok(org.status === 200 || org.status === 201, `organización: HTTP ${org.status}`);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'S4 Certificación' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body).slice(0, 200));
  const sessionId = session.body.sessionId;
  for (const kind of ['prospecting', 'support', 'b2b', 'marketing']) {
    const added = await api('/api/orchestration/agents/native', cookie, {
      method: 'POST',
      body: JSON.stringify({ sessionId, kind }),
    });
    assert.equal(added.status, 200, `activar ${kind}: ${JSON.stringify(added.body).slice(0, 200)}`);
  }
  return {
    suffix,
    address: wallet.address.toLowerCase(),
    cookie,
    sessionId,
    collectionKey: `s4_prospects_${suffix}`,
  };
}

async function createCollection(ctx) {
  const res = await api('/api/data/collections', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      key: ctx.collectionKey,
      name: 'S4 Prospectos',
      description: 'Colección de prueba de la certificación P3.2',
      fields: [
        { key: 'email', label: 'Email', type: 'text', required: true, indexed: true },
        { key: 'name', label: 'Nombre', type: 'text', required: true, indexed: false },
        { key: 'company', label: 'Empresa', type: 'text', required: false, indexed: false },
        { key: 'source_url', label: 'Fuente', type: 'text', required: false, indexed: false },
        { key: 'status', label: 'Estado', type: 'text', required: false, indexed: false },
      ],
      dedup: { fields: ['email'], mode: 'block' },
      agentAccess: 'read_write',
      displayField: 'name',
    }),
  });
  assert.equal(res.status, 200, `crear colección: ${JSON.stringify(res.body).slice(0, 300)}`);
  pass(`Colección creada: ${ctx.collectionKey}`);
}

const CANDIDATES = [
  {
    email: 'ana.s4@example.test',
    name: 'Ana Test',
    company: 'Acme Test',
    source_url: 'https://example.test/ana',
    status: 'test',
  },
  {
    email: 'bruno.s4@example.test',
    name: 'Bruno Test',
    company: 'Beta Test',
    source_url: 'https://example.test/bruno',
    status: 'test',
  },
  {
    email: 'carla.s4@example.test',
    name: 'Carla Test',
    company: 'Gamma Test',
    source_url: 'https://example.test/carla',
    status: 'test',
  },
];

async function seedFirst(ctx) {
  const res = await api('/api/data/records', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'upsert',
      collection: ctx.collectionKey,
      values: CANDIDATES[0],
      mode: 'create',
    }),
  });
  assert.equal(res.status, 200, `seed: ${JSON.stringify(res.body).slice(0, 300)}`);
  ctx.seedRecordId = res.body?.result?.recordId ?? null;
  pass('Candidato Ana ya existe (dedup por email)');
}

async function createMission(ctx) {
  const res = await api('/api/orchestration/missions', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId: ctx.sessionId,
      title: 'Certificación 3 prospectos',
      objective: `Guardar en la colección ${ctx.collectionKey} los 3 prospectos de prueba, sin duplicar emails. Ana ya existe; Bruno y Carla deben crearse.`,
      successCriteria: [
        `3 emails únicos en ${ctx.collectionKey}`,
        '0 duplicados por email',
        'delegación real completada con recordIds',
      ],
      authorizations: ['leer y escribir en la colección de prueba', 'prospección'],
      restrictions: ['sin publicar', 'sin enviar mensajes a terceros', 'sin datos reales'],
      authorizedBudgetTokens: 250_000,
    }),
  });
  assert.equal(res.status, 200, `misión: ${JSON.stringify(res.body).slice(0, 300)}`);
  ctx.mission = res.body.mission;
  pass(`Misión creada: ${short(ctx.mission._id)} · 250k`);
}

async function say(ctx, agentKey, message, model = 'auto') {
  const res = await api('/api/chat/respond', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, agentKey, message, model }),
  });
  return res;
}

async function listDelegations(ctx) {
  return await convex.query(anyApi.agentDelegations.listAgentDelegationsServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
    limit: 20,
  });
}
async function getDelegation(id) {
  return await convex.query(anyApi.agentDelegations.getAgentDelegationServer, {
    serverSecret: SECRET,
    delegationId: id,
  });
}
async function waitNewDelegation(ctx, exclude = []) {
  const started = Date.now();
  const skip = new Set(exclude);
  while (Date.now() - started < TIMEOUT_MS) {
    const rows = await listDelegations(ctx);
    const hit = rows.find((row) => !skip.has(row._id));
    if (hit) return hit;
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
      let waited = 0;
      while (!last.parentResumedAt && waited < 120_000) {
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

async function readRecords(ctx) {
  const res = await api(
    `/api/data/records?collection=${encodeURIComponent(ctx.collectionKey)}&limit=100`,
    ctx.cookie
  );
  assert.equal(res.status, 200, `leer registros: ${JSON.stringify(res.body).slice(0, 200)}`);
  return res.body;
}

async function main() {
  step('1. Workspace, colección y misión de prueba');
  const ctx = await setup();
  await createCollection(ctx);
  await seedFirst(ctx);
  await createMission(ctx);

  step('2. El orquestador inicia la delegación de prospección');
  const capsule = {
    coleccion: ctx.collectionKey,
    tarea: 'Deduplicar por email y guardar los prospectos que falten',
    candidatos: CANDIDATES,
    instrucciones: [
      `data_get_collection con collection="${ctx.collectionKey}"`,
      'Para cada candidato, data_query_records con filters [{field:"email",op:"eq",value:<email>}]',
      'Si el email ya existe, no lo dupliques; si no existe, data_upsert_record con mode="create"',
      'Devolvé los recordIds reales creados',
    ],
    criterio: '3 emails únicos en total; 0 duplicados',
    escrituras_minimas: 2,
    herramienta_escritura: 'data_upsert_record',
    escrituras: [
      { tool: 'data_upsert_record', args: { collection: ctx.collectionKey, mode: 'create', values: CANDIDATES[1] } },
      { tool: 'data_upsert_record', args: { collection: ctx.collectionKey, mode: 'create', values: CANDIDATES[2] } },
    ],
  };
  const order = await say(
    ctx,
    'swarm-strategy',
    [
      'Iniciá la misión de certificación ahora.',
      'Delegá a prospecting UN run real con la tool `delegate_to_agent`.',
      `Objetivo del run: "Guardar en ${ctx.collectionKey} los prospectos que falten, deduplicando por email".`,
      `Cápsula exacta (pasala como context): ${JSON.stringify(capsule)}`,
      'Presupuesto del hijo: 48000 tokens. No escribas vos en Avril Data; el especialista debe hacerlo.',
    ].join(' '),
    'auto'
  );
  assert.equal(order.status, 200, `orden: HTTP ${order.status} ${JSON.stringify(order.body).slice(0, 300)}`);
  const orderCalls = Array.isArray(order.body?.toolCalls) ? order.body.toolCalls : [];
  assert.ok(
    orderCalls.some((call) => call.tool === 'delegate_to_agent' && call.ok !== false),
    `el orquestador no delegó: ${JSON.stringify(orderCalls)}`
  );
  pass('Orquestador ejecutó delegate_to_agent');

  const first = await waitNewDelegation(ctx);
  assert.ok(first, 'no se creó la delegación de prospección');
  assert.equal(first.childAgentKey, 'prospecting');
  const finalFirst = await waitTerminal(first._id);
  assert.ok(finalFirst, 'no se pudo leer la delegación');
  assert.equal(finalFirst.status, 'completed', `run 1 terminó ${finalFirst.status}: ${finalFirst.error ?? ''}`);
  assert.ok(finalFirst.parentResumedAt, 'el padre no fue reanudado');
  const activityFirst = await convex.query(anyApi.serverOrchestration.getHarnessActivity, {
    serverSecret: SECRET,
    tenantId: TENANT,
    activityId: finalFirst.activityId,
  });
  assert.equal(activityFirst.status, 'completed', 'la actividad del run no quedó completed');
  evidence.delegation = {
    id: short(finalFirst._id),
    status: finalFirst.status,
    childChatId: short(finalFirst.childChatId),
    checkpointId: short(finalFirst.checkpointId),
    activityStatus: activityFirst.status,
    inputTokens: finalFirst.inputTokens,
    outputTokens: finalFirst.outputTokens,
    parentResumedAt: Boolean(finalFirst.parentResumedAt),
  };
  pass(`Run real completado: ${finalFirst.inputTokens}+${finalFirst.outputTokens} tok · checkpoint ${short(finalFirst.checkpointId)}`);

  step('3. Verificación de Avril Data');
  const records1 = await readRecords(ctx);
  const emails = (records1.records ?? []).map((row) => String(row.values?.email ?? '').toLowerCase());
  const uniqueEmails = [...new Set(emails)];
  assert.equal(records1.total, 3, `se esperaban 3 registros, hay ${records1.total}`);
  assert.equal(uniqueEmails.length, 3, `emails duplicados: ${emails.join(', ')}`);
  for (const candidate of CANDIDATES) {
    assert.ok(uniqueEmails.includes(candidate.email), `falta ${candidate.email}`);
  }
  evidence.data = {
    total: records1.total,
    uniqueEmails: uniqueEmails.length,
    emails,
    seedRecordId: short(ctx.seedRecordId),
  };
  pass(`3 registros, ${uniqueEmails.length} emails únicos, 0 duplicados`);

  step('4. Segunda delegación independiente (solo lectura)');
  const secondOrder = await say(
    ctx,
    'swarm-strategy',
    [
      'Delegá a prospecting un SEGUNDO run independiente, distinto del anterior.',
      `Objetivo: "Verificar que los 3 emails de ${ctx.collectionKey} existen; no escribas ni actualices nada".`,
      `Cápsula: ${JSON.stringify({
        coleccion: ctx.collectionKey,
        tarea: 'Verificación de solo lectura',
        instrucciones: [
          'data_query_records con filters por email para ana.s4@example.test, bruno.s4@example.test y carla.s4@example.test',
          'No uses data_upsert_record ni data_update_record',
          'Respondé cuántos existen',
        ],
        criterio: 'confirmar 3 existentes sin escribir',
      })}`,
      'No escribas vos y no reutilices la delegación anterior.',
    ].join(' '),
    'auto'
  );
  assert.equal(secondOrder.status, 200, `segunda orden: HTTP ${secondOrder.status}`);
  const second = await waitNewDelegation(ctx, [first._id]);
  assert.ok(second, 'no se creó la segunda delegación independiente');
  const finalSecond = await waitTerminal(second._id);
  assert.equal(finalSecond?.status, 'completed', `run 2 terminó ${finalSecond?.status}: ${finalSecond?.error ?? ''}`);
  assert.notEqual(finalSecond.childChatId, finalFirst.childChatId, 'la segunda delegación reutilizó el chat del run 1');
  const records2 = await readRecords(ctx);
  assert.equal(records2.total, 3, 'la verificación de solo lectura modificó los registros');
  evidence.secondDelegation = {
    id: short(finalSecond._id),
    status: finalSecond.status,
    childChatId: short(finalSecond.childChatId),
    distinctChat: finalSecond.childChatId !== finalFirst.childChatId,
    totalAfter: records2.total,
  };
  pass('Segunda delegación aislada; sin escrituras adicionales');

  step('5. Redelivery del runner (idempotencia)');
  const redelivery = await fetch(`${BASE}/api/orchestration/delegations/run`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-delegation-secret': SECRET },
    body: JSON.stringify({ delegationId: first._id }),
  });
  const redeliveryBody = await redelivery.json().catch(() => ({}));
  assert.equal(redelivery.status, 200, `redelivery HTTP ${redelivery.status}`);
  assert.ok(
    redeliveryBody?.duplicate === true || redeliveryBody?.status === 'completed',
    `redelivery no fue idempotente: ${JSON.stringify(redeliveryBody).slice(0, 200)}`
  );
  const records3 = await readRecords(ctx);
  assert.equal(records3.total, 3, 'el redelivery duplicó registros');
  evidence.redelivery = { status: redelivery.status, duplicate: redeliveryBody?.duplicate === true, totalAfter: records3.total };
  pass('Redelivery no re-ejecutó ni duplicó');

  step('6. Cierre de misión');
  const complete = await api('/api/orchestration/missions', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'complete', missionId: ctx.mission._id }),
  });
  assert.equal(complete.status, 200, `completar misión: ${JSON.stringify(complete.body).slice(0, 200)}`);
  const mission = complete.body.mission;
  assert.equal(mission.status, 'completed');
  assert.equal(mission.reservedTokens, 0);
  evidence.mission = {
    id: short(mission._id),
    status: mission.status,
    consumedTokens: mission.consumedTokens,
    reservedTokens: mission.reservedTokens,
    authorizedBudgetTokens: mission.authorizedBudgetTokens,
  };
  pass(`Misión completada · consumed=${mission.consumedTokens} reserved=${mission.reservedTokens}`);

  step('7. Smoke de los 4 especialistas (solo lectura)');
  const agents = await convex.query(anyApi.serverOrchestration.listSessionAgentsServer, {
    serverSecret: SECRET,
    sessionId: ctx.sessionId,
  });
  const agentKeys = new Set(agents.map((agent) => agent.agentKey));
  for (const key of ['swarm-strategy', 'support', 'b2b', 'prospecting', 'marketing']) {
    assert.ok(agentKeys.has(key), `falta el agente ${key}`);
  }
  pass('Los 4 especialistas y el orquestador siguen registrados');

  const smokeCases = [
    {
      agentKey: 'support',
      message:
        'Usá la tool get_operating_state y respondé en una frase si hay tareas pendientes. No modifiques nada.',
      allowed: ['get_operating_state', 'get_harness_contract', 'data_list_collections'],
    },
    {
      agentKey: 'b2b',
      message:
        'Usá la tool data_list_collections y decime en una frase cuántas colecciones hay en este workspace. No escribas nada.',
      allowed: ['data_list_collections', 'get_operating_state', 'get_harness_contract'],
    },
    {
      agentKey: 'marketing',
      message:
        'Usá la tool get_company_blueprint y decime en una frase si hay datos de empresa. No escribas nada.',
      allowed: ['get_company_blueprint', 'get_operating_state', 'get_harness_contract'],
    },
  ];
  const forbidden = new Set([
    'data_upsert_record',
    'data_update_record',
    'data_create_collection',
    'assign_activity',
    'invoke_extension',
    'delegate_to_agent',
    'assign_task',
    'create_task',
    'send_agent_message',
    'consult_agent',
    'set_strategy',
    'set_harness_intention',
    'save_company_blueprint',
  ]);
  for (const item of smokeCases) {
    const res = await say(ctx, item.agentKey, item.message, 'auto');
    assert.equal(res.status, 200, `${item.agentKey}: HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    const calls = Array.isArray(res.body?.toolCalls) ? res.body.toolCalls : [];
    assert.ok(
      calls.every((call) => !forbidden.has(call.tool)),
      `${item.agentKey} ejecutó una acción no permitida: ${JSON.stringify(calls)}`
    );
    assert.ok(
      calls.some((call) => item.allowed.includes(call.tool) && call.ok !== false),
      `${item.agentKey} no ejecutó una lectura representativa: ${JSON.stringify(calls)} · reply=${String(res.body?.reply ?? '').slice(0, 160)}`
    );
    evidence.smoke.push({
      agentKey: item.agentKey,
      ok: true,
      tools: calls.map((call) => ({ tool: call.tool, ok: call.ok !== false })),
      reply: String(res.body?.reply ?? '').slice(0, 160),
    });
    pass(`${item.agentKey}: lectura segura ${calls.map((call) => call.tool).join(', ')}`);
  }

  step('8. UI de operador (Office + transcript + Data)');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const cookieValue = String(ctx.cookie ?? '').split('=').slice(1).join('=');
    assert.ok(cookieValue, 'sin cookie de sesión para UI');
    await context.addCookies([{ name: 'ad_session', value: cookieValue, domain: '127.0.0.1', path: '/' }]);
    const page = await context.newPage();
    await page.goto(`${BASE}/agents/office?sessionId=${ctx.sessionId}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2_000);
    try {
      await page.locator('nav[aria-label="Agent Office sections"]').waitFor({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Chat', exact: true }).click();
    const composer = page.getByLabel(/Mensaje para/);
    await composer.waitFor({ timeout: 30_000 });
    const chatRoot = page.locator('#office-agent-chat');
    await chatRoot.getByText(/Iniciá la misión de certificación|Sistema · delegación completada/).first().waitFor({
      timeout: 30_000,
    });
    pass('Chat del orquestador visible con el mensaje de la misión');

    // Cambiar al especialista: su chat humano NO debe contener el run.
    await page.locator('#office-agent-chat button[aria-haspopup="listbox"]').first().click();
    await page.getByRole('option', { name: /Prospecc/i }).click();
    await page.waitForTimeout(1_500);
    const specialistText = await chatRoot.innerText();
    assert.ok(
      !specialistText.includes('bruno.s4@example.test') && !specialistText.includes('data_upsert_record'),
      'el chat humano del especialista contiene el transcript del run'
    );
    pass('Chat del especialista limpio (sin mensajes operativos)');

    await page.getByRole('button', { name: 'Team', exact: true }).click();
    await page.getByText('Delegaciones', { exact: true }).first().waitFor({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Ver run' }).first().click();
    await page.getByText('Transcript del run').first().waitFor({ timeout: 20_000 });
    const panelText = await page.locator('section', { hasText: 'Delegaciones' }).first().innerText();
    assert.match(panelText, /completed|cancelled|failed|blocked|queued|running/i);
    assert.match(panelText, /@prospecting/);
    const dataLinks = await page.locator('a[href="/data"]').count();
    assert.ok(dataLinks > 0, 'no hay vínculo a Data en Office');
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    await page.screenshot({ path: `${EVIDENCE_DIR}/s4-office.png`, fullPage: false });
    evidence.ui = {
      ok: true,
      orchestratorChat: true,
      specialistChatClean: true,
      runTranscript: true,
      dataLink: true,
      screenshot: `${EVIDENCE_DIR}/s4-office.png`,
    };
    pass('Panel de Delegaciones, transcript del run y vínculo a Data');
    } catch (uiError) {
      await page.screenshot({ path: `${EVIDENCE_DIR}/s4-ui-failure.png` }).catch(() => {});
      const bodyText = await page.locator('body').innerText().catch(() => '');
      console.error('UI failure body:', bodyText.slice(0, 1_500));
      throw uiError;
    }
  } finally {
    await browser.close();
  }

  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(`${EVIDENCE_DIR}/s4-evidence.json`, JSON.stringify(evidence, null, 2));
  console.log(`\nEvidencia: ${EVIDENCE_DIR}/s4-evidence.json`);
  console.log('S4 OK');
}

main().catch((error) => {
  console.error(`\nFATAL  ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  try {
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(`${EVIDENCE_DIR}/s4-evidence-failure.json`, JSON.stringify(evidence, null, 2));
  } catch {
    // best effort
  }
  process.exit(1);
});

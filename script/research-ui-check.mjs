/**
 * Research — validación desde la interfaz real y conversación natural.
 *
 * Cubre: biblioteca de arneses en Home (EN/ES), recomendación de Research en
 * Office, y una petición explícita al orquestador ("Investigación con perfil
 * defi") que NO debe sustituirse por Marketing.
 *
 * Requiere `npm run dev`, `npm run harness:worker:reactive` e inferencia real.
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { Wallet } from 'ethers';
import { chromium } from 'playwright-core';
import { createSessionToken } from '../src/lib/sessionAuth.ts';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const results = [];
const check = async (name, fn) => {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name} — ${error?.message ?? error}`);
  }
};
const convexBase = (process.env.NEXT_PUBLIC_CONVEX_URL || '').replace(/\/$/, '');
const convexSecret = process.env.CONVEX_SERVER_SECRET || '';
async function convexQuery(path, args) {
  const res = await fetch(`${convexBase}/api/query`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, args: { ...args, serverSecret: convexSecret }, format: 'json' }),
  });
  const body = await res.json().catch(() => ({}));
  if (body.status !== 'success') throw new Error(`${path}: ${JSON.stringify(body).slice(0, 200)}`);
  return body.value;
}
const cookieOf = (res) =>
  (res.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('ad_session='))?.split(';')[0] ?? null;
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

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
const org = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Research UI ${Date.now().toString(36)}` }),
});
assert.ok(org.status === 200 || org.status === 201, `organización: ${JSON.stringify(org.body)}`);
cookie = org.cookie || cookie;
const organizationId = org.body.organization?.organizationId;
const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Research UI · sesión' }),
});
assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body)}`);
const sessionId = session.body.sessionId;

const intention = await api('/api/orchestration/intentions', cookie, {
  method: 'POST',
  body: JSON.stringify({
    sessionId,
    strategic:
      'Investigar con evidencia y comparar alternativas antes de decidir. Usar el arnés de Investigación con perfil defi.',
  }),
});
assert.equal(intention.status, 200, `intención: ${JSON.stringify(intention.body)}`);

const mission = await api('/api/orchestration/missions', cookie, {
  method: 'POST',
  body: JSON.stringify({
    action: 'create',
    sessionId,
    objective: 'Evaluar RootRouter con evidencia y comparación',
    successCriteria: ['evidencia citada'],
    authorizations: ['leer fuentes públicas'],
    restrictions: ['solo lectura'],
    authorizedBudgetTokens: 200_000,
  }),
});
assert.equal(mission.status, 200, `misión: ${JSON.stringify(mission.body)}`);

const token = createSessionToken(wallet.address.toLowerCase(), {
  organizationId,
  role: 'admin',
  authProvider: 'injected',
});
assert.ok(token, 'sin token de sesión');

await mkdir('.harness-runs', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' }]);
const page = await context.newPage();
await page.addInitScript(
  ({ key, value }) => {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* ignore */
    }
  },
  {
    key: `avril-dashboard:office-wizard:v2:${sessionId}`,
    value: JSON.stringify({ step: 3, completed: true, updatedAt: new Date().toISOString() }),
  }
);

await check('Home · biblioteca muestra Research en inglés y español', async () => {
  await page.goto(`${BASE}/home`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Harnesses' }).click();
  const panel = page.locator('#home-panel-harnesses');
  await panel.getByText('Research', { exact: true }).waitFor({ timeout: 30_000 });
  await panel.getByText('research_plan', { exact: true }).waitFor({ timeout: 15_000 });
  await page.getByRole('button', { name: 'es', exact: true }).click();
  await page.getByRole('tab', { name: 'Arneses' }).click();
  await panel.getByText('Investigación', { exact: true }).waitFor({ timeout: 15_000 });
  await panel.getByText('research_plan', { exact: true }).waitFor({ timeout: 15_000 });
  await page.screenshot({ path: '.harness-runs/research-home-library.png', fullPage: false });
});

await check('Office · recomendación incluye Investigación', async () => {
  await page.goto(`${BASE}/agents/office?sessionId=${encodeURIComponent(sessionId)}`, {
    waitUntil: 'domcontentloaded',
  });
  await page.locator('nav[aria-label="Agent Office sections"]').waitFor({ timeout: 30_000 });
  const editTeam = page.getByRole('button', { name: 'Editar equipo' });
  if (await editTeam.count()) await editTeam.first().click();
  const researchOption = page.locator('label', { hasText: 'Investigación' }).filter({ hasText: 'recomendado' });
  await researchOption.first().waitFor({ timeout: 30_000 });
});

const activated = await api('/api/orchestration/agents/native', cookie, {
  method: 'POST',
  body: JSON.stringify({ sessionId, kind: 'research' }),
});
assert.equal(activated.status, 200, `activar research: ${JSON.stringify(activated.body)}`);
await page.reload({ waitUntil: 'domcontentloaded' });
await page.locator('nav[aria-label="Agent Office sections"]').waitFor({ timeout: 30_000 });

let assistant = null;
let proposals = [];
await check('Chat del orquestador · respeta Investigación con perfil defi', async () => {
  await page
    .locator('nav[aria-label="Agent Office sections"]')
    .getByRole('button', { name: 'Team', exact: true })
    .click();
  await page.locator('#office-agent-chat').waitFor({ timeout: 30_000 });

  const selector = page.locator('#office-agent-chat button[aria-haspopup="listbox"]');
  await selector.click();
  const option = page.locator('#office-agent-chat [role="option"]', { hasText: 'Avril' }).first();
  await option.waitFor({ timeout: 15_000 });
  await option.click();

  const input = page.locator('#office-agent-chat textarea[aria-label^="Mensaje para"]');
  await input.waitFor({ timeout: 15_000 });
  const activeLabel = (await input.getAttribute('aria-label')) ?? '';
  assert.match(activeLabel, /Avril/, `agente activo inesperado: ${activeLabel}`);
  const sentAt = Date.now();
  await input.fill(
    'Confirma explícitamente que usarás el arnés Investigación con perfil defi, no Marketing, para evaluar RootRouter con evidencia y comparación de alternativas. Entrégame el plan de investigación. No persistas resultados en Avril Data.'
  );
  await input.press('Enter');

  const deadline = Date.now() + 300_000;
  let chatId = null;
  while (!chatId) {
    const resolved = await convexQuery('serverAgentChats:getAgentChatServer', {
      sessionId,
      agentKey: 'swarm-strategy',
    });
    chatId = resolved?.chatId ?? null;
    if (!chatId) {
      if (Date.now() > deadline) throw new Error('el orquestador no creó chat en 5 min');
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
  for (;;) {
    const messages = await convexQuery('serverChats:listMessagesServer', { chatId });
    const reply = [...messages]
      .reverse()
      .find((message) => message.authorType !== 'human' && Date.parse(message.createdAt) >= sentAt - 2_000);
    if (reply?.content?.trim()) {
      assistant = reply.content.trim();
      proposals = await convexQuery('serverAgentChats:listAgentToolProposalsServer', {
        chatId,
        status: 'pending',
        limit: 10,
      });
      break;
    }
    if (Date.now() > deadline) throw new Error('sin respuesta del orquestador en 5 min');
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }

  assert.match(assistant, /investig|research/i, `la respuesta no menciona Investigación: ${assistant.slice(0, 240)}`);
  assert.match(assistant, /defi/i, `la respuesta no menciona el perfil defi: ${assistant.slice(0, 240)}`);

  const assigned = proposals.filter((proposal) => proposal.tool === 'assign_activity');
  for (const proposal of assigned) {
    assert.equal(
      proposal.args?.harnessType,
      'research',
      `propuesta enviada a ${String(proposal.args?.harnessType)} en vez de research`
    );
    if (proposal.args?.input?.profile) {
      assert.equal(proposal.args.input.profile, 'defi', 'la propuesta no conserva el perfil defi');
    }
  }
  await page.screenshot({ path: '.harness-runs/research-chat-orchestrator.png', fullPage: false });
});

await browser.close();
const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (assistant) console.log(`\nRespuesta del orquestador:\n${assistant.slice(0, 700)}`);
if (proposals.length) {
  console.log(`\nPropuestas: ${proposals.map((p) => `${p.tool}:${p.args?.harnessType ?? ''}`).join(', ')}`);
}
if (failed.length) process.exit(1);

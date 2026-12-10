/**
 * C4 — recorrido real desde el navegador (sin preconfigurar equipo/colección/misión).
 *
 * Setup permitido: organización/sesión y contexto de empresa (Blueprint).
 * Todo lo operativo (activar equipo, colección, misión, aprobaciones y run) se
 * hace desde el chat con tarjetas reales.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { chromium } from 'playwright-core';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL);
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');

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

const wallet = Wallet.createRandom();
const address = wallet.address.toLowerCase();
const initialToken = createSessionToken(address, { authProvider: 'injected' });
let cookie = `ad_session=${encodeURIComponent(initialToken)}`;
let res = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `C4 TryingLab ${Date.now().toString(36)}` }),
});
if (res.cookie) cookie = res.cookie;
console.log('org', res.status, JSON.stringify(res.body).slice(0, 200));
res = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'TryingLab-Founders' }),
});
const sessionId = res.body.sessionId;
console.log('session', sessionId);
for (const [key, values] of [
  ['identity', ['Avril Systems', 'Avril Lab']],
  ['website', ['https://avril.systems']],
  ['value_proposition', ['Infraestructura y productos para la empresa agéntica; Avril Lab permite experimentar con agentes sin administrar infraestructura.']],
  ['ideal_customer', ['Desarrolladores y AI builders interesados en experimentar con agentes sin administrar infraestructura.']],
]) {
  const saved = await api('/api/orchestration/blueprint', cookie, {
    method: 'POST',
    body: JSON.stringify({ action: 'save', key, values, status: key === 'identity' ? 'confirmed' : 'researched' }),
  });
  if (saved.status !== 200) console.log('blueprint', key, saved.status, JSON.stringify(saved.body).slice(0, 160));
}

const cookieValue = decodeURIComponent(cookie.split('=').slice(1).join('='));
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
await context.addCookies([{ name: 'ad_session', value: cookieValue, domain: '127.0.0.1', path: '/' }]);
const page = await context.newPage();
page.setDefaultTimeout(10_000);
page.setDefaultNavigationTimeout(90_000);
await page.goto(`${BASE}/agents/office?sessionId=${sessionId}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2_500);
await page.getByRole('button', { name: 'Chat', exact: true }).click();
const composer = page.getByLabel(/Mensaje para/);
await composer.waitFor({ timeout: 30_000 });

// Captura de clipboard para probar copiado de tarjetas.
await page.addInitScript(() => {
  window.__copied = '';
  const original = navigator.clipboard.writeText.bind(navigator.clipboard);
  navigator.clipboard.writeText = async (value) => {
    window.__copied = value;
    return original(value);
  };
});

const message =
  'Quiero captar 100 interesados para la allowlist de Avril Lab. Empieza identificando tres prospectos nuevos reales, desarrolladores o AI builders interesados en experimentar con agentes sin administrar infraestructura. Configura lo necesario, guarda los resultados en Avril Data con fuentes públicas verificables y no contactes a nadie. Propón el presupuesto del piloto para que lo apruebe.';
await composer.fill(message);
await page.getByRole('button', { name: 'Enviar mensaje' }).click();

const log = [];
async function snapshot(label) {
  const text = await page.locator('#office-agent-chat').innerText().catch(() => '');
  log.push({ label, text: text.slice(-2_500) });
  console.log(`\n── ${label} ──\n${text.slice(-1_200)}`);
}

let teamClicked = false;
async function clickLastVisible(name) {
  const buttons = page.getByRole('button', { name, exact: true });
  const count = await buttons.count();
  for (let index = count - 1; index >= 0; index -= 1) {
    const button = buttons.nth(index);
    if ((await button.isVisible().catch(() => false)) && (await button.isEnabled().catch(() => false))) {
      await button.click();
      return true;
    }
  }
  return false;
}

let teamContinueClicked = false;
for (let step = 1; step <= 12; step += 1) {
  await page.waitForTimeout(5_000);
  await snapshot(`step ${step}`);

  // 1) Confirmar la propuesta pendiente visible (misión/colección).
  const missionBudget = page.getByLabel(/Tope de tokens a autorizar/i).last();
  if (await missionBudget.count().catch(() => 0)) {
    await missionBudget.fill('250000').catch(() => {});
    await page.waitForTimeout(1_000);
    console.log('presupuesto de misión:', await missionBudget.inputValue().catch(() => '?'));
  }
  if (await clickLastVisible('Confirmar')) {
    console.log('click confirmar propuesta');
    await page.waitForTimeout(4_000);
    continue;
  }
  // 2) Activar el equipo recomendado (una sola vez).
  if (!teamClicked && (await page.getByRole('button', { name: 'Activar y continuar' }).count())) {
    const prospecting = page.locator('label', { hasText: /Prospect|Prospecc/i }).locator('input[type=checkbox]');
    if (await prospecting.count()) await prospecting.first().check();
    await page.waitForTimeout(800);
    if (await clickLastVisible('Activar y continuar')) {
      console.log('click activar equipo');
      teamClicked = true;
      await page.waitForTimeout(4_000);
      continue;
    }
    console.log('equipo: botón aún deshabilitado');
    continue;
  }
  // 3) Si el equipo ya está activo, continuar una sola vez.
  if (!teamContinueClicked && (await page.getByRole('button', { name: 'Continuar con intenciones y plan' }).count())) {
    if (await clickLastVisible('Continuar con intenciones y plan')) {
      console.log('click continuar equipo');
      teamContinueClicked = true;
      await page.waitForTimeout(4_000);
      continue;
    }
  }
  const currentDelegations = await convex.query(anyApi.agentDelegations.listAgentDelegationsServer, {
    serverSecret: SECRET,
    sessionId,
    limit: 5,
  }).catch(() => []);
  if (currentDelegations.length > 0) {
    console.log('delegación real detectada; salgo del loop');
    break;
  }
  console.log('sin acciones nuevas; espero');
}

const delegations = await convex.query(anyApi.agentDelegations.listAgentDelegationsServer, {
  serverSecret: SECRET,
  sessionId,
  limit: 20,
});
console.log('delegations', JSON.stringify(delegations.map((d) => ({ id: d._id, status: d.status, child: d.childAgentKey, objective: d.objective })), null, 2));
mkdirSync('.harness-runs', { recursive: true });
await page.screenshot({ path: '.harness-runs/c4-ui-driver.png', fullPage: false });
writeFileSync('.harness-runs/c4-ui-driver.json', JSON.stringify({ sessionId, log, delegations }, null, 2));
await browser.close();
console.log('done');

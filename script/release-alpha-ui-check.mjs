/**
 * Release Alpha — verificación visual/E2E mínima con datos de prueba.
 *
 * Crea una sesión nueva (sin inferencia), recorre Office → Team → Tasks → Data
 * → Runs y captura evidencia. No ejecuta actividades ni llama a proveedores.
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
  body: JSON.stringify({ name: `Release UI ${Date.now().toString(36)}` }),
});
assert.ok(org.status === 200 || org.status === 201, `organización: ${JSON.stringify(org.body)}`);
cookie = org.cookie || cookie;
const organizationId = org.body.organization?.organizationId;
assert.ok(organizationId, 'falta organizationId');
const session = await api('/api/orchestration/sessions/create', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Release Alpha · UI' }),
});
assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body)}`);
const sessionId = session.body.sessionId;
for (const kind of ['marketing', 'prospecting']) {
  const activated = await api('/api/orchestration/agents/native', cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId, kind }),
  });
  assert.equal(activated.status, 200, `activar ${kind}: ${JSON.stringify(activated.body)}`);
}
const token = createSessionToken(wallet.address.toLowerCase(), {
  organizationId,
  role: 'admin',
  authProvider: 'injected',
});
assert.ok(token, 'sin token de sesión');

await mkdir('.harness-runs', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([
  { name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' },
]);
const page = await context.newPage();
await page.goto(`${BASE}/agents/office?sessionId=${encodeURIComponent(sessionId)}`, {
  waitUntil: 'domcontentloaded',
});
await page.locator('nav[aria-label="Agent Office sections"]').waitFor({ timeout: 30_000 });

await check('Office muestra los cinco tabs y el wizard', async () => {
  await page.getByText('Release Alpha · UI').first().waitFor({ timeout: 30_000 });
  const nav = page.locator('nav[aria-label="Agent Office sections"]');
  for (const label of ['Office', 'Team', 'Tasks', 'Data', 'Runs']) {
    assert.equal(await nav.getByRole('button', { name: label, exact: true }).count(), 1, `falta tab ${label}`);
  }
  await page.getByText(/Paso 1 de 4/).waitFor({ timeout: 15_000 });
  await page.screenshot({ path: '.harness-runs/release-alpha-office.png', fullPage: false });
});

await check('Team abre organigrama y chat lateral', async () => {
  await page.locator('nav[aria-label="Agent Office sections"]').getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('#office-agent-chat').waitFor({ timeout: 30_000 });
  await page.getByText(/Chat con/).first().waitFor({ timeout: 15_000 });
  await page.getByText('Marketing').first().waitFor({ timeout: 30_000 });
  await page.screenshot({ path: '.harness-runs/release-alpha-team.png', fullPage: false });
});

await check('Tasks abre el tablero independiente', async () => {
  await page.locator('nav[aria-label="Agent Office sections"]').getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.getByText('Tablero de la sesión').waitFor({ timeout: 30_000 });
});

await check('Data abre las colecciones del workspace', async () => {
  await page.locator('nav[aria-label="Agent Office sections"]').getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByText('Colecciones').first().waitFor({ timeout: 30_000 });
});

await check('Runs abre el historial de la sesión', async () => {
  await page.locator('nav[aria-label="Agent Office sections"]').getByRole('button', { name: 'Runs', exact: true }).click();
  await page.getByText('Runs de la sesión').waitFor({ timeout: 30_000 });
  await page.getByText('Cargando runs…').waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => {});
  await page.screenshot({ path: '.harness-runs/release-alpha-runs.png', fullPage: false });
});

await check('Team se mantiene usable en pantalla estrecha sin scroll horizontal', async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('nav[aria-label="Agent Office sections"]').getByRole('button', { name: 'Team', exact: true }).click();
  await page.locator('#office-agent-chat').waitFor({ timeout: 30_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 1, `scroll horizontal de ${overflow}px`);
  await page.screenshot({ path: '.harness-runs/release-alpha-narrow.png', fullPage: false });
});

await browser.close();
const failed = results.filter((row) => !row.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) process.exit(1);

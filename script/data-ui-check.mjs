/**
 * P1 — verificación de la página /data con Chrome real.
 * Crea un workspace/plantilla por API y opera la UI (alta de registro).
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { chromium } from 'playwright-core';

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

const wallet = Wallet.createRandom();
const address = wallet.address.toLowerCase();
const { message } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
const signature = await wallet.signMessage(message);
let res = await fetch(`${BASE}/api/auth/session`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ message, signature, authProvider: 'injected' }),
});
const cookie = cookieOf(res);
assert.ok(cookie, 'sin cookie de sesión');
res = await api('/api/organizations', cookie, {
  method: 'POST',
  body: JSON.stringify({ name: `Data UI ${Date.now().toString(36)}` }),
});
const activeCookie = res.cookie || cookie;
res = await api('/api/data/collections', activeCookie, {
  method: 'POST',
  body: JSON.stringify({ action: 'seed', bundle: 'waitlist' }),
});
assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 200));

const seedEmail = `seed-${Date.now().toString(36)}@acme.test`;
res = await api('/api/data/records', activeCookie, {
  method: 'POST',
  body: JSON.stringify({
    action: 'upsert',
    collection: 'waitlist_signups',
    values: { email: seedEmail, name: 'Seed UI', status: 'confirmed' },
    mode: 'create',
  }),
});
assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 200));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([
    {
      name: 'ad_session',
      value: activeCookie.split('=')[1],
      domain: '127.0.0.1',
      path: '/',
    },
  ]);
  const page = await context.newPage();
  await page.goto(`${BASE}/data`, { waitUntil: 'domcontentloaded' });
  await page.getByText('Colecciones', { exact: true }).first().waitFor({ timeout: 15000 });
  await page.getByText('Waitlist', { exact: true }).first().waitFor({ timeout: 15000 });
  await page.getByText(seedEmail).first().waitFor({ timeout: 15000 });
  const backToOffice = page.getByRole('link', { name: 'Volver a Office' });
  await backToOffice.waitFor({ timeout: 10000 });
  assert.equal(await backToOffice.getAttribute('href'), '/agents/office');
  console.log('PASS  /data lista la colección y el registro, y tiene back a Office');

  await page.getByRole('button', { name: 'Registro' }).first().click();
  await page.getByText('Nuevo registro en Waitlist').waitFor({ timeout: 10000 });
  const modal = page.locator('div.fixed.inset-0').last();
  const uiEmail = `ui-${Date.now().toString(36)}@acme.test`;
  await modal.locator('input[type="email"]').fill(uiEmail);
  await modal.locator('input[type="text"]').first().fill('UI Check');
  const selects = modal.locator('select');
  const selectCount = await selects.count();
  if (selectCount >= 3) await selects.nth(2).selectOption('confirmed');
  await modal.getByRole('button', { name: 'Crear registro' }).click();
  await page.getByText('Registro creado.').waitFor({ timeout: 15000 });
  await page.getByText(uiEmail).first().waitFor({ timeout: 15000 });
  console.log('PASS  alta de registro desde /data');

  await page.screenshot({ path: '.harness-runs/data-ui.png', fullPage: true });
  console.log('PASS  screenshot .harness-runs/data-ui.png');
} finally {
  await browser.close();
}

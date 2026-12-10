/**
 * C4 — prueba real de UI del botón Copiar con una tarjeta generativa.
 * Intercepta el historial (no llama al modelo) y verifica que el portapapeles
 * incluye el texto del mensaje + los campos visibles de la tarjeta.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SESSION = 'm97277rgqhezjj37a16w7rr6gd8k1m0c';
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
const token = createSessionToken('0xd0563bba8e42b6ab0ecdfc1f0ea1486c5c28ba3b', {
  organizationId: 'md74cex8bajvg36mj1att3hr218bd7tr',
  role: 'admin',
  authProvider: 'injected',
});
const now = new Date().toISOString();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' }]);
await context.route('**/api/orchestration/agent-chat**', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      chatId: 'chat_test',
      messages: [
        {
          _id: 'm1',
          authorType: 'agent',
          authorId: 'swarm-strategy',
          content: 'Resumen del run',
          createdAt: now,
          meta: {
            confidence: 'high',
            sources: [],
            tools: [],
            unknowns: [],
            generatedAt: now,
            genui: {
              v: 1,
              blocks: [
                {
                  id: 'resumen',
                  type: 'info_card',
                  props: {
                    title: 'Allowlist Avril Lab',
                    fields: [{ label: 'Prospectos', value: '3', status: 'verificado' }],
                    footer: 'Sin contacto externo',
                  },
                },
              ],
            },
          },
        },
      ],
      toolCalls: [],
      proposals: [],
    }),
  })
);
const page = await context.newPage();
await page.addInitScript(() => {
  window.__copied = '';
  try {
    const clipboard = navigator.clipboard;
    if (clipboard?.writeText) {
      const original = clipboard.writeText.bind(clipboard);
      clipboard.writeText = async (value) => {
        window.__copied = value;
        return original(value);
      };
    }
  } catch {
    // El test fallará si el portapapeles no está disponible.
  }
});
await page.goto(`${BASE}/agents/office?sessionId=${SESSION}`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2_000);
await page.locator('nav[aria-label="Agent Office sections"]').waitFor({ timeout: 30_000 });
await page.getByRole('button', { name: 'Team', exact: true }).click();
const chatButton = page.getByRole('button', { name: 'Chat', exact: true });
if (await chatButton.count()) await chatButton.click();
await page.getByText('Allowlist Avril Lab').first().waitFor({ timeout: 30_000 });
await page.getByRole('button', { name: 'Copiar' }).last().click({ force: true });
await page.waitForTimeout(500);
const copied = await page.evaluate(() => window.__copied);
assert.match(copied, /Resumen del run/);
assert.match(copied, /Allowlist Avril Lab/);
assert.match(copied, /Prospectos/);
assert.match(copied, /verificado/);
assert.match(copied, /Sin contacto externo/);
console.log('PASS  Copiar incluye mensaje + tarjeta generativa');
await browser.close();

/**
 * F05.2 · Pruebas reales de interacción del chat (Chrome + Playwright).
 *
 * No llama al modelo: intercepta `/api/chat/respond` y
 * `/api/orchestration/agent-chat` para probar el comportamiento de la UI
 * (altura, textarea, teclado, scroll, borradores, errores y propuestas).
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

const now = Date.now();
const history = Array.from({ length: 30 }, (_, index) => ({
  _id: `m${index}`,
  authorType: index % 2 === 0 ? 'human' : 'agent',
  authorId: index % 2 === 0 ? 'user' : 'swarm-strategy',
  content: `Mensaje histórico ${index + 1} con algo de texto para ocupar espacio.`,
  createdAt: new Date(now - (30 - index) * 60_000).toISOString(),
}));

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' }]);

let respondMode = 'ok';
await context.route('**/api/orchestration/agent-chat**', (route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, chatId: 'chat_test', messages: history, toolCalls: [], proposals: [] }),
  })
);
await context.route('**/api/chat/respond', (route) => {
  if (respondMode === 'fail') {
    return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false }) });
  }
  if (respondMode === 'slow') {
    return new Promise((resolve) => setTimeout(() => resolve(route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, chatId: 'chat_test' }) })), 8000));
  }
  if (respondMode === 'proposal') {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        chatId: 'chat_test',
        requiresConfirmation: true,
        proposal: { id: 'prop_1', tool: 'assign_activity', arguments: {}, summary: 'Asignar auditoría', expiresAt: Date.now() + 60000 },
      }),
    });
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, chatId: 'chat_test', toolCalls: [] }),
  });
});

const page = await context.newPage();
await page.goto(`${BASE}/agents/office?sessionId=${SESSION}`, { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Team', exact: true }).click();
const composer = page.getByLabel(/Mensaje para/);
await composer.waitFor({ timeout: 30_000 });

const boxOf = async (selector) => page.locator(selector).first().boundingBox();

const scrollInfo = () =>
  page.evaluate(() => {
    const root = document.querySelector('#office-agent-chat');
    if (!root) return null;
    const el = Array.from(root.querySelectorAll('*')).find((node) => {
      const style = getComputedStyle(node);
      return (style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight;
    });
    if (!el) return null;
    return {
      distance: el.scrollHeight - el.scrollTop - el.clientHeight,
      height: el.clientHeight,
      scrollHeight: el.scrollHeight,
    };
  });

const scrollToTop = () =>
  page.evaluate(() => {
    const root = document.querySelector('#office-agent-chat');
    if (!root) return false;
    const el = Array.from(root.querySelectorAll('*')).find((node) => {
      const style = getComputedStyle(node);
      return (style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight;
    });
    if (!el) return false;
    el.scrollTop = 0;
    el.dispatchEvent(new Event('scroll', { bubbles: true }));
    return true;
  });


await check('El compositor es visible y está dentro del viewport', async () => {
  const box = await boxOf('textarea');
  const viewport = page.viewportSize();
  assert.ok(box && viewport);
  assert.ok(box.y + box.height <= viewport.height, `composer y=${box.y} h=${box.height}`);
});

await check('Al abrir, la conversación queda al final', async () => {
  await page.getByText('Mensaje histórico 30').first().waitFor({ timeout: 10_000 });
  await page.waitForTimeout(1700);
  const info = await scrollInfo();
  assert.ok(info, 'no hay zona de scroll');
  assert.ok(info.distance < 80, `distancia al final: ${info.distance}`);
});

await check('5000 caracteres: escribe, crece y no rompe el layout', async () => {
  const long = 'palabra '.repeat(625);
  await composer.fill(long);
  const height = await composer.evaluate((el) => el.clientHeight);
  assert.ok(height > 60, `altura ${height}`);
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  assert.ok(overflowX, 'hay desbordamiento horizontal');
});

await check('El textarea se reduce al borrar', async () => {
  const tall = await composer.evaluate((el) => el.clientHeight);
  await composer.fill('hola');
  const short = await composer.evaluate((el) => el.clientHeight);
  assert.ok(short < tall, `${short} vs ${tall}`);
});

await check('Shift+Enter inserta salto de línea y no envía', async () => {
  await composer.fill('linea1');
  await composer.press('Shift+Enter');
  await composer.type('linea2');
  const value = await composer.inputValue();
  assert.ok(value.includes('\n'), JSON.stringify(value));
  const sent = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#office-agent-chat .chat-markdown')).some((el) => el.textContent?.includes('linea1'))
  );
  assert.equal(sent, false, 'Shift+Enter no debe enviar');
});

await check('Enter envía y limpia el compositor', async () => {
  await composer.fill('Mensaje de prueba UI');
  await composer.press('Enter');
  await page.getByText('Mensaje de prueba UI').first().waitFor({ timeout: 10_000 });
  assert.equal(await composer.inputValue(), '');
});

await check('El compositor sigue visible tras varios mensajes', async () => {
  for (let index = 0; index < 3; index += 1) {
    await composer.fill(`Mensaje extra ${index}`);
    await composer.press('Enter');
    await page.waitForTimeout(300);
  }
  const box = await boxOf('textarea');
  const viewport = page.viewportSize();
  assert.ok(box && viewport && box.y + box.height <= viewport.height);
});

await check('Al subir aparece el botón de volver al final y funciona', async () => {
  assert.ok(await scrollToTop(), 'no se pudo subir el scroll');
  const button = page.getByRole('button', { name: 'Ir al último mensaje' });
  await button.waitFor({ timeout: 5000 });
  await button.click();
  await page.waitForTimeout(600);
  await page.waitForTimeout(700);
  const after = await scrollInfo();
  assert.ok(!after || after.distance < 120, `distancia tras volver: ${after?.distance}`);
});

await check('Error de envío conserva el texto y avisa', async () => {
  respondMode = 'fail';
  await composer.fill('No perder esto');
  await composer.press('Enter');
  await page.waitForTimeout(800);
  assert.equal(await composer.inputValue(), 'No perder esto');
  assert.ok(await page.getByRole('alert').isVisible());
  respondMode = 'ok';
});

await check('Propuesta pendiente visible y con acciones', async () => {
  respondMode = 'proposal';
  await composer.fill('Necesito una acción');
  await composer.press('Enter');
  await page.getByText('Acción pendiente de confirmación').waitFor({ timeout: 10_000 });
  assert.ok(await page.getByRole('button', { name: 'Confirmar' }).isVisible());
  assert.ok(await page.getByRole('button', { name: 'Cancelar' }).isVisible());
  respondMode = 'ok';
});


await check('Emoji se inserta en el compositor', async () => {
  await composer.fill('');
  await page.getByRole('button', { name: 'Insertar emoji' }).click();
  await page.getByRole('button', { name: 'Insertar 👍' }).click();
  assert.ok((await composer.inputValue()).includes('👍'));
  await composer.fill('');
});

await check('Mención de agente se inserta como texto', async () => {
  await page.getByRole('button', { name: 'Mencionar agente' }).click();
  await page.getByRole('button', { name: /Marketing/ }).last().click();
  assert.ok((await composer.inputValue()).includes('@Marketing'));
  await composer.fill('');
});

await check('Adjuntar archivo de texto lo incorpora al mensaje', async () => {
  await page.locator('input[type=file]').setInputFiles({
    name: 'notas.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('contenido del archivo'),
  });
  await page.getByText('notas.txt').waitFor({ timeout: 5000 });
  await composer.fill('mira el archivo');
  await page.getByRole('button', { name: 'Enviar mensaje' }).click();
  await page.getByText(/\[Archivo: notas\.txt\]/).first().waitFor({ timeout: 10_000 });
});

await check('Las imágenes avisan que falta soporte multimodal', async () => {
  await page.locator('input[type=file]').setInputFiles({
    name: 'foto.png',
    mimeType: 'image/png',
    buffer: Buffer.from('89504e470d0a1a0a', 'hex'),
  });
  await page.getByText('foto.png').waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Enviar mensaje' }).click();
  await page.getByText(/soporte multimodal/).waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Quitar foto.png' }).click();
});

await check('Se puede dejar de esperar sin presentarlo como cancelar al agente', async () => {
  respondMode = 'slow';
  await composer.fill('respuesta lenta');
  await page.getByRole('button', { name: 'Enviar mensaje' }).click();
  await page.getByText('Esperando respuesta…').first().waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Dejar de esperar la respuesta' }).click();
  await page.getByText(/Dejaste de esperar/).waitFor({ timeout: 5000 });
  respondMode = 'ok';
});

await check('El borrador sobrevive al cambiar de agente y no se mezcla', async () => {
  await composer.fill('Borrador de orquestador');
  const chatPanel = page.locator('#office-agent-chat');
  await chatPanel.getByRole('button', { name: /Avril/ }).first().click();
  await chatPanel.getByRole('option', { name: /Marketing/ }).click();
  await page.waitForTimeout(400);
  assert.equal(await composer.inputValue(), '', 'Marketing no debe heredar el borrador');
  await composer.fill('Borrador de marketing');
  await chatPanel.getByRole('button', { name: /Marketing/ }).first().click();
  await chatPanel.getByRole('option', { name: /Avril/ }).click();
  await page.waitForTimeout(400);
  assert.equal(await composer.inputValue(), 'Borrador de orquestador');
});

await check('Los borradores están aislados por workspace', async () => {
  const keys = await page.evaluate(() => Object.keys(window.localStorage).filter((key) => key.includes('chat-draft')));
  assert.ok(keys.length > 0);
  assert.ok(keys.every((key) => key.includes(':md74cex8bajvg36mj1att3hr218bd7tr:')), keys.join(','));
});

await browser.close();

const failures = results.filter((item) => !item.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);

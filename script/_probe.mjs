import { chromium } from 'playwright-core';
process.loadEnvFile?.('.env.local');
const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
const token = createSessionToken('0xd0563bba8e42b6ab0ecdfc1f0ea1486c5c28ba3b', { organizationId: 'md74cex8bajvg36mj1att3hr218bd7tr', role: 'admin', authProvider: 'injected' });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' }]);
await context.route('**/api/orchestration/agent-chat**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, chatId: 'c', messages: Array.from({length:30},(_,i)=>({_id:'m'+i, authorType: i%2?'agent':'human', authorId:'x', content:'Msg '+i, createdAt:new Date().toISOString()})), toolCalls: [], proposals: [] }) }));
const page = await context.newPage();
await page.goto('http://127.0.0.1:3000/agents/office?sessionId=m97277rgqhezjj37a16w7rr6gd8k1m0c', { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Chat', exact: true }).click();
await page.waitForTimeout(1500);
console.log(await page.evaluate(() => {
  const root = document.querySelector('#office-agent-chat');
  return Array.from(root?.querySelectorAll('*') ?? []).filter((el) => {
    const ov = getComputedStyle(el).overflowY;
    return ov === 'auto' || ov === 'scroll';
  }).map((el) => `${el.tagName}.${el.className?.toString().slice(0,80)} | h=${el.clientHeight} sh=${el.scrollHeight}`).join('\n') || 'none';
}));
await browser.close();

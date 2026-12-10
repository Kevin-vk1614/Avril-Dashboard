/**
 * Generative UI (v1) · verificación real de la UI del Office Chat.
 *
 * No llama al modelo ni a Convex: intercepta `/api/orchestration/sessions`,
 * `/api/orchestration/session`, `/api/orchestration/agent-chat` y
 * `/api/chat/respond`, y comprueba que los componentes se renderizan, que el
 * banner viejo no se duplica y que "Confirmar" envía el proposalId real.
 *
 * Uso: node script/genui-ui-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SESSION = 'ses_genui_local';
const ORG = 'org_genui_local';
const AGENT_KEY = 'swarm-strategy';

const { createSessionToken } = await import('../src/lib/sessionAuth.ts');
const token = createSessionToken('0xd0563bba8e42b6ab0ecdfc1f0ea1486c5c28ba3b', {
  organizationId: ORG,
  role: 'operator',
  authProvider: 'injected',
});

const now = new Date().toISOString();
const session = {
  _id: SESSION,
  organizationId: ORG,
  companyName: 'Avril Robotics',
  chatTitle: 'Avril Robotics',
  status: 'active',
  purpose: 'Conseguir 100 personas en la waitlist',
  orchestratorAgentKey: AGENT_KEY,
  createdAt: now,
  updatedAt: now,
};
const agents = [
  { _id: 'agent_orchestrator', agentKey: AGENT_KEY, name: 'Avril', role: 'orchestrator', status: 'idle' },
  { _id: 'agent_marketing', agentKey: 'marketing', name: 'Marketing', role: 'marketing', status: 'idle' },
];

const genui = {
  v: 1,
  blocks: [
    {
      id: 'ficha',
      type: 'info_card',
      props: {
        title: 'Avril · ficha',
        fields: [
          { label: 'Mercado', value: 'México' },
          { label: 'Canal', value: 'Landing' },
        ],
      },
    },
    {
      id: 'metricas',
      type: 'metric_grid',
      props: {
        title: 'Waitlist · Avril',
        columns: 3,
        items: [
          { label: 'Altas', value: 62, delta: '+18', tone: 'success' },
          { label: 'Objetivo', value: 100 },
          { label: 'Conversión', value: 31, unit: '%', tone: 'warning' },
        ],
      },
    },
    {
      id: 'canales',
      type: 'table',
      props: {
        title: 'Canales',
        columns: [
          { key: 'canal', label: 'Canal' },
          { key: 'altas', label: 'Altas', align: 'right', format: 'number' },
          { key: 'estado', label: 'Estado', format: 'status' },
        ],
        rows: [
          { canal: 'LinkedIn', altas: 24, estado: 'activo' },
          { canal: 'Newsletter', altas: 38, estado: 'activo' },
        ],
      },
    },
    {
      id: 'evolucion',
      type: 'chart',
      props: {
        title: 'Altas por semana',
        kind: 'line',
        labels: ['S1', 'S2', 'S3', 'S4'],
        series: [{ label: 'Altas', values: [8, 14, 18, 22], tone: 'info' }],
      },
    },
    {
      id: 'pasos',
      type: 'steps',
      props: {
        title: 'Siguiente paso',
        items: [
          { label: 'Auditar la landing', status: 'active' },
          { label: 'Corregir el CTA', status: 'pending' },
        ],
      },
    },
  ],
};

const approvalBlock = {
  id: 'approval',
  type: 'approval',
  props: {
    proposalId: 'prop_genui_1',
    tool: 'assign_activity',
    title: 'Asignar una actividad',
    summary: 'Auditar la landing de Avril y devolver hallazgos.',
    expiresAt: Date.now() + 600_000,
    destructive: false,
  },
};
const teamPickerBlock = {
  id: 'equipo',
  type: 'team_picker',
  props: {
    title: 'Equipo recomendado',
    subtitle: 'Elige los arneses que quieres activar.',
    options: [
      { key: 'marketing', name: 'Marketing', reason: 'Mensaje y campañas', recommended: true },
      { key: 'prospecting', name: 'Prospección', reason: 'Primeras oportunidades', recommended: true },
    ],
  },
};

let proposalPending = true;
let confirmBody = null;
let activationBody = null;
let continuationBody = null;
let agentChatRequests = 0;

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

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
await context.addCookies([{ name: 'ad_session', value: token, domain: '127.0.0.1', path: '/' }]);

await context.route('**/api/orchestration/session**', async (route) => {
  const pathname = new URL(route.request().url()).pathname;
  if (pathname.endsWith('/sessions')) {
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, sessions: [{ ...session, agentCount: agents.length }] }),
    });
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, session, agents, events: [] }),
  });
});

await context.route('**/api/orchestration/agents/native', async (route) => {
  activationBody = route.request().postDataJSON();
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ ok: true, agentKey: activationBody?.kind ?? 'prospecting', created: true }),
  });
});

await context.route('**/api/orchestration/agent-chat**', (route) => {
  agentChatRequests += 1;
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      chatId: 'chat_genui_local',
      agent: { agentKey: AGENT_KEY, name: 'Avril', role: 'orchestrator' },
      messages: [
        {
          _id: 'msg_genui_local',
          authorType: 'agent',
          authorId: AGENT_KEY,
          content:
            'Aquí tienes el estado de la waitlist. La landing es el siguiente cuello de botella y la auditoría ya está lista para aprobar.',
          createdAt: now,
          meta: {
            confidence: 'high',
            sources: ['Convex · harnessActivities'],
            tools: [],
            unknowns: [],
            generatedAt: now,
            genui: { v: 1, blocks: [...genui.blocks, approvalBlock] },
          },
        },
        {
          _id: 'msg_team_picker',
          authorType: 'agent',
          authorId: AGENT_KEY,
          content: 'Puedes constituir el equipo desde aquí.',
          createdAt: now,
          meta: {
            confidence: 'high',
            sources: [],
            tools: [],
            unknowns: [],
            generatedAt: now,
            genui: { v: 1, blocks: [teamPickerBlock] },
          },
        },
      ],
      toolCalls: [],
      proposals: proposalPending
        ? [
            {
              _id: 'prop_genui_1',
              tool: 'assign_activity',
              args: {},
              summary: 'Auditar la landing de Avril y devolver hallazgos.',
              status: 'pending',
              createdAt: now,
              expiresAt: Date.now() + 600_000,
            },
          ]
        : [],
    }),
  });
});

await context.route('**/api/chat/respond', async (route) => {
  const body = route.request().postDataJSON();
  if (typeof body?.message === 'string' && body.message.startsWith('Equipo activo:')) continuationBody = body;
  if (body?.confirmProposalId) {
    confirmBody = body;
    proposalPending = false;
  }
  return route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      ok: true,
      mode: 'agent',
      chatId: 'chat_genui_local',
      proposalId: body?.confirmProposalId ?? null,
      proposalStatus: body?.confirmProposalId ? 'executed' : undefined,
      reply: 'ok',
    }),
  });
});

const page = await context.newPage();
await page.goto(`${BASE}/agents/office?sessionId=${SESSION}`, { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: 'Team', exact: true }).click();
const chatButton = page.getByRole('button', { name: 'Chat', exact: true });
if (await chatButton.count()) await chatButton.click();
await page.locator('#office-agent-chat').waitFor({ timeout: 30_000 });
await page.locator('[data-genui="1"]').first().waitFor({ timeout: 30_000 });

const genuiRoot = page.locator('[data-genui="1"]').first();

await check('El texto y los componentes conviven en el mismo mensaje', async () => {
  await page.getByText('Aquí tienes el estado de la waitlist').waitFor({ timeout: 10_000 });
  assert.ok((await page.locator('[data-genui="1"]').count()) >= 1, 'debe haber un contenedor generativo');
});

await check('El poll de la sesión no reinicia el hilo', async () => {
  const before = agentChatRequests;
  await page.waitForTimeout(5_200);
  const requests = agentChatRequests - before;
  assert.ok(requests <= 2, `peticiones a agent-chat en 5.2 s: ${requests} (el hilo se está reiniciando)`);
});

await check('info_card renderiza sus campos', async () => {
  await genuiRoot.getByText('Avril · ficha').waitFor();
  await genuiRoot.getByText('México').waitFor();
});

await check('metric_grid renderiza métricas y delta', async () => {
  await genuiRoot.getByText('Waitlist · Avril').waitFor();
  await genuiRoot.getByText('62', { exact: true }).waitFor();
  await genuiRoot.getByText('+18').waitFor();
});

await check('table renderiza columnas, filas y estado', async () => {
  await genuiRoot.getByRole('table').waitFor();
  await genuiRoot.getByRole('columnheader', { name: 'Canal' }).waitFor();
  await genuiRoot.getByText('LinkedIn').waitFor();
  await genuiRoot.getByText('38', { exact: true }).waitFor();
  await genuiRoot.getByText('activo').first().waitFor();
});

await check('chart renderiza SVG y leyenda', async () => {
  assert.ok((await genuiRoot.locator('svg').count()) >= 1, 'falta el SVG de la gráfica');
  await genuiRoot.getByText('Altas por semana').waitFor();
});

await check('steps renderiza la secuencia', async () => {
  await genuiRoot.getByText('Auditar la landing', { exact: true }).waitFor();
  await genuiRoot.getByText('Corregir el CTA', { exact: true }).waitFor();
});

await check('La aprobación se muestra dentro del mensaje, sin duplicar el banner viejo', async () => {
  await genuiRoot.getByText('Asignar una actividad').waitFor();
  assert.equal(await page.getByText('Acción pendiente de confirmación').count(), 0, 'el banner viejo no debe duplicarse');
});

await mkdir('.harness-runs', { recursive: true });
// El chat se refresca cada 4 s y vive en un panel con scroll propio. Para el
// artefacto visual clonamos la burbuja en un overlay estático (sin hooks).
const snapshotReady = await page.evaluate(() => {
  const root = document.querySelector('[data-genui="1"]');
  const bubble = root?.parentElement;
  if (!bubble) return false;
  const host = document.createElement('div');
  host.id = 'genui-snapshot';
  host.style.cssText =
    'position:absolute;top:0;left:0;z-index:2147483647;width:700px;padding:16px;background:#070b10;';
  host.appendChild(bubble.cloneNode(true));
  document.body.appendChild(host);
  return true;
});
if (snapshotReady) {
  try {
    await page.locator('#genui-snapshot').screenshot({ path: '.harness-runs/genui-blocks.png' });
  } catch {
    await page.screenshot({ path: '.harness-runs/genui-blocks.png', fullPage: false });
  }
  await page.evaluate(() => document.getElementById('genui-snapshot')?.remove());
}

await check('Confirmar envía el proposalId real y la tarjeta queda resuelta', async () => {
  const confirm = genuiRoot.getByRole('button', { name: 'Confirmar' });
  await confirm.waitFor();
  assert.equal(await confirm.isEnabled(), true, 'Confirmar debe estar habilitado');
  await confirm.click();
  for (let index = 0; index < 60 && !confirmBody; index += 1) {
    await page.waitForTimeout(100);
  }
  assert.ok(confirmBody, 'no se envió la confirmación');
  assert.equal(confirmBody.confirmProposalId, 'prop_genui_1');
  await genuiRoot.getByText('Resuelta o sin acciones pendientes').waitFor({ timeout: 10_000 });
});

await check('team_picker activa por el endpoint de Team y continúa a intenciones/plan', async () => {
  const picker = page.locator('[data-genui="1"]').nth(1);
  await picker.getByText('Equipo recomendado').waitFor();
  const boxes = picker.getByRole('checkbox');
  assert.equal(await boxes.nth(0).isDisabled(), true, 'marketing ya está activo');
  await boxes.nth(1).check();
  await picker.getByRole('button', { name: 'Activar y continuar' }).click();
  for (let index = 0; index < 60 && !continuationBody; index += 1) await page.waitForTimeout(100);
  assert.equal(activationBody?.kind, 'prospecting');
  assert.match(String(continuationBody?.message ?? ''), /Equipo activo: prospecting/);
  assert.match(String(continuationBody?.message ?? ''), /plan de trabajo/);
});

await mkdir('.harness-runs', { recursive: true });
await page.screenshot({ path: '.harness-runs/genui-office-chat.png', fullPage: false });
await browser.close();

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) process.exitCode = 1;

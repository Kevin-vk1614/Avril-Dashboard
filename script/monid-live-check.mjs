/**
 * M4 — Certificación live de Monid.
 *
 * Sin `MONID_API_KEY` no llama a nada: imprime BLOCKED y sale con código 2.
 * Con clave, recorre el camino real del worker:
 * registro → asignación → discover → inspect (precio 0) → run acotado,
 * rechazo de endpoint de pago y revocación de la asignación.
 *
 * Variables:
 *   MONID_API_KEY     obligatoria para ejecutar (solo servidor/worker).
 *   MONID_RUN_INPUT   JSON del input del endpoint (default: búsqueda social acotada).
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE_ID = process.env.SWARMY_WORKSPACE_ID || '';
const KEY = process.env.MONID_API_KEY || '';

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};
const blocked = (name, detail = '') => {
  console.log(`BLOCKED  ${name}${detail ? ` — ${detail}` : ''}`);
};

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
    headers: { ...(cookie ? { cookie } : {}), ...(init.body ? { 'content-type': 'application/json' } : {}) },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}

async function workspace() {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Monid live ${Date.now().toString(36)}` }),
  });
  assert.equal(org.status, 200, JSON.stringify(org.body));
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: 'Monid live', purpose: 'certificación monid' }),
  });
  assert.equal(session.status, 201, JSON.stringify(session.body));
  return { wallet, cookie, organizationId: org.body.organization.organizationId, sessionId: session.body.sessionId };
}

async function activate(ctx, kind) {
  const res = await api('/api/orchestration/agents/native', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, kind }),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function enqueue(ctx, extensionId, toolId, args) {
  return await convex.mutation('extensions:enqueueExtensionInvocationServer', {
    serverSecret: SERVER_SECRET,
    actorAddress: ctx.wallet.address,
    tenantId: TENANT_ID,
    workspaceId: WORKSPACE_ID,
    organizationId: ctx.organizationId,
    sessionId: ctx.sessionId,
    agentKey: 'research',
    extensionId,
    toolId,
    args,
    harnessType: 'research',
  });
}

async function waitTerminal(activityId, timeoutMs = 120_000) {
  const started = Date.now();
  for (;;) {
    const row = await convex.query('serverOrchestration:getHarnessActivity', {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      activityId,
    });
    if (row && ['completed', 'failed', 'blocked', 'cancelled'].includes(row.status)) return row;
    if (Date.now() - started > timeoutMs) return row;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function main() {
  if (!KEY) {
    blocked(
      'M4 sin MONID_API_KEY',
      'Configura la clave solo en el servidor/worker y repite: MONID_API_KEY=... npm run monid:live'
    );
    process.exit(2);
  }

  const ctx = await workspace();
  await activate(ctx, 'research');
  pass('Workspace y sesión', ctx.sessionId);

  const reg = await api('/api/orchestration/extensions/monid', ctx.cookie, { method: 'POST' });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  const extensionId = reg.body.extensionId;
  const toggle = await api('/api/orchestration/extensions/toggle', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, agentKey: 'research', extensionId, enabled: true }),
  });
  assert.equal(toggle.status, 200, JSON.stringify(toggle.body));
  pass('Monid registrado y asignado', extensionId);

  const queries = ['tiktok videos about ai agents', 'reddit posts about ai agents', 'ai agents tooling'];
  let candidates = [];
  for (const query of queries) {
    const discovered = await enqueue(ctx, extensionId, 'discover', { query, limit: 5 });
    const discovery = await waitTerminal(discovered.activityId);
    assert.equal(discovery?.status, 'completed', `discover: ${discovery?.status} ${discovery?.error ?? ''}`);
    candidates = Array.isArray(discovery.result?.items) ? discovery.result.items : [];
    pass('discover real', `${query} → ${candidates.length} endpoints`);
    const amountOf = (price) =>
      typeof price?.amount === 'number'
        ? price.amount
        : typeof price?.amount?.value === 'number'
          ? price.amount.value
          : Number.NaN;
    if (candidates.some((row) => amountOf(row?.price) === 0)) break;
  }

  const amountOf = (price) =>
    typeof price?.amount === 'number'
      ? price.amount
      : typeof price?.amount?.value === 'number'
        ? price.amount.value
        : Number.NaN;
  const currencyOf = (price) => price?.amount?.currency ?? price?.currency ?? '';
  const free = candidates.find((row) => amountOf(row?.price) === 0 && currencyOf(row?.price) === 'USD');
  if (!free) {
    blocked('M4 sin endpoint free verificable', 'La búsqueda no devolvió un endpoint con precio 0 USD.');
    process.exit(2);
  }

  const inspected = await enqueue(ctx, extensionId, 'inspect', { provider: free.provider, endpoint: free.endpoint });
  const inspection = await waitTerminal(inspected.activityId);
  assert.equal(inspection?.status, 'completed', `inspect: ${inspection?.status} ${inspection?.error ?? ''}`);
  const price = inspection.result?.summary?.price;
  assert.equal(amountOf(price), 0);
  assert.equal(currencyOf(price), 'USD');
  pass('inspect con precio free confirmado', `${free.provider}${free.endpoint}`);

  const defaultInput = String(free.endpoint).includes('tiktok/videos')
    ? { handle: process.env.MONID_HANDLE || 'nasa' }
    : { searchTerms: ['ai agents'], maxItems: 5 };
  const runInput = process.env.MONID_RUN_INPUT
    ? JSON.parse(process.env.MONID_RUN_INPUT)
    : defaultInput;
  const run = await enqueue(ctx, extensionId, 'run', {
    provider: free.provider,
    endpoint: free.endpoint,
    input: runInput,
  });
  const executed = await waitTerminal(run.activityId, 180_000);
  assert.equal(executed?.status, 'completed', `run: ${executed?.status} ${executed?.error ?? ''}`);
  const summary = executed.result?.summary ?? {};
  assert.ok(summary.runId, 'run sin runId');
  assert.equal(summary.providerError ?? null, null, `providerError: ${summary.providerError}`);
  assert.ok((summary.resultCount ?? 0) <= 5, 'resultados por encima del tope');
  pass(
    'run free real',
    `runId ${summary.runId} · coste ${JSON.stringify(summary.billing?.actualCost ?? null)} · HTTP ${summary.httpStatus ?? 'n/a'}`
  );

  // Rechazo de endpoint de pago (si discover expone alguno).
  const paid = candidates.find((row) => (row?.price?.amount ?? 0) > 0);
  if (paid) {
    const paidRun = await enqueue(ctx, extensionId, 'run', {
      provider: paid.provider,
      endpoint: paid.endpoint,
      input: runInput,
    });
    const paidRow = await waitTerminal(paidRun.activityId, 60_000);
    assert.equal(paidRow?.status, 'blocked', `pago: ${paidRow?.status}`);
    assert.match(String(paidRow.error), /de pago/);
    pass('endpoint de pago bloqueado sin ejecutar');
  } else {
    console.log('SKIP  rechazo de pago — discover no devolvió endpoints de pago');
  }

  // Revocación.
  await api('/api/orchestration/extensions/toggle', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, agentKey: 'research', extensionId, enabled: false }),
  });
  let denied = false;
  try {
    await enqueue(ctx, extensionId, 'discover', { query: 'ai agents' });
  } catch (error) {
    denied = /extension_denied|assignment_disabled/.test(error instanceof Error ? error.message : String(error));
  }
  assert.equal(denied, true);
  pass('revocación de asignación deniega la llamada');
}

main()
  .then(() => {
    const failed = results.filter((row) => !row.ok).length;
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(failed ? 1 : 0);
  })
  .catch((error) => {
    fail('Certificación Monid', error);
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(1);
  });

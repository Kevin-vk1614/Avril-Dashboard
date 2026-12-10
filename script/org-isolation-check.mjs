/**
 * Verificación de aislamiento por organización (F4) contra el dev server:
 * dos wallets con organizaciones distintas no se ven entre sí, y una invitación
 * las une en el mismo espacio.
 *
 * Uso: node script/org-isolation-check.mjs [http://127.0.0.1:3000]
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');

const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const CONVEX_URL = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const convex = new ConvexHttpClient(CONVEX_URL);

const results = [];
const pass = (name, detail = '') => {
  results.push({ name, ok: true });
  console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
};
const fail = (name, error) => {
  results.push({ name, ok: false });
  console.log(`FAIL  ${name} — ${error?.message ?? error}`);
};

function cookieOf(res) {
  const list = res.headers.getSetCookie?.() ?? [];
  const hit = list.find((value) => value.startsWith('ad_session='));
  return hit ? hit.split(';')[0] : null;
}

async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const nonceRes = await fetch(`${BASE}/api/auth/nonce?address=${address}`);
  const { message } = await nonceRes.json();
  const signature = await wallet.signMessage(message);
  const res = await fetch(`${BASE}/api/auth/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, signature, authProvider: 'injected' }),
  });
  assert.equal(res.status, 200, 'login falló');
  const cookie = cookieOf(res);
  assert.ok(cookie, 'sin cookie de sesión');
  return { address, cookie };
}

async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body, cookie: cookieOf(res) };
}

const A = Wallet.createRandom();
const B = Wallet.createRandom();

// 1. Login y organización propia para A.
const a = await login(A);
const aOrg = await api('/api/organizations', a.cookie, {
  method: 'POST',
  body: JSON.stringify({ name: 'Acme A' }),
});
if (aOrg.status === 200 && aOrg.body?.organization?.organizationId) pass('A crea su organización', aOrg.body.organization.name);
else fail('A crea su organización', new Error(JSON.stringify(aOrg.body)));
const orgA = aOrg.body.organization.organizationId;
const aCookie = aOrg.cookie || a.cookie;

// 2. Proyecto de A: chat + sesión en su organización.
const chat = await api('/api/chat/create', aCookie, { method: 'POST', body: JSON.stringify({ title: 'Proyecto A' }) });
if (chat.status === 200 && chat.body?.chatId) pass('A crea chat en su organización');
else fail('A crea chat en su organización', new Error(JSON.stringify(chat.body)));

const sessionId = await convex.mutation(anyApi.serverOrchestration.createSessionServer, {
  serverSecret: SECRET,
  organizationId: orgA,
  chatId: chat.body.chatId,
  companyName: 'Proyecto A',
  status: 'active',
});

const aSessions = await api('/api/orchestration/sessions?limit=50', aCookie);
if (aSessions.body?.sessions?.some((row) => String(row._id) === String(sessionId))) pass('A ve su proyecto');
else fail('A ve su proyecto', new Error(`sesiones=${aSessions.body?.sessions?.length}`));

// 3. B se registra con organización propia y no ve nada de A.
const b0 = await login(B);
const bOrg = await api('/api/organizations', b0.cookie, { method: 'POST', body: JSON.stringify({ name: 'Beta B' }) });
if (bOrg.status === 200) pass('B crea su organización', bOrg.body.organization.name);
else fail('B crea su organización', new Error(JSON.stringify(bOrg.body)));
let bCookie = bOrg.cookie || b0.cookie;

const bSessions = await api('/api/orchestration/sessions?limit=50', bCookie);
if (!(bSessions.body?.sessions ?? []).some((row) => String(row._id) === String(sessionId))) {
  pass('B no ve el proyecto de A', `${bSessions.body?.sessions?.length ?? 0} sesiones`);
} else {
  fail('B no ve el proyecto de A', new Error('lo está viendo'));
}

const forbiddenDetail = await api(`/api/orchestration/session?sessionId=${sessionId}`, bCookie);
const forbiddenIntents = await api(`/api/orchestration/intentions?sessionId=${sessionId}`, bCookie);
const forbiddenChat = await api(`/api/orchestration/agent-chat?sessionId=${sessionId}&agentKey=swarm-strategy`, bCookie);
const forbiddenExt = await api(`/api/orchestration/extensions?sessionId=${sessionId}&agentKey=swarm-strategy`, bCookie);

if (forbiddenDetail.status === 403) pass('B no puede abrir el detalle de A');
else fail('B no puede abrir el detalle de A', new Error(`status ${forbiddenDetail.status}`));

if (forbiddenIntents.status === 403) pass('B no puede leer intenciones de A');
else fail('B no puede leer intenciones de A', new Error(`status ${forbiddenIntents.status}`));

if (forbiddenChat.status === 403) pass('B no puede leer el chat de A');
else fail('B no puede leer el chat de A', new Error(`status ${forbiddenChat.status}`));

if (forbiddenExt.status === 403 || forbiddenExt.status === 401) pass('B no puede listar capacidades de A');
else fail('B no puede listar capacidades de A', new Error(`status ${forbiddenExt.status}`));

// 4. A invita a B y B acepta: pasan a compartir organización.
const invite = await api('/api/organizations/invites', aCookie, {
  method: 'POST',
  body: JSON.stringify({ role: 'operator' }),
});
if (invite.status === 200 && invite.body?.token) pass('A genera invitación', invite.body.role);
else fail('A genera invitación', new Error(JSON.stringify(invite.body)));

const accepted = await api('/api/organizations/invites/accept', bCookie, {
  method: 'POST',
  body: JSON.stringify({ token: invite.body.token }),
});
if (accepted.status === 200 && accepted.body?.ok) pass('B acepta la invitación', accepted.body.role);
else fail('B acepta la invitación', new Error(JSON.stringify(accepted.body)));
bCookie = accepted.cookie || bCookie;

const bAfter = await api('/api/orchestration/sessions?limit=50', bCookie);
if ((bAfter.body?.sessions ?? []).some((row) => String(row._id) === String(sessionId))) {
  pass('B ve el proyecto compartido tras aceptar');
} else {
  fail('B ve el proyecto compartido tras aceptar', new Error('sigue sin verlo'));
}

const members = await api('/api/organizations/members', aCookie);
const hasBoth = (members.body?.members ?? []).some((m) => String(m.walletAddress).toLowerCase() === B.address.toLowerCase());
if (members.status === 200 && hasBoth) pass('La membresía de B queda registrada', `${members.body.members.length} miembros`);
else fail('La membresía de B queda registrada', new Error(JSON.stringify(members.body).slice(0, 160)));

const failures = results.filter((row) => !row.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
process.exit(failures.length === 0 ? 0 : 1);

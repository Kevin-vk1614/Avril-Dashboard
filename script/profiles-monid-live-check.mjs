/**
 * Certificación live (dev) de R3 (perfiles Custom) y M4 parcial (Monid).
 *
 * R3: nueve perfiles, versión nueva por edición, snapshot por artefacto y
 * aislamiento entre organizaciones, con el worker real.
 * M4: registro/asignación y denegaciones reales (sin clave no hay llamada).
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

async function workspace(label) {
  const wallet = Wallet.createRandom();
  let cookie = await login(wallet);
  const org = await api('/api/organizations', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Profiles ${label} ${Date.now().toString(36)}` }),
  });
  assert.equal(org.status, 200, `workspace: ${JSON.stringify(org.body)}`);
  cookie = org.cookie || cookie;
  const session = await api('/api/orchestration/sessions/create', cookie, {
    method: 'POST',
    body: JSON.stringify({ name: `Profiles ${label}`, purpose: 'certificación perfiles' }),
  });
  assert.equal(session.status, 201, `sesión: ${JSON.stringify(session.body)}`);
  return { wallet, cookie, organizationId: org.body.organization.organizationId, sessionId: session.body.sessionId };
}

async function activate(ctx, kind) {
  const res = await api('/api/orchestration/agents/native', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, kind }),
  });
  assert.equal(res.status, 200, `activar ${kind}: ${JSON.stringify(res.body)}`);
}

async function mission(ctx) {
  const res = await api('/api/orchestration/missions', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({
      action: 'create',
      sessionId: ctx.sessionId,
      objective: 'Certificar perfiles de investigación',
      successCriteria: ['snapshot correcto'],
      authorizations: ['leer fuentes públicas'],
      restrictions: ['solo lectura'],
      authorizedBudgetTokens: 20_000,
    }),
  });
  assert.equal(res.status, 200, `misión: ${JSON.stringify(res.body)}`);
  return res.body.mission._id ?? res.body.mission.id;
}

async function assign(ctx, activity, input, missionId) {
  const res = await api('/api/orchestration/harness/activities', ctx.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: ctx.sessionId, harnessType: 'research', activity, missionId, input }),
  });
  assert.equal(res.status, 201, `assign ${activity}: ${JSON.stringify(res.body)}`);
  return res.body.activityId;
}

async function getActivity(ctx, activityId) {
  const res = await api(
    `/api/orchestration/harness/activities?activityId=${encodeURIComponent(activityId)}&sessionId=${encodeURIComponent(ctx.sessionId)}`,
    ctx.cookie,
  );
  return res.status === 200 ? res.body.activity ?? null : null;
}

async function waitTerminal(ctx, activityId, timeoutMs = 90_000) {
  const started = Date.now();
  for (;;) {
    const row = await getActivity(ctx, activityId);
    if (row && ['completed', 'failed', 'blocked', 'cancelled'].includes(row.status)) return row;
    if (Date.now() - started > timeoutMs) return row;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
}

function draft(label, extraChecks = []) {
  return {
    profileId: 'growth-live',
    label,
    checks: [
      { key: 'qualified_demand', description: 'Assess demonstrated demand.' },
      ...extraChecks,
    ],
    questions: ['Which segments show credible demand?'],
    preferredSources: [],
    criteria: ['Evidence of qualified interest'],
    restrictions: ['No outreach'],
    deliverables: ['Evidence-linked comparison'],
  };
}

function plan(profile, customProfileId) {
  return {
    ...(profile ? { profile } : {}),
    ...(customProfileId ? { customProfileId } : {}),
    plan: {
      ...(profile ? { profile } : {}),
      objective: 'Validar demanda del Lab con un perfil propio',
      decision: 'Piloto o no',
      questions: ['¿Hay demanda?'],
      criteria: ['Evidencia'],
      constraints: ['Solo lectura'],
      unknowns: [],
      searchQueries: ['avril lab'],
    },
  };
}

async function enqueueMonid(ctx, extensionId, toolId, args) {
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

async function main() {
  const a = await workspace('A');
  await activate(a, 'research');

  const list = await api('/api/orchestration/research/profiles', a.cookie);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.equal(list.body.builtIns.length, 9);
  assert.equal(list.body.custom.length, 0);
  pass('R3: nueve perfiles integrados', list.body.builtIns.map((row) => row.key).join(','));

  const v1 = await api('/api/orchestration/research/profiles', a.cookie, {
    method: 'POST',
    body: JSON.stringify(draft('Growth v1')),
  });
  assert.equal(v1.status, 201, JSON.stringify(v1.body));
  assert.equal(v1.body.profile.version, 1);
  const v2 = await api('/api/orchestration/research/profiles', a.cookie, {
    method: 'POST',
    body: JSON.stringify(draft('Growth v2', [{ key: 'retention', description: 'Assess retention.' }])),
  });
  assert.equal(v2.status, 201, JSON.stringify(v2.body));
  assert.equal(v2.body.profile.version, 2);
  pass('R3: editar crea versión nueva', `v${v1.body.profile.version} → v${v2.body.profile.version}`);

  const after = await api('/api/orchestration/research/profiles', a.cookie);
  assert.equal(after.body.custom.length, 1);
  assert.equal(after.body.custom[0].version, 2);
  pass('R3: listado devuelve la última versión', `v${after.body.custom[0].version}`);

  const missionId = await mission(a);
  const plan1Id = await assign(a, 'research_plan', plan('custom', 'growth-live'), missionId);
  const plan1 = await waitTerminal(a, plan1Id);
  assert.equal(plan1?.status, 'completed', `plan custom: ${plan1?.status} ${plan1?.error ?? ''}`);
  const snapshot1 = plan1.result.artifact.state.plan.customProfile;
  assert.equal(snapshot1.profileId, 'growth-live');
  assert.equal(snapshot1.version, 2);
  assert.ok(snapshot1.checks.some((check) => check.key === 'retention'));
  pass('R3: plan Custom resuelto por el servidor', `v${snapshot1.version}`);

  // Nueva edición: v3. El artefacto anterior conserva su snapshot v2.
  const v3 = await api('/api/orchestration/research/profiles', a.cookie, {
    method: 'POST',
    body: JSON.stringify(draft('Growth v3', [{ key: 'retention', description: 'Retention.' }, { key: 'pricing', description: 'Pricing.' }])),
  });
  assert.equal(v3.body.profile.version, 3);
  const plan2Id = await assign(a, 'research_plan', plan('custom', 'growth-live'), missionId);
  const plan2 = await waitTerminal(a, plan2Id);
  assert.equal(plan2?.status, 'completed');
  assert.equal(plan2.result.artifact.state.plan.customProfile.version, 3);
  const plan1Again = await getActivity(a, plan1Id);
  assert.equal(plan1Again.result.artifact.state.plan.customProfile.version, 2);
  pass('R3: el snapshot existente no cambia al editar', 'v2 intacto, plan nuevo v3');

  // Aislamiento entre organizaciones.
  const b = await workspace('B');
  await activate(b, 'research');
  const bList = await api('/api/orchestration/research/profiles', b.cookie);
  assert.equal(bList.body.custom.length, 0);
  pass('R3: otra organización no ve el perfil Custom');

  const bMission = await mission(b);
  const crossPlanId = await assign(b, 'research_plan', plan('custom', 'growth-live'), bMission);
  const crossPlan = await waitTerminal(b, crossPlanId);
  assert.equal(crossPlan?.status, 'blocked', `perfil ajeno: ${crossPlan?.status} ${crossPlan?.error ?? ''}`);
  pass('R3: perfil de otra organización bloqueado en el worker');

  // M4 parcial — Monid: registro, asignación y denegaciones reales.
  const reg = await api('/api/orchestration/extensions/monid', a.cookie, { method: 'POST' });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  pass('M4: Monid registrado como capacidad api de solo lectura', reg.body.extensionId);

  const toggleOn = await api('/api/orchestration/extensions/toggle', a.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: a.sessionId, agentKey: 'research', extensionId: reg.body.extensionId, enabled: true }),
  });
  assert.equal(toggleOn.status, 200, JSON.stringify(toggleOn.body));
  pass('M4: Monid asignado al agente Research');

  const blocked = await enqueueMonid(a, reg.body.extensionId, 'discover', { query: 'ai agents' });
  const blockedRow = await waitTerminal(a, blocked.activityId);
  assert.equal(blockedRow?.status, 'blocked', `sin clave: ${blockedRow?.status} ${blockedRow?.error ?? ''}`);
  assert.match(String(blockedRow.error), /falta la clave/);
  pass('M4: sin MONID_API_KEY la ejecución se bloquea sin llamar al proveedor');

  const toggleOff = await api('/api/orchestration/extensions/toggle', a.cookie, {
    method: 'POST',
    body: JSON.stringify({ sessionId: a.sessionId, agentKey: 'research', extensionId: reg.body.extensionId, enabled: false }),
  });
  assert.equal(toggleOff.status, 200);
  let denied = false;
  try {
    await enqueueMonid(a, reg.body.extensionId, 'discover', { query: 'ai agents' });
  } catch (error) {
    denied = /extension_denied|assignment_disabled/.test(error instanceof Error ? error.message : String(error));
  }
  assert.equal(denied, true, 'la asignación deshabilitada debe denegar');
  pass('M4: asignación deshabilitada deniega la llamada');

  const bCaps = await api(`/api/orchestration/extensions?sessionId=${encodeURIComponent(b.sessionId)}&agentKey=research`, b.cookie);
  assert.equal((bCaps.body.capabilities ?? []).some((row) => row.key === 'monid'), false);
  pass('M4: otra organización no ve ni puede usar la capacidad');
}

main()
  .then(() => {
    const failed = results.filter((row) => !row.ok).length;
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(failed ? 1 : 0);
  })
  .catch((error) => {
    fail('Certificación R3/M4', error);
    console.log(`\n${results.filter((row) => row.ok).length}/${results.length} comprobaciones en verde`);
    process.exit(1);
  });

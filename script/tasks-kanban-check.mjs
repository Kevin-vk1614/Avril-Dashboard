/**
 * I06/I07 — verificación específica del tablero operativo.
 */
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

process.loadEnvFile?.('.env.local');
const BASE = (process.argv[2] || 'http://127.0.0.1:3000').replace(/\/$/, '');
const SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE = process.env.SWARMY_WORKSPACE_ID || '';
const DASHBOARD = process.env.DASHBOARD_APP_TOKEN || '';
const convex = new ConvexHttpClient(process.env.NEXT_PUBLIC_CONVEX_URL || '');
const results = [];
const pass = (name, detail = '') => { results.push({ name, ok: true }); console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`); };
const fail = (name, error) => { results.push({ name, ok: false }); console.log(`FAIL  ${name} — ${error?.message ?? error}`); };

const cookieOf = (res) => (res.headers.getSetCookie?.() ?? []).find((v) => v.startsWith('ad_session='))?.split(';')[0] || null;
async function login(wallet) {
  const address = wallet.address.toLowerCase();
  const { message } = await (await fetch(`${BASE}/api/auth/nonce?address=${address}`)).json();
  const signature = await wallet.signMessage(message);
  const res = await fetch(`${BASE}/api/auth/session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, signature, authProvider: 'injected' }) });
  assert.equal(res.status, 200);
  return cookieOf(res);
}
async function api(path, cookie, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(DASHBOARD ? { 'x-dashboard-token': DASHBOARD } : {}),
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
  return { status: res.status, body: await res.json().catch(() => ({})), cookie: cookieOf(res) };
}
async function taskAction(cookie, sessionId, payload) {
  return await api('/api/orchestration/tasks', cookie, { method: 'POST', body: JSON.stringify({ sessionId, ...payload }) });
}

const wallet = Wallet.createRandom();
let cookie = await login(wallet);
let res = await api('/api/organizations', cookie, { method: 'POST', body: JSON.stringify({ name: `Kanban ${Date.now().toString(36)}` }) });
cookie = res.cookie || cookie;
const organizationId = res.body.organization.organizationId;
res = await api('/api/orchestration/sessions/create', cookie, { method: 'POST', body: JSON.stringify({ name: 'Kanban waitlist' }) });
cookie = res.cookie || cookie;
const sessionId = res.body.sessionId;
for (const kind of ['orchestrator', 'marketing', 'prospecting']) {
  await api('/api/orchestration/agents/native', cookie, { method: 'POST', body: JSON.stringify({ sessionId, kind }) });
}

const tokenRes = await api(`/api/orchestration/tasks/token?sessionId=${encodeURIComponent(sessionId)}`, cookie);
assert.equal(tokenRes.status, 200);
const token = tokenRes.body.token;
const board = async () => await convex.query(anyApi.tasks.getBoardServer, { token });
let boardData = await board();
assert.equal(boardData.ok, true);
assert.equal(boardData.columns.length, 5);
pass('Tablero con columnas iniciales y token aislado', boardData.sessionId);

try {
  const created = await taskAction(cookie, sessionId, {
    action: 'create',
    title: 'Auditar landing de waitlist',
    description: 'Revisar CTA y propuesta de valor.',
    priority: 'high',
    assigneeKind: 'agent',
    assigneeAgentKey: 'marketing',
    labels: ['investigación', 'landing'],
    acceptanceCriteria: ['Hallazgos documentados', 'CTA propuesto'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body).slice(0, 300));
  const taskId = created.body.task._id;
  assert.equal(created.body.task.columnId, 'backlog');
  assert.equal(created.body.task.assigneeAgentKey, 'marketing');
  boardData = await board();
  const task = boardData.tasks.find((row) => row._id === taskId);
  assert.ok(task);
  assert.equal(task.columnId, 'backlog');
  pass('Tarea independiente creada con responsable agente real');
  globalThis.__taskId = taskId;
} catch (error) {
  fail('Tarea independiente creada con responsable agente real', error);
}

try {
  const invalid = await taskAction(cookie, sessionId, {
    action: 'create',
    title: 'Inválida',
    assigneeKind: 'agent',
    assigneeAgentKey: 'no-existe',
  });
  assert.ok(invalid.status >= 400, `status ${invalid.status}`);
  pass('Rechaza responsables que no son identidades reales');
} catch (error) {
  fail('Rechaza responsables que no son identidades reales', error);
}

try {
  const column = await taskAction(cookie, sessionId, { action: 'column', label: 'En medición' });
  assert.equal(column.status, 200);
  const moved = await taskAction(cookie, sessionId, { action: 'move', taskId: globalThis.__taskId, columnId: column.body.column.key });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.task.columnId, column.body.column.key);
  boardData = await board();
  assert.equal(boardData.tasks.find((row) => row._id === globalThis.__taskId).columnId, column.body.column.key);
  pass('Columna personalizada y movimiento con una sola fuente de estado');
  globalThis.__columnKey = column.body.column.key;
} catch (error) {
  fail('Columna personalizada y movimiento con una sola fuente de estado', error);
}

try {
  const other = await api('/api/orchestration/sessions/create', cookie, { method: 'POST', body: JSON.stringify({ name: 'Otra sesión' }) });
  const otherSession = other.body.sessionId;
  await api('/api/orchestration/agents/native', cookie, { method: 'POST', body: JSON.stringify({ sessionId: otherSession, kind: 'orchestrator' }) });
  const otherToken = (await api(`/api/orchestration/tasks/token?sessionId=${encodeURIComponent(otherSession)}`, cookie)).body.token;
  const otherBoard = await convex.query(anyApi.tasks.getBoardServer, { token: otherToken });
  assert.equal(otherBoard.tasks.length, 0);
  const detail = await convex.query(anyApi.tasks.getTaskDetailServer, { token, taskId: globalThis.__taskId });
  assert.equal(detail.ok, true);
  const cross = await convex.query(anyApi.tasks.getTaskDetailServer, { token: otherToken, taskId: globalThis.__taskId });
  assert.equal(cross.ok, false);
  pass('Aislamiento estricto entre sesiones en consultas reactivas');
} catch (error) {
  fail('Aislamiento estricto entre sesiones en consultas reactivas', error);
}

try {
  const plan = await convex.mutation(anyApi.tasks.createPlanServer, {
    serverSecret: SECRET,
    organizationId,
    sessionId,
    actor: 'agent:swarm-strategy',
    title: 'Plan waitlist v1',
    summary: 'Investigación, preparación, distribución y medición.',
    assumptions: ['La landing actual convierte'],
    capacityGaps: ['Falta conectar el contador de waitlist'],
    measurementPlan: ['Registros reales de waitlist'],
  });
  assert.equal(plan.status, 'proposed');
  const objective = await convex.mutation(anyApi.tasks.createObjectiveServer, {
    serverSecret: SECRET,
    organizationId,
    sessionId,
    actor: 'agent:swarm-strategy',
    planId: plan._id,
    title: '100 personas en la waitlist',
    metric: { name: 'Registros', unit: 'personas', target: 100, sourceKind: 'none', measurementStatus: 'unavailable' },
  });
  const active = await taskAction(cookie, sessionId, { action: 'activatePlan', planId: plan._id });
  assert.equal(active.status, 200);
  boardData = await board();
  const task = boardData.tasks.find((row) => row._id === globalThis.__taskId);
  assert.equal(task.columnId, globalThis.__columnKey);
  assert.equal(boardData.plans.find((row) => row._id === plan._id).status, 'active');
  const metric = await taskAction(cookie, sessionId, { action: 'metric', objectiveId: objective._id, value: 12, source: 'manual', evidence: 'Prueba' });
  assert.equal(metric.status, 200);
  const afterMetric = await board();
  const objectiveRow = afterMetric.objectives.find((row) => row._id === objective._id);
  assert.equal(objectiveRow.metric.current, 12);
  assert.equal(afterMetric.tasks.find((row) => row._id === globalThis.__taskId).columnId, globalThis.__columnKey);
  pass('Plan versionado no reinicia tareas y la métrica es independiente');
} catch (error) {
  fail('Plan versionado no reinicia tareas y la métrica es independiente', error);
}

try {
  const testTenant = `test_kanban_${Date.now().toString(36)}`;
  const testWorkspace = `test_workspace_${Date.now().toString(36)}`;
  const assigned = await convex.mutation(anyApi.serverOrchestration.assignHarnessActivity, {
    serverSecret: SECRET,
    tenantId: testTenant,
    workspaceId: testWorkspace,
    harnessType: 'marketing',
    activity: 'site_audit',
    input: { url: 'https://avril.systems' },
    organizationId,
    sessionId,
    taskId: globalThis.__taskId,
    createdBy: 'kanban-check',
  });
  const claimed = await convex.mutation(anyApi.serverOrchestration.claimNextHarnessActivity, {
    serverSecret: SECRET,
    tenantId: testTenant,
    harnessType: 'marketing',
    workerId: 'kanban-check-worker',
  });
  assert.equal(claimed.activityId, assigned.activityId);
  await convex.mutation(anyApi.serverOrchestration.completeHarnessActivity, {
    serverSecret: SECRET,
    tenantId: testTenant,
    activityId: assigned.activityId,
    status: 'completed',
    result: { summary: 'Landing auditada', findings: ['CTA claro'] },
    workerId: 'kanban-check-worker',
  });
  const activity = await convex.query(anyApi.serverOrchestration.getHarnessActivity, { serverSecret: SECRET, tenantId: testTenant, activityId: assigned.activityId });
  assert.equal(String(activity.taskId), globalThis.__taskId);
  assert.equal(activity.status, 'completed');
  boardData = await board();
  const task = boardData.tasks.find((row) => row._id === globalThis.__taskId);
  assert.ok(task.activities.some((row) => row.activityId === assigned.activityId));
  assert.equal(task.columnId, globalThis.__columnKey);
  const detail = await convex.query(anyApi.tasks.getTaskDetailServer, { token, taskId: globalThis.__taskId });
  const linked = detail.activities.find((row) => row.activityId === assigned.activityId);
  assert.equal(linked.status, 'completed');
  assert.deepEqual(linked.result, { summary: 'Landing auditada', findings: ['CTA claro'] });
  pass('Actividad real completada vinculada sin mover la tarea a Done');
} catch (error) {
  fail('Actividad real completada vinculada sin mover la tarea a Done', error);
}

try {
  const comment = await taskAction(cookie, sessionId, { action: 'comment', taskId: globalThis.__taskId, body: 'Landing revisada.' });
  assert.equal(comment.status, 200);
  const evidence = await taskAction(cookie, sessionId, { action: 'evidence', taskId: globalThis.__taskId, kind: 'manual', label: 'Captura del CTA', ref: 'https://avril.systems' });
  assert.equal(evidence.status, 200);
  const detail = await convex.query(anyApi.tasks.getTaskDetailServer, { token, taskId: globalThis.__taskId });
  assert.ok(detail.comments.length >= 1);
  assert.ok(detail.evidence.length >= 1);
  assert.ok(detail.history.length >= 1);
  pass('Comentarios, evidencia e historial visibles en el detalle');
} catch (error) {
  fail('Comentarios y evidencia visibles en el detalle', error);
}

try {
  const humanTask = await taskAction(cookie, sessionId, {
    action: 'create',
    title: 'Aportar URL de waitlist',
    assigneeKind: 'human',
    assigneeAddress: wallet.address,
    acceptanceCriteria: ['URL entregada'],
  });
  assert.equal(humanTask.status, 200);
  boardData = await board();
  const row = boardData.tasks.find((task) => task._id === humanTask.body.task._id);
  assert.equal(row.assigneeKind, 'human');
  assert.equal(row.assigneeAddress, wallet.address.toLowerCase());
  pass('Responsable humano validado contra membresía real');
} catch (error) {
  fail('Responsable humano validado contra membresía real', error);
}

try {
  const gated = await taskAction(cookie, sessionId, {
    action: 'create',
    title: 'Cerrar auditoría con criterios',
    assigneeKind: 'agent',
    assigneeAgentKey: 'marketing',
    acceptanceCriteria: ['Informe entregado'],
  });
  const taskId = gated.body.task._id;
  let rejected = false;
  try {
    await convex.mutation(anyApi.tasks.moveTaskServer, { serverSecret: SECRET, taskId, columnId: 'done', actor: 'agent:marketing' });
  } catch (error) {
    rejected = /done_requires_criteria/.test(String(error.message));
  }
  assert.equal(rejected, true);
  await convex.mutation(anyApi.tasks.addTaskEvidenceServer, {
    serverSecret: SECRET,
    taskId,
    actor: 'agent:marketing',
    kind: 'manual',
    label: 'Informe de auditoría',
    verified: true,
  });
  await convex.mutation(anyApi.tasks.updateTaskServer, {
    serverSecret: SECRET,
    taskId,
    actor: 'agent:marketing',
    acceptedCriteria: ['Informe entregado'],
  });
  await convex.mutation(anyApi.tasks.moveTaskServer, { serverSecret: SECRET, taskId, columnId: 'done', actor: 'agent:marketing' });
  const moved = await board();
  assert.equal(moved.tasks.find((task) => task._id === taskId).columnId, 'done');
  pass('Done exige criterios cumplidos; una ejecución no lo fuerza sola');
} catch (error) {
  fail('Done exige criterios cumplidos; una ejecución no lo fuerza sola', error);
}

const failures = results.filter((result) => !result.ok);
console.log(`\n${results.length - failures.length}/${results.length} comprobaciones en verde`);
console.log(`Sesión: ${sessionId}`);
process.exit(failures.length ? 1 : 0);

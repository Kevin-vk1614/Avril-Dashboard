#!/usr/bin/env node
/**
 * Pruebas reales del worker reactivo contra el deployment DEV.
 *
 * No toca producción: aborta si CONVEX_URL no apunta a academic-chinchilla-476.
 *
 * Uso:
 *   node script/worker-reactive-check.mjs
 *
 * Cubre:
 *   - suscripción reactiva + claim + ejecución real (incident_triage)
 *   - latencia asignación -> claim y asignación -> cierre
 *   - idempotencia de complete
 *   - claim atómico con dos claims concurrentes
 *   - recuperación de lease vencido/worker reiniciado
 *   - dos workers compitiendo sin ejecutar dos veces la misma actividad
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  process.loadEnvFile(path.join(repoRoot, '.env.local'));
} catch {
  // El entorno puede venir ya cargado.
}

const CONVEX_URL = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID =
  process.env.WORKER_TEST_TENANT_ID || `AVRIL_WORKER_TEST_${Date.now().toString(36)}`;
const WORKSPACE_ID = process.env.WORKER_TEST_WORKSPACE_ID || 'ws_worker_test';
const HARNESS = 'support';
const ACTIVITY = 'incident_triage';

if (!CONVEX_URL || !SERVER_SECRET) {
  console.error('ERROR: faltan CONVEX_URL/NEXT_PUBLIC_CONVEX_URL o CONVEX_SERVER_SECRET.');
  process.exit(1);
}
if (!CONVEX_URL.includes('academic-chinchilla-476')) {
  console.error(`ERROR: estas pruebas solo corren contra dev academic-chinchilla-476 (actual: ${CONVEX_URL}).`);
  process.exit(1);
}

const client = new ConvexHttpClient(CONVEX_URL);
const api = anyApi.serverOrchestration;
const children = [];
process.on('exit', () => {
  for (const worker of children) {
    try {
      if (!worker.exited) worker.child.kill('SIGKILL');
    } catch {
      // best effort
    }
  }
});
const report = {
  tests: [],
  metrics: {},
};

function redact(value) {
  return String(value).split(SERVER_SECRET).join('[REDACTED]');
}

function log(message) {
  console.log(`[check] ${message}`);
}

function record(name, detail) {
  report.tests.push({ name, ...detail });
  log(`${name}: ${JSON.stringify(detail)}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function assign(title) {
  const result = await client.mutation(api.assignHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    workspaceId: WORKSPACE_ID,
    harnessType: HARNESS,
    activity: ACTIVITY,
    title,
    input: { lookbackHours: 1 },
    createdBy: 'worker-reactive-check',
  });
  return { ...result, title };
}

async function getActivity(activityId) {
  return await client.query(api.getHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    activityId,
  });
}

async function getEvents(runId) {
  return await client.query(api.getEventsByRun, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    runId,
  });
}

async function waitFor(predicate, { timeoutMs = 45_000, intervalMs = 100, label = 'condición' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return { value, elapsedMs: Date.now() - started };
    await sleep(intervalMs);
  }
  throw new Error(`Timeout esperando ${label} (${timeoutMs} ms).`);
}

function spawnWorker(workerId, extraEnv = {}) {
  const child = spawn(process.execPath, ['script/harness-worker.mjs', '--mode=reactive', '--harness=support'], {
    cwd: repoRoot,
    env: {
      ...process.env,
      SWARMY_TENANT_ID: TENANT_ID,
      SWARMY_WORKSPACE_ID: WORKSPACE_ID,
      WORKER_ID: workerId,
      WORKER_MODE: 'reactive',
      WORKER_HEARTBEAT_MS: '15000',
      WORKER_FALLBACK_MS: '60000',
      WORKER_LEASE_MS: '30000',
      WORKER_RECLAIM: 'true',
      // Aísla la prueba del scheduler de metacognición (no aporta al objeto de la prueba).
      DASHBOARD_APP_TOKEN: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { child, workerId, stdout: '', stderr: '', exited: false };
  children.push(state);
  child.stdout.on('data', (chunk) => {
    state.stdout += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    state.stderr += chunk.toString();
  });
  child.on('exit', () => {
    state.exited = true;
  });
  return state;
}

async function waitForLog(worker, pattern, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (pattern.test(worker.stdout)) return;
    if (worker.exited) throw new Error(`worker ${worker.workerId} terminó antes de '${pattern}':\n${worker.stderr}`);
    await sleep(100);
  }
  throw new Error(`Timeout esperando '${pattern}' en worker ${worker.workerId}:\n${worker.stdout}\n${worker.stderr}`);
}

async function stopWorker(worker, signal = 'SIGTERM') {
  if (!worker || worker.exited) return;
  worker.child.kill(signal);
  await Promise.race([once(worker.child, 'exit'), sleep(10_000)]);
  if (!worker.exited) worker.child.kill('SIGKILL');
}

async function countEvents(runId, type, activityId) {
  const events = await getEvents(runId);
  return events.filter((event) => event.type === type && event.payload?.activityId === activityId).length;
}

async function main() {
  log(`deployment: ${CONVEX_URL} · tenant: ${TENANT_ID} · workspace: ${WORKSPACE_ID}`);

  // 0. Limpiar restos de una corrida anterior: dejar la cola del tenant de prueba vacía.
  const stale = await client.query(api.listHarnessActivities, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    harnessType: HARNESS,
    status: 'queued',
    limit: 50,
  });
  if (stale.length) {
    log(`Hay ${stale.length} actividad(es) queued de una corrida previa; se procesarán/cerrarán en la prueba.`);
  }

  // 1. Worker reactivo + ejecución real.
  const worker1 = spawnWorker('test-reactive-1');
  await waitForLog(worker1, /WebSocket conectado/);
  const a = await assign('reactive-normal');
  const t0 = Date.now();
  const running = await waitFor(async () => {
    const row = await getActivity(a.activityId);
    return row?.status === 'running' ? row : null;
  }, { label: 'claim de la actividad A' });
  const claimMs = Date.now() - t0;
  const completed = await waitFor(async () => {
    const row = await getActivity(a.activityId);
    return row && ['completed', 'failed', 'blocked'].includes(row.status) ? row : null;
  }, { label: 'cierre de la actividad A' });
  const totalMs = Date.now() - t0;
  assert.equal(completed.value.status, 'completed');
  assert.equal(running.value.claimedBy, 'test-reactive-1');
  const startedA = await countEvents(a.runId, 'activity.started', a.activityId);
  const completedA = await countEvents(a.runId, 'activity.completed', a.activityId);
  assert.equal(startedA, 1);
  assert.equal(completedA, 1);
  record('normal', {
    activityId: a.activityId,
    claimMs,
    totalMs,
    status: completed.value.status,
    startedEvents: startedA,
    completedEvents: completedA,
  });

  // 2. Idempotencia: repetir complete no duplica eventos.
  const duplicate = await client.mutation(api.completeHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    activityId: a.activityId,
    status: 'completed',
    workerId: 'test-reactive-1',
  });
  assert.equal(duplicate.idempotent, true);
  assert.equal(await countEvents(a.runId, 'activity.completed', a.activityId), 1);
  record('idempotent-complete', { idempotent: duplicate.idempotent, completedEvents: 1 });

  await stopWorker(worker1);

  // 3. Claim atómico: dos claims concurrentes, solo uno gana.
  const b = await assign('atomic-claim');
  const [claimX, claimY] = await Promise.all([
    client.mutation(api.claimNextHarnessActivity, {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      harnessType: HARNESS,
      workerId: 'race-x',
      leaseMs: 30_000,
    }),
    client.mutation(api.claimNextHarnessActivity, {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      harnessType: HARNESS,
      workerId: 'race-y',
      leaseMs: 30_000,
    }),
  ]);
  const winners = [claimX, claimY].filter(Boolean);
  assert.equal(winners.length, 1);
  assert.equal(winners[0].activityId, b.activityId);
  await client.mutation(api.completeHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    activityId: b.activityId,
    status: 'completed',
    workerId: winners[0].claimedBy,
  });
  record('atomic-claim', { winners: winners.length, claimedBy: winners[0].claimedBy });

  // 4. Recuperación: un worker "muere" tras el claim; el barrido reencola y otro worker lo cierra.
  const c = await assign('lease-recovery');
  const deadClaim = await client.mutation(api.claimNextHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    harnessType: HARNESS,
    workerId: 'dead-worker',
    leaseMs: 30_000,
  });
  assert.equal(deadClaim?.activityId, c.activityId);
  const requeued = await client.mutation(api.requeueExpiredActivities, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    workerId: 'dead-worker',
    limit: 10,
  });
  assert.ok(requeued.requeued >= 1);
  const afterRequeue = await getActivity(c.activityId);
  assert.equal(afterRequeue.status, 'queued');
  const worker2 = spawnWorker('test-reactive-2');
  await waitForLog(worker2, /WebSocket conectado/);
  const recovered = await waitFor(async () => {
    const row = await getActivity(c.activityId);
    return row && ['completed', 'failed', 'blocked'].includes(row.status) ? row : null;
  }, { label: 'recuperación de la actividad C' });
  assert.equal(recovered.value.status, 'completed');
  const recoveryStarted = await countEvents(c.runId, 'activity.started', c.activityId);
  const recoveryCompleted = await countEvents(c.runId, 'activity.completed', c.activityId);
  assert.equal(recoveryStarted, 2); // claim muerto + claim recuperado
  assert.equal(recoveryCompleted, 1);
  const leaseError = (await getEvents(c.runId)).filter(
    (event) => event.type === 'error.reported' && event.payload?.code === 'LEASE_EXPIRED'
  );
  assert.equal(leaseError.length, 1);
  record('lease-recovery', {
    requeued: requeued.requeued,
    status: recovered.value.status,
    startedEvents: recoveryStarted,
    completedEvents: recoveryCompleted,
    leaseErrors: leaseError.length,
  });

  // 5. Dos workers compitiendo: cada actividad se ejecuta exactamente una vez.
  const worker3 = spawnWorker('test-reactive-3');
  await waitForLog(worker3, /WebSocket conectado/);
  const d = await assign('two-workers-d');
  const e = await assign('two-workers-e');
  const both = await waitFor(async () => {
    const [rowD, rowE] = await Promise.all([getActivity(d.activityId), getActivity(e.activityId)]);
    return rowD?.status === 'completed' && rowE?.status === 'completed' ? { rowD, rowE } : null;
  }, { timeoutMs: 60_000, label: 'dos actividades con dos workers' });
  assert.equal(both.value.rowD.status, 'completed');
  assert.equal(both.value.rowE.status, 'completed');
  for (const activity of [d, e]) {
    assert.equal(await countEvents(activity.runId, 'activity.started', activity.activityId), 1);
    assert.equal(await countEvents(activity.runId, 'activity.completed', activity.activityId), 1);
  }
  record('two-workers-no-duplicates', {
    d: { started: 1, completed: 1 },
    e: { started: 1, completed: 1 },
  });

  await Promise.all([stopWorker(worker2), stopWorker(worker3)]);

  // 6. Métricas locales de los workers (calls reales evitadas).
  for (const worker of [worker1, worker2, worker3]) {
    const line = worker.stdout
      .split('\n')
      .reverse()
      .find((entry) => entry.includes('worker stats:'));
    if (line) {
      const json = line.slice(line.indexOf('{'));
      try {
        report.metrics[worker.workerId] = JSON.parse(json);
      } catch {
        // ignore malformed line
      }
    }
  }
  report.metrics.final = {
    queued: (
      await client.query(api.listHarnessActivities, {
        serverSecret: SERVER_SECRET,
        tenantId: TENANT_ID,
        harnessType: HARNESS,
        status: 'queued',
        limit: 50,
      })
    ).length,
  };

  console.log('\n=== RESULTADO ===');
  console.log(JSON.stringify(report, null, 2));
}

try {
  await main();
} catch (err) {
  console.error('FALLO:', redact(err instanceof Error ? err.stack : err));
  for (const worker of children) {
    console.error(`--- ${worker.workerId} stdout ---\n${redact(worker.stdout)}`);
    console.error(`--- ${worker.workerId} stderr ---\n${redact(worker.stderr)}`);
  }
  process.exitCode = 1;
} finally {
  for (const worker of children) await stopWorker(worker);
}

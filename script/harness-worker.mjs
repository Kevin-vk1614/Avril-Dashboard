/**
 * Worker de los 4 arneses (proceso real, aparte del Dashboard).
 *
 *   npm run harness:worker                 # polling legacy (rollback)
 *   npm run harness:worker:reactive        # suscripción reactiva
 *   npm run harness:worker:once            # drena la cola y termina
 *   node script/harness-worker.mjs --once --harness=b2b,marketing
 *
 * Flujo reactivo:
 *   1. se suscribe a `nextQueuedActivities` (una cabeza por arnés);
 *   2. al cambiar la cola, reclama atómicamente la actividad;
 *   3. ejecuta el adaptador real y publica el resultado;
 *   4. heartbeat agrupado cada 45 s y reconciliación de respaldo cada 5 min;
 *   5. si el worker muere, `leaseExpiresAt` permite reencolarla.
 *
 * El Dashboard NO ejecuta nada por sí mismo: solo encola y lee resultados.
 */
import { ConvexClient, ConvexHttpClient } from 'convex/browser';
import { anyApi } from 'convex/server';
import { hostname } from 'node:os';
import { HARNESS_TYPES, isHarnessType } from '../convex/lib/harnessActivities.ts';
import { AdapterBlockedError } from './harness-adapters.mjs';
import { ACTIVITY_ADAPTERS } from './harness-activity-adapters.mjs';

// Cargar .env.local desde la raíz del repo (Node >= 20.12 / 22+).
try {
  process.loadEnvFile('.env.local');
} catch {
  // Sin archivo: se usan las variables del entorno de la terminal.
}

function argValue(name) {
  const prefix = `${name}=`;
  const hit = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`Uso: node script/harness-worker.mjs [--once] [--mode=reactive|polling]
       [--harness=support,b2b,prospecting,marketing,research] [--interval=2000]
       [--heartbeat=45000] [--fallback=300000] [--lease=600000] [--worker-id=...]

Sin --harness ejecuta los cinco. --once procesa la cola actual y termina.
Default: --mode=polling (rollback). Para el worker reactivo: --mode=reactive.
Necesita en .env.local (o el entorno):
  CONVEX_URL | NEXT_PUBLIC_CONVEX_URL
  CONVEX_SERVER_SECRET
  SWARMY_TENANT_ID
  SWARMY_WORKSPACE_ID
Opcional:
  GITHUB_TOKEN  (sube el límite de la API de GitHub para prospección)
  WORKER_ID     (identidad estable para lease/recuperación)
  WORKER_INTERVAL_MS  (polling; default 2000)
  WORKER_HEARTBEAT_MS (default 45000)
  WORKER_FALLBACK_MS  (default 300000)
  WORKER_LEASE_MS     (default 600000)
  WORKER_BATCH_HEARTBEAT=false (rollback a heartbeat individual)
  WORKER_RECLAIM=false         (desactiva recuperación de leases)

Scheduler de metacognición (opcional; si falta, el worker sigue operando):
  NEXT_PUBLIC_APP_URL | METACOGNITION_APP_URL
  DASHBOARD_APP_TOKEN
  METACOGNITION_INTERVAL_MS (default 3600000)`);
  process.exit(0);
}

const ONCE = process.argv.includes('--once');
const MODE_ARG = argValue('--mode').trim().toLowerCase();
const MODE = (MODE_ARG || process.env.WORKER_MODE || 'polling').toLowerCase();
if (MODE !== 'polling' && MODE !== 'reactive') {
  console.error("ERROR: --mode/WORKER_MODE debe ser 'polling' o 'reactive'.");
  process.exit(2);
}
const REACTIVE = MODE === 'reactive';
const INTERVAL_MS = Math.max(
  500,
  Number(process.env.WORKER_INTERVAL_MS || argValue('--interval')) || 2000
);
// En modo reactivo el heartbeat es la principal fuente de calls en idle.
const HEARTBEAT_MS = Math.max(
  15_000,
  Number(process.env.WORKER_HEARTBEAT_MS || argValue('--heartbeat')) || 45_000
);
// Reconciliación de seguridad: cubre updates perdidos y caídas largas del WebSocket.
const FALLBACK_MS = Math.max(
  30_000,
  Number(process.env.WORKER_FALLBACK_MS || argValue('--fallback')) || 5 * 60_000
);
// Si el worker muere, el barrido reencola la actividad al vencer el lease.
const LEASE_MS = Math.max(
  30_000,
  Number(process.env.WORKER_LEASE_MS || argValue('--lease')) || 10 * 60_000
);
const BATCH_HEARTBEAT = (process.env.WORKER_BATCH_HEARTBEAT ?? 'true') !== 'false';
const RECLAIM = (process.env.WORKER_RECLAIM ?? 'true') !== 'false';
/** P3.2 — antigüedad para declarar abandonado un run de delegación. */
const DELEGATION_STALE_MS = Math.max(
  60_000,
  Number(process.env.DELEGATION_STALE_MS) || 20 * 60_000
);
const WORKER_ID = (argValue('--worker-id') || process.env.WORKER_ID || `worker-${hostname()}-${process.pid}`)
  .replace(/[^A-Za-z0-9_.:-]/g, '-')
  .slice(0, 128);
const requested = argValue('--harness')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const selected = requested.length ? requested.filter(isHarnessType) : [...HARNESS_TYPES];
if (!selected.length) {
  console.error('ERROR: --harness no contiene ningún arnés válido.');
  process.exit(2);
}

const CONVEX_URL = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';
const TENANT_ID = process.env.SWARMY_TENANT_ID || '';
const WORKSPACE_ID = process.env.SWARMY_WORKSPACE_ID || '';

const missing = [
  ['CONVEX_URL | NEXT_PUBLIC_CONVEX_URL', CONVEX_URL],
  ['CONVEX_SERVER_SECRET', SERVER_SECRET],
  ['SWARMY_TENANT_ID', TENANT_ID],
  ['SWARMY_WORKSPACE_ID', WORKSPACE_ID],
].filter(([, value]) => !value);
if (missing.length) {
  console.error(`ERROR: falta configuración: ${missing.map(([name]) => name).join(', ')}`);
  process.exit(1);
}

const APP_URL = (process.env.METACOGNITION_APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
const DASHBOARD_TOKEN = process.env.DASHBOARD_APP_TOKEN || '';
const METACOGNITION_INTERVAL_MS = Math.max(
  60_000,
  Number(process.env.METACOGNITION_INTERVAL_MS) || 60 * 60 * 1000
);
let lastMetacognitionAt = 0;
let metacognitionWarning = false;
let metacognitionRunning = false;

const httpClient = new ConvexHttpClient(CONVEX_URL);
let reactiveClient = null;
if (REACTIVE) {
  let WebSocketImpl = globalThis.WebSocket;
  if (typeof WebSocketImpl === 'undefined') {
    try {
      const wsModule = await import('ws');
      WebSocketImpl = wsModule.WebSocket ?? wsModule.default;
    } catch {
      console.error('ERROR: WORKER_MODE=reactive requiere WebSocket global (Node 22+) o el paquete ws.');
      process.exit(1);
    }
  }
  reactiveClient = new ConvexClient(CONVEX_URL, {
    logger: false,
    ...(WebSocketImpl ? { webSocketConstructor: WebSocketImpl } : {}),
    onServerDisconnectError: (message) => log('worker', `WebSocket disconnect: ${message}`),
  });
}
const client = reactiveClient ?? httpClient;
const api = anyApi.serverOrchestration;
const busy = Object.fromEntries(HARNESS_TYPES.map((h) => [h, false]));
let lastHeartbeat = 0;
let stopping = false;
let lastNotificationAt = 0;
let lastReconcileAt = 0;
let wasConnected = false;
let headsSubscription = null;
let connectionSubscription = null;
const pendingHarnesses = new Set();
let wakeResolvers = [];
const stats = {
  claims: 0,
  claimHits: 0,
  heartbeats: 0,
  notifications: 0,
  reconciles: 0,
  requeues: 0,
  blocked: 0,
  completed: 0,
  errors: 0,
};

function log(harness, message, activityId) {
  const suffix = activityId ? ` ${activityId}` : '';
  console.log(`[${new Date().toISOString()}] [${harness}]${suffix} ${message}`);
}

function sanitizeError(err) {
  let raw = err instanceof Error ? err.message : String(err);
  for (const secret of [SERVER_SECRET, process.env.GITHUB_TOKEN]) {
    if (secret) raw = raw.split(secret).join('[REDACTED]');
  }
  return raw.slice(0, 1800);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function wakeUp() {
  const resolvers = wakeResolvers;
  wakeResolvers = [];
  for (const resolve of resolvers) resolve();
}

function waitForWake(ms) {
  return new Promise((resolve) => {
    let settled = false;
    let wake = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    wake = () => {
      clearTimeout(timer);
      finish();
    };
    const timer = setTimeout(() => {
      wakeResolvers = wakeResolvers.filter((entry) => entry !== wake);
      finish();
    }, ms);
    wakeResolvers.push(wake);
  });
}

function onHeads(heads) {
  lastNotificationAt = Date.now();
  stats.notifications += 1;
  let added = false;
  for (const head of heads ?? []) {
    if (!head) continue;
    const lane =
      typeof head.executionHarnessType === 'string'
        ? head.executionHarnessType
        : typeof head.harnessType === 'string'
          ? head.harnessType
          : '';
    if (!lane || !selected.includes(lane)) continue;
    pendingHarnesses.add(lane);
    added = true;
  }
  if (added) wakeUp();
}

/**
 * Recupera filas antiguas que no tienen carril de ejecución (p. ej. las que se
 * crearon con harnessType='orchestrator'). No borra ni cambia la atribución:
 * solo rellena ejecución/agente/idempotencia y deja un evento de recuperación.
 */
async function recoverLegacyLanes() {
  try {
    const result = await client.mutation(api.recoverLegacyActivityExecutionLanes, {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      workerId: WORKER_ID,
    });
    if (result?.recovered) {
      log('worker', `recuperadas ${result.recovered} actividad(es) legadas a un carril válido.`);
    }
  } catch (err) {
    log('worker', `recuperación de carriles legados falló: ${sanitizeError(err)}`);
  }
}

/** Reencola actividades running cuyo lease venció (o que eran de este worker antes de reiniciar). */
async function requeueExpired(includeOwn = false) {
  if (!RECLAIM) return;
  try {
    const result = await client.mutation(api.requeueExpiredActivities, {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      // includeOwn solo en el arranque: en un reconnect no debe reencolar
      // la actividad que este mismo worker está ejecutando.
      ...(includeOwn ? { workerId: WORKER_ID } : {}),
    });
    stats.requeues += result?.requeued ?? 0;
    stats.blocked += result?.blocked ?? 0;
    if (result?.requeued) {
      log('worker', `reencoladas ${result.requeued} actividad(es) de lectura con lease vencido.`);
    }
    if (result?.blocked) {
      log(
        'worker',
        `bloqueadas ${result.blocked} actividad(es) de escritura/desconocidas para revisión humana.`
      );
    }
  } catch (err) {
    log('worker', `reclaim falló: ${sanitizeError(err)}`);
  }
}

/**
 * P3.2 — Reconcilia delegaciones abandonadas (proceso muerto/lease vencido).
 * No re-ejecuta: marca `blocked` para revisión humana y libera la reserva.
 */
async function recoverStaleDelegations() {
  try {
    const result = await client.mutation(anyApi.agentDelegations.recoverStaleDelegationsServer, {
      serverSecret: SERVER_SECRET,
      maxAgeMs: DELEGATION_STALE_MS,
      limit: 50,
    });
    if (result?.changed) {
      log('worker', `reconciliadas ${result.changed} delegación(es) abandonada(s).`);
    }
  } catch (err) {
    log('worker', `reconciliación de delegaciones falló: ${sanitizeError(err)}`);
  }
}

/**
 * Reconciliación: snapshot de cabezas + recuperación de leases.
 * Es el fallback si el WebSocket se cayó o si una actualización se perdió.
 */
async function reconcile() {
  lastReconcileAt = Date.now();
  stats.reconciles += 1;
  if (REACTIVE) {
    try {
      const heads = await client.query(api.nextQueuedActivities, {
        serverSecret: SERVER_SECRET,
        tenantId: TENANT_ID,
      });
      onHeads(heads);
    } catch (err) {
      log('worker', `reconciliación de cola falló: ${sanitizeError(err)}`);
    }
  }
  await requeueExpired(false);
  await recoverStaleDelegations();
}

function startReactiveSubscription() {
  if (!REACTIVE || !reactiveClient) return;

  headsSubscription = reactiveClient.onUpdate(
    api.nextQueuedActivities,
    { serverSecret: SERVER_SECRET, tenantId: TENANT_ID },
    onHeads,
    (err) => log('worker', `suscripción de cola falló: ${sanitizeError(err)}`)
  );

  connectionSubscription = reactiveClient.client.subscribeToConnectionState((state) => {
    if (state.isWebSocketConnected) {
      if (!wasConnected) {
        wasConnected = true;
        log(
          'worker',
          `WebSocket conectado (connectionCount=${state.connectionCount}, retries=${state.connectionRetries})`
        );
        void reconcile();
      }
      return;
    }
    if (wasConnected) {
      wasConnected = false;
      log('worker', 'WebSocket desconectado; se espera reconexión automática.');
    }
  });
}

async function heartbeat(force = false) {
  if (!force && Date.now() - lastHeartbeat < HEARTBEAT_MS) return;
  lastHeartbeat = Date.now();

  const connections = selected.map((harness) => ({
    connectionId: harness,
    harnessType: harness,
    executing: busy[harness] === true,
    isMock: false,
  }));

  if (BATCH_HEARTBEAT) {
    try {
      await client.mutation(api.pingConnections, {
        serverSecret: SERVER_SECRET,
        tenantId: TENANT_ID,
        connections,
      });
      stats.heartbeats += 1;
      return;
    } catch (err) {
      // Rollback/backend viejo: si la mutation agrupada no existe, cae a la legacy.
      if (!/Could not find public function/i.test(sanitizeError(err))) {
        log('worker', `heartbeat agrupado falló: ${sanitizeError(err)}`);
        return;
      }
      log('worker', 'pingConnections no existe en el backend; usando heartbeat legacy.');
    }
  }

  await Promise.all(
    connections.map(async (connection) => {
      try {
        await client.mutation(api.pingConnection, {
          serverSecret: SERVER_SECRET,
          connectionId: connection.connectionId,
          tenantId: TENANT_ID,
          harnessType: connection.harnessType,
          executing: connection.executing,
          isMock: false,
        });
        stats.heartbeats += 1;
      } catch (err) {
        log(connection.connectionId, `heartbeat falló: ${sanitizeError(err)}`);
      }
    })
  );
}

/**
 * Scheduler periódico de metacognición: usa el runtime existente del worker.
 * El endpoint del Dashboard aplica cadencia/lease por agente; aquí solo se
 * descubren los objetivos habilitados y se disparan.
 */
async function runMetacognitionScheduler(force = false) {
  if (metacognitionRunning) return;
  if (!APP_URL || !DASHBOARD_TOKEN) {
    if (!metacognitionWarning) {
      console.log(
        'Aviso: scheduler de metacognición sin NEXT_PUBLIC_APP_URL/METACOGNITION_APP_URL o DASHBOARD_APP_TOKEN; se omite.'
      );
      metacognitionWarning = true;
    }
    return;
  }
  if (!force && Date.now() - lastMetacognitionAt < METACOGNITION_INTERVAL_MS) return;
  lastMetacognitionAt = Date.now();
  metacognitionRunning = true;

  try {
    let targets = [];
    try {
      targets = await client.query(anyApi.serverMetacognition.listEnabledMetacognitionTargetsServer, {
        serverSecret: SERVER_SECRET,
      });
    } catch (err) {
      log('metacognition', `no se pudieron listar objetivos: ${sanitizeError(err)}`);
      return;
    }

    for (const target of targets ?? []) {
      try {
        const res = await fetch(`${APP_URL}/api/orchestration/metacognition/run`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-dashboard-token': DASHBOARD_TOKEN,
          },
          body: JSON.stringify({ sessionId: target.sessionId, agentKey: target.agentKey }),
          signal: AbortSignal.timeout(45_000),
        });
        const text = await res.text();
        let payload = null;
        try {
          payload = JSON.parse(text);
        } catch {
          // respuesta no JSON: se registra el texto acotado
        }
        const result = payload?.results?.[0];
        log(
          'metacognition',
          `${target.agentKey}: ${res.status} ${
            result ? `${result.status}${result.reason ? ` (${result.reason})` : ''}` : text.slice(0, 120)
          }`
        );
      } catch (err) {
        log('metacognition', `${target.agentKey}: ${sanitizeError(err)}`);
      }
    }
  } finally {
    metacognitionRunning = false;
  }
}

async function claimNext(harness) {
  stats.claims += 1;
  const claimed = await client.mutation(api.claimNextHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    harnessType: harness,
    executionHarnessType: harness,
    workerId: WORKER_ID,
    leaseMs: LEASE_MS,
  });
  if (claimed) stats.claimHits += 1;
  return claimed;
}

async function finish(activity, status, result, error) {
  const outcome = await client.mutation(api.completeHarnessActivity, {
    serverSecret: SERVER_SECRET,
    tenantId: TENANT_ID,
    activityId: activity.activityId,
    status,
    workerId: WORKER_ID,
    ...(result !== undefined ? { result } : {}),
    ...(error ? { error } : {}),
  });
  stats.completed += 1;
  return outcome;
}

async function loadProspectingHistory() {
  try {
    const rows = await client.query(api.listHarnessActivities, {
      serverSecret: SERVER_SECRET,
      tenantId: TENANT_ID,
      harnessType: 'prospecting',
      status: 'completed',
      includeResult: true,
      limit: 50,
    });
    const handles = new Set();
    for (const row of rows ?? []) {
      const result = row?.result ?? {};
      // El adapter adicional guarda todos los verificados en `items`; el original
      // guarda top 5 en `items`, todos en `verified` y el histórico acumulado.
      for (const collection of [result.items, result.verified, result.history]) {
        if (!Array.isArray(collection)) continue;
        for (const item of collection) {
          if (typeof item === 'string') handles.add(item);
          else if (item && typeof item.handle === 'string') handles.add(item.handle);
        }
      }
    }
    return [...handles];
  } catch {
    return [];
  }
}

/** Emite un evento por cada prospecto del top 5 (reutiliza `prospecto.verificado` del trabajo previo). */
async function emitProspectEvents(activity, result) {
  // Solo el top 5 genera eventos; el resto queda en el resultado persistido.
  const items = Array.isArray(result?.items) ? result.items.slice(0, 5) : [];
  for (const prospect of items) {
    if (!prospect || typeof prospect.handle !== 'string') continue;
    try {
      await client.mutation(api.ingestEvent, {
        serverSecret: SERVER_SECRET,
        version: 'v1.0',
        tenantId: TENANT_ID,
        workspaceId: WORKSPACE_ID,
        runId: activity.runId,
        eventType: 'prospecto.verificado',
        payload: { ...prospect, runId: activity.runId, activityId: activity.activityId, isMock: false },
        idempotencyKey: `prospecto_${activity.activityId}_${prospect.handle}`,
        humanApprovalRequired: false,
        activityId: activity.activityId,
        ...(activity.organizationId ? { organizationId: activity.organizationId } : {}),
        ...(activity.sessionId ? { sessionId: activity.sessionId } : {}),
      });
    } catch (err) {
      log('prospecting', `no se pudo emitir prospecto.verificado de @${prospect.handle}: ${sanitizeError(err)}`, activity.activityId);
    }
  }
}

async function processOne(harness) {
  const activity = await claimNext(harness);
  if (!activity) return false;

  const adapter = ACTIVITY_ADAPTERS[activity.activity];
  if (!adapter) {
    await finish(activity, 'failed', undefined, `No existe adaptador para la actividad '${activity.activity}'.`);
    return true;
  }

  busy[harness] = true;
  await heartbeat(true);
  const started = Date.now();
  log(harness, `ejecutando '${activity.activity}'`, activity.activityId);

  try {
    if (harness === 'prospecting') activity.history = await loadProspectingHistory();
    const ctx = {
      log: (message) => log(harness, message, activity.activityId),
      tenantId: TENANT_ID,
      workspaceId: WORKSPACE_ID,
      organizationId: activity.organizationId,
      sessionId: activity.sessionId,
      missionId: activity.missionId,
      activityId: activity.activityId,
      agentKey: activity.agentKey ?? (harness === 'prospecting' ? 'prospecting' : undefined),
      harnessType: activity.executionHarnessType ?? harness,
      serverSecret: SERVER_SECRET,
      convex: client,
      anyApi,
      history: activity.history ?? [],
      signal: undefined,
    };
    const result = await adapter(activity.input ?? {}, ctx);
    if (result?.deferredActivity === true) {
      // P3.2 — el runner cierra la actividad con el estado real del run.
      log(harness, `actividad diferida al runner de la delegación`, activity.activityId);
    } else {
      if (harness === 'prospecting') await emitProspectEvents(activity, result);
      await finish(activity, 'completed', result);
      const ms = Date.now() - started;
      const summary = result?.summary ? JSON.stringify(result.summary) : 'sin summary';
      log(harness, `completada en ${ms} ms · ${summary}`, activity.activityId);
      if (harness === 'prospecting' && result?.note) log(harness, `nota: ${result.note}`, activity.activityId);
    }
  } catch (err) {
    const blocked = err instanceof AdapterBlockedError;
    const status = blocked ? 'blocked' : 'failed';
    const message = sanitizeError(err);
    try {
      await finish(activity, status, undefined, message);
    } catch (finishErr) {
      log(harness, `no se pudo cerrar la actividad: ${sanitizeError(finishErr)}`, activity.activityId);
    }
    log(harness, `${status}: ${message}`, activity.activityId);
  } finally {
    busy[harness] = false;
    await heartbeat(true);
  }
  return true;
}

async function drainOnce() {
  let processed = 0;
  for (let round = 0; round < 20; round += 1) {
    let did = false;
    for (const harness of selected) {
      while (processed < 50 && (await processOne(harness))) {
        processed += 1;
        did = true;
      }
    }
    if (!did) break;
  }
  return processed;
}

async function shutdown() {
  console.log(`worker stats: ${JSON.stringify({ ...stats, mode: MODE, workerId: WORKER_ID })}`);
  try {
    if (headsSubscription) headsSubscription();
    if (connectionSubscription) connectionSubscription();
  } catch {
    // best effort
  }
  if (reactiveClient) {
    try {
      await reactiveClient.close();
    } catch {
      // best effort
    }
  }
}

async function main() {
  console.log(
    `harness-worker · ${ONCE ? 'once' : 'daemon'} · mode: ${MODE} · worker: ${WORKER_ID} · arneses: ${selected.join(', ')}`
  );
  console.log(
    `Convex: ${CONVEX_URL.replace(/^https?:\/\//, '').split('.')[0]}… · tenant: ${TENANT_ID} · workspace: ${WORKSPACE_ID}`
  );
  console.log(
    `heartbeat: ${HEARTBEAT_MS} ms · fallback: ${FALLBACK_MS} ms · lease: ${LEASE_MS} ms · batchHeartbeat: ${BATCH_HEARTBEAT}`
  );
  if (selected.includes('prospecting') && !process.env.GITHUB_TOKEN) {
    console.log('Aviso: sin GITHUB_TOKEN la prospección usará el límite anónimo (2 búsquedas / 8 candidatos).');
  }

  await heartbeat(true);
  await recoverLegacyLanes();
  await requeueExpired(true);
  await reconcile();
  if (ONCE) {
    await runMetacognitionScheduler(true);
    const processed = await drainOnce();
    console.log(`once: ${processed} actividad(es) procesada(s).`);
    await shutdown();
    return;
  }

  startReactiveSubscription();
  void runMetacognitionScheduler(true);

  while (!stopping) {
    await heartbeat();
    void runMetacognitionScheduler();

    let did = false;
    const targets = REACTIVE ? [...pendingHarnesses] : selected;
    pendingHarnesses.clear();

    for (const harness of targets) {
      if (stopping) break;
      try {
        const claimed = await processOne(harness);
        if (claimed) {
          did = true;
          // Drena la cola sin esperar otra notificación; si se vacía, el siguiente
          // claim devuelve null y el loop vuelve a esperar.
          if (REACTIVE) pendingHarnesses.add(harness);
        }
      } catch (err) {
        log(harness, `error en el bucle: ${sanitizeError(err)}`);
      }
    }

    if (did) continue;

    if (REACTIVE) {
      if (Date.now() - lastReconcileAt >= FALLBACK_MS) await reconcile();
      await waitForWake(Math.min(HEARTBEAT_MS, FALLBACK_MS));
    } else {
      await sleep(INTERVAL_MS);
    }
  }

  console.log('worker detenido.');
  await shutdown();
}

function requestStop(signal) {
  stopping = true;
  wakeUp();
  console.log(`\n${signal}: terminando la actividad en curso antes de salir…`);
}

process.on('SIGINT', () => requestStop('SIGINT'));
process.on('SIGTERM', () => requestStop('SIGTERM'));

main().catch(async (err) => {
  console.error('ERROR fatal del worker:', sanitizeError(err));
  await shutdown();
  process.exit(1);
});

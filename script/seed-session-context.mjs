#!/usr/bin/env node
/**
 * Datos de validación para F1 (MCP de solo lectura) en DEV.
 *
 *   node script/seed-session-context.mjs \
 *     --session-id=<id> --agent-key=marketing
 *
 * Hace tres cosas, todas con mutaciones existentes:
 *   1. define la intención estratégica (si falta) y la particular de marketing;
 *   2. asigna UNA actividad real de marketing (site_audit);
 *   3. registra la traza `agentToolCalls` que vincula esa actividad a la sesión.
 *
 * Así el MCP puede demostrar resultados reales sin relajar el aislamiento.
 * No crea sistemas nuevos; no toca producción (usa .env.local).
 */
import { ConvexHttpClient } from 'convex/browser';

try {
  process.loadEnvFile('.env.local');
} catch {
  // variables del entorno
}

function argValue(name) {
  const prefix = `${name}=`;
  const hit = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : '';
}

const sessionId = argValue('--session-id').trim();
const agentKey = argValue('--agent-key').trim() || 'marketing';
const harnessType = argValue('--harness').trim() || 'marketing';
const activity = argValue('--activity').trim() || 'site_audit';
const targetUrl = argValue('--url').trim() || 'https://avril.systems';
const dryRun = process.argv.includes('--dry-run');

const strategic =
  argValue('--strategic').trim() ||
  'Operar Avril y MotusDAO con un orquestador y cuatro arneses: marketing, distribución y prospección con evidencia real. Validar el MCP externo en dev sin publicar ni enviar nada.';
const marketingIntention =
  'Auditar las páginas públicas de Avril y producir material listo para revisión humana, sin publicar.';

if (!sessionId) {
  console.error('ERROR: falta --session-id');
  process.exit(1);
}

const url = process.env.CONVEX_URL || process.env.NEXT_PUBLIC_CONVEX_URL;
const serverSecret = process.env.CONVEX_SERVER_SECRET;
const tenantId = process.env.SWARMY_TENANT_ID;
const workspaceId = process.env.SWARMY_WORKSPACE_ID;
if (!url || !serverSecret || !tenantId || !workspaceId) {
  console.error('ERROR: faltan CONVEX_URL/SECRET/SWARMY_TENANT_ID/SWARMY_WORKSPACE_ID en .env.local');
  process.exit(1);
}

const client = new ConvexHttpClient(url);
console.log(`Convex: ${new URL(url).host} · tenant=${tenantId} · session=${sessionId}`);

const session = await client.query('serverOrchestration:getSessionServer', { sessionId, serverSecret });
if (!session) {
  console.error('ERROR: la sesión no existe.');
  process.exit(1);
}
console.log(`Empresa: ${session.companyName ?? session.chatTitle ?? '(sin nombre)'}`);

const agents = await client.query('serverOrchestration:listSessionAgentsServer', { sessionId, serverSecret });
const agent = agents.find((entry) => entry.agentKey === agentKey);
if (!agent) {
  console.error(`ERROR: ${agentKey} no existe en la sesión.`);
  process.exit(1);
}

const chat = await client.query('serverAgentChats:getAgentChatServer', {
  sessionId,
  agentKey,
  serverSecret,
});
if (!chat?.chatId) {
  console.error(`ERROR: ${agentKey} no tiene hilo de agente.`);
  process.exit(1);
}

const intentions = await client.query('serverIntentions:getIntentionsServer', { sessionId, serverSecret });
if (!intentions?.strategic) {
  if (dryRun) {
    console.log('[dry-run] definiría intención estratégica + marketing');
  } else {
    await client.mutation('serverIntentions:setStrategyServer', {
      sessionId,
      strategic,
      harnessIntentions: [{ harnessType: 'marketing', body: marketingIntention }],
      source: 'user',
      updatedBy: 'seed:mcp',
      serverSecret,
    });
    console.log('Intención estratégica y particular de marketing definidas.');
  }
} else {
  console.log('La sesión ya tiene intención estratégica; no se sobrescribe.');
}

if (dryRun) {
  console.log('[dry-run] asignaría', harnessType, activity, 'y registraría la traza. Fin.');
  process.exit(0);
}

const input = harnessType === 'marketing' ? { url: targetUrl } : {};
const assigned = await client.mutation('serverOrchestration:assignHarnessActivity', {
  tenantId,
  workspaceId,
  harnessType,
  activity,
  title: `Validación MCP · ${activity}`,
  input,
  createdBy: 'seed:mcp',
  serverSecret,
});

await client.mutation('serverAgentChats:recordAgentToolCallServer', {
  chatId: chat.chatId,
  sessionId,
  agentKey,
  tool: 'assign_activity',
  args: { harnessType, activity, input },
  ok: true,
  runId: assigned.runId,
  activityId: assigned.activityId,
  serverSecret,
});

console.log(`Actividad asignada: ${assigned.activityId} (run ${assigned.runId})`);
console.log('Traza registrada en el hilo de', agentKey);
console.log('El worker la ejecutará; luego consultá el resultado por MCP.');

/**
 * Ejecución server-only de las tools de lectura del orquestador (S02a).
 *
 * Todo sale de fuentes reales:
 *   - Swarmy (`swarmyServer`): eventos por run, actividades de la cola, heartbeats.
 *   - Convex de la app (`convexServer`): agentes de la sesión.
 *
 * Nunca hay side effects: no asigna actividades, no pausa/detiene agentes.
 * Si falta configuración o el backend falla, devuelve un error explícito
 * (la UI/modelo lo dice tal cual; no se inventan datos).
 */
import { HARNESS_TYPES, isActivityForHarness, isHarnessType } from '@/convex/lib/harnessActivities';
import {
  BLUEPRINT_SECTIONS,
  getSectionDef,
  normalizeAgentSectionInput,
  STATUS_LABELS,
} from '@/convex/lib/blueprint';
import { getWorkspaceBlueprint, saveAgentBlueprintSections } from '@/src/lib/blueprintServer';
import { assessHarnessContractsForSession } from '@/src/modules/harness/readinessServer';
import { isHarnessKey } from '@/convex/lib/harnessContracts';
import type { OrchestratorRequirement } from '@/src/modules/harness/readiness';
import { consultAgent } from '@/src/modules/communication/consult';
import {
  createAgentMission,
  getActiveAgentMission,
  getAgentMission,
  listAgentMissions,
} from '@/src/lib/missionServer';
import {
  cancelAgentDelegation,
  createAgentDelegation,
  getAgentDelegation,
  type AgentDelegation,
} from '@/src/lib/delegationServer';
import {
  appendCommunicationEvent,
  createAgentMessage,
  listAgentMessages,
  recordCommunicationTrace,
} from '@/src/lib/communicationServer';
import {
  addTaskComment,
  addTaskEvidence,
  createObjective,
  createPlan,
  createTask,
  getOperatingStateForAgent,
  moveTask,
  updateObjectiveMetric,
  updateTask,
} from '@/src/lib/tasksServer';
import { aggregateRecords, createCollection, getCollection, listCollections, measureObjective, queryRecords, updateRecord, upsertRecord } from '@/src/lib/dataServer';
import { isDataFieldType, slugifyDataKey, type DataFieldType, type DataFilter } from '@/convex/lib/dataTypes';
import { connectMcp } from '@/src/lib/mcpClient';
import type { McpTool } from '@/src/lib/mcpClient';
import {
  getSessionIntentions,
  listOrchestrationAgents,
  setSessionHarnessIntention,
  setSessionStrategy,
} from '@/src/lib/convexServer';
import { HarnessInputError, normalizeActivityInput } from '@/src/lib/harnessInput';
import {
  assignHarnessActivity,
  enqueueExtensionInvocation,
  getHarnessActivityResult,
  getHarnessConnections,
  getRunEvents,
  isSafeId,
  listSessionExtensions,
  listTenantActivities,
  sendRunCommand,
  SwarmyConfigError,
} from '@/src/lib/swarmyServer';
import type { HarnessActivityRow } from '@/src/lib/swarmyServer';
import { normalizeHarnessIntentions } from './intentionArgs';
import { activeAgentKeysFromAgents, activeHarnessKeysFromAgents, partitionHarnessIntentions } from './activeTeam.ts';
import { activityStatusLabel, describeToolFailureForUser, sanitizeToolError } from './toolErrors.ts';
import { summarizeStrategyChange } from './intentionResults.ts';
import { canEditSpecialistTask, isUnassignedTask } from './taskAccess';
import { validateToolArgs, toolValidationMessage } from './toolSchema';
import { formatHarnessContracts } from './harnessContractSummary.ts';
import { getAgentTool, toolsForAgent } from './toolCatalog';
import { baseToolNamesForRole, MAX_LOADED_TOOLS, selectAgentTools } from './toolSelection.ts';
import { toolInputSchema } from './toolSchema';
import { readToolArtifact } from '../memory/toolArtifacts.ts';
import type { ToolCall } from './toolProtocol';

export type AgentToolOutcome =
  | { tool: string; ok: true; data: unknown }
  | { tool: string; ok: false; error: string };

async function requireDataReadable(organizationId: string | null | undefined, collectionKey: string) {
  if (!organizationId) throw new Error('Falta la organización de la sesión.');
  const detail = await getCollection(organizationId, collectionKey);
  if (detail.agentAccess === 'none') {
    throw new Error('DATA_ACCESS_DENIED: El agente no tiene acceso a esta colección.');
  }
  return detail;
}

const MAX_ITEMS = 20;
const STALE_MS = 60_000;
const MAX_INTENTION_CHARS = 600;
const ACTIVITY_STATUSES = ['queued', 'running', 'completed', 'failed', 'blocked', 'cancelled'] as const;

type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

/** Espera máxima al worker cuando el agente invoca una capacidad. */
const CAPABILITY_WAIT_MS = 20_000;
/** Espera máxima permitida en get_activity_result.waitMs. */
const ACTIVITY_MAX_WAIT_MS = 10_000;
const ACTIVITY_POLL_MS = 400;
const TERMINAL_ACTIVITY_STATUSES = new Set<ActivityStatus>(['completed', 'failed', 'blocked', 'cancelled']);
/** Caché corta de tools/list por endpoint mientras sirve el proceso. */
const EXTENSION_TOOLS_CACHE_MS = 5 * 60_000;
const MAX_EXTENSION_TOOLS = 6;
const MAX_TOOL_SCHEMA_CHARS = 4_000;

const extensionToolsCache = new Map<string, { at: number; tools: McpTool[] }>();

type NativeToolSchema = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown> | null;
};

/**
 * Esquemas de las tools nativas (se ejecutan con código propio, sin MCP).
 * Debe coincidir con `script/harness-activity-adapters.mjs`.
 */
const NATIVE_TOOLS: Record<string, NativeToolSchema> = {
  fetch_url: {
    name: 'fetch_url',
    description:
      'Descarga una URL pública http(s), valida que no sea privada y devuelve el texto visible de la página.',
    inputSchema: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL pública http(s) a leer.' },
        max_length: { type: 'number', description: 'Máximo de caracteres del texto devuelto.' },
      },
      required: ['url'],
      additionalProperties: false,
    },
  },
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asWaitMs(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(ACTIVITY_MAX_WAIT_MS, Math.max(0, Math.trunc(n)));
}

/** Sondea una actividad hasta que termina o vence la espera (sin side effects). */
async function waitForActivity(
  activityId: string,
  waitMs: number
): Promise<{ row: HarnessActivityRow | null; waitedMs: number }> {
  const started = Date.now();
  let row = await getHarnessActivityResult({ activityId });
  while (
    row &&
    !TERMINAL_ACTIVITY_STATUSES.has(row.status) &&
    Date.now() - started < waitMs
  ) {
    await sleep(ACTIVITY_POLL_MS);
    row = await getHarnessActivityResult({ activityId });
  }
  return { row, waitedMs: Date.now() - started };
}

function compactSchema(schema: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!schema) return null;
  if (JSON.stringify(schema).length <= MAX_TOOL_SCHEMA_CHARS) return schema;
  return {
    type: schema.type ?? 'object',
    properties: schema.properties ?? {},
    required: schema.required ?? [],
    note: 'Esquema truncado por tamaño; usa los nombres de argumentos listados.',
  };
}

function compactMcpTool(tool: McpTool) {
  return {
    name: tool.name,
    ...(tool.title ? { title: tool.title } : {}),
    description: String(tool.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 400),
    inputSchema: compactSchema(tool.inputSchema as Record<string, unknown> | undefined),
    ...(tool.annotations?.readOnlyHint === true ? { readOnly: true } : {}),
  };
}

async function listEndpointTools(
  endpoint: string,
  cacheKey: string,
): Promise<{ ok: true; tools: McpTool[] } | { ok: false; error: string }> {
  const cached = extensionToolsCache.get(cacheKey);
  if (cached && Date.now() - cached.at < EXTENSION_TOOLS_CACHE_MS) {
    return { ok: true, tools: cached.tools };
  }

  const connection = await connectMcp(endpoint, 8_000);
  if (!connection.ok) {
    return { ok: false, error: `MCP ${connection.kind ?? 'error'}: ${connection.message}` };
  }
  const listed = await connection.data.listTools();
  if (!listed.ok) {
    return { ok: false, error: `tools/list ${listed.kind ?? 'error'}: ${listed.message}` };
  }
  extensionToolsCache.set(cacheKey, { at: Date.now(), tools: listed.data });
  return { ok: true, tools: listed.data };
}

function asString(value: unknown, max = 256): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function asNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

function asPlanTextList(value: unknown, max = 20): string[] {
  const entries = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as any).items)
      ? (value as any).items
      : value && typeof value === 'object'
        ? Object.entries(value as Record<string, unknown>).map(([key, entry]) =>
            typeof entry === 'string' || typeof entry === 'number' || typeof entry === 'boolean'
              ? `${key}: ${entry}`
              : entry
          )
        : [];
  return entries
    .map((entry: unknown) => {
      if (typeof entry === 'string') return entry.trim();
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return '';
      const record = entry as Record<string, unknown>;
      const label =
        (typeof record.label === 'string' && record.label) ||
        (typeof record.title === 'string' && record.title) ||
        (typeof record.name === 'string' && record.name) ||
        (typeof record.metric === 'string' && record.metric) ||
        (typeof record.key === 'string' && record.key) ||
        '';
      const detail =
        (typeof record.reason === 'string' && record.reason) ||
        (typeof record.mitigation === 'string' && record.mitigation) ||
        (typeof record.description === 'string' && record.description) ||
        (typeof record.method === 'string' && record.method) ||
        '';
      return [label, detail].filter(Boolean).join(' — ');
    })
    .filter(Boolean)
    .slice(0, max);
}

function asStringArrayValue(value: unknown, max = 20): string[] {
  return Array.isArray(value)
    ? value
        .filter((entry): entry is string => typeof entry === 'string')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];
}

function asLimit(value: unknown, fallback = 20): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(50, Math.max(1, Math.trunc(n)));
}

function compactActivity(row: HarnessActivityRow) {
  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    status: row.status,
    error: row.error ?? null,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
  };
}

async function runOverview(runId: string, scope: ActivityReadScope) {
  const { organizationId, sessionId } = requireActivityReadScope(scope);
  const activities = await listTenantActivities({
    organizationId,
    sessionId,
    runId,
    includeResult: false,
    limit: MAX_ITEMS,
  });
  // El run debe pertenecer a esta organización y sesión; si no tiene ninguna
  // actividad aquí, no se consultan ni se devuelven sus eventos.
  if (!activities.length) throw new Error('Run fuera de tu organización o sesión.');

  const events = await getRunEvents(runId);

  const eventsByType: Record<string, number> = {};
  for (const event of events) {
    eventsByType[event.type] = (eventsByType[event.type] ?? 0) + 1;
  }

  const recentErrors = events
    .filter((event) => event.type === 'error.reported')
    .slice(-5)
    .map((event) => ({ at: event.createdAt, payload: event.payload ?? null }));

  return {
    runId,
    eventCount: events.length,
    firstAt: events[0]?.createdAt ?? null,
    lastAt: events[events.length - 1]?.createdAt ?? null,
    lastType: events[events.length - 1]?.type ?? null,
    eventsByType,
    recentErrors,
    activities: activities.slice(0, MAX_ITEMS).map(compactActivity),
  };
}

type ActivityReadScope = {
  organizationId?: string | null;
  sessionId: string;
  harnessType?: string | null;
};

/**
 * Scope obligatorio de lectura: organización y sesión autenticadas. Dentro de
 * la sesión se permite leer otros arneses (solo lectura); nunca otra sesión.
 */
function requireActivityReadScope(scope: ActivityReadScope) {
  const organizationId = String(scope.organizationId ?? '').trim();
  const sessionId = String(scope.sessionId ?? '').trim();
  if (!organizationId) throw new Error('Falta la organización autenticada de la sesión.');
  if (!sessionId) throw new Error('Falta la sesión autenticada.');
  return { organizationId, sessionId };
}

async function listActivities(args: Record<string, unknown>, scope: ActivityReadScope) {
  const { organizationId, sessionId } = requireActivityReadScope(scope);
  const runId = asString(args.runId);
  if (runId !== undefined && !isSafeId(runId)) {
    throw new Error('runId inválido.');
  }

  const requestedHarness = asString(args.harnessType);
  if (requestedHarness !== undefined && !isHarnessType(requestedHarness)) {
    throw new Error(`harnessType inválido (${HARNESS_TYPES.join(' | ')}).`);
  }
  // Sin filtro explícito se conserva el arnés propio; con filtro se permite
  // leer otro arnés de la misma sesión, siempre en solo lectura.
  const harnessType = requestedHarness ?? scope.harnessType ?? undefined;

  const statusRaw = asString(args.status);
  if (statusRaw !== undefined && !ACTIVITY_STATUSES.includes(statusRaw as ActivityStatus)) {
    throw new Error(`status inválido (${ACTIVITY_STATUSES.join(' | ')}).`);
  }

  const rows = await listTenantActivities({
    organizationId,
    sessionId,
    ...(runId ? { runId } : {}),
    ...(harnessType ? { harnessType } : {}),
    ...(statusRaw ? { status: statusRaw as ActivityStatus } : {}),
    includeResult: false,
    limit: asLimit(args.limit),
  });

  return {
    count: rows.length,
    activities: rows.map(compactActivity),
  };
}

async function harnessHealth() {
  const connections = await getHarnessConnections();
  const now = Date.now();

  const harnesses = connections.map((connection) => {
    const meta =
      connection.meta && typeof connection.meta === 'object' && !Array.isArray(connection.meta)
        ? (connection.meta as Record<string, unknown>)
        : {};
    const lastHeartbeat = typeof meta.lastHeartbeatAt === 'number' ? meta.lastHeartbeatAt : null;

    return {
      agentKey: connection.agentKey,
      harness: connection.name,
      status: connection.status,
      connected: typeof meta.connected === 'boolean' ? meta.connected : null,
      executing: typeof meta.executing === 'boolean' ? meta.executing : null,
      lastHeartbeatAt: lastHeartbeat !== null ? new Date(lastHeartbeat).toISOString() : null,
      stale: lastHeartbeat !== null ? now - lastHeartbeat > STALE_MS : null,
      isMock: typeof meta.isMock === 'boolean' ? meta.isMock : null,
    };
  });

  return {
    checkedAt: new Date(now).toISOString(),
    staleAfterMs: STALE_MS,
    count: harnesses.length,
    harnesses,
  };
}

async function listAgents(sessionId: string) {
  const rows = await listOrchestrationAgents({ sessionId });
  const agents = (rows ?? []).map((agent: any) => ({
    agentKey: agent.agentKey,
    name: agent.name,
    role: agent.role ?? null,
    status: agent.status,
    parentAgentKey: agent.parentAgentKey ?? null,
    updatedAt: agent.updatedAt ?? null,
  }));

  return { sessionId, count: agents.length, agents };
}

async function getSessionAgentsLite(sessionId: string): Promise<Array<{
  agentKey: string;
  name?: string;
  role?: string | null;
  status?: string | null;
  meta?: unknown;
}>> {
  const rows = (await listOrchestrationAgents({ sessionId })) as Array<{
    agentKey: string;
    name?: string;
    role?: string | null;
    status?: string | null;
    meta?: unknown;
  }>;
  return rows ?? [];
}

async function getActiveHarnessKeySet(sessionId: string): Promise<Set<string>> {
  return new Set(activeHarnessKeysFromAgents(await getSessionAgentsLite(sessionId)));
}

async function getActiveAgentKeySet(sessionId: string): Promise<Set<string>> {
  return new Set(activeAgentKeysFromAgents(await getSessionAgentsLite(sessionId)));
}

async function getActivityResult(args: Record<string, unknown>, scope: ActivityReadScope) {
  const { organizationId, sessionId } = requireActivityReadScope(scope);
  const activityId = asString(args.activityId);
  if (!isSafeId(activityId)) throw new Error('activityId inválido o ausente.');

  const waitMs = asWaitMs(args.waitMs, 0);
  const { row, waitedMs } = await waitForActivity(activityId, waitMs);
  if (!row) throw new Error('Actividad no encontrada.');
  // Solo lectura dentro de la misma organización y sesión: el arnés puede ser
  // distinto, la organización y la sesión nunca.
  if (
    String(row.organizationId ?? '') !== organizationId ||
    String(row.sessionId ?? '') !== sessionId
  ) {
    throw new Error('Actividad fuera de tu organización o sesión.');
  }

  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    status: row.status,
    error: row.error ?? null,
    createdAt: row.createdAt,
    finishedAt: row.finishedAt ?? null,
    summary: row.summary ?? null,
    result: row.result ?? null,
    resultChars: JSON.stringify(row.result ?? null).length,
    waitedMs,
  };
}

/**
 * Tools reales de las capacidades asignadas al agente.
 *
 * - MCP: `tools/list` en vivo contra el endpoint registrado (caché corta).
 * - Nativas: esquema declarado en `NATIVE_TOOLS`.
 *
 * Nunca ejecuta nada; solo describe lo que el agente ya tiene permitido.
 */
async function listExtensionTools(
  context: {
    sessionId: string;
    agentKey?: string;
    actorAddress?: string | null;
    organizationId?: string | null;
  },
  args: Record<string, unknown>
) {
  if (!context.actorAddress) {
    throw new Error('Esta herramienta requiere sesión de operador verificada.');
  }

  const rows = await listSessionExtensions({
    sessionId: context.sessionId,
    agentKey: context.agentKey ?? 'agent',
    actorAddress: context.actorAddress,
  });

  const requested = asString(args.extensionKey, 64);
  const selected = requested ? rows.filter((row) => row.key === requested) : rows;
  if (requested && selected.length === 0) {
    throw new Error(`La capacidad '${requested}' no está asignada a este agente.`);
  }

  const extensions = [];
  for (const row of selected.slice(0, MAX_EXTENSION_TOOLS)) {
    const enabled = row.extensionEnabled && row.assignmentEnabled;
    const base = {
      key: row.key,
      name: row.name,
      type: row.type,
      enabled,
      allowedTools: row.allowedTools,
    };

    if (!enabled) {
      extensions.push({ ...base, tools: [], note: 'Capacidad deshabilitada; no se puede invocar.' });
      continue;
    }

    if (row.type === 'tool') {
      const tools = row.allowedTools.slice(0, MAX_EXTENSION_TOOLS).map(
        (name) =>
          NATIVE_TOOLS[name] ?? {
            name,
            description: 'Tool nativa sin esquema registrado en el servidor.',
            inputSchema: null,
          }
      );
      extensions.push({ ...base, transport: 'native', tools });
      continue;
    }

    if (!row.endpointUrl) {
      extensions.push({ ...base, transport: 'mcp', tools: [], error: 'La capacidad no tiene endpoint configurado.' });
      continue;
    }

    const listed = await listEndpointTools(
      row.endpointUrl,
      `${context.organizationId ?? 'org'}:${row.extensionId}:${row.endpointUrl}`,
    );
    if (!listed.ok) {
      extensions.push({ ...base, transport: 'mcp', tools: [], error: listed.error });
      continue;
    }

    const allowed = new Set(row.allowedTools);
    const tools = listed.tools
      .filter((tool) => allowed.has(tool.name))
      .slice(0, MAX_EXTENSION_TOOLS)
      .map(compactMcpTool);
    extensions.push({ ...base, transport: 'mcp', tools });
  }

  return {
    count: extensions.length,
    extensions,
    ...(extensions.length
      ? {}
      : { note: 'No tienes capacidades asignadas en esta sesión. No inventes capacidades ni resultados.' }),
  };
}

/** Ejecuta una tool de LECTURA ya validada por `parseToolCall`. Las de escritura se rechazan. */
export async function executeAgentTool(
  call: ToolCall,
  context: {
    sessionId: string;
    chatId?: string;
    harnessType?: string | null;
    agentKey?: string;
    actorAddress?: string | null;
    organizationId?: string | null;
    /** Tools que el turno ya cargó con `load_tools`; se suman a las base. */
    loadedTools?: string[];
    /** Tools usadas recientemente en el hilo; también forman parte del set efectivo. */
    recentTools?: string[];
  }
): Promise<AgentToolOutcome> {
  const def = getAgentTool(call.tool);
  if (!def) {
    return { tool: String(call.tool), ok: false, error: `Herramienta desconocida: ${String(call.tool)}.` };
  }
  if (def.kind !== 'read') {
    return {
      tool: call.tool,
      ok: false,
      error: `La herramienta ${call.tool} requiere confirmación explícita del operador.`,
    };
  }

  try {
    switch (call.tool) {
      case 'run_overview': {
        const runId = asString(call.args.runId);
        if (!isSafeId(runId)) throw new Error('runId inválido o ausente.');
        return {
          tool: call.tool,
          ok: true,
          data: await runOverview(runId, {
            organizationId: context.organizationId,
            sessionId: context.sessionId,
          }),
        };
      }
      case 'get_intentions':
        return {
          tool: call.tool,
          ok: true,
          data: await getSessionIntentions({ sessionId: context.sessionId }),
        };
      case 'get_my_intention': {
        if (!context.harnessType) throw new Error('Solo un agente de arnés tiene intención particular.');
        const all = await getSessionIntentions({ sessionId: context.sessionId });
        return {
          tool: call.tool,
          ok: true,
          data: {
            strategic: all.strategic,
            particular: all.harness[context.harnessType] ?? null,
          },
        };
      }
      case 'get_activity_result':
        return {
          tool: call.tool,
          ok: true,
          data: await getActivityResult(call.args, {
            organizationId: context.organizationId,
            sessionId: context.sessionId,
            harnessType: context.harnessType,
          }),
        };
      case 'get_delegation_result': {
        const delegationId = asString(call.args.delegationId, 80);
        if (!delegationId) throw new Error('Falta delegationId.');
        const waitMs = Math.min(Math.max(asNumber(call.args.waitMs) ?? 0, 0), 10_000);
        const deadline = Date.now() + waitMs;
        let delegation: AgentDelegation | null = await getAgentDelegation(delegationId);
        while (delegation && !['completed', 'failed', 'cancelled', 'blocked'].includes(delegation.status) && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          delegation = await getAgentDelegation(delegationId);
        }
        if (!delegation) return { tool: call.tool, ok: false, error: 'Delegación no encontrada.' };
        return { tool: call.tool, ok: true, data: delegation };
      }
      case 'read_artifact': {
        if (!context.chatId) throw new Error('No hay chat al que pertenezca el artefacto.');
        const ref = asString(call.args.ref, 128);
        if (!ref) throw new Error('Falta la referencia (ref) del artefacto.');
        const slice = await readToolArtifact({
          scope: {
            chatId: context.chatId,
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
          },
          ref,
          offset: asNumber(call.args.offset) ?? 0,
          limit: asNumber(call.args.limit) ?? 2_000,
        });
        return { tool: call.tool, ok: true, data: slice };
      }
      case 'list_activities':
        return {
          tool: call.tool,
          ok: true,
          data: await listActivities(call.args, {
            organizationId: context.organizationId,
            sessionId: context.sessionId,
            harnessType: context.harnessType,
          }),
        };
      case 'harness_health':
        return { tool: call.tool, ok: true, data: await harnessHealth() };
      case 'list_extensions': {
        if (!context.actorAddress) {
          return { tool: call.tool, ok: false, error: 'Esta herramienta requiere sesión de operador verificada.' };
        }
        const rows = await listSessionExtensions({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            actorAddress: context.actorAddress,
          });
          return {
            tool: call.tool,
            ok: true,
            data: {
              extensions: rows.slice(0, MAX_ITEMS).map((row) => ({
                key: row.key,
                name: row.name,
                type: row.type,
                enabled: row.extensionEnabled && row.assignmentEnabled,
                allowedTools: row.allowedTools,
              })),
            },
          };
      }
      case 'list_extension_tools':
        return {
          tool: call.tool,
          ok: true,
          data: await listExtensionTools(
            {
              sessionId: context.sessionId,
              agentKey: context.agentKey,
              actorAddress: context.actorAddress,
              organizationId: context.organizationId,
            },
            call.args
          ),
        };
      case 'invoke_extension': {
        if (!context.actorAddress) {
          return { tool: call.tool, ok: false, error: 'Esta herramienta requiere sesión de operador verificada.' };
        }
        const extensionKey = asString(call.args.extensionKey, 64);
        const toolId = asString(call.args.toolId, 64);
        if (!extensionKey || !toolId) {
          return { tool: call.tool, ok: false, error: 'Faltan extensionKey y toolId.' };
        }
        const rows = await listSessionExtensions({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            actorAddress: context.actorAddress,
          });
          const extension = rows.find((row) => row.key === extensionKey);
          if (!extension) {
            return { tool: call.tool, ok: false, error: `La capacidad '${extensionKey}' no está asignada a este agente.` };
          }
          if (!extension.extensionEnabled || !extension.assignmentEnabled) {
            return { tool: call.tool, ok: false, error: `La capacidad '${extensionKey}' está deshabilitada.` };
          }
          if (!extension.allowedTools.includes(toolId)) {
            return { tool: call.tool, ok: false, error: `La tool '${toolId}' no está permitida para '${extensionKey}'.` };
          }
          const queued = await enqueueExtensionInvocation({
            sessionId: context.sessionId,
            agentKey: context.agentKey ?? 'agent',
            extensionId: extension.extensionId,
            toolId,
            args: (call.args.args as Record<string, unknown>) ?? {},
            actorAddress: context.actorAddress,
            harnessType: context.harnessType ?? undefined,
            forceNew: call.args.forceNew === 'true' || call.args.forceNew === true,
          });

          // La capacidad se ejecuta en la cola durable. Esperamos un poco al worker
          // para devolver el resultado real en el mismo turno; si no llega, el
          // agente puede consultarlo con get_activity_result.
          const { row, waitedMs } = await waitForActivity(queued.activityId, CAPABILITY_WAIT_MS);
          const status = row?.status ?? 'queued';

          if (row && status === 'completed') {
            return {
              tool: call.tool,
              ok: true,
              data: {
                ...queued,
                extensionKey,
                toolId,
                status,
                waitedMs,
                idempotent: queued.idempotent === true,
                summary: row.summary ?? null,
                result: row.result ?? null,
                note: queued.idempotent
                  ? 'Se reutilizó una solicitud equivalente ya pendiente/en ejecución. Este es el resultado real.'
                  : 'Capacidad ejecutada por el worker. Este es el resultado real.',
              },
            };
          }

          if (row && TERMINAL_ACTIVITY_STATUSES.has(status)) {
            return {
              tool: call.tool,
              ok: false,
              error: `La capacidad ${extensionKey}/${toolId} terminó en ${status}${
                row.error ? `: ${row.error}` : ''
              }.`,
            };
          }

          return {
            tool: call.tool,
            ok: true,
            data: {
              ...queued,
              extensionKey,
              toolId,
              status,
              waitedMs,
              idempotent: queued.idempotent === true,
              note: queued.idempotent
                ? 'Solicitud equivalente ya pendiente/en ejecución: se reutiliza esa actividad. No la presentes como completada.'
                : 'En cola: la ejecuta el worker. No la presentes como completada.',
            },
          };
      }
      case 'get_operating_state': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const includeDone = String(call.args.includeDone ?? 'true') !== 'false';
        const objectiveId = asString(call.args.objectiveId, 80);
        let tasks = board.tasks;
        if (context.harnessType) {
          tasks = tasks.filter(
            (task) =>
              canEditSpecialistTask(task, context.agentKey ?? context.harnessType!) ||
              (isUnassignedTask(task) && (task.columnCategory === 'backlog' || task.columnCategory === 'ready'))
          );
        }
        if (!includeDone) tasks = tasks.filter((task) => !task.isTerminal);
        if (objectiveId) tasks = tasks.filter((task) => task.objectiveId === objectiveId);
        const [activeMission, missions] = await Promise.all([
          getActiveAgentMission(context.sessionId).catch(() => null),
          listAgentMissions(context.sessionId, 5).catch(() => []),
        ]);
        return {
          tool: call.tool,
          ok: true,
          data: {
            sessionId: context.sessionId,
            columns: board.columns,
            tasks: tasks.slice(0, 80),
            plans: board.plans.slice(0, 5),
            objectives: board.objectives,
            agents: board.agents,
            // C2 — misión y presupuesto son un concepto separado de plan/objetivos.
            mission: activeMission,
            missions,
            legacyTaskCount: board.legacyTasks.length,
          },
        };
      }
    case 'get_mission_state': {
        const missionId = asString(call.args.missionId, 80);
        const activeMission = await getActiveAgentMission(context.sessionId).catch(() => null);
        const missions = missionId
          ? [await getAgentMission(missionId).catch(() => null)].filter(Boolean)
          : await listAgentMissions(context.sessionId, 10).catch(() => []);
        return {
          tool: call.tool,
          ok: true,
          data: {
            sessionId: context.sessionId,
            active: activeMission,
            missions,
            count: missions.length,
            note:
              'Plan y objetivos no autorizan gasto. Solo una misión activa con saldo permite delegar trabajo.',
          },
        };
      }    case 'get_company_blueprint': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        return {
          tool: call.tool,
          ok: true,
          data: await getWorkspaceBlueprint({
            organizationId: context.organizationId,
            sessionId: context.sessionId,
          }),
        };
      }
      case 'get_harness_contract': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        if (!context.actorAddress) throw new Error('Esta herramienta requiere sesión de operador verificada.');

        const requestedHarness = asString(call.args.harnessType, 40);
        if (requestedHarness && !isHarnessKey(requestedHarness)) {
          throw new Error(`harnessType inválido (${HARNESS_TYPES.join(' | ')}).`);
        }
        if (context.harnessType && requestedHarness && requestedHarness !== context.harnessType) {
          throw new Error('Solo puedes consultar el contrato de tu propio arnés.');
        }
        const harnessTypes = context.harnessType
          ? [context.harnessType as (typeof HARNESS_TYPES)[number]]
          : requestedHarness
            ? [requestedHarness as (typeof HARNESS_TYPES)[number]]
            : HARNESS_TYPES;

        const rawExtras = Array.isArray(call.args.additionalRequirements) ? call.args.additionalRequirements : [];
        const extras: OrchestratorRequirement[] = [];
        for (const entry of rawExtras.slice(0, 8)) {
          if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const record = entry as Record<string, unknown>;
          const kind = record.kind;
          if (kind !== 'knowledge' && kind !== 'capability' && kind !== 'input') continue;
          const key = asString(record.key, 80);
          if (!key) continue;
          extras.push({
            kind,
            key,
            ...(asString(record.label, 200) ? { label: asString(record.label, 200) } : {}),
            ...(asString(record.reason, 300) ? { reason: asString(record.reason, 300) } : {}),
            ...(asString(record.activity, 80) ? { activity: asString(record.activity, 80) } : {}),
            ...(record.required === true ? { required: true } : {}),
          });
        }
        if (extras.length && harnessTypes.length > 1) {
          throw new Error('Para additionalRequirements indica un harnessType concreto.');
        }

        const activity = asString(call.args.activity, 80);
        const harnesses = await assessHarnessContractsForSession({
          sessionId: context.sessionId,
          organizationId: context.organizationId,
          actorAddress: context.actorAddress,
          harnessTypes: [...harnessTypes],
          ...(extras.length ? { additionalRequirements: extras } : {}),
          ...(activity ? { requestedActivity: activity } : {}),
        });
        return {
          tool: call.tool,
          ok: true,
          data: { harnesses, scope: { harnessTypes, activity: activity ?? null, additionalRequirements: extras } },
        };
      }
    case 'list_agent_messages': {
        const direction = asString(call.args.direction, 20);
        if (
          direction !== 'inbox' &&
          direction !== 'sent' &&
          direction !== 'thread' &&
          direction !== 'session'
        ) {
          throw new Error('direction debe ser inbox, sent, thread o session.');
        }
        if (context.harnessType && direction === 'session') {
          throw new Error('Un arnés no puede leer toda la sesión; usa inbox, sent o thread.');
        }
        const requestedAgent = (asString(call.args.agentKey, 80) ?? context.harnessType ?? context.agentKey)?.toLowerCase();
        if (context.harnessType && requestedAgent && requestedAgent !== context.harnessType) {
          throw new Error('Solo puedes leer tus propios mensajes.');
        }
        const messages = await listAgentMessages({
          sessionId: context.sessionId,
          direction,
          ...(requestedAgent && (direction === 'inbox' || direction === 'sent')
            ? { agentKey: requestedAgent }
            : {}),
          ...(asString(call.args.threadId, 80) ? { threadId: asString(call.args.threadId, 80) } : {}),
          limit: Math.min(50, Math.max(1, Number(call.args.limit) || 20)),
        });
        if (
          context.harnessType &&
          direction === 'thread' &&
          !messages.some(
            (message) =>
              message.fromAgentKey === context.harnessType || message.toAgentKey === context.harnessType
          )
        ) {
          throw new Error('Ese hilo no incluye a tu arnés.');
        }
        return { tool: call.tool, ok: true, data: { direction, count: messages.length, messages } };
      }
      case 'list_agents': {
        if (!isSafeId(context.sessionId)) throw new Error('Sesión inválida.');
        return { tool: call.tool, ok: true, data: await listAgents(context.sessionId) };
      }
      case 'load_tools': {
        const raw = call.args.tools;
        const names = Array.from(
          new Set(
            Array.isArray(raw)
              ? raw.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim())
              : [],
          ),
        );
        if (!names.length) throw new Error('Falta tools con al menos un nombre.');
        const roleTools = toolsForAgent(context.harnessType ?? null, {
          orchestrator: !context.harnessType,
        });
        const allowed = new Set(roleTools.map((tool) => tool.name));
        // C2 — el set seleccionado reserva cupo para estas tools. El tope evita
        // desplazar a las esenciales del rol.
        const requested = names.slice(0, MAX_LOADED_TOOLS);
        const notSelected = names.slice(MAX_LOADED_TOOLS);
        const known = names.filter((name) => Boolean(getAgentTool(name)));
        const denied = known.filter((name) => !allowed.has(name as any));
        const unknown = names.filter((name) => !getAgentTool(name));
        const loaded = requested
          .filter((name) => allowed.has(name as any))
          .map((name) => getAgentTool(name))
          .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool));

        const role = {
          harnessType: context.harnessType ?? null,
          orchestrator: !context.harnessType,
        };
        const baseNames = baseToolNamesForRole(role).filter((name) => allowed.has(name as any));
        const previousLoaded = Array.from(new Set(context.loadedTools ?? [])).filter((name) =>
          allowed.has(name as any)
        );
        const loadedNames = loaded.map((tool) => tool.name);
        const effectiveTools = selectAgentTools({
          allTools: roleTools,
          harnessType: role.harnessType,
          orchestrator: role.orchestrator,
          loaded: [...previousLoaded, ...loadedNames],
          recent: context.recentTools ?? [],
        });
        const baseTools = baseNames
          .map((name) => getAgentTool(name as any))
          .filter((tool): tool is NonNullable<typeof tool> => Boolean(tool))
          .map((tool) => ({ name: tool.name, description: tool.description }));
        const effective = effectiveTools.map((tool) => ({
          name: tool.name,
          description: tool.description,
        }));

        return {
          tool: call.tool,
          ok: true,
          data: {
            // Compatibilidad: `tools` son solo las schemas recién cargadas.
            tools: loaded.map((tool) => ({
              name: tool.name,
              description: tool.description,
              args: tool.args,
              inputSchema: toolInputSchema(tool),
            })),
            baseTools,
            loadedTools: loadedNames,
            effectiveTools: effective,
            requested: names,
            missing: names.filter((name) => !loaded.some((tool) => tool.name === name)),
            denied,
            unknown,
            notSelected,
            note:
              'Las tools cargadas se SUMAN a las base del rol; no las sustituyen. ' +
              `Base disponible: ${baseTools.map((tool) => tool.name).join(', ') || 'ninguna'}. ` +
              `Efectivas tras esta carga: ${effective.map((tool) => tool.name).join(', ') || 'ninguna'}. ` +
              (notSelected.length
                ? `No seleccionadas por el límite del turno: ${notSelected.join(', ')}.`
                : ''),
          },
        };
      }
    case 'data_list_collections': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const collections = (await listCollections(context.organizationId)).filter(
          (collection) => collection.agentAccess !== 'none',
        );
        return { tool: call.tool, ok: true, data: { collections, count: collections.length } };
      }
      case 'data_get_collection': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const collectionKey = asString(call.args.collection, 80);
        if (!collectionKey) throw new Error('Falta collection.');
        return {
          tool: call.tool,
          ok: true,
          data: await requireDataReadable(context.organizationId, collectionKey),
        };
      }
      case 'data_query_records': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const collectionKey = asString(call.args.collection, 80);
        if (!collectionKey) throw new Error('Falta collection.');
        const filters = Array.isArray(call.args.filters) ? (call.args.filters as DataFilter[]) : [];
        const limit = Math.min(Math.max(asNumber(call.args.limit) ?? 10, 1), 25);
        const offset = Math.min(Math.max(asNumber(call.args.offset) ?? 0, 0), 2_000);
        const recordId = asString(call.args.recordId, 80);
        await requireDataReadable(context.organizationId, collectionKey);
        return {
          tool: call.tool,
          ok: true,
          data: await queryRecords({
            organizationId: context.organizationId,
            collectionKey,
            filters,
            limit,
            offset,
            ...(recordId ? { recordId } : {}),
          }),
        };
      }
      case 'data_aggregate': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const collectionKey = asString(call.args.collection, 80);
        if (!collectionKey) throw new Error('Falta collection.');
        const op = asString(call.args.op, 10);
        if (op !== 'count' && op !== 'sum' && op !== 'avg' && op !== 'min' && op !== 'max') {
          throw new Error('op debe ser count, sum, avg, min o max.');
        }
        const filters = Array.isArray(call.args.filters) ? (call.args.filters as DataFilter[]) : [];
        const fieldKey = asString(call.args.fieldKey, 80);
        const groupBy = asString(call.args.groupBy, 80);
        await requireDataReadable(context.organizationId, collectionKey);
        return {
          tool: call.tool,
          ok: true,
          data: await aggregateRecords({
            organizationId: context.organizationId,
            collectionKey,
            op,
            filters,
            ...(fieldKey ? { fieldKey } : {}),
            ...(groupBy ? { groupBy } : {}),
          }),
        };
      }
      default:
        return { tool: call.tool, ok: false, error: 'Herramienta no implementada.' };
    }
  } catch (err) {
    if (err instanceof SwarmyConfigError) {
      return {
        tool: call.tool,
        ok: false,
        error: `Configuración de Swarmy incompleta: faltan ${err.missing.join(', ')}.`,
      };
    }
    const message = err instanceof Error ? err.message : 'Error ejecutando la herramienta.';
    return { tool: call.tool, ok: false, error: message.slice(0, 500) };
  }
}

/** Resumen determinista y fiel de una tool de lectura (no pasa por el modelo). */
export function summarizeToolOutcome(
  outcome: AgentToolOutcome,
  options: { maxResultChars?: number } = {}
): string {
  if (!outcome.ok) return `No pude completar la consulta (${outcome.tool}): ${sanitizeToolError(outcome.error)}`;

  const data = outcome.data as any;

  const statusBreakdown = (rows: any[]) => {
    const byStatus: Record<string, number> = {};
    for (const row of rows) byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
    return Object.entries(byStatus)
      .map(([status, n]) => `${n} ${status}`)
      .join(', ');
  };

  switch (outcome.tool) {
    case 'run_overview': {
      const acts = Array.isArray(data.activities) ? data.activities : [];
      const types = Object.entries(data.eventsByType ?? {})
        .sort((a: any, b: any) => b[1] - a[1])
        .slice(0, 5)
        .map(([type, n]) => `${type}×${n}`)
        .join(', ');
      const activityRefs = acts
        .slice(0, 5)
        .map(
          (row: any) =>
            `- ${row.harnessType}/${row.activity} · ${activityStatusLabel(row.status)}${row.activityId ? ` · activityId ${row.activityId}` : ''}`,
        )
        .join('\n');
      return [
        `Run ${data.runId}: ${data.eventCount} evento(s) (${data.firstAt ?? '—'} → ${data.lastAt ?? '—'}).`,
        types ? `Tipos de evento: ${types}.` : '',
        `Actividades: ${acts.length}${acts.length ? ` (${statusBreakdown(acts)})` : ''}.`,
        activityRefs ? `Referencias:\n${activityRefs}` : '',
        `Errores recientes: ${Array.isArray(data.recentErrors) ? data.recentErrors.length : 0}.`,
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'get_intentions': {
      const entries = Object.entries(data.harness ?? {});
      return [
        `Intención general: ${data.strategic ?? 'sin definir'}`,
        entries.length
          ? `Particulares:\n${entries.map(([harness, body]) => `- ${harness}: ${body}`).join('\n')}`
          : 'Sin intenciones particulares.',
      ].join('\n');
    }
    case 'get_my_intention':
      return [
        `Intención general: ${data.strategic ?? 'sin definir'}`,
        `Tu intención particular: ${data.particular ?? 'sin definir'}`,
      ].join('\n');
    case 'read_artifact': {
      const meta = `Artefacto ${data.ref} (${data.tool}) · caracteres ${data.offset}–${data.nextOffset} de ${data.totalChars}.`;
      return [
        meta,
        data.done ? 'Fin del artefacto.' : `Continúa con offset ${data.nextOffset}.`,
        '',
        String(data.content ?? ''),
      ].join('\n');
    }
    case 'get_activity_result': {
      const preview = JSON.stringify(data.result ?? null);
      const maxResult = Math.max(200, Math.trunc(options.maxResultChars ?? 1_500));
      const short = preview.length > maxResult ? `${preview.slice(0, maxResult)}…` : preview;
      return [
        `Actividad ${data.activityId} (${data.harnessType}/${data.activity}) · ${activityStatusLabel(data.status)}.`,
        `Resumen: ${data.summary ? JSON.stringify(data.summary) : '—'}`,
        `Resultado: ${short}`,
      ].join('\n');
    }
    case 'list_agent_messages': {
      const messages = Array.isArray(data.messages) ? data.messages : [];
      if (!messages.length) return 'No hay mensajes internos para esa vista.';
      return [
        `Mensajes (${data.direction}): ${messages.length}.`,
        ...messages.slice(0, 10).map((message: any) => {
          const from = message.fromAgentKey ?? message.fromKind ?? '?';
          const body = String(message.body ?? '').replace(/\s+/g, ' ').slice(0, 180);
          return `- ${from} → ${message.toAgentKey} · ${message.purpose} · ${message.status} · ${body}`;
        }),
      ].join('\n');
    }
    case 'get_operating_state': {
      const tasks = Array.isArray(data.tasks) ? data.tasks : [];
      const plans = Array.isArray(data.plans) ? data.plans : [];
      const objectives = Array.isArray(data.objectives) ? data.objectives : [];
      const mission = data.mission;
      return [
        `Plan: ${plans[0] ? `v${plans[0].version} ${plans[0].title} (${plans[0].status})` : 'sin plan'}.`,
        `Misión: ${
          mission
            ? `${mission.title} (${mission.status}) · ${mission.availableTokens}/${mission.authorizedBudgetTokens} tokens disponibles`
            : 'sin misión activa (plan/objetivos no autorizan gasto)'
        }.`,
        `Objetivos: ${objectives.map((objective: any) => `${objective.title} ${objective.metric?.current ?? 0}/${objective.metric?.target ?? 0} ${objective.metric?.unit ?? ''}${objective.metric?.measurementStatus === 'unavailable' ? ' (sin fuente)' : ''}`).join(' · ') || 'ninguno'}.`,
        `Tareas (${tasks.length}):`,
        ...tasks.slice(0, 25).map((task: any) => {
          const assignee = task.assigneeAgentKey ?? (task.assigneeAddress ? task.assigneeAddress.slice(0, 8) : 'sin responsable');
          const blockers = (task.blockers ?? []).filter((blocker: any) => !blocker.resolved).length;
          return `- ${task._id} · ${task.columnId} · ${task.title} · ${assignee} · ${task.acceptanceCriteria?.length ?? 0} criterios${String(task.description ?? '').match(/\bact_[\w-]+/g)?.length ? ` · origen ${String(task.description).match(/\bact_[\w-]+/g)?.[0]}` : ''}${blockers ? ` · ${blockers} bloqueo(s)` : ''}`;
        }),
      ].join('\n');
    }
    case 'get_mission_state': {
      const active = data.active;
      const missions = Array.isArray(data.missions) ? data.missions : [];
      return [
        `Misión activa: ${
          active
            ? `${active.title} (${active.status}) · ${active.availableTokens}/${active.authorizedBudgetTokens} disponibles · reservado ${active.reservedTokens}`
            : 'ninguna'
        }.`,
        `Misiones recientes (${missions.length}): ${
          missions
            .slice(0, 5)
            .map((mission: any) => `${mission.title} [${mission.status}] ${mission.availableTokens}/${mission.authorizedBudgetTokens}`)
            .join(' · ') || 'ninguna'
        }.`,
        `Criterios de la activa: ${(active?.successCriteria ?? []).join(' · ') || 'sin criterios'}.`,
      ].join('\n');
    }
    case 'get_company_blueprint': {
      const sections = Array.isArray(data.blueprint?.sections) ? data.blueprint.sections : [];
      const lines = sections.map((section: any) => {
        const label = getSectionDef(section.key).label;
        const values = Array.isArray(section.values) && section.values.length ? section.values.join(' · ') : '—';
        const sources = Array.isArray(section.sources) && section.sources.length
          ? ` [fuentes: ${section.sources
              .slice(0, 3)
              .map((source: any) => source.url || source.activityId || source.tool || source.label)
              .join(', ')}]`
          : '';
        return `- ${label} [${STATUS_LABELS[section.status as keyof typeof STATUS_LABELS] ?? section.status}]: ${values}${sources}`;
      });
      const gaps = data.gaps ?? {};
      const gapLabels = (keys: string[]) =>
        (keys ?? []).map((key) => (BLUEPRINT_SECTIONS.find((entry) => entry.key === key)?.short ?? key)).join(', ');
      return [
        `Company Blueprint v${data.blueprint?.version ?? 0} (${data.organizationName ?? 'workspace'}).`,
        ...lines,
        `Faltan (desconocidas): ${gapLabels(gaps.missing) || '—'}.`,
        `Pendientes de revisión: ${gapLabels(gaps.pendingReview) || '—'}.`,
      ].join('\n');
    }
    case 'get_harness_contract':
      return formatHarnessContracts(data);
    case 'list_extensions': {
      const rows = Array.isArray(data.extensions) ? data.extensions : [];
      if (!rows.length) return 'No tienes capacidades asignadas en esta sesión.';
      return [
        `Capacidades asignadas: ${rows.length}.`,
        ...rows.map(
          (row: any) =>
            `- ${row.key} (${row.type})${row.enabled ? '' : ' · deshabilitada'} · tools: ${
              Array.isArray(row.allowedTools) && row.allowedTools.length ? row.allowedTools.join(', ') : 'ninguna'
            }`,
        ),
      ].join('\n');
    }
    case 'list_extension_tools': {
      const rows = Array.isArray(data.extensions) ? data.extensions : [];
      if (!rows.length) return data.note ?? 'No tienes capacidades asignadas en esta sesión.';
      const lines = rows.map((row: any) => {
        const tools = Array.isArray(row.tools)
          ? row.tools
              .map((tool: any) => {
                const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required : [];
                const props = Object.keys(tool.inputSchema?.properties ?? {});
                const args = props.length
                  ? props.map((name) => `${name}${required.includes(name) ? '*' : ''}`).join(', ')
                  : 'sin argumentos';
                return `${tool.name}(${args})`;
              })
              .join(', ')
          : 'ninguna';
        return `- ${row.key} (${row.transport ?? row.type}): ${tools}${row.error ? ` · error: ${row.error}` : ''}`;
      });
      return [`Tools de capacidades (* obligatorio):`, ...lines].join('\n');
    }
    case 'invoke_extension': {
      const state = data.status ?? 'queued';
      const summary = data.summary ? JSON.stringify(data.summary) : '—';
      const preview = JSON.stringify(data.result ?? null);
      const short = preview.length > 1500 ? `${preview.slice(0, 1500)}…` : preview;
      return [
        `Capacidad ${data.extensionKey}/${data.toolId} · ${activityStatusLabel(state)}${
          typeof data.waitedMs === 'number' ? ` (espera ${data.waitedMs} ms)` : ''
        }${data.idempotent ? ' · solicitud equivalente reutilizada' : ''}.`,
        `activityId: ${data.activityId} · runId: ${data.runId}.`,
        `Resumen: ${summary}`,
        state === 'completed' ? `Resultado: ${short}` : data.note ?? '',
      ]
        .filter(Boolean)
        .join('\n');
    }
    case 'list_activities': {
      const rows = Array.isArray(data.activities) ? data.activities : [];
      const recent = rows
        .slice(0, 5)
        .map(
          (row: any) =>
            `- ${row.harnessType}/${row.activity} · ${activityStatusLabel(row.status)}${row.error ? ` (${sanitizeToolError(row.error)})` : ''}${row.activityId ? ` · activityId ${row.activityId}` : ''} · run ${row.runId}`,
        )
        .join('\n');
      return [
        `Actividades encontradas: ${data.count}${rows.length ? ` (${statusBreakdown(rows)})` : ''}.`,
        recent ? `Más recientes:\n${recent}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    }
    case 'harness_health': {
      const harnesses = Array.isArray(data.harnesses) ? data.harnesses : [];
      if (!harnesses.length) return 'No hay conexiones de arneses registradas.';
      const lines = harnesses.map(
        (h: any) =>
          `- ${h.harness} (${h.agentKey}): ${
            h.connected === true ? 'conectado' : h.connected === false ? 'desconectado' : 'conexión desconocida'
          }${h.executing ? ' · ejecutando' : ''}${h.stale ? ' · stale' : ''}`,
      );
      return [`Arneses (${harnesses.length}):`, ...lines].join('\n');
    }
    case 'list_agents': {
      const agents = Array.isArray(data.agents) ? data.agents : [];
      const lines = agents.slice(0, 10).map((a: any) => `- ${a.name} (${a.agentKey}) · ${a.status}`);
      return [`Agentes en la sesión: ${data.count}.`, ...lines].join('\n');
    }
    case 'load_tools': {
      const rows = Array.isArray(data.tools) ? data.tools : [];
      const base = Array.isArray(data.baseTools) ? data.baseTools : [];
      const effective = Array.isArray(data.effectiveTools) ? data.effectiveTools : [];
      return [
        `Tools cargadas (${rows.length}): ${rows.map((tool: any) => tool.name).join(', ') || 'ninguna'}.`,
        `Base del rol (no sustituida): ${base.map((tool: any) => tool.name).join(', ') || 'ninguna'}.`,
        `Efectivas: ${effective.map((tool: any) => tool.name).join(', ') || 'ninguna'}.`,
        ...(Array.isArray(data.missing) && data.missing.length ? [`No disponibles: ${data.missing.join(', ')}.`] : []),
      ].join(' ');
    }
    case 'data_list_collections': {
      const rows = Array.isArray(data.collections) ? data.collections : [];
      if (!rows.length) return 'No hay colecciones de datos en este workspace.';
      return [
        `Colecciones de datos (${data.count ?? rows.length}):`,
        ...rows.slice(0, 15).map(
          (row: any) =>
            `- ${row.key} · ${row.name} · ${row.recordCount} registro(s) · acceso agente: ${row.agentAccess}${row.dedup ? ` · dedup: ${row.dedup.fields.join(', ')} (${row.dedup.mode})` : ''}`,
        ),
      ].join('\n');
    }
    case 'data_get_collection': {
      const fields = Array.isArray(data.fields) ? data.fields : [];
      return [
        `Colección ${data.key} · ${data.name}${data.description ? ` — ${data.description}` : ''}.`,
        `Display: ${data.displayField} · registros activos: ${data.recordCount} · acceso agente: ${data.agentAccess}${data.retentionDays ? ` · retención: ${data.retentionDays} días` : ''}.`,
        `Campos (${fields.length}): ${fields
          .slice(0, 30)
          .map((field: any) => `${field.key}:${field.type}${field.required ? '*' : ''}${field.indexed ? ' [indexed]' : ''}`)
          .join(', ')}.`,
        data.dedup ? `Dedup: ${data.dedup.fields.join(', ')} (${data.dedup.mode}).` : 'Sin dedup configurado.',
      ].join('\n');
    }
    case 'data_query_records': {
      const rows = Array.isArray(data.records) ? data.records : [];
      if (!rows.length) return `Sin registros en ${data.collection?.key ?? 'la colección'} (total ${data.total ?? 0}).`;
      return [
        `Registros: ${rows.length} de ${data.total ?? rows.length} en ${data.collection?.key ?? '?'}.`,
        ...rows.slice(0, 15).map((row: any) => {
          const values = row.values ?? {};
          const compact = Object.entries(values)
            .slice(0, 6)
            .map(([key, value]) => `${key}=${String(value).slice(0, 60)}`)
            .join(', ');
          return `- ${row._id} · ${row.display ?? '(sin título)'} · ${compact}`;
        }),
      ].join('\n');
    }
    case 'data_aggregate': {
      if (Array.isArray(data.groups)) {
        return [
          `Agregado por grupo (${data.groups.length}${data.partial ? ', parcial' : ''}):`,
          ...data.groups.slice(0, 15).map((group: any) => `- ${group.key}: ${group.count}`),
        ].join('\n');
      }
      return `Agregado: ${data.value ?? 0}${data.partial ? ' (parcial: añade filtros)' : ''} · filas escaneadas: ${data.scanned ?? 0}.`;
    }
    default:
      return JSON.stringify(data).slice(0, 1200);
  }
}

/**
 * Ejecuta una tool de ESCRITURA ya confirmada por el operador (`confirmTool`).
 * El servidor revalida arnés/actividad/args: la confirmación de UI no exime de validar.
 */
export async function executeConfirmedAgentTool(
  call: ToolCall,
  context: {
    sessionId: string;
    harnessType?: string | null;
    agentKey?: string;
    organizationId?: string | null;
    actorRole?: string;
    actorAddress?: string;
  }
): Promise<AgentToolOutcome> {
  const def = getAgentTool(call.tool);
  if (!def) {
    return { tool: String(call.tool), ok: false, error: `Herramienta desconocida: ${String(call.tool)}.` };
  }
  if (def.kind !== 'write') {
    return { tool: call.tool, ok: false, error: `La herramienta ${call.tool} es de lectura y no requiere confirmación.` };
  }
  if (context.actorRole === 'viewer') {
    return {
      tool: call.tool,
      ok: false,
      error: 'Tu rol es de solo lectura; no puedes ejecutar escrituras.',
    };
  }

  try {
    switch (call.tool) {
      case 'consult_agent': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const agentKey = asString(call.args.agentKey, 80)?.toLowerCase();
        const question = asString(call.args.question, 2_000);
        if (!agentKey) throw new Error('Falta agentKey del destinatario.');
        if (!question) throw new Error('Falta la pregunta.');
        if (agentKey === context.agentKey) throw new Error('No puedes consultarte a ti mismo.');

        const refsRaw =
          call.args.contextRefs && typeof call.args.contextRefs === 'object' && !Array.isArray(call.args.contextRefs)
            ? (call.args.contextRefs as Record<string, unknown>)
            : {};
        const asStringArray = (value: unknown, max = 8): string[] =>
          Array.isArray(value)
            ? value.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.trim().slice(0, 120)).filter(Boolean).slice(0, max)
            : [];
        const contextRefs = {
          ...(asStringArray(refsRaw.blueprintKeys).length ? { blueprintKeys: asStringArray(refsRaw.blueprintKeys) } : {}),
          ...(asStringArray(refsRaw.activityIds).length ? { activityIds: asStringArray(refsRaw.activityIds) } : {}),
          ...(asStringArray(refsRaw.runIds).length ? { runIds: asStringArray(refsRaw.runIds) } : {}),
          ...(asStringArray(refsRaw.constraints).length ? { constraints: asStringArray(refsRaw.constraints) } : {}),
          ...(refsRaw.includeSenderSummary === true ? { includeSenderSummary: true } : {}),
        };

        const result = await consultAgent({
          sessionId: context.sessionId,
          organizationId: context.organizationId,
          fromAgentKey: context.agentKey ?? 'orchestrator',
          toAgentKey: agentKey,
          question,
          contextRefs,
          ...(asString(call.args.threadId, 80) ? { threadId: asString(call.args.threadId, 80) } : {}),
        });
        return result.ok
          ? { tool: call.tool, ok: true, data: result }
          : { tool: call.tool, ok: false, error: result.error };
      }
      case 'send_agent_message': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const toAgentKey = asString(call.args.toAgentKey, 80)?.toLowerCase();
        const purpose = asString(call.args.purpose, 30);
        const body = asString(call.args.body, 4_000);
        if (!toAgentKey) throw new Error('Falta toAgentKey.');
        if (purpose !== 'share' && purpose !== 'collaboration' && purpose !== 'result') {
          throw new Error('purpose debe ser share, collaboration o result.');
        }
        if (!body) throw new Error('Falta el cuerpo del mensaje.');
        const message = await createAgentMessage({
          sessionId: context.sessionId,
          organizationId: context.organizationId,
          fromKind: 'agent',
          fromAgentKey: context.agentKey ?? 'orchestrator',
          toAgentKey,
          purpose,
          body,
          ...(asString(call.args.subject, 200) ? { subject: asString(call.args.subject, 200) } : {}),
          ...(call.args.contextRefs !== undefined ? { contextRefs: call.args.contextRefs } : {}),
          ...(asString(call.args.threadId, 80) ? { threadId: asString(call.args.threadId, 80) } : {}),
          ...(asString(call.args.parentMessageId, 80) ? { parentMessageId: asString(call.args.parentMessageId, 80) } : {}),
          requiresReply: purpose === 'collaboration',
        });
        await appendCommunicationEvent({
          sessionId: context.sessionId,
          type: 'agent.message.share.sent',
          payload: {
            messageId: message._id,
            threadId: message.threadId,
            from: context.agentKey,
            to: toAgentKey,
            purpose,
            bodyPreview: body.slice(0, 240),
          },
        }).catch(() => {});
        await recordCommunicationTrace({
          sessionId: context.sessionId,
          agentKey: context.agentKey ?? 'orchestrator',
          content: [
            `[Comunicación interna · ${purpose} a @${toAgentKey}]`,
            body.slice(0, 1_500),
          ].join('\n'),
          meta: {
            threadId: message.threadId,
            messageId: message._id,
            toAgentKey,
            purpose,
            status: message.status,
            correlationId: message.correlationId,
          },
        });
        return {
          tool: call.tool,
          ok: true,
          data: { message, note: 'Entregado al inbox del destinatario; no se ejecutó nada.' },
        };
      }
    case 'request_delegation': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const toAgentKey = asString(call.args.toAgentKey, 80)?.toLowerCase();
        const activity = asString(call.args.activity, 80);
        if (!toAgentKey || !isHarnessType(toAgentKey)) throw new Error('La delegación debe ir a un arnés nativo.');
        if (!activity || !isActivityForHarness(toAgentKey, activity)) {
          throw new Error('La actividad no pertenece al arnés destinatario.');
        }
        const body = asString(call.args.reason, 2_000) || `Solicitud de delegación: ${activity}`;
        const message = await createAgentMessage({
          sessionId: context.sessionId,
          organizationId: context.organizationId,
          fromKind: 'agent',
          fromAgentKey: context.agentKey ?? 'orchestrator',
          toAgentKey,
          purpose: 'delegation_request',
          subject: `Delegación propuesta: ${activity}`,
          body,
          contextRefs: {
            activity,
            input: call.args.input ?? {},
            title: asString(call.args.title, 120) ?? null,
          },
          ...(asString(call.args.threadId, 80) ? { threadId: asString(call.args.threadId, 80) } : {}),
          requiresReply: true,
        });
        await appendCommunicationEvent({
          sessionId: context.sessionId,
          type: 'agent.message.delegation_requested',
          payload: {
            messageId: message._id,
            threadId: message.threadId,
            from: context.agentKey,
            to: toAgentKey,
            activity,
            bodyPreview: body.slice(0, 240),
          },
        }).catch(() => {});
        await recordCommunicationTrace({
          sessionId: context.sessionId,
          agentKey: context.agentKey ?? 'orchestrator',
          content: [
            `[Comunicación interna · solicitud de delegación a @${toAgentKey}]`,
            `Actividad propuesta: ${activity}`,
            body.slice(0, 1_200),
            'No se encoló ni ejecutó; requiere confirmación humana.',
          ].join('\n'),
          meta: {
            threadId: message.threadId,
            messageId: message._id,
            toAgentKey,
            purpose: 'delegation_request',
            status: message.status,
            correlationId: message.correlationId,
            activity,
          },
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            message,
            note: 'Solicitud de delegación registrada. NO se encoló ni ejecutó: requiere confirmación humana con assign_activity.',
          },
        };
      }
      case 'propose_mission': {
        if (context.harnessType) throw new Error('Solo el orquestador puede proponer misiones.');
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        if (!context.actorAddress) throw new Error('Falta la identidad del operador que confirma.');
        const title = asString(call.args.title, 160);
        const objective = asString(call.args.objective, 4_000);
        const successCriteria = asStringArrayValue(call.args.successCriteria, 20);
        const authorizations = asStringArrayValue(call.args.authorizations, 20);
        const restrictions = asStringArrayValue(call.args.restrictions, 20);
        const budget = Math.trunc(Number(call.args.authorizedBudgetTokens));
        if (!title || !objective) throw new Error('Faltan title y objective.');
        if (!successCriteria.length) throw new Error('La misión necesita al menos un criterio de éxito.');
        if (!Number.isFinite(budget) || budget < 4_000) {
          throw new Error('authorizedBudgetTokens debe ser un número ≥ 4.000.');
        }
        const planId = asString(call.args.planId, 80);
        const objectiveId = asString(call.args.objectiveId, 80);
        const mission = await createAgentMission({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          parentAgentKey: context.agentKey ?? 'swarm-strategy',
          title,
          objective,
          successCriteria,
          authorizations,
          restrictions,
          authorizedBudgetTokens: budget,
          actorAddress: context.actorAddress,
          ...(planId ? { planId } : {}),
          ...(objectiveId ? { objectiveId } : {}),
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            mission,
            note: 'Misión creada con el presupuesto aprobado. El modelo no puede ampliarla.',
          },
        };
      }
      case 'propose_plan': {
        if (context.harnessType) throw new Error('Solo el orquestador puede proponer planes.');
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const title = asString(call.args.title, 200);
        const summary = asString(call.args.summary, 4_000);
        if (!title || !summary) throw new Error('Faltan title y summary.');
        const plan = await createPlan({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          title,
          summary,
          diagnosis: asString(call.args.diagnosis, 4_000),
          strategy: asString(call.args.strategy, 4_000),
          assumptions: asPlanTextList(call.args.assumptions),
          risks: asPlanTextList(call.args.risks),
          capacityGaps: asPlanTextList(call.args.capacityGaps),
          measurementPlan: asPlanTextList(call.args.measurementPlan),
        });
        const objectiveInputs = Array.isArray(call.args.objectives) ? call.args.objectives : [];
        const taskInputs = Array.isArray(call.args.tasks) ? call.args.tasks : [];
        const activeAgents = await getActiveAgentKeySet(context.sessionId);
        const omittedAssignees: string[] = [];
        const objectiveIds: string[] = [];
        const createdObjectives: any[] = [];
        for (const raw of objectiveInputs.slice(0, 5)) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const record = raw as Record<string, unknown>;
          const metricRaw =
            record.metric && typeof record.metric === 'object' && !Array.isArray(record.metric)
              ? (record.metric as Record<string, unknown>)
              : (record as Record<string, unknown>);
          const objectiveTitle = asString(record.title, 200);
          if (!objectiveTitle) continue;
          const sourceKind = ['none', 'manual', 'activity', 'external'].includes(String(metricRaw.sourceKind))
            ? (metricRaw.sourceKind as 'none' | 'manual' | 'activity' | 'external' | 'data')
            : 'none';
          const objective = await createObjective({
            organizationId: context.organizationId,
            sessionId: context.sessionId,
            actor: `agent:${context.agentKey ?? 'orchestrator'}`,
            planId: String(plan._id),
            title: objectiveTitle,
            description: asString(record.description, 2_000),
            metric: {
              name:
                asString(metricRaw.name, 120) ??
                asString(metricRaw.metricName, 120) ??
                'Resultado',
              unit: asString(metricRaw.unit, 40) ?? 'unidades',
              baseline: Number.isFinite(Number(metricRaw.baseline)) ? Number(metricRaw.baseline) : undefined,
              target: Number(metricRaw.target) || Number(record.target) || 0,
              current: Number.isFinite(Number(metricRaw.current)) ? Number(metricRaw.current) : undefined,
              sourceKind,
              sourceRef: asString(metricRaw.sourceRef, 200),
              measurementStatus:
                ['available', 'unavailable', 'pending'].includes(String(metricRaw.measurementStatus))
                  ? (metricRaw.measurementStatus as 'available' | 'unavailable' | 'pending')
                  : sourceKind === 'none'
                    ? 'unavailable'
                    : 'pending',
            },
          });
          objectiveIds.push(String(objective._id));
          createdObjectives.push(objective);
        }
        const createdTasks: any[] = [];
        for (const raw of taskInputs.slice(0, 12)) {
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
          const record = raw as Record<string, unknown>;
          const taskTitle = asString(record.title, 200);
          if (!taskTitle) continue;
          const requestedAssignee = asString(record.assigneeAgentKey, 80);
          const assignee =
            requestedAssignee && activeAgents.has(requestedAssignee.toLowerCase())
              ? requestedAssignee
              : undefined;
          if (requestedAssignee && !assignee) omittedAssignees.push(requestedAssignee);
          const objectiveIndex = Number(record.objectiveIndex);
          const objectiveId = Number.isInteger(objectiveIndex) ? objectiveIds[objectiveIndex] : undefined;
          createdTasks.push(
            await createTask({
              organizationId: context.organizationId,
              sessionId: context.sessionId,
              actor: `agent:${context.agentKey ?? 'orchestrator'}`,
              title: taskTitle,
              description: asString(record.description, 4_000),
              columnId: 'backlog',
              priority:
                record.priority === 'low' || record.priority === 'medium' || record.priority === 'high' || record.priority === 'urgent'
                  ? record.priority
                  : 'medium',
              ...(objectiveId ? { objectiveId } : {}),
              planId: String(plan._id),
              ...(assignee
                ? { assigneeKind: 'agent' as const, assigneeAgentKey: assignee }
                : {}),
              ...(!requestedAssignee && asString(record.assigneeAddress, 80)
                ? { assigneeKind: 'human' as const, assigneeAddress: asString(record.assigneeAddress, 80) }
                : {}),
              labels: asStringArrayValue(record.labels),
              acceptanceCriteria: asStringArrayValue(record.acceptanceCriteria),
              requirements: Array.isArray(record.requirements) ? record.requirements.slice(0, 12) : undefined,
              blockers: Array.isArray(record.blockers) ? record.blockers.slice(0, 12) : undefined,
            })
          );
        }
        return {
          tool: call.tool,
          ok: true,
          data: {
            plan,
            objectives: createdObjectives,
            tasks: createdTasks,
            omittedAssignees: [...new Set(omittedAssignees)],
            note: omittedAssignees.length
              ? `Plan propuesto (no activo). Tareas en Backlog. Responsables omitidos por no estar activos: ${[...new Set(omittedAssignees)].join(', ')}. La ejecución sigue requiriendo assign_activity + confirmación.`
              : 'Plan propuesto (no activo). Las tareas existentes no se modificaron; las nuevas están en Backlog. La ejecución sigue requiriendo assign_activity + confirmación.',
          },
        };
      }
      case 'create_task': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const title = asString(call.args.title, 200);
        if (!title) throw new Error('Falta el título.');
        const requestedAgent = asString(call.args.assigneeAgentKey, 80)?.toLowerCase();
        const requestedHuman = asString(call.args.assigneeAddress, 80)?.toLowerCase();
        if (requestedAgent) {
          const activeAgents = await getActiveAgentKeySet(context.sessionId);
          if (!activeAgents.has(requestedAgent)) {
            return {
              tool: call.tool,
              ok: false,
              error: `El agente ${requestedAgent} no está activo en esta sesión. Crea la tarea sin responsable y recomienda activarlo en Team.`,
            };
          }
        }
        if (context.harnessType) {
          if ((requestedAgent && requestedAgent !== (context.agentKey ?? context.harnessType)) || requestedHuman) {
            throw new Error('Crea la tarea sin responsable o para ti; el orquestador puede asignarla a otros.');
          }
        }
        const task = await createTask({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          title,
          description: asString(call.args.description, 4_000),
          columnId: context.harnessType ? 'backlog' : asString(call.args.columnId, 80),
          priority:
            call.args.priority === 'low' || call.args.priority === 'medium' || call.args.priority === 'high' || call.args.priority === 'urgent'
              ? call.args.priority
              : 'medium',
          ...(requestedAgent
            ? { assigneeKind: 'agent' as const, assigneeAgentKey: requestedAgent }
            : requestedHuman
              ? { assigneeKind: 'human' as const, assigneeAddress: requestedHuman }
              : {}),
          ...(asString(call.args.objectiveId, 80) ? { objectiveId: asString(call.args.objectiveId, 80) } : {}),
          ...(asString(call.args.planId, 80) ? { planId: asString(call.args.planId, 80) } : {}),
          labels: asStringArrayValue(call.args.labels),
          acceptanceCriteria: asStringArrayValue(call.args.acceptanceCriteria),
          requirements: Array.isArray(call.args.requirements) ? call.args.requirements.slice(0, 12) : undefined,
          blockers: Array.isArray(call.args.blockers) ? call.args.blockers.slice(0, 12) : undefined,
          dependencies: asStringArrayValue(call.args.dependencies, 20),
          collaborators: Array.isArray(call.args.collaborators) ? call.args.collaborators.slice(0, 12) : undefined,
          communicationRefs: asStringArrayValue(call.args.communicationRefs, 20),
        });
        return { tool: call.tool, ok: true, data: { task } };
      }
      case 'update_task': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const validation = validateToolArgs(def, call.args);
        if (!validation.ok) throw new Error(toolValidationMessage(def, validation));
        if (Array.isArray(call.args.updates)) {
          const results = [];
          const ids = new Set<string>();
          for (const item of call.args.updates as Record<string, unknown>[]) {
            const taskId = String(item.taskId);
            if (ids.has(taskId)) { results.push({ taskId, ok: false, error: 'Id repetido en el lote.' }); continue; }
            ids.add(taskId);
            const outcome = await executeConfirmedAgentTool({ tool: 'update_task', args: item }, context);
            results.push(outcome.ok ? { taskId, ok: true, data: outcome.data } : { taskId, ok: false, error: outcome.error });
          }
          if (!results.some((item) => item.ok)) return { tool: call.tool, ok: false, error: results.map((item) => `${item.taskId}: ${item.error}`).join(' · ') };
          return { tool: call.tool, ok: true, data: { updates: results } };
        }
        const taskId = asString(call.args.taskId, 80);
        if (!taskId) throw new Error('Falta taskId.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const task = board.tasks.find((row) => row._id === taskId);
        if (!task) throw new Error('La tarea no pertenece a esta sesión.');
        if (context.harnessType && !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
          throw new Error('Actualiza tus tareas asignadas o las que creaste sin responsable.');
        }
        const updated = await updateTask({
          taskId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          ...(asString(call.args.title, 200) ? { title: asString(call.args.title, 200) } : {}),
          ...(call.args.description !== undefined ? { description: asString(call.args.description, 4_000) ?? '' } : {}),
          ...(asString(call.args.columnId, 80) ? { columnId: asString(call.args.columnId, 80) } : {}),
          ...(call.args.priority ? { priority: call.args.priority } : {}),
          ...(call.args.clearAssignee === true ? { clearAssignee: true } : {}),
          ...(Array.isArray(call.args.labels) ? { labels: asStringArrayValue(call.args.labels) } : {}),
          ...(Array.isArray(call.args.blockers) ? { blockers: call.args.blockers.slice(0, 12) } : {}),
          ...(Array.isArray(call.args.acceptanceCriteria)
            ? { acceptanceCriteria: asStringArrayValue(call.args.acceptanceCriteria) }
            : {}),
          ...(Array.isArray(call.args.acceptedCriteria)
            ? { acceptedCriteria: asStringArrayValue(call.args.acceptedCriteria) }
            : {}),
          ...(Array.isArray(call.args.dependencies)
            ? { dependencies: asStringArrayValue(call.args.dependencies, 20) }
            : {}),
          ...(Array.isArray(call.args.collaborators)
            ? { collaborators: call.args.collaborators.slice(0, 12) }
            : {}),
          ...(Array.isArray(call.args.requirements)
            ? { requirements: call.args.requirements.slice(0, 12) }
            : {}),
          ...(Array.isArray(call.args.communicationRefs)
            ? { communicationRefs: asStringArrayValue(call.args.communicationRefs, 20) }
            : {}),
        });
        return { tool: call.tool, ok: true, data: { task: updated } };
      }
      case 'move_task': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const taskId = asString(call.args.taskId, 80);
        const columnId = asString(call.args.columnId, 80);
        if (!taskId || !columnId) throw new Error('Faltan taskId y columnId.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const task = board.tasks.find((row) => row._id === taskId);
        if (!task) throw new Error('La tarea no pertenece a esta sesión.');
        if (context.harnessType && !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
          throw new Error('Solo puedes mover tus propias tareas.');
        }
        return {
          tool: call.tool,
          ok: true,
          data: {
            task: await moveTask({
              taskId,
              columnId,
              actor: `agent:${context.agentKey ?? 'orchestrator'}`,
              organizationId: context.organizationId,
              sessionId: context.sessionId,
            }),
          },
        };
      }
      case 'delegate_to_agent': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        if (context.harnessType) throw new Error('Solo el orquestador puede delegar a un especialista.');
        const agentKey = asString(call.args.agentKey, 80)?.toLowerCase();
        const objective = asString(call.args.objective, 2_000);
        if (!agentKey || !objective) throw new Error('Faltan agentKey y objective.');
        if (!isHarnessType(agentKey)) throw new Error('El destinatario debe ser un especialista nativo.');
        const contextCapsule =
          call.args.context && typeof call.args.context === 'object' && !Array.isArray(call.args.context)
            ? (call.args.context as Record<string, unknown>)
            : {};
        /**
         * C4 — si el objetivo pide persistir en Avril Data, la colección debe
         * existir antes de delegar. Evita runs que descubren datos y luego no
         * tienen dónde escribirlos.
         */
        const requiresDataPersistence = /data|colecci[oó]n|registr|guardar|persist|allowlist/i.test(
          `${objective} ${JSON.stringify(contextCapsule)}`,
        );
        if (requiresDataPersistence && context.organizationId) {
          const collections = await listCollections(context.organizationId);
          if (!collections.length) {
            return {
              tool: call.tool,
              ok: false,
              error:
                'collection_required: el objetivo pide persistir resultados en Avril Data, pero el workspace no tiene ninguna colección. Proponé y confirmá `data_create_collection` (con dedup) antes de delegar.',
            };
          }
        }
        const delegation = await createAgentDelegation({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          parentAgentKey: context.agentKey ?? 'orchestrator',
          childAgentKey: agentKey,
          objective,
          capsule: contextCapsule,
          actorAddress: context.actorAddress ?? 'system',
          childBudgetTokens: asNumber(call.args.childBudgetTokens),
          missionId: asString(call.args.missionId, 80),
          forceNew: String(call.args.forceNew ?? '') === 'true',
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...delegation,
            note: delegation.idempotent
              ? 'Se reutilizó una delegación equivalente.'
              : 'Delegación encolada. El especialista ejecuta de forma independiente; recupera el resultado con get_delegation_result.',
          },
        };
      }
      case 'cancel_delegation': {
        const delegationId = asString(call.args.delegationId, 80);
        if (!delegationId) throw new Error('Falta delegationId.');
        const delegation = await cancelAgentDelegation(delegationId);
        return {
          tool: call.tool,
          ok: true,
          data: { ...delegation, note: 'Cancelación solicitada; el runner no resumirá al padre si estaba corriendo.' },
        };
      }
      case 'assign_task': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const taskId = asString(call.args.taskId, 80);
        if (!taskId) throw new Error('Falta taskId.');
        const agentKey = asString(call.args.assigneeAgentKey, 80)?.toLowerCase();
        const address = asString(call.args.assigneeAddress, 80)?.toLowerCase();
        const clear = String(call.args.clear ?? 'false') === 'true';
        if (context.harnessType) {
          if (!clear || agentKey || address) throw new Error('Solo puedes dejar sin responsable una tarea propia; el orquestador reasigna.');
          const board = await getOperatingStateForAgent({
            organizationId: context.organizationId,
            sessionId: context.sessionId,
          });
          const task = board.tasks.find((row) => row._id === taskId);
          if (!task || !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
            throw new Error('La tarea no es propia de esta sesión.');
          }
          if (isUnassignedTask(task)) return { tool: call.tool, ok: true, data: { task } };
        }
        if (agentKey) {
          const activeAgents = await getActiveAgentKeySet(context.sessionId);
          if (!activeAgents.has(agentKey)) {
            return {
              tool: call.tool,
              ok: false,
              error: `El agente ${agentKey} no está activo en esta sesión. No se reasignó la tarea; recomienda activarlo en Team.`,
            };
          }
        }
        const updated = await updateTask({
          taskId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId ?? undefined,
          sessionId: context.sessionId,
          ...(clear
            ? { clearAssignee: true }
            : agentKey
              ? { assigneeKind: 'agent' as const, assigneeAgentKey: agentKey }
              : { assigneeKind: 'human' as const, assigneeAddress: address }),
        });
        return { tool: call.tool, ok: true, data: { task: updated } };
      }
      case 'add_task_comment': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const taskId = asString(call.args.taskId, 80);
        const body = asString(call.args.body, 3_000);
        if (!taskId || !body) throw new Error('Faltan taskId y body.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const task = board.tasks.find((row) => row._id === taskId);
        if (!task) throw new Error('La tarea no pertenece a esta sesión.');
        if (context.harnessType && !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
          throw new Error('Solo puedes comentar tus propias tareas.');
        }
        await addTaskComment({
          taskId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          actorKind: 'agent',
          authorAgentKey: context.agentKey ?? 'orchestrator',
          body,
        });
        return { tool: call.tool, ok: true, data: { taskId, comment: body } };
      }
      case 'record_task_evidence': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const taskId = asString(call.args.taskId, 80);
        const label = asString(call.args.label, 300);
        if (!taskId || !label) throw new Error('Faltan taskId y label.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const task = board.tasks.find((row) => row._id === taskId);
        if (!task) throw new Error('La tarea no pertenece a esta sesión.');
        if (context.harnessType && !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
          throw new Error('Solo puedes registrar evidencia en tus tareas.');
        }
        await addTaskEvidence({
          taskId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          kind: ['activity', 'tool', 'message', 'url', 'manual'].includes(String(call.args.kind))
            ? (call.args.kind as 'activity' | 'tool' | 'message' | 'url' | 'manual')
            : 'manual',
          label,
          ref: asString(call.args.ref, 500),
          verified: String(call.args.verified ?? '') === 'true',
        });
        return { tool: call.tool, ok: true, data: { taskId, label } };
      }
      case 'request_task_review': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const taskId = asString(call.args.taskId, 80);
        if (!taskId) throw new Error('Falta taskId.');
        const board = await getOperatingStateForAgent({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const task = board.tasks.find((row) => row._id === taskId);
        if (!task) throw new Error('La tarea no pertenece a esta sesión.');
        if (context.harnessType && !canEditSpecialistTask(task, context.agentKey ?? context.harnessType)) {
          throw new Error('Solo puedes solicitar revisión de tus tareas.');
        }
        const moved = await moveTask({
          taskId,
          columnId: 'review',
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const note = asString(call.args.note, 1_000) ?? 'Solicito revisión de esta tarea.';
        await addTaskComment({
          taskId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          actorKind: 'agent',
          authorAgentKey: context.agentKey ?? 'orchestrator',
          body: note,
        });
        return { tool: call.tool, ok: true, data: { task: moved, note } };
      }
      case 'create_objective': {
        if (context.harnessType) throw new Error('Solo el orquestador puede crear objetivos.');
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const title = asString(call.args.title, 200);
        const metricName = asString(call.args.metricName, 120);
        const unit = asString(call.args.unit, 40);
        if (!title || !metricName || !unit) throw new Error('Faltan title, metricName y unit.');
        const objective = await createObjective({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
          actor: `agent:${context.agentKey ?? 'orchestrator'}`,
          title,
          metric: {
            name: metricName,
            unit,
            baseline: Number.isFinite(Number(call.args.baseline)) ? Number(call.args.baseline) : undefined,
            target: Number(call.args.target) || 0,
            sourceKind: ['none', 'manual', 'activity', 'external'].includes(String(call.args.sourceKind))
              ? (call.args.sourceKind as 'none' | 'manual' | 'activity' | 'external' | 'data')
              : 'none',
            sourceRef: asString(call.args.sourceRef, 200),
            measurementStatus:
              ['available', 'unavailable', 'pending'].includes(String(call.args.measurementStatus))
                ? (call.args.measurementStatus as 'available' | 'unavailable' | 'pending')
                : 'unavailable',
          },
        });
        return { tool: call.tool, ok: true, data: { objective } };
      }
      case 'update_objective_metric': {
        if (context.harnessType) throw new Error('Solo el orquestador puede registrar métricas.');
        const objectiveId = asString(call.args.objectiveId, 80);
        const value = Number(call.args.value);
        const source = asString(call.args.source, 120);
        if (!objectiveId || !Number.isFinite(value) || !source) throw new Error('Faltan objectiveId, value y source.');
        await updateObjectiveMetric({
          organizationId: context.organizationId ?? undefined,
          sessionId: context.sessionId,
          objectiveId,
          value,
          source,
          evidence: asString(call.args.evidence, 500),
          recordedBy: `agent:${context.agentKey ?? 'orchestrator'}`,
        });
        return { tool: call.tool, ok: true, data: { objectiveId, value, source } };
      }
    case 'save_company_blueprint': {
        if (context.harnessType) throw new Error('Solo el orquestador puede actualizar el Company Blueprint.');
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const sectionsInput = call.args.sections;
        let rawSections: unknown[] = Array.isArray(sectionsInput) ? sectionsInput : [];
        if (!rawSections.length && typeof sectionsInput === 'string') {
          try {
            const parsed = JSON.parse(sectionsInput);
            if (Array.isArray(parsed)) rawSections = parsed;
          } catch {
            // se rechaza abajo con el mensaje explícito
          }
        }
        if (!rawSections.length) throw new Error('Falta sections con al menos una sección.');
        if (rawSections.length > 8) throw new Error('Máximo 8 secciones por guardado.');

        const now = new Date().toISOString();
        const sections = rawSections.map((raw, index) => {
          const normalized = normalizeAgentSectionInput(raw, now);
          if (!normalized.ok) throw new Error(`sections[${index}]: ${normalized.error}`);
          return normalized.section;
        });

        const workspaceBlueprint = await getWorkspaceBlueprint({
          organizationId: context.organizationId,
          sessionId: context.sessionId,
        });
        const result = await saveAgentBlueprintSections({
          organizationId: context.organizationId,
          agentKey: context.agentKey ?? 'orchestrator',
          ...(workspaceBlueprint.blueprint.id ? { blueprintId: workspaceBlueprint.blueprint.id } : {}),
          sections,
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...result,
            summaryText: typeof call.args.summary === 'string' ? call.args.summary.slice(0, 600) : null,
            note: 'Guardado como pendiente de revisión (researched/hypothesis). No se marcó nada como confirmado.',
          },
        };
      }
      case 'set_strategy': {
        if (context.harnessType) throw new Error('Solo el orquestador define la intención general.');
        const strategicRaw = asString(call.args.strategic, MAX_INTENTION_CHARS);
        // Acepta array canónico y mapa {harnessType: body}; valida sin descartar en silencio.
        const requested = normalizeHarnessIntentions(call.args.harnessIntentions);
        if (!strategicRaw && requested.length === 0) {
          throw new Error('Falta strategic o harnessIntentions.');
        }

        // El backend conserva su validación estricta. Aquí separamos lo aplicable
        // para que un arnés inactivo no tumbe la intención general ni las demás.
        const activeHarnesses = await getActiveHarnessKeySet(context.sessionId);
        const { applied, skipped } = partitionHarnessIntentions(requested, activeHarnesses);
        if (!strategicRaw && applied.length === 0) {
          const names = skipped.map((entry) => entry.harnessType).join(', ');
          return {
            tool: call.tool,
            ok: false,
            error: names
              ? `No se actualizó nada: los arneses ${names} no tienen agente activo en esta sesión. Recomienda activarlos en Team.`
              : 'Falta strategic o harnessIntentions.',
          };
        }

        const result = await setSessionStrategy({
          sessionId: context.sessionId,
          ...(strategicRaw ? { strategic: strategicRaw } : {}),
          ...(applied.length ? { harnessIntentions: applied } : {}),
          source: 'orchestrator',
          updatedBy: context.agentKey,
        });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...result,
            strategicUpdated: Boolean(strategicRaw),
            appliedHarnessIntentions: applied.map((entry) => entry.harnessType),
            skippedHarnessIntentions: skipped.map((entry) => ({
              harnessType: entry.harnessType,
              reason: 'sin agente activo',
            })),
            note: skipped.length
              ? [
                  strategicRaw ? 'La intención general sí se guardó.' : 'La intención general no cambió.',
                  'Los arneses inactivos no se configuraron.',
                ].join(' ')
              : 'Todos los cambios solicitados se aplicaron.',
          },
        };
      }
      case 'set_harness_intention': {
        if (context.harnessType) throw new Error('Solo el orquestador cambia la intención de otro arnés.');
        const harnessType = asString(call.args.harnessType, 40);
        const body = asString(call.args.body, MAX_INTENTION_CHARS);
        if (!isHarnessType(harnessType)) throw new Error('harnessType inválido.');
        if (!body) throw new Error('La intención no puede estar vacía.');

        const activeHarnesses = await getActiveHarnessKeySet(context.sessionId);
        if (!activeHarnesses.has(harnessType)) {
          return {
            tool: call.tool,
            ok: false,
            error: `El arnés ${harnessType} no tiene un agente activo en esta sesión. No se cambió la intención. Recomienda activarlo en Team.`,
          };
        }

        const result = await setSessionHarnessIntention({
          sessionId: context.sessionId,
          harnessType,
          body,
          source: 'orchestrator',
          updatedBy: context.agentKey,
        });
        return { tool: call.tool, ok: true, data: result };
      }
      case 'set_my_intention': {
        if (!context.harnessType) throw new Error('Solo un agente de arnés tiene intención propia.');
        const body = asString(call.args.body, MAX_INTENTION_CHARS);
        if (!body) throw new Error('La intención no puede estar vacía.');
        const result = await setSessionHarnessIntention({
          sessionId: context.sessionId,
          harnessType: context.harnessType,
          body,
          source: 'harness',
          updatedBy: context.agentKey,
        });
        return { tool: call.tool, ok: true, data: result };
      }
      case 'assign_activity': {
        const requestedHarness = asString(call.args.harnessType, 40);
        if (context.harnessType) {
          if (requestedHarness && requestedHarness !== context.harnessType) {
            throw new Error('Solo puedes asignar actividades de tu propio arnés.');
          }
        } else if (!requestedHarness) {
          throw new Error('Falta harnessType para asignar la actividad.');
        }
        const harnessType = context.harnessType ?? requestedHarness;
        if (!harnessType) return { tool: call.tool, ok: false, error: 'Falta harnessType para asignar la actividad.' };
        if (!context.harnessType) {
          const activeHarnesses = await getActiveHarnessKeySet(context.sessionId);
          if (!activeHarnesses.has(harnessType)) {
            return {
              tool: call.tool,
              ok: false,
              error: `El arnés ${harnessType} no tiene un agente activo en esta sesión. No se asignó la actividad. Recomienda activarlo en Team.`,
            };
          }
        }
        const activity = asString(call.args.activity, 80);
        const title = asString(call.args.title, 120);
        const normalized = normalizeActivityInput(harnessType, activity, call.args.input ?? {});
        const taskId = asString(call.args.taskId, 80);
        const missionId = asString(call.args.missionId, 80);
        const assigned = await assignHarnessActivity({
          organizationId: context.organizationId ?? undefined,
          sessionId: context.sessionId,
          ...(taskId ? { taskId } : {}),
          ...(missionId ? { missionId } : {}),
          harnessType: normalized.harnessType,
          activity: activity as string,
          title: title || undefined,
          input: normalized.input,
          createdBy: 'dashboard:orchestrator',
        });

        return {
          tool: call.tool,
          ok: true,
          data: {
            ...assigned,
            harnessType: normalized.harnessType,
            activity,
            title: title ?? null,
            note: 'En cola: la ejecuta el worker. Todavía no se ha ejecutado.',
          },
        };
      }
      case 'request_control': {
        const runId = asString(call.args.runId);
        const agentKey = asString(call.args.agentKey);
        const command = call.args.command;
        if (!isSafeId(runId) || !isSafeId(agentKey)) throw new Error('runId/agentKey inválidos.');
        if (command !== 'pause' && command !== 'kill') throw new Error('command debe ser pause o kill.');

        const result = await sendRunCommand({ runId, agentKey, command });
        return {
          tool: call.tool,
          ok: true,
          data: {
            ...result,
            runId,
            agentKey,
            command,
            note: 'Solicitud registrada; NO confirmada hasta que llegue agent.paused/agent.stopped.',
          },
        };
      }
      case 'data_upsert_record': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const collectionKey = asString(call.args.collection, 80);
        if (!collectionKey) throw new Error('Falta collection.');
        const values = call.args.values;
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          throw new Error('values debe ser un objeto.');
        }
        const mode = call.args.mode === 'create' ? 'create' : 'upsert';
        const sourceActivityId = asString(call.args.sourceActivityId, 120);
        const sourceTaskId = asString(call.args.sourceTaskId, 120);
        return {
          tool: call.tool,
          ok: true,
          data: await upsertRecord({
            organizationId: context.organizationId,
            collectionKey,
            values: values as Record<string, unknown>,
            mode,
            actor: context.agentKey ?? 'agent',
            actorKind: 'agent',
            ...(context.agentKey ? { agentKey: context.agentKey } : {}),
            sessionId: context.sessionId,
            ...(sourceActivityId ? { sourceActivityId } : {}),
            ...(sourceTaskId ? { sourceTaskId } : {}),
          }),
        };
      }
      case 'data_update_record': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const recordId = asString(call.args.recordId, 80);
        if (!recordId) throw new Error('Falta recordId.');
        const values = call.args.values;
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
          throw new Error('values debe ser un objeto.');
        }
        const expectedVersion = asNumber(call.args.expectedVersion);
        return {
          tool: call.tool,
          ok: true,
          data: await updateRecord({
            organizationId: context.organizationId,
            recordId,
            values: values as Record<string, unknown>,
            actor: context.agentKey ?? 'agent',
            actorKind: 'agent',
            ...(context.agentKey ? { agentKey: context.agentKey } : {}),
            sessionId: context.sessionId,
            ...(expectedVersion !== undefined ? { expectedVersion } : {}),
          }),
        };
      }
      case 'data_create_collection': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const key = asString(call.args.key, 80);
        const name = asString(call.args.name, 80);
        if (!key || !name) throw new Error('Faltan key o name.');
        if (!Array.isArray(call.args.fields) || !call.args.fields.length) {
          throw new Error('fields debe ser una lista de campos.');
        }
        const dedupFields = Array.isArray(call.args.dedupFields)
          ? call.args.dedupFields.filter((entry): entry is string => typeof entry === 'string')
          : [];
        const dedupMode =
          call.args.dedupMode === 'warn' || call.args.dedupMode === 'merge' ? call.args.dedupMode : 'block';
        const retentionDays = asNumber(call.args.retentionDays);
        // El modelo puede omitir label/required/indexed/type. Normalizamos antes de
        // tocar Convex para no fallar por validación de argumentos.
        const normalizedFields = (call.args.fields as unknown[])
          .filter((entry) => entry && typeof entry === 'object' && !Array.isArray(entry))
          .map((entry) => {
            const field = entry as Record<string, unknown>;
            const fieldKey = typeof field.key === 'string' ? field.key.trim() : '';
            const rawOptions = Array.isArray(field.options) ? field.options : undefined;
            const options = rawOptions
              ? rawOptions
                  .map((option) => {
                    if (typeof option === 'string') return { key: slugifyDataKey(option), label: option };
                    if (!option || typeof option !== 'object') return null;
                    const row = option as Record<string, unknown>;
                    const label = typeof row.label === 'string' ? row.label : typeof row.key === 'string' ? row.key : '';
                    if (!label) return null;
                    return { key: typeof row.key === 'string' ? row.key : slugifyDataKey(label), label };
                  })
                  .filter(Boolean)
              : undefined;
            // Whitelist: el modelo agrega claves (p. ej. `name`) que el validador
            // de Convex rechaza. Solo se conservan los campos del contrato.
            const rawType =
              typeof field.type === 'string' ? field.type.trim().toLowerCase() : '';
            const typeAliases: Record<string, DataFieldType> = {
              string: 'text',
              str: 'text',
              varchar: 'text',
              integer: 'number',
              int: 'number',
              float: 'number',
              bool: 'boolean',
              timestamp: 'datetime',
            };
            const fieldType: DataFieldType = isDataFieldType(rawType)
              ? rawType
              : (typeAliases[rawType] ?? 'text');
            return {
              key: fieldKey,
              label:
                typeof field.label === 'string' && field.label.trim()
                  ? field.label.trim()
                  : fieldKey || 'Campo',
              type: fieldType,
              required: field.required === true,
              indexed: field.indexed === true,
              ...(options?.length ? { options } : {}),
              ...(typeof field.currency === 'string' ? { currency: field.currency } : {}),
              ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
              ...(typeof field.helpText === 'string' ? { helpText: field.helpText } : {}),
              ...(field.relation && typeof field.relation === 'object' && !Array.isArray(field.relation)
                ? { relation: field.relation }
                : {}),
            };
          });
        if (!normalizedFields.length) throw new Error('fields debe incluir al menos un campo válido.');
        return {
          tool: call.tool,
          ok: true,
          data: await createCollection({
            organizationId: context.organizationId,
            actor: context.agentKey ?? 'agent',
            key,
            name,
            ...(asString(call.args.description, 500) ? { description: asString(call.args.description, 500) } : {}),
            fields: normalizedFields as any,
            ...(dedupFields.length ? { dedup: { fields: dedupFields, mode: dedupMode } } : {}),
            ...(retentionDays ? { retentionDays } : {}),
            agentAccess: 'read_write',
            source: 'agent_proposal',
          }),
        };
      }
      case 'data_measure_objective': {
        if (!context.organizationId) throw new Error('Falta la organización de la sesión.');
        const objectiveId = asString(call.args.objectiveId, 80);
        if (!objectiveId) throw new Error('Falta objectiveId.');
        return {
          tool: call.tool,
          ok: true,
          data: await measureObjective({
            organizationId: context.organizationId,
            objectiveId,
            actor: context.agentKey ?? 'agent',
            actorKind: 'agent',
          }),
        };
      }
      default:
        return { tool: call.tool, ok: false, error: 'Herramienta de escritura no implementada.' };
    }
  } catch (err) {
    if (err instanceof SwarmyConfigError) {
      return {
        tool: call.tool,
        ok: false,
        error: `Configuración de Swarmy incompleta: faltan ${err.missing.join(', ')}.`,
      };
    }
    if (err instanceof HarnessInputError) {
      return { tool: call.tool, ok: false, error: `Input inválido: ${err.message}` };
    }
    const message = err instanceof Error ? err.message : 'Error ejecutando la acción.';
    return { tool: call.tool, ok: false, error: message.slice(0, 500) };
  }
}

/** Mensaje determinista tras confirmar una acción (se persiste en el hilo). */
export function summarizeConfirmedToolOutcome(outcome: AgentToolOutcome): string {
  if (!outcome.ok) return describeToolFailureForUser(outcome.tool, outcome.error);

  const data = outcome.data as any;
  switch (outcome.tool) {
    case 'consult_agent': {
      const reply = String(data.reply ?? '').trim();
      const short = reply.length > 2_000 ? `${reply.slice(0, 2_000)}…` : reply;
      return [
        `Consulta a @${data.replyMessage?.fromAgentKey ?? data.message?.toAgentKey ?? '?'} respondida en ${data.durationMs ?? '?'} ms.`,
        `threadId ${data.threadId ?? '?'} · messageId ${data.message?._id ?? '?'} · replyMessageId ${data.replyMessage?._id ?? '?'}.`,
        '',
        short || '(respuesta vacía)',
        '',
        'Usa esta respuesta real para sintetizar; no la inventes ni la amplíes con datos que no estén aquí.',
      ].join('\n');
    }
    case 'send_agent_message': {
      const message = data.message ?? {};
      return [
        `Mensaje enviado a @${message.toAgentKey ?? '?'} (${message.purpose ?? '?'}) · ${message.status ?? 'sent'}.`,
        `messageId ${message._id ?? '?'} · threadId ${message.threadId ?? '?'}.`,
        'Queda en su inbox; no se ejecutó nada.',
      ].join(' ');
    }
    case 'delegate_to_agent': {
      const delegation = data as AgentDelegation & { note?: string };
      return [
        `Delegación ${delegation._id} a @${delegation.childAgentKey}: ${delegation.status}.`,
        `Objetivo: ${delegation.objective.slice(0, 300)}.`,
        delegation.note ?? 'El resultado se consulta con get_delegation_result.',
      ].join(' ');
    }
    case 'get_delegation_result': {
      const delegation = data as AgentDelegation;
      const result = delegation.result ?? {};
      return [
        `Delegación ${delegation._id} a @${delegation.childAgentKey}: ${delegation.status}.`,
        delegation.inputTokens != null ? `Entrada ${delegation.inputTokens} tok · salida ${delegation.outputTokens ?? 0} · ${delegation.calls ?? 0} llamadas.` : '',
        delegation.checkpointId ? `Checkpoint ${delegation.checkpointId}.` : '',
        delegation.error ? `Error: ${delegation.error}` : '',
        `Resultado: ${String((result as any).summary ?? (result as any).text ?? '—').slice(0, 1_800)}`,
      ].filter(Boolean).join(' ');
    }
    case 'cancel_delegation': {
      const delegation = data as AgentDelegation;
      return `Cancelación de ${delegation._id}: ${delegation.status}${delegation.cancelRequestedAt ? ' (solicitada)' : ''}.`;
    }
    case 'request_delegation': {
      const message = data.message ?? {};
      return [
        `Solicitud de delegación para @${message.toAgentKey ?? '?'} registrada (${message.status ?? 'sent'}).`,
        `messageId ${message._id ?? '?'} · threadId ${message.threadId ?? '?'}.`,
        'NO se encoló ni ejecutó: la delegación real requiere confirmación humana con assign_activity.',
      ].join(' ');
    }
    case 'propose_mission': {
      const mission = data.mission ?? {};
      return [
        `Misión creada: ${mission.title ?? '?'} (${mission.status ?? 'active'}).`,
        `Presupuesto autorizado: ${Number(mission.authorizedBudgetTokens ?? 0).toLocaleString()} tokens.`,
        `Criterios: ${(mission.successCriteria ?? []).join(' · ') || 'sin criterios'}.`,
        'El modelo no puede ampliar este tope; la ampliación es una acción del operador.',
      ].join(' ');
    }
    case 'propose_plan': {
      const plan = data.plan ?? {};
      const objectives = Array.isArray(data.objectives) ? data.objectives.length : 0;
      const tasks = Array.isArray(data.tasks) ? data.tasks.length : 0;
      const omitted = Array.isArray(data.omittedAssignees) ? data.omittedAssignees : [];
      return [
        `Plan v${plan.version ?? '?'} propuesto: ${plan.title ?? '?'} (${plan.status ?? 'proposed'}).`,
        `${objectives} objetivo(s) y ${tasks} tarea(s) creados en Backlog.`,
        omitted.length ? `Responsables omitidos por no estar activos: ${omitted.join(', ')}.` : '',
        'No se activó ni se ejecutó nada; las tareas existentes no se modificaron.',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'create_task': {
      const task = data.task ?? {};
      return `Tarea ${task._id ?? '?'} creada en ${task.columnId ?? 'backlog'}: ${task.title ?? '?'} · ${task.assigneeAgentKey ?? task.assigneeAddress ?? 'sin responsable'}.`;
    }
    case 'update_task': {
      if (Array.isArray(data.updates)) {
        return data.updates.map((item: any) => item.ok
          ? summarizeConfirmedToolOutcome({ tool: 'update_task', ok: true, data: item.data })
          : `Tarea ${item.taskId}: no actualizada · ${item.error}`).join('\n');
      }
      const task = data.task ?? {};
      return `Tarea ${task._id ?? '?'} actualizada (${task.columnId ?? '?'}): ${task.title ?? '?'} · ${task.assigneeAgentKey ?? task.assigneeAddress ?? 'sin responsable'} · ${task.acceptanceCriteria?.length ?? 0} criterios. Origen en descripción: ${String(task.description ?? '').match(/\b(?:act|run)_[\w-]+/g)?.join(', ') || 'sin referencia detectada'}.`;
    }
    case 'move_task': {
      const task = data.task ?? {};
      return `Tarea ${task._id ?? '?'} movida a ${task.columnId ?? '?'}. No se ejecutó nada.`;
    }
    case 'assign_task': {
      const task = data.task ?? {};
      const who = task.assigneeAgentKey ?? task.assigneeAddress ?? 'sin responsable';
      return `Tarea ${task._id ?? '?'} asignada a ${who}.`;
    }
    case 'add_task_comment':
      return `Comentario añadido a la tarea ${data.taskId ?? '?'}.`;
    case 'record_task_evidence':
      return `Evidencia registrada en la tarea ${data.taskId ?? '?'}: ${data.label ?? '?'}. La tarea no cambia a Done automáticamente.`;
    case 'request_task_review': {
      const task = data.task ?? {};
      return `Tarea ${task._id ?? '?'} enviada a Review. ${data.note ?? ''}`.trim();
    }
    case 'create_objective': {
      const objective = data.objective ?? {};
      return `Objetivo creado: ${objective.title ?? '?'} · ${objective.metric?.name ?? '?'} ${objective.metric?.target ?? '?'} ${objective.metric?.unit ?? ''}.`;
    }
    case 'update_objective_metric':
      return `Métrica registrada: ${data.value ?? '?'} (${data.source ?? '?'}) en ${data.objectiveId ?? '?'}.`;
    case 'save_company_blueprint': {
      const applied = Array.isArray(data.applied) ? data.applied : [];
      const skipped = Array.isArray(data.skipped) ? data.skipped : [];
      const labels = (keys: string[]) =>
        keys.map((key) => BLUEPRINT_SECTIONS.find((entry) => entry.key === key)?.short ?? key).join(', ');
      return [
        `Company Blueprint actualizado a v${data.blueprint?.version ?? '?'}.`,
        applied.length
          ? `Guardado como pendiente de revisión: ${labels(applied)}.`
          : 'No se guardó ninguna sección.',
        skipped.length
          ? `Omitidas: ${skipped
              .slice(0, 6)
              .map((entry: any) => `${entry.key} (${entry.reason})`)
              .join(', ')}.`
          : '',
        'Nada se marcó como confirmado; el usuario debe revisarlo.',
      ]
        .filter(Boolean)
        .join(' ');
    }
    case 'set_strategy':
      return summarizeStrategyChange(data);
    case 'set_harness_intention':
      return `Intención de \`${data.harnessType}\` actualizada: ${data.body}`;
    case 'set_my_intention':
      return `Mi intención actualizada: ${data.body}`;
    case 'assign_activity':
      return [
        `Actividad encolada: \`${data.activity}\` en el arnés \`${data.harnessType}\`.`,
        `activityId \`${data.activityId}\` · runId \`${data.runId}\`.`,
        'Queda en cola hasta que el worker la reclame (no se ha ejecutado todavía).',
      ].join(' ');
    case 'request_control':
      return [
        `Solicitud de ${data.command === 'kill' ? 'STOP (kill)' : 'PAUSE'} registrada para \`${data.agentKey}\` en el run \`${data.runId}\`.`,
        'Es una solicitud: no cuenta como confirmada hasta que llegue `agent.paused` / `agent.stopped`.',
      ].join(' ');
    case 'data_upsert_record': {
      const action = data.created ? 'creado' : data.updated ? 'actualizado' : 'procesado';
      return `Registro ${data.recordId ?? '?'} ${action}${data.merged ? ' (merge por dedup)' : ''} · v${data.version ?? '?'}.${data.warning ? ` ${data.warning}` : ''}`;
    }
    case 'data_update_record':
      return `Registro ${data.recordId ?? '?'} actualizado · v${data.version ?? '?'}.`;
    case 'data_create_collection': {
      const collection = data?.collection ?? data;
      return `Colección ${collection?.key ?? '?'} creada con ${Array.isArray(collection?.fields) ? collection.fields.length : '?'} campo(s).`;
    }
    case 'data_measure_objective':
      return `Objetivo ${data.objectiveId ?? '?'} medido: ${data.value ?? '?'} (métrica ${data.metricKey ?? '?'}).`;
    default:
      return `Ejecutado ${outcome.tool}.`;
  }
}

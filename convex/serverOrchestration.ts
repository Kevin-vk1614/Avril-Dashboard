import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';
import { deriveCompanyDisplayName, isPlaceholderChatTitle } from './lib/companyDisplayName';
import { getActivityDef, isActivityForHarness, isHarnessType } from './lib/harnessActivities';


const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const orchestrationStatusValidator = v.union(
  v.literal('queued'),
  v.literal('spawning'),
  v.literal('active'),
  v.literal('failed'),
  v.literal('completed')
);

const orchestrationAgentStatusValidator = v.union(
  v.literal('spawning'),
  v.literal('idle'),
  v.literal('working'),
  v.literal('blocked'),
  v.literal('completed'),
  v.literal('error')
);

const orchestrationAgentInputValidator = v.object({
  agentKey: v.string(),
  parentAgentKey: v.optional(v.string()),
  name: v.string(),
  role: v.optional(v.string()),
  status: orchestrationAgentStatusValidator,
  x: v.optional(v.number()),
  y: v.optional(v.number()),
  meta: v.optional(v.any()),
});

export const createSessionServer = mutation({
  args: {
    organizationId: v.id('organizations'),
    chatId: v.id('chats'),
    serverSecret: v.string(),
    companyName: v.optional(v.string()),
    status: v.optional(orchestrationStatusValidator),
    spawnRequestId: v.optional(v.string()),
    vpsRef: v.optional(v.string()),
    containerRef: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const chat = requireEntity(await ctx.db.get(args.chatId), 'Chat');
    requireEntity(await ctx.db.get(args.organizationId), 'Organization');

    const draft = await ctx.db
      .query('chatIgnitionDrafts')
      .withIndex('by_chat', (q) => q.eq('chatId', args.chatId))
      .first();

    const companyName = deriveCompanyDisplayName({
      companyName: args.companyName,
      chatTitle: chat.title,
      captured: draft?.captured,
      ignitionPrompt: draft?.ignitionPrompt,
      handoffPayload: draft?.handoffPayload,
    });

    if (isPlaceholderChatTitle(chat.title) && companyName !== 'Untitled company') {
      await ctx.db.patch(args.chatId, {
        title: companyName,
        updatedAt: new Date().toISOString(),
      });
    }

    const now = new Date().toISOString();
    return await ctx.db.insert('orchestrationSessions', {
      organizationId: args.organizationId,
      chatId: args.chatId,
      companyName,
      status: args.status ?? 'queued',
      spawnRequestId: args.spawnRequestId,
      vpsRef: args.vpsRef,
      containerRef: args.containerRef,
      error: args.error,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const setSessionStatusServer = mutation({
  args: {
    sessionId: v.id('orchestrationSessions'),
    status: orchestrationStatusValidator,
    serverSecret: v.string(),
    spawnRequestId: v.optional(v.string()),
    vpsRef: v.optional(v.string()),
    containerRef: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    await ctx.db.patch(args.sessionId, {
      status: args.status,
      spawnRequestId: args.spawnRequestId,
      vpsRef: args.vpsRef,
      containerRef: args.containerRef,
      error: args.error,
      updatedAt: new Date().toISOString(),
    });
  },
});

export const appendSessionEventServer = mutation({
  args: {
    sessionId: v.id('orchestrationSessions'),
    type: v.string(),
    payload: v.optional(v.any()),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    return await ctx.db.insert('orchestrationEvents', {
      sessionId: args.sessionId,
      type: args.type,
      payload: args.payload,
      createdAt: new Date().toISOString(),
    });
  },
});

export const upsertAgentsSnapshotServer = mutation({
  args: {
    sessionId: v.id('orchestrationSessions'),
    agents: v.array(orchestrationAgentInputValidator),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const now = new Date().toISOString();
    const existing = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session', (q) => q.eq('sessionId', args.sessionId))
      .collect();
    const existingByKey = new Map(existing.map((a) => [a.agentKey, a]));

    for (const agent of args.agents) {
      const match = existingByKey.get(agent.agentKey);
      if (match) {
        await ctx.db.patch(match._id, {
          parentAgentKey: agent.parentAgentKey,
          name: agent.name,
          role: agent.role,
          status: agent.status,
          x: agent.x,
          y: agent.y,
          meta: agent.meta,
          updatedAt: now,
        });
      } else {
        await ctx.db.insert('orchestrationAgents', {
          sessionId: args.sessionId,
          agentKey: agent.agentKey,
          parentAgentKey: agent.parentAgentKey,
          name: agent.name,
          role: agent.role,
          status: agent.status,
          x: agent.x,
          y: agent.y,
          meta: agent.meta,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
  },
});

export const updateAgentStatusServer = mutation({
  args: {
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    status: orchestrationAgentStatusValidator,
    serverSecret: v.string(),
    name: v.optional(v.string()),
    role: v.optional(v.string()),
    parentAgentKey: v.optional(v.string()),
    meta: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const now = new Date().toISOString();

    const existing = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        status: args.status,
        ...(args.name !== undefined ? { name: args.name } : {}),
        ...(args.role !== undefined ? { role: args.role } : {}),
        ...(args.parentAgentKey !== undefined ? { parentAgentKey: args.parentAgentKey } : {}),
        ...(args.meta !== undefined ? { meta: args.meta } : {}),
        updatedAt: now,
      });
      return existing._id;
    }

    return await ctx.db.insert('orchestrationAgents', {
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      parentAgentKey: args.parentAgentKey,
      name: args.name ?? args.agentKey,
      role: args.role,
      status: args.status,
      meta: args.meta,
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const getSessionServer = query({
  args: {
    sessionId: v.id('orchestrationSessions'),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const chat = await ctx.db.get(session.chatId);
    const draft = await ctx.db
      .query('chatIgnitionDrafts')
      .withIndex('by_chat', (q) => q.eq('chatId', session.chatId))
      .first();
    const companyName = deriveCompanyDisplayName({
      companyName: session.companyName,
      chatTitle: chat?.title,
      captured: draft?.captured,
      ignitionPrompt: draft?.ignitionPrompt,
      handoffPayload: draft?.handoffPayload,
    });
    return {
      ...session,
      companyName,
      chatTitle: companyName,
    };
  },
});

export const getSessionByChatServer = query({
  args: {
    chatId: v.id('chats'),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_chat', (q) => q.eq('chatId', args.chatId))
      .collect();
    return sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
  },
});

export const listSessionAgentsServer = query({
  args: {
    sessionId: v.id('orchestrationSessions'),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');
    const agents = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session', (q) => q.eq('sessionId', args.sessionId))
      .collect();
    return agents.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },
});

export const listSessionEventsServer = query({
  args: {
    sessionId: v.id('orchestrationSessions'),
    serverSecret: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.sessionId), 'Orchestration session');

    const take = Math.max(1, Math.min(args.limit ?? 100, 500));
    const events = await ctx.db
      .query('orchestrationEvents')
      .withIndex('by_session', (q) => q.eq('sessionId', args.sessionId))
      .order('desc')
      .take(take);
    return events.reverse();
  },
});

/** Recent office/company sessions for an org (resume UI). */
export const listSessionsByOrgServer = query({
  args: {
    organizationId: v.id('organizations'),
    serverSecret: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.organizationId), 'Organization');

    const take = Math.max(1, Math.min(args.limit ?? 50, 100));
    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .take(take);

    const enriched = [];
    for (const session of sessions) {
      const chat = await ctx.db.get(session.chatId);
      const draft = await ctx.db
        .query('chatIgnitionDrafts')
        .withIndex('by_chat', (q) => q.eq('chatId', session.chatId))
        .first();
      const agents = await ctx.db
        .query('orchestrationAgents')
        .withIndex('by_session', (q) => q.eq('sessionId', session._id))
        .collect();
      const companyName = deriveCompanyDisplayName({
        companyName: session.companyName,
        chatTitle: chat?.title,
        captured: draft?.captured,
        ignitionPrompt: draft?.ignitionPrompt,
        handoffPayload: draft?.handoffPayload,
      });
      enriched.push({
        ...session,
        companyName,
        chatTitle: companyName,
        agentCount: agents.length,
      });
    }
    return enriched;
  },
});

/** Rewrite stored "# Agent brief …" labels using draft/chat idea text. */
export const healSessionDisplayNamesServer = mutation({
  args: {
    organizationId: v.id('organizations'),
    serverSecret: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireEntity(await ctx.db.get(args.organizationId), 'Organization');

    const take = Math.max(1, Math.min(args.limit ?? 100, 200));
    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .take(take);

    let healed = 0;
    const now = new Date().toISOString();

    for (const session of sessions) {
      if (!isPlaceholderChatTitle(session.companyName)) continue;

      const chat = await ctx.db.get(session.chatId);
      const draft = await ctx.db
        .query('chatIgnitionDrafts')
        .withIndex('by_chat', (q) => q.eq('chatId', session.chatId))
        .first();

      const companyName = deriveCompanyDisplayName({
        companyName: undefined,
        chatTitle: chat?.title,
        captured: draft?.captured,
        ignitionPrompt: draft?.ignitionPrompt,
        handoffPayload: draft?.handoffPayload,
      });

      if (companyName === 'Untitled company' || companyName === (session.companyName ?? '').trim()) {
        continue;
      }

      await ctx.db.patch(session._id, { companyName, updatedAt: now });
      if (chat && isPlaceholderChatTitle(chat.title)) {
        await ctx.db.patch(chat._id, { title: companyName, updatedAt: now });
      }
      healed += 1;
    }

    return { healed, scanned: sessions.length };
  },
});

  // --- Mutación autenticada para Ingestión de Eventos (S00 / W46) ---
export const ingestEvent = mutation({
  args: {
    serverSecret: v.string(),
    version: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    runId: v.string(),
    eventType: v.union(
      v.literal("tool.call.failed"),
      v.literal("tool.call.completed"),
      v.literal("support.report.received"),
      v.literal("handoff.created"),
      v.literal("handoff.ack"),
      v.literal("diagnosis.ready"),
      v.literal("patch.proposed"),
      v.literal("approval.decided"),
      v.literal("run.result"),
      v.literal("run.pause"),
      v.literal("run.pause.confirmed"),
      v.literal("error.reported"),
      v.literal("agent.command.sent"),
      v.literal("agent.status"),
      v.literal("agent.paused"),
      v.literal("agent.stopped"),
      v.literal("activity.assigned"),
      v.literal("activity.started"),
      v.literal("activity.completed"),
      v.literal("activity.failed"),
      v.literal("activity.blocked"),
      v.literal("prospecto.verificado")
    ),
    payload: v.any(),
    idempotencyKey: v.string(),

    // Trazabilidad de código y DeepSeek
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    allowedRoutes: v.optional(v.array(v.string())),
    patchRef: v.optional(v.string()),
    testResultRef: v.optional(v.string()),
    prRef: v.optional(v.string()),
    humanApprovalRequired: v.boolean(),
  },


  
  handler: async (ctx, args) => {
    // 1. Denegar acceso anónimo o secreto inválido
    requireServerSecret(args.serverSecret);

    if (args.eventType === "tool.call.completed") {
  const requiredFields = [
    "extension",
    "harnessType",
    "tool",
    "requestId",
    "httpStatus",
    "responseHash",
    "credentialRef",
    "isMock",
    "sandbox",
  ];
  const payloadObj = (args.payload ?? {}) as Record<string, unknown>;
  for (const field of requiredFields) {
    if (payloadObj[field] === undefined || payloadObj[field] === null) {
      throw new Error(`Payload inválido para tool.call.completed: falta '${field}'.`);
    }
  }
}
    // 2. Verificación de Idempotencia POR TENANT
    const existingEvent = await ctx.db
      .query("orchestratorEvents")
      .withIndex("by_tenant_idempotency", (q) =>
        q.eq("tenantId", args.tenantId).eq("idempotencyKey", args.idempotencyKey)
      )
      .first();

    if (existingEvent) {
      return {
        status: "idempotent_hit" as const,
        eventId: existingEvent._id,
        message: "Evento ignorado: Ya fue registrado previamente para este tenant.",
      };
    }

    // 3. Extraemos serverSecret para NO persistirlo nunca en la base de datos
    const { serverSecret: _secret, ...eventData } = args;
    const timestamp = Date.now();

    const eventId = await ctx.db.insert("orchestratorEvents", {
      ...eventData,
      ack: true,
      timestamp,
    });

    return {
      status: "success" as const,
      eventId,
    };
  },
});

// Consulta autenticada por tenant y runId (formato compatible con EventItem de Kevin)
export const getEventsByRun = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    runId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const events = await ctx.db
      .query("orchestratorEvents")
      .withIndex("by_tenant_run", (q) =>
        q.eq("tenantId", args.tenantId).eq("runId", args.runId)
      )
      .collect();

    return events
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((ev) => ({
        _id: ev._id,
        type: ev.eventType,
        createdAt: new Date(ev.timestamp).toISOString(),
        payload: ev.payload,
        runId: ev.runId,
        version: ev.version,
        patchRef: ev.patchRef,
        prRef: ev.prRef,
      }));
  },
});

// Consulta autenticada de eventos recientes por tenant (para refresh del Dashboard)
export const listEventsByTenant = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const take = Math.max(1, Math.min(args.limit ?? 100, 500));
    const events = await ctx.db
      .query("orchestratorEvents")
      .withIndex("by_tenant_time", (q) => q.eq("tenantId", args.tenantId))
      .order("desc")
      .take(take);

    return events.reverse().map((ev) => ({
      _id: ev._id,
      type: ev.eventType,
      createdAt: new Date(ev.timestamp).toISOString(),
      payload: ev.payload,
      runId: ev.runId,
      version: ev.version,
      patchRef: ev.patchRef,
      prRef: ev.prRef,
    }));
  },
});

// Mutación autenticada para registrar latidos (Heartbeats) por tenant
export const pingConnection = mutation({
  args: {
    serverSecret: v.string(),
    connectionId: v.string(),
    tenantId: v.string(),
    harnessType: v.optional(v.string()),
    executing: v.optional(v.boolean()),
    isMock: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const existing = await ctx.db
      .query("orchestratorConnections")
      .withIndex("by_tenant_connection", (q) =>
        q.eq("tenantId", args.tenantId).eq("connectionId", args.connectionId)
      )
      .first();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        lastHeartbeat: now,
        ...(args.harnessType !== undefined ? { harnessType: args.harnessType } : {}),
        ...(args.executing !== undefined ? { executing: args.executing } : {}),
        ...(args.isMock !== undefined ? { isMock: args.isMock } : {}),
      });
      return existing._id;
    }

    const { serverSecret: _secret, ...connData } = args;
    return await ctx.db.insert("orchestratorConnections", {
      ...connData,
      lastHeartbeat: now,
    });
  },
});

// Query autenticada y aislada por tenant (alineada con HEARTBEAT_STALE_MS = 60000 de Kevin)
export const getActiveConnections = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const now = Date.now();
    const HEARTBEAT_TTL_MS = 60_000;

    const connections = await ctx.db
      .query("orchestratorConnections")
      .withIndex("by_tenant_connection", (q) => q.eq("tenantId", args.tenantId))
      .collect();

    return connections.map((conn) => {
      const isConnected = now - conn.lastHeartbeat <= HEARTBEAT_TTL_MS;
      const harnessType = conn.harnessType ?? conn.connectionId;

      return {
        _id: conn._id,
        agentKey: conn.connectionId,
        name: harnessType,
        status: isConnected ? "online" : "stale",
        lastHeartbeatAt: conn.lastHeartbeat,
        meta: {
          harnessType,
          connected: isConnected,
          executing: isConnected ? (conn.executing ?? false) : false,
          lastHeartbeatAt: conn.lastHeartbeat,
          isMock: conn.isMock ?? false,
        },
      };
    });
  },
});
// ============================================================================
// Actividades por arnés (Dashboard -> cola durable -> worker real -> resultado)
// ============================================================================

const harnessActivityStatusValidator = v.union(
  v.literal("queued"),
  v.literal("running"),
  v.literal("completed"),
  v.literal("failed"),
  v.literal("blocked"),
  v.literal("cancelled")
);

const MAX_ACTIVITY_INPUT_BYTES = 32_000;
const MAX_ACTIVITY_RESULT_BYTES = 300_000;

function requireSafeId(value: string, field: string) {
  if (!value || value.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(value)) {
    throw new Error(`Identificador inválido para ${field}.`);
  }
}

function activityEventId(activityId: string, suffix: string) {
  return `activity_${activityId}_${suffix}`;
}

function resultSummaryOf(result: unknown) {
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  return (result as Record<string, unknown>).summary;
}

/** Devuelve solo lo que la UI necesita; el resultado completo se pide aparte. */
function publicActivity(
  row: {
    activityId: string;
    runId: string;
    harnessType: string;
    activity: string;
    title: string;
    input?: unknown;
    status: string;
    result?: unknown;
    error?: string;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    startedAt?: string;
    finishedAt?: string;
  },
  includeResult: boolean
) {
  const result = row.result;
  return {
    activityId: row.activityId,
    runId: row.runId,
    harnessType: row.harnessType,
    activity: row.activity,
    title: row.title,
    input: row.input,
    status: row.status,
    summary: resultSummaryOf(result),
    ...(includeResult
      ? {
          result:
            result && typeof result === "object" && !Array.isArray(result)
              ? result
              : result ?? undefined,
        }
      : {}),
    error: row.error,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
  };
}

/** Asigna una actividad a un arnés. Crea el run y el evento activity.assigned en la misma mutación. */
export const assignHarnessActivity = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    harnessType: v.string(),
    activity: v.string(),
    title: v.optional(v.string()),
    input: v.optional(v.any()),
    createdBy: v.optional(v.string()),
    runId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    if (!isHarnessType(args.harnessType) || !isActivityForHarness(args.harnessType, args.activity)) {
      throw new Error("Arnés o actividad no válidos.");
    }

    const inputJson = JSON.stringify(args.input ?? {});
    if (inputJson && inputJson.length > MAX_ACTIVITY_INPUT_BYTES) {
      throw new Error("El input de la actividad es demasiado grande.");
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const suffix = Math.random().toString(36).slice(2, 8);
    const activityId = `act_${now.toString(36)}_${suffix}`;
    const runId = args.runId?.trim() || `run_${args.harnessType}_${now.toString(36)}_${suffix}`;
    requireSafeId(runId, "runId");

    const def = getActivityDef(args.harnessType, args.activity);
    const title = (args.title?.trim() || def.defaultTitle).slice(0, 120);
    const createdBy = (args.createdBy?.trim() || "dashboard").slice(0, 80);

    await ctx.db.insert("harnessActivities", {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      activityId,
      runId,
      harnessType: args.harnessType,
      activity: args.activity,
      title,
      input: args.input ?? {},
      status: "queued",
      createdBy,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await ctx.db.insert("orchestratorEvents", {
      version: "v1.0",
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      runId,
      eventType: "activity.assigned",
      payload: {
        activityId,
        harnessType: args.harnessType,
        activity: args.activity,
        title,
        input: args.input ?? {},
        isMock: false,
      },
      ack: true,
      idempotencyKey: activityEventId(activityId, "assigned"),
      timestamp: now,
      humanApprovalRequired: false,
    });

    return { activityId, runId, status: "queued" as const };
  },
});

/**
 * Reclama la siguiente actividad en cola para un arnés. Es la operación atómica que usa el worker:
 * si dos workers compiten, Convex serializa y solo uno obtiene `claimed`.
 */
export const claimNextHarnessActivity = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    harnessType: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    if (!isHarnessType(args.harnessType)) throw new Error("Arnés no válido.");

    const next = await ctx.db
      .query("harnessActivities")
      .withIndex("by_tenant_harness_status", (q) =>
        q.eq("tenantId", args.tenantId).eq("harnessType", args.harnessType).eq("status", "queued")
      )
      .order("asc")
      .first();
    if (!next) return null;

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    await ctx.db.patch(next._id, {
      status: "running",
      startedAt: nowIso,
      updatedAt: nowIso,
    });

    await ctx.db.insert("orchestratorEvents", {
      version: "v1.0",
      tenantId: next.tenantId,
      workspaceId: next.workspaceId,
      runId: next.runId,
      eventType: "activity.started",
      payload: {
        activityId: next.activityId,
        harnessType: next.harnessType,
        activity: next.activity,
        isMock: false,
      },
      ack: true,
      idempotencyKey: activityEventId(next.activityId, "started"),
      timestamp: now,
      humanApprovalRequired: false,
    });

    return publicActivity({ ...next, status: "running", startedAt: nowIso, updatedAt: nowIso }, false);
  },
});

/** Cierra una actividad reclamada. `blocked` se usa cuando falta un recurso/adaptador, nunca como éxito. */
export const completeHarnessActivity = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    activityId: v.string(),
    status: v.union(v.literal("completed"), v.literal("failed"), v.literal("blocked")),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.activityId, "activityId");

    const row = await ctx.db
      .query("harnessActivities")
      .withIndex("by_tenant_activity", (q) => q.eq("tenantId", args.tenantId).eq("activityId", args.activityId))
      .first();
    if (!row) throw new Error("Actividad no encontrada.");
    if (row.status !== "running") {
      throw new Error(`La actividad está en estado '${row.status}', no se puede cerrar.`);
    }

    const resultJson = JSON.stringify(args.result ?? null);
    if (resultJson && resultJson.length > MAX_ACTIVITY_RESULT_BYTES) {
      throw new Error("El resultado de la actividad es demasiado grande.");
    }

    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const error = args.error?.trim() ? args.error.trim().slice(0, 2000) : undefined;

    await ctx.db.patch(row._id, {
      status: args.status,
      ...(args.result !== undefined ? { result: args.result } : {}),
      ...(error ? { error } : {}),
      updatedAt: nowIso,
      finishedAt: nowIso,
    });

    const eventType =
      args.status === "completed" ? "activity.completed" : args.status === "blocked" ? "activity.blocked" : "activity.failed";

    await ctx.db.insert("orchestratorEvents", {
      version: "v1.0",
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      runId: row.runId,
      eventType,
      payload: {
        activityId: row.activityId,
        harnessType: row.harnessType,
        activity: row.activity,
        status: args.status,
        summary: resultSummaryOf(args.result),
        error,
        isMock: false,
      },
      ack: true,
      idempotencyKey: activityEventId(row.activityId, args.status),
      timestamp: now,
      humanApprovalRequired: false,
    });

    return { ok: true as const, activityId: row.activityId, status: args.status };
  },
});

/** Lista actividades del tenant. Por defecto sin `result` completo para no inflar el sondeo. */
export const listHarnessActivities = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    runId: v.optional(v.string()),
    harnessType: v.optional(v.string()),
    status: v.optional(harnessActivityStatusValidator),
    includeResult: v.optional(v.boolean()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    const take = Math.max(1, Math.min(args.limit ?? 50, 200));

    if (args.harnessType) requireSafeId(args.harnessType, "harnessType");

    let rows;
    if (args.runId) {
      requireSafeId(args.runId, "runId");
      rows = await ctx.db
        .query("harnessActivities")
        .withIndex("by_tenant_run", (q) => q.eq("tenantId", args.tenantId).eq("runId", args.runId as string))
        .collect();
    } else if (args.harnessType && args.status) {
      rows = await ctx.db
        .query("harnessActivities")
        .withIndex("by_tenant_harness_status", (q) =>
          q
            .eq("tenantId", args.tenantId)
            .eq("harnessType", args.harnessType as string)
            .eq("status", args.status as "queued")
        )
        .order("desc")
        .take(take);
    } else if (args.harnessType) {
      rows = await ctx.db
        .query("harnessActivities")
        .withIndex("by_tenant_harness_createdAt", (q) =>
          q.eq("tenantId", args.tenantId).eq("harnessType", args.harnessType as string)
        )
        .order("desc")
        .take(take);
    } else if (args.status) {
      rows = await ctx.db
        .query("harnessActivities")
        .withIndex("by_tenant_status", (q) => q.eq("tenantId", args.tenantId).eq("status", args.status as "queued"))
        .order("desc")
        .take(take);
    } else {
      rows = await ctx.db
        .query("harnessActivities")
        .withIndex("by_tenant_createdAt", (q) => q.eq("tenantId", args.tenantId))
        .order("desc")
        .take(take);
    }

    return rows
      .filter((row) => (args.harnessType ? row.harnessType === args.harnessType : true))
      .filter((row) => (args.status ? row.status === args.status : true))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))
      .slice(0, take)
      .map((row) => publicActivity(row, args.includeResult === true));
  },
});

/** Resultado completo de una actividad (para el detalle del run). */
export const getHarnessActivity = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    activityId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.activityId, "activityId");
    const row = await ctx.db
      .query("harnessActivities")
      .withIndex("by_tenant_activity", (q) => q.eq("tenantId", args.tenantId).eq("activityId", args.activityId))
      .first();
    return row ? publicActivity(row, true) : null;
  },
});

// ============================================================================
// Swarmy S01 — Registro de extensiones, asignación por agente y autorización
// ============================================================================

const extensionTypeValidator = v.union(
  v.literal("MCP"),
  v.literal("API"),
  v.literal("tool"),
  v.literal("skill")
);

const extensionToolValidator = v.object({
  id: v.string(),
  name: v.string(),
  description: v.optional(v.string()),
  permission: v.union(v.literal("read"), v.literal("write")),
  requiresHumanApproval: v.optional(v.boolean()),
  inputSchema: v.optional(v.any()),
});

const FORBIDDEN_SECRET_KEYS =
  /(secret|token|password|passwd|api[_-]?key|private[_-]?key|authorization|bearer)/i;

function assertNoSecretsInConfig(value: unknown, path = "config") {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoSecretsInConfig(item, `${path}[${idx}]`));
    return;
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.test(key) && typeof val === "string" && val.trim().length > 0) {
      throw new Error(
        `Seguridad S01: '${path}.${key}' parece contener un secreto. Usa 'defaultCredentialRef' con el nombre de la variable de entorno.`
      );
    }
    assertNoSecretsInConfig(val, `${path}.${key}`);
  }
}

/** Registra o actualiza una extensión en el catálogo del workspace (sin secretos). */
export const upsertExtension = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    extensionId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    type: extensionTypeValidator,
    harnessOrigin: v.string(),
    codeUrl: v.optional(v.string()),
    endpointUrl: v.optional(v.string()),
    config: v.optional(v.any()),
    tools: v.array(extensionToolValidator),
    instructions: v.optional(v.string()),
    defaultCredentialRef: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    requireSafeId(args.extensionId, "extensionId");
    assertNoSecretsInConfig(args.config);

    if (args.defaultCredentialRef) {
      requireSafeId(args.defaultCredentialRef, "defaultCredentialRef");
    }

    const now = new Date().toISOString();
    const existing = await ctx.db
      .query("extensionRegistry")
      .withIndex("by_tenant_workspace_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("extensionId", args.extensionId)
      )
      .first();

    const record = {
      name: args.name.trim().slice(0, 120),
      ...(args.description !== undefined ? { description: args.description.trim().slice(0, 500) } : {}),
      type: args.type,
      harnessOrigin: args.harnessOrigin.trim().slice(0, 120),
      ...(args.codeUrl !== undefined ? { codeUrl: args.codeUrl.trim().slice(0, 300) } : {}),
      ...(args.endpointUrl !== undefined ? { endpointUrl: args.endpointUrl.trim().slice(0, 300) } : {}),
      ...(args.config !== undefined ? { config: args.config } : {}),
      tools: args.type === "skill" ? [] : args.tools,
      ...(args.instructions !== undefined ? { instructions: args.instructions.slice(0, 4000) } : {}),
      ...(args.defaultCredentialRef !== undefined
        ? { defaultCredentialRef: args.defaultCredentialRef.trim() }
        : {}),
      updatedAt: now,
    };

    if (existing) {
      await ctx.db.patch(existing._id, record);
      return { status: "updated" as const, id: existing._id, extensionId: args.extensionId };
    }

    const id = await ctx.db.insert("extensionRegistry", {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      extensionId: args.extensionId,
      ...record,
      createdAt: now,
    });
    return { status: "created" as const, id, extensionId: args.extensionId };
  },
});

/** Asigna una extensión del mismo workspace a un agente (nodo del Agent Office). */
export const assignExtensionToAgent = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    agentKey: v.string(),
    extensionId: v.string(),
    enabled: v.optional(v.boolean()),
    credentialRef: v.optional(v.string()),
    allowedTools: v.optional(v.array(v.string())),
    updatedBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    requireSafeId(args.agentKey, "agentKey");
    requireSafeId(args.extensionId, "extensionId");
    if (args.credentialRef) requireSafeId(args.credentialRef, "credentialRef");

    const ext = await ctx.db
      .query("extensionRegistry")
      .withIndex("by_tenant_workspace_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("extensionId", args.extensionId)
      )
      .first();

    if (!ext) {
      throw new Error(`La extensión '${args.extensionId}' no existe en este workspace.`);
    }

    const now = new Date().toISOString();
    const existing = await ctx.db
      .query("agentExtensionAssignments")
      .withIndex("by_tenant_workspace_agent_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("agentKey", args.agentKey)
          .eq("extensionId", args.extensionId)
      )
      .first();

    const enabled = args.enabled ?? true;
    if (existing) {
      await ctx.db.patch(existing._id, {
        enabled,
        ...(args.credentialRef !== undefined ? { credentialRef: args.credentialRef } : {}),
        ...(args.allowedTools !== undefined ? { allowedTools: args.allowedTools } : {}),
        ...(args.updatedBy !== undefined ? { updatedBy: args.updatedBy } : {}),
        updatedAt: now,
      });
      return { ok: true as const, assignmentId: existing._id, enabled };
    }

    const assignmentId = await ctx.db.insert("agentExtensionAssignments", {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      agentKey: args.agentKey,
      extensionId: args.extensionId,
      enabled,
      ...(args.credentialRef !== undefined ? { credentialRef: args.credentialRef } : {}),
      ...(args.allowedTools !== undefined ? { allowedTools: args.allowedTools } : {}),
      ...(args.updatedBy !== undefined ? { updatedBy: args.updatedBy } : {}),
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true as const, assignmentId, enabled };
  },
});

/** Habilita o deshabilita una extensión para un agente concreto (consumido por UI de Kevin). */
export const setAgentExtensionEnabled = mutation({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    agentKey: v.string(),
    extensionId: v.string(),
    enabled: v.boolean(),
    updatedBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    requireSafeId(args.agentKey, "agentKey");
    requireSafeId(args.extensionId, "extensionId");

    const ext = await ctx.db
      .query("extensionRegistry")
      .withIndex("by_tenant_workspace_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("extensionId", args.extensionId)
      )
      .first();

    if (!ext) {
      throw new Error(`Extensión '${args.extensionId}' no encontrada en el workspace autorizado.`);
    }

    const now = new Date().toISOString();
    const existing = await ctx.db
      .query("agentExtensionAssignments")
      .withIndex("by_tenant_workspace_agent_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("agentKey", args.agentKey)
          .eq("extensionId", args.extensionId)
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        enabled: args.enabled,
        ...(args.updatedBy !== undefined ? { updatedBy: args.updatedBy } : {}),
        updatedAt: now,
      });
      return { ok: true as const, extensionId: args.extensionId, agentKey: args.agentKey, enabled: args.enabled };
    }

    await ctx.db.insert("agentExtensionAssignments", {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      agentKey: args.agentKey,
      extensionId: args.extensionId,
      enabled: args.enabled,
      ...(args.updatedBy !== undefined ? { updatedBy: args.updatedBy } : {}),
      createdAt: now,
      updatedAt: now,
    });
    return { ok: true as const, extensionId: args.extensionId, agentKey: args.agentKey, enabled: args.enabled };
  },
});

/** Lista el catálogo del workspace y, si se pasa agentKey, su estado enabled por nodo. */
export const listWorkspaceExtensions = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    agentKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    if (args.agentKey) requireSafeId(args.agentKey, "agentKey");

    const extensions = await ctx.db
      .query("extensionRegistry")
      .withIndex("by_tenant_workspace", (q) =>
        q.eq("tenantId", args.tenantId).eq("workspaceId", args.workspaceId)
      )
      .collect();

    const assignments = args.agentKey
      ? await ctx.db
          .query("agentExtensionAssignments")
          .withIndex("by_tenant_workspace_agent", (q) =>
            q
              .eq("tenantId", args.tenantId)
              .eq("workspaceId", args.workspaceId)
              .eq("agentKey", args.agentKey as string)
          )
          .collect()
      : [];

    const byExt = new Map(assignments.map((a) => [a.extensionId, a]));

    return extensions.map((ext) => {
      const assignment = byExt.get(ext.extensionId);
      return {
        extensionId: ext.extensionId,
        name: ext.name,
        description: ext.description ?? null,
        type: ext.type,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
        endpointUrl: ext.endpointUrl ?? null,
        config: ext.config ?? {},
        tools: ext.tools,
        instructions: ext.instructions ?? null,
        hasCredentialRef: Boolean(assignment?.credentialRef ?? ext.defaultCredentialRef),
        assigned: Boolean(assignment),
        enabled: assignment?.enabled ?? false,
        allowedTools: assignment?.allowedTools ?? null,
        updatedAt: assignment?.updatedAt ?? ext.updatedAt,
      };
    });
  },
});

/** Compuerta de validación servidor-side antes de invocar una herramienta externa. */
export const authorizeExtensionInvocation = query({
  args: {
    serverSecret: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    agentKey: v.string(),
    extensionId: v.string(),
    toolId: v.string(),
    humanApproved: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    requireSafeId(args.tenantId, "tenantId");
    requireSafeId(args.workspaceId, "workspaceId");
    requireSafeId(args.agentKey, "agentKey");
    requireSafeId(args.extensionId, "extensionId");
    requireSafeId(args.toolId, "toolId");

    // 1. Verificar pertenencia al tenant + workspace
    const ext = await ctx.db
      .query("extensionRegistry")
      .withIndex("by_tenant_workspace_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("extensionId", args.extensionId)
      )
      .first();

    if (!ext) {
      return {
        authorized: false as const,
        code: "WORKSPACE_MISMATCH" as const,
        reason: `La extensión '${args.extensionId}' no existe o pertenece a otro workspace.`,
      };
    }

    // 2. Verificar asignación y estado enabled === true para este agente
    const assignment = await ctx.db
      .query("agentExtensionAssignments")
      .withIndex("by_tenant_workspace_agent_ext", (q) =>
        q
          .eq("tenantId", args.tenantId)
          .eq("workspaceId", args.workspaceId)
          .eq("agentKey", args.agentKey)
          .eq("extensionId", args.extensionId)
      )
      .first();

    if (!assignment || !assignment.enabled) {
      return {
        authorized: false as const,
        code: "EXTENSION_DISABLED" as const,
        reason: `La extensión '${args.extensionId}' está deshabilitada o no asignada al agente '${args.agentKey}'.`,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
      };
    }

    // 3. Skills aportan instrucciones, nunca permisos de ejecución
    if (ext.type === "skill") {
      return {
        authorized: false as const,
        code: "SKILL_NOT_EXECUTABLE" as const,
        reason: `'${args.extensionId}' es una skill (solo instrucciones) y no otorga permisos de ejecución.`,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
      };
    }

    // 4. Validar que toolId esté declarada y permitida
    const tool = ext.tools.find((t) => t.id === args.toolId);
    if (!tool) {
      return {
        authorized: false as const,
        code: "TOOL_NOT_ALLOWED" as const,
        reason: `La herramienta '${args.toolId}' no existe en la extensión '${args.extensionId}'.`,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
      };
    }

    if (assignment.allowedTools && !assignment.allowedTools.includes(args.toolId)) {
      return {
        authorized: false as const,
        code: "TOOL_NOT_ALLOWED" as const,
        reason: `La herramienta '${args.toolId}' no está habilitada en los permisos de este agente.`,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
      };
    }

    // 5. Lectura por defecto; escrituras externas requieren aprobación humana
    const needsApproval = tool.permission === "write" || tool.requiresHumanApproval === true;
    if (needsApproval && args.humanApproved !== true) {
      return {
        authorized: false as const,
        code: "APPROVAL_REQUIRED" as const,
        reason: `La herramienta '${args.toolId}' (${tool.permission}) requiere aprobación humana explícita.`,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
      };
    }

    return {
      authorized: true as const,
      extension: {
        extensionId: ext.extensionId,
        name: ext.name,
        type: ext.type,
        harnessOrigin: ext.harnessOrigin,
        codeUrl: ext.codeUrl ?? null,
        endpointUrl: ext.endpointUrl ?? null,
        config: ext.config ?? {},
      },
      tool,
      effectiveCredentialRef: assignment.credentialRef ?? ext.defaultCredentialRef ?? null,
    };
  },
});
/**
 * Registro de capacidades, asignación por agente y autorización server-side (P2).
 *
 * Alcance deliberado de este bloque:
 * - Declara qué capacidades existen y quién puede usarlas.
 * - Decide si una invocación está autorizada.
 * - NO ejecuta nada: no hay llamadas externas, ni cola, ni escrituras de negocio.
 *
 * El ejecutor se conectará en un bloque posterior; aquí no se toca el worker.
 */

import { mutation, query } from './_generated/server';
import { ConvexError, v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import { resolveExtensionExecutionLane, resolveExtensionHarnessType } from './lib/extensionAttribution';
import { buildExtensionIdempotencyKey } from './lib/activityIdempotency';
import {
  decideExtensionInvocation,
  isSafeCredentialRef,
  isSafeAuthHeader,
  normalizeEndpoint,
  sanitizeAllowedTools,
  validateExtensionDefinition,
} from './lib/extensionPolicy';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const extensionTypeValidator = v.union(
  v.literal('mcp'),
  v.literal('api'),
  v.literal('tool'),
  v.literal('skill'),
);

const extensionToolValidator = v.object({
  name: v.string(),
  permission: v.union(v.literal('read'), v.literal('write')),
  requiresHumanApproval: v.boolean(),
});

function nowIso() {
  return new Date().toISOString();
}

/**
 * Crea o actualiza una capacidad de la organización. Valida contra la política
 * (endpoint allowlisted, tools permitidas, escrituras con aprobación).
 */
export const upsertExtensionServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    key: v.string(),
    name: v.string(),
    type: extensionTypeValidator,
    endpointUrl: v.optional(v.string()),
    config: v.optional(v.any()),
    tools: v.array(extensionToolValidator),
    defaultCredentialRef: v.optional(v.string()),
    authMode: v.optional(v.union(v.literal('none'), v.literal('api_key'))),
    authHeaderName: v.optional(v.string()),
    enabled: v.boolean(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const validation = validateExtensionDefinition({
      key: args.key,
      name: args.name,
      type: args.type,
      endpointUrl: args.endpointUrl,
      tools: args.tools,
      authMode: args.authMode,
      authHeaderName: args.authHeaderName,
    });
    if (!validation.ok) {
      throw new Error(`invalid_extension: ${validation.errors.join('; ')}`);
    }
    if (args.defaultCredentialRef && !isSafeCredentialRef(args.defaultCredentialRef)) {
      throw new Error('invalid_credential_ref');
    }
    if (args.authHeaderName && !isSafeAuthHeader(args.authHeaderName)) {
      throw new Error('invalid_auth_header');
    }

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) {
      throw new Error('organization_not_found');
    }

    const endpointUrl = args.endpointUrl ? normalizeEndpoint(args.endpointUrl) ?? undefined : undefined;
    const timestamp = nowIso();

    const existing = await ctx.db
      .query('extensions')
      .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', args.key))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        name: args.name,
        type: args.type,
        endpointUrl,
        config: args.config,
        tools: args.tools,
        defaultCredentialRef: args.defaultCredentialRef,
        authMode: args.authMode ?? 'none',
        authHeaderName: args.authHeaderName,
        enabled: args.enabled,
        updatedAt: timestamp,
      });
      return { extensionId: existing._id, created: false };
    }

    const extensionId = await ctx.db.insert('extensions', {
      organizationId: args.organizationId,
      key: args.key,
      name: args.name,
      type: args.type,
      endpointUrl,
      config: args.config,
      tools: args.tools,
      defaultCredentialRef: args.defaultCredentialRef,
      authMode: args.authMode ?? 'none',
      authHeaderName: args.authHeaderName,
      enabled: args.enabled,
      createdBy: args.actor,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return { extensionId, created: true };
  },
});

/** Catálogo de capacidades de una organización. */
export const listExtensionsServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');

    const rows = await ctx.db
      .query('extensions')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();

    return rows.map((row) => ({
      extensionId: row._id,
      key: row.key,
      name: row.name,
      type: row.type,
      endpointUrl: row.endpointUrl,
      authMode: row.authMode ?? 'none',
      authHeaderName: row.authHeaderName ?? null,
      tools: row.tools,
      enabled: row.enabled,
      updatedAt: row.updatedAt,
    }));
  },
});

/**
 * Asigna una capacidad a un agente dentro de una sesión. Exige que la sesión
 * pertenezca a la organización y que el agente exista en esa sesión.
 */
export const assignExtensionToAgentServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    enabled: v.boolean(),
    allowedTools: v.array(v.string()),
    credentialRef: v.optional(v.string()),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    const organizationId = session.organizationId;
    await requireOrgRole(ctx, organizationId, args.actorAddress, 'admin');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) {
      throw new Error('agent_not_in_session');
    }

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      throw new Error('extension_not_found');
    }
    if (String(extension.organizationId) !== String(organizationId)) {
      throw new Error('extension_org_mismatch');
    }
    if (args.credentialRef && !isSafeCredentialRef(args.credentialRef)) {
      throw new Error('invalid_credential_ref');
    }

    const allowedTools = sanitizeAllowedTools(
      { key: extension.key, name: extension.name, type: extension.type, endpointUrl: extension.endpointUrl, tools: extension.tools },
      args.allowedTools,
    );
    if (allowedTools.length === 0) {
      throw new Error('no_allowed_tools');
    }

    const timestamp = nowIso();
    const existing = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        enabled: args.enabled,
        allowedTools,
        credentialRef: args.credentialRef,
        updatedBy: args.actor,
        updatedAt: timestamp,
      });
      return { assignmentId: existing._id, created: false, allowedTools };
    }

    const assignmentId = await ctx.db.insert('agentExtensionAssignments', {
      organizationId,
      sessionId: args.sessionId,
      agentKey: args.agentKey,
      extensionId: args.extensionId,
      enabled: args.enabled,
      allowedTools,
      credentialRef: args.credentialRef,
      updatedBy: args.actor,
      createdAt: timestamp,
      updatedAt: timestamp,
    });

    return { assignmentId, created: true, allowedTools };
  },
});

/** Habilita o deshabilita una asignación existente. */
export const setAssignmentEnabledServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
    assignmentId: v.id('agentExtensionAssignments'),
    enabled: v.boolean(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const assignment = await ctx.db.get(args.assignmentId);
    if (!assignment) {
      throw new Error('assignment_not_found');
    }
    if (args.organizationId && String(assignment.organizationId) !== String(args.organizationId)) {
      throw new Error('assignment_org_mismatch');
    }
    await requireOrgRole(ctx, assignment.organizationId, args.actorAddress, 'admin');

    await ctx.db.patch(args.assignmentId, {
      enabled: args.enabled,
      updatedBy: args.actor,
      updatedAt: nowIso(),
    });

    return { assignmentId: args.assignmentId, enabled: args.enabled };
  },
});

/** Capacidades asignadas a un agente concreto de una sesión. */
export const listSessionExtensionsServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

    const assignments = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .collect();

    const results = [];
    for (const assignment of assignments) {
      const extension = await ctx.db.get(assignment.extensionId);
      if (!extension) continue;
      results.push({
        assignmentId: assignment._id,
        extensionId: extension._id,
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        extensionEnabled: extension.enabled,
        assignmentEnabled: assignment.enabled,
        allowedTools: assignment.allowedTools,
      });
    }
    return results;
  },
});

/**
 * Decide si `(agentKey, extensionId, toolId)` está autorizado en una sesión.
 * Es una query sin efectos: no encola, no ejecuta y no escribe nada.
 */
export const authorizeExtensionInvocationServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');

    const session = await ctx.db.get(args.sessionId);
    const sessionBelongsToOrganization =
      Boolean(session) && String(session?.organizationId) === String(args.organizationId);

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      return { allowed: false as const, code: 'extension_not_found' as const, requiresProposal: false };
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();

    const assignment = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    const decision = decideExtensionInvocation({
      context: {
        organizationId: String(args.organizationId),
        sessionId: String(args.sessionId),
        agentKey: args.agentKey,
        sessionBelongsToOrganization,
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        tools: extension.tools,
        enabled: extension.enabled,
      },
      assignment: assignment
        ? {
            organizationId: String(assignment.organizationId),
            sessionId: String(assignment.sessionId),
            agentKey: assignment.agentKey,
            enabled: assignment.enabled,
            allowedTools: assignment.allowedTools,
          }
        : null,
      toolId: args.toolId,
    });

    return decision;
  },
});

/**
 * Encola una invocación de capacidad reutilizando la cola existente
 * (`harnessActivities`) y el mismo contrato de eventos. No ejecuta nada:
 * el worker la recogerá y la ejecutará con su adaptador.
 *
 * Rechaza escrituras: en este bloque ninguna tool `write` puede solicitarse.
 */
export const enqueueExtensionInvocationServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    tenantId: v.string(),
    workspaceId: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
    args: v.optional(v.any()),
    harnessType: v.optional(v.string()),
    /** Fuerza una ejecución nueva aunque exista una equivalente pendiente/en ejecución. */
    forceNew: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) {
      throw new Error('session_not_found');
    }
    if (args.organizationId && String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_org_mismatch');
    }
    const organizationId = session.organizationId;
    await requireOrgRole(ctx, organizationId, args.actorAddress, 'operator');

    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      throw new ConvexError({ code: 'extension_not_found', message: 'La capacidad no existe.' });
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();

    const assignment = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    const decision = decideExtensionInvocation({
      context: {
        organizationId: String(organizationId),
        sessionId: String(args.sessionId),
        agentKey: args.agentKey,
        sessionBelongsToOrganization: true,
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        tools: extension.tools,
        enabled: extension.enabled,
      },
      assignment: assignment
        ? {
            organizationId: String(assignment.organizationId),
            sessionId: String(assignment.sessionId),
            agentKey: assignment.agentKey,
            enabled: assignment.enabled,
            allowedTools: assignment.allowedTools,
          }
        : null,
      toolId: args.toolId,
    });

    if (!decision.allowed) {
      throw new ConvexError({ code: 'extension_denied', message: `Invocación no autorizada: ${decision.code}.` });
    }
    if (decision.requiresProposal) {
      throw new ConvexError({
        code: 'write_requires_proposal',
        message: 'Las escrituras externas no están habilitadas en este bloque.',
      });
    }

    const input = {
      extensionId: String(args.extensionId),
      extensionKey: extension.key,
      toolId: args.toolId,
      args: args.args ?? {},
      organizationId: String(organizationId),
      sessionId: String(args.sessionId),
      agentKey: args.agentKey,
      requestedBy: args.actorAddress.toLowerCase(),
    };
    const inputJson = JSON.stringify(input);
    if (inputJson.length > 32_000) {
      throw new ConvexError({ code: 'input_too_large', message: 'El input de la invocación es demasiado grande.' });
    }

    const harnessType = resolveExtensionHarnessType(args.harnessType, agent?.role);
    const executionHarnessType = resolveExtensionExecutionLane(args.harnessType, agent?.role);
    const idempotencyKey = buildExtensionIdempotencyKey({
      sessionId: String(args.sessionId),
      agentKey: args.agentKey,
      extensionId: String(args.extensionId),
      toolId: args.toolId,
      args: args.args ?? {},
    });
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // Idempotencia: reutiliza una solicitud equivalente que siga pendiente o en
    // ejecución. Una solicitud terminada no bloquea una nueva ejecución; para
    // repetir mientras hay una activa, el solicitante usa forceNew.
    if (!args.forceNew) {
      const sameKey = await ctx.db
        .query('harnessActivities')
        .withIndex('by_tenant_idempotency', (q) =>
          q.eq('tenantId', args.tenantId).eq('idempotencyKey', idempotencyKey),
        )
        .order('desc')
        .take(20);
      const pending = sameKey.find((row) => row.status === 'queued' || row.status === 'running');
      if (pending) {
        return {
          activityId: pending.activityId,
          runId: pending.runId,
          status: pending.status,
          idempotent: true as const,
        };
      }
    }

    const storedKey = idempotencyKey;
    const suffix = Math.random().toString(36).slice(2, 8);
    const activityId = `act_${now.toString(36)}_${suffix}`;
    const runId = `run_${harnessType}_${now.toString(36)}_${suffix}`;

    await ctx.db.insert('harnessActivities', {
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      activityId,
      runId,
      harnessType,
      executionHarnessType,
      agentKey: args.agentKey,
      idempotencyKey: storedKey,
      activity: 'extension_invoke',
      title: `Invocar ${extension.name}: ${args.toolId}`.slice(0, 120),
      input,
      status: 'queued',
      organizationId,
      sessionId: args.sessionId,
      createdBy: args.actorAddress.toLowerCase().slice(0, 80),
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    await ctx.db.insert('orchestratorEvents', {
      version: 'v1.0',
      tenantId: args.tenantId,
      workspaceId: args.workspaceId,
      runId,
      eventType: 'activity.assigned',
      payload: {
        activityId,
        harnessType,
        executionHarnessType,
        activity: 'extension_invoke',
        title: `Invocar ${extension.name}: ${args.toolId}`,
        input,
        extensionId: String(args.extensionId),
        extensionKey: extension.key,
        toolId: args.toolId,
        agentKey: args.agentKey,
        sessionId: String(args.sessionId),
        isMock: false,
      },
      ack: true,
      idempotencyKey: `activity_${activityId}_assigned`,
      timestamp: now,
      humanApprovalRequired: false,
    });

    return { activityId, runId, status: 'queued' as const, idempotent: false as const };
  },
});

/**
 * Resuelve en ejecución el endpoint y la tool de una actividad `extension_invoke`.
 * El worker lo usa para revalidar que la asignación sigue vigente antes de llamar
 * al MCP. No ejecuta ni escribe nada.
 */
export const resolveExtensionInvocationServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    extensionId: v.id('extensions'),
    toolId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    const extension = await ctx.db.get(args.extensionId);
    if (!extension) {
      return { allowed: false as const, code: 'extension_not_found' as const };
    }

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();

    const assignment = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_scope_extension', (q) =>
        q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey).eq('extensionId', args.extensionId),
      )
      .first();

    const decision = decideExtensionInvocation({
      context: {
        organizationId: String(args.organizationId),
        sessionId: String(args.sessionId),
        agentKey: args.agentKey,
        sessionBelongsToOrganization:
          Boolean(session) && String(session?.organizationId) === String(args.organizationId),
        agentExistsInSession: Boolean(agent),
      },
      extension: {
        organizationId: String(extension.organizationId),
        key: extension.key,
        name: extension.name,
        type: extension.type,
        endpointUrl: extension.endpointUrl,
        tools: extension.tools,
        enabled: extension.enabled,
      },
      assignment: assignment
        ? {
            organizationId: String(assignment.organizationId),
            sessionId: String(assignment.sessionId),
            agentKey: assignment.agentKey,
            enabled: assignment.enabled,
            allowedTools: assignment.allowedTools,
          }
        : null,
      toolId: args.toolId,
    });

    if (!decision.allowed) {
      return { allowed: false as const, code: decision.code };
    }

    return {
      allowed: true as const,
      code: decision.code,
      kind:
        extension.type === 'tool'
          ? ('native' as const)
          : extension.type === 'api'
            ? ('api' as const)
            : ('mcp' as const),
      extensionKey: extension.key,
      extensionName: extension.name,
      endpointUrl: extension.endpointUrl ?? null,
      authMode: extension.authMode ?? 'none',
      authHeaderName: extension.authHeaderName ?? null,
      credentialRef: assignment?.credentialRef ?? extension.defaultCredentialRef ?? null,
      toolId: args.toolId,
      permission: decision.tool?.permission ?? 'read',
    };
  },
});

/**
 * Capacidades de la organización vistas desde un agente: incluye las asignadas
 * y las no asignadas, para que la UI pueda habilitar/deshabilitar.
 */
export const listAgentCapabilitiesServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .first();
    if (!agent) throw new Error('agent_not_in_session');

    const extensions = await ctx.db
      .query('extensions')
      .withIndex('by_org', (q) => q.eq('organizationId', session.organizationId))
      .collect();

    const assignments = await ctx.db
      .query('agentExtensionAssignments')
      .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey))
      .collect();
    const byExtension = new Map(assignments.map((assignment) => [String(assignment.extensionId), assignment]));

    return extensions.map((extension) => {
      const assignment = byExtension.get(String(extension._id));
      return {
        extensionId: extension._id,
        assignmentId: assignment?._id ?? null,
        key: extension.key,
        name: extension.name,
        type: extension.type,
        tools: extension.tools,
        extensionEnabled: extension.enabled,
        assigned: Boolean(assignment),
        assignmentEnabled: assignment?.enabled ?? false,
        allowedTools: assignment?.allowedTools ?? [],
        updatedAt: assignment?.updatedAt ?? extension.updatedAt,
      };
    });
  },
});

/**
 * Ejecuciones reales de capacidades para un agente: actividades `extension_invoke`
 * de la cola durable, con su estado y su resultado resumido.
 */
export const listExtensionRunsServer = query({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    tenantId: v.string(),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');

    const limit = Math.min(50, Math.max(1, Math.trunc(args.limit ?? 20)));
    const rows = await ctx.db
      .query('harnessActivities')
      .withIndex('by_tenant_createdAt', (q) => q.eq('tenantId', args.tenantId))
      .order('desc')
      .take(limit * 5);

    const sessionId = String(args.sessionId);
    return rows
      .filter((row) => {
        if (row.activity !== 'extension_invoke') return false;
        const input = (row.input ?? {}) as Record<string, unknown>;
        return String(input.sessionId ?? '') === sessionId && String(input.agentKey ?? '') === args.agentKey;
      })
      .slice(0, limit)
      .map((row) => {
        const input = (row.input ?? {}) as Record<string, unknown>;
        const result = (row.result ?? null) as Record<string, unknown> | null;
        return {
          activityId: row.activityId,
          runId: row.runId,
          status: row.status,
          toolId: String(input.toolId ?? ''),
          extensionKey: String(input.extensionKey ?? ''),
          createdAt: row.createdAt,
          finishedAt: row.finishedAt ?? null,
          error: row.error ?? null,
          summary: (result?.summary ?? null) as Record<string, unknown> | null,
        };
      });
  },
});

/**
 * Resuelve la capacidad de búsqueda habilitada para una actividad operativa.
 *
 * Es una lectura server-only para el worker: no confía en IDs que mande el
 * modelo. Elige de forma determinista entre las asignaciones activas del agente,
 * priorizando `web_search_exa` y luego `you-search`. No devuelve credenciales.
 */
const SEARCH_TOOL_PRIORITY = ['web_search_exa', 'you-search', 'web_search_advanced_exa'] as const;
const FETCH_TOOL_PRIORITY = ['web_fetch_exa', 'you-extract'] as const;

export const resolveSearchCapabilityServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.optional(v.string()),
    preferredKey: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const session = await ctx.db.get(args.sessionId);
    if (!session) return { allowed: false as const, code: 'session_not_found' as const };
    if (String(session.organizationId) !== String(args.organizationId)) {
      return { allowed: false as const, code: 'session_org_mismatch' as const };
    }

    const assignments = args.agentKey
      ? await ctx.db
          .query('agentExtensionAssignments')
          .withIndex('by_session_agent', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.agentKey!))
          .collect()
      : (await ctx.db
          .query('agentExtensionAssignments')
          .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
          .collect()).filter((row) => String(row.sessionId) === String(args.sessionId));

    const candidates: Array<{
      extensionId: string;
      extensionKey: string;
      extensionName: string;
      endpointUrl: string;
      authMode: 'none' | 'api_key';
      searchTool: string;
      fetchTool: string | null;
      priority: number;
    }> = [];

    for (const assignment of assignments) {
      if (!assignment.enabled) continue;
      const extension = await ctx.db.get(assignment.extensionId);
      if (!extension || !extension.enabled || extension.type !== 'mcp' || !extension.endpointUrl) continue;
      const allowed = new Set(assignment.allowedTools);
      const readTools = extension.tools.filter((tool) => tool.permission === 'read' && allowed.has(tool.name));
      const search = readTools
        .map((tool) => ({ name: tool.name, priority: SEARCH_TOOL_PRIORITY.indexOf(tool.name as (typeof SEARCH_TOOL_PRIORITY)[number]) }))
        .filter((tool) => tool.priority >= 0)
        .sort((a, b) => a.priority - b.priority)[0];
      if (!search) continue;
      const fetch = readTools
        .map((tool) => ({ name: tool.name, priority: FETCH_TOOL_PRIORITY.indexOf(tool.name as (typeof FETCH_TOOL_PRIORITY)[number]) }))
        .filter((tool) => tool.priority >= 0)
        .sort((a, b) => a.priority - b.priority)[0];
      candidates.push({
        extensionId: String(extension._id),
        extensionKey: extension.key,
        extensionName: extension.name,
        endpointUrl: extension.endpointUrl,
        authMode: extension.authMode === 'api_key' ? 'api_key' : 'none',
        searchTool: search.name,
        fetchTool: fetch?.name ?? null,
        priority: search.priority,
      });
    }

    if (!candidates.length) {
      return {
        allowed: false as const,
        code: 'search_capability_unavailable' as const,
        message: 'El agente no tiene una capacidad de búsqueda habilitada (web_search_exa o you-search).',
      };
    }

    const preferred = args.preferredKey?.trim()
      ? candidates.filter((row) => row.extensionKey === args.preferredKey?.trim())
      : [];
    const chosen = (preferred.length ? preferred : candidates).sort(
      (a, b) => a.priority - b.priority || a.extensionKey.localeCompare(b.extensionKey),
    )[0];

    if (chosen.authMode === 'api_key') {
      return {
        allowed: false as const,
        code: 'search_auth_required' as const,
        message: `La capacidad ${chosen.extensionKey} requiere una credencial; usa una fuente keyless o configura el gestor de secretos.`,
      };
    }

    return {
      allowed: true as const,
      extensionId: chosen.extensionId,
      extensionKey: chosen.extensionKey,
      extensionName: chosen.extensionName,
      endpointUrl: chosen.endpointUrl,
      searchTool: chosen.searchTool,
      fetchTool: chosen.fetchTool,
    };
  },
});

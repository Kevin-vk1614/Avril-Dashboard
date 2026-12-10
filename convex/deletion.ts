import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';

/**
 * Danger Zone — soporte de borrado seguro.
 *
 * Este módulo NO borra datos. Solo:
 * - expone el trabajo activo (actividades/delegaciones pendientes o en ejecución);
 * - cancela actividades en cola con el mismo estado que ya usa la cola;
 * - marca/desmarca sesión/workspace como "en eliminación" para bloquear nuevas
 *   ejecuciones mientras se espera a que termine lo que ya está corriendo.
 */
const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

type ActiveActivity = {
  activityId: string;
  title: string;
  activity: string;
  harnessType: string;
  sessionId: string | null;
  status: string;
  claimedBy: string | null;
  createdAt: string;
};

type ActiveDelegation = {
  delegationId: string;
  sessionId: string;
  childAgentKey: string;
  objective: string;
  status: string;
  cancelRequestedAt: string | null;
  createdAt: string;
};

export const getActiveWorkServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionIds: v.optional(v.array(v.id('orchestrationSessions'))),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const organization = await ctx.db.get(args.organizationId);
    if (!organization) throw new Error('organization_not_found');

    const requestedSessions = new Set((args.sessionIds ?? []).map((id) => String(id)));
    if (requestedSessions.size > 0) {
      for (const sessionId of args.sessionIds ?? []) {
        const session = await ctx.db.get(sessionId);
        if (!session || String(session.organizationId) !== String(args.organizationId)) {
          throw new Error('session_org_mismatch');
        }
      }
    }

    const matchesSession = (sessionId: unknown) =>
      requestedSessions.size === 0 || (sessionId !== undefined && requestedSessions.has(String(sessionId)));

    // Incluye actividades por organización y por sesión: una actividad legacy
    // con sessionId pero sin organizationId sigue perteneciendo a la sesión.
    const sessionIdsToScan = requestedSessions.size
      ? (args.sessionIds ?? [])
      : (
          await ctx.db
            .query('orchestrationSessions')
            .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
            .collect()
        ).map((session) => session._id);

    const activityMap = new Map<string, any>();
    const orgActivities = await ctx.db
      .query('harnessActivities')
      .filter((q) => q.eq(q.field('organizationId'), args.organizationId))
      .collect();
    for (const row of orgActivities) activityMap.set(String(row._id), row);
    for (const sessionId of sessionIdsToScan) {
      const rows = await ctx.db
        .query('harnessActivities')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', sessionId))
        .collect();
      for (const row of rows) activityMap.set(String(row._id), row);
    }

    const activities: ActiveActivity[] = [...activityMap.values()]
      .filter((row) => row.status === 'queued' || row.status === 'running')
      .filter((row) => matchesSession(row.sessionId))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map((row) => ({
        activityId: row.activityId,
        title: row.title,
        activity: row.activity,
        harnessType: row.harnessType,
        sessionId: row.sessionId ? String(row.sessionId) : null,
        status: row.status,
        claimedBy: row.claimedBy ?? null,
        createdAt: row.createdAt,
      }));

    const delegationMap = new Map<string, any>();
    const orgDelegations = await ctx.db
      .query('agentDelegations')
      .filter((q) => q.eq(q.field('organizationId'), args.organizationId))
      .collect();
    for (const row of orgDelegations) delegationMap.set(String(row._id), row);
    for (const sessionId of sessionIdsToScan) {
      const rows = await ctx.db
        .query('agentDelegations')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', sessionId))
        .collect();
      for (const row of rows) delegationMap.set(String(row._id), row);
    }

    const delegations: ActiveDelegation[] = [...delegationMap.values()]
      .filter((row) => row.status === 'queued' || row.status === 'running')
      .filter((row) => matchesSession(row.sessionId))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map((row) => ({
        delegationId: String(row._id),
        sessionId: String(row.sessionId),
        childAgentKey: row.childAgentKey,
        objective: row.objective,
        status: row.status,
        cancelRequestedAt: row.cancelRequestedAt ?? null,
        createdAt: row.createdAt,
      }));

    return { activities, delegations };
  },
});

/**
 * Cancela únicamente actividades en cola. Las que están corriendo se dejan
 * terminar; el endpoint de borrado espera a que no quede ninguna activa.
 */
export const cancelQueuedActivitiesServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    sessionIds: v.optional(v.array(v.id('orchestrationSessions'))),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    for (const sessionId of args.sessionIds ?? []) {
      const session = await ctx.db.get(sessionId);
      if (!session || String(session.organizationId) !== String(args.organizationId)) {
        throw new Error('session_org_mismatch');
      }
    }

    const requestedSessions = new Set((args.sessionIds ?? []).map((id) => String(id)));
    const now = new Date().toISOString();

    const sessionIdsToScan = requestedSessions.size
      ? (args.sessionIds ?? [])
      : (
          await ctx.db
            .query('orchestrationSessions')
            .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
            .collect()
        ).map((session) => session._id);

    const activityMap = new Map<string, any>();
    const orgRows = await ctx.db
      .query('harnessActivities')
      .filter((q) => q.eq(q.field('organizationId'), args.organizationId))
      .collect();
    for (const row of orgRows) activityMap.set(String(row._id), row);
    for (const sessionId of sessionIdsToScan) {
      const rows = await ctx.db
        .query('harnessActivities')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', sessionId))
        .collect();
      for (const row of rows) activityMap.set(String(row._id), row);
    }

    const cancelled: string[] = [];
    for (const row of activityMap.values()) {
      if (row.status !== 'queued') continue;
      if (requestedSessions.size > 0 && (!row.sessionId || !requestedSessions.has(String(row.sessionId)))) {
        continue;
      }
      await ctx.db.patch(row._id, { status: 'cancelled', updatedAt: now, finishedAt: now });
      cancelled.push(row.activityId);
    }

    return { cancelled: cancelled.length, activityIds: cancelled };
  },
});

export const markSessionDeletionPendingServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'admin');
    const now = new Date().toISOString();
    if (!session.deletingAt) {
      await ctx.db.patch(args.sessionId, { deletingAt: now, updatedAt: now });
    }
    return { sessionId: String(args.sessionId), deletingAt: session.deletingAt ?? now };
  },
});

export const markOrganizationDeletionPendingServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'owner');
    const now = new Date().toISOString();
    await ctx.db.patch(args.organizationId, { deletingAt: now });

    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    for (const session of sessions) {
      if (!session.deletingAt) {
        await ctx.db.patch(session._id, { deletingAt: now, updatedAt: now });
      }
    }
    return { organizationId: String(args.organizationId), sessions: sessions.length, deletingAt: now };
  },
});

export const clearSessionDeletionPendingServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'admin');
    await ctx.db.patch(args.sessionId, { deletingAt: undefined, updatedAt: new Date().toISOString() });
    return { sessionId: String(args.sessionId), deletingAt: null };
  },
});

export const clearOrganizationDeletionPendingServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'owner');
    const now = new Date().toISOString();
    await ctx.db.patch(args.organizationId, { deletingAt: undefined });
    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    for (const session of sessions) {
      if (session.deletingAt) {
        await ctx.db.patch(session._id, { deletingAt: undefined, updatedAt: now });
      }
    }
    return { organizationId: String(args.organizationId), deletingAt: null };
  },
});

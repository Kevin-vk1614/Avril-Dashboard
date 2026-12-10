import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import { decideMissionReservation } from './lib/missionBudget';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) throw new Error('Unauthorized: invalid or missing server secret.');
}

function missionPublic(row: any) {
  const consumed = (row.consumedInputTokens ?? 0) + (row.consumedOutputTokens ?? 0);
  return {
    _id: row._id,
    organizationId: row.organizationId,
    sessionId: row.sessionId,
    parentAgentKey: row.parentAgentKey,
    planId: row.planId ?? null,
    objectiveId: row.objectiveId ?? null,
    title: row.title,
    objective: row.objective,
    successCriteria: row.successCriteria ?? [],
    authorizations: row.authorizations ?? [],
    restrictions: row.restrictions ?? [],
    status: row.status,
    authorizedBudgetTokens: row.authorizedBudgetTokens,
    consumedInputTokens: row.consumedInputTokens ?? 0,
    consumedOutputTokens: row.consumedOutputTokens ?? 0,
    consumedTokens: consumed,
    reservedTokens: row.reservedTokens ?? 0,
    availableTokens: Math.max(0, row.authorizedBudgetTokens - consumed - (row.reservedTokens ?? 0)),
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    pausedAt: row.pausedAt ?? null,
    resumedAt: row.resumedAt ?? null,
    completedAt: row.completedAt ?? null,
    cancelReason: row.cancelReason ?? null,
    lastCheckpointId: row.lastCheckpointId ?? null,
  };
}

export const createAgentMissionServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    parentAgentKey: v.string(),
    title: v.string(),
    objective: v.string(),
    successCriteria: v.array(v.string()),
    authorizations: v.array(v.string()),
    restrictions: v.array(v.string()),
    authorizedBudgetTokens: v.number(),
    actorAddress: v.string(),
    planId: v.optional(v.id('plans')),
    objectiveId: v.optional(v.id('objectives')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    if (String(session.organizationId) !== String(args.organizationId)) throw new Error('session_org_mismatch');
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const parent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', args.parentAgentKey))
      .first();
    if (!parent) throw new Error('parent_not_in_session');

    if (args.planId) {
      const plan = await ctx.db.get(args.planId);
      if (!plan || String(plan.organizationId) !== String(args.organizationId)) throw new Error('plan_org_mismatch');
    }
    if (args.objectiveId) {
      const objective = await ctx.db.get(args.objectiveId);
      if (!objective || String(objective.organizationId) !== String(args.organizationId)) throw new Error('objective_org_mismatch');
    }

    const budget = Math.max(4_000, Math.min(Math.trunc(args.authorizedBudgetTokens), 4_000_000));
    const now = new Date().toISOString();
    const id = await ctx.db.insert('agentMissions', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      parentAgentKey: args.parentAgentKey,
      ...(args.planId ? { planId: args.planId } : {}),
      ...(args.objectiveId ? { objectiveId: args.objectiveId } : {}),
      title: args.title.slice(0, 160),
      objective: args.objective.slice(0, 4_000),
      successCriteria: args.successCriteria.slice(0, 20).map((entry) => entry.slice(0, 500)),
      authorizations: args.authorizations.slice(0, 20).map((entry) => entry.slice(0, 500)),
      restrictions: args.restrictions.slice(0, 20).map((entry) => entry.slice(0, 500)),
      status: 'active',
      authorizedBudgetTokens: budget,
      consumedInputTokens: 0,
      consumedOutputTokens: 0,
      reservedTokens: 0,
      createdBy: args.actorAddress.toLowerCase(),
      createdAt: now,
      updatedAt: now,
    });
    return missionPublic(await ctx.db.get(id));
  },
});

export const getAgentMissionServer = query({
  args: { serverSecret: v.string(), missionId: v.id('agentMissions') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const row = await ctx.db.get(args.missionId);
    return row ? missionPublic(row) : null;
  },
});

/**
 * S4 — última misión de la sesión, con cualquier estado.
 *
 * Permite que una continuación vinculada vea una misión exhausted/paused y se
 * bloquee en vez de caer silenciosamente al presupuesto general.
 */
export const getLatestAgentMissionServer = query({
  args: { serverSecret: v.string(), sessionId: v.id('orchestrationSessions') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('agentMissions')
      .withIndex('by_session_createdAt', (q) => q.eq('sessionId', args.sessionId))
      .order('desc')
      .take(1);
    return rows[0] ? missionPublic(rows[0]) : null;
  },
});

export const getActiveAgentMissionServer = query({
  args: { serverSecret: v.string(), sessionId: v.id('orchestrationSessions') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('agentMissions')
      .withIndex('by_session_status', (q) => q.eq('sessionId', args.sessionId).eq('status', 'active'))
      .order('desc')
      .take(1);
    return rows[0] ? missionPublic(rows[0]) : null;
  },
});

export const listAgentMissionsServer = query({
  args: { serverSecret: v.string(), sessionId: v.id('orchestrationSessions'), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const take = Math.max(1, Math.min(args.limit ?? 20, 100));
    const rows = await ctx.db
      .query('agentMissions')
      .withIndex('by_session_createdAt', (q) => q.eq('sessionId', args.sessionId))
      .order('desc')
      .take(take);
    return rows.map(missionPublic);
  },
});

export const increaseAgentMissionBudgetServer = mutation({
  args: {
    serverSecret: v.string(),
    missionId: v.id('agentMissions'),
    additionalBudgetTokens: v.number(),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    await requireOrgRole(ctx, mission.organizationId, args.actorAddress, 'admin');
    if (mission.status === 'cancelled' || mission.status === 'completed') throw new Error('mission_closed');
    const additional = Math.max(1, Math.trunc(args.additionalBudgetTokens));
    const now = new Date().toISOString();
    const authorized = mission.authorizedBudgetTokens + additional;
    await ctx.db.patch(args.missionId, {
      authorizedBudgetTokens: authorized,
      status: mission.status === 'exhausted' ? 'active' : mission.status,
      updatedAt: now,
    });
    return missionPublic(await ctx.db.get(args.missionId));
  },
});

export const pauseAgentMissionServer = mutation({
  args: { serverSecret: v.string(), missionId: v.id('agentMissions'), actorAddress: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    await requireOrgRole(ctx, mission.organizationId, args.actorAddress, 'admin');
    if (mission.status !== 'active') return missionPublic(mission);
    const now = new Date().toISOString();
    await ctx.db.patch(args.missionId, { status: 'paused', pausedAt: now, updatedAt: now });
    return missionPublic(await ctx.db.get(args.missionId));
  },
});

export const resumeAgentMissionServer = mutation({
  args: { serverSecret: v.string(), missionId: v.id('agentMissions'), actorAddress: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    await requireOrgRole(ctx, mission.organizationId, args.actorAddress, 'admin');
    if (mission.status !== 'paused' && mission.status !== 'exhausted') return missionPublic(mission);
    const available = mission.authorizedBudgetTokens - mission.consumedInputTokens - mission.consumedOutputTokens - mission.reservedTokens;
    if (available <= 0) throw new Error('mission_budget_exhausted');
    const now = new Date().toISOString();
    await ctx.db.patch(args.missionId, { status: 'active', resumedAt: now, updatedAt: now });
    return missionPublic(await ctx.db.get(args.missionId));
  },
});

export const cancelAgentMissionServer = mutation({
  args: { serverSecret: v.string(), missionId: v.id('agentMissions'), actorAddress: v.string(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    await requireOrgRole(ctx, mission.organizationId, args.actorAddress, 'admin');
    const now = new Date().toISOString();
    await ctx.db.patch(args.missionId, {
      status: 'cancelled',
      cancelReason: (args.reason ?? 'operator_cancelled').slice(0, 500),
      updatedAt: now,
    });
    return missionPublic(await ctx.db.get(args.missionId));
  },
});

export const completeAgentMissionServer = mutation({
  args: { serverSecret: v.string(), missionId: v.id('agentMissions'), actorAddress: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    await requireOrgRole(ctx, mission.organizationId, args.actorAddress, 'admin');
    if (mission.reservedTokens > 0) throw new Error('mission_has_active_reservations');
    const now = new Date().toISOString();
    await ctx.db.patch(args.missionId, { status: 'completed', completedAt: now, updatedAt: now });
    return missionPublic(await ctx.db.get(args.missionId));
  },
});

export const recordAgentMissionUsageServer = mutation({
  args: {
    serverSecret: v.string(),
    missionId: v.id('agentMissions'),
    turnId: v.string(),
    delegationId: v.optional(v.id('agentDelegations')),
    agentKey: v.string(),
    kind: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costUsd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    const existing = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_mission_turn', (q) => q.eq('missionId', args.missionId).eq('turnId', args.turnId))
      .first();

    const input = Math.max(0, Math.trunc(args.inputTokens));
    const output = Math.max(0, Math.trunc(args.outputTokens));
    const costUsd = Number.isFinite(args.costUsd) && Number(args.costUsd) > 0 ? Number(args.costUsd) : 0;
    const now = new Date().toISOString();

    /**
     * S4 — si este turno reservó saldo antes de llamar al proveedor, el
     * registro real liquida esa reserva en la MISMA mutación serializada.
     * Nunca se descuenta dos veces ni se deja la reserva viva.
     */
    if (existing) {
      if (existing.status !== 'reserved') {
        return { usage: existing, idempotent: true, mission: missionPublic(mission) };
      }
      const release = Math.max(0, existing.reservedTokens ?? 0);
      await ctx.db.patch(existing._id, {
        kind: args.kind.slice(0, 64),
        inputTokens: input,
        outputTokens: output,
        costUsd,
        reservedTokens: 0,
        status: 'settled',
        updatedAt: now,
      });
      const consumedInput = mission.consumedInputTokens + input;
      const consumedOutput = mission.consumedOutputTokens + output;
      const consumed = consumedInput + consumedOutput;
      await ctx.db.patch(args.missionId, {
        consumedInputTokens: consumedInput,
        consumedOutputTokens: consumedOutput,
        reservedTokens: Math.max(0, (mission.reservedTokens ?? 0) - release),
        status: mission.status === 'active' && consumed >= mission.authorizedBudgetTokens ? 'exhausted' : mission.status,
        updatedAt: now,
      });
      return {
        usage: await ctx.db.get(existing._id),
        idempotent: false,
        mission: missionPublic(await ctx.db.get(args.missionId)),
      };
    }

    const usageId = await ctx.db.insert('agentMissionUsage', {
      missionId: args.missionId,
      organizationId: mission.organizationId,
      sessionId: mission.sessionId,
      turnId: args.turnId.slice(0, 128),
      ...(args.delegationId ? { delegationId: args.delegationId } : {}),
      agentKey: args.agentKey.slice(0, 128),
      kind: args.kind.slice(0, 64),
      inputTokens: input,
      outputTokens: output,
      costUsd,
      reservedTokens: 0,
      status: 'settled',
      updatedAt: now,
      createdAt: now,
    });
    const consumedInput = mission.consumedInputTokens + input;
    const consumedOutput = mission.consumedOutputTokens + output;
    const consumed = consumedInput + consumedOutput;
    await ctx.db.patch(args.missionId, {
      consumedInputTokens: consumedInput,
      consumedOutputTokens: consumedOutput,
      status: mission.status === 'active' && consumed >= mission.authorizedBudgetTokens ? 'exhausted' : mission.status,
      updatedAt: now,
    });
    return { usage: await ctx.db.get(usageId), idempotent: false, mission: missionPublic(await ctx.db.get(args.missionId)) };
  },
});

/**
 * S4 — reserva atómica para un turno de chat financiado por misión.
 *
 * Se ejecuta antes de llamar al proveedor. La mutación de Convex serializa la
 * lectura de `reservedTokens` y la escritura, así que dos turnos concurrentes
 * (o un turno y una actividad) no pueden comprometer el mismo saldo. El
 * `turnId` hace la operación idempotente. El turno liquida con
 * `recordAgentMissionUsageServer` o libera con `releaseAgentMissionTurnServer`.
 */
export const reserveAgentMissionTurnServer = mutation({
  args: {
    serverSecret: v.string(),
    missionId: v.id('agentMissions'),
    turnId: v.string(),
    agentKey: v.string(),
    estimatedTokens: v.number(),
    /** Vida máxima de la reserva si el proceso muere antes de liquidarla. */
    ttlMs: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    if (!args.turnId || args.turnId.length > 128) throw new Error('turnId inválido.');
    let mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');

    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    // Libera reservas vencidas de turnos que murieron sin liquidar. Es acotado
    // al índice de la misión y no toca reservas vivas ni actividades.
    const reservedRows = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_mission_status', (q) =>
        q.eq('missionId', args.missionId).eq('status', 'reserved')
      )
      .collect();
    let expiredRelease = 0;
    for (const row of reservedRows) {
      if (!row.expiresAt || row.expiresAt > now) continue;
      expiredRelease += Math.max(0, row.reservedTokens ?? 0);
      await ctx.db.patch(row._id, {
        reservedTokens: 0,
        status: 'released',
        updatedAt: nowIso,
      });
    }
    if (expiredRelease > 0) {
      await ctx.db.patch(args.missionId, {
        reservedTokens: Math.max(0, (mission.reservedTokens ?? 0) - expiredRelease),
        updatedAt: nowIso,
      });
      mission = await ctx.db.get(args.missionId);
      if (!mission) throw new Error('mission_not_found');
    }

    const existing = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_mission_turn', (q) => q.eq('missionId', args.missionId).eq('turnId', args.turnId))
      .first();
    if (existing) {
      if (existing.status === 'reserved') {
        return {
          reserved: existing.reservedTokens ?? 0,
          idempotent: true,
          blocked: null,
          available: missionPublic(mission).availableTokens,
          mission: missionPublic(mission),
        };
      }
      return {
        reserved: 0,
        idempotent: true,
        blocked: 'mission_turn_already_closed',
        available: missionPublic(mission).availableTokens,
        mission: missionPublic(mission),
      };
    }

    const decision = decideMissionReservation(mission, args.estimatedTokens);
    if (!decision.ok) {
      return {
        reserved: 0,
        idempotent: false,
        blocked: decision.reason,
        available: decision.available,
        requested: decision.requested,
        mission: missionPublic(mission),
      };
    }

    const ttl = Math.max(60_000, Math.min(Math.trunc(args.ttlMs ?? 15 * 60_000), 30 * 60_000));
    await ctx.db.insert('agentMissionUsage', {
      missionId: args.missionId,
      organizationId: mission.organizationId,
      sessionId: mission.sessionId,
      turnId: args.turnId,
      agentKey: args.agentKey.slice(0, 128),
      kind: 'turn_reservation',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      reservedTokens: decision.reserved,
      status: 'reserved',
      expiresAt: now + ttl,
      updatedAt: nowIso,
      createdAt: nowIso,
    });
    await ctx.db.patch(args.missionId, {
      reservedTokens: (mission.reservedTokens ?? 0) + decision.reserved,
      updatedAt: nowIso,
    });
    return {
      reserved: decision.reserved,
      idempotent: false,
      blocked: null,
      available: decision.available,
      requested: Math.max(1, Math.trunc(args.estimatedTokens)),
      mission: missionPublic({
        ...mission,
        reservedTokens: (mission.reservedTokens ?? 0) + decision.reserved,
      }),
    };
  },
});

/** Libera una reserva de turno que no llegó a consumirse (error/cancelación). */
export const releaseAgentMissionTurnServer = mutation({
  args: {
    serverSecret: v.string(),
    missionId: v.id('agentMissions'),
    turnId: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    const existing = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_mission_turn', (q) => q.eq('missionId', args.missionId).eq('turnId', args.turnId))
      .first();
    if (!existing) return { released: 0, idempotent: true, mission: missionPublic(mission) };
    if (existing.status !== 'reserved') {
      return { released: 0, idempotent: true, mission: missionPublic(mission) };
    }
    const release = Math.max(0, existing.reservedTokens ?? 0);
    const now = new Date().toISOString();
    await ctx.db.patch(existing._id, {
      reservedTokens: 0,
      status: 'released',
      updatedAt: now,
    });
    await ctx.db.patch(args.missionId, {
      reservedTokens: Math.max(0, (mission.reservedTokens ?? 0) - release),
      updatedAt: now,
    });
    return {
      released: release,
      idempotent: false,
      mission: missionPublic(await ctx.db.get(args.missionId)),
    };
  },
});

/** Libera la reserva de una delegación y liquida su consumo real una sola vez. */
export const settleAgentMissionDelegationServer = mutation({
  args: {
    serverSecret: v.string(),
    delegationId: v.id('agentDelegations'),
    fallbackInputTokens: v.optional(v.number()),
    fallbackOutputTokens: v.optional(v.number()),
    fallbackCostUsd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const delegation = await ctx.db.get(args.delegationId);
    if (!delegation) throw new Error('delegation_not_found');
    if (!delegation.missionId) return { settled: false, reason: 'legacy_no_mission' };
    const mission = await ctx.db.get(delegation.missionId);
    if (!mission) throw new Error('mission_not_found');
    if (delegation.settledAt) return { settled: true, idempotent: true, mission: missionPublic(mission) };

    const usageRows = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_delegation', (q) => q.eq('delegationId', args.delegationId))
      .collect();
    const usageAlreadyCounted = usageRows.length > 0;
    let input = usageRows.reduce((sum, row) => sum + row.inputTokens, 0);
    let output = usageRows.reduce((sum, row) => sum + row.outputTokens, 0);
    if (!usageAlreadyCounted) {
      input = Math.max(0, Math.trunc(args.fallbackInputTokens ?? 0));
      output = Math.max(0, Math.trunc(args.fallbackOutputTokens ?? 0));
      if (input > 0 || output > 0) {
        await ctx.db.insert('agentMissionUsage', {
          missionId: delegation.missionId,
          organizationId: mission.organizationId,
          sessionId: mission.sessionId,
          turnId: `delegation:${delegation._id}`,
          delegationId: delegation._id,
          agentKey: delegation.childAgentKey,
          kind: 'delegation_settlement',
          inputTokens: input,
          outputTokens: output,
          costUsd: Number(args.fallbackCostUsd ?? 0) || 0,
          createdAt: new Date().toISOString(),
        });
      }
    }

    // Si el turno del hijo ya registró su usage, la misión ya lo consumió.
    // El settlement solo libera la reserva; nunca suma dos veces.
    const consumedInput = mission.consumedInputTokens + (usageAlreadyCounted ? 0 : input);
    const consumedOutput = mission.consumedOutputTokens + (usageAlreadyCounted ? 0 : output);
    const consumed = consumedInput + consumedOutput;
    const reserved = Math.max(0, mission.reservedTokens - (delegation.reservedTokens ?? delegation.childBudgetTokens ?? 0));
    const now = new Date().toISOString();
    await ctx.db.patch(delegation._id, {
      settledAt: now,
      settledInputTokens: input,
      settledOutputTokens: output,
      reservedTokens: 0,
      updatedAt: now,
    });
    await ctx.db.patch(mission._id, {
      consumedInputTokens: consumedInput,
      consumedOutputTokens: consumedOutput,
      reservedTokens: reserved,
      ...(delegation.checkpointId ? { lastCheckpointId: delegation.checkpointId } : {}),
      status: mission.status === 'active' && consumed >= mission.authorizedBudgetTokens ? 'exhausted' : mission.status,
      updatedAt: now,
    });
    return {
      settled: true,
      idempotent: false,
      inputTokens: input,
      outputTokens: output,
      mission: missionPublic(await ctx.db.get(mission._id)),
    };
  },
});

/**
 * O1 — reserva atómica de presupuesto para una actividad que usa inferencia
 * fuera de un chat delegado. La reserva vive en `harnessActivities` y se
 * refleja en `agentMissions.reservedTokens`; el adaptador la liquida al cerrar
 * cada llamada. No crea tablas nuevas.
 */
export const reserveAgentMissionActivityServer = mutation({
  args: {
    serverSecret: v.string(),
    activityId: v.string(),
    missionId: v.id('agentMissions'),
    estimatedTokens: v.number(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const mission = await ctx.db.get(args.missionId);
    if (!mission) throw new Error('mission_not_found');
    const activity = await ctx.db
      .query('harnessActivities')
      .withIndex('by_activity', (q) => q.eq('activityId', args.activityId))
      .first();
    if (!activity) throw new Error('activity_not_found');
    if (
      String(activity.organizationId) !== String(mission.organizationId) ||
      String(activity.sessionId) !== String(mission.sessionId)
    ) {
      throw new Error('activity_mission_scope_mismatch');
    }

    const already = activity.budgetReservedTokens ?? 0;
    if (already > 0) {
      return { reserved: already, idempotent: true, blocked: null, mission: missionPublic(mission) };
    }
    const decision = decideMissionReservation(mission, args.estimatedTokens);
    if (!decision.ok) {
      return {
        reserved: 0,
        idempotent: false,
        blocked: decision.reason,
        available: decision.available,
        requested: decision.requested,
        mission: missionPublic(mission),
      };
    }

    const now = new Date().toISOString();
    await ctx.db.patch(activity._id, { budgetReservedTokens: decision.reserved, updatedAt: now });
    await ctx.db.patch(mission._id, {
      reservedTokens: (mission.reservedTokens ?? 0) + decision.reserved,
      updatedAt: now,
    });
    return {
      reserved: decision.reserved,
      idempotent: false,
      blocked: null,
      available: decision.available,
      mission: missionPublic({ ...mission, reservedTokens: (mission.reservedTokens ?? 0) + decision.reserved }),
    };
  },
});

/** Liquida la reserva de una actividad con el consumo real de una llamada. */
export const settleAgentMissionActivityServer = mutation({
  args: {
    serverSecret: v.string(),
    activityId: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costUsd: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const activity = await ctx.db
      .query('harnessActivities')
      .withIndex('by_activity', (q) => q.eq('activityId', args.activityId))
      .first();
    if (!activity) throw new Error('activity_not_found');
    if (!activity.missionId) return { settled: false, reason: 'activity_without_mission' as const };
    const mission = await ctx.db.get(activity.missionId);
    if (!mission) throw new Error('mission_not_found');

    const turnId = `activity:${args.activityId}`;
    const existing = await ctx.db
      .query('agentMissionUsage')
      .withIndex('by_mission_turn', (q) => q.eq('missionId', activity.missionId!).eq('turnId', turnId))
      .first();
    const release = activity.budgetReservedTokens ?? 0;
    if (existing) {
      if (release > 0) {
        await ctx.db.patch(activity._id, { budgetReservedTokens: 0, updatedAt: new Date().toISOString() });
        await ctx.db.patch(mission._id, {
          reservedTokens: Math.max(0, mission.reservedTokens - release),
          updatedAt: new Date().toISOString(),
        });
      }
      return { settled: true, idempotent: true, mission: missionPublic(await ctx.db.get(mission._id)) };
    }

    const input = Math.max(0, Math.trunc(args.inputTokens));
    const output = Math.max(0, Math.trunc(args.outputTokens));
    const now = new Date().toISOString();
    await ctx.db.insert('agentMissionUsage', {
      missionId: activity.missionId,
      organizationId: mission.organizationId,
      sessionId: mission.sessionId,
      turnId,
      agentKey: activity.agentKey ?? activity.harnessType,
      kind: 'activity_inference',
      inputTokens: input,
      outputTokens: output,
      costUsd: Number.isFinite(args.costUsd) && Number(args.costUsd) > 0 ? Number(args.costUsd) : 0,
      createdAt: now,
    });

    const consumedInput = mission.consumedInputTokens + input;
    const consumedOutput = mission.consumedOutputTokens + output;
    const consumed = consumedInput + consumedOutput;
    await ctx.db.patch(activity._id, { budgetReservedTokens: 0, updatedAt: now });
    await ctx.db.patch(mission._id, {
      consumedInputTokens: consumedInput,
      consumedOutputTokens: consumedOutput,
      reservedTokens: Math.max(0, mission.reservedTokens - release),
      status: mission.status === 'active' && consumed >= mission.authorizedBudgetTokens ? 'exhausted' : mission.status,
      updatedAt: now,
    });
    return {
      settled: true,
      idempotent: false,
      inputTokens: input,
      outputTokens: output,
      mission: missionPublic(await ctx.db.get(mission._id)),
    };
  },
});

/** Libera una reserva que no llegó a consumirse (fallo o cancelación). */
export const releaseAgentMissionActivityServer = mutation({
  args: { serverSecret: v.string(), activityId: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const activity = await ctx.db
      .query('harnessActivities')
      .withIndex('by_activity', (q) => q.eq('activityId', args.activityId))
      .first();
    if (!activity) throw new Error('activity_not_found');
    const release = activity.budgetReservedTokens ?? 0;
    if (release <= 0) return { released: 0 };
    await ctx.db.patch(activity._id, { budgetReservedTokens: 0, updatedAt: new Date().toISOString() });
    if (activity.missionId) {
      const mission = await ctx.db.get(activity.missionId);
      if (mission) {
        await ctx.db.patch(mission._id, {
          reservedTokens: Math.max(0, mission.reservedTokens - release),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    return { released: release };
  },
});

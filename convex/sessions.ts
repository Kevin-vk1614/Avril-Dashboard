/**
 * Creación manual de una sesión de trabajo (Flujo 03: "Create from scratch").
 *
 * Deliberadamente mínimo:
 * - verifica membresía y rol en servidor (operator+)
 * - crea chat + orchestrationSessions en la organización activa
 * - crea el orquestador nativo por defecto (idempotente)
 * - NO aprovisiona los cuatro arneses, NO compra infraestructura y NO invoca
 *   el launcher (no escribe spawnRequestId ni vpsRef)
 */

import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { atLeast, requireOrgRole, resolveActorRole } from './lib/extensionAccess';
import { ensureWebFetchCapability } from './lib/onboarding';
import { deleteSessionCascade } from './lib/workspaceCleanup';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

export const createSessionFromScratchServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    name: v.string(),
    purpose: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const address = args.actorAddress.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_address');

    const role = await resolveActorRole(ctx, args.organizationId, address);
    if (!role) throw new Error('not_a_member');
    if (!atLeast(role, 'operator')) throw new Error('insufficient_role');

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) throw new Error('organization_not_found');
    if (organization.deletingAt) throw new Error('organization_deleting');

    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_session_name');
    const purpose = args.purpose?.trim().slice(0, 280) || undefined;

    const now = new Date().toISOString();

    // Chat contenedor: sin `agentId`, para no crear agentes automáticamente.
    const chatId = await ctx.db.insert('chats', {
      title: name,
      organizationId: args.organizationId,
      createdAt: now,
      updatedAt: now,
    });

    const sessionId = await ctx.db.insert('orchestrationSessions', {
      organizationId: args.organizationId,
      chatId,
      companyName: name,
      purpose,
      status: 'active',
      orchestratorAgentKey: 'swarm-strategy',
      createdAt: now,
      updatedAt: now,
    });

    // El orquestador nativo existe desde el primer momento. Es idempotente por
    // (sessionId, agentKey) y no aprovisiona los cuatro arneses.
    const existingOrchestrator = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', sessionId).eq('agentKey', 'swarm-strategy'))
      .first();
    if (!existingOrchestrator) {
      await ctx.db.insert('orchestrationAgents', {
        sessionId,
        agentKey: 'swarm-strategy',
        name: 'Orquestador',
        role: 'orchestrator',
        status: 'idle',
        x: 420,
        y: 20,
        meta: { orchestrator: true },
        createdAt: now,
        updatedAt: now,
      });
    }

    // Capacidad de lectura web para investigar la URL inicial. Es una capacidad
    // existente de la organización; no se aprovisiona infraestructura.
    await ensureWebFetchCapability(
      ctx,
      args.organizationId,
      sessionId,
      'swarm-strategy',
      address,
      now
    );

    return { sessionId, chatId, orchestratorAgentKey: 'swarm-strategy' };
  },
});

/**
 * Danger Zone — borra una sesión y su trabajo asociado.
 * Solo owner/admin del workspace; la organización se revalida en servidor.
 */
export const deleteSessionServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'admin');

    const session = await ctx.db.get(args.sessionId);
    if (!session || String(session.organizationId) !== String(args.organizationId)) {
      throw new Error('session_not_found');
    }

    // Defensa en profundidad: el endpoint ya espera, pero una carrera no debe
    // permitir borrar mientras queda trabajo pendiente/en ejecución.
    const activities = await ctx.db
      .query('harnessActivities')
      .withIndex('by_session_createdAt', (q) => q.eq('sessionId', args.sessionId))
      .collect();
    if (activities.some((row) => row.status === 'queued' || row.status === 'running')) {
      throw new Error('active_work');
    }
    const delegations = await ctx.db
      .query('agentDelegations')
      .withIndex('by_session_createdAt', (q) => q.eq('sessionId', args.sessionId))
      .collect();
    if (delegations.some((row) => row.status === 'queued' || row.status === 'running')) {
      throw new Error('active_work');
    }

    const counts = await deleteSessionCascade(ctx, args.sessionId, args.organizationId);
    return { ok: true, sessionId: String(args.sessionId), counts };
  },
});

/**
 * Constitución del equipo nativo de una sesión (Flujo 04).
 *
 * Añade el orquestador nativo o cualquiera de los cuatro arneses existentes a
 * una sesión concreta, reutilizando `orchestrationAgents` y el catálogo de
 * Swarmy. No crea infraestructura, no aprovisiona runtime y no invoca el
 * launcher: solo registra el agente para que el worker y las intenciones
 * funcionen en esa sesión.
 */

import { mutation } from './_generated/server';
import { v } from 'convex/values';
import { atLeast, resolveActorRole } from './lib/extensionAccess';
import { ensureWebFetchCapability } from './lib/onboarding';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

const NATIVE_KIND = v.union(
  v.literal('orchestrator'),
  v.literal('support'),
  v.literal('b2b'),
  v.literal('prospecting'),
  v.literal('marketing'),
  v.literal('research'),
);

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const HARNESS_META: Record<string, { name: string; x: number; y: number }> = {
  support: { name: 'Soporte', x: 220, y: 120 },
  b2b: { name: 'B2B', x: 320, y: 120 },
  prospecting: { name: 'Prospección', x: 520, y: 120 },
  marketing: { name: 'Marketing', x: 720, y: 120 },
  research: { name: 'Investigación', x: 420, y: 220 },
};

export const addNativeAgentServer = mutation({
  args: {
    serverSecret: v.string(),
    actorAddress: v.string(),
    sessionId: v.id('orchestrationSessions'),
    kind: NATIVE_KIND,
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const address = args.actorAddress.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_address');

    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');

    const role = await resolveActorRole(ctx, session.organizationId, address);
    if (!role) throw new Error('not_a_member');
    if (!atLeast(role, 'operator')) throw new Error('insufficient_role');

    const agentKey = args.kind === 'orchestrator' ? 'swarm-strategy' : args.kind;

    const existing = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q) => q.eq('sessionId', args.sessionId).eq('agentKey', agentKey))
      .first();
    if (existing) {
      return { agentKey, created: false as const };
    }

    const now = new Date().toISOString();
    const harness = args.kind !== 'orchestrator' ? HARNESS_META[args.kind] : null;

    await ctx.db.insert('orchestrationAgents', {
      sessionId: args.sessionId,
      agentKey,
      name: harness?.name ?? 'Orquestador',
      role: args.kind === 'orchestrator' ? 'orchestrator' : args.kind,
      status: 'idle',
      ...(harness ? { x: harness.x, y: harness.y } : { x: 420, y: 20 }),
      meta: args.kind === 'orchestrator' ? { orchestrator: true } : { harnessType: args.kind },
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(args.sessionId, { updatedAt: now });

    /**
     * C1 — un especialista activado necesita la lectura web EXISTENTE
     * (`web-fetch/fetch_url`) para investigar con fuentes públicas. No se crea
     * una integración nueva ni se aprovisiona infraestructura: se reutiliza la
     * capacidad de onboarding de la organización. La activación del agente es
     * la confirmación humana; la capacidad es de solo lectura.
     */
    if (args.kind !== 'orchestrator') {
      await ensureWebFetchCapability(
        ctx,
        session.organizationId,
        args.sessionId,
        agentKey,
        address,
        now
      );
    }

    return { agentKey, created: true as const };
  },
});

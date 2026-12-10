/**
 * Organizaciones, membresías e invitaciones (F4).
 *
 * La wallet es la identidad; la organización es la unidad de trabajo. Un wallet
 * puede pertenecer a varias y la sesión guarda la activa.
 */

import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import { deleteWorkspaceCascade } from './lib/workspaceCleanup';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const roleValidator = v.union(
  v.literal('owner'),
  v.literal('admin'),
  v.literal('operator'),
  v.literal('viewer'),
);

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function normalizeAddress(value: string) {
  const address = value.trim().toLowerCase();
  if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_address');
  return address;
}

function slugify(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'org';
}

async function ensureUser(ctx: { db: any }, address: string) {
  const existing = await ctx.db
    .query('users')
    .withIndex('by_wallet', (q: any) => q.eq('walletAddress', address))
    .first();
  if (existing) return existing._id;

  return await ctx.db.insert('users', {
    email: `${address}@wallet.avril`,
    walletAddress: address,
    createdAt: new Date().toISOString(),
  });
}

export const listMyOrganizationsServer = query({
  args: { serverSecret: v.string(), address: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);

    const user = await ctx.db
      .query('users')
      .withIndex('by_wallet', (q) => q.eq('walletAddress', address))
      .first();
    if (!user) return [];

    const memberships = await ctx.db
      .query('memberships')
      .filter((q) => q.eq(q.field('userId'), user._id))
      .collect();

    const rows = [];
    for (const membership of memberships) {
      const organization = await ctx.db.get(membership.organizationId);
      if (!organization) continue;
      rows.push({
        organizationId: organization._id,
        name: organization.name,
        slug: organization.slug,
        role: membership.role,
        createdAt: organization.createdAt,
      });
    }
    rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return rows;
  },
});

export const createOrganizationServer = mutation({
  args: { serverSecret: v.string(), address: v.string(), name: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_organization_name');

    const userId = await ensureUser(ctx, address);
    const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    const organizationId = await ctx.db.insert('organizations', { name, slug, createdAt: now });
    await ctx.db.insert('memberships', { userId, organizationId, role: 'owner' });

    return { organizationId, name, slug, role: 'owner' as const };
  },
});

export const createInviteServer = mutation({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    organizationId: v.id('organizations'),
    role: roleValidator,
    expiresInHours: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    if (args.role === 'owner') throw new Error('owner_invite_not_allowed');

    await requireOrgRole(ctx, args.organizationId, address, 'admin');

    const hours = Math.min(7 * 24, Math.max(1, Math.trunc(args.expiresInHours ?? 168)));
    const now = Date.now();
    const token = `${Math.random().toString(36).slice(2, 10)}${Math.random().toString(36).slice(2, 10)}`;

    await ctx.db.insert('organizationInvites', {
      organizationId: args.organizationId,
      token,
      role: args.role,
      createdBy: address,
      expiresAt: now + hours * 60 * 60 * 1000,
    });

    return { token, expiresAt: now + hours * 60 * 60 * 1000, role: args.role };
  },
});

export const acceptInviteServer = mutation({
  args: { serverSecret: v.string(), address: v.string(), token: v.string() },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    const token = args.token.trim();
    if (!token) throw new Error('invalid_token');

    const invite = await ctx.db
      .query('organizationInvites')
      .withIndex('by_token', (q) => q.eq('token', token))
      .first();
    if (!invite) throw new Error('invite_not_found');
    if (invite.acceptedAt) throw new Error('invite_already_used');
    if (invite.expiresAt <= Date.now()) throw new Error('invite_expired');

    const organization = await ctx.db.get(invite.organizationId);
    if (!organization) throw new Error('organization_not_found');

    const userId = await ensureUser(ctx, address);
    const existing = await ctx.db
      .query('memberships')
      .withIndex('by_org_user', (q) => q.eq('organizationId', invite.organizationId).eq('userId', userId))
      .first();

    if (!existing) {
      await ctx.db.insert('memberships', {
        userId,
        organizationId: invite.organizationId,
        role: invite.role,
      });
    }

    await ctx.db.patch(invite._id, { acceptedAt: Date.now(), acceptedBy: address });

    return {
      organizationId: organization._id,
      name: organization.name,
      role: existing?.role ?? invite.role,
      alreadyMember: Boolean(existing),
    };
  },
});

export const listOrganizationMembersServer = query({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    await requireOrgRole(ctx, args.organizationId, address, 'viewer');

    const memberships = await ctx.db
      .query('memberships')
      .withIndex('by_org_user', (q) => q.eq('organizationId', args.organizationId))
      .collect();

    const rows = [];
    for (const membership of memberships) {
      const user = await ctx.db.get(membership.userId);
      rows.push({
        userId: String(membership.userId),
        role: membership.role,
        walletAddress: user?.walletAddress ?? null,
        email: user?.email ?? null,
      });
    }
    return rows;
  },
});

/** Renombra el workspace. El slug se mantiene estable. */
export const updateOrganizationServer = mutation({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    organizationId: v.id('organizations'),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    await requireOrgRole(ctx, args.organizationId, address, 'admin');

    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_organization_name');

    await ctx.db.patch(args.organizationId, { name });
    return { ok: true, organizationId: String(args.organizationId), name };
  },
});

/**
 * Danger Zone — borra el workspace completo.
 * Solo el owner puede hacerlo y debe confirmar el nombre exacto en servidor.
 */
export const deleteOrganizationServer = mutation({
  args: {
    serverSecret: v.string(),
    address: v.string(),
    organizationId: v.id('organizations'),
    confirmName: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const address = normalizeAddress(args.address);
    await requireOrgRole(ctx, args.organizationId, address, 'owner');

    const organization = await ctx.db.get(args.organizationId);
    if (!organization) throw new Error('organization_not_found');

    if (args.confirmName.trim() !== String(organization.name ?? '').trim()) {
      throw new Error('confirmation_mismatch');
    }

    // Defensa en profundidad: no borrar el workspace con trabajo vivo.
    const activities = await ctx.db
      .query('harnessActivities')
      .filter((q) => q.eq(q.field('organizationId'), args.organizationId))
      .collect();
    if (activities.some((row) => row.status === 'queued' || row.status === 'running')) {
      throw new Error('active_work');
    }
    const delegations = await ctx.db
      .query('agentDelegations')
      .filter((q) => q.eq(q.field('organizationId'), args.organizationId))
      .collect();
    if (delegations.some((row) => row.status === 'queued' || row.status === 'running')) {
      throw new Error('active_work');
    }

    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    for (const session of sessions) {
      const sessionActivities = await ctx.db
        .query('harnessActivities')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', session._id))
        .collect();
      if (sessionActivities.some((row) => row.status === 'queued' || row.status === 'running')) {
        throw new Error('active_work');
      }
      const sessionDelegations = await ctx.db
        .query('agentDelegations')
        .withIndex('by_session_createdAt', (q) => q.eq('sessionId', session._id))
        .collect();
      if (sessionDelegations.some((row) => row.status === 'queued' || row.status === 'running')) {
        throw new Error('active_work');
      }
    }

    const counts = await deleteWorkspaceCascade(ctx, args.organizationId);
    return { ok: true, organizationId: String(args.organizationId), counts };
  },
});

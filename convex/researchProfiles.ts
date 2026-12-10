/**
 * R3 — Perfiles Custom de Research, versionados por organización.
 *
 * La organización y el rol salen del servidor; la versión la asigna esta
 * mutación (nunca el cliente). Una edición inserta una fila nueva y las
 * misiones existentes conservan el snapshot de su artefacto de plan.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { atLeast, resolveActorRole } from './lib/extensionAccess';
import { normalizeProfileDraft } from './lib/researchProfiles';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const profileFields = {
  profileId: v.string(),
  label: v.string(),
  checks: v.array(v.object({ key: v.string(), description: v.string() })),
  questions: v.array(v.string()),
  preferredSources: v.array(v.string()),
  criteria: v.array(v.string()),
  restrictions: v.array(v.string()),
  deliverables: v.array(v.string()),
};

export const saveResearchProfileServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    ...profileFields,
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);

    const address = args.actorAddress.trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_address');
    const role = await resolveActorRole(ctx, args.organizationId, address);
    if (!role) throw new Error('not_a_member');
    if (!atLeast(role, 'operator')) throw new Error('insufficient_role');

    const draft = normalizeProfileDraft(args);
    const previous = await ctx.db
      .query('researchProfiles')
      .withIndex('by_org_profile_version', (q) =>
        q.eq('organizationId', args.organizationId).eq('profileId', draft.profileId),
      )
      .order('desc')
      .first();
    const version = (previous?.version ?? 0) + 1;

    const row = {
      organizationId: args.organizationId,
      ...draft,
      version,
      createdBy: address,
      createdAt: new Date().toISOString(),
    };
    const id = await ctx.db.insert('researchProfiles', row);
    return { id: String(id), ...row };
  },
});

export const listResearchProfilesServer = query({
  args: { serverSecret: v.string(), organizationId: v.id('organizations') },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('researchProfiles')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .collect();
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.profileId)) latest.set(row.profileId, row);
    }
    return [...latest.values()]
      .sort((a, b) => a.profileId.localeCompare(b.profileId))
      .map((row) => ({ ...row, id: String(row._id) }));
  },
});

export const getResearchProfileServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    profileId: v.string(),
    version: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = ctx.db
      .query('researchProfiles')
      .withIndex('by_org_profile_version', (q) =>
        q.eq('organizationId', args.organizationId).eq('profileId', args.profileId),
      );
    const row =
      args.version === undefined
        ? await rows.order('desc').first()
        : await rows.filter((q) => q.eq(q.field('version'), args.version)).first();
    return row ? { ...row, id: String(row._id) } : null;
  },
});

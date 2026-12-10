/**
 * Company Blueprint (I03): varios perfiles por workspace.
 *
 * `organizations.blueprintId` apunta al Blueprint por defecto. Cada sesión
 * puede apuntar a otro perfil con `orchestrationSessions.blueprintId`; si no,
 * hereda el default. El upsert crea el default solo si no existe.
 *
 * Reglas de conocimiento:
 * - `confirmed`: solo lo escribe el usuario (ruta con rol operator+).
 * - `researched` / `hypothesis`: lo escribe el orquestador; queda pendiente de revisión.
 * - `unknown`: estado explícito, sin valores.
 * - El agente nunca sobrescribe una sección `confirmed`.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireOrgRole } from './lib/extensionAccess';
import {
  BLUEPRINT_SECTIONS,
  computeBlueprintGaps,
  emptyBlueprint,
  emptySections,
  isBlueprintSectionKey,
  isKnowledgeStatus,
  mergeAgentSection,
  mergeSources,
  normalizeAgentSectionInput,
  normalizeValues,
  upsertSection,
  validateSectionValues,
} from './lib/blueprint';
import type { BlueprintSection, WorkspaceBlueprint } from './lib/blueprint';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

function publicBlueprint(doc: any, isDefault = false): WorkspaceBlueprint {
  return {
    id: String(doc._id),
    name: doc.name ?? 'Blueprint',
    isDefault,
    organizationId: String(doc.organizationId),
    version: doc.version ?? 0,
    sections: (doc.sections ?? []) as BlueprintSection[],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    updatedBy: doc.updatedBy,
  };
}

async function getOrganization(ctx: any, organizationId: any) {
  const org = await ctx.db.get(organizationId);
  if (!org) throw new Error('organization_not_found');
  return org;
}

/**
 * Upsert transaccional: si el workspace ya tiene Blueprint, lo devuelve; si no,
 * crea exactamente uno y lo enlaza en `organizations.blueprintId`.
 */
async function ensureBlueprint(ctx: any, organizationId: any, actor: string, blueprintId?: any) {
  const org = await getOrganization(ctx, organizationId);
  if (blueprintId) {
    const requested = (await ctx.db.get(blueprintId)) as any;
    if (!requested || String(requested.organizationId) !== String(organizationId)) {
      throw new Error('blueprint_not_found');
    }
    return requested;
  }
  if (org.blueprintId) {
    const existing = await ctx.db.get(org.blueprintId);
    if (existing) return existing;
  }

  const now = new Date().toISOString();
  const sections = emptySections(now);
  blueprintId = await ctx.db.insert('workspaceBlueprints', {
    organizationId,
    name: 'Principal',
    version: 1,
    sections,
    createdAt: now,
    updatedAt: now,
    updatedBy: actor,
  });
  await ctx.db.patch(organizationId, { blueprintId });
  await ctx.db.insert('workspaceBlueprintRevisions', {
    organizationId,
    blueprintId,
    version: 1,
    action: 'created',
    actor,
    snapshot: { version: 1, sections },
    createdAt: now,
  });
  return await ctx.db.get(blueprintId);
}

/** Blueprint vigente del workspace (o uno vacío con las 8 secciones unknown). */
export const getBlueprintServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    sessionId: v.optional(v.id('orchestrationSessions')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const org = await getOrganization(ctx, args.organizationId);
    let targetId = args.blueprintId ?? org.blueprintId;
    if (args.sessionId) {
      const session = await ctx.db.get(args.sessionId);
      if (!session || String(session.organizationId) !== String(args.organizationId)) {
        throw new Error('session_org_mismatch');
      }
      targetId = session.blueprintId ?? org.blueprintId;
    }
    const doc = targetId ? ((await ctx.db.get(targetId)) as any) : null;
    if (doc && String(doc.organizationId) !== String(args.organizationId)) {
      throw new Error('blueprint_org_mismatch');
    }
    const now = new Date().toISOString();
    const blueprint = doc
      ? publicBlueprint(doc, String(doc._id) === String(org.blueprintId))
      : emptyBlueprint(String(args.organizationId), now);
    return {
      organizationName: org.name,
      blueprint,
      gaps: computeBlueprintGaps(blueprint.sections),
    };
  },
});

/** Lista los Blueprints disponibles en el workspace. */
export const listBlueprintsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const org = await getOrganization(ctx, args.organizationId);
    const rows = await ctx.db
      .query('workspaceBlueprints')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    return {
      activeBlueprintId: org.blueprintId ? String(org.blueprintId) : null,
      blueprints: rows
        .sort((a: any, b: any) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
        .map((row: any) => ({
          id: String(row._id),
          name: row.name ?? 'Blueprint',
          version: row.version ?? 0,
          updatedAt: row.updatedAt,
          isDefault: String(row._id) === String(org.blueprintId),
        })),
    };
  },
});

/** Crea un Blueprint nuevo en el mismo workspace (vacío o copia de otro). */
export const createBlueprintServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    name: v.string(),
    copyFromId: v.optional(v.id('workspaceBlueprints')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    const org = await getOrganization(ctx, args.organizationId);
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_blueprint_name');
    const now = new Date().toISOString();
    let sections = emptySections(now);
    if (args.copyFromId) {
      const source = await ctx.db.get(args.copyFromId);
      if (!source || String(source.organizationId) !== String(args.organizationId)) {
        throw new Error('blueprint_not_found');
      }
      sections = source.sections as BlueprintSection[];
    }
    const blueprintId = await ctx.db.insert('workspaceBlueprints', {
      organizationId: args.organizationId,
      name,
      version: 1,
      sections,
      createdAt: now,
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    });
    if (!org.blueprintId) await ctx.db.patch(args.organizationId, { blueprintId });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId,
      version: 1,
      action: 'created',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version: 1, sections, copiedFrom: args.copyFromId ? String(args.copyFromId) : null },
      createdAt: now,
    });
    return publicBlueprint(await ctx.db.get(blueprintId), !org.blueprintId);
  },
});

/** Renombra un perfil sin tocar sus secciones ni su versión de conocimiento. */
export const renameBlueprintServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    blueprintId: v.id('workspaceBlueprints'),
    actorAddress: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    const blueprint = (await ctx.db.get(args.blueprintId)) as any;
    if (!blueprint || String(blueprint.organizationId) !== String(args.organizationId)) {
      throw new Error('blueprint_not_found');
    }
    const name = args.name.trim().slice(0, 80);
    if (name.length < 2) throw new Error('invalid_blueprint_name');
    const now = new Date().toISOString();
    await ctx.db.patch(args.blueprintId, { name, updatedAt: now });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: args.blueprintId,
      version: blueprint.version ?? 1,
      action: 'rename',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version: blueprint.version ?? 1, sections: blueprint.sections, name },
      createdAt: now,
    });
    const org = await getOrganization(ctx, args.organizationId);
    return publicBlueprint(
      await ctx.db.get(args.blueprintId),
      String(args.blueprintId) === String(org.blueprintId)
    );
  },
});

/** Elige el Blueprint que usará una sesión (null = volver al default). */
export const setSessionBlueprintServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.id('orchestrationSessions'),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const session = await ctx.db.get(args.sessionId);
    if (!session) throw new Error('session_not_found');
    await requireOrgRole(ctx, session.organizationId, args.actorAddress, 'operator');
    let blueprintId = args.blueprintId;
    if (blueprintId) {
      const blueprint = await ctx.db.get(blueprintId);
      if (!blueprint || String(blueprint.organizationId) !== String(session.organizationId)) {
        throw new Error('blueprint_not_found');
      }
    }
    await ctx.db.patch(args.sessionId, {
      ...(blueprintId ? { blueprintId } : { blueprintId: undefined }),
      updatedAt: new Date().toISOString(),
    });
    return { ok: true, blueprintId: blueprintId ? String(blueprintId) : null };
  },
});

/** Guarda una sección editada/confirmada por el usuario. */
export const saveSectionUserServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    key: v.string(),
    values: v.array(v.string()),
    status: v.string(),
    notes: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    if (!isBlueprintSectionKey(args.key)) throw new Error('unknown_section');
    if (!isKnowledgeStatus(args.status)) throw new Error('unknown_status');

    const now = new Date().toISOString();
    const status = args.status;
    const values = status === 'unknown' ? [] : normalizeValues(args.values);
    const problem = validateSectionValues(status, values);
    if (problem) throw new Error(problem);

    const doc = await ensureBlueprint(ctx, args.organizationId, args.actorAddress.toLowerCase(), args.blueprintId);
    const current = (doc.sections as BlueprintSection[]).find((section) => section.key === args.key);
    if (!current) throw new Error('section_not_found');

    const newSources = [
      ...(typeof args.sourceUrl === 'string' && /^https?:\/\//i.test(args.sourceUrl.trim())
        ? [{ kind: 'url' as const, label: args.sourceUrl.trim().slice(0, 300), url: args.sourceUrl.trim().slice(0, 500), at: now }]
        : []),
      { kind: 'user' as const, label: 'Usuario', at: now },
    ];

    const next: BlueprintSection = {
      ...current,
      values,
      status,
      sources: mergeSources(current.sources, newSources),
      ...(args.notes !== undefined ? { notes: String(args.notes).trim().slice(0, 1_000) } : {}),
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    };
    const sections = upsertSection(doc.sections as BlueprintSection[], next);
    const version = doc.version + 1;

    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'user_save',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version, sections },
      createdAt: now,
    });

    return { blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }), gaps: computeBlueprintGaps(sections) };
  },
});

/**
 * Investigaciones/hipótesis del orquestador. Se aplican directamente (sin
 * doble confirmación) pero quedan como `researched`/`hypothesis`; nunca
 * `confirmed` y nunca pisan una sección confirmada.
 */
export const saveAgentSectionsServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    agentKey: v.string(),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    sections: v.array(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const agentKey = args.agentKey.trim().slice(0, 128) || 'orchestrator';
    const now = new Date().toISOString();
    const doc = await ensureBlueprint(ctx, args.organizationId, `agent:${agentKey}`, args.blueprintId);
    let sections = doc.sections as BlueprintSection[];

    const applied: string[] = [];
    const skipped: Array<{ key: string; reason: string }> = [];

    for (const raw of args.sections) {
      const normalized = normalizeAgentSectionInput(raw, now);
      if (!normalized.ok) {
        const key = raw && typeof raw === 'object' && typeof (raw as any).key === 'string' ? (raw as any).key : '?';
        skipped.push({ key, reason: normalized.error });
        continue;
      }
      const incoming = normalized.section;
      const current = sections.find((section) => section.key === incoming.key);
      if (!current) {
        skipped.push({ key: incoming.key, reason: 'section_not_found' });
        continue;
      }
      if (current.status === 'confirmed') {
        skipped.push({ key: incoming.key, reason: 'confirmed_requires_user' });
        continue;
      }
      const merged = mergeAgentSection(current, incoming, `agent:${agentKey}`);
      sections = upsertSection(sections, merged);
      applied.push(incoming.key);
    }

    if (!applied.length) {
      return { blueprint: publicBlueprint(doc), applied, skipped, gaps: computeBlueprintGaps(sections) };
    }

    const version = doc.version + 1;
    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: `agent:${agentKey}`,
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'agent_research',
      actor: `agent:${agentKey}`,
      snapshot: { version, sections },
      createdAt: now,
    });

    return {
      blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }),
      applied,
      skipped,
      gaps: computeBlueprintGaps(sections),
    };
  },
});

/**
 * Importación manual y opcional desde el intake de Vibe Founding.
 * Solo rellena secciones `unknown`; nunca pisa información confirmada.
 */
export const importFromFounderServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actorAddress: v.string(),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await requireOrgRole(ctx, args.organizationId, args.actorAddress, 'operator');
    const doc = await ensureBlueprint(ctx, args.organizationId, args.actorAddress.toLowerCase(), args.blueprintId);

    const idea = await ctx.db
      .query('founderIdeas')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .first();
    if (!idea) {
      return {
        blueprint: publicBlueprint(doc),
        imported: [] as string[],
        skipped: [] as string[],
        reason: 'no_founder_data',
        gaps: computeBlueprintGaps(doc.sections as BlueprintSection[]),
      };
    }

    const brief = await ctx.db
      .query('founderBriefs')
      .withIndex('by_idea', (q) => q.eq('ideaId', idea._id))
      .first();

    const now = new Date().toISOString();
    const candidates: Record<string, string[]> = {
      identity: normalizeValues([idea.title, idea.ideaText]),
      website: [],
      products_services: normalizeValues([brief?.likelyOfferType ?? '']),
      value_proposition: normalizeValues([brief?.businessSummary ?? '', brief?.clarifiedProblem ?? '']),
      ideal_customer: normalizeValues([brief?.targetCustomer ?? '', idea.targetUser ?? '']),
      business_model: normalizeValues([
        brief?.likelyRevenuePath ?? '',
        idea.businessModelPreference ?? '',
        idea.monetizationPreference ?? '',
      ]),
      channels: normalizeValues(idea.channelPreferences ?? []),
      resources_constraints: normalizeValues([
        ...(brief?.constraints ?? []),
        idea.skillsResources ?? '',
        idea.timeAvailable ?? '',
      ]),
    };

    let sections = doc.sections as BlueprintSection[];
    const imported: string[] = [];
    const skipped: string[] = [];

    for (const def of BLUEPRINT_SECTIONS) {
      const values = candidates[def.key] ?? [];
      const current = sections.find((section) => section.key === def.key);
      if (!current || current.status !== 'unknown' || current.values.length > 0) {
        skipped.push(def.key);
        continue;
      }
      if (!values.length) {
        skipped.push(def.key);
        continue;
      }
      const next: BlueprintSection = {
        ...current,
        values,
        status: 'hypothesis',
        sources: mergeSources(current.sources, [
          {
            kind: 'user',
            label: `Importado de Vibe Founding: ${idea.title}`.slice(0, 300),
            at: now,
          },
        ]),
        notes: 'Importado manualmente desde Vibe Founding; requiere revisión y confirmación.',
        updatedAt: now,
        updatedBy: args.actorAddress.toLowerCase(),
      };
      sections = upsertSection(sections, next);
      imported.push(def.key);
    }

    if (!imported.length) {
      return {
        blueprint: publicBlueprint(doc),
        imported,
        skipped,
        reason: 'nothing_to_import',
        gaps: computeBlueprintGaps(sections),
      };
    }

    const version = doc.version + 1;
    await ctx.db.patch(doc._id, {
      version,
      sections,
      updatedAt: now,
      updatedBy: args.actorAddress.toLowerCase(),
    });
    await ctx.db.insert('workspaceBlueprintRevisions', {
      organizationId: args.organizationId,
      blueprintId: doc._id,
      version,
      action: 'import',
      actor: args.actorAddress.toLowerCase(),
      snapshot: { version, sections, sourceIdeaId: String(idea._id) },
      createdAt: now,
    });

    return {
      blueprint: publicBlueprint({ ...doc, version, sections, updatedAt: now }),
      imported,
      skipped,
      ideaTitle: idea.title,
      gaps: computeBlueprintGaps(sections),
    };
  },
});

/** Integridad: cuántos perfiles de Blueprint existen para el workspace. */
export const countBlueprintsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('workspaceBlueprints')
      .withIndex('by_org', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    return { count: rows.length };
  },
});

/** Historial de versiones (metadatos; sin snapshots completos). */
export const listBlueprintRevisionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const org = await getOrganization(ctx, args.organizationId);
    const target = args.blueprintId ?? org.blueprintId;
    if (!target) return [];
    const take = Math.min(50, Math.max(1, Math.trunc(args.limit ?? 20)));
    const rows = await ctx.db
      .query('workspaceBlueprintRevisions')
      .withIndex('by_blueprint_version', (q) => q.eq('blueprintId', target))
      .order('desc')
      .take(take);
    return rows.map((row) => ({
      version: row.version,
      action: row.action,
      actor: row.actor,
      createdAt: row.createdAt,
    }));
  },
});

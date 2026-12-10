/**
 * P1 — Avril Data (corte vertical).
 *
 * 5 tablas:
 *   dataCollections, dataRecords, dataRecordIndex, dataEvents, dataMetrics.
 *
 * La organización sale del servidor (cookie/agent session), nunca del body.
 * Los filtros solo usan campos indexados o campos de sistema ($createdAt/$source).
 */
import { v } from 'convex/values';
import type { Id } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { mutation, query } from './_generated/server';
import {
  AGG_SCAN_CAP,
  FILTER_SET_CAP,
  MAX_GROUPS,
  MAX_OFFSET,
  MAX_PAGE,
  TEMPLATE_BUNDLES,
  type DataFieldType,
  type DataFilter,
} from './lib/dataTypes';
import {
  assertDataCollectionInput,
  buildIndexRows,
  computeDedupKey,
  dataError,
  dataFieldValidator,
  dataDedupValidator,
  dataFilterValidator,
  displayValueFor,
  fieldKind,
  isDataKey,
  normalizeRecordValues,
  parseFilters,
  resolveFieldRelations,
  validateCollectionFields,
  validateDedup,
  validateRelationValues,
  normalizedCollectionDisplayField,
  type CollectionLike,
  type DataRecordLike,
  type RecordSource,
} from './lib/data';
import { DATA_TEMPLATES as TEMPLATES } from './lib/dataTypes';
import { requireServerSecret } from './lib/serverSecret';

type Ctx = QueryCtx | MutationCtx;

const MAX_EVENT_DIFF_BYTES = 2_000;

function nowIso() {
  return new Date().toISOString();
}

async function resolveCollection(
  ctx: Ctx,
  organizationId: Id<'organizations'>,
  key: string,
): Promise<CollectionLike> {
  const collection = await ctx.db
    .query('dataCollections')
    .withIndex('by_org_key', (q) => q.eq('organizationId', organizationId).eq('key', key))
    .first();
  if (!collection || collection.status !== 'active') {
    dataError('DATA_NOT_FOUND', `La colección "${key}" no existe en este workspace.`);
  }
  return collection as unknown as CollectionLike;
}

function assertAgentWritable(collection: CollectionLike, actorKind: 'human' | 'agent' | 'system') {
  if (actorKind === 'agent' && collection.agentAccess !== 'read_write') {
    dataError('DATA_ACCESS_DENIED', `El agente no puede escribir en "${collection.key}" (acceso ${collection.agentAccess}).`);
  }
}

async function insertAudit(
  ctx: MutationCtx,
  args: {
    organizationId: Id<'organizations'>;
    action: string;
    resourceType: string;
    resourceId?: string;
    actor: string;
    metadata?: Record<string, unknown>;
  },
) {
  await ctx.db.insert('auditLogs', {
    organizationId: args.organizationId,
    action: args.action,
    resourceType: args.resourceType,
    ...(args.resourceId ? { resourceId: args.resourceId } : {}),
    metadata: { actor: args.actor, ...(args.metadata ?? {}) },
    createdAt: nowIso(),
  });
}

function sourceFor(args: {
  actorKind: 'human' | 'agent' | 'system';
  actor: string;
  agentKey?: string;
  sessionId?: string;
  activityId?: string;
  taskId?: string;
}): RecordSource {
  const ref = args.activityId ?? args.taskId;
  if (args.actorKind === 'agent') {
    return {
      kind: 'agent',
      ...(ref ? { ref } : {}),
      ...(args.agentKey ? { agentKey: args.agentKey } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
    };
  }
  return { kind: 'human', ref: args.actor };
}

function eventSourceKind(args: {
  actorKind: 'human' | 'agent' | 'system';
  activityId?: string;
}): 'ui' | 'agent_tool' | 'activity' | 'import' | 'system' {
  if (args.actorKind === 'system') return 'system';
  if (args.activityId) return 'activity';
  return args.actorKind === 'agent' ? 'agent_tool' : 'ui';
}

function diffValues(before: Record<string, unknown>, after: Record<string, unknown>) {
  const changedFields: string[] = [];
  const beforeDiff: Record<string, unknown> = {};
  const afterDiff: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    const beforeValue = before?.[key];
    const afterValue = after?.[key];
    if (JSON.stringify(beforeValue) === JSON.stringify(afterValue)) continue;
    changedFields.push(key);
    beforeDiff[key] = beforeValue;
    afterDiff[key] = afterValue;
  }
  const trimmed = (value: Record<string, unknown>) => {
    const json = JSON.stringify(value);
    if (json.length <= MAX_EVENT_DIFF_BYTES) return value;
    return { truncated: true, bytes: json.length };
  };
  return { changedFields, before: trimmed(beforeDiff), after: trimmed(afterDiff) };
}

async function insertEvent(
  ctx: MutationCtx,
  args: {
    organizationId: Id<'organizations'>;
    collectionId: Id<'dataCollections'>;
    recordId?: Id<'dataRecords'>;
    kind:
      | 'record.created'
      | 'record.updated'
      | 'record.archived'
      | 'record.purged'
      | 'metric.measured';
    actorKind: 'human' | 'agent' | 'system';
    actorRef: string;
    sourceKind: 'ui' | 'agent_tool' | 'activity' | 'import' | 'system';
    sourceRef?: string;
    changedFields?: string[];
    before?: unknown;
    after?: unknown;
  },
) {
  await ctx.db.insert('dataEvents', {
    organizationId: args.organizationId,
    collectionId: args.collectionId,
    ...(args.recordId ? { recordId: args.recordId } : {}),
    kind: args.kind,
    actorKind: args.actorKind,
    actorRef: args.actorRef.slice(0, 120),
    sourceKind: args.sourceKind,
    ...(args.sourceRef ? { sourceRef: args.sourceRef.slice(0, 160) } : {}),
    ...(args.changedFields?.length ? { changedFields: args.changedFields } : {}),
    ...(args.before !== undefined ? { before: args.before } : {}),
    ...(args.after !== undefined ? { after: args.after } : {}),
    createdAt: nowIso(),
  });
}

async function replaceIndexRows(
  ctx: MutationCtx,
  record: DataRecordLike,
  collection: CollectionLike,
) {
  const existing = await ctx.db
    .query('dataRecordIndex')
    .withIndex('by_record', (q) => q.eq('recordId', record._id))
    .collect();
  for (const row of existing) await ctx.db.delete(row._id);
  const rows = buildIndexRows({
    organizationId: record.organizationId,
    collection,
    recordId: record._id,
    values: record.values,
    source: record.source,
    createdAt: record.createdAt,
  });
  for (const row of rows) await ctx.db.insert('dataRecordIndex', row);
}

async function assertDedupAvailable(
  ctx: Ctx,
  collection: CollectionLike,
  dedupKey: string | undefined,
  excludeRecordId?: Id<'dataRecords'>,
) {
  if (!dedupKey) return null;
  const existing = await ctx.db
    .query('dataRecords')
    .withIndex('by_collection_dedup', (q) => q.eq('collectionId', collection._id).eq('dedupKey', dedupKey))
    .first();
  if (existing && existing._id !== excludeRecordId && existing.status === 'active') return existing as DataRecordLike;
  return null;
}

async function createRecord(
  ctx: MutationCtx,
  args: {
    collection: CollectionLike;
    fullValues: Record<string, unknown>;
    actorKind: 'human' | 'agent' | 'system';
    actor: string;
    agentKey?: string;
    sessionId?: string;
    activityId?: string;
    taskId?: string;
  },
): Promise<{ record: DataRecordLike; warning?: string }> {
  const now = nowIso();
  const source = sourceFor(args);
  const dedupKey = computeDedupKey(args.collection, args.fullValues);
  const existing = await assertDedupAvailable(ctx, args.collection, dedupKey);
  if (existing) {
    const policy = args.collection.dedup?.mode ?? 'block';
    if (policy === 'block') {
      dataError('DATA_DUPLICATE', `Ya existe un registro con la misma clave (${existing._id}).`);
    }
    if (policy === 'merge') {
      const merged = { ...args.fullValues, ...existing.values };
      await applyUpdate(ctx, {
        collection: args.collection,
        record: existing,
        fullValues: merged,
        actorKind: args.actorKind,
        actor: args.actor,
        agentKey: args.agentKey,
        sessionId: args.sessionId,
        activityId: args.activityId,
        taskId: args.taskId,
      });
      const updated = (await ctx.db.get(existing._id)) as unknown as DataRecordLike;
      return { record: updated };
    }
  }

  const recordId = await ctx.db.insert('dataRecords', {
    organizationId: args.collection.organizationId,
    collectionId: args.collection._id,
    values: args.fullValues,
    ...(dedupKey ? { dedupKey } : {}),
    status: 'active',
    source,
    createdBy: args.actor.slice(0, 120),
    updatedBy: args.actor.slice(0, 120),
    createdAt: now,
    updatedAt: now,
    version: 1,
  });

  const record = (await ctx.db.get(recordId)) as unknown as DataRecordLike;
  const rows = buildIndexRows({
    organizationId: record.organizationId,
    collection: args.collection,
    recordId,
    values: args.fullValues,
    source,
    createdAt: now,
  });
  for (const row of rows) await ctx.db.insert('dataRecordIndex', row);

  await ctx.db.patch(args.collection._id, {
    recordCount: args.collection.recordCount + 1,
    lastRecordAt: now,
    updatedAt: now,
  });
  await insertEvent(ctx, {
    organizationId: args.collection.organizationId,
    collectionId: args.collection._id,
    recordId,
    kind: 'record.created',
    actorKind: args.actorKind,
    actorRef: args.actor,
    sourceKind: eventSourceKind({ actorKind: args.actorKind, activityId: args.activityId }),
    sourceRef: args.activityId ?? args.taskId,
    after: args.fullValues,
  });

  return { record, warning: existing ? 'Posible duplicado: el registro se creó porque la colección está en modo warn.' : undefined };
}

async function applyUpdate(
  ctx: MutationCtx,
  args: {
    collection: CollectionLike;
    record: DataRecordLike;
    fullValues: Record<string, unknown>;
    actorKind: 'human' | 'agent' | 'system';
    actor: string;
    agentKey?: string;
    sessionId?: string;
    activityId?: string;
    taskId?: string;
  },
) {
  const dedupKey = computeDedupKey(args.collection, args.fullValues);
  const collision = await assertDedupAvailable(ctx, args.collection, dedupKey, args.record._id);
  if (collision) {
    dataError('DATA_DUPLICATE', `La actualización choca con otro registro (${collision._id}).`);
  }
  const now = nowIso();
  const diff = diffValues(args.record.values, args.fullValues);
  const updated: DataRecordLike = {
    ...args.record,
    values: args.fullValues,
    ...(dedupKey ? { dedupKey } : {}),
    updatedBy: args.actor.slice(0, 120),
    updatedAt: now,
    version: args.record.version + 1,
  };
  await ctx.db.patch(args.record._id, {
    values: args.fullValues,
    ...(dedupKey ? { dedupKey } : { dedupKey: undefined }),
    updatedBy: updated.updatedBy,
    updatedAt: now,
    version: updated.version,
  });
  await replaceIndexRows(ctx, updated, args.collection);
  await ctx.db.patch(args.collection._id, {
    lastRecordAt: now,
    updatedAt: now,
  });
  await insertEvent(ctx, {
    organizationId: args.collection.organizationId,
    collectionId: args.collection._id,
    recordId: args.record._id,
    kind: 'record.updated',
    actorKind: args.actorKind,
    actorRef: args.actor,
    sourceKind: eventSourceKind({ actorKind: args.actorKind, activityId: args.activityId }),
    sourceRef: args.activityId ?? args.taskId,
    changedFields: diff.changedFields,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

export const listCollectionsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const rows = await ctx.db
      .query('dataCollections')
      .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId))
      .collect();
    return rows
      .filter((row) => row.status === 'active')
      .map((row) => ({
        key: row.key,
        name: row.name,
        description: row.description ?? null,
        fieldCount: row.fields.length,
        indexedCount: row.fields.filter((field) => field.indexed).length,
        displayField: row.displayField,
        dedup: row.dedup ?? null,
        agentAccess: row.agentAccess,
        retentionDays: row.retentionDays ?? null,
        recordCount: row.recordCount,
        lastRecordAt: row.lastRecordAt ?? null,
        template: row.template ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const getCollectionServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    return {
      key: collection.key,
      name: collection.name,
      description: collection.description ?? null,
      fields: collection.fields,
      dedup: collection.dedup ?? null,
      displayField: collection.displayField,
      agentAccess: collection.agentAccess,
      retentionDays: collection.retentionDays ?? null,
      recordCount: collection.recordCount,
      lastRecordAt: collection.lastRecordAt ?? null,
      template: collection.template ?? null,
      createdAt: collection.createdAt,
      updatedAt: collection.updatedAt,
    };
  },
});

async function createCollectionInternal(
  ctx: MutationCtx,
  args: {
    organizationId: Id<'organizations'>;
    actor: string;
    key: unknown;
    name: unknown;
    description?: unknown;
    fields: unknown;
    dedup?: unknown;
    displayField?: unknown;
    retentionDays?: unknown;
    agentAccess?: unknown;
    template?: string;
    source: 'ui' | 'agent_proposal' | 'seed';
    proposalId?: string;
  },
) {
  const base = assertDataCollectionInput(args);
  const existing = await ctx.db
    .query('dataCollections')
    .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', base.key))
    .first();
  if (existing) dataError('DATA_DUPLICATE', `La colección "${base.key}" ya existe.`);

  const fields = validateCollectionFields(args.fields);
  const resolved = await resolveFieldRelations(ctx, args.organizationId, fields);
  const dedup = validateDedup(args.dedup, resolved);
  const displayField = normalizedCollectionDisplayField(
    resolved,
    typeof args.displayField === 'string' ? args.displayField : undefined,
  );
  const agentAccess =
    args.agentAccess === 'none' || args.agentAccess === 'read_write' || args.agentAccess === 'read'
      ? args.agentAccess
      : 'read';
  const now = nowIso();
  const collectionId = await ctx.db.insert('dataCollections', {
    organizationId: args.organizationId,
    key: base.key,
    name: base.name,
    ...(base.description ? { description: base.description } : {}),
    status: 'active',
    fields: resolved as any,
    ...(dedup ? { dedup } : {}),
    displayField,
    agentAccess,
    ...(base.retentionDays ? { retentionDays: base.retentionDays } : {}),
    recordCount: 0,
    ...(args.template ? { template: args.template } : {}),
    createdBy: args.actor.slice(0, 120),
    createdAt: now,
    updatedAt: now,
  });
  await insertAudit(ctx, {
    organizationId: args.organizationId,
    action: 'data.collection.created',
    resourceType: 'dataCollection',
    resourceId: collectionId,
    actor: args.actor,
    metadata: {
      key: base.key,
      source: args.source,
      ...(args.proposalId ? { proposalId: args.proposalId } : {}),
      fields: resolved.map((field) => ({ key: field.key, type: field.type, indexed: field.indexed })),
      dedup: dedup ?? null,
      retentionDays: base.retentionDays ?? null,
      agentAccess,
    },
  });
  return await ctx.db.get(collectionId);
}

export const createCollectionServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actor: v.string(),
    key: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    fields: v.array(dataFieldValidator),
    dedup: v.optional(dataDedupValidator),
    displayField: v.optional(v.string()),
    retentionDays: v.optional(v.number()),
    agentAccess: v.optional(v.union(v.literal('none'), v.literal('read'), v.literal('read_write'))),
    source: v.optional(v.union(v.literal('ui'), v.literal('agent_proposal'), v.literal('seed'))),
    proposalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    return await createCollectionInternal(ctx, {
      organizationId: args.organizationId,
      actor: args.actor,
      key: args.key,
      name: args.name,
      description: args.description,
      fields: args.fields,
      dedup: args.dedup,
      displayField: args.displayField,
      retentionDays: args.retentionDays,
      agentAccess: args.agentAccess,
      template: undefined,
      source: args.source ?? 'ui',
      proposalId: args.proposalId,
    });
  },
});

export const seedTemplatesServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actor: v.string(),
    bundle: v.union(v.literal('crm'), v.literal('waitlist'), v.literal('all')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const templateKeys = TEMPLATE_BUNDLES[args.bundle];
    const created: string[] = [];
    const skipped: string[] = [];
    for (const templateKey of templateKeys) {
      const template = TEMPLATES[templateKey];
      if (!template) continue;
      const existing = await ctx.db
        .query('dataCollections')
        .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', template.key))
        .first();
      if (existing) {
        skipped.push(template.key);
        continue;
      }
      await createCollectionInternal(ctx, {
        organizationId: args.organizationId,
        actor: args.actor,
        key: template.key,
        name: template.name,
        description: template.description,
        fields: template.fields,
        dedup: template.dedup,
        displayField: template.displayField,
        retentionDays: template.retentionDays,
        agentAccess: template.agentAccess ?? 'read',
        template: template.template ?? templateKey,
        source: 'seed',
      });
      created.push(template.key);
    }
    return { created, skipped };
  },
});

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

function normalizeFilterValue(
  field: string,
  kind: 'text' | 'number' | 'date',
  raw: unknown,
  op: DataFilter['op'],
): string | number | undefined {
  if (kind === 'text') {
    if (raw === null || raw === undefined) return undefined;
    if (op === 'prefix' && (typeof raw !== 'string' || raw.trim().length < 2)) {
      dataError('DATA_VALIDATION', `El prefijo de "${field}" necesita al menos 2 caracteres.`);
    }
    if (typeof raw === 'boolean') return raw ? 'true' : 'false';
    return String(raw).trim().toLowerCase();
  }
  if (kind === 'number') {
    const value = Number(raw);
    if (!Number.isFinite(value)) dataError('DATA_VALIDATION', `El valor de "${field}" debe ser numérico.`);
    return value;
  }
  const parsed =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00.000Z` : raw)
        : Number.NaN;
  if (!Number.isFinite(parsed)) dataError('DATA_VALIDATION', `El valor de "${field}" debe ser una fecha válida.`);
  return parsed;
}

async function readIndexRows(
  ctx: Ctx,
  collectionId: Id<'dataCollections'>,
  fieldKey: string,
  kind: 'text' | 'number' | 'date',
  op: DataFilter['op'],
  value: string | number,
) {
  const valueField = kind === 'text' ? 'textValue' : kind === 'number' ? 'numberValue' : 'dateValue';
  const indexName =
    kind === 'text'
      ? 'by_collection_field_text'
      : kind === 'number'
        ? 'by_collection_field_number'
        : 'by_collection_field_date';
  if (kind !== 'text' && (op === 'prefix' || op === 'eq' || op === 'in')) {
    // eq se maneja fuera; prefix no aplica a números/fechas
    if (op === 'prefix') dataError('DATA_VALIDATION', 'El operador prefix solo aplica a texto.');
  }
  const query: any = ctx.db.query('dataRecordIndex');
  let builder: any;
  if (op === 'prefix') {
    const prefix = String(value);
    builder = query
      .withIndex(indexName, (q: any) =>
        q
          .eq('collectionId', collectionId)
          .eq('fieldKey', fieldKey)
          .gte(valueField, prefix)
          .lt(valueField, `${prefix}\uffff`),
      );
  } else if (op === 'eq') {
    builder = query.withIndex(indexName, (q: any) =>
      q.eq('collectionId', collectionId).eq('fieldKey', fieldKey).eq(valueField, value),
    );
  } else if (op === 'gte') {
    builder = query.withIndex(indexName, (q: any) =>
      q.eq('collectionId', collectionId).eq('fieldKey', fieldKey).gte(valueField, value),
    );
  } else if (op === 'gt') {
    builder = query.withIndex(indexName, (q: any) =>
      q.eq('collectionId', collectionId).eq('fieldKey', fieldKey).gt(valueField, value),
    );
  } else if (op === 'lte') {
    builder = query.withIndex(indexName, (q: any) =>
      q.eq('collectionId', collectionId).eq('fieldKey', fieldKey).lte(valueField, value),
    );
  } else {
    builder = query.withIndex(indexName, (q: any) =>
      q.eq('collectionId', collectionId).eq('fieldKey', fieldKey).lt(valueField, value),
    );
  }
  return (await builder.take(FILTER_SET_CAP + 1)) as Array<{
    recordId: Id<'dataRecords'>;
    recordCreatedAt: string;
  }>;
}

async function buildFilterMap(
  ctx: Ctx,
  collection: CollectionLike,
  filters: DataFilter[],
): Promise<Map<string, string> | null> {
  if (!filters.length) return null;
  const sets: Array<Map<string, string>> = [];
  for (const filter of filters) {
    let fieldKey: string;
    let kind: 'text' | 'number' | 'date';
    if (filter.field === '$createdAt') {
      fieldKey = '$createdAt';
      kind = 'date';
    } else if (filter.field === '$source') {
      fieldKey = '$source';
      kind = 'text';
    } else {
      const field = collection.fields.find((entry) => entry.key === filter.field);
      if (!field) dataError('DATA_FIELD_UNKNOWN', `El campo "${filter.field}" no existe.`);
      if (!field.indexed) dataError('DATA_FIELD_NOT_INDEXED', `El campo "${filter.field}" no está indexado.`);
      fieldKey = field.key;
      kind = fieldKind(field.type as DataFieldType);
    }
    const rawValues = filter.op === 'in' ? (Array.isArray(filter.value) ? filter.value : []) : [filter.value];
    if (filter.op === 'in' && rawValues.length > 20) {
      dataError('DATA_VALIDATION', 'Máximo 20 valores por filtro "in".');
    }
    if (!rawValues.length) {
      sets.push(new Map());
      continue;
    }
    const map = new Map<string, string>();
    for (const rawValue of rawValues) {
      const normalized = normalizeFilterValue(filter.field, kind, rawValue, filter.op);
      if (normalized === undefined) continue;
      const rows = await readIndexRows(ctx, collection._id, fieldKey, kind, filter.op === 'in' ? 'eq' : filter.op, normalized);
      if (rows.length > FILTER_SET_CAP) {
        dataError(
          'DATA_QUERY_TOO_BROAD',
          `El filtro "${filter.field}" devuelve más de ${FILTER_SET_CAP} registros; añade otro filtro.`,
        );
      }
      for (const row of rows) map.set(row.recordId, row.recordCreatedAt);
    }
    sets.push(map);
  }
  sets.sort((a, b) => a.size - b.size);
  const [smallest, ...rest] = sets;
  if (!smallest) return null;
  const result = new Map<string, string>();
  for (const [recordId, createdAt] of smallest) {
    if (rest.every((set) => set.has(recordId))) result.set(recordId, createdAt);
  }
  return result;
}

async function hydrateRecords(
  ctx: Ctx,
  collection: CollectionLike,
  records: DataRecordLike[],
) {
  const relationFields = collection.fields.filter(
    (field) => field.type === 'relation' && field.relation?.targetCollectionId,
  );
  const targets = new Map<string, { target: any; labels: Map<string, string> }>();
  for (const field of relationFields) {
    const targetId = field.relation?.targetCollectionId as string;
    if (targets.has(targetId)) continue;
    const target = await ctx.db.get(targetId as Id<'dataCollections'>);
    targets.set(targetId, { target, labels: new Map() });
  }
  let lookups = 0;
  const labelsByField = new Map<string, Map<string, string>>();
  for (const field of relationFields) {
    labelsByField.set(field.key, new Map());
  }
  for (const record of records) {
    for (const field of relationFields) {
      const targetId = field.relation?.targetCollectionId as string;
      const cache = targets.get(targetId);
      if (!cache?.target) continue;
      const raw = record.values[field.key];
      const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const fieldLabels = labelsByField.get(field.key)!;
      for (const id of ids) {
        if (typeof id !== 'string') continue;
        if (fieldLabels.has(id) || cache.labels.has(id)) {
          const label = fieldLabels.get(id) ?? cache.labels.get(id)!;
          fieldLabels.set(id, label);
          continue;
        }
        if (lookups >= 100) continue;
        lookups += 1;
        const targetRecord = await ctx.db.get(id as Id<'dataRecords'>);
        const label = targetRecord ? displayValueFor(cache.target, targetRecord.values) : '—';
        cache.labels.set(id, label);
        fieldLabels.set(id, label);
      }
    }
  }
  return records.map((record) => ({
    _id: record._id,
    values: record.values,
    display: displayValueFor(collection, record.values),
    relationLabels: Object.fromEntries(
      relationFields.map((field) => [field.key, Object.fromEntries(labelsByField.get(field.key) ?? [])]),
    ),
    status: record.status,
    source: record.source,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    version: record.version,
  }));
}

export const queryRecordsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.string(),
    filters: v.optional(v.array(dataFilterValidator)),
    limit: v.optional(v.number()),
    offset: v.optional(v.number()),
    recordId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    const limit = Math.min(Math.max(Number(args.limit) || 25, 1), MAX_PAGE);
    const offset = Math.min(Math.max(Number(args.offset) || 0, 0), MAX_OFFSET);

    if (args.recordId) {
      const record = await ctx.db.get(args.recordId as Id<'dataRecords'>);
      if (!record || record.organizationId !== args.organizationId || record.collectionId !== collection._id) {
        dataError('DATA_NOT_FOUND', 'Registro no encontrado.');
      }
      const [hydrated] = await hydrateRecords(ctx, collection, [record as unknown as DataRecordLike]);
      return {
        records: [hydrated],
        total: 1,
        nextOffset: null,
        collection: { key: collection.key, name: collection.name, displayField: collection.displayField },
      };
    }

    const filters = parseFilters(args.filters, collection);
    let page: DataRecordLike[] = [];
    let total = collection.recordCount;
    if (filters.length) {
      const map = await buildFilterMap(ctx, collection, filters);
      const entries = Array.from(map?.entries() ?? []).sort((a, b) => b[1].localeCompare(a[1]));
      total = entries.length;
      const slice = entries.slice(offset, offset + limit);
      const records = await Promise.all(slice.map(([recordId]) => ctx.db.get(recordId as Id<'dataRecords'>)));
      page = records
        .filter((record): record is NonNullable<typeof record> => Boolean(record))
        .map((record) => record as unknown as DataRecordLike)
        .filter((record) => record.status === 'active');
    } else {
      const rows = await ctx.db
        .query('dataRecords')
        .withIndex('by_collection_status_updated', (q) =>
          q.eq('collectionId', collection._id).eq('status', 'active'),
        )
        .order('desc')
        .take(Math.min(offset + limit, MAX_OFFSET + MAX_PAGE));
      page = (rows.slice(offset, offset + limit) as unknown as DataRecordLike[]);
    }
    const hydrated = await hydrateRecords(ctx, collection, page);
    return {
      records: hydrated,
      total,
      nextOffset: offset + hydrated.length < total ? offset + hydrated.length : null,
      collection: { key: collection.key, name: collection.name, displayField: collection.displayField },
    };
  },
});

export const listRecordEventsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    recordId: v.string(),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const record = await ctx.db.get(args.recordId as Id<'dataRecords'>);
    if (!record || record.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Registro no encontrado.');
    }
    const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 50);
    const events = await ctx.db
      .query('dataEvents')
      .withIndex('by_record_createdAt', (q) => q.eq('recordId', record._id))
      .order('desc')
      .take(limit);
    return events.map((event) => ({
      _id: event._id,
      kind: event.kind,
      actorKind: event.actorKind,
      actorRef: event.actorRef,
      sourceKind: event.sourceKind,
      sourceRef: event.sourceRef ?? null,
      changedFields: event.changedFields ?? [],
      createdAt: event.createdAt,
    }));
  },
});

async function aggregateInternal(
  ctx: Ctx,
  collection: CollectionLike,
  args: {
    op: 'count' | 'sum' | 'avg' | 'min' | 'max';
    fieldKey?: string;
    filters: DataFilter[];
    groupBy?: string;
  },
) {
  const filterMap = await buildFilterMap(ctx, collection, args.filters);

  if (args.groupBy) {
    const groupBy = args.groupBy;
    const field = collection.fields.find((entry) => entry.key === groupBy);
    if (!field) dataError('DATA_FIELD_UNKNOWN', `El campo "${args.groupBy}" no existe.`);
    if (!field.indexed) dataError('DATA_FIELD_NOT_INDEXED', `El campo "${args.groupBy}" no está indexado.`);
    const kind = fieldKind(field.type as DataFieldType);
    const valueField = kind === 'text' ? 'textValue' : kind === 'number' ? 'numberValue' : 'dateValue';
    const indexName =
      kind === 'text'
        ? 'by_collection_field_text'
        : kind === 'number'
          ? 'by_collection_field_number'
          : 'by_collection_field_date';
    const rows = (await (ctx.db.query('dataRecordIndex') as any)
      .withIndex(indexName, (q: any) =>
        q.eq('collectionId', collection._id).eq('fieldKey', groupBy),
      )
      .take(AGG_SCAN_CAP + 1)) as Array<{ recordId: string; textValue?: string; numberValue?: number; dateValue?: number }>;
    const partial = rows.length > AGG_SCAN_CAP;
    const counts = new Map<string, number>();
    for (const row of rows.slice(0, AGG_SCAN_CAP)) {
      if (filterMap && !filterMap.has(row.recordId)) continue;
      const raw = kind === 'text' ? row.textValue : kind === 'number' ? row.numberValue : row.dateValue;
      if (raw === null || raw === undefined) continue;
      const key = String(raw);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const groups = Array.from(counts.entries())
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
      .slice(0, MAX_GROUPS);
    return { groups, scanned: rows.length, partial };
  }

  if (args.op === 'count') {
    const value = filterMap ? filterMap.size : collection.recordCount;
    return { value, scanned: filterMap?.size ?? 0, partial: false, total: value };
  }

  const fieldKey = args.fieldKey;
  if (!fieldKey) dataError('DATA_VALIDATION', 'La operación requiere un campo numérico.');
  const field = collection.fields.find((entry) => entry.key === fieldKey);
  if (!field) dataError('DATA_FIELD_UNKNOWN', `El campo "${fieldKey}" no existe.`);
  if (fieldKind(field.type as DataFieldType) !== 'number') {
    dataError('DATA_VALIDATION', `El campo "${fieldKey}" no es numérico.`);
  }
  if (!field.indexed) dataError('DATA_FIELD_NOT_INDEXED', `El campo "${fieldKey}" no está indexado.`);
  const rows = (await (ctx.db.query('dataRecordIndex') as any)
    .withIndex('by_collection_field_number', (q: any) =>
      q.eq('collectionId', collection._id).eq('fieldKey', fieldKey),
    )
    .take(AGG_SCAN_CAP + 1)) as Array<{ recordId: string; numberValue?: number }>;
  const partial = rows.length > AGG_SCAN_CAP;
  const values: number[] = [];
  for (const row of rows.slice(0, AGG_SCAN_CAP)) {
    if (filterMap && !filterMap.has(row.recordId)) continue;
    if (typeof row.numberValue === 'number' && Number.isFinite(row.numberValue)) values.push(row.numberValue);
  }
  const sum = values.reduce((total, value) => total + value, 0);
  const value =
    args.op === 'sum'
      ? Math.round(sum * 100) / 100
      : args.op === 'avg'
        ? values.length
          ? Math.round((sum / values.length) * 100) / 100
          : 0
        : args.op === 'min'
          ? values.length
            ? Math.min(...values)
            : 0
          : values.length
            ? Math.max(...values)
            : 0;
  return { value, scanned: rows.length, partial, total: filterMap?.size ?? collection.recordCount };
}

export const aggregateServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.string(),
    op: v.union(v.literal('count'), v.literal('sum'), v.literal('avg'), v.literal('min'), v.literal('max')),
    fieldKey: v.optional(v.string()),
    filters: v.optional(v.array(dataFilterValidator)),
    groupBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    const filters = parseFilters(args.filters, collection);
    return await aggregateInternal(ctx, collection, {
      op: args.op,
      fieldKey: args.fieldKey,
      filters,
      groupBy: args.groupBy,
    });
  },
});

export const upsertRecordServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.string(),
    values: v.any(),
    mode: v.optional(v.union(v.literal('create'), v.literal('upsert'))),
    actor: v.string(),
    actorKind: v.union(v.literal('human'), v.literal('agent'), v.literal('system')),
    agentKey: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    sourceActivityId: v.optional(v.string()),
    sourceTaskId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    assertAgentWritable(collection, args.actorKind);
    const mode = args.mode ?? 'upsert';
    const partial = normalizeRecordValues(collection, args.values, { partial: true });
    const dedupKey = computeDedupKey(collection, partial);
    if (collection.dedup?.fields.length && mode === 'upsert' && !dedupKey) {
      dataError('DATA_VALIDATION', `Faltan campos de dedup (${collection.dedup.fields.join(', ')}).`);
    }
    let existing = await assertDedupAvailable(ctx, collection, dedupKey);

    if (existing && mode === 'create') {
      const policy = collection.dedup?.mode ?? 'block';
      if (policy === 'block') {
        dataError('DATA_DUPLICATE', `Ya existe un registro con la misma clave (${existing._id}).`);
      }
      if (policy === 'merge') {
        const merged = { ...partial, ...existing.values };
        const full = normalizeRecordValues(collection, merged, { partial: false });
        await validateRelationValues(ctx, collection, full);
        const updated = await applyUpdate(ctx, {
          collection,
          record: existing,
          fullValues: full,
          actorKind: args.actorKind,
          actor: args.actor,
          agentKey: args.agentKey,
          sessionId: args.sessionId,
          activityId: args.sourceActivityId,
          taskId: args.sourceTaskId,
        });
        return { recordId: updated._id, created: false, updated: true, merged: true, version: updated.version };
      }
      if (policy === 'warn') {
        // La política warn crea un registro nuevo y lo reporta; no actualiza el existente.
        existing = null;
      }
    }

    if (existing) {
      const merged = { ...existing.values, ...partial };
      const full = normalizeRecordValues(collection, merged, { partial: false });
      await validateRelationValues(ctx, collection, full);
      const updated = await applyUpdate(ctx, {
        collection,
        record: existing,
        fullValues: full,
        actorKind: args.actorKind,
        actor: args.actor,
        agentKey: args.agentKey,
        sessionId: args.sessionId,
        activityId: args.sourceActivityId,
        taskId: args.sourceTaskId,
      });
      return { recordId: updated._id, created: false, updated: true, merged: true, version: updated.version };
    }

    const full = normalizeRecordValues(collection, args.values, { partial: false });
    await validateRelationValues(ctx, collection, full);
    const created = await createRecord(ctx, {
      collection,
      fullValues: full,
      actorKind: args.actorKind,
      actor: args.actor,
      agentKey: args.agentKey,
      sessionId: args.sessionId,
      activityId: args.sourceActivityId,
      taskId: args.sourceTaskId,
    });
    return {
      recordId: created.record._id,
      created: true,
      updated: false,
      merged: false,
      version: created.record.version,
      ...(created.warning ? { warning: created.warning } : {}),
    };
  },
});

export const updateRecordServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    recordId: v.id('dataRecords'),
    values: v.any(),
    actor: v.string(),
    actorKind: v.union(v.literal('human'), v.literal('agent'), v.literal('system')),
    agentKey: v.optional(v.string()),
    sessionId: v.optional(v.string()),
    expectedVersion: v.optional(v.number()),
    sourceActivityId: v.optional(v.string()),
    sourceTaskId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const record = await ctx.db.get(args.recordId);
    if (!record || record.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Registro no encontrado.');
    }
    const collection = await ctx.db.get(record.collectionId);
    if (!collection || collection.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Colección no encontrada.');
    }
    assertAgentWritable(collection as unknown as CollectionLike, args.actorKind);
    if (args.expectedVersion !== undefined && record.version !== args.expectedVersion) {
      dataError('DATA_VERSION_CONFLICT', 'El registro cambió desde que lo leíste; vuelve a cargarlo.');
    }
    const partial = normalizeRecordValues(collection as unknown as CollectionLike, args.values, { partial: true });
    const merged = { ...(record.values as Record<string, unknown>), ...partial };
    const full = normalizeRecordValues(collection as unknown as CollectionLike, merged, { partial: false });
    await validateRelationValues(ctx, collection as unknown as CollectionLike, full);
    const updated = await applyUpdate(ctx, {
      collection: collection as unknown as CollectionLike,
      record: record as unknown as DataRecordLike,
      fullValues: full,
      actorKind: args.actorKind,
      actor: args.actor,
      agentKey: args.agentKey,
      sessionId: args.sessionId,
      activityId: args.sourceActivityId,
      taskId: args.sourceTaskId,
    });
    return { recordId: updated._id, version: updated.version };
  },
});

export const archiveRecordServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    recordId: v.id('dataRecords'),
    actor: v.string(),
    actorKind: v.union(v.literal('human'), v.literal('agent'), v.literal('system')),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const record = await ctx.db.get(args.recordId);
    if (!record || record.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Registro no encontrado.');
    }
    const collection = await ctx.db.get(record.collectionId);
    if (!collection) dataError('DATA_NOT_FOUND', 'Colección no encontrada.');
    assertAgentWritable(collection as unknown as CollectionLike, args.actorKind);
    if (record.status === 'archived') return { ok: true, alreadyArchived: true };
    const now = nowIso();
    await ctx.db.patch(record._id, {
      status: 'archived',
      updatedAt: now,
      updatedBy: args.actor.slice(0, 120),
      version: record.version + 1,
    });
    const indexRows = await ctx.db
      .query('dataRecordIndex')
      .withIndex('by_record', (q) => q.eq('recordId', record._id))
      .collect();
    for (const row of indexRows) await ctx.db.delete(row._id);
    await ctx.db.patch(collection._id, {
      recordCount: Math.max(0, collection.recordCount - 1),
      updatedAt: now,
    });
    await insertEvent(ctx, {
      organizationId: args.organizationId,
      collectionId: collection._id,
      recordId: record._id,
      kind: 'record.archived',
      actorKind: args.actorKind,
      actorRef: args.actor,
      sourceKind: args.actorKind === 'agent' ? 'agent_tool' : 'ui',
    });
    return { ok: true, alreadyArchived: false };
  },
});

export const purgeExpiredRecordsServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.optional(v.string()),
    limit: v.optional(v.number()),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collections = args.collectionKey
      ? [await resolveCollection(ctx, args.organizationId, args.collectionKey)]
      : ((await ctx.db
          .query('dataCollections')
          .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId))
          .collect()) as unknown as CollectionLike[]);
    const rawLimit = Number(args.limit) || 100;
    const limit = Math.min(Math.max(rawLimit, 1), 200);
    const purged: Array<{ collectionKey: string; count: number }> = [];
    for (const collection of collections) {
      if (!collection.retentionDays) continue;
      const cutoff = new Date(Date.now() - collection.retentionDays * 86_400_000).toISOString();
      const rows = await ctx.db
        .query('dataRecords')
        .withIndex('by_collection_status_created', (q) =>
          q.eq('collectionId', collection._id).eq('status', 'active').lt('createdAt', cutoff),
        )
        .take(limit);
      if (!rows.length) continue;
      for (const row of rows) {
        const indexRows = await ctx.db
          .query('dataRecordIndex')
          .withIndex('by_record', (q) => q.eq('recordId', row._id))
          .collect();
        for (const indexRow of indexRows) await ctx.db.delete(indexRow._id);
        await ctx.db.delete(row._id);
      }
      await ctx.db.patch(collection._id, {
        recordCount: Math.max(0, collection.recordCount - rows.length),
        updatedAt: nowIso(),
      });
      await insertEvent(ctx, {
        organizationId: args.organizationId,
        collectionId: collection._id,
        kind: 'record.purged',
        actorKind: 'human',
        actorRef: args.actor,
        sourceKind: 'ui',
        after: { count: rows.length, cutoff },
      });
      await insertAudit(ctx, {
        organizationId: args.organizationId,
        action: 'data.records.purged',
        resourceType: 'dataCollection',
        resourceId: collection._id,
        actor: args.actor,
        metadata: { collectionKey: collection.key, count: rows.length, cutoff },
      });
      purged.push({ collectionKey: collection.key, count: rows.length });
    }
    return { purged };
  },
});

/* ------------------------------------------------------------------ */
/* Metrics + objectives                                                */
/* ------------------------------------------------------------------ */

async function computeMetricValue(
  ctx: Ctx,
  collection: CollectionLike,
  metric: {
    op: 'count' | 'sum' | 'avg' | 'min' | 'max';
    fieldKey?: string;
    filters: Array<{ field: string; op: DataFilter['op']; value?: unknown }>;
  },
) {
  const filters = parseFilters(metric.filters, collection);
  const result = await aggregateInternal(ctx, collection, {
    op: metric.op,
    fieldKey: metric.fieldKey,
    filters,
  });
  if (result.partial) {
    dataError(
      'DATA_INSUFFICIENT_COVERAGE',
      `La métrica recorre más de ${AGG_SCAN_CAP} filas; añade filtros más específicos.`,
    );
  }
  return { value: Number(result.value) || 0, scanned: result.scanned, filters };
}

export const listMetricsServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    collectionKey: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    const metrics = await ctx.db
      .query('dataMetrics')
      .withIndex('by_collection', (q) => q.eq('collectionId', collection._id))
      .collect();
    const rows = [];
    for (const metric of metrics) {
      const objective = await ctx.db.get(metric.objectiveId);
      rows.push({
        key: metric.key,
        name: metric.name,
        unit: metric.unit,
        op: metric.op,
        fieldKey: metric.fieldKey ?? null,
        filters: metric.filters,
        lastValue: metric.lastValue ?? null,
        lastComputedAt: metric.lastComputedAt ?? null,
        objectiveId: metric.objectiveId,
        objectiveTitle: objective?.title ?? null,
        objectiveTarget: (objective as any)?.metric?.target ?? null,
        objectiveCurrent: (objective as any)?.metric?.current ?? null,
        objectiveUnit: (objective as any)?.metric?.unit ?? null,
        sessionId: objective?.sessionId ?? null,
      });
    }
    return rows;
  },
});

export const listObjectivesForDataServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const sessions = await ctx.db
      .query('orchestrationSessions')
      .withIndex('by_org_updatedAt', (q) => q.eq('organizationId', args.organizationId))
      .order('desc')
      .take(40);
    const rows: Array<Record<string, unknown>> = [];
    for (const session of sessions) {
      const objectives = await ctx.db
        .query('objectives')
        .withIndex('by_session', (q) => q.eq('sessionId', session._id))
        .collect();
      for (const objective of objectives) {
        if (objective.status === 'archived') continue;
        const metric = await ctx.db
          .query('dataMetrics')
          .withIndex('by_objective', (q) => q.eq('objectiveId', objective._id))
          .first();
        rows.push({
          objectiveId: objective._id,
          sessionId: session._id,
          sessionName: session.companyName ?? 'Sesión',
          title: objective.title,
          unit: objective.metric.unit,
          target: objective.metric.target,
          current: objective.metric.current ?? null,
          status: objective.status,
          sourceKind: objective.metric.sourceKind,
          metricKey: metric?.key ?? null,
        });
      }
    }
    return rows;
  },
});

export const createMetricServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    actor: v.string(),
    collectionKey: v.string(),
    key: v.string(),
    name: v.string(),
    unit: v.string(),
    op: v.union(v.literal('count'), v.literal('sum'), v.literal('avg'), v.literal('min'), v.literal('max')),
    fieldKey: v.optional(v.string()),
    filters: v.optional(v.array(dataFilterValidator)),
    objectiveId: v.id('objectives'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const collection = await resolveCollection(ctx, args.organizationId, args.collectionKey);
    const objective = await ctx.db.get(args.objectiveId);
    if (!objective || objective.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Objetivo no encontrado en este workspace.');
    }
    if (!isDataKey(args.key)) dataError('DATA_VALIDATION', 'La key de la métrica no es válida.');
    const key = args.key.trim();
    const name = args.name.trim().slice(0, 120);
    const unit = args.unit.trim().slice(0, 40);
    if (!name) dataError('DATA_VALIDATION', 'La métrica necesita un nombre.');
    if (!unit) dataError('DATA_VALIDATION', 'La métrica necesita una unidad.');
    if (objective.metric.unit !== unit) {
      dataError('DATA_UNIT_MISMATCH', `La unidad del objetivo es "${objective.metric.unit}"; la métrica usa "${unit}".`);
    }
    const existingKey = await ctx.db
      .query('dataMetrics')
      .withIndex('by_org_key', (q) => q.eq('organizationId', args.organizationId).eq('key', key))
      .first();
    if (existingKey) dataError('DATA_DUPLICATE', `Ya existe la métrica "${key}".`);
    const existingObjective = await ctx.db
      .query('dataMetrics')
      .withIndex('by_objective', (q) => q.eq('objectiveId', args.objectiveId))
      .first();
    if (existingObjective) {
      dataError('DATA_OBJECTIVE_LINKED', 'Ese objetivo ya tiene una métrica de datos vinculada.');
    }
    const filters = parseFilters(args.filters ?? [], collection);
    if (args.op !== 'count' && !args.fieldKey) {
      dataError('DATA_VALIDATION', 'La operación requiere un campo numérico.');
    }
    const computed = await computeMetricValue(ctx, collection, {
      op: args.op,
      fieldKey: args.fieldKey,
      filters,
    });
    const now = nowIso();
    const metricId = await ctx.db.insert('dataMetrics', {
      organizationId: args.organizationId,
      collectionId: collection._id,
      key,
      name,
      unit,
      op: args.op,
      ...(args.fieldKey ? { fieldKey: args.fieldKey } : {}),
      filters,
      objectiveId: args.objectiveId,
      lastValue: computed.value,
      lastComputedAt: now,
      createdBy: args.actor.slice(0, 120),
      createdAt: now,
      updatedAt: now,
    });
    const measurementId = await ctx.db.insert('objectiveMeasurements', {
      organizationId: args.organizationId,
      sessionId: objective.sessionId,
      objectiveId: objective._id,
      value: computed.value,
      source: `data:${key}`,
      evidence: JSON.stringify({
        metricKey: key,
        collectionKey: collection.key,
        op: args.op,
        fieldKey: args.fieldKey ?? null,
        filters,
        asOf: now,
        scanned: computed.scanned,
      }).slice(0, 1_000),
      recordedBy: args.actor.slice(0, 120),
      createdAt: now,
    });
    await ctx.db.patch(objective._id, {
      metric: {
        ...objective.metric,
        current: computed.value,
        sourceKind: 'data',
        sourceRef: `data:${key}`,
        measurementStatus: 'available',
      },
      updatedAt: now,
    });
    await insertEvent(ctx, {
      organizationId: args.organizationId,
      collectionId: collection._id,
      kind: 'metric.measured',
      actorKind: 'human',
      actorRef: args.actor,
      sourceKind: 'ui',
      after: { metricKey: key, value: computed.value, authoritative: true },
    });
    await insertAudit(ctx, {
      organizationId: args.organizationId,
      action: 'data.metric.created',
      resourceType: 'dataMetric',
      resourceId: metricId,
      actor: args.actor,
      metadata: {
        key,
        collectionKey: collection.key,
        objectiveId: objective._id,
        op: args.op,
        fieldKey: args.fieldKey ?? null,
        value: computed.value,
      },
    });
    return {
      metricId,
      measurementId,
      value: computed.value,
      asOf: now,
      scanned: computed.scanned,
    };
  },
});

export const measureObjectiveServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    objectiveId: v.id('objectives'),
    actor: v.string(),
    actorKind: v.optional(v.union(v.literal('human'), v.literal('agent'), v.literal('system'))),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const objective = await ctx.db.get(args.objectiveId);
    if (!objective || objective.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'Objetivo no encontrado en este workspace.');
    }
    const metric = await ctx.db
      .query('dataMetrics')
      .withIndex('by_objective', (q) => q.eq('objectiveId', args.objectiveId))
      .first();
    if (!metric) dataError('DATA_OBJECTIVE_NO_METRIC', 'El objetivo no tiene una métrica de datos vinculada.');
    const collection = await ctx.db.get(metric.collectionId);
    if (!collection || collection.organizationId !== args.organizationId) {
      dataError('DATA_NOT_FOUND', 'La colección de la métrica no existe.');
    }
    const computed = await computeMetricValue(ctx, collection as unknown as CollectionLike, {
      op: metric.op,
      fieldKey: metric.fieldKey,
      filters: metric.filters,
    });
    const now = nowIso();
    const measurementId = await ctx.db.insert('objectiveMeasurements', {
      organizationId: args.organizationId,
      sessionId: objective.sessionId,
      objectiveId: objective._id,
      value: computed.value,
      source: `data:${metric.key}`,
      evidence: JSON.stringify({
        metricKey: metric.key,
        collectionKey: collection.key,
        op: metric.op,
        fieldKey: metric.fieldKey ?? null,
        filters: metric.filters,
        asOf: now,
        scanned: computed.scanned,
      }).slice(0, 1_000),
      recordedBy: args.actor.slice(0, 120),
      createdAt: now,
    });
    await ctx.db.patch(objective._id, {
      metric: {
        ...objective.metric,
        current: computed.value,
        sourceKind: 'data',
        sourceRef: `data:${metric.key}`,
        measurementStatus: 'available',
      },
      updatedAt: now,
    });
    await ctx.db.patch(metric._id, {
      lastValue: computed.value,
      lastComputedAt: now,
      updatedAt: now,
    });
    await insertEvent(ctx, {
      organizationId: args.organizationId,
      collectionId: metric.collectionId,
      kind: 'metric.measured',
      actorKind: args.actorKind ?? 'human',
      actorRef: args.actor,
      sourceKind: args.actorKind === 'agent' ? 'agent_tool' : 'ui',
      after: { metricKey: metric.key, value: computed.value, authoritative: true },
    });
    return {
      objectiveId: objective._id,
      metricKey: metric.key,
      value: computed.value,
      measurementId,
      asOf: now,
      scanned: computed.scanned,
    };
  },
});

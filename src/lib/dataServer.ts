/**
 * Server-only: Avril Data.
 * El navegador nunca ve el secreto de Convex; las mutaciones pasan por /api/data.
 */
import { ConvexHttpClient } from 'convex/browser';
import type { DataField, DataFilter } from '@/convex/lib/dataTypes';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';

export class DataServerError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'DataServerError';
    this.code = code;
  }
}

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

function wrapError(error: unknown): never {
  const raw = error instanceof Error ? error.message : String(error);
  const match = raw.match(/(DATA_[A-Z_]+)\s*:\s*([\s\S]*)$/);
  if (match) throw new DataServerError(match[1], match[2].trim() || match[1]);
  if (/invalid or missing server secret/i.test(raw)) {
    throw new DataServerError('DATA_SERVER_AUTH', 'Configuración de servidor inválida.');
  }
  throw error instanceof Error ? error : new Error(raw);
}

export type DataCollectionSummary = {
  key: string;
  name: string;
  description: string | null;
  fieldCount: number;
  indexedCount: number;
  displayField: string;
  dedup: { fields: string[]; mode: 'block' | 'warn' | 'merge' } | null;
  agentAccess: 'none' | 'read' | 'read_write';
  retentionDays: number | null;
  recordCount: number;
  lastRecordAt: string | null;
  template: string | null;
};

export type DataCollectionDetail = DataCollectionSummary & {
  fields: DataField[];
  createdAt: string;
  updatedAt: string;
};

export type DataRecordRow = {
  _id: string;
  values: Record<string, unknown>;
  display: string;
  relationLabels: Record<string, Record<string, string>>;
  status: 'active' | 'archived';
  source: {
    kind: string;
    ref?: string;
    agentKey?: string;
    sessionId?: string;
  };
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type QueryRecordsResult = {
  records: DataRecordRow[];
  total: number;
  nextOffset: number | null;
  collection: { key: string; name: string; displayField: string };
};

export type DataMetricRow = {
  key: string;
  name: string;
  unit: string;
  op: 'count' | 'sum' | 'avg' | 'min' | 'max';
  fieldKey: string | null;
  filters: DataFilter[];
  lastValue: number | null;
  lastComputedAt: string | null;
  objectiveId: string;
  objectiveTitle: string | null;
  objectiveTarget: number | null;
  objectiveCurrent: number | null;
  objectiveUnit: string | null;
  sessionId: string | null;
};

export type DataObjectiveRow = {
  objectiveId: string;
  sessionId: string;
  sessionName: string;
  title: string;
  unit: string;
  target: number;
  current: number | null;
  status: string;
  sourceKind: string;
  metricKey: string | null;
};

export async function listCollections(organizationId: string): Promise<DataCollectionSummary[]> {
  try {
    return (await (client() as any).query('data:listCollectionsServer', {
      serverSecret: SERVER_SECRET,
      organizationId,
    })) as DataCollectionSummary[];
  } catch (error) {
    wrapError(error);
  }
}

export async function getCollection(organizationId: string, collectionKey: string): Promise<DataCollectionDetail> {
  try {
    return (await (client() as any).query('data:getCollectionServer', {
      serverSecret: SERVER_SECRET,
      organizationId,
      collectionKey,
    })) as DataCollectionDetail;
  } catch (error) {
    wrapError(error);
  }
}

export async function queryRecords(args: {
  organizationId: string;
  collectionKey: string;
  filters?: DataFilter[];
  limit?: number;
  offset?: number;
  recordId?: string;
}): Promise<QueryRecordsResult> {
  try {
    return (await (client() as any).query('data:queryRecordsServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      collectionKey: args.collectionKey,
      ...(args.filters?.length ? { filters: args.filters } : {}),
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
      ...(args.offset !== undefined ? { offset: args.offset } : {}),
      ...(args.recordId ? { recordId: args.recordId } : {}),
    })) as QueryRecordsResult;
  } catch (error) {
    wrapError(error);
  }
}

export async function listRecordEvents(args: {
  organizationId: string;
  recordId: string;
  limit?: number;
}): Promise<
  Array<{
    _id: string;
    kind: string;
    actorKind: string;
    actorRef: string;
    sourceKind: string;
    sourceRef: string | null;
    changedFields: string[];
    createdAt: string;
  }>
> {
  try {
    return (await (client() as any).query('data:listRecordEventsServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      recordId: args.recordId,
      ...(args.limit ? { limit: args.limit } : {}),
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function aggregateRecords(args: {
  organizationId: string;
  collectionKey: string;
  op: 'count' | 'sum' | 'avg' | 'min' | 'max';
  fieldKey?: string;
  filters?: DataFilter[];
  groupBy?: string;
}): Promise<{
  value?: number;
  groups?: Array<{ key: string; count: number }>;
  scanned: number;
  partial: boolean;
  total?: number;
}> {
  try {
    return (await (client() as any).query('data:aggregateServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      collectionKey: args.collectionKey,
      op: args.op,
      ...(args.fieldKey ? { fieldKey: args.fieldKey } : {}),
      ...(args.filters?.length ? { filters: args.filters } : {}),
      ...(args.groupBy ? { groupBy: args.groupBy } : {}),
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function createCollection(args: {
  organizationId: string;
  actor: string;
  key: string;
  name: string;
  description?: string;
  fields: DataField[];
  dedup?: { fields: string[]; mode: 'block' | 'warn' | 'merge' };
  displayField?: string;
  retentionDays?: number;
  agentAccess?: 'none' | 'read' | 'read_write';
  source?: 'ui' | 'agent_proposal' | 'seed';
  proposalId?: string;
}): Promise<unknown> {
  try {
    return await (client() as any).mutation('data:createCollectionServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      actor: args.actor,
      key: args.key,
      name: args.name,
      ...(args.description ? { description: args.description } : {}),
      fields: args.fields,
      ...(args.dedup ? { dedup: args.dedup } : {}),
      ...(args.displayField ? { displayField: args.displayField } : {}),
      ...(args.retentionDays ? { retentionDays: args.retentionDays } : {}),
      ...(args.agentAccess ? { agentAccess: args.agentAccess } : {}),
      ...(args.source ? { source: args.source } : {}),
      ...(args.proposalId ? { proposalId: args.proposalId } : {}),
    });
  } catch (error) {
    wrapError(error);
  }
}

export async function seedTemplates(args: {
  organizationId: string;
  actor: string;
  bundle: 'crm' | 'waitlist' | 'all';
}): Promise<{ created: string[]; skipped: string[] }> {
  try {
    return (await (client() as any).mutation('data:seedTemplatesServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      actor: args.actor,
      bundle: args.bundle,
    })) as { created: string[]; skipped: string[] };
  } catch (error) {
    wrapError(error);
  }
}

export async function upsertRecord(args: {
  organizationId: string;
  collectionKey: string;
  values: Record<string, unknown>;
  mode?: 'create' | 'upsert';
  actor: string;
  actorKind: 'human' | 'agent' | 'system';
  agentKey?: string;
  sessionId?: string;
  sourceActivityId?: string;
  sourceTaskId?: string;
}): Promise<{
  recordId: string;
  created: boolean;
  updated: boolean;
  merged: boolean;
  version: number;
  warning?: string;
}> {
  try {
    return (await (client() as any).mutation('data:upsertRecordServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      collectionKey: args.collectionKey,
      values: args.values,
      ...(args.mode ? { mode: args.mode } : {}),
      actor: args.actor,
      actorKind: args.actorKind,
      ...(args.agentKey ? { agentKey: args.agentKey } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      ...(args.sourceActivityId ? { sourceActivityId: args.sourceActivityId } : {}),
      ...(args.sourceTaskId ? { sourceTaskId: args.sourceTaskId } : {}),
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function updateRecord(args: {
  organizationId: string;
  recordId: string;
  values: Record<string, unknown>;
  actor: string;
  actorKind: 'human' | 'agent' | 'system';
  agentKey?: string;
  sessionId?: string;
  expectedVersion?: number;
  sourceActivityId?: string;
  sourceTaskId?: string;
}): Promise<{ recordId: string; version: number }> {
  try {
    return (await (client() as any).mutation('data:updateRecordServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      recordId: args.recordId,
      values: args.values,
      actor: args.actor,
      actorKind: args.actorKind,
      ...(args.agentKey ? { agentKey: args.agentKey } : {}),
      ...(args.sessionId ? { sessionId: args.sessionId } : {}),
      ...(args.expectedVersion !== undefined ? { expectedVersion: args.expectedVersion } : {}),
      ...(args.sourceActivityId ? { sourceActivityId: args.sourceActivityId } : {}),
      ...(args.sourceTaskId ? { sourceTaskId: args.sourceTaskId } : {}),
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function archiveRecord(args: {
  organizationId: string;
  recordId: string;
  actor: string;
  actorKind: 'human' | 'agent' | 'system';
}): Promise<{ ok: boolean; alreadyArchived: boolean }> {
  try {
    return (await (client() as any).mutation('data:archiveRecordServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      recordId: args.recordId,
      actor: args.actor,
      actorKind: args.actorKind,
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function purgeExpiredRecords(args: {
  organizationId: string;
  actor: string;
  collectionKey?: string;
  limit?: number;
}): Promise<{ purged: Array<{ collectionKey: string; count: number }> }> {
  try {
    return (await (client() as any).mutation('data:purgeExpiredRecordsServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      ...(args.collectionKey ? { collectionKey: args.collectionKey } : {}),
      ...(args.limit ? { limit: args.limit } : {}),
      actor: args.actor,
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function listMetrics(args: {
  organizationId: string;
  collectionKey: string;
}): Promise<DataMetricRow[]> {
  try {
    return (await (client() as any).query('data:listMetricsServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      collectionKey: args.collectionKey,
    })) as DataMetricRow[];
  } catch (error) {
    wrapError(error);
  }
}

export async function listObjectives(organizationId: string): Promise<DataObjectiveRow[]> {
  try {
    return (await (client() as any).query('data:listObjectivesForDataServer', {
      serverSecret: SERVER_SECRET,
      organizationId,
    })) as DataObjectiveRow[];
  } catch (error) {
    wrapError(error);
  }
}

export async function createMetric(args: {
  organizationId: string;
  actor: string;
  collectionKey: string;
  key: string;
  name: string;
  unit: string;
  op: 'count' | 'sum' | 'avg' | 'min' | 'max';
  fieldKey?: string;
  filters?: DataFilter[];
  objectiveId: string;
}): Promise<{ metricId: string; measurementId: string; value: number; asOf: string; scanned: number }> {
  try {
    return (await (client() as any).mutation('data:createMetricServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      actor: args.actor,
      collectionKey: args.collectionKey,
      key: args.key,
      name: args.name,
      unit: args.unit,
      op: args.op,
      ...(args.fieldKey ? { fieldKey: args.fieldKey } : {}),
      ...(args.filters?.length ? { filters: args.filters } : {}),
      objectiveId: args.objectiveId,
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

export async function measureObjective(args: {
  organizationId: string;
  objectiveId: string;
  actor: string;
  actorKind?: 'human' | 'agent' | 'system';
}): Promise<{
  objectiveId: string;
  metricKey: string;
  value: number;
  measurementId: string;
  asOf: string;
  scanned: number;
}> {
  try {
    return (await (client() as any).mutation('data:measureObjectiveServer', {
      serverSecret: SERVER_SECRET,
      organizationId: args.organizationId,
      objectiveId: args.objectiveId,
      actor: args.actor,
      ...(args.actorKind ? { actorKind: args.actorKind } : {}),
    })) as any;
  } catch (error) {
    wrapError(error);
  }
}

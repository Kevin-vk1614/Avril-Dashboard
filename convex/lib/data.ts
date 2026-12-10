/**
 * Avril Data — validación, normalización y proyección de índices.
 *
 * Reglas:
 *  - La estructura se valida aquí, no en el cliente.
 *  - `values` es la fuente de verdad; `dataRecordIndex` es un derivado.
 *  - No hay campos sensibles en v1: la plantilla y la UI lo advierten.
 */
import { v } from 'convex/values';
import type { Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import {
  DATA_FIELD_KEY_RE,
  DATA_KEY_RE,
  MAX_FIELDS,
  MAX_INDEXED_FIELDS,
  MAX_VALUES_BYTES,
  defaultDisplayField,
  isDataFieldType,
  isDateType,
  isNumericType,
  isTextIndexedType,
  type DataCollection,
  type DataDedup,
  type DataField,
  type DataFilter,
  type DataFieldType,
} from './dataTypes';

export const dataFieldValidator = v.object({
  key: v.string(),
  label: v.string(),
  type: v.union(
    v.literal('text'),
    v.literal('longtext'),
    v.literal('number'),
    v.literal('currency'),
    v.literal('boolean'),
    v.literal('date'),
    v.literal('datetime'),
    v.literal('email'),
    v.literal('phone'),
    v.literal('url'),
    v.literal('select'),
    v.literal('multiselect'),
    v.literal('relation'),
    v.literal('user'),
  ),
  required: v.boolean(),
  indexed: v.boolean(),
  options: v.optional(
    v.array(
      v.object({
        key: v.string(),
        label: v.string(),
      }),
    ),
  ),
  relation: v.optional(
    v.object({
      targetKey: v.optional(v.string()),
      targetCollectionId: v.optional(v.id('dataCollections')),
      cardinality: v.union(v.literal('one'), v.literal('many')),
    }),
  ),
  currency: v.optional(v.string()),
  defaultValue: v.optional(v.any()),
  helpText: v.optional(v.string()),
});

export const dataFilterValidator = v.object({
  field: v.string(),
  op: v.union(
    v.literal('eq'),
    v.literal('in'),
    v.literal('prefix'),
    v.literal('gte'),
    v.literal('lte'),
    v.literal('gt'),
    v.literal('lt'),
  ),
  value: v.optional(v.any()),
});

export const dataDedupValidator = v.object({
  fields: v.array(v.string()),
  mode: v.union(v.literal('block'), v.literal('warn'), v.literal('merge')),
});

export type StoredField = DataField & {
  relation?: DataField['relation'] & { targetCollectionId?: string };
};

export type CollectionLike = {
  _id: Id<'dataCollections'>;
  organizationId: Id<'organizations'>;
  key: string;
  name: string;
  description?: string;
  status: 'active' | 'archived';
  fields: StoredField[];
  dedup?: DataDedup;
  displayField: string;
  agentAccess: 'none' | 'read' | 'read_write';
  retentionDays?: number;
  recordCount: number;
  lastRecordAt?: string;
  template?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

export type RecordSource = {
  kind: 'human' | 'agent' | 'import' | 'integration' | 'system';
  ref?: string;
  agentKey?: string;
  sessionId?: string;
};

export type DataRecordLike = {
  _id: Id<'dataRecords'>;
  organizationId: Id<'organizations'>;
  collectionId: Id<'dataCollections'>;
  values: Record<string, unknown>;
  dedupKey?: string;
  status: 'active' | 'archived';
  source: RecordSource;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export function dataError(code: string, message: string): never {
  throw new Error(`${code}: ${message}`);
}

export function isDataKey(value: unknown): value is string {
  return typeof value === 'string' && DATA_KEY_RE.test(value);
}

export function isFieldKey(value: unknown): value is string {
  return typeof value === 'string' && DATA_FIELD_KEY_RE.test(value) && !value.startsWith('$');
}

export function fieldKind(type: DataFieldType): 'text' | 'number' | 'date' {
  if (isNumericType(type)) return 'number';
  if (isDateType(type)) return 'date';
  return 'text';
}

export function sourceKeyFor(source: RecordSource): string {
  const ref = source.ref ?? source.agentKey ?? '';
  return `${source.kind}:${ref}`.slice(0, 160);
}

export function hashString(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function validateFieldDefinition(input: unknown, index: number): StoredField {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    dataError('DATA_VALIDATION', `El campo #${index + 1} no es un objeto válido.`);
  }
  const field = input as Record<string, unknown>;
  const key = typeof field.key === 'string' ? field.key.trim() : '';
  if (!isFieldKey(key)) {
    dataError(
      'DATA_VALIDATION',
      `La key "${key || `#${index + 1}`}" no es válida. Usa minúsculas, números y guion bajo, empezando por letra.`,
    );
  }
  const label = typeof field.label === 'string' ? field.label.trim().slice(0, 80) : '';
  if (!label) dataError('DATA_VALIDATION', `El campo "${key}" necesita una etiqueta.`);
  if (!isDataFieldType(field.type)) {
    dataError('DATA_VALIDATION', `El campo "${key}" tiene un tipo desconocido.`);
  }
  const type = field.type as DataFieldType;
  const required = field.required === true;
  const indexed = field.indexed === true;

  let options: Array<{ key: string; label: string }> | undefined;
  if (type === 'select' || type === 'multiselect') {
    const rawOptions = Array.isArray(field.options) ? field.options : [];
    if (!rawOptions.length) dataError('DATA_VALIDATION', `El campo "${key}" necesita al menos una opción.`);
    const seen = new Set<string>();
    options = rawOptions.map((option, optionIndex) => {
      if (!option || typeof option !== 'object') {
        dataError('DATA_VALIDATION', `La opción #${optionIndex + 1} de "${key}" no es válida.`);
      }
      const row = option as Record<string, unknown>;
      const optionKey = typeof row.key === 'string' ? row.key.trim().slice(0, 40) : '';
      const optionLabel = typeof row.label === 'string' ? row.label.trim().slice(0, 80) : '';
      if (!optionKey || !optionLabel) {
        dataError('DATA_VALIDATION', `La opción #${optionIndex + 1} de "${key}" necesita key y etiqueta.`);
      }
      if (seen.has(optionKey)) dataError('DATA_VALIDATION', `La opción "${optionKey}" está duplicada en "${key}".`);
      seen.add(optionKey);
      return { key: optionKey, label: optionLabel };
    });
  }

  let relation: StoredField['relation'];
  if (type === 'relation') {
    if (!field.relation || typeof field.relation !== 'object') {
      dataError('DATA_VALIDATION', `La relación "${key}" necesita colección destino.`);
    }
    const raw = field.relation as Record<string, unknown>;
    const targetKey = typeof raw.targetKey === 'string' ? raw.targetKey.trim() : undefined;
    const targetCollectionId =
      typeof raw.targetCollectionId === 'string' ? raw.targetCollectionId.trim() : undefined;
    if (!targetKey && !targetCollectionId) {
      dataError('DATA_VALIDATION', `La relación "${key}" necesita targetKey o targetCollectionId.`);
    }
    const cardinality = raw.cardinality === 'many' ? 'many' : 'one';
    relation = {
      ...(targetKey ? { targetKey } : {}),
      ...(targetCollectionId ? { targetCollectionId } : {}),
      cardinality,
    };
  }

  const currency =
    type === 'currency'
      ? typeof field.currency === 'string' && field.currency.trim()
        ? field.currency.trim().toUpperCase().slice(0, 8)
        : 'MXN'
      : undefined;

  return {
    key,
    label,
    type,
    required,
    indexed,
    ...(options ? { options } : {}),
    ...(relation ? { relation } : {}),
    ...(currency ? { currency } : {}),
    ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
    ...(typeof field.helpText === 'string' && field.helpText.trim()
      ? { helpText: field.helpText.trim().slice(0, 240) }
      : {}),
  };
}

export function validateCollectionFields(input: unknown): StoredField[] {
  if (!Array.isArray(input) || !input.length) {
    dataError('DATA_VALIDATION', 'La colección necesita al menos un campo.');
  }
  if (input.length > MAX_FIELDS) {
    dataError('DATA_VALIDATION', `Máximo ${MAX_FIELDS} campos por colección.`);
  }
  const fields = input.map((field, index) => validateFieldDefinition(field, index));
  const keys = new Set<string>();
  for (const field of fields) {
    if (keys.has(field.key)) dataError('DATA_VALIDATION', `La key "${field.key}" está duplicada.`);
    keys.add(field.key);
  }
  const indexed = fields.filter((field) => field.indexed).length;
  if (indexed > MAX_INDEXED_FIELDS) {
    dataError(
      'DATA_VALIDATION',
      `Máximo ${MAX_INDEXED_FIELDS} campos indexados por colección (tienes ${indexed}).`,
    );
  }
  return fields;
}

export function validateDedup(input: unknown, fields: StoredField[]): DataDedup | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) {
    dataError('DATA_VALIDATION', 'La configuración de dedup no es válida.');
  }
  const raw = input as Record<string, unknown>;
  const dedupFields = Array.isArray(raw.fields)
    ? raw.fields.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    : [];
  if (!dedupFields.length) return undefined;
  const byKey = new Map(fields.map((field) => [field.key, field]));
  for (const key of dedupFields) {
    const field = byKey.get(key);
    if (!field) dataError('DATA_VALIDATION', `El campo de dedup "${key}" no existe.`);
    if (!isTextIndexedType(field.type) || field.type === 'boolean') {
      dataError('DATA_VALIDATION', `El campo de dedup "${key}" debe ser texto, email, teléfono, URL o selección.`);
    }
  }
  const mode = raw.mode === 'warn' || raw.mode === 'merge' ? raw.mode : 'block';
  return { fields: Array.from(new Set(dedupFields)), mode };
}

export async function resolveFieldRelations(
  ctx: MutationCtx,
  organizationId: Id<'organizations'>,
  fields: StoredField[],
): Promise<StoredField[]> {
  const resolved: StoredField[] = [];
  for (const field of fields) {
    if (field.type !== 'relation' || !field.relation) {
      resolved.push(field);
      continue;
    }
    let targetCollectionId = field.relation.targetCollectionId
      ? (field.relation.targetCollectionId as Id<'dataCollections'>)
      : undefined;
    let targetKey = field.relation.targetKey;
    if (targetCollectionId) {
      const target = await ctx.db.get(targetCollectionId);
      if (!target || target.organizationId !== organizationId) {
        dataError('DATA_VALIDATION', `La colección destino de "${field.key}" no existe en este workspace.`);
      }
      targetKey = target.key;
    } else if (targetKey) {
      const target = await ctx.db
        .query('dataCollections')
        .withIndex('by_org_key', (q) => q.eq('organizationId', organizationId).eq('key', targetKey as string))
        .first();
      if (!target) {
        dataError('DATA_VALIDATION', `La colección destino "${targetKey}" no existe; créala primero.`);
      }
      targetCollectionId = target._id;
    }
    if (!targetCollectionId) {
      dataError('DATA_VALIDATION', `La relación "${field.key}" no tiene colección destino.`);
    }
    resolved.push({
      ...field,
      relation: {
        ...field.relation,
        targetCollectionId,
        ...(targetKey ? { targetKey } : {}),
      },
    });
  }
  return resolved;
}

export function normalizedCollectionDisplayField(fields: StoredField[], requested?: string): string {
  if (requested && fields.some((field) => field.key === requested)) return requested;
  const fallback = defaultDisplayField(fields as DataField[]);
  if (!fallback) dataError('DATA_VALIDATION', 'La colección necesita un campo de visualización.');
  return fallback;
}

function failField(field: DataField, message: string): never {
  dataError('DATA_VALIDATION', `"${field.label || field.key}": ${message}`);
}

export function normalizeValue(
  field: DataField,
  raw: unknown,
  options: { partial?: boolean } = {},
): unknown {
  if (raw === undefined) {
    if (field.required && !options.partial) failField(field, 'es obligatorio.');
    return undefined;
  }
  if (raw === null) {
    if (field.required) failField(field, 'es obligatorio.');
    return null;
  }

  switch (field.type) {
    case 'text': {
      if (typeof raw !== 'string') failField(field, 'debe ser texto.');
      const value = raw.trim();
      if (value.length > 500) failField(field, 'máximo 500 caracteres.');
      if (field.required && !value) failField(field, 'es obligatorio.');
      return value;
    }
    case 'longtext': {
      if (typeof raw !== 'string') failField(field, 'debe ser texto.');
      const value = raw.trim();
      if (value.length > 20_000) failField(field, 'máximo 20 000 caracteres.');
      return value;
    }
    case 'email': {
      if (typeof raw !== 'string') failField(field, 'debe ser un email.');
      const value = raw.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) || value.length > 200) {
        failField(field, 'no es un email válido.');
      }
      return value;
    }
    case 'phone': {
      if (typeof raw !== 'string') failField(field, 'debe ser un teléfono.');
      const value = raw.trim().replace(/[^\d+]/g, '');
      if (value.length < 5 || value.length > 20) failField(field, 'no es un teléfono válido.');
      return value;
    }
    case 'url': {
      if (typeof raw !== 'string') failField(field, 'debe ser una URL.');
      let parsed: URL;
      try {
        parsed = new URL(raw.trim());
      } catch {
        failField(field, 'no es una URL válida.');
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        failField(field, 'solo admite http/https.');
      }
      if (parsed.href.length > 500) failField(field, 'máximo 500 caracteres.');
      return parsed.href;
    }
    case 'number': {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 1e12) {
        failField(field, 'debe ser un número finito.');
      }
      return raw;
    }
    case 'currency': {
      if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > 1e12) {
        failField(field, 'debe ser un importe numérico.');
      }
      return Math.round(raw * 100) / 100;
    }
    case 'boolean': {
      if (typeof raw !== 'boolean') failField(field, 'debe ser true o false.');
      return raw;
    }
    case 'date': {
      if (typeof raw !== 'string') failField(field, 'debe ser una fecha YYYY-MM-DD.');
      const value = raw.trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) failField(field, 'usa el formato YYYY-MM-DD.');
      const parsed = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
        failField(field, 'no es una fecha válida.');
      }
      return value;
    }
    case 'datetime': {
      if (typeof raw !== 'string') failField(field, 'debe ser una fecha y hora ISO.');
      const parsed = new Date(raw.trim());
      if (Number.isNaN(parsed.getTime())) failField(field, 'no es una fecha/hora válida.');
      return parsed.toISOString();
    }
    case 'select': {
      if (typeof raw !== 'string') failField(field, 'debe ser una opción.');
      const option = field.options?.find((entry) => entry.key === raw);
      if (!option) failField(field, `la opción "${raw}" no existe.`);
      return raw;
    }
    case 'multiselect': {
      if (!Array.isArray(raw)) failField(field, 'debe ser una lista de opciones.');
      const values = Array.from(
        new Set(raw.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)),
      );
      if (values.length > 10) failField(field, 'máximo 10 opciones.');
      for (const value of values) {
        if (!field.options?.some((entry) => entry.key === value)) {
          failField(field, `la opción "${value}" no existe.`);
        }
      }
      return values;
    }
    case 'relation': {
      const isMany = field.relation?.cardinality === 'many';
      const values = isMany
        ? Array.isArray(raw)
          ? raw.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
          : failField(field, 'debe ser una lista de registros.')
        : typeof raw === 'string' && raw.trim()
          ? [raw.trim()]
          : failField(field, 'debe ser un registro.');
      if (values.length > 50) failField(field, 'máximo 50 relaciones.');
      return isMany ? Array.from(new Set(values)) : values[0];
    }
    case 'user': {
      if (typeof raw !== 'string') failField(field, 'debe ser un usuario.');
      const value = raw.trim();
      if (!value || value.length > 120) failField(field, 'no es un usuario válido.');
      return value;
    }
    default:
      failField(field, 'tipo no soportado.');
  }
}

export function normalizeRecordValues(
  collection: Pick<CollectionLike, 'fields'>,
  input: unknown,
  options: { partial?: boolean } = {},
): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    dataError('DATA_VALIDATION', 'Los valores deben ser un objeto.');
  }
  const raw = input as Record<string, unknown>;
  const byKey = new Map(collection.fields.map((field) => [field.key, field]));
  for (const key of Object.keys(raw)) {
    if (!byKey.has(key)) dataError('DATA_VALIDATION', `El campo "${key}" no existe en esta colección.`);
  }
  const values: Record<string, unknown> = {};
  for (const field of collection.fields) {
    const has = Object.prototype.hasOwnProperty.call(raw, field.key);
    let candidate: unknown;
    if (has) {
      candidate = raw[field.key];
    } else if (!options.partial && field.defaultValue !== undefined) {
      candidate = field.defaultValue;
    } else {
      if (!options.partial && field.required) failField(field, 'es obligatorio.');
      continue;
    }
    const normalized = normalizeValue(field, candidate, options);
    if (normalized !== undefined) values[field.key] = normalized;
  }
  const bytes = JSON.stringify(values).length;
  if (bytes > MAX_VALUES_BYTES) {
    dataError('DATA_VALIDATION', `El registro ocupa ${bytes} bytes; máximo ${MAX_VALUES_BYTES}.`);
  }
  return values;
}

export async function validateRelationValues(
  ctx: MutationCtx,
  collection: Pick<CollectionLike, 'fields'>,
  values: Record<string, unknown>,
): Promise<void> {
  for (const field of collection.fields) {
    if (field.type !== 'relation' || !field.relation?.targetCollectionId) continue;
    if (!Object.prototype.hasOwnProperty.call(values, field.key)) continue;
    const raw = values[field.key];
    if (raw === null || raw === undefined) continue;
    const ids = Array.isArray(raw) ? raw : [raw];
    for (const id of ids) {
      if (typeof id !== 'string') dataError('DATA_VALIDATION', `La relación "${field.key}" no es válida.`);
      const target = await ctx.db.get(id as Id<'dataRecords'>);
      if (!target || target.collectionId !== field.relation.targetCollectionId) {
        dataError('DATA_VALIDATION', `La relación "${field.key}" apunta a un registro inexistente.`);
      }
      if (target.status !== 'active') {
        dataError('DATA_VALIDATION', `La relación "${field.key}" apunta a un registro archivado.`);
      }
    }
  }
}

export function computeDedupKey(
  collection: Pick<CollectionLike, 'dedup'>,
  values: Record<string, unknown>,
): string | undefined {
  if (!collection.dedup?.fields.length) return undefined;
  const parts: string[] = [];
  for (const key of collection.dedup.fields) {
    const value = values[key];
    if (value === null || value === undefined || value === '') return undefined;
    const canonical = Array.isArray(value)
      ? [...value].map((entry) => String(entry)).sort().join(',')
      : String(value);
    parts.push(`${key}=${encodeURIComponent(canonical)}`);
  }
  if (!parts.length) return undefined;
  const joined = parts.join('|');
  if (joined.length <= 256) return joined;
  return `h:${hashString(joined)}:${joined.length}`;
}

export function buildIndexRows(args: {
  organizationId: Id<'organizations'>;
  collection: Pick<CollectionLike, '_id' | 'fields'>;
  recordId: Id<'dataRecords'>;
  values: Record<string, unknown>;
  source: RecordSource;
  createdAt: string;
}) {
  const rows: Array<{
    organizationId: Id<'organizations'>;
    collectionId: Id<'dataCollections'>;
    fieldKey: string;
    recordId: Id<'dataRecords'>;
    textValue?: string;
    numberValue?: number;
    dateValue?: number;
    recordCreatedAt: string;
  }> = [];
  const base = {
    organizationId: args.organizationId,
    collectionId: args.collection._id,
    recordId: args.recordId,
    recordCreatedAt: args.createdAt,
  };

  for (const field of args.collection.fields) {
    if (!field.indexed) continue;
    const value = args.values[field.key];
    if (value === null || value === undefined) continue;
    const kind = fieldKind(field.type);
    const entries = Array.isArray(value) ? value : [value];
    for (const entry of entries) {
      if (entry === null || entry === undefined) continue;
      if (kind === 'number') {
        rows.push({ ...base, fieldKey: field.key, numberValue: Number(entry) });
      } else if (kind === 'date') {
        const raw = String(entry);
        const ms = Date.parse(field.type === 'date' ? `${raw}T00:00:00.000Z` : raw);
        if (Number.isFinite(ms)) rows.push({ ...base, fieldKey: field.key, dateValue: ms });
      } else {
        const text =
          typeof entry === 'boolean' ? (entry ? 'true' : 'false') : String(entry).toLowerCase().slice(0, 500);
        if (text) rows.push({ ...base, fieldKey: field.key, textValue: text });
      }
    }
  }

  const createdAtMs = Date.parse(args.createdAt);
  if (Number.isFinite(createdAtMs)) {
    rows.push({ ...base, fieldKey: '$createdAt', dateValue: createdAtMs });
    rows.push({
      ...base,
      fieldKey: '$source',
      textValue: sourceKeyFor(args.source),
      dateValue: createdAtMs,
    });
  }
  return rows;
}

export function displayValueFor(collection: Pick<CollectionLike, 'displayField' | 'fields'>, values: Record<string, unknown>): string {
  const direct = values[collection.displayField];
  if (direct !== null && direct !== undefined && String(direct).trim()) return String(direct).slice(0, 160);
  for (const field of collection.fields) {
    const value = values[field.key];
    if (value !== null && value !== undefined && String(value).trim()) return String(value).slice(0, 160);
  }
  return '(sin título)';
}

export function assertDataCollectionInput(input: {
  key: unknown;
  name: unknown;
  description?: unknown;
  retentionDays?: unknown;
}): { key: string; name: string; description?: string; retentionDays?: number } {
  const key = typeof input.key === 'string' ? input.key.trim() : '';
  if (!isDataKey(key)) {
    dataError(
      'DATA_VALIDATION',
      'La key de la colección debe empezar por letra y usar minúsculas, números o guion bajo (2–40 caracteres).',
    );
  }
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 80) : '';
  if (!name) dataError('DATA_VALIDATION', 'La colección necesita un nombre.');
  const description =
    typeof input.description === 'string' && input.description.trim()
      ? input.description.trim().slice(0, 500)
      : undefined;
  let retentionDays: number | undefined;
  if (input.retentionDays !== undefined && input.retentionDays !== null) {
    const value = Number(input.retentionDays);
    if (!Number.isInteger(value) || value < 1 || value > 3650) {
      dataError('DATA_VALIDATION', 'La retención debe ser un entero entre 1 y 3650 días.');
    }
    retentionDays = value;
  }
  return { key, name, ...(description ? { description } : {}), ...(retentionDays ? { retentionDays } : {}) };
}

export function parseFilters(input: unknown, collection: Pick<CollectionLike, 'fields'>): DataFilter[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) dataError('DATA_VALIDATION', 'Los filtros deben ser una lista.');
  if (input.length > 4) dataError('DATA_VALIDATION', 'Máximo 4 filtros por consulta.');
  const byKey = new Map(collection.fields.map((field) => [field.key, field]));
  return input.map((entry) => {
    if (!entry || typeof entry !== 'object') dataError('DATA_VALIDATION', 'Filtro inválido.');
    const raw = entry as Record<string, unknown>;
    const field = typeof raw.field === 'string' ? raw.field.trim() : '';
    if (!field) dataError('DATA_VALIDATION', 'El filtro necesita un campo.');
    if (field !== '$createdAt' && field !== '$source') {
      const def = byKey.get(field);
      if (!def) dataError('DATA_FIELD_UNKNOWN', `El campo "${field}" no existe.`);
      if (!def.indexed) dataError('DATA_FIELD_NOT_INDEXED', `El campo "${field}" no está indexado; no se puede filtrar.`);
    }
    const op = raw.op;
    const allowed = ['eq', 'in', 'prefix', 'gte', 'lte', 'gt', 'lt'];
    if (typeof op !== 'string' || !allowed.includes(op)) {
      dataError('DATA_VALIDATION', `Operador de filtro no soportado en "${field}".`);
    }
    return { field, op: op as DataFilter['op'], value: raw.value };
  });
}

export function assertRetentionDays(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > 3650) {
    dataError('DATA_VALIDATION', 'La retención debe ser un entero entre 1 y 3650 días.');
  }
  return number;
}

export function isCollectionLike(value: unknown): value is CollectionLike {
  return Boolean(value && typeof value === 'object' && 'fields' in (value as object));
}

export type DataCollectionInput = Pick<DataCollection, 'key' | 'name' | 'description' | 'fields' | 'dedup' | 'displayField' | 'retentionDays' | 'template' | 'agentAccess'>;

export function numericField(collection: CollectionLike, fieldKey: string): StoredField {
  const field = collection.fields.find((entry) => entry.key === fieldKey);
  if (!field) dataError('DATA_FIELD_UNKNOWN', `El campo "${fieldKey}" no existe.`);
  if (!isNumericType(field.type)) dataError('DATA_VALIDATION', `El campo "${fieldKey}" no es numérico.`);
  if (!field.indexed) dataError('DATA_FIELD_NOT_INDEXED', `El campo "${fieldKey}" no está indexado.`);
  return field;
}

export { isNumericType, isTextIndexedType, isDateType };

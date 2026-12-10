/**
 * JSON Schema mínimo para function calling nativo.
 *
 * El catálogo (`toolCatalog.ts`) sigue siendo la fuente única. Este módulo
 * deriva un schema exacto para las tools que lo necesitan y uno permisivo para
 * el resto, de modo que el proveedor vea tipos/required reales sin duplicar
 * definiciones.
 */
import {
  BLUEPRINT_SECTION_KEYS,
  BLUEPRINT_SOURCE_KINDS,
} from '../../../convex/lib/blueprint.ts';
import type { AgentToolDef } from './toolCatalog.ts';

export type JsonSchema = Record<string, unknown>;

export type ToolArgValidation =
  | { ok: true }
  | { ok: false; path: string; expected: string; received: string; hint?: string };

const strictObject = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});

const string = (description?: string): JsonSchema => ({
  type: 'string',
  ...(description ? { description } : {}),
});

/** Schemas exactos para las tools con argumentos anidados relevantes. */
function specialSchema(name: string): JsonSchema | null {
  if (name === 'save_company_blueprint') {
    return strictObject(
      {
        sections: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          description:
            'Secciones a guardar como researched/hypothesis. Cada una requiere key, values[] y sources[].',
          items: strictObject(
            {
              key: { type: 'string', enum: [...BLUEPRINT_SECTION_KEYS] },
              values: { type: 'array', minItems: 1, items: string() },
              status: { type: 'string', enum: ['researched', 'hypothesis'] },
              sources: {
                type: 'array',
                minItems: 1,
                items: strictObject(
                  {
                    kind: { type: 'string', enum: [...BLUEPRINT_SOURCE_KINDS] },
                    label: string(),
                    url: string(),
                    tool: string(),
                    activityId: string(),
                    runId: string(),
                    at: string(),
                  },
                  ['kind', 'label'],
                ),
              },
              notes: string(),
            },
            ['key', 'values', 'status', 'sources'],
          ),
        },
        summary: string(),
      },
      ['sections'],
    );
  }

  if (name === 'propose_mission') {
    return strictObject(
      {
        title: string('Título corto de la misión.'),
        objective: string('Objetivo verificable y acotado.'),
        successCriteria: { type: 'array', minItems: 1, maxItems: 20, items: string() },
        authorizations: { type: 'array', maxItems: 20, items: string() },
        restrictions: { type: 'array', maxItems: 20, items: string() },
        authorizedBudgetTokens: { type: 'number', minimum: 4_000, maximum: 4_000_000 },
        planId: string('Plan relacionado (opcional).'),
        objectiveId: string('Objetivo relacionado (opcional).'),
      },
      ['title', 'objective', 'successCriteria', 'authorizations', 'restrictions', 'authorizedBudgetTokens'],
    );
  }

  if (name === 'load_tools') {
    return strictObject(
      {
        tools: {
          type: 'array',
          minItems: 1,
          maxItems: 12,
          items: string(),
          description: 'Nombres exactos de tools del catálogo que necesitas cargar.',
        },
        reason: string(),
      },
      ['tools'],
    );
  }

  if (name === 'data_query_records' || name === 'data_aggregate') {
    return {
      type: 'object',
      properties: {
        collection: string(),
        ...(name === 'data_query_records'
          ? {
              filters: { type: 'array', items: { type: 'object', additionalProperties: true } },
              limit: { type: 'number' },
              offset: { type: 'number' },
              recordId: string(),
            }
          : {
              op: { type: 'string', enum: ['count', 'sum', 'avg', 'min', 'max'] },
              fieldKey: string(),
              filters: { type: 'array', items: { type: 'object', additionalProperties: true } },
              groupBy: string(),
            }),
      },
      required: name === 'data_query_records' ? ['collection'] : ['collection', 'op'],
      additionalProperties: false,
    };
  }

  if (name === 'data_upsert_record' || name === 'data_update_record') {
    return {
      type: 'object',
      properties: {
        collection: string(),
        recordId: string(),
        values: { type: 'object', additionalProperties: true },
        mode: { type: 'string', enum: ['create', 'upsert'] },
        expectedVersion: { type: 'number' },
        sourceActivityId: string(),
        sourceTaskId: string(),
      },
      required: name === 'data_upsert_record' ? ['collection', 'values'] : ['recordId', 'values'],
      additionalProperties: false,
    };
  }

  if (name === 'data_create_collection') {
    return {
      type: 'object',
      properties: {
        key: string(),
        name: string(),
        description: string(),
        fields: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: true } },
        dedupFields: { type: 'array', items: string() },
        dedupMode: { type: 'string', enum: ['block', 'warn', 'merge'] },
        retentionDays: { type: 'number' },
        rationale: string(),
      },
      required: ['key', 'name', 'fields'],
      additionalProperties: false,
    };
  }

  return null;
}

/** Schema derivado del catálogo para tools sin schema especial. */
export function toolInputSchema(def: AgentToolDef): JsonSchema {
  const special = specialSchema(def.name);
  if (special) return special;
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const arg of def.args) {
    properties[arg.name] =
      arg.type === 'object'
        ? { type: 'object', additionalProperties: true, ...(arg.description ? { description: arg.description } : {}) }
        : arg.type === 'array'
          ? { type: 'array', items: arg.itemType ? { type: arg.itemType } : {}, ...(arg.description ? { description: arg.description } : {}) }
          : { type: arg.type, ...(arg.description ? { description: arg.description } : {}) };
    if (arg.required) required.push(arg.name);
  }
  if (def.name === 'update_task') {
    const { updates: _, ...single } = properties;
    properties.updates = { type: 'array', minItems: 1, maxItems: 8, description: 'Actualizaciones independientes de tareas existentes.', items: strictObject(single, ['taskId']) };
  }
  return {
    type: 'object',
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}

export function nativeToolDefinition(def: AgentToolDef) {
  return {
    type: 'function' as const,
    function: {
      name: def.name,
      description: def.description,
      parameters: toolInputSchema(def),
    },
  };
}

function receivedType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** Validación mínima de JSON Schema (object/array/string/number/boolean/enum). */
export function validateJsonSchema(
  value: unknown,
  schema: JsonSchema,
  path = '$',
): ToolArgValidation {
  const type = schema.type;
  if (type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, path, expected: 'object', received: receivedType(value) };
    }
    const record = value as Record<string, unknown>;
    const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in record) || record[key] === undefined) {
        return {
          ok: false,
          path: `${path}.${key}`,
          expected: 'required',
          received: 'missing',
          hint: `Falta el campo obligatorio "${key}".`,
        };
      }
    }
    for (const [key, child] of Object.entries(properties)) {
      if (!(key in record) || record[key] === undefined) continue;
      const result = validateJsonSchema(record[key], child, `${path}.${key}`);
      if (!result.ok) return result;
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) {
          return {
            ok: false,
            path: `${path}.${key}`,
            expected: 'known field',
            received: 'unknown field',
            hint: `El campo "${key}" no existe en el esquema de esta tool.`,
          };
        }
      }
    }
    return { ok: true };
  }
  if (type === 'array') {
    if (!Array.isArray(value)) {
      return { ok: false, path, expected: 'array', received: receivedType(value) };
    }
    const minItems = typeof schema.minItems === 'number' ? schema.minItems : 0;
    if (value.length < minItems) {
      return { ok: false, path, expected: `array de al menos ${minItems}`, received: `array de ${value.length}` };
    }
    const maxItems = typeof schema.maxItems === 'number' ? schema.maxItems : Number.POSITIVE_INFINITY;
    if (value.length > maxItems) {
      return { ok: false, path, expected: `array de máximo ${maxItems}`, received: `array de ${value.length}` };
    }
    const items = schema.items as JsonSchema | undefined;
    if (items) {
      for (let index = 0; index < value.length; index += 1) {
        const result = validateJsonSchema(value[index], items, `${path}[${index}]`);
        if (!result.ok) return result;
      }
    }
    return { ok: true };
  }
  if (type === 'string') {
    if (typeof value !== 'string') {
      return { ok: false, path, expected: 'string', received: receivedType(value) };
    }
    const values = schema.enum as unknown[] | undefined;
    if (values && !values.includes(value)) {
      return {
        ok: false,
        path,
        expected: values.map(String).join(' | '),
        received: JSON.stringify(value),
        hint: 'Usa uno de los valores exactos del enum.',
      };
    }
    return { ok: true };
  }
  if (type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return { ok: false, path, expected: 'number', received: receivedType(value) };
    }
    return { ok: true };
  }
  if (type === 'boolean') {
    if (typeof value !== 'boolean') {
      return { ok: false, path, expected: 'boolean', received: receivedType(value) };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function validateToolArgs(def: AgentToolDef, args: unknown): ToolArgValidation {
  const validation = validateJsonSchema(args, toolInputSchema(def), 'arguments');
  if (!validation.ok || def.name !== 'update_task') return validation;
  const input = args as Record<string, unknown>;
  const batch = Array.isArray(input.updates);
  if (batch ? Object.keys(input).some((key) => key !== 'updates') : typeof input.taskId !== 'string' || !input.taskId.trim()) {
    return { ok: false, path: 'arguments', expected: 'taskId o updates (sin mezclar)', received: 'forma inválida' };
  }
  return validation;
}

export function toolValidationMessage(def: AgentToolDef, result: Exclude<ToolArgValidation, { ok: true }>): string {
  const hint = result.hint ? ` ${result.hint}` : '';
  return `Argumentos inválidos para ${def.name}: ${result.path}; esperado ${result.expected}, recibido ${result.received}.${hint}`;
}

/**
 * Generative UI · contrato y validación (v1).
 *
 * Los agentes emiten un bloque ```ui con un documento JSON. El servidor valida
 * con Zod ANTES de ejecutar o persistir; el cliente valida otra vez antes de
 * renderizar. Nada de HTML/JS generado por el modelo: solo un `type` del
 * catálogo cerrado y props con forma conocida.
 *
 * Este módulo es PURO (solo zod): lo comparten route handlers, tests y cliente.
 */
import { z } from 'zod';

export const GENUI_VERSION = 1 as const;
export const GENUI_MAX_BLOCKS = 6;
export const GENUI_MAX_BYTES = 8 * 1024;
export const GENUI_MAX_ROWS = 50;
export const GENUI_MAX_COLUMNS = 8;
export const GENUI_MAX_POINTS = 60;

export const GENUI_TONES = ['neutral', 'info', 'success', 'warning', 'danger', 'muted'] as const;
export const genUiToneSchema = z.enum(GENUI_TONES);

const blockIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, 'El id debe ser corto: minúsculas, números, - o _.');

const shortTextSchema = z.string().trim().min(1).max(160);
const bodyTextSchema = z.string().max(2_000);

const sourceSchema = z.object({
  label: z.string().trim().min(1).max(160),
});

const blockBase = {
  id: blockIdSchema,
  sources: z.array(sourceSchema).max(4).optional(),
};

export const infoCardPropsSchema = z.object({
  title: shortTextSchema,
  subtitle: bodyTextSchema.optional(),
  fields: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        value: z.string().max(500),
        status: z.string().trim().max(40).optional(),
      })
    )
    .min(1)
    .max(12),
  footer: bodyTextSchema.optional(),
});

export const infoCardBlockSchema = z.object({
  ...blockBase,
  type: z.literal('info_card'),
  props: infoCardPropsSchema,
});

export const metricGridPropsSchema = z.object({
  title: shortTextSchema.optional(),
  columns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        value: z.union([z.number().finite(), z.string().max(40)]),
        unit: z.string().trim().max(12).optional(),
        delta: z.string().trim().max(24).optional(),
        tone: genUiToneSchema.optional(),
        hint: z.string().max(160).optional(),
      })
    )
    .min(1)
    .max(12),
});

export const metricGridBlockSchema = z.object({
  ...blockBase,
  type: z.literal('metric_grid'),
  props: metricGridPropsSchema,
});

const columnKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{0,31}$/, 'La clave de columna debe empezar por letra minúscula.');

export const tablePropsSchema = z
  .object({
    title: shortTextSchema.optional(),
    columns: z
      .array(
        z.object({
          key: columnKeySchema,
          label: z.string().trim().min(1).max(80),
          align: z.enum(['left', 'center', 'right']).optional(),
          format: z.enum(['text', 'number', 'status']).optional(),
        })
      )
      .min(1)
      .max(GENUI_MAX_COLUMNS),
    rows: z
      .array(z.record(z.union([z.string().max(400), z.number().finite(), z.null()])))
      .max(GENUI_MAX_ROWS),
    caption: bodyTextSchema.optional(),
  })
  .superRefine((value, ctx) => {
    const keys = new Set<string>();
    value.columns.forEach((column, index) => {
      if (keys.has(column.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['columns', index, 'key'],
          message: `La columna "${column.key}" está repetida.`,
        });
      }
      keys.add(column.key);
    });
    value.rows.forEach((row, index) => {
      for (const key of Object.keys(row)) {
        if (!keys.has(key)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['rows', index],
            message: `La fila ${index + 1} usa una columna desconocida: "${key}".`,
          });
        }
      }
    });
  });

export const tableBlockSchema = z.object({
  ...blockBase,
  type: z.literal('table'),
  props: tablePropsSchema,
});

const chartSeriesSchema = z.object({
  label: z.string().trim().max(60).optional(),
  values: z.array(z.number().finite()).min(1).max(GENUI_MAX_POINTS),
  tone: genUiToneSchema.optional(),
});

const lineOrBarsPropsSchema = z.object({
  title: shortTextSchema.optional(),
  kind: z.enum(['line', 'bars']),
  labels: z.array(z.string().max(24)).min(1).max(GENUI_MAX_POINTS),
  series: z.array(chartSeriesSchema).min(1).max(2),
});

const progressPropsSchema = z.object({
  title: shortTextSchema.optional(),
  kind: z.literal('progress'),
  label: z.string().trim().max(80).optional(),
  value: z.number().finite().min(0).max(100),
  tone: genUiToneSchema.optional(),
});

export const chartPropsSchema = z.union([lineOrBarsPropsSchema, progressPropsSchema]);

export const chartBlockSchema = z.object({
  ...blockBase,
  type: z.literal('chart'),
  props: chartPropsSchema,
});

const stepStatusSchema = z.enum(['pending', 'active', 'done', 'blocked']);

export const stepsPropsSchema = z.object({
  title: shortTextSchema.optional(),
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(160),
        detail: bodyTextSchema.optional(),
        status: stepStatusSchema.optional(),
      })
    )
    .min(1)
    .max(10),
});

export const stepsBlockSchema = z.object({
  ...blockBase,
  type: z.literal('steps'),
  props: stepsPropsSchema,
});

/**
 * Selección de equipo: la tarjeta NO ejecuta nada por sí sola.
 * El usuario selecciona y confirma; el cliente llama al mismo endpoint de Team.
 */
export const TEAM_HARNESS_KEYS = ['support', 'b2b', 'prospecting', 'marketing', 'research'] as const;
export const teamHarnessKeySchema = z.enum(TEAM_HARNESS_KEYS);

export const teamPickerPropsSchema = z.object({
  title: shortTextSchema,
  subtitle: bodyTextSchema.optional(),
  options: z
    .array(
      z.object({
        key: teamHarnessKeySchema,
        name: shortTextSchema,
        reason: z.string().trim().max(300).optional(),
        recommended: z.boolean().optional(),
      })
    )
    .min(1)
    .max(TEAM_HARNESS_KEYS.length),
});

export const teamPickerBlockSchema = z.object({
  ...blockBase,
  type: z.literal('team_picker'),
  props: teamPickerPropsSchema,
});

/**
 * Aprobación: SOLO la genera el servidor a partir de una propuesta real
 * (`agentToolProposals`). El modelo no la puede emitir: el catálogo que ve
 * excluye este tipo.
 */
export const approvalPropsSchema = z.object({
  proposalId: z.string().trim().min(1).max(80),
  tool: z.string().trim().min(1).max(80),
  title: shortTextSchema,
  summary: z.string().max(2_000),
  expiresAt: z.number().int().positive().optional(),
  destructive: z.boolean().optional(),
  /** C2 — misión: el operador puede revisar/editar el tope antes de aprobar. */
  missionBudget: z.number().int().min(4_000).max(4_000_000).optional(),
  missionObjective: z.string().max(2_000).optional(),
  missionCriteria: z.array(z.string().max(500)).max(20).optional(),
});

export const approvalBlockSchema = z.object({
  ...blockBase,
  type: z.literal('approval'),
  props: approvalPropsSchema,
});

/** Catálogo que el modelo puede emitir (sin `approval`). */
export const genUiModelBlockSchema = z.discriminatedUnion('type', [
  infoCardBlockSchema,
  metricGridBlockSchema,
  tableBlockSchema,
  chartBlockSchema,
  stepsBlockSchema,
  teamPickerBlockSchema,
]);

/** Documento completo que el cliente puede renderizar (con `approval`). */
export const genUiBlockSchema = z.discriminatedUnion('type', [
  infoCardBlockSchema,
  metricGridBlockSchema,
  tableBlockSchema,
  chartBlockSchema,
  stepsBlockSchema,
  teamPickerBlockSchema,
  approvalBlockSchema,
]);

export const genUiDocumentSchema = z
  .object({
    v: z.literal(GENUI_VERSION),
    blocks: z.array(genUiBlockSchema).min(1).max(GENUI_MAX_BLOCKS),
  })
  .superRefine((document, ctx) => {
    const ids = new Set<string>();
    document.blocks.forEach((block, index) => {
      if (ids.has(block.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['blocks', index, 'id'],
          message: `El id de bloque "${block.id}" está repetido.`,
        });
      }
      ids.add(block.id);
    });
  });

export type GenUiTone = z.infer<typeof genUiToneSchema>;
export type GenUiDocument = z.infer<typeof genUiDocumentSchema>;
export type GenUiBlock = z.infer<typeof genUiBlockSchema>;
export type GenUiModelBlock = z.infer<typeof genUiModelBlockSchema>;
export type InfoCardBlock = z.infer<typeof infoCardBlockSchema>;
export type MetricGridBlock = z.infer<typeof metricGridBlockSchema>;
export type TableBlock = z.infer<typeof tableBlockSchema>;
export type ChartBlock = z.infer<typeof chartBlockSchema>;
export type StepsBlock = z.infer<typeof stepsBlockSchema>;
export type TeamPickerBlock = z.infer<typeof teamPickerBlockSchema>;
export type ApprovalBlock = z.infer<typeof approvalBlockSchema>;

export const GENUI_MODEL_BLOCK_TYPES = [
  'info_card',
  'metric_grid',
  'table',
  'chart',
  'steps',
  'team_picker',
] as const satisfies ReadonlyArray<GenUiModelBlock['type']>;

export function genUiByteLength(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 6)
    .map((issue) => `${issue.path.length ? issue.path.join('.') : 'documento'}: ${issue.message}`)
    .join(' · ');
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function parseModelGenUiBlock(value: unknown): ParseResult<GenUiModelBlock> {
  const result = genUiModelBlockSchema.safeParse(value);
  if (!result.success) return { ok: false, error: formatIssues(result.error) };
  return { ok: true, value: result.data };
}

/** Validación de documento completo (lo que persiste el servidor y lo que lee el cliente). */
export function parseGenUiDocument(value: unknown): ParseResult<GenUiDocument> {
  const result = genUiDocumentSchema.safeParse(value);
  if (!result.success) return { ok: false, error: formatIssues(result.error) };
  const bytes = genUiByteLength(result.data);
  if (bytes > GENUI_MAX_BYTES) {
    return { ok: false, error: `El documento ocupa ${bytes} bytes (máximo ${GENUI_MAX_BYTES}).` };
  }
  return { ok: true, value: result.data };
}

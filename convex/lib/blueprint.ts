/**
 * Company Blueprint: catálogo y reglas puras (I03).
 *
 * Una sola entidad por workspace. Cada sección declara su estado de conocimiento
 * y sus fuentes; el agente solo puede escribir `researched` o `hypothesis`, el
 * usuario es el único que puede `confirmed`. `unknown` es un estado explícito,
 * nunca un hueco silencioso.
 *
 * Sin imports de Convex/React/Node para poder usarse en Convex, Next y tests.
 */

export const BLUEPRINT_SECTION_KEYS = [
  'identity',
  'website',
  'products_services',
  'value_proposition',
  'ideal_customer',
  'business_model',
  'channels',
  'resources_constraints',
] as const;

export type BlueprintSectionKey = (typeof BLUEPRINT_SECTION_KEYS)[number];

export const KNOWLEDGE_STATUSES = ['confirmed', 'researched', 'hypothesis', 'unknown'] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

export const BLUEPRINT_SOURCE_KINDS = ['user', 'url', 'tool', 'activity', 'inference'] as const;
export type BlueprintSourceKind = (typeof BLUEPRINT_SOURCE_KINDS)[number];

export type BlueprintSource = {
  kind: BlueprintSourceKind;
  label: string;
  url?: string;
  tool?: string;
  activityId?: string;
  runId?: string;
  at: string;
};

export type BlueprintSection = {
  key: BlueprintSectionKey;
  values: string[];
  status: KnowledgeStatus;
  sources: BlueprintSource[];
  notes?: string;
  updatedAt: string;
  updatedBy: string;
};

export type WorkspaceBlueprint = {
  id?: string;
  name?: string;
  isDefault?: boolean;
  organizationId: string;
  version: number;
  sections: BlueprintSection[];
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
};

export type BlueprintSectionDef = {
  key: BlueprintSectionKey;
  label: string;
  short: string;
  description: string;
  placeholder: string;
  /** Prioridad al armar el contexto de un agente (menor = primero). */
  priority: number;
};

export const BLUEPRINT_SECTIONS: BlueprintSectionDef[] = [
  {
    key: 'identity',
    label: 'Identidad de la empresa',
    short: 'Identidad',
    description: 'Qué es la empresa, a qué se dedica y cómo se describe.',
    placeholder: 'Nombre, descripción breve, misión…',
    priority: 1,
  },
  {
    key: 'website',
    label: 'Sitio web',
    short: 'Sitio web',
    description: 'URL pública principal de la empresa.',
    placeholder: 'https://…',
    priority: 2,
  },
  {
    key: 'value_proposition',
    label: 'Propuesta de valor',
    short: 'Propuesta de valor',
    description: 'Qué problema resuelve y por qué es distinta.',
    placeholder: 'Problema, beneficio, diferenciación…',
    priority: 3,
  },
  {
    key: 'ideal_customer',
    label: 'Cliente ideal',
    short: 'Cliente ideal',
    description: 'A quién sirve, en qué mercado y con qué señales.',
    placeholder: 'Segmento, tamaño, rol, geografía…',
    priority: 4,
  },
  {
    key: 'products_services',
    label: 'Productos y servicios',
    short: 'Productos y servicios',
    description: 'Oferta concreta, formato y estado.',
    placeholder: 'Producto, servicio, precio o etapa…',
    priority: 5,
  },
  {
    key: 'business_model',
    label: 'Modelo de negocio',
    short: 'Modelo de negocio',
    description: 'Cómo genera ingresos y qué costes/estructura implica.',
    placeholder: 'Suscripción, servicios, comisión, margen…',
    priority: 6,
  },
  {
    key: 'channels',
    label: 'Canales de distribución',
    short: 'Canales',
    description: 'Dónde y cómo llega a sus clientes.',
    placeholder: 'Web, ventas directas, partners, comunidades…',
    priority: 7,
  },
  {
    key: 'resources_constraints',
    label: 'Recursos y restricciones',
    short: 'Recursos y restricciones',
    description: 'Equipo, presupuesto, tiempo, tecnología y límites.',
    placeholder: 'Equipo, presupuesto, tiempo, dependencias…',
    priority: 8,
  },
];

export const STATUS_LABELS: Record<KnowledgeStatus, string> = {
  confirmed: 'Confirmado',
  researched: 'Investigado',
  hypothesis: 'Hipótesis',
  unknown: 'Desconocido',
};

export function isBlueprintSectionKey(value: unknown): value is BlueprintSectionKey {
  return typeof value === 'string' && (BLUEPRINT_SECTION_KEYS as readonly string[]).includes(value);
}

export function isKnowledgeStatus(value: unknown): value is KnowledgeStatus {
  return typeof value === 'string' && (KNOWLEDGE_STATUSES as readonly string[]).includes(value);
}

export function isBlueprintSourceKind(value: unknown): value is BlueprintSourceKind {
  return typeof value === 'string' && (BLUEPRINT_SOURCE_KINDS as readonly string[]).includes(value);
}

export function getSectionDef(key: BlueprintSectionKey): BlueprintSectionDef {
  const def = BLUEPRINT_SECTIONS.find((section) => section.key === key);
  if (!def) throw new Error(`Sección de Blueprint desconocida: ${key}`);
  return def;
}

export function emptySections(now: string): BlueprintSection[] {
  return BLUEPRINT_SECTIONS.map((def) => ({
    key: def.key,
    values: [],
    status: 'unknown' as const,
    sources: [],
    updatedAt: now,
    updatedBy: 'system',
  }));
}

export function emptyBlueprint(organizationId: string, now: string): WorkspaceBlueprint {
  return {
    organizationId,
    version: 0,
    sections: emptySections(now),
    createdAt: now,
    updatedAt: now,
    updatedBy: 'system',
  };
}

/** Normaliza una lista de valores libres (trim, únicos, topes). */
export function normalizeValues(raw: unknown, max = 20): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  const out: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const value = entry.replace(/\s+/g, ' ').trim().slice(0, 2_000);
    if (!value || out.includes(value)) continue;
    out.push(value);
    if (out.length >= max) break;
  }
  return out;
}

const SAFE_REF = /^[A-Za-z0-9_.:-]{1,160}$/;

export function normalizeSource(raw: unknown, now: string): BlueprintSource | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const kind = isBlueprintSourceKind(record.kind) ? record.kind : 'inference';
  const label = typeof record.label === 'string' ? record.label.trim().slice(0, 300) : '';
  if (!label) return null;
  const url = typeof record.url === 'string' && /^https?:\/\//i.test(record.url.trim())
    ? record.url.trim().slice(0, 500)
    : undefined;
  const tool = typeof record.tool === 'string' && SAFE_REF.test(record.tool.trim())
    ? record.tool.trim()
    : undefined;
  const activityId = typeof record.activityId === 'string' && SAFE_REF.test(record.activityId.trim())
    ? record.activityId.trim()
    : undefined;
  const runId = typeof record.runId === 'string' && SAFE_REF.test(record.runId.trim())
    ? record.runId.trim()
    : undefined;
  return {
    kind,
    label,
    ...(url ? { url } : {}),
    ...(tool ? { tool } : {}),
    ...(activityId ? { activityId } : {}),
    ...(runId ? { runId } : {}),
    at: now,
  };
}

export function normalizeSources(raw: unknown, now: string, max = 8): BlueprintSource[] {
  const list = Array.isArray(raw) ? raw : [];
  const out: BlueprintSource[] = [];
  for (const entry of list) {
    const source = normalizeSource(entry, now);
    if (!source) continue;
    const duplicate = out.some(
      (existing) =>
        existing.kind === source.kind &&
        existing.label === source.label &&
        existing.url === source.url &&
        existing.tool === source.tool &&
        existing.activityId === source.activityId
    );
    if (!duplicate) out.push(source);
    if (out.length >= max) break;
  }
  return out;
}

export function validateSectionValues(status: KnowledgeStatus, values: string[]): string | null {
  if (status === 'unknown') return values.length === 0 ? null : 'Una sección desconocida no puede tener valores.';
  if (!values.length) return 'Una sección con información necesita al menos un valor.';
  return null;
}

export type AgentSectionInput = {
  key: BlueprintSectionKey;
  values: string[];
  status: 'researched' | 'hypothesis';
  sources: BlueprintSource[];
  notes?: string;
  updatedAt: string;
};

export function normalizeAgentSectionInput(
  raw: unknown,
  now: string
): { ok: true; section: AgentSectionInput } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Cada sección debe ser un objeto.' };
  }
  const record = raw as Record<string, unknown>;
  if (!isBlueprintSectionKey(record.key)) return { ok: false, error: 'Sección desconocida.' };
  if (record.status !== 'researched' && record.status !== 'hypothesis') {
    return { ok: false, error: 'El agente solo puede guardar researched o hypothesis.' };
  }
  const values = normalizeValues(record.values);
  if (!values.length) return { ok: false, error: 'La sección no tiene valores.' };
  const sources = normalizeSources(record.sources, now);
  if (!sources.length) return { ok: false, error: 'La sección necesita al menos una fuente.' };
  const notes = typeof record.notes === 'string' ? record.notes.trim().slice(0, 1_000) : undefined;
  return {
    ok: true,
    section: {
      key: record.key,
      values,
      status: record.status,
      sources,
      ...(notes ? { notes } : {}),
      updatedAt: now,
    },
  };
}

/** Mezcla una investigación del agente sin pisar valores ni fuentes previas. */
export function mergeAgentSection(
  current: BlueprintSection,
  incoming: AgentSectionInput,
  updatedBy: string
): BlueprintSection {
  const values = [...current.values];
  for (const value of incoming.values) if (!values.includes(value)) values.push(value);
  const sources = [...current.sources];
  for (const source of incoming.sources) {
    const duplicate = sources.some(
      (existing) =>
        existing.kind === source.kind &&
        existing.label === source.label &&
        existing.url === source.url &&
        existing.tool === source.tool &&
        existing.activityId === source.activityId
    );
    if (!duplicate) sources.push(source);
  }
  const status =
    current.status === 'researched' || incoming.status === 'researched' ? 'researched' : 'hypothesis';
  return {
    ...current,
    values,
    status,
    sources,
    ...(incoming.notes ? { notes: incoming.notes } : {}),
    updatedAt: incoming.updatedAt,
    updatedBy,
  };
}

export type BlueprintGaps = {
  missing: BlueprintSectionKey[];
  pendingReview: BlueprintSectionKey[];
  confirmed: BlueprintSectionKey[];
};

export function computeBlueprintGaps(sections: BlueprintSection[]): BlueprintGaps {
  const missing: BlueprintSectionKey[] = [];
  const pendingReview: BlueprintSectionKey[] = [];
  const confirmed: BlueprintSectionKey[] = [];
  for (const def of BLUEPRINT_SECTIONS) {
    const section = sections.find((entry) => entry.key === def.key);
    if (!section || section.status === 'unknown' || section.values.length === 0) {
      missing.push(def.key);
    } else if (section.status === 'confirmed') {
      confirmed.push(def.key);
    } else {
      pendingReview.push(def.key);
    }
  }
  return { missing, pendingReview, confirmed };
}

export function sectionLabel(key: BlueprintSectionKey): string {
  return getSectionDef(key).label;
}

export function mergeSources(
  existing: BlueprintSource[],
  incoming: BlueprintSource[],
  max = 12
): BlueprintSource[] {
  const out = [...existing];
  for (const source of incoming) {
    const duplicate = out.some(
      (current) =>
        current.kind === source.kind &&
        current.label === source.label &&
        current.url === source.url &&
        current.tool === source.tool &&
        current.activityId === source.activityId
    );
    if (!duplicate) out.push(source);
    if (out.length >= max) break;
  }
  return out;
}

export function upsertSection(sections: BlueprintSection[], next: BlueprintSection): BlueprintSection[] {
  return sections.map((section) => (section.key === next.key ? next : section));
}

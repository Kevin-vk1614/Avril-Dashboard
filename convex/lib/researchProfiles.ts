/**
 * Perfiles Custom de Research (SDD R3).
 *
 * Validación pura compartida por la mutación de Convex, la ruta HTTP y el
 * adaptador del worker. No recibe scope ni versión del cliente: la organización
 * sale del contexto autenticado y la versión la asigna el servidor.
 */
export const CUSTOM_PROFILE_LIMITS = {
  checksMin: 1,
  checksMax: 20,
  listMax: 20,
  itemMax: 500,
  idMax: 200,
  checkKeyMax: 64,
} as const;

/** Checks del perfil `custom` integrado que un Custom no puede pisar. */
export const RESERVED_CHECK_KEYS = ['alternatives', 'failure_modes', 'migration', 'evidence_gaps'] as const;

export type ResearchCheck = { key: string; description: string };

export type ResearchProfileDraft = {
  profileId: string;
  label: string;
  checks: ResearchCheck[];
  questions: string[];
  preferredSources: string[];
  criteria: string[];
  restrictions: string[];
  deliverables: string[];
};

const CHECK_KEY = /^[a-z][a-z0-9_]*$/;

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new Error(`${field}: texto requerido.`);
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${field}: no puede estar vacío.`);
  if (trimmed.length > max) throw new Error(`${field}: máximo ${max} caracteres.`);
  return trimmed;
}

function stringList(value: unknown, field: string, min: number, max: number): string[] {
  if (!Array.isArray(value)) throw new Error(`${field}: lista requerida.`);
  if (value.length < min) throw new Error(`${field}: mínimo ${min} elemento(s).`);
  if (value.length > max) throw new Error(`${field}: máximo ${max} elementos.`);
  return value.map((item, index) => text(item, `${field}[${index}]`, CUSTOM_PROFILE_LIMITS.itemMax));
}

function reservedKey(key: string): boolean {
  return (
    (RESERVED_CHECK_KEYS as readonly string[]).includes(key) ||
    Object.hasOwn(Object.prototype, key) ||
    key === 'prototype' ||
    key === '__proto__' ||
    key === 'constructor'
  );
}

/** Normaliza y valida un borrador de perfil Custom; lanza Error con causa concreta. */
export function normalizeProfileDraft(raw: unknown): ResearchProfileDraft {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Perfil custom: objeto requerido.');
  }
  const input = raw as Record<string, unknown>;
  const profileId = text(input.profileId, 'profileId', CUSTOM_PROFILE_LIMITS.idMax);
  const label = text(input.label, 'label', CUSTOM_PROFILE_LIMITS.idMax);

  if (!Array.isArray(input.checks)) throw new Error('checks: lista requerida.');
  if (input.checks.length < CUSTOM_PROFILE_LIMITS.checksMin) throw new Error('checks: mínimo 1 check.');
  if (input.checks.length > CUSTOM_PROFILE_LIMITS.checksMax) {
    throw new Error(`checks: máximo ${CUSTOM_PROFILE_LIMITS.checksMax}.`);
  }
  const checks: ResearchCheck[] = input.checks.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`checks[${index}]: objeto requerido.`);
    }
    const record = entry as Record<string, unknown>;
    const key = text(record.key, `checks[${index}].key`, CUSTOM_PROFILE_LIMITS.checkKeyMax);
    if (!CHECK_KEY.test(key)) throw new Error(`checks[${index}].key: minúsculas, números y guion bajo.`);
    if (reservedKey(key)) throw new Error(`checks[${index}].key: clave reservada (${key}).`);
    return {
      key,
      description: text(record.description, `checks[${index}].description`, CUSTOM_PROFILE_LIMITS.itemMax),
    };
  });
  if (new Set(checks.map((check) => check.key)).size !== checks.length) {
    throw new Error('checks: claves duplicadas.');
  }

  return {
    profileId,
    label,
    checks,
    questions: stringList(input.questions, 'questions', 1, CUSTOM_PROFILE_LIMITS.listMax),
    preferredSources: stringList(input.preferredSources, 'preferredSources', 0, CUSTOM_PROFILE_LIMITS.listMax),
    criteria: stringList(input.criteria, 'criteria', 1, CUSTOM_PROFILE_LIMITS.listMax),
    restrictions: stringList(input.restrictions, 'restrictions', 0, CUSTOM_PROFILE_LIMITS.listMax),
    deliverables: stringList(input.deliverables, 'deliverables', 1, CUSTOM_PROFILE_LIMITS.listMax),
  };
}

/** Perfiles integrados (pin del manifest v0.2). El `custom` requiere snapshot. */
export const BUILT_IN_RESEARCH_PROFILES = [
  { key: 'general', label: 'General' },
  { key: 'defi', label: 'DeFi' },
  { key: 'quantitative', label: 'Cuantitativa' },
  { key: 'scientific', label: 'Científica' },
  { key: 'market', label: 'Mercado' },
  { key: 'competitive', label: 'Competencia' },
  { key: 'business', label: 'Negocio' },
  { key: 'technology', label: 'Tecnología' },
  { key: 'custom', label: 'Custom (por organización)' },
] as const;

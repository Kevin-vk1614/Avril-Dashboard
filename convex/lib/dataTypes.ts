/**
 * Avril Data — contratos puros (sin runtime de Convex).
 *
 * Se importan desde el servidor (validación/escritura) y desde la UI
 * (formularios/plantillas). No deben importar `convex/values` ni código server-only.
 */

export const DATA_FIELD_TYPES = [
  'text',
  'longtext',
  'number',
  'currency',
  'boolean',
  'date',
  'datetime',
  'email',
  'phone',
  'url',
  'select',
  'multiselect',
  'relation',
  'user',
] as const;

export type DataFieldType = (typeof DATA_FIELD_TYPES)[number];

export type DataOption = { key: string; label: string };

export type DataRelation = {
  /** Key de la colección destino. Se resuelve a targetCollectionId al crear. */
  targetKey?: string;
  /** Id de la colección destino (guardado). */
  targetCollectionId?: string;
  cardinality: 'one' | 'many';
};

export type DataField = {
  key: string;
  label: string;
  type: DataFieldType;
  required: boolean;
  indexed: boolean;
  options?: DataOption[];
  relation?: DataRelation;
  currency?: string;
  defaultValue?: unknown;
  helpText?: string;
};

export type DataDedup = {
  fields: string[];
  mode: 'block' | 'warn' | 'merge';
};

export type DataCollection = {
  key: string;
  name: string;
  description?: string;
  fields: DataField[];
  dedup?: DataDedup;
  displayField?: string;
  retentionDays?: number;
  template?: string;
  agentAccess?: 'none' | 'read' | 'read_write';
};

export type DataFilter = {
  field: string;
  op: 'eq' | 'in' | 'prefix' | 'gte' | 'lte' | 'gt' | 'lt';
  value?: unknown;
};

export const DATA_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const DATA_FIELD_KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
export const MAX_FIELDS = 64;
export const MAX_INDEXED_FIELDS = 8;
export const MAX_VALUES_BYTES = 64 * 1024;
export const MAX_FILTERS = 4;
export const FILTER_SET_CAP = 3_000;
export const MAX_PAGE = 50;
export const MAX_OFFSET = 2_000;
export const AGG_SCAN_CAP = 10_000;
export const MAX_GROUPS = 50;

export const FIELD_TYPE_LABELS: Record<DataFieldType, string> = {
  text: 'Texto',
  longtext: 'Texto largo',
  number: 'Número',
  currency: 'Moneda',
  boolean: 'Sí/No',
  date: 'Fecha',
  datetime: 'Fecha y hora',
  email: 'Email',
  phone: 'Teléfono',
  url: 'URL',
  select: 'Selección',
  multiselect: 'Selección múltiple',
  relation: 'Relación',
  user: 'Usuario',
};

export function isDataFieldType(value: unknown): value is DataFieldType {
  return typeof value === 'string' && (DATA_FIELD_TYPES as readonly string[]).includes(value);
}

export function isNumericType(type: DataFieldType) {
  return type === 'number' || type === 'currency';
}

export function isDateType(type: DataFieldType) {
  return type === 'date' || type === 'datetime';
}

/** Tipos que se proyectan al índice de texto. */
export function isTextIndexedType(type: DataFieldType) {
  return (
    type === 'text' ||
    type === 'longtext' ||
    type === 'email' ||
    type === 'phone' ||
    type === 'url' ||
    type === 'select' ||
    type === 'multiselect' ||
    type === 'relation' ||
    type === 'user' ||
    type === 'boolean'
  );
}

export function slugifyDataKey(input: string): string {
  const base = String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return base || 'coleccion';
}

export function defaultDisplayField(fields: DataField[]): string {
  const preferred = fields.find((field) => field.type === 'text' && !field.key.startsWith('$'));
  if (preferred) return preferred.key;
  const fallback = fields.find((field) => isTextIndexedType(field.type));
  return fallback?.key ?? fields[0]?.key ?? '';
}

/** Plantillas iniciales. Las relaciones se resuelven por key al sembrar. */
export const DATA_TEMPLATES: Record<string, DataCollection> = {
  waitlist: {
    key: 'waitlist_signups',
    name: 'Waitlist',
    description: 'Personas interesadas en el lanzamiento. Dedup por email.',
    displayField: 'email',
    template: 'waitlist',
    agentAccess: 'read_write',
    retentionDays: 365,
    dedup: { fields: ['email'], mode: 'merge' },
    fields: [
      { key: 'email', label: 'Email', type: 'email', required: true, indexed: true },
      { key: 'name', label: 'Nombre', type: 'text', required: false, indexed: false },
      {
        key: 'source',
        label: 'Origen',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'landing', label: 'Landing' },
          { key: 'referral', label: 'Referido' },
          { key: 'evento', label: 'Evento' },
          { key: 'social', label: 'Social' },
        ],
      },
      { key: 'referral_code', label: 'Código de referido', type: 'text', required: false, indexed: false },
      {
        key: 'consent',
        label: 'Consentimiento',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'granted', label: 'Otorgado' },
          { key: 'revoked', label: 'Revocado' },
          { key: 'unknown', label: 'Desconocido' },
        ],
      },
      {
        key: 'status',
        label: 'Estado',
        type: 'select',
        required: false,
        indexed: true,
        options: [
          { key: 'pending', label: 'Pendiente' },
          { key: 'confirmed', label: 'Confirmado' },
          { key: 'rejected', label: 'Rechazado' },
        ],
        defaultValue: 'pending',
      },
      { key: 'signed_up_at', label: 'Fecha de alta', type: 'datetime', required: false, indexed: false },
    ],
  },

  companies: {
    key: 'companies',
    name: 'Empresas',
    description: 'Cuentas del CRM.',
    displayField: 'name',
    template: 'crm',
    agentAccess: 'read_write',
    dedup: { fields: ['domain'], mode: 'warn' },
    fields: [
      { key: 'name', label: 'Nombre', type: 'text', required: true, indexed: true },
      { key: 'domain', label: 'Dominio', type: 'text', required: false, indexed: true },
      {
        key: 'industry',
        label: 'Industria',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'saas', label: 'SaaS' },
          { key: 'servicios', label: 'Servicios' },
          { key: 'retail', label: 'Retail' },
          { key: 'salud', label: 'Salud' },
          { key: 'educacion', label: 'Educación' },
          { key: 'otro', label: 'Otro' },
        ],
      },
      {
        key: 'size',
        label: 'Tamaño',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: '1_10', label: '1–10' },
          { key: '11_50', label: '11–50' },
          { key: '51_200', label: '51–200' },
          { key: '201_1000', label: '201–1000' },
          { key: '1000_plus', label: '1000+' },
        ],
      },
      { key: 'country', label: 'País', type: 'text', required: false, indexed: false },
      { key: 'owner', label: 'Responsable', type: 'text', required: false, indexed: true },
      {
        key: 'source',
        label: 'Origen',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'inbound', label: 'Inbound' },
          { key: 'outbound', label: 'Outbound' },
          { key: 'referral', label: 'Referido' },
          { key: 'evento', label: 'Evento' },
          { key: 'partner', label: 'Partner' },
        ],
      },
      { key: 'notes', label: 'Notas', type: 'longtext', required: false, indexed: false },
    ],
  },

  contacts: {
    key: 'contacts',
    name: 'Contactos',
    description: 'Personas del CRM. Dedup por email.',
    displayField: 'full_name',
    template: 'crm',
    agentAccess: 'read_write',
    dedup: { fields: ['email'], mode: 'merge' },
    fields: [
      { key: 'full_name', label: 'Nombre completo', type: 'text', required: true, indexed: true },
      { key: 'email', label: 'Email', type: 'email', required: true, indexed: true },
      { key: 'phone', label: 'Teléfono', type: 'phone', required: false, indexed: false },
      {
        key: 'company',
        label: 'Empresa',
        type: 'relation',
        required: false,
        indexed: true,
        relation: { targetKey: 'companies', cardinality: 'one' },
      },
      { key: 'role', label: 'Rol', type: 'text', required: false, indexed: false },
      {
        key: 'stage',
        label: 'Etapa',
        type: 'select',
        required: false,
        indexed: true,
        defaultValue: 'new',
        options: [
          { key: 'new', label: 'Nuevo' },
          { key: 'contacted', label: 'Contactado' },
          { key: 'qualified', label: 'Calificado' },
          { key: 'meeting', label: 'Reunión' },
          { key: 'proposal', label: 'Propuesta' },
          { key: 'won', label: 'Ganado' },
          { key: 'lost', label: 'Perdido' },
        ],
      },
      { key: 'owner', label: 'Responsable', type: 'text', required: false, indexed: true },
      {
        key: 'consent',
        label: 'Consentimiento',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'granted', label: 'Otorgado' },
          { key: 'revoked', label: 'Revocado' },
          { key: 'unknown', label: 'Desconocido' },
        ],
      },
      {
        key: 'source',
        label: 'Origen',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'inbound', label: 'Inbound' },
          { key: 'outbound', label: 'Outbound' },
          { key: 'referral', label: 'Referido' },
          { key: 'evento', label: 'Evento' },
          { key: 'partner', label: 'Partner' },
        ],
      },
      { key: 'last_touch', label: 'Último contacto', type: 'datetime', required: false, indexed: true },
      { key: 'notes', label: 'Notas', type: 'longtext', required: false, indexed: false },
    ],
  },

  deals: {
    key: 'deals',
    name: 'Oportunidades',
    description: 'Pipeline comercial.',
    displayField: 'title',
    template: 'crm',
    agentAccess: 'read_write',
    fields: [
      { key: 'title', label: 'Título', type: 'text', required: true, indexed: true },
      {
        key: 'company',
        label: 'Empresa',
        type: 'relation',
        required: false,
        indexed: true,
        relation: { targetKey: 'companies', cardinality: 'one' },
      },
      {
        key: 'contact',
        label: 'Contacto',
        type: 'relation',
        required: false,
        indexed: true,
        relation: { targetKey: 'contacts', cardinality: 'one' },
      },
      { key: 'amount', label: 'Importe', type: 'currency', required: false, indexed: true, currency: 'MXN' },
      {
        key: 'stage',
        label: 'Etapa',
        type: 'select',
        required: false,
        indexed: true,
        defaultValue: 'discovery',
        options: [
          { key: 'discovery', label: 'Descubrimiento' },
          { key: 'proposal', label: 'Propuesta' },
          { key: 'negotiation', label: 'Negociación' },
          { key: 'won', label: 'Ganada' },
          { key: 'lost', label: 'Perdida' },
        ],
      },
      { key: 'probability', label: 'Probabilidad', type: 'number', required: false, indexed: false },
      { key: 'expected_close', label: 'Cierre estimado', type: 'date', required: false, indexed: false },
      { key: 'won_at', label: 'Fecha de cierre', type: 'datetime', required: false, indexed: true },
      { key: 'owner', label: 'Responsable', type: 'text', required: false, indexed: true },
      { key: 'next_step', label: 'Siguiente paso', type: 'text', required: false, indexed: false },
      {
        key: 'source',
        label: 'Origen',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'inbound', label: 'Inbound' },
          { key: 'outbound', label: 'Outbound' },
          { key: 'referral', label: 'Referido' },
          { key: 'evento', label: 'Evento' },
          { key: 'partner', label: 'Partner' },
        ],
      },
    ],
  },

  interactions: {
    key: 'interactions',
    name: 'Interacciones',
    description: 'Correos, llamadas y reuniones vinculadas a contactos y oportunidades.',
    displayField: 'summary',
    template: 'crm',
    agentAccess: 'read_write',
    fields: [
      {
        key: 'kind',
        label: 'Tipo',
        type: 'select',
        required: true,
        indexed: true,
        options: [
          { key: 'email', label: 'Email' },
          { key: 'call', label: 'Llamada' },
          { key: 'meeting', label: 'Reunión' },
          { key: 'note', label: 'Nota' },
        ],
      },
      {
        key: 'contact',
        label: 'Contacto',
        type: 'relation',
        required: false,
        indexed: true,
        relation: { targetKey: 'contacts', cardinality: 'one' },
      },
      {
        key: 'deal',
        label: 'Oportunidad',
        type: 'relation',
        required: false,
        indexed: true,
        relation: { targetKey: 'deals', cardinality: 'one' },
      },
      { key: 'occurred_at', label: 'Fecha', type: 'datetime', required: true, indexed: true },
      { key: 'summary', label: 'Resumen', type: 'text', required: false, indexed: false },
      {
        key: 'outcome',
        label: 'Resultado',
        type: 'select',
        required: false,
        indexed: false,
        options: [
          { key: 'positive', label: 'Positivo' },
          { key: 'neutral', label: 'Neutral' },
          { key: 'negative', label: 'Negativo' },
        ],
      },
      { key: 'activity_ref', label: 'Referencia de actividad', type: 'text', required: false, indexed: false },
      { key: 'owner', label: 'Responsable', type: 'text', required: false, indexed: false },
    ],
  },
};

export const TEMPLATE_BUNDLES: Record<'crm' | 'waitlist' | 'all', string[]> = {
  crm: ['companies', 'contacts', 'deals', 'interactions'],
  waitlist: ['waitlist'],
  all: ['companies', 'contacts', 'deals', 'interactions', 'waitlist'],
};

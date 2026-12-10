/**
 * Catálogo compartido de los 4 arneses y sus actividades ejecutables.
 *
 * Lo usan: la UI (formulario de asignación), la API (validación) y Convex
 * (validación del lado servidor). Sin imports de Node/React/Convex para que
 * pueda viajar en el bundle del cliente y en el runtime de Convex.
 *
 * Cada arnés conserva:
 *   - una actividad ORIGINAL (código vendorizado de los estudiantes), y
 *   - las actividades ADICIONALES que ya funcionaban en el Dashboard.
 *
 * Regla: una actividad solo existe aquí si existe un ejecutor real en
 * `script/harness-activity-adapters.mjs`. Nada de actividades decorativas.
 */

export const HARNESS_TYPES = ['support', 'b2b', 'prospecting', 'marketing', 'research'] as const;
export type HarnessType = (typeof HARNESS_TYPES)[number];

export const ACTIVITY_KEYS = [
  // Originales (código de los estudiantes, vendorizado en harness/original/)
  'support_ticket_triage',
  'b2b_intake_original',
  'github_discovery_original',
  'marketing_campaign',
  // Adicionales (las que ya funcionaban en el Dashboard)
  'incident_triage',
  'account_qualification',
  'github_discovery',
  'discover_prospects',
  'site_audit',
  // Research (Avril-Research-Harness v0.2, cinco fases ordenadas)
  'research_plan',
  'research_evidence',
  'research_analysis',
  'research_review',
  'research_recommendation',
] as const;
export type ActivityKey = (typeof ACTIVITY_KEYS)[number];

/**
 * Actividades del sistema: no pertenecen a un arnés concreto ni tienen input
 * fijo en el catálogo. Se encolan en la misma cola y las ejecuta el mismo
 * worker, pero el validador por arnés no aplica.
 *
 * `extension_invoke` NO está en READ_ONLY_ACTIVITY_KEYS a propósito: si el worker
 * muere a mitad, la actividad queda `blocked` para revisión humana.
 */
export const SYSTEM_ACTIVITY_KEYS = ['extension_invoke', 'agent_delegate_turn'] as const;
export type SystemActivityKey = (typeof SYSTEM_ACTIVITY_KEYS)[number];

const SYSTEM_ACTIVITY_SET = new Set<string>(SYSTEM_ACTIVITY_KEYS);

export function isSystemActivity(value: unknown): value is SystemActivityKey {
  return typeof value === 'string' && SYSTEM_ACTIVITY_SET.has(value);
}

/**
 * Allowlist de recuperación automática.
 *
 * Solo estas actividades pueden reencolarse si el worker muere después del
 * claim. Todas leen fuentes externas y/o escriben artefactos temporales dentro
 * de un directorio efímero; ninguna publica, envía ni muta un sistema externo.
 *
 * Regla S01: una actividad nueva NO se añade aquí por defecto. Si no está en la
 * lista, una interrupción la deja `blocked` para revisión humana. Si un adaptador
 * existente cambia a un efecto externo de escritura, hay que quitar su key.
 */
export const READ_ONLY_ACTIVITY_KEYS = [
  'support_ticket_triage',
  'b2b_intake_original',
  'github_discovery_original',
  'marketing_campaign',
  'incident_triage',
  'account_qualification',
  'github_discovery',
  'site_audit',
  'research_plan',
  'research_evidence',
  'research_analysis',
  'research_review',
  'research_recommendation',
] as const;

const READ_ONLY_ACTIVITY_SET = new Set<string>(READ_ONLY_ACTIVITY_KEYS);

export function isReadOnlyActivity(value: unknown): boolean {
  return typeof value === 'string' && READ_ONLY_ACTIVITY_SET.has(value);
}


export type InputFieldType = 'text' | 'url' | 'number' | 'textarea' | 'select';

export type InputOption = { value: string; label: string };

export type InputField = {
  key: string;
  label: string;
  type: InputFieldType;
  required?: boolean;
  placeholder?: string;
  help?: string;
  defaultValue?: string | number;
  min?: number;
  max?: number;
  options?: InputOption[];
  rows?: number;
};

export type ActivityDef = {
  key: ActivityKey;
  label: string;
  description: string;
  defaultTitle: string;
  /** `original` = código del estudiante; `additional` = capacidad ya existente del Dashboard. */
  origin: 'original' | 'additional';
  sourceUrl?: string;
  inputFields: InputField[];
  /** Si el servidor exige una misión explícita para encolar esta actividad. */
  requiresMission?: boolean;
};

export type HarnessDef = {
  key: HarnessType;
  label: string;
  description: string;
  activities: ActivityDef[];
};

/**
 * Ticket de ejemplo para el arnés de soporte. Es sintético y no contiene datos
 * reales; el humano puede reemplazarlo por un `SupportTicketRecord` anonimizado.
 */
const DEFAULT_SUPPORT_TICKET = JSON.stringify(
  {
    scope: 'avril.lab.support_ticket',
    ticketId: 'LAB-20261125-A001',
    createdAt: '2026-11-25T12:00:00.000Z',
    email: 'buyer@example.com',
    category: 'not_ready',
    message: 'Pagué el trial hace 40 minutos y sigue en espera, no está listo mi agente.',
    stripeSessionId: 'cs_test_example',
    labSlug: null,
    locale: 'es',
    clientIp: '203.0.113.10',
  },
  null,
  2
);

const SYSTEM_ACTIVITY_DEFS: Record<SystemActivityKey, ActivityDef> = {
  extension_invoke: {
    key: 'extension_invoke' as ActivityKey,
    label: 'Invocar extensión',
    description: 'Invoca una tool de una capacidad asignada al agente. La ejecuta el worker.',
    defaultTitle: 'Invocar extensión',
    origin: 'additional',
    inputFields: [],
  },
  /**
   * P3.2 — actividad interna del orquestador. No se asigna desde la UI: la
   * crea `delegate_to_agent` y el runner la cierra cuando termina el run.
   */
  agent_delegate_turn: {
    key: 'agent_delegate_turn' as ActivityKey,
    label: 'Turno de delegación',
    description:
      'Run aislado de un especialista. La crea el orquestador; el worker lanza el runner y el runner cierra la actividad con el estado real.',
    defaultTitle: 'Turno de delegación',
    origin: 'additional',
    inputFields: [],
  },
};

export const HARNESS_CATALOG: Record<HarnessType, HarnessDef> = {
  prospecting: {
    key: 'prospecting',
    label: 'Prospección',
    description: 'Descubre perfiles en GitHub, verifica su actividad y prioriza compradores con evidencia.',
    activities: [
      {
        key: 'github_discovery_original',
        label: 'Pipeline original de prospección',
        description:
          'Ejecuta el prototipo original de Alejandro: 7 búsquedas, gate HTTP, ≥3 repos, log de rechazos y salidas raw/verificados/top 5/histórico. Tarda ~2–3 min con GITHUB_TOKEN.',
        defaultTitle: 'Prospección original (GitHub)',
        origin: 'original',
        sourceUrl: 'https://github.com/alevarlaz65-afk/agente-de-proespectos-prototipo-corregido',
        inputFields: [],
      },
      {
        key: 'github_discovery',
        label: 'Descubrimiento rápido (adicional)',
        description:
          'Consulta la API de GitHub, descarta perfiles inactivos y guarda todos los verificados con top 5 marcado. Capa adicional del Dashboard.',
        defaultTitle: 'Prospección GitHub',
        origin: 'additional',
        inputFields: [
          {
            key: 'queries',
            label: 'Búsquedas de GitHub (opcional)',
            type: 'textarea',
            placeholder: 'topic:mcp-server fork:false\nagent workflow location:mexico fork:false',
            help: 'Una por línea. Si se deja vacío se usan las búsquedas por defecto del arnés.',
            rows: 3,
          },
          {
            key: 'maxCandidates',
            label: 'Máximo de candidatos a verificar',
            type: 'number',
            defaultValue: 20,
            min: 5,
            max: 40,
            help: 'Cada candidato consume llamadas a la API de GitHub. Sin GITHUB_TOKEN se limita solo.',
          },
        ],
      },
      {
        key: 'discover_prospects',
        label: 'Descubrir prospectos (general)',
        requiresMission: true,
        description:
          'Busca personas u organizaciones con una capacidad de búsqueda habilitada, verifica evidencia pública y persiste hasta N candidatos nuevos en una colección de Avril Data. No contacta a nadie.',
        defaultTitle: 'Descubrimiento de prospectos',
        origin: 'additional',
        inputFields: [
          {
            key: 'objective',
            label: 'Objetivo de la búsqueda',
            type: 'textarea',
            required: true,
            placeholder: 'Encontrar 3 AI builders que construyan agentes y tengan perfil público verificable.',
            help: 'Describe qué personas u organizaciones buscas y para qué. Es obligatorio.',
            rows: 3,
          },
          {
            key: 'entityType',
            label: 'Tipo de entidad',
            type: 'select',
            defaultValue: 'person',
            options: [
              { value: 'person', label: 'Persona profesional' },
              { value: 'organization', label: 'Organización' },
              { value: 'auto', label: 'Indiferente (decide la evidencia)' },
            ],
            help: 'Filtra perfiles de repositorios u organizaciones cuando buscas personas.',
          },
          {
            key: 'icp',
            label: 'Criterios de encaje (ICP)',
            type: 'textarea',
            placeholder: 'AI builders, fundadores técnicos, interesados en agentes sin administrar infraestructura.',
            help: 'Criterios positivos y negativos. Se usan para la consulta y para calificar la evidencia.',
            rows: 3,
          },
          {
            key: 'quantity',
            label: 'Registros nuevos objetivo',
            type: 'number',
            defaultValue: 3,
            min: 1,
            max: 10,
            help: 'La actividad se detiene al alcanzar esta cantidad de registros nuevos.',
          },
          {
            key: 'collectionKey',
            label: 'Colección destino (Avril Data)',
            type: 'text',
            required: true,
            placeholder: 'o1_prospectos_piloto',
            help: 'Clave de una colección existente de la organización con escritura de agentes.',
          },
          {
            key: 'sourceKey',
            label: 'Fuente de búsqueda (opcional)',
            type: 'text',
            placeholder: 'exa | you-free',
            help: 'Si se omite, se usa la primera capacidad de búsqueda habilitada del agente.',
          },
          {
            key: 'maxSearches',
            label: 'Máximo de búsquedas',
            type: 'number',
            defaultValue: 5,
            min: 1,
            max: 5,
            help: 'Tope de consultas a la fuente de búsqueda.',
          },
          {
            key: 'maxCandidates',
            label: 'Máximo de candidatos a revisar',
            type: 'number',
            defaultValue: 20,
            min: 1,
            max: 20,
            help: 'Tope de resultados que se verifican y evalúan en esta actividad.',
          },
        ],
      },
    ],
  },
  b2b: {
    key: 'b2b',
    label: 'B2B',
    description: 'Captación y seguimiento de solicitudes B2B, además de calificación de cuentas.',
    activities: [
      {
        key: 'b2b_intake_original',
        label: 'Captación B2B original',
        description:
          'Ejecuta el arnés original de Valeria: clasifica solicitudes, detecta datos faltantes, genera preguntas y borradores sin enviar, y escribe el CRM JSON/CSV.',
        defaultTitle: 'Captación B2B original',
        origin: 'original',
        sourceUrl: 'https://github.com/valrami-hue/arnes-b2b-avril',
        inputFields: [
          {
            key: 'solicitudes',
            label: 'Solicitudes (JSON, opcional)',
            type: 'textarea',
            placeholder: '[{"id":"S01","mensaje":"Necesito limpieza de oficinas en Pachuca…","remitente":{"nombre":"Ana","email":"ana@ejemplo.test"}}]',
            help: 'Si se deja vacío se usan las 10 solicitudes sintéticas originales. Acepta un arreglo JSON.',
            rows: 4,
          },
          {
            key: 'sector',
            label: 'Configuración de sector (JSON, opcional)',
            type: 'textarea',
            placeholder: '{"sector":"limpieza de oficinas","campos_obligatorios":[…]}',
            help: 'Si se deja vacío se usa config/sector.json original (LimpioMax).',
            rows: 3,
          },
          {
            key: 'modo',
            label: 'Modo',
            type: 'select',
            defaultValue: 'reglas',
            options: [
              { value: 'reglas', label: 'Reglas (por defecto, sin llaves)' },
              { value: 'modelo', label: 'Modelo (requiere ANTHROPIC_API_KEY)' },
            ],
            help: 'El modo modelo usa el cliente Anthropic original; si falta la llave, la actividad queda bloqueada.',
          },
        ],
      },
      {
        key: 'account_qualification',
        label: 'Calificar cuentas B2B (adicional)',
        description:
          'Hace una petición real a cada sitio, extrae título, descripción, señales técnicas y contacto; puntúa el encaje con la oferta B2B.',
        defaultTitle: 'Calificación B2B',
        origin: 'additional',
        inputFields: [
          {
            key: 'targets',
            label: 'Dominios o URLs (una por línea)',
            type: 'textarea',
            required: true,
            placeholder: 'https://acme.com\nsupabase.com',
            help: 'Máximo 20. Solo sitios públicos http(s); no se aceptan hosts privados.',
            rows: 3,
          },
        ],
      },
    ],
  },
  marketing: {
    key: 'marketing',
    label: 'Marketing',
    description: 'Campañas de contenido con el pipeline original de Iván, además de auditoría de páginas.',
    activities: [
      {
        key: 'marketing_campaign',
        label: 'Campaña de marketing original',
        description:
          'Ejecuta el arnés original de Iván: briefing → investigación web → copy → fact-check → materiales Markdown + reporte. No publica nada. Requiere NVIDIA_API_KEY (~30 s por pieza).',
        defaultTitle: 'Campaña de marketing original',
        origin: 'original',
        sourceUrl: 'https://github.com/ivancontreras-m/Asistente',
        inputFields: [
          {
            key: 'briefing',
            label: 'Briefing (JSON, opcional)',
            type: 'textarea',
            placeholder: '{"piezas":[{"tipo_pieza":"post","tema":"…","audiencia":"…","oferta":"…","cta":"…"}]}',
            help: 'Si se deja vacío se usa briefing_ejemplo.json original (3 piezas). Acepta una pieza o un arreglo "piezas".',
            rows: 5,
          },
          {
            key: 'modelo',
            label: 'Modelo LLM (opcional)',
            type: 'text',
            placeholder: 'nvidia/nemotron-3.5-lightning-30b-a3b',
            help: 'Si se omite se usa MODELO_LLM del entorno (default original: nemotron-3-ultra-550b).',
          },
        ],
      },
      {
        key: 'site_audit',
        label: 'Auditar página pública (adicional)',
        description:
          'Descarga la página, revisa title/meta/encabezados/CTAs y devuelve un diagnóstico con evidencia de la URL consultada.',
        defaultTitle: 'Auditoría de página',
        origin: 'additional',
        inputFields: [
          {
            key: 'url',
            label: 'URL a auditar',
            type: 'url',
            required: true,
            defaultValue: 'https://avril.systems',
            placeholder: 'https://avril.systems',
          },
          {
            key: 'keywords',
            label: 'Palabras clave (opcional)',
            type: 'text',
            placeholder: 'agentes, automatización, b2b',
            help: 'Separadas por coma. Solo se usan para contrastar el contenido visible.',
          },
        ],
      },
    ],
  },
  support: {
    key: 'support',
    label: 'Soporte',
    description: 'Triaje de tickets reales de Avril Lab con el arnés original, además de triaje de incidentes del tenant.',
    activities: [
      {
        key: 'support_ticket_triage',
        label: 'Triaje de ticket de soporte (original)',
        description:
          'Ejecuta el arnés original de Kevin: clasifica un SupportTicketRecord, redacta secretos/PII, decide si escalar y genera handoff/dev y borrador FAQ sin enviar.',
        defaultTitle: 'Triaje de soporte (ticket)',
        origin: 'original',
        sourceUrl: 'https://github.com/Kevin-vk1614/avril-support-harness',
        inputFields: [
          {
            key: 'ticket',
            label: 'Ticket (SupportTicketRecord JSON)',
            type: 'textarea',
            required: true,
            defaultValue: DEFAULT_SUPPORT_TICKET,
            help: 'Objeto o arreglo. Usa tickets anonimizados; el arnés enmascara email/clientIp y secretos.',
            rows: 10,
          },
        ],
      },
      {
        key: 'incident_triage',
        label: 'Triar incidentes del tenant (adicional)',
        description:
          'Lee los eventos y actividades reales del tenant, agrupa errores por paso y arnés, y propone el siguiente paso. No inventa tickets.',
        defaultTitle: 'Triaje de soporte',
        origin: 'additional',
        inputFields: [
          {
            key: 'lookbackHours',
            label: 'Ventana en horas',
            type: 'number',
            defaultValue: 24,
            min: 1,
            max: 168,
          },
          {
            key: 'severity',
            label: 'Severidad (opcional)',
            type: 'text',
            placeholder: 'high',
            help: 'Filtra por el campo severity del payload cuando exista.',
          },
        ],
      },
    ],
  },
  research: {
    key: 'research',
    label: 'Investigación',
    description:
      'Reduce incertidumbre con evidencia: planifica, enlaza fuentes autorizadas, compara alternativas, ataca cada opción y deja una recomendación para revisión humana.',
    activities: [
      {
        key: 'research_plan',
        label: 'Plan de investigación',
        description: 'Define objetivo, decisión, preguntas, criterios, restricciones y consultas de búsqueda.',
        defaultTitle: 'Plan de investigación',
        origin: 'additional',
        sourceUrl: 'https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e',
        requiresMission: true,
        inputFields: [
          {
            key: 'profile',
            label: 'Perfil (opcional)',
            type: 'select',
            options: [
              { value: '', label: 'Usar el perfil del plan JSON' },
              { value: 'general', label: 'General' },
              { value: 'defi', label: 'DeFi' },
              { value: 'quantitative', label: 'Cuantitativa' },
              { value: 'scientific', label: 'Científica' },
              { value: 'market', label: 'Mercado' },
              { value: 'competitive', label: 'Competencia' },
              { value: 'business', label: 'Negocio' },
              { value: 'technology', label: 'Tecnología' },
              { value: 'custom', label: 'Custom (perfil de la organización)' },
            ],
            help: 'Si eliges un perfil, sobrescribe el del JSON. custom requiere un perfil versionado de la organización.',
          },
          {
            key: 'customProfileId',
            label: 'Perfil custom (opcional)',
            type: 'text',
            placeholder: 'growth-research',
            help: 'ID del perfil custom de la organización; obligatorio si el perfil es custom. La configuración la resuelve el servidor.',
          },
          {
            key: 'plan',
            label: 'Plan (JSON)',
            type: 'textarea',
            required: true,
            rows: 12,
            placeholder:
              '{"profile":"general","objective":"...","decision":"...","questions":["..."],"criteria":["..."],"constraints":["..."],"unknowns":[],"searchQueries":["..."]}',
            help: 'Objeto JSON: profile (general|defi|quantitative|scientific|market|competitive|business|technology|custom), objective, decision, questions[], criteria[], constraints[], searchQueries[]; unknowns[] opcional.',
          },
        ],
      },
      {
        key: 'research_evidence',
        label: 'Evidencia de investigación',
        description: 'Enlaza extractos exactos y afirmaciones clasificadas a fuentes autorizadas ya recuperadas.',
        defaultTitle: 'Evidencia de investigación',
        origin: 'additional',
        sourceUrl: 'https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e',
        requiresMission: true,
        inputFields: [
          {
            key: 'evidence',
            label: 'Evidencia (JSON)',
            type: 'textarea',
            required: true,
            rows: 12,
            placeholder:
              '{"previousActivityId":"act_...","sources":[{"sourceRef":"act_...","excerpt":"...","sourceType":"official_documentation","classification":"primary","limitations":["..."],"lineage":"..."}],"claims":[{"statement":"...","type":"fact","sourceIds":["SRC-1"],"confidence":"high","limitations":["..."]}],"contradictions":[],"gaps":[]}',
            help: 'previousActivityId del plan completado y sources[] con sourceRef de una actividad autorizada completada; claims[] y contradictions[]/gaps[] opcionales.',
          },
        ],
      },
      {
        key: 'research_analysis',
        label: 'Análisis comparado',
        description: 'Compara al menos dos opciones contra los checks del perfil y las afirmaciones citadas.',
        defaultTitle: 'Análisis comparado',
        origin: 'additional',
        sourceUrl: 'https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e',
        requiresMission: true,
        inputFields: [
          {
            key: 'analysis',
            label: 'Análisis (JSON)',
            type: 'textarea',
            required: true,
            rows: 12,
            placeholder:
              '{"previousActivityId":"act_...","options":[{"label":"...","claimIds":["CLM-1"],"tradeoffs":["..."],"risks":["..."],"migration":"...","criteria":["..."]}],"domainChecks":{"alternatives":{"assessment":"...","claimIds":["CLM-1"],"status":"supported"}},"unknowns":[]}',
            help: 'previousActivityId de la evidencia completada; 2–10 options; domainChecks con los checks del perfil; unknowns[] opcional.',
          },
        ],
      },
      {
        key: 'research_review',
        label: 'Revisión adversarial',
        description: 'Ataca cada opción y registra riesgos y hallazgos sin resolver.',
        defaultTitle: 'Revisión adversarial',
        origin: 'additional',
        sourceUrl: 'https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e',
        requiresMission: true,
        inputFields: [
          {
            key: 'review',
            label: 'Revisión (JSON)',
            type: 'textarea',
            required: true,
            rows: 12,
            placeholder:
              '{"previousActivityId":"act_...","findings":[{"optionId":"OPT-1","challenge":"...","claimIds":["CLM-1"],"severity":"high","status":"open","response":"..."}],"limitations":["..."]}',
            help: 'previousActivityId del análisis completado; findings debe cubrir todas las opciones; limitations[] obligatorio.',
          },
        ],
      },
      {
        key: 'research_recommendation',
        label: 'Recomendación',
        description: 'Produce una decisión acotada que requiere revisión humana; no autoriza ejecución.',
        defaultTitle: 'Recomendación de investigación',
        origin: 'additional',
        sourceUrl: 'https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e',
        requiresMission: true,
        inputFields: [
          {
            key: 'recommendation',
            label: 'Recomendación (JSON)',
            type: 'textarea',
            required: true,
            rows: 12,
            placeholder:
              '{"previousActivityId":"act_...","decision":"insufficient_evidence","optionId":null,"claimIds":[],"rationale":"...","whyNot":"...","conditions":["..."],"nextExperiment":"...","unknowns":["..."]}',
            help: 'previousActivityId de la revisión completada; decision conditional_pilot|no_go|insufficient_evidence; conditions[] y nextExperiment obligatorios.',
          },
        ],
      },
    ],
  },
};

export function isHarnessType(value: unknown): value is HarnessType {
  return typeof value === 'string' && (HARNESS_TYPES as readonly string[]).includes(value);
}

export function isActivityKey(value: unknown): value is ActivityKey {
  return typeof value === 'string' && (ACTIVITY_KEYS as readonly string[]).includes(value);
}

/** Devuelve la actividad solicitada o la primera (original) del arnés. */
export function getActivityDef(harnessType: HarnessType, activity?: string): ActivityDef {
  const harness = HARNESS_CATALOG[harnessType];
  if (!activity) return harness.activities[0];
  if (isSystemActivity(activity)) return SYSTEM_ACTIVITY_DEFS[activity];
  const hit = harness.activities.find((a) => a.key === activity);
  if (!hit) throw new Error(`La actividad '${activity}' no existe para el arnés '${harnessType}'.`);
  return hit;
}

/** Cada arnés declara una o más actividades; esta valida el par exacto. */
export function isActivityForHarness(harnessType: unknown, activity: unknown): boolean {
  if (!isHarnessType(harnessType)) return false;
  if (isSystemActivity(activity)) return true;
  return HARNESS_CATALOG[harnessType].activities.some((a) => a.key === activity);
}

export function getDefaultActivity(harnessType: HarnessType): ActivityDef {
  return HARNESS_CATALOG[harnessType].activities[0];
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

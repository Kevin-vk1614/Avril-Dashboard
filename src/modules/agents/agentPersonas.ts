/**
 * Identidad canónica de los agentes del Agent Office (S01).
 *
 * Un agente se identifica SIEMPRE por `agentKey` dentro de una sesión de orquestación
 * (`orchestrationAgents.agentKey`). De ahí colgamos:
 *   - su persona (misión y capacidades reales de su arnés), y
 *   - su conversación 1:1 (ver `serverAgentChats` en Convex).
 *
 * Regla de honestidad: las capacidades salen del catálogo real de actividades
 * (`convex/lib/harnessActivities.ts`) que el worker puede ejecutar. Un agente
 * registrado sin arnés ni rol de orquestador queda como genérico: puede conversar,
 * pero NO recibe tools de orquestador. Un agentKey no registrado ni siquiera llega
 * aquí: la resolución de chat responde 404.
 */
import { HARNESS_CATALOG, HARNESS_TYPES, isHarnessType } from '../../../convex/lib/harnessActivities.ts';
import type { HarnessType } from '../../../convex/lib/harnessActivities.ts';

export type AgentMetaInput = { agentKey: string; name?: string | null; role?: string | null; meta?: unknown };

export type AgentKind = 'orchestrator' | 'harness' | 'generic';

export type AgentPersona = {
  /** Arnés real detrás del agente; null = sin arnés (orquestador o genérico). */
  harnessType: HarnessType | null;
  kind: AgentKind;
  /** Identidad resuelta desde un registro existente; los genéricos no tienen tools elevadas. */
  authorized: boolean;
  label: string;
  mission: string;
  capabilities: string[];
  boundaries: string[];
};

const SHARED_BOUNDARIES = [
  'Ejecuta directamente las operaciones autorizadas que el catálogo permite sin confirmación; no ejecutes acciones externas con efectos (enviar, publicar, comprar, pagar) ni toques producción.',
  'Las actividades del arnés las ejecuta el worker: el operador las asigna o las propones con `assign_activity` y él las confirma. Una propuesta no está ejecutada.',
  'No inventes resultados, métricas, handles, tickets, URLs, runIds, activityIds ni estados: usa los reales y marca los supuestos.',
  'Nunca pidas ni repitas secretos, API keys ni tokens: el input de una actividad no los acepta.',
];

const HARNESS_MISSIONS: Record<HarnessType, string> = {
  support:
    'Triaje de soporte: clasificas reportes reales de clientes, incidencias internas y hallazgos de otros especialistas, priorizas, preparas el handoff para desarrollo y lo vinculas a una tarea existente sin duplicarla, sin enviar nada.',
  b2b:
    'Captación y calificación B2B: clasificas solicitudes entrantes, detectas datos faltantes, calificas cuentas y preparas borradores sin enviarlos.',
  prospecting:
    'Prospección: descubres y verificas candidatos, los priorizas con evidencia y propones el siguiente paso comercial.',
  marketing:
    'Marketing: conviertes un briefing en piezas de contenido con investigación y fact-check, sin publicar nada.',
  research:
    'Investigación: reduces incertidumbre con evidencia autorizada, comparación de alternativas y revisión adversarial; entregas una recomendación para revisión humana sin ejecutarla.',
};

const ORCHESTRATOR_PERSONA: AgentPersona = {
  harnessType: null,
  kind: 'orchestrator',
  authorized: true,
  label: 'Orquestador',
  mission:
    'Coordinas el trabajo del run: resumes el estado real, decides a qué agente delegar cada tarea y cuidas que nada se reporte como hecho sin evidencia.',
  capabilities: [
    'Resumir el estado del run a partir de eventos y actividades (`orchestratorEvents`, `harnessActivities`).',
    'Proponer el siguiente paso y a qué arnés asignarlo.',
    'Detectar bloqueos, dependencias y decisiones que requieren aprobación humana.',
  ],
  boundaries: [
    ...SHARED_BOUNDARIES,
    'No eres Avril la arquitecta: no haces la entrevista de founder ni emites el JSON de ignición. Ese flujo vive en `/chats` y `/start/idea`.',
  ],
};

/**
 * Seat externo declarado en `orchestrationAgents.meta.external.seatRef`.
 * El Dashboard no sabe qué runtime hay detrás: sólo pasa la referencia al router.
 */
export function resolveExternalSeatRef(meta: unknown): string | null {
  const record =
    meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
  const external =
    record.external && typeof record.external === 'object' && !Array.isArray(record.external)
      ? (record.external as Record<string, unknown>)
      : {};
  const ref = typeof external.seatRef === 'string' ? external.seatRef.trim() : '';
  return /^[A-Za-z0-9_.:-]{1,200}$/.test(ref) ? ref : null;
}

export function resolveHarnessType(input: { agentKey: string; meta?: unknown }): HarnessType | null {
  const meta =
    input.meta && typeof input.meta === 'object' && !Array.isArray(input.meta)
      ? (input.meta as Record<string, unknown>)
      : {};

  for (const candidate of [meta.harnessType, meta.harness]) {
    if (isHarnessType(candidate)) return candidate;
  }

  const key = input.agentKey.trim();
  if (isHarnessType(key)) return key;
  for (const harness of HARNESS_TYPES) {
    if (key.startsWith(`${harness}:`) || key.startsWith(`${harness}-`)) return harness;
  }
  return null;
}

const ORCHESTRATOR_ROLES = new Set([
  'orchestrator',
  'orquestador',
  'coordinator',
  'coordinador',
  'manager',
  'coordination',
]);
const ORCHESTRATOR_KEYS = new Set([
  'swarm-strategy',
  'swarm-growth',
  'swarm-operations',
  'orchestrator',
  'orquestador',
]);

function metaString(meta: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = meta[key];
    if (typeof value === 'string' && value.trim()) return value.trim().toLowerCase();
  }
  return '';
}

/** Orquestador SOLO si la identidad lo declara; un agente desconocido no hereda el rol. */
export function isOrchestratorAgent(input: { agentKey: string; role?: string | null; meta?: unknown }): boolean {
  if (resolveHarnessType(input)) return false;

  const meta =
    input.meta && typeof input.meta === 'object' && !Array.isArray(input.meta)
      ? (input.meta as Record<string, unknown>)
      : {};
  const key = input.agentKey.trim().toLowerCase();
  const role = (input.role ?? '').trim().toLowerCase();
  const metaRole = metaString(meta, ['role', 'agentType', 'agent_type', 'kind']);

  return (
    ORCHESTRATOR_KEYS.has(key) ||
    ORCHESTRATOR_ROLES.has(role) ||
    ORCHESTRATOR_ROLES.has(metaRole) ||
    meta.orchestrator === true
  );
}

const GENERIC_PERSONA: AgentPersona = {
  harnessType: null,
  kind: 'generic',
  authorized: true,
  label: 'Agente registrado',
  mission:
    'Conversas dentro de esta sesión, pero no tienes rol de orquestador ni un arnés conectado. No puedes usar tools elevadas ni asignar actividades.',
  capabilities: [],
  boundaries: [
    'No tienes permisos de orquestador ni de arnés.',
    'No inventes una identidad ni asumas capacidades que no estén registradas.',
    'Si el pedido requiere ejecución o coordinación, derívalo al operador o al agente correspondiente.',
  ],
};

/** Persona del agente. Arnés, orquestador explícito o genérico registrado (sin tools elevadas). */
export function buildAgentPersona(
  input: { agentKey: string; role?: string | null; meta?: unknown },
  opts?: { orchestratorAgentKey?: string | null }
): AgentPersona {
  const harnessType = resolveHarnessType(input);
  if (harnessType) {
    const harness = HARNESS_CATALOG[harnessType];
    return {
      harnessType,
      kind: 'harness',
      authorized: true,
      label: harness.label,
      mission: HARNESS_MISSIONS[harnessType],
      capabilities: harness.activities.map(
        (activity) =>
          `${activity.label} [${activity.origin === 'original' ? 'original' : 'adicional'}] — ${activity.description}`,
      ),
      boundaries: [...SHARED_BOUNDARIES],
    };
  }

  // Si la sesión declaró un orquestador explícito, ese manda: el resto de agentes
  // sin arnés queda genérico, incluido el orquestador nativo OOTB.
  if (opts?.orchestratorAgentKey) {
    if (input.agentKey === opts.orchestratorAgentKey) {
      return { ...ORCHESTRATOR_PERSONA, boundaries: [...ORCHESTRATOR_PERSONA.boundaries] };
    }
    return { ...GENERIC_PERSONA, boundaries: [...GENERIC_PERSONA.boundaries] };
  }

  if (isOrchestratorAgent(input)) {
    return { ...ORCHESTRATOR_PERSONA, boundaries: [...ORCHESTRATOR_PERSONA.boundaries] };
  }

  return { ...GENERIC_PERSONA, boundaries: [...GENERIC_PERSONA.boundaries] };
}

export type ResolvedAgentIdentity = {
  agentKey: string;
  name: string;
  role: string | null;
  persona: AgentPersona;
};

export function resolveAgentIdentity(
  input: AgentMetaInput,
  opts?: { orchestratorAgentKey?: string | null }
): ResolvedAgentIdentity {
  const name = (input.name ?? '').trim() || input.agentKey;
  const role = (input.role ?? '').trim() || null;
  return {
    agentKey: input.agentKey.trim(),
    name,
    role,
    persona: buildAgentPersona(input, opts),
  };
}

/**
 * Catálogo de herramientas del orquestador (S02).
 *
 * `read`: consultan estado real (Swarmy/Convex) y se ejecutan en el turno.
 * `write`: proponen una acción real; el servidor NO las ejecuta en el turno del
 * modelo. Se devuelve una propuesta y solo se ejecutan cuando el operador confirma
 * explícitamente en la UI (POST con `confirmProposalId`).
 * `direct: true`: escrituras de texto (intenciones) que se aplican en el turno,
 * porque el propio mensaje del usuario es la instrucción; no son acciones de negocio.
 *
 * Puro, sin imports de servidor: prompt, validador y UI comparten la definición.
 * Regla: si una tool no tiene ejecutor real, no existe aquí.
 */

export type AgentToolName =
  | 'run_overview'
  | 'list_activities'
  | 'harness_health'
  | 'list_agents'
  | 'get_activity_result'
  | 'assign_activity'
  | 'request_control'
  | 'get_intentions'
  | 'get_my_intention'
  | 'set_strategy'
  | 'set_harness_intention'
  | 'set_my_intention'
  |'list_extensions' 
  | 'invoke_extension' 
  | 'propose_extension_write';

export type AgentToolKind = 'read' | 'write';

export type AgentToolArg = {
  name: string;
  type: 'string' | 'number' | 'object';
  required?: boolean;
  description: string;
};

export type AgentToolDef = {
  name: AgentToolName;
  kind: AgentToolKind;
  /** Escrituras de intención: se aplican en el turno (no requieren confirmación). */
  direct?: boolean;
  description: string;
  args: AgentToolArg[];
};

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: 'run_overview',
    kind: 'read',
    description:
      'Resumen real de un run de Swarmy: número de eventos, rango temporal, tipos de evento, errores recientes y actividades asignadas.',
    args: [{ name: 'runId', type: 'string', required: true, description: 'runId del run (p. ej. run_marketing_...).' }],
  },
  {
    name: 'list_activities',
    kind: 'read',
    description:
      'Actividades de los arneses (cola durable de Convex) con su estado real: queued, running, completed, failed, blocked o cancelled.',
    args: [
      { name: 'runId', type: 'string', description: 'Filtra por runId.' },
      { name: 'harnessType', type: 'string', description: 'support | b2b | prospecting | marketing.' },
      { name: 'status', type: 'string', description: 'queued | running | completed | failed | blocked | cancelled.' },
      { name: 'limit', type: 'number', description: '1–50 (default 20).' },
    ],
  },
  {
    name: 'harness_health',
    kind: 'read',
    description:
      'Estado de los cuatro arneses según sus heartbeats reales: conectado, ejecutando, último latido y si está stale (>60 s).',
    args: [],
  },
  {
    name: 'list_agents',
    kind: 'read',
    description:
      'Agentes registrados en la sesión de orquestación actual (agentKey, nombre, rol y estado). No permite consultar otra sesión.',
    args: [],
  },
  {
    name: 'get_activity_result',
    kind: 'read',
    description:
      'Recupera el resultado real persistido de UNA actividad concreta (bajo demanda). Úsalo para interpretar qué encontró el arnés y decidir el siguiente paso; no cargues todos los resultados.',
    args: [
      {
        name: 'activityId',
        type: 'string',
        required: true,
        description: 'activityId devuelto por list_activities o run_overview.',
      },
    ],
  },
  {
    name: 'assign_activity',
    kind: 'write',
    description:
      'Propone encolar una actividad real de un arnés (crea run + actividad queued; la ejecuta el worker). Requiere confirmación del operador.',
    args: [
      { name: 'harnessType', type: 'string', description: 'Orquestador: arnés destino (obligatorio). Agente de arnés: se ignora; el servidor usa el suyo.' },
      {
        name: 'activity',
        type: 'string',
        required: true,
        description:
          'Clave exacta del catálogo: support_ticket_triage | incident_triage | b2b_intake_original | account_qualification | github_discovery_original | github_discovery | marketing_campaign | site_audit.',
      },
      { name: 'input', type: 'object', description: 'Input de la actividad según su definición (sin secretos).' },
      { name: 'title', type: 'string', description: 'Título corto opcional para el run.' },
    ],
  },
  {
    name: 'list_extensions',
    kind: 'read',
    description:
      'Lista las extensiones asignadas y habilitadas para este agente en el workspace (origen del arnés, enlace a código, herramientas e instrucciones).',
    args: [],
  },
  {
    name: 'invoke_extension',
    kind: 'read',
    description:
      'Ejecuta una herramienta de LECTURA de una extensión habilitada (MCP, API o tool sandbox) y registra el resultado en Runs.',
    args: [
      { name: 'extensionId', type: 'string', required: true, description: 'ID de la extensión (ej. ext-ivan-fetch, ext-ivan-fs, ext-valeria-youcom).' },
      { name: 'toolId', type: 'string', required: true, description: 'ID de la herramienta dentro de la extensión (ej. fetch_url, fs_list, fs_read, you_search).' },
      { name: 'input', type: 'object', description: 'Argumentos JSON de la herramienta (sin secretos).' },
      { name: 'runId', type: 'string', description: 'runId opcional para agrupar la ejecución en Runs.' },
    ],
  },
  {
    name: 'propose_extension_write',
    kind: 'write',
    description:
      'Propone ejecutar una herramienta de ESCRITURA de una extensión externa. Requiere aprobación explícita del operador antes de ejecutarse.',
    args: [
      { name: 'extensionId', type: 'string', required: true, description: 'ID de la extensión habilitada.' },
      { name: 'toolId', type: 'string', required: true, description: 'ID de la herramienta de escritura.' },
      { name: 'input', type: 'object', description: 'Argumentos JSON de la herramienta (sin secretos).' },
      { name: 'runId', type: 'string', description: 'runId opcional para agrupar la ejecución en Runs.' },
    ],
  },
  {
    name: 'request_control',
    kind: 'write',
    description:
      'Propone registrar una solicitud de pause o kill para un agente de un run. Es una SOLICITUD: no se confirma hasta que llegue agent.paused/agent.stopped. Requiere confirmación del operador.',
    args: [
      { name: 'runId', type: 'string', required: true, description: 'runId del run.' },
      { name: 'agentKey', type: 'string', required: true, description: 'agentKey del agente.' },
      { name: 'command', type: 'string', required: true, description: 'pause | kill.' },
    ],
  },
  {
    name: 'get_intentions',
    kind: 'read',
    description:
      'Consulta la intención general de la sesión y las intenciones particulares de los arneses. Úsalo para saber el rumbo antes de decidir.',
    args: [],
  },
  {
    name: 'get_my_intention',
    kind: 'read',
    description:
      'Consulta tu intención particular (y la intención general de la sesión). Úsalo si necesitas recordar tu mandato.',
    args: [],
  },
  {
    name: 'set_strategy',
    kind: 'write',
    direct: true,
    description:
      'Define/actualiza la intención general y deriva intenciones particulares para los arneses. Texto breve (≤600 caracteres por intención). No es una orden de ejecución: los arneses deciden cómo cumplirla.',
    args: [
      { name: 'strategic', type: 'string', description: 'Intención general de la sesión (una o dos frases).' },
      {
        name: 'harnessIntentions',
        type: 'object',
        description: 'Lista de { harnessType, body } con una intención breve por arnés.',
      },
    ],
  },
  {
    name: 'set_harness_intention',
    kind: 'write',
    direct: true,
    description:
      'Actualiza la intención particular de un arnés concreto (intervención directa del usuario). Texto breve (≤600 caracteres).',
    args: [
      { name: 'harnessType', type: 'string', required: true, description: 'support | b2b | prospecting | marketing.' },
      { name: 'body', type: 'string', required: true, description: 'Intención breve del arnés.' },
    ],
  },
  {
    name: 'set_my_intention',
    kind: 'write',
    description:
      'Propone cambiar tu propia intención particular cuando el usuario te lo pida. Requiere confirmación del operador; no se aplica en el turno. Texto breve (≤600 caracteres).',
    args: [{ name: 'body', type: 'string', required: true, description: 'Nueva intención breve.' }],
  },
];

export function getAgentTool(name: string): AgentToolDef | null {
  return AGENT_TOOLS.find((tool) => tool.name === name) ?? null;
}

export function isWriteTool(name: string): boolean {
  return getAgentTool(name)?.kind === 'write';
}

/** Tools disponibles para un agente. El orquestador ve todas; un arnés solo las suyas. */
const HARNESS_TOOL_NAMES: AgentToolName[] = [
  'list_activities',
  'get_activity_result',
  'assign_activity',
  'get_my_intention',
  'set_my_intention',
  'list_extensions',
  'invoke_extension',
];

/** Tools que solo tienen sentido para un arnés (no para el orquestador). */
const HARNESS_ONLY_TOOL_NAMES = new Set<AgentToolName>(['get_my_intention', 'set_my_intention']);

export function toolsForAgent(
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): AgentToolDef[] {
  if (options.authorized === false) return [];
  if (harnessType) return AGENT_TOOLS.filter((tool) => HARNESS_TOOL_NAMES.includes(tool.name));
  if (options.orchestrator === false) return [];
  return AGENT_TOOLS.filter((tool) => !HARNESS_ONLY_TOOL_NAMES.has(tool.name));
}

export function isToolAllowedForAgent(
  name: string,
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): boolean {
  return toolsForAgent(harnessType, options).some((tool) => tool.name === name);
}

/** Escritura de intención que se aplica en el turno (sin propuesta). */
export function isDirectWrite(name: string): boolean {
  return getAgentTool(name)?.direct === true;
}

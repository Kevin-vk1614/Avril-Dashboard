/**
 * Metacognición del turno (S06).
 *
 * Cada respuesta de agente declara, sin adornos:
 *   - qué fuentes reales se consultaron,
 *   - con qué herramientas,
 *   - qué confianza tiene la respuesta,
 *   - qué no se sabe o no se ejecutó.
 *
 * Lógica PURA y segura para cliente (no importa Convex ni servidor).
 */

import { sanitizeToolError } from './toolErrors.ts';

export type TurnConfidence = 'high' | 'medium' | 'low';

export type TurnTool = {
  tool: string;
  ok: boolean;
  error?: string;
  /** IDs reales devueltos por la herramienta (auditoría y continuidad). */
  runId?: string;
  activityId?: string;
};

export type TurnIntent = { kind: string; tool?: string; reason?: string };

export type TurnBudgetMeta = {
  inputTokens: number;
  outputTokens: number;
  calls: number;
  limit: number;
  stopReason: string;
};

export type TurnMeta = {
  confidence: TurnConfidence;
  sources: string[];
  tools: TurnTool[];
  intent?: TurnIntent;
  unknowns: string[];
  /** Coste real del turno (suma de todas las inferencias, loop incluido). */
  budget?: TurnBudgetMeta;
  generatedAt: string;
  /** Generative UI (v1): documento renderizable por el catálogo del chat. */
  genui?: import('../generativeUi/schema.ts').GenUiDocument;
};

export type BuildTurnMetaInput = {
  intent?: TurnIntent | null;
  tools?: TurnTool[];
  /** true cuando una acción de escritura se ejecutó tras confirmación. */
  executed?: boolean;
  /** true cuando hay una propuesta de escritura pendiente de confirmación. */
  proposal?: boolean;
  /** respuesta simulada (mock dev). */
  mock?: boolean;
  budget?: TurnBudgetMeta;
  extraUnknowns?: string[];
  now?: string;
};

const SOURCES: Record<string, string> = {
  run_overview: 'Swarmy · orchestratorEvents + harnessActivities',
  list_activities: 'Swarmy · harnessActivities',
  harness_health: 'Swarmy · orchestratorConnections (heartbeats)',
  list_agents: 'Convex · orchestrationAgents',
  get_activity_result: 'Swarmy · harnessActivities.result',
  read_artifact: 'Convex · _storage (artefacto de herramienta)',
  assign_activity: 'Swarmy · harnessActivities (cola durable)',
  request_control: 'Swarmy · orchestratorEvents (agent.command.sent)',
  list_extensions: 'Convex · agentExtensionAssignments',
  list_extension_tools: 'Capacidades · tools/list (MCP) o registro nativo',
  invoke_extension: 'Swarmy · harnessActivities (activity extension_invoke)',
  get_company_blueprint: 'Convex · workspaceBlueprints',
  save_company_blueprint: 'Convex · workspaceBlueprints (pendiente de revisión)',
  get_harness_contract: 'Contratos · Blueprint + capacidades + intenciones',
  consult_agent: 'Comunicación interna · consulta síncrona',
  send_agent_message: 'Comunicación interna · inbox asíncrono',
  list_agent_messages: 'Comunicación interna · mensajes persistidos',
  request_delegation: 'Comunicación interna · solicitud de delegación',
  delegate_to_agent: 'Delegación · run de especialista',
  get_delegation_result: 'Delegación · resultado',
  cancel_delegation: 'Delegación · cancelación',
  get_operating_state: 'Operaciones · plan + objetivos + tareas',
  propose_plan: 'Operaciones · plan versionado',
  create_task: 'Operaciones · nueva tarea',
  update_task: 'Operaciones · actualizar tarea',
  move_task: 'Operaciones · mover en Kanban',
  assign_task: 'Operaciones · asignar responsable',
  add_task_comment: 'Operaciones · comentario',
  record_task_evidence: 'Operaciones · evidencia',
  request_task_review: 'Operaciones · solicitar revisión',
  create_objective: 'Operaciones · objetivo medible',
  update_objective_metric: 'Operaciones · medición real',
  data_list_collections: 'Avril Data · colecciones',
  data_get_collection: 'Avril Data · esquema',
  data_query_records: 'Avril Data · registros',
  data_aggregate: 'Avril Data · agregación determinista',
  data_upsert_record: 'Avril Data · registro con dedup',
  data_update_record: 'Avril Data · actualización',
  data_create_collection: 'Avril Data · propuesta estructural',
  data_measure_objective: 'Avril Data · medición de objetivo',
};

export function buildTurnMeta(input: BuildTurnMetaInput = {}): TurnMeta {
  const tools = input.tools ?? [];
  const executedTools = tools.filter((tool) => tool.ok);

  const sources: string[] = [];
  for (const tool of executedTools) {
    const source = SOURCES[tool.tool];
    if (source && !sources.includes(source)) sources.push(source);
  }

  const unknowns: string[] = [];
  const pushUnknown = (value: string) => {
    if (value && !unknowns.includes(value)) unknowns.push(value);
  };

  if (input.mock) pushUnknown('Respuesta MOCK: no valida ningún backend real.');

  if (input.proposal) pushUnknown('La acción no se ha ejecutado; requiere confirmación del operador.');

  if (!tools.length && !input.proposal && !input.mock) {
    pushUnknown('No se consultó estado real en este turno (sin herramienta).');
  }

  for (const tool of tools) {
    if (!tool.ok) {
      pushUnknown(`La herramienta ${tool.tool} falló: ${sanitizeToolError(tool.error ?? 'error desconocido')}`);
    }
  }

  for (const extra of input.extraUnknowns ?? []) pushUnknown(extra);

  let confidence: TurnConfidence;
  if (input.mock) confidence = 'low';
  else if (executedTools.length > 0) confidence = 'high';
  else if (tools.length > 0) confidence = 'low';
  else confidence = 'medium';

  return {
    confidence,
    sources,
    tools,
    ...(input.intent ? { intent: input.intent } : {}),
    ...(input.budget ? { budget: input.budget } : {}),
    unknowns,
    generatedAt: input.now ?? new Date().toISOString(),
  };
}

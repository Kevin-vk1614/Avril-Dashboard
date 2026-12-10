/**
 * Selección mínima de tools por agente y turno.
 *
 * No sustituye al catálogo: reduce lo que se envía al proveedor. `load_tools`
 * permite expandir el set bajo demanda y conserva el catálogo completo como
 * fuente de verdad.
 */
import type { AgentToolDef } from './toolCatalog.ts';

const ORCHESTRATOR_BASE = [
  'get_operating_state',
  'get_mission_state',
  'get_company_blueprint',
  'save_company_blueprint',
  'propose_mission',
  'invoke_extension',
  'get_activity_result',
  'delegate_to_agent',
  'get_delegation_result',
  'cancel_delegation',
  'list_extensions',
  'list_extension_tools',
  'data_list_collections',
  'data_query_records',
  'data_upsert_record',
  'data_create_collection',
  'load_tools',
];

/**
 * C2 — cupo reservado. Las tools esenciales del rol y las que el modelo pidió
 * con `load_tools` nunca se descartan por el recorte de `maxTools`.
 */
const ORCHESTRATOR_ESSENTIAL = new Set([
  'get_operating_state',
  'get_mission_state',
  'get_company_blueprint',
  'save_company_blueprint',
  'propose_mission',
  'delegate_to_agent',
  'get_delegation_result',
  'data_query_records',
  'data_upsert_record',
  'get_activity_result',
  'invoke_extension',
  'load_tools',
]);

const HARNESS_BASE = [
  'get_my_intention',
  'invoke_extension',
  'get_activity_result',
  'assign_activity',
  'list_activities',
  'create_task',
  'update_task',
  'get_operating_state',
  'get_company_blueprint',
  'get_mission_state',
  'data_list_collections',
  'data_query_records',
  'data_upsert_record',
  'load_tools',
];

const HARNESS_ESSENTIAL = new Set([
  'invoke_extension',
  'get_activity_result',
  'assign_activity',
  'list_activities',
  'create_task',
  'update_task',
  'data_query_records',
  'data_upsert_record',
  'load_tools',
]);

/** Cupo máximo de tools que `load_tools` puede incorporar al set seleccionado. */
export const MAX_LOADED_TOOLS = 6;

/** Nombres base del rol; `load_tools` los suma, nunca los sustituye. */
export function baseToolNamesForRole(input: {
  harnessType?: string | null;
  orchestrator: boolean;
}): string[] {
  return input.harnessType
    ? [...HARNESS_BASE]
    : input.orchestrator
      ? [...ORCHESTRATOR_BASE]
      : [];
}

export function selectAgentTools(input: {
  allTools: AgentToolDef[];
  harnessType?: string | null;
  orchestrator: boolean;
  loaded?: Iterable<string>;
  recent?: Iterable<string>;
  maxTools?: number;
}): AgentToolDef[] {
  const allowed = new Map<string, AgentToolDef>(input.allTools.map((tool) => [tool.name, tool]));
  const base = input.harnessType ? HARNESS_BASE : input.orchestrator ? ORCHESTRATOR_BASE : [];
  const essential = input.harnessType ? HARNESS_ESSENTIAL : ORCHESTRATOR_ESSENTIAL;
  const loaded = new Set(Array.from(input.loaded ?? []).filter((name) => allowed.has(name)));
  const recent = new Set(Array.from(input.recent ?? []).filter((name) => allowed.has(name)));
  const names = new Set<string>(base);
  for (const name of loaded) names.add(name);
  for (const name of recent) names.add(name);
  if (allowed.has('load_tools')) names.add('load_tools');

  // Respeta el orden del catálogo para mantener la caché de prompt estable.
  const ordered = input.allTools.filter((tool) => names.has(tool.name));
  const cap = Math.max(1, input.maxTools ?? 14);

  // 1) esenciales + tools cargadas: nunca se recortan antes que las opcionales.
  const required = ordered.filter((tool) => essential.has(tool.name) || loaded.has(tool.name));
  // Las tools esenciales y las cargadas explícitamente por `load_tools` no se
  // descartan. Si su suma supera el cupo base, el set crece sólo lo necesario
  // para conservarlas; las opcionales siguen limitadas por `cap`.
  const selected = required.slice(0, Math.max(cap, required.length));
  // 2) recientes y base completan los huecos. El orden de `base` prioriza las
  // tools del rol sobre las puramente opcionales.
  const baseRank = new Map(base.map((name, index) => [name, index]));
  const optional = [...ordered].sort((a, b) => {
    const ar = baseRank.get(a.name) ?? Number.MAX_SAFE_INTEGER;
    const br = baseRank.get(b.name) ?? Number.MAX_SAFE_INTEGER;
    return ar - br;
  });
  for (const tool of optional) {
    if (selected.length >= cap) break;
    if (!selected.some((entry) => entry.name === tool.name)) selected.push(tool);
  }
  // 3) Orden estable de catálogo para el prompt.
  const selectedNames = new Set(selected.map((tool) => tool.name));
  return ordered.filter((tool) => selectedNames.has(tool.name));
}

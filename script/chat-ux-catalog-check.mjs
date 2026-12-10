import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getAgentTool,
  isDirectWrite,
  isToolAllowedForAgent,
  toolsForAgent,
} from '../src/modules/agents/toolCatalog.ts';
import { selectAgentTools } from '../src/modules/agents/toolSelection.ts';
import { approvalPropsSchema } from '../src/modules/generativeUi/schema.ts';
import { approvalTitleForTool } from '../src/modules/generativeUi/turn.ts';

test('C2: el orquestador tiene tools reales de misión', () => {
  assert.ok(getAgentTool('get_mission_state'), 'falta get_mission_state');
  assert.ok(getAgentTool('propose_mission'), 'falta propose_mission');
  assert.equal(getAgentTool('get_mission_state')?.kind, 'read');
  assert.equal(getAgentTool('propose_mission')?.kind, 'write');
  assert.equal(isDirectWrite('propose_mission'), false, 'crear misión exige aprobación');
  assert.equal(isToolAllowedForAgent('get_mission_state', null, { orchestrator: true }), true);
  assert.equal(isToolAllowedForAgent('propose_mission', 'prospecting', { orchestrator: false }), false);
});

test('C2: la selección mínima del orquestador conserva misión y delegación bajo maxTools', () => {
  const all = toolsForAgent(null, { authorized: true, orchestrator: true });
  const selected = selectAgentTools({ allTools: all, harnessType: null, orchestrator: true });
  const names = selected.map((tool) => tool.name);
  assert.ok(selected.length <= 14, `seleccionó ${selected.length} tools`);
  for (const required of ['get_mission_state', 'propose_mission', 'delegate_to_agent', 'get_delegation_result', 'save_company_blueprint', 'load_tools']) {
    assert.ok(names.includes(required), `falta ${required} en la selección: ${names.join(', ')}`);
  }
});

test('C2: una tool cargada por load_tools no se descarta por el límite', () => {
  const all = toolsForAgent(null, { authorized: true, orchestrator: true });
  const loaded = ['assign_activity', 'set_strategy', 'propose_plan'];
  const selected = selectAgentTools({ allTools: all, harnessType: null, orchestrator: true, loaded });
  const names = selected.map((tool) => tool.name);
  for (const name of loaded) assert.ok(names.includes(name), `load_tools perdió ${name}`);
  assert.ok(selected.length <= 15);
});

test('C2: la aprobación de misión presenta presupuesto y título concretos', () => {
  assert.match(approvalTitleForTool('propose_mission'), /Misión|mis/i);
  const parsed = approvalPropsSchema.safeParse({
    proposalId: 'proposal_1',
    tool: 'propose_mission',
    title: 'Crear misión y autorizar presupuesto',
    summary: 'Misión piloto · 80.000 tokens',
    missionBudget: 80_000,
    missionObjective: 'Identificar 3 prospectos reales',
    missionCriteria: ['3 registros únicos', 'fuentes públicas'],
  });
  assert.equal(parsed.success, true, parsed.success ? '' : parsed.error.message);
  if (parsed.success) assert.equal(parsed.data.missionBudget, 80_000);
});

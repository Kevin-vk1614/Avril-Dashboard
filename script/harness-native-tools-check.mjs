import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAgentIdentity } from '../src/modules/agents/agentPersonas.ts';
import { toolsForAgent } from '../src/modules/agents/toolCatalog.ts';
import { selectAgentTools } from '../src/modules/agents/toolSelection.ts';
import {
  nativeToolDefinition,
  toolInputSchema,
  validateToolArgs,
} from '../src/modules/agents/toolSchema.ts';

const identity = resolveAgentIdentity({
  agentKey: 'swarm-strategy',
  name: 'Orquestador',
  role: 'orchestrator',
  meta: { orchestrator: true },
});
const all = toolsForAgent(identity.persona.harnessType, {
  authorized: identity.persona.authorized,
  orchestrator: true,
});

test('selección mínima: no carga las 40 tools ni los schemas nativos completos', () => {
  const selected = selectAgentTools({
    allTools: all,
    harnessType: null,
    orchestrator: true,
  });
  assert.ok(selected.length > 0 && selected.length <= 14, `seleccionadas ${selected.length}`);
  assert.ok(selected.some((tool) => tool.name === 'load_tools'));
  assert.ok(selected.some((tool) => tool.name === 'get_company_blueprint'));
  assert.ok(selected.some((tool) => tool.name === 'data_query_records'));
  assert.equal(selected.some((tool) => tool.name === 'data_create_collection'), false);
});

test('load_tools expande el set sin duplicar', () => {
  const selected = selectAgentTools({
    allTools: all,
    harnessType: null,
    orchestrator: true,
    loaded: ['data_create_collection', 'get_company_blueprint'],
  });
  assert.equal(selected.filter((tool) => tool.name === 'get_company_blueprint').length, 1);
  assert.ok(selected.some((tool) => tool.name === 'data_create_collection'));
});

test('schema nativo de save_company_blueprint exige key/values/sources', () => {
  const def = all.find((tool) => tool.name === 'save_company_blueprint');
  assert.ok(def);
  if (!def) return;
  const schema = toolInputSchema(def);
  const sections = schema.properties.sections;
  assert.ok(sections);
  assert.equal((sections.items).required.includes('key'), true);
  assert.equal((sections.items).properties.key.enum.includes('website'), true);

  const invalid = validateToolArgs(def, {
    sections: [{ content: 'texto', source: 'url', status: 'researched', title: 'Sitio web' }],
  });
  assert.equal(invalid.ok, false);
  if (!invalid.ok) {
    assert.match(invalid.path, /sections\[0\]/);
    assert.match(invalid.path, /key/);
  }

  const valid = validateToolArgs(def, {
    sections: [
      {
        key: 'website',
        values: ['https://example.com'],
        status: 'researched',
        sources: [{ kind: 'url', label: 'Example', url: 'https://example.com' }],
      },
    ],
  });
  assert.equal(valid.ok, true);
});

test('nativeToolDefinition conserva el schema exacto', () => {
  const def = all.find((tool) => tool.name === 'save_company_blueprint');
  assert.ok(def);
  if (!def) return;
  const native = nativeToolDefinition(def);
  assert.equal(native.type, 'function');
  assert.equal(native.function.name, 'save_company_blueprint');
  assert.ok(native.function.parameters.properties.sections);
});

test('especialistas tienen sus herramientas operativas y pueden cargar las restantes', () => {
  for (const harnessType of ['support', 'marketing', 'prospecting', 'b2b', 'research']) {
    const allTools = toolsForAgent(harnessType);
    const selected = selectAgentTools({ allTools, harnessType, orchestrator: false });
    assert.equal(selected.length, 14);
    for (const name of ['list_activities', 'get_activity_result', 'create_task', 'update_task', 'assign_activity', 'load_tools']) {
      assert.ok(selected.some((tool) => tool.name === name), `${harnessType}: ${name}`);
    }
    const loaded = selectAgentTools({ allTools, harnessType, orchestrator: false, loaded: ['assign_task'] });
    assert.ok(loaded.some((tool) => tool.name === 'assign_task'));
    assert.ok(loaded.some((tool) => tool.name === 'create_task'));
    assert.ok(!loaded.some((tool) => tool.name === 'propose_mission'));
  }
});

test('listas del catálogo son arrays y no hay argumentos duplicados', () => {
  for (const def of all) {
    assert.equal(new Set(def.args.map((arg) => arg.name)).size, def.args.length, def.name);
  }
  for (const [name, fields] of [
    ['propose_plan', ['objectives', 'tasks']],
    ['create_task', ['labels', 'acceptanceCriteria', 'dependencies', 'collaborators']],
    ['load_tools', ['tools']],
  ]) {
    const def = all.find((tool) => tool.name === name);
    assert.ok(def);
    for (const field of fields) {
      assert.equal(toolInputSchema(def).properties[field].type, 'array', `${name}.${field}`);
    }
  }
});

test('labels y criterios se validan como strings, no como objetos ni números', () => {
  const def = all.find((tool) => tool.name === 'create_task');
  assert.equal(validateToolArgs(def, { title: 'CTA', labels: ['marketing'], acceptanceCriteria: ['CTA visible'] }).ok, true);
  assert.equal(validateToolArgs(def, { title: 'CTA', labels: [{ key: 'marketing' }] }).ok, false);
  assert.equal(validateToolArgs(def, { title: 'CTA', acceptanceCriteria: [3] }).ok, false);
});

test('update_task permite actualizar y desasignar las cuatro tareas en un lote', () => {
  const def = toolsForAgent('support').find((tool) => tool.name === 'update_task');
  assert.ok(def);
  const updates = Array.from({ length: 4 }, (_, i) => ({
    taskId: 'task_' + i, description: 'Origen act_audit', acceptanceCriteria: ['Verificar el hallazgo'], clearAssignee: true,
  }));
  assert.equal(validateToolArgs(def, { updates }).ok, true);
  assert.equal(validateToolArgs(def, updates[0]).ok, true);
  for (const args of [
    {}, { updates: [] }, { updates: Array(9).fill(updates[0]) },
    { updates, taskId: 'other' }, { updates: [{ clearAssignee: true }] },
    { updates: [{ taskId: 'task_1', clearAssignee: 'true' }] },
    { updates: [{ taskId: 'task_1', assigneeAgentKey: 'other' }] },
    { taskId: 'task_1', clearAssignee: 'true' },
  ]) assert.equal(validateToolArgs(def, args).ok, false, JSON.stringify(args));
});

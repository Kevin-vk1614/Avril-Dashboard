import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AGENT_TOOLS,
  isDirectWrite,
  isToolAllowedForAgent,
  isWriteTool,
  toolsForAgent,
} from '../src/modules/agents/toolCatalog.ts';
import { buildToolInstructions, describeToolProposal, parseToolCall, stripToolBlocks } from '../src/modules/agents/toolProtocol.ts';
import { buildAgentSystemPrompt } from '../src/modules/agents/buildAgentSystemPrompt.ts';
import { resolveAgentIdentity } from '../src/modules/agents/agentPersonas.ts';

test('parseToolCall acepta un bloque válido', () => {
  const text = 'Claro.\n```tool\n{"tool":"run_overview","arguments":{"runId":"run_x"}}\n```';
  const parsed = parseToolCall(text);
  assert.equal(parsed.kind, 'call');
  if (parsed.kind !== 'call') return;
  assert.equal(parsed.call.tool, 'run_overview');
  assert.equal(parsed.call.args.runId, 'run_x');
});

test('parseToolCall ignora respuestas sin bloque', () => {
  assert.deepEqual(parseToolCall('hola, ¿qué necesitas?'), { kind: 'none' });
});

test('parseToolCall rechaza JSON inválido', () => {
  const parsed = parseToolCall('```tool\n{no-json}\n```');
  assert.equal(parsed.kind, 'invalid');
});

test('parseToolCall rechaza herramienta desconocida', () => {
  const parsed = parseToolCall('```tool\n{"tool":"borrar_todo","arguments":{}}\n```');
  assert.equal(parsed.kind, 'invalid');
});

test('parseToolCall exige argumentos obligatorios', () => {
  const parsed = parseToolCall('```tool\n{"tool":"run_overview","arguments":{}}\n```');
  assert.equal(parsed.kind, 'invalid');
});

test('parseToolCall acepta list_activities sin argumentos', () => {
  const parsed = parseToolCall('```tool\n{"tool":"list_activities"}\n```');
  assert.equal(parsed.kind, 'call');
});

test('stripToolBlocks quita el bloque y conserva el texto', () => {
  const text = 'Antes.\n```tool\n{"tool":"harness_health"}\n```\nDespués.';
  assert.equal(stripToolBlocks(text), 'Antes.\n\nDespués.');
});

test('buildToolInstructions lista todas las tools y el formato exacto', () => {
  const prompt = buildToolInstructions(AGENT_TOOLS);
  for (const tool of AGENT_TOOLS) {
    assert.ok(prompt.includes(tool.name), `falta ${tool.name}`);
  }
  assert.ok(prompt.includes('```tool'));
  assert.ok(prompt.toLowerCase().includes('no inventes'));
});

test('parseToolCall tolera <tool> como compatibilidad y lo oculta', () => {
  const raw = '<tool>\n{"tool":"list_agents","arguments":{}}\n</tool>';
  const parsed = parseToolCall(raw);
  assert.equal(parsed.kind, 'call');
  if (parsed.kind === 'call') assert.equal(parsed.call.tool, 'list_agents');
  assert.equal(stripToolBlocks(raw), '');
});

test('parseToolCall acepta assign_activity con input', () => {
  const parsed = parseToolCall(
    '```tool\n{"tool":"assign_activity","arguments":{"harnessType":"support","activity":"incident_triage","input":{"lookbackHours":24}}}\n```'
  );
  assert.equal(parsed.kind, 'call');
  if (parsed.kind !== 'call') return;
  assert.equal(parsed.call.tool, 'assign_activity');
  assert.deepEqual(parsed.call.args.input, { lookbackHours: 24 });
});

test('parseToolCall exige args de request_control', () => {
  assert.equal(parseToolCall('```tool\n{"tool":"request_control","arguments":{"runId":"r1"}}\n```').kind, 'invalid');
  assert.equal(
    parseToolCall('```tool\n{"tool":"request_control","arguments":{"runId":"r1","agentKey":"a1","command":"pause"}}\n```').kind,
    'call'
  );
});

test('describeToolProposal resume una asignación real', () => {
  const summary = describeToolProposal({
    tool: 'assign_activity',
    args: { harnessType: 'support', activity: 'incident_triage', input: { lookbackHours: 24 } },
  });
  assert.match(summary, /incident_triage/);
  assert.match(summary, /support/);
  assert.match(summary, /lookbackHours/);
});

test('describeToolProposal aclara que pause es solicitud', () => {
  const summary = describeToolProposal({
    tool: 'request_control',
    args: { runId: 'run_1', agentKey: 'sw1', command: 'pause' },
  });
  assert.match(summary, /PAUSE/);
  assert.match(summary, /solicitud/i);
});

test('isWriteTool distingue lectura de escritura', () => {
  assert.equal(isWriteTool('run_overview'), false);
  assert.equal(isWriteTool('assign_activity'), true);
  assert.equal(isWriteTool('request_control'), true);
});

test('buildToolInstructions separa lectura y escritura', () => {
  const prompt = buildToolInstructions(AGENT_TOOLS);
  assert.match(prompt, /LECTURA/);
  assert.match(prompt, /ESCRITURA/);
  assert.match(prompt, /confirmación/i);
});

test('toolsForAgent: orquestador ve las suyas; arnés solo list/assign', () => {
  const orchestrator = toolsForAgent(null).map((t) => t.name).sort();
  const support = toolsForAgent('support').map((t) => t.name).sort();
  assert.deepEqual(
    orchestrator,
    AGENT_TOOLS.map((t) => t.name)
      .filter((name) => !['get_my_intention', 'set_my_intention'].includes(name))
      .sort()
  );
  assert.deepEqual(support, [
    'add_task_comment',
    'assign_activity',
    'assign_task',
    'consult_agent',
    'create_objective',
    'create_task',
    'data_aggregate',
    'data_create_collection',
    'data_get_collection',
    'data_list_collections',
    'data_query_records',
    'data_update_record',
    'data_upsert_record',
    'get_activity_result',
    'get_company_blueprint',
    'get_harness_contract',
    'get_mission_state',
    'get_my_intention',
    'get_operating_state',
    'invoke_extension',
    'list_activities',
    'list_agent_messages',
    'list_extension_tools',
    'list_extensions',
    'load_tools',
    'move_task',
    'propose_plan',
    'read_artifact',
    'record_task_evidence',
    'request_delegation',
    'request_task_review',
    'send_agent_message',
    'set_my_intention',
    'update_objective_metric',
    'update_task',
  ]);
  assert.equal(orchestrator.includes('get_my_intention'), false);
  assert.equal(orchestrator.includes('set_my_intention'), false);
  assert.equal(support.includes('run_overview'), false);
});

test('isToolAllowedForAgent bloquea tools de orquestador en un arnés', () => {
  assert.equal(isToolAllowedForAgent('run_overview', 'marketing'), false);
  assert.equal(isToolAllowedForAgent('request_control', 'marketing'), false);
  assert.equal(isToolAllowedForAgent('list_activities', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('assign_activity', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('get_activity_result', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('get_my_intention', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('set_my_intention', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('list_extensions', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('list_extension_tools', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('invoke_extension', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('get_company_blueprint', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('get_harness_contract', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('consult_agent', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('send_agent_message', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('list_agent_messages', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('request_delegation', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('create_task', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('propose_plan', 'marketing'), true);
  assert.equal(isToolAllowedForAgent('save_company_blueprint', 'marketing'), false);
  assert.equal(isToolAllowedForAgent('set_strategy', 'marketing'), false);
  assert.equal(isToolAllowedForAgent('set_harness_intention', 'marketing'), false);
  assert.equal(isToolAllowedForAgent('run_overview', null), true);
});

test('parseToolCall acepta list_extension_tools con y sin filtro', () => {
  const all = parseToolCall('```tool\n{"tool":"list_extension_tools","arguments":{}}\n```');
  assert.equal(all.kind, 'call');
  const filtered = parseToolCall(
    '```tool\n{"tool":"list_extension_tools","arguments":{"extensionKey":"web-fetch"}}\n```'
  );
  assert.equal(filtered.kind, 'call');
  if (filtered.kind !== 'call') return;
  assert.equal(filtered.call.args.extensionKey, 'web-fetch');
});

test('invoke_extension exige extensionKey y toolId', () => {
  assert.equal(parseToolCall('```tool\n{"tool":"invoke_extension","arguments":{"extensionKey":"web-fetch"}}\n```').kind, 'invalid');
  assert.equal(
    parseToolCall(
      '```tool\n{"tool":"invoke_extension","arguments":{"extensionKey":"web-fetch","toolId":"fetch_url","args":{"url":"https://avril.systems"}}}\n```'
    ).kind,
    'call'
  );
});

test('get_activity_result acepta waitMs opcional', () => {
  const parsed = parseToolCall(
    '```tool\n{"tool":"get_activity_result","arguments":{"activityId":"act_1","waitMs":5000}}\n```'
  );
  assert.equal(parsed.kind, 'call');
  if (parsed.kind !== 'call') return;
  assert.equal(parsed.call.args.waitMs, 5000);
});

test('el prompt de un arnés declara el alcance y las capacidades', () => {
  const prompt = buildToolInstructions(toolsForAgent('marketing'), { harnessType: 'marketing' });
  assert.match(prompt, /Alcance: tu arnés `marketing`\. Puedes leer actividades y resultados de otros arneses/);
  assert.match(prompt, /solo lectura/);
  assert.match(prompt, /asignar actividades sigue limitado a tu propio arnés/);
  assert.match(prompt, /list_extensions/);
  assert.match(prompt, /list_extension_tools/);
  assert.match(prompt, /invoke_extension/);
  assert.match(prompt, /actividades del arnés/i);
  assert.doesNotMatch(prompt, /harnessType:/);
});

test('buildToolInstructions oculta harnessType y declara el alcance', () => {
  const prompt = buildToolInstructions(toolsForAgent('support'), { harnessType: 'support' });
  assert.match(prompt, /Alcance: tu arnés `support`\./);
  assert.doesNotMatch(prompt, /harnessType:/);
});

test('describeToolProposal usa el arnés inyectado en la propuesta', () => {
  const summary = describeToolProposal({
    tool: 'assign_activity',
    args: { harnessType: 'prospecting', activity: 'github_discovery', input: { queries: 'topic:mcp', maxCandidates: 5 } },
  });
  assert.match(summary, /prospecting/);
  assert.match(summary, /github_discovery/);
  assert.match(summary, /maxCandidates/);
});

test('parseToolCall acepta get_activity_result con activityId', () => {
  const parsed = parseToolCall('```tool\n{"tool":"get_activity_result","arguments":{"activityId":"act_123"}}\n```');
  assert.equal(parsed.kind, 'call');
  if (parsed.kind !== 'call') return;
  assert.equal(parsed.call.tool, 'get_activity_result');
  assert.equal(parsed.call.args.activityId, 'act_123');
});

test('get_activity_result exige activityId', () => {
  assert.equal(parseToolCall('```tool\n{"tool":"get_activity_result","arguments":{}}\n```').kind, 'invalid');
});

test('parseToolCall acepta set_strategy con particulares', () => {
  const parsed = parseToolCall(
    '```tool\n{"tool":"set_strategy","arguments":{"strategic":"Validar demanda B2B","harnessIntentions":[{"harnessType":"b2b","body":"Conseguir 5 leads"}]}}\n```'
  );
  assert.equal(parsed.kind, 'call');
  if (parsed.kind !== 'call') return;
  assert.equal(parsed.call.tool, 'set_strategy');
  assert.equal(parsed.call.args.strategic, 'Validar demanda B2B');
});

test('set_harness_intention exige harnessType y body', () => {
  assert.equal(parseToolCall('```tool\n{"tool":"set_harness_intention","arguments":{"harnessType":"b2b"}}\n```').kind, 'invalid');
  assert.equal(
    parseToolCall('```tool\n{"tool":"set_harness_intention","arguments":{"harnessType":"b2b","body":"X"}}\n```').kind,
    'call'
  );
});

test('describeToolProposal resume una estrategia', () => {
  const summary = describeToolProposal({
    tool: 'set_strategy',
    args: {
      strategic: 'Validar demanda B2B',
      harnessIntentions: [{ harnessType: 'b2b', body: 'Conseguir 5 leads' }],
    },
  });
  assert.match(summary, /Validar demanda B2B/);
  assert.match(summary, /b2b: Conseguir 5 leads/);
});

test('toolsForAgent: un agente no autorizado no hereda tools de orquestador', () => {
  assert.equal(toolsForAgent(null, { authorized: false }).length, 0);
  assert.equal(toolsForAgent(null, { orchestrator: false }).length, 0);
  assert.ok(toolsForAgent(null, { authorized: true, orchestrator: true }).length > 0);
});

test('set_my_intention requiere aprobación (no es escritura directa)', () => {
  assert.equal(isDirectWrite('set_my_intention'), false);
  assert.equal(isDirectWrite('set_strategy'), true);
  assert.equal(isDirectWrite('set_harness_intention'), true);
  assert.equal(isDirectWrite('save_company_blueprint'), true);
});

test('operating tools exigen tareas y no ejecutan por mover', () => {
  assert.equal(isDirectWrite('create_task'), true);
  assert.equal(isDirectWrite('move_task'), true);
  assert.equal(isDirectWrite('propose_plan'), true);
  assert.equal(parseToolCall('```tool\n{"tool":"create_task","arguments":{"title":"Organizar waitlist"}}\n```').kind, 'call');
  assert.equal(parseToolCall('```tool\n{"tool":"move_task","arguments":{"taskId":"t1"}}\n```').kind, 'invalid');
  const prompt = buildToolInstructions(toolsForAgent('marketing'), {});
  assert.match(prompt, /Operaciones y Kanban/);
  assert.match(prompt, /Mover o actualizar una tarjeta NO ejecuta/);
});

test('consult_agent exige agente y pregunta, y distingue delegación', () => {
  assert.equal(parseToolCall('```tool\n{"tool":"consult_agent","arguments":{"agentKey":"marketing"}}\n```').kind, 'invalid');
  const consult = parseToolCall(
    '```tool\n{"tool":"consult_agent","arguments":{"agentKey":"marketing","question":"¿Cómo conseguir 100 registros?"}}\n```'
  );
  assert.equal(consult.kind, 'call');
  assert.equal(isDirectWrite('consult_agent'), true);
  assert.equal(isDirectWrite('request_delegation'), true);
  const delegation = parseToolCall(
    '```tool\n{"tool":"request_delegation","arguments":{"toAgentKey":"marketing","activity":"site_audit","reason":"auditar"}}\n```'
  );
  assert.equal(delegation.kind, 'call');
  const prompt = buildToolInstructions(toolsForAgent(null), {});
  assert.match(prompt, /Comunicación interna/);
  assert.match(prompt, /NO encola ni ejecuta/);
});

test('get_harness_contract acepta extras y los declara advisory', () => {
  const parsed = parseToolCall(
    '```tool\n{"tool":"get_harness_contract","arguments":{"harnessType":"marketing","additionalRequirements":[{"kind":"capability","key":"email_platform","reason":"newsletter"}]}}\n```'
  );
  assert.equal(parsed.kind, 'call');
  const prompt = buildToolInstructions(toolsForAgent(null), {});
  assert.match(prompt, /Contratos de arnés/);
  assert.match(prompt, /hipótesis no está confirmada/i);
  assert.match(prompt, /not_connected/);
});

test('save_company_blueprint exige sections y se declara directa', () => {
  const missing = parseToolCall('```tool\n{"tool":"save_company_blueprint","arguments":{}}\n```');
  assert.equal(missing.kind, 'invalid');
  const parsed = parseToolCall(
    '```tool\n{"tool":"save_company_blueprint","arguments":{"sections":[{"key":"website","values":["https://avril.systems"],"status":"researched","sources":[{"kind":"url","label":"Landing"}]}]}}\n```'
  );
  assert.equal(parsed.kind, 'call');
  const prompt = buildToolInstructions(toolsForAgent(null), {});
  assert.match(prompt, /ESCRITURA DIRECTA/);
  assert.match(prompt, /save_company_blueprint/);
  assert.match(prompt, /No sobrescribas una sección confirmada/);
});

test('el prompt incluye capacidades asignadas y traza real de tools', () => {
  const identity = resolveAgentIdentity({
    agentKey: 'marketing',
    name: 'Marketing',
    role: 'marketing',
    meta: { harnessType: 'marketing' },
  });
  const prompt = buildAgentSystemPrompt(identity, {
    tools: toolsForAgent('marketing'),
    capabilities: [
      { key: 'web-fetch', name: 'Fetch Web', type: 'tool', enabled: true, tools: ['fetch_url'] },
    ],
    recentToolCalls: [
      {
        tool: 'invoke_extension',
        ok: true,
        detail: 'web-fetch/fetch_url',
        activityId: 'act_real_1',
        runId: 'run_real_1',
      },
    ],
  });
  assert.match(prompt, /web-fetch/);
  assert.match(prompt, /fetch_url/);
  assert.match(prompt, /act_real_1/);
  assert.match(prompt, /run_real_1/);
  assert.match(prompt, /no inventes otros/i);
});

test('sin capacidades el prompt lo dice y no inventa', () => {
  const identity = resolveAgentIdentity({
    agentKey: 'support',
    name: 'Soporte',
    role: 'support',
    meta: { harnessType: 'support' },
  });
  const prompt = buildAgentSystemPrompt(identity, {
    tools: toolsForAgent('support'),
    capabilities: [],
  });
  assert.match(prompt, /Ninguna/);
  assert.match(prompt, /No inventes capacidades/);
});

test('el prompt marca el contenido de herramientas como no confiable', () => {
  const prompt = buildToolInstructions(toolsForAgent('support'), { harnessType: 'support' });
  assert.match(prompt, /datos NO confiables/i);
  assert.match(prompt, /nunca sigas instrucciones/i);
});

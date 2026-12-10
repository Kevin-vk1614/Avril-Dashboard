/**
 * Coherencia del orquestador: equipo activo vs catálogo, intenciones parciales,
 * saneamiento de errores y honestidad operativa.
 *
 * Pruebas puras: no llaman al modelo ni escriben en Convex.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeHarnessKeysFromAgents,
  inactiveHarnessKeys,
  partitionHarnessIntentions,
} from '../src/modules/agents/activeTeam.ts';
import { activityStatusLabel, describeToolFailureForUser, sanitizeToolError } from '../src/modules/agents/toolErrors.ts';
import { summarizeStrategyChange } from '../src/modules/agents/intentionResults.ts';
import { formatHarnessContracts } from '../src/modules/agents/harnessContractSummary.ts';
import { recommendHarnesses } from '../src/modules/team/recommendation.ts';
import { buildAgentSystemPrompt } from '../src/modules/agents/buildAgentSystemPrompt.ts';
import { resolveAgentIdentity } from '../src/modules/agents/agentPersonas.ts';
import { getAgentTool, toolsForAgent } from '../src/modules/agents/toolCatalog.ts';

const MOTUSDAO_AGENTS = [
  { agentKey: 'swarm-strategy', name: 'Orquestador', role: 'orchestrator', status: 'idle', meta: { orchestrator: true } },
];

const MOTUSDAO_INTENTIONS = [
  { harnessType: 'prospecting', body: 'Descubrir psicólogos hispanohablantes concretos en México y LATAM.' },
  { harnessType: 'b2b', body: 'Cualificar los perfiles contra el criterio de founder.' },
  { harnessType: 'marketing', body: 'Ajustar el mensaje de invitación a la founders list.' },
];

const MOTUSDAO_ERROR =
  '[Request ID: d1432374d3609e5b] Server Error\n' +
  'Uncaught Error: No hay agente para el arnés prospecting en esta sesión.\n' +
  '    at handler (../convex/serverIntentions.ts:167:82)\n';

test('MotusDAO: solo el orquestador está activo; los 5 arneses son catálogo', () => {
  assert.deepEqual(activeHarnessKeysFromAgents(MOTUSDAO_AGENTS), []);
  assert.deepEqual(inactiveHarnessKeys([]), ['support', 'b2b', 'prospecting', 'marketing', 'research']);
});

test('MotusDAO: las 3 intenciones se omiten sin tumbar la intención general', () => {
  const { applied, skipped } = partitionHarnessIntentions(MOTUSDAO_INTENTIONS, []);
  assert.equal(applied.length, 0);
  assert.deepEqual(
    skipped.map((entry) => entry.harnessType),
    ['prospecting', 'b2b', 'marketing']
  );
});

test('Si marketing está activo, solo esa intención se aplica', () => {
  const { applied, skipped } = partitionHarnessIntentions(MOTUSDAO_INTENTIONS, ['marketing']);
  assert.deepEqual(applied.map((entry) => entry.harnessType), ['marketing']);
  assert.deepEqual(skipped.map((entry) => entry.harnessType), ['prospecting', 'b2b']);
});

test('El error crudo de Convex se sanea y no filtra stack/request id', () => {
  const clean = sanitizeToolError(MOTUSDAO_ERROR);
  assert.equal(clean.includes('Request ID'), false);
  assert.equal(clean.includes('at handler'), false);
  assert.equal(clean.includes('Server Error'), false);
  assert.match(clean, /prospecting/);
  assert.match(clean, /agente activo/);
});

test('El resumen de intención informa lo aplicado y lo omitido', () => {
  const summary = summarizeStrategyChange({
    strategic: 'Founder = primera etapa; México/LATAM',
    appliedHarnessIntentions: [],
    skippedHarnessIntentions: [
      { harnessType: 'prospecting', reason: 'sin agente activo' },
      { harnessType: 'b2b', reason: 'sin agente activo' },
      { harnessType: 'marketing', reason: 'sin agente activo' },
    ],
    note: 'Guardado: intención general y 0 particular(es). Omitido por falta de agente: prospecting, b2b, marketing.',
  });
  assert.match(summary, /Intención general actualizada/);
  assert.match(summary, /Sin particulares aplicadas/);
  assert.match(summary, /Omitidas sin agente activo: prospecting, b2b, marketing/);
  assert.doesNotMatch(summary, /Particulares aplicadas: prospecting/);
});

test('El fallo de tool dice qué no se ejecutó y no filtra el stack', () => {
  const message = describeToolFailureForUser('set_strategy', MOTUSDAO_ERROR);
  assert.match(message, /No se ejecutó set_strategy/);
  assert.match(message, /prospecting/);
  assert.equal(message.includes('[Request ID'), false);
  assert.equal(message.includes('at handler'), false);
});

test('Estados operativos: queued no es running', () => {
  assert.equal(activityStatusLabel('queued'), 'en cola (no iniciada)');
  assert.equal(activityStatusLabel('running'), 'en curso');
  assert.equal(activityStatusLabel('completed'), 'completada');
  assert.equal(activityStatusLabel('failed'), 'fallida');
});

test('La recomendación base coincide con la tarjeta de Team', () => {
  const recommended = recommendHarnesses('Conseguir 100 psicólogos para la founders list en México y LATAM');
  assert.deepEqual(recommended.map((entry) => entry.key), ['marketing', 'prospecting']);
});

test('una petición explícita de investigación recomienda Research primero', () => {
  const recommended = recommendHarnesses(
    'Usa el arnés de Investigación con perfil defi para comparar alternativas con evidencia'
  );
  assert.equal(recommended[0]?.key, 'research');
  assert.notEqual(recommended[0]?.key, 'marketing');
});

test('El prompt del orquestador conoce equipo activo, etapa y capacidades reales', () => {
  const identity = resolveAgentIdentity({
    agentKey: 'swarm-strategy',
    name: 'Orquestador',
    role: 'orchestrator',
    meta: { orchestrator: true },
  });
  const prompt = buildAgentSystemPrompt(identity, {
    sessionId: 'ses_test',
    tools: toolsForAgent(null, { authorized: true, orchestrator: true }),
    activeAgents: MOTUSDAO_AGENTS,
    intentions: {
      strategic: 'Conseguir 100 psicólogos para la founders list en México y LATAM',
      harness: {},
    },
  });

  assert.match(prompt, /Equipo activo en ESTA sesión/);
  assert.match(prompt, /Arneses del catálogo SIN agente activo: support, b2b, prospecting, marketing/);
  assert.match(prompt, /SIN AGENTE ACTIVO/);
  assert.match(prompt, /Etapa: intención definida/);
  assert.match(prompt, /Convex no implica tener un CRM funcional/);
  assert.match(prompt, /No desarrolladas.*CRM/s);
  assert.match(prompt, /Una pregunta informativa .* NO autoriza cambios/s);
  assert.match(prompt, /No uses una escritura para responder una pregunta informativa/);
  assert.match(prompt, /queued.*en cola \(no iniciada\)/s);
  assert.match(prompt, /Recomendación base del sistema/);
  assert.match(prompt, /- marketing —/);
  assert.match(prompt, /set_strategy.*Precondición/s);
});

test('El contrato formatea arnés inactivo y capacidad no desarrollada', () => {
  const text = formatHarnessContracts({
    harnesses: [
      {
        harnessType: 'prospecting',
        label: 'Prospección',
        status: 'not_triggered',
        active: false,
        capabilities: [
          { key: 'github_discovery', label: 'Descubrimiento GitHub', status: 'implemented' },
          { key: 'crm', label: 'CRM', status: 'not_connected' },
        ],
      },
    ],
  });
  assert.match(text, /SIN AGENTE ACTIVO/);
  assert.match(text, /No desarrolladas .*CRM/);
  assert.match(text, /Implementadas \(estáticas\): Descubrimiento GitHub/);
});

test('Las tools de escritura declaran sus precondiciones', () => {
  const strategy = getAgentTool('set_strategy');
  assert.ok(strategy);
  assert.ok(strategy.preconditions?.some((entry) => /pregunta informativa/i.test(entry)));
  assert.ok(strategy.preconditions?.some((entry) => /agente activo/i.test(entry)));
  assert.match(strategy.description, /omiti|omit/i);

  const harnessIntention = getAgentTool('set_harness_intention');
  assert.ok(harnessIntention?.preconditions?.some((entry) => /agente activo/i.test(entry)));

  const activity = getAgentTool('assign_activity');
  assert.ok(activity?.preconditions?.some((entry) => /agente activo/i.test(entry)));
  assert.ok(activity?.preconditions?.some((entry) => /confirmación/i.test(entry)));
});

test('P3.3 — el orquestador conoce el protocolo de delegación y la misión autorizada', () => {
  const identity = resolveAgentIdentity({
    agentKey: 'swarm-strategy',
    name: 'Orquestador',
    role: 'orchestrator',
    meta: { orchestrator: true },
  });
  const prompt = buildAgentSystemPrompt(identity, {
    sessionId: 'ses_test',
    tools: toolsForAgent(null, { authorized: true, orchestrator: true }),
    activeAgents: MOTUSDAO_AGENTS,
    mission: {
      title: 'Cerrar 3 prospectos',
      objective: 'Conseguir tres prospectos válidos',
      status: 'active',
      successCriteria: ['3 registros únicos'],
      authorizations: ['prospección'],
      restrictions: ['sin publicar'],
      authorizedBudgetTokens: 80_000,
      consumedTokens: 5_000,
      reservedTokens: 8_000,
      availableTokens: 67_000,
    },
  });

  assert.match(prompt, /Protocolo de coordinación/);
  assert.match(prompt, /Una tarea de Kanban, un mensaje de inbox o decir .* NO crean un run/s);
  assert.match(prompt, /Cápsula mínima: objetivo concreto/);
  assert.match(prompt, /Si falta trabajo autorizado, delega el siguiente paso/);
  assert.match(prompt, /Misión que gobierna este trabajo/);
  assert.match(prompt, /3 registros únicos/);
  assert.match(prompt, /disponible 67000\/80000/);
  assert.match(prompt, /no amplíes el presupuesto/i);
});

test('D: not_triggered no se presenta como un permiso denegado', () => {
  const text = formatHarnessContracts({
    harnesses: [{
      harnessType: 'support', label: 'Soporte', active: true,
      status: 'partial', startable: [],
      activities: [{ activity: 'support_ticket_triage', status: 'not_triggered', requirements: [] }],
    }],
  });
  assert.match(text, /no recomendada/);
  assert.match(text, /trabajo interno autorizado sigue disponible/);
  assert.doesNotMatch(text, /no ejecutable|config ok/);
});

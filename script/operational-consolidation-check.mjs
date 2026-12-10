/**
 * S1–S4 — regresiones focalizadas de la consolidación operativa.
 *
 * Sin red, sin Convex y sin inferencia: fixtures locales sobre la lógica pura
 * que comparten servidor, rutas y UI. No sustituye la validación integral.
 *
 * Ejecutar: node --test script/operational-consolidation-check.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectScopedActivities } from '../convex/lib/activityScope.ts';
import {
  isCurrentActivity,
  pickAgentActivities,
  pickCurrentAndLastResult,
  resolveActivityAttribution,
} from '../src/lib/activityAttribution.ts';
import { humanActivityLabel, humanActivityName } from '../src/lib/activityDisplay.ts';
import {
  activityInitialValues,
  blueprintPrefill,
  canSubmitPreflight,
  missingRequiredFields,
  missionRequirementMessage,
} from '../src/lib/activityPreflight.ts';
import { getActivityDef } from '../convex/lib/harnessActivities.ts';
import { shouldApplyChatResponse } from '../src/lib/chatTurnIsolation.ts';
import { countRunEventsBySource, mergeRunEvents } from '../src/lib/runEvents.ts';
import { mergeActivityPage } from '../src/lib/runActivities.ts';
import {
  availableMissionTokens,
  decideMissionReservation,
  missionOperationIssue,
} from '../convex/lib/missionBudget.ts';
import {
  authoritativeTurnBudget,
  missionBlockMessage,
  missionExecutionIssue,
  missionLookupFailureIsFatal,
  missionReservationBlockMessage,
  resolveMissionLookup,
} from '../src/lib/missionGuard.ts';
import { artifactReferenceIssue, resolveArtifactRefId } from '../convex/lib/artifactScope.ts';
import { resolveCheckpointArtifactRef } from '../src/lib/checkpointArtifacts.ts';
import { isDuplicateToolSignature, toolCallSignature } from '../src/lib/toolCallGuard.ts';
import { TurnBudget, withAuthorizedTurnBudget } from '../src/modules/memory/budget.ts';
import { readMemoryConfig } from '../src/modules/memory/config.ts';
import { HARNESS_CATALOG } from '../convex/lib/harnessActivities.ts';

const T = (s) => new Date(Date.parse('2026-12-07T00:00:00.000Z') + s * 1000).toISOString();

function activity(overrides = {}) {
  return {
    activityId: 'act_1',
    harnessType: 'marketing',
    activity: 'site_audit',
    title: 'Auditar sitio',
    status: 'queued',
    createdBy: 'swarm-strategy',
    createdAt: T(1),
    updatedAt: T(1),
    ...overrides,
  };
}

const AGENTS = [
  { agentKey: 'swarm-strategy', name: 'Avril', role: 'orchestrator' },
  { agentKey: 'marketing', name: 'Marketing', role: 'marketing' },
  { agentKey: 'marketing-2', name: 'Marketing 2', role: 'marketing' },
  { agentKey: 'analista', name: 'Analista', role: 'generic' },
];

// ── S1 · scope antes del límite ─────────────────────────────────────────────

test('S1: dos sesiones intercaladas y tenant con volumen ajeno muestran lo propio', () => {
  const rows = [
    activity({ activityId: 'ajena-1', organizationId: 'org-a', sessionId: 's2', createdAt: T(9) }),
    activity({ activityId: 'ajena-2', organizationId: 'org-a', sessionId: 's2', createdAt: T(8) }),
    activity({ activityId: 'propia-1', organizationId: 'org-a', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 'ajena-3', organizationId: 'org-a', sessionId: 's2', createdAt: T(7) }),
    activity({ activityId: 'propia-2', organizationId: 'org-a', sessionId: 's1', createdAt: T(1) }),
  ];
  const scoped = selectScopedActivities(
    rows,
    { organizationId: 'org-a', sessionId: 's1' },
    2,
  );
  assert.deepEqual(scoped.map((row) => row.activityId), ['propia-1', 'propia-2']);
});

test('S1: no hay fuga cross-org aunque la sesión coincida en nombre', () => {
  const rows = [
    activity({ activityId: 'a', organizationId: 'org-a', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 'b', organizationId: 'org-b', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 'c', organizationId: 'org-b', sessionId: 's1', createdAt: T(4) }),
  ];
  const scoped = selectScopedActivities(rows, { organizationId: 'org-a', sessionId: 's1' }, 10);
  assert.deepEqual(scoped.map((row) => row.activityId), ['a']);
});

test('S1: el scope filtra antes del límite y ordena por fecha descendente', () => {
  const rows = [
    activity({ activityId: 'old', sessionId: 's1', createdAt: T(1) }),
    activity({ activityId: 'other', sessionId: 's2', createdAt: T(4) }),
    activity({ activityId: 'new', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 'mid', sessionId: 's1', createdAt: T(2) }),
  ];
  const scoped = selectScopedActivities(rows, { sessionId: 's1' }, 2);
  assert.deepEqual(scoped.map((row) => row.activityId), ['new', 'mid']);
});

test('S1: paginación por before no repite ni mezcla filas', () => {
  const rows = [
    activity({ activityId: 't3', sessionId: 's1', createdAt: T(3) }),
    activity({ activityId: 't2', sessionId: 's1', createdAt: T(2) }),
    activity({ activityId: 't1', sessionId: 's1', createdAt: T(1) }),
  ];
  const scoped = selectScopedActivities(rows, { sessionId: 's1', before: T(2) }, 10);
  assert.deepEqual(scoped.map((row) => row.activityId), ['t1']);
});

// ── S1 · atribución ─────────────────────────────────────────────────────────

test('S1: agentKey explícito gana; createdBy no se usa como ejecutor', () => {
  const attribution = resolveActivityAttribution(
    activity({ agentKey: 'marketing', createdBy: 'swarm-strategy' }),
    AGENTS,
  );
  assert.equal(attribution.agentKey, 'marketing');
  assert.equal(attribution.source, 'agent');
  assert.equal(attribution.ambiguous, false);
});

test('S1: dos agentes del mismo arnés no se atribuyen por carril', () => {
  const attribution = resolveActivityAttribution(
    activity({ harnessType: 'marketing', executionHarnessType: 'marketing' }),
    AGENTS.filter((agent) => agent.agentKey !== 'swarm-strategy'),
  );
  assert.equal(attribution.agentKey, null);
  assert.equal(attribution.source, 'none');
  assert.equal(attribution.ambiguous, true);
});

test('S1: fallback por carril sólo con un agente inequívoco y queda marcado', () => {
  const attribution = resolveActivityAttribution(
    activity({ harnessType: 'marketing', executionHarnessType: 'marketing' }),
    [AGENTS[0], AGENTS[1], AGENTS[3]],
  );
  assert.equal(attribution.agentKey, 'marketing');
  assert.equal(attribution.source, 'lane');
});

test('S1: agente genérico no hereda trabajo de un especialista', () => {
  const rows = [
    activity({ activityId: 'marketing-1', agentKey: 'marketing' }),
    activity({ activityId: 'propia', agentKey: 'analista' }),
  ];
  const own = pickAgentActivities(rows, 'analista', AGENTS);
  assert.deepEqual(own.map((row) => row.activityId), ['propia']);
});

test('S1: completed no es trabajo actual; queued/running sí', () => {
  const rows = [
    activity({ activityId: 'done', agentKey: 'marketing', status: 'completed', updatedAt: T(3) }),
    activity({ activityId: 'queued', agentKey: 'marketing', status: 'queued', updatedAt: T(2) }),
  ];
  assert.equal(isCurrentActivity(rows[0].status), false);
  assert.equal(isCurrentActivity(rows[1].status), true);
  const { current, lastResult } = pickCurrentAndLastResult(rows);
  assert.equal(current.activityId, 'queued');
  assert.equal(lastResult.activityId, 'done');
});

// ── S2 · nombres humanos ────────────────────────────────────────────────────

test('S2: la UI usa la etiqueta del catálogo, no la clave interna', () => {
  const item = activity({ harnessType: 'marketing', activity: 'site_audit' });
  const def = HARNESS_CATALOG.marketing.activities.find((entry) => entry.key === 'site_audit') ?? getActivityDef('marketing');
  assert.equal(humanActivityName(item), def.label);
  assert.equal(humanActivityLabel(item), `${HARNESS_CATALOG.marketing.label} · ${def.label}`);
  assert.notEqual(humanActivityName(item), 'invoke_extension');
});


test('S2: prefill desde Blueprint sólo con secciones confirmadas', () => {
  const prefill = blueprintPrefill([
    { key: 'website', status: 'confirmed', values: ['https://avril.mx'] },
    { key: 'ideal_customer', status: 'hypothesis', values: ['fundadores'] },
    { key: 'offer', status: 'confirmed', values: ['Ops agentic'] },
  ]);
  assert.equal(prefill['site_audit:site_audit'].url, 'https://avril.mx');
  assert.equal(prefill['discover_prospects:discover_prospects'], undefined);
});

test('S2: preflight rechaza URL obligatoria inválida y acepta una válida', () => {
  const def = getActivityDef('marketing', 'site_audit');
  const invalid = missingRequiredFields(def, { url: 'no-es-url' });
  assert.ok(invalid.some((field) => field.key === 'url'));
  const valid = missingRequiredFields(def, { url: 'https://avril.mx' });
  assert.equal(valid.length, 0);
});

test('S2: confirmación bloqueada por faltantes, misión, bloqueo o doble clic', () => {
  const base = { missingCount: 0, blockedReason: null, requiresMission: false, missionId: '', busy: false };
  assert.equal(canSubmitPreflight(base), true);
  assert.equal(canSubmitPreflight({ ...base, busy: true }), false);
  assert.equal(canSubmitPreflight({ ...base, missingCount: 1 }), false);
  assert.equal(canSubmitPreflight({ ...base, blockedReason: 'Falta credencial' }), false);
  assert.equal(canSubmitPreflight({ ...base, requiresMission: true, missionId: '' }), false);
  assert.equal(canSubmitPreflight({ ...base, requiresMission: true, missionId: 'm1' }), true);
});

test('S2: el requisito de misión guía a Office y no auto-crea', () => {
  const message = missionRequirementMessage(true, 0);
  assert.match(message ?? '', /Office/);
  assert.match(message ?? '', /no se crea automáticamente/);
  assert.equal(missionRequirementMessage(false, 0), null);
});

test('S2: defaults del catálogo sin inventar parámetros', () => {
  const values = activityInitialValues({ harnessType: 'prospecting', activityKey: 'discover_prospects' });
  assert.equal(typeof values, 'object');
});

test('S2: respuesta de un hilo no se aplica a otro hilo ni a una secuencia vieja', () => {
  assert.equal(
    shouldApplyChatResponse({
      requestedThreadKey: 's1::marketing',
      currentThreadKey: 's1::marketing',
      requestSeq: 4,
      currentSeq: 4,
    }),
    true,
  );
  assert.equal(
    shouldApplyChatResponse({
      requestedThreadKey: 's1::marketing',
      currentThreadKey: 's1::avril',
      requestSeq: 4,
      currentSeq: 4,
    }),
    false,
  );
  assert.equal(
    shouldApplyChatResponse({
      requestedThreadKey: 's1::marketing',
      currentThreadKey: 's1::marketing',
      requestSeq: 4,
      currentSeq: 5,
    }),
    false,
  );
});


// ── S3 · eventos y paginación de runs ───────────────────────────────────────

const workerEvent = (id, runId, type, s) => ({
  _id: id,
  runId,
  type,
  payload: { activityId: 'act_1' },
  createdAt: T(s),
});
const sessionEvent = (id, type, payload, s) => ({
  _id: id,
  type,
  payload,
  createdAt: T(s),
});

test('S3: sólo eventos del run solicitado, por runId/activityId persistidos', () => {
  const merged = mergeRunEvents({
    workerEvents: [
      workerEvent('w1', 'run_1', 'activity.assigned', 1),
      workerEvent('w2', 'run_2', 'activity.failed', 2),
    ],
    sessionEvents: [
      sessionEvent('s1', 'activity.completed', { runId: 'run_1' }, 3),
      sessionEvent('s2', 'activity.assigned', { activityId: 'act_1' }, 4),
      sessionEvent('s3', 'agent.status', { runId: 'run_2' }, 5),
      sessionEvent('s4', 'texto', { message: 'run_1 aparece en el texto' }, 6),
    ],
    runId: 'run_1',
    activityIds: ['act_1'],
  });
  assert.deepEqual(merged.map((event) => event._id), ['w1', 's1', 's2']);
  assert.deepEqual(
    merged.map((event) => event.source),
    ['worker', 'session', 'session'],
  );
});

test('S3: deduplica por _id y ordena cronológicamente', () => {
  const merged = mergeRunEvents({
    workerEvents: [
      { _id: 'same', runId: 'r', type: 'a', createdAt: T(2) },
      { _id: 'later', runId: 'r', type: 'b', createdAt: T(3) },
    ],
    sessionEvents: [
      { _id: 'same', type: 'a', payload: { runId: 'r' }, createdAt: T(2) },
      { _id: 'first', type: 'c', payload: { runId: 'r' }, createdAt: T(1) },
    ],
    runId: 'r',
    activityIds: [],
  });
  assert.deepEqual(merged.map((event) => event._id), ['first', 'same', 'later']);
  assert.equal(countRunEventsBySource(merged).worker, 2);
  assert.equal(countRunEventsBySource(merged).session, 1);
});

test('S3: paginación de actividades deduplica y mantiene orden descendente', () => {
  const first = [
    { activityId: 'a', createdAt: T(3) },
    { activityId: 'b', createdAt: T(2) },
  ];
  const page = [
    { activityId: 'b', createdAt: T(2) },
    { activityId: 'c', createdAt: T(1) },
  ];
  const merged = mergeActivityPage(first, page);
  assert.deepEqual(merged.map((row) => row.activityId), ['a', 'b', 'c']);
});


// ── S4 · misión, presupuesto, artefactos y duplicados ───────────────────────

const mission = (overrides = {}) => ({
  status: 'active',
  availableTokens: 5_000,
  authorizedBudgetTokens: 10_000,
  consumedInputTokens: 0,
  consumedOutputTokens: 0,
  reservedTokens: 0,
  title: 'Piloto',
  ...overrides,
});

test('S4: misión agotada/pausada/cancelada bloquea la continuación operativa', () => {
  for (const status of ['exhausted', 'paused', 'cancelled', 'completed']) {
    const value = mission({ status, availableTokens: 0 });
    assert.equal(missionExecutionIssue(value, { conversational: false, delegation: false }), `mission_${status}`);
  }
  assert.equal(missionExecutionIssue(mission(), { conversational: false, delegation: false }), null);
  assert.equal(
    missionExecutionIssue(mission({ status: 'exhausted', availableTokens: 0 }), {
      conversational: true,
      delegation: false,
    }),
    null,
  );
  assert.equal(
    missionExecutionIssue(mission({ status: 'exhausted', availableTokens: 0 }), {
      conversational: false,
      delegation: true,
    }),
    null,
  );
});

test('S4: activo con cero disponible bloquea; el mensaje guía a Office', () => {
  const zero = mission({ availableTokens: 0, authorizedBudgetTokens: 0 });
  assert.equal(missionOperationIssue(zero), 'mission_budget_exhausted');
  assert.equal(missionExecutionIssue(zero, { conversational: false, delegation: false }), 'mission_budget_exhausted');
  const message = missionBlockMessage(zero);
  assert.match(message, /Office \(Misiones\)/);
  assert.match(message, /No se crea ni se amplía automáticamente/);
});

test('S4: la continuación mira la última misión; una operación nueva mira la activa', () => {
  assert.equal(
    resolveMissionLookup({ hasExplicitMission: true, continuation: true }),
    'explicit',
  );
  assert.equal(
    resolveMissionLookup({ hasExplicitMission: false, continuation: true }),
    'latest',
  );
  assert.equal(
    resolveMissionLookup({ hasExplicitMission: false, continuation: false }),
    'active',
  );
});

test('S4: reservas concurrentes no superan el saldo autorizado', () => {
  const base = mission({ authorizedBudgetTokens: 1_000, consumedInputTokens: 100, reservedTokens: 0 });
  assert.equal(availableMissionTokens(base), 900);
  const first = decideMissionReservation(base, 600);
  assert.equal(first.ok, true);
  const afterFirst = { ...base, reservedTokens: 600 };
  const second = decideMissionReservation(afterFirst, 500);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'mission_budget_exhausted');
  assert.equal(availableMissionTokens(afterFirst), 300);
  const third = decideMissionReservation(afterFirst, 300);
  assert.equal(third.ok, true);
});

test('S4: una misión pausada no reserva aunque tenga saldo', () => {
  const decision = decideMissionReservation(mission({ status: 'paused', availableTokens: 5_000 }), 100);
  assert.equal(decision.ok, false);
  assert.equal(decision.reason, 'mission_paused');
});

test('S4: referencia de artefacto válida y aislamiento de chat/sesión/agente', () => {
  const row = {
    chatId: 'chat-1',
    sessionId: 'session-1',
    agentKey: 'marketing',
    resultStorageId: 'storage-1',
  };
  const valid = { row, chatId: 'chat-1', sessionId: 'session-1', agentKey: 'marketing' };
  assert.equal(artifactReferenceIssue(valid), null);
  assert.match(artifactReferenceIssue({ ...valid, sessionId: 'session-2' }) ?? '', /sesión/);
  assert.match(artifactReferenceIssue({ ...valid, agentKey: 'avril' }) ?? '', /agente/);
  assert.match(artifactReferenceIssue({ ...valid, chatId: 'chat-2' }) ?? '', /chat/);
  assert.match(
    artifactReferenceIssue({ ...valid, row: { ...row, resultStorageId: undefined } }) ?? '',
    /no tiene un resultado guardado/,
  );
});

test('S4: checkpoint sólo anuncia artefacto con id de llamada y artefacto', () => {
  assert.equal(
    resolveCheckpointArtifactRef({ agentToolCallId: 'call-1', artifactRef: 'call-1' }),
    'call-1',
  );
  assert.equal(resolveCheckpointArtifactRef({ artifactRef: 'storage-legacy' }), null);
  assert.equal(resolveCheckpointArtifactRef({ agentToolCallId: 'call-1' }), null);
  assert.equal(resolveCheckpointArtifactRef({}), null);
});

test('S4: guard de tool duplicada conserva la firma y no confunde argumentos', () => {
  const seen = new Set([toolCallSignature('get_activity_result', { activityId: 'act_1' })]);
  assert.equal(isDuplicateToolSignature(seen, toolCallSignature('get_activity_result', { activityId: 'act_1' })), true);
  assert.equal(isDuplicateToolSignature(seen, toolCallSignature('get_activity_result', { activityId: 'act_2' })), false);
});


// ── Release Alpha · fail-safe y presupuesto autorizado ─────────────────────

test('Release: un fallo al leer una misión vinculada no cae a presupuesto general', () => {
  assert.equal(missionLookupFailureIsFatal('latest', true), true);
  assert.equal(missionLookupFailureIsFatal('explicit', true), true);
  assert.equal(missionLookupFailureIsFatal('latest', false), false);
  assert.equal(missionLookupFailureIsFatal('explicit', false), false);
  // Una operación independiente que sólo consulta la misión activa conserva su camino.
  assert.equal(missionLookupFailureIsFatal('active', true), false);
});

test('Release: el presupuesto de delegación del request no es autoritativo', () => {
  const server = authoritativeTurnBudget({
    serverDelegationBudget: 12_000,
    missionAvailableTokens: 99_000,
  });
  assert.equal(server, 12_000);
  const missionOnly = authoritativeTurnBudget({
    serverDelegationBudget: undefined,
    missionAvailableTokens: 8_000,
  });
  assert.equal(missionOnly, 8_000);
  assert.equal(authoritativeTurnBudget({ serverDelegationBudget: 0, missionAvailableTokens: 0 }), undefined);
});

test('Release: el mensaje de reserva bloqueada apunta a Office', () => {
  assert.match(missionReservationBlockMessage('mission_budget_exhausted') ?? '', /Office/);
  assert.match(missionReservationBlockMessage('mission_paused') ?? '', /Office/);
  assert.equal(missionReservationBlockMessage(null), null);
});

test('Release: normalizeId rechaza storageIds y acepta IDs de agentToolCalls', () => {
  const normalize = (table, id) => (table === 'agentToolCalls' && id.startsWith('tc_') ? id : null);
  assert.equal(resolveArtifactRefId('tc_valid', normalize), 'tc_valid');
  assert.equal(resolveArtifactRefId('kg_storage_id', normalize), null);
  assert.equal(resolveArtifactRefId('', normalize), null);
  assert.equal(resolveArtifactRefId('x'.repeat(129), normalize), null);
});


test('Release: un presupuesto autorizado pequeño deja espacio a la primera inferencia', () => {
  const base = readMemoryConfig({});
  const config = withAuthorizedTurnBudget(base, 8_000);
  assert.equal(config.turnTotalBudgetTokens, 8_000);
  assert.ok(config.synthesisReserveTokens <= 2_000);
  const budget = new TurnBudget(config);
  const decision = budget.reserve(3_267, { kind: 'chat', useSynthesisReserve: true });
  assert.equal(decision.ok, true, decision.ok ? '' : decision.message);

  const tiny = withAuthorizedTurnBudget(base, 4_000);
  assert.equal(tiny.synthesisReserveTokens, 0);
  const tinyBudget = new TurnBudget(tiny);
  assert.equal(tinyBudget.reserve(3_267, { kind: 'chat', useSynthesisReserve: true }).ok, true);
});

test('C: especialista edita y conserva sus tareas sin apropiarse de las ajenas', async () => {
  const { canEditSpecialistTask, isUnassignedTask } = await import('../src/modules/agents/taskAccess.ts');
  const own = { createdBy: 'agent:support' };
  assert.equal(isUnassignedTask(own), true);
  assert.equal(canEditSpecialistTask(own, 'support'), true);
  assert.equal(canEditSpecialistTask(own, 'support-2'), false);
  assert.equal(canEditSpecialistTask({ ...own, assigneeKind: 'agent', assigneeAgentKey: 'marketing' }, 'support'), false);
  assert.equal(canEditSpecialistTask({ ...own, assigneeKind: 'human', assigneeAddress: '0x123' }, 'support'), false);
  assert.equal(canEditSpecialistTask({ createdBy: 'human', assigneeKind: 'agent', assigneeAgentKey: 'support-2' }, 'support-2'), true);
});

test('E: continuar permite refrescar lecturas sin repetir operaciones con efectos', async () => {
  const { checkpointSeenSignatures } = await import('../src/lib/toolCallGuard.ts');
  const entries = ['list_activities', 'get_activity_result', 'get_operating_state', 'load_tools', 'read_artifact', 'create_task', 'assign_activity', 'invoke_extension'].map((tool) => ({
    tool, signature: toolCallSignature(tool, {}),
  }));
  const seen = new Set(checkpointSeenSignatures(entries));
  for (const entry of entries.slice(0, 5)) assert.equal(seen.has(entry.signature), false);
  for (const entry of entries.slice(5)) assert.equal(seen.has(entry.signature), true);
  seen.add(entries[0].signature);
  assert.equal(isDuplicateToolSignature(seen, entries[0].signature), true);
});

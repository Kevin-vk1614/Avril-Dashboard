import assert from 'node:assert/strict';
import test from 'node:test';
import { budgetClosingText, isPendingCapabilityOutcome, pendingCapabilityClosingText } from '../src/modules/agents/turnClosing.ts';

test('detecta capacidades en cola o en curso, no completadas', () => {
  assert.equal(isPendingCapabilityOutcome('invoke_extension', { status: 'queued' }), true);
  assert.equal(isPendingCapabilityOutcome('get_activity_result', { status: 'running' }), true);
  assert.equal(isPendingCapabilityOutcome('delegate_to_agent', { status: 'queued' }), true);
  assert.equal(isPendingCapabilityOutcome('delegate_to_agent', { status: 'completed' }), false);
  assert.equal(isPendingCapabilityOutcome('invoke_extension', { status: 'completed' }), false);
  assert.equal(isPendingCapabilityOutcome('list_agents', { status: 'queued' }), false);
});

test('el cierre en cola es humano, incluye IDs y no afirma ejecución', () => {
  const text = pendingCapabilityClosingText('invoke_extension', { status: 'queued', activityId: 'act_1', runId: 'run_1' });
  assert.match(text, /act_1/);
  assert.match(text, /run_1/);
  assert.match(text, /No la presento como completada/);
  assert.match(text, /en cola/);
});

test('el cierre de una delegación pendiente incluye delegationId y no la declara completada', () => {
  const text = pendingCapabilityClosingText('delegate_to_agent', {
    status: 'queued',
    _id: 'delegation_1',
    childAgentKey: 'prospecting',
    activityId: 'act_1',
  });
  assert.match(text, /delegation_1/);
  assert.match(text, /@prospecting/);
  assert.match(text, /No la presento como completada/);
  assert.doesNotMatch(text, /completada con éxito/i);
});

test('el cierre por presupuesto explica el motivo y conserva el último resultado', () => {
  const text = budgetClosingText('Resultado real de la lectura.', 'turn_budget');
  assert.match(text, /Resultado real de la lectura/);
  assert.match(text, /presupuesto de contexto/);
  assert.match(text, /pídeme continuar/i);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readMemoryConfig } from '../src/modules/memory/config.ts';
import { TurnBudget } from '../src/modules/memory/budget.ts';

test('48k se mantiene y la reserva de síntesis se aparta', () => {
  const config = readMemoryConfig({});
  assert.equal(config.turnInputBudgetTokens, 48_000);
  assert.equal(config.synthesisReserveTokens, 8_000);
  const budget = new TurnBudget(config);
  budget.reserve(12_000);
  budget.record(12_000, 100, 12_000);

  // 12k + 9k + 8k = 29k: cabe.
  assert.equal(budget.reserve(9_000, { kind: 'tool_followup', useSynthesisReserve: true }).ok, true);
  budget.record(9_000, 100, 9_000);
  // 21k + 9k + 8k = 38k: cabe.
  assert.equal(budget.reserve(9_000, { kind: 'tool_followup', useSynthesisReserve: true }).ok, true);
  budget.record(9_000, 100, 9_000);
  // 30k + 9k + 8k = 47k: cabe.
  assert.equal(budget.reserve(9_000, { kind: 'tool_followup', useSynthesisReserve: true }).ok, true);
  budget.record(9_000, 100, 9_000);
  // 39k + 9k + 8k = 56k: no cabe; quedan 9k para sintetizar.
  assert.equal(budget.reserve(9_000, { kind: 'tool_followup', useSynthesisReserve: true }).ok, false);
  assert.equal(budget.reserve(8_000, { kind: 'synthesis' }).ok, true);
  assert.equal(budget.inputTokens, 39_000);
  assert.equal(budget.synthesisReserveTokens, 8_000);
});

test('la estimación se calibra con usage real sin volverse optimista', () => {
  const config = readMemoryConfig({});
  const budget = new TurnBudget(config);
  budget.reserve(10_000);
  budget.record(15_000, 100, 10_000); // el real fue 1.5x
  assert.ok(budget.calibrationRatio >= 1.5);
  const decision = budget.reserve(10_000, { kind: 'tool_followup', useSynthesisReserve: true });
  // 15k + 15k calibrados + 8k reserva = 38k: cabe, pero se usa el real.
  assert.equal(decision.ok, true);
  budget.record(15_000, 100, 10_000);
  // 30k + 15k + 8k = 53k: debe bloquear.
  assert.equal(budget.reserve(10_000, { kind: 'tool_followup', useSynthesisReserve: true }).ok, false);
});

test('sin reserva explícita el comportamiento previo no cambia', () => {
  const config = readMemoryConfig({});
  const budget = new TurnBudget(config);
  budget.reserve(12_000);
  budget.record(12_000, 100, 12_000);
  const decision = budget.reserve(9_000);
  assert.equal(decision.ok, true);
});

test('P3.2 — el presupuesto autorizado acota input + output del run', () => {
  const config = { ...readMemoryConfig({}), turnTotalBudgetTokens: 3_000 };
  const budget = new TurnBudget(config);
  budget.reserve(1_000);
  budget.record(1_000, 1_200, 1_000); // total 2.200
  assert.equal(budget.remainingTotalTokens, 800);
  // 2.200 + 900 = 3.100 > 3.000: no cabe.
  assert.equal(budget.reserve(900).ok, false);
  // 2.200 + 700 = 2.900: cabe.
  assert.equal(budget.reserve(700).ok, true);
  budget.record(700, 100, 700); // total 3.000
  assert.equal(budget.remainingTotalTokens, 0);
  assert.equal(budget.reserve(1).ok, false);
});

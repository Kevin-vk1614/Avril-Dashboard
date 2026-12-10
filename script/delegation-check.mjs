import test from 'node:test';
import assert from 'node:assert/strict';
import { getAgentTool, isDirectWrite, isToolAllowedForAgent, toolsForAgent } from '../src/modules/agents/toolCatalog.ts';
import { selectAgentTools } from '../src/modules/agents/toolSelection.ts';
import { isChatOfDelegation, isHumanAgentChat, isRunChat } from '../convex/lib/chatScope.ts';

test('delegate_to_agent existe solo para el orquestador', () => {
  assert.ok(getAgentTool('delegate_to_agent'));
  assert.equal(isToolAllowedForAgent('delegate_to_agent', null, { orchestrator: true }), true);
  assert.equal(isToolAllowedForAgent('delegate_to_agent', 'prospecting', { orchestrator: false }), false);
  assert.equal(toolsForAgent('prospecting', { authorized: true }).some((tool) => tool.name === 'delegate_to_agent'), false);
});

test('delegación es escritura directa y se selecciona en el set mínimo', () => {
  assert.equal(isDirectWrite('delegate_to_agent'), true);
  assert.equal(isDirectWrite('cancel_delegation'), true);
  assert.equal(getAgentTool('get_delegation_result')?.kind, 'read');
  const selected = selectAgentTools({
    allTools: toolsForAgent(null, { authorized: true, orchestrator: true }),
    harnessType: null,
    orchestrator: true,
  });
  assert.ok(selected.some((tool) => tool.name === 'delegate_to_agent'));
  assert.ok(selected.some((tool) => tool.name === 'get_delegation_result'));
  assert.ok(selected.some((tool) => tool.name === 'cancel_delegation'));
  assert.ok(selected.length <= 14);
});

test('el hijo no puede delegar ni cancelar su propio run', () => {
  const childTools = toolsForAgent('prospecting', { authorized: true }).map((tool) => tool.name);
  assert.equal(childTools.includes('delegate_to_agent'), false);
  assert.equal(childTools.includes('cancel_delegation'), false);
  assert.equal(childTools.includes('get_delegation_result'), false);
});

test('un chat operativo nunca se confunde con la conversación humana', () => {
  const human = { kind: 'agent', orchestrationSessionId: 's1', agentKey: 'prospecting' };
  const runA = { ...human, runOfDelegationId: 'delegation_a' };
  const runB = { ...human, runOfDelegationId: 'delegation_b' };

  assert.equal(isHumanAgentChat(human), true);
  assert.equal(isRunChat(human), false);
  assert.equal(isHumanAgentChat(runA), false);
  assert.equal(isRunChat(runA), true);
  assert.equal(isChatOfDelegation(runA, 'delegation_a'), true);
  assert.equal(isChatOfDelegation(runA, 'delegation_b'), false);
  assert.equal(isChatOfDelegation(human, 'delegation_a'), false);
  assert.equal(isChatOfDelegation(runB, 'delegation_a'), false);
});

test('un chat de arquitecto no es un chat operativo ni humano de agente', () => {
  const architect = { kind: 'architect' };
  assert.equal(isHumanAgentChat(architect), false);
  assert.equal(isRunChat(architect), false);
});

/**
 * Eventos SIMULADOS para ensayar la interfaz de Runs sin backend ni llamadas reales (S01 · Kevin).
 * Todos llevan isMock: true y la UI los muestra bajo un aviso explícito de «simulado».
 * No se escriben en ningún lado, no hacen red y NO simulan un proveedor alternativo (Brave).
 */

import type { RunEventLike } from './agentExtensionsView.ts';

const BASE = Date.parse('2026-12-01T12:00:00.000Z');
const at = (s: number) => new Date(BASE + s * 1000).toISOString();

export function simulatedRunEvents(agentKey: string): RunEventLike[] {
  const common = {
    agentKey,
    extensionId: 'ext-valeria-youcom',
    extensionName: 'You.com Free',
    tool: 'you-search',
    provider: 'you.com',
    harnessOrigin: 'SIMULADO · ejemplo de interfaz',
    isMock: true,
  };
  return [
    {
      _id: 'sim-ok',
      type: 'tool.call.completed',
      runId: 'sim-run-1',
      createdAt: at(1),
      payload: { ...common, httpStatus: 200, requestId: 'sim-req-001', latencyMs: 412, output: { resultados: 3, ejemplo: 'Resultado de ejemplo (no real).' } },
    },
    {
      // completed + HTTP 200, pero el proveedor reportó rate limit -> la UI debe mostrarlo como ERROR
      _id: 'sim-rate',
      type: 'tool.call.completed',
      runId: 'sim-run-2',
      createdAt: at(2),
      payload: { ...common, httpStatus: 200, errorKind: 'rate_limited', errorSource: 'provider', requestId: 'sim-req-002', latencyMs: 188, output: { mensaje: 'rate limited (simulado)' } },
    },
    {
      _id: 'sim-auth',
      type: 'error.reported',
      runId: 'sim-run-3',
      createdAt: at(3),
      payload: { ...common, status: 'FAILED', httpStatus: 401, errorKind: 'auth', errorSource: 'provider', rpcCode: -32001, code: 'EXECUTION_ERROR', reason: 'Autenticación rechazada por el proveedor (simulado).' },
    },
    {
      _id: 'sim-blocked',
      type: 'error.reported',
      runId: 'sim-run-4',
      createdAt: at(4),
      payload: { ...common, status: 'BLOCKED', code: 'EXTENSION_DISABLED', reason: 'Extensión deshabilitada para este agente (simulado).' },
    },
  ];
}

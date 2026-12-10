import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, requireDashboardToken, swarmyOperatorStatus } from '@/src/lib/apiSecurity';
import {
  getOrchestrationSession,
  listOrchestrationAgents,
  setSessionOrchestrator,
  updateOrchestrationAgentStatus,
} from '@/src/lib/convexServer';
import { disconnectEnterpriseSeat, isEnterpriseConnectorConfigured } from '@/src/lib/enterpriseConnector';

export const dynamic = 'force-dynamic';

const SAFE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

function metaOf(meta: unknown): Record<string, unknown> {
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : {};
}

export async function POST(req: Request) {
  try {
    if (!requireDashboardToken(req)) {
      return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 });
    }
    if (swarmyOperatorStatus(req) !== 'ok') {
      return NextResponse.json(
        { ok: false, error: { code: 'OPERATOR_REQUIRED', message: 'Se requiere operador.' } },
        { status: 403 }
      );
    }
    if (hitRateLimit(`agents:disconnect:${getClientIp(req)}`, 30)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const sessionId = String(body?.sessionId || '').trim();
    const agentKey = String(body?.agentKey || '').trim();
    if (!SAFE_ID.test(sessionId) || !SAFE_ID.test(agentKey)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId/agentKey inválidos' } },
        { status: 400 }
      );
    }

    const agents = await listOrchestrationAgents({ sessionId });
    const agent = agents.find((entry: any) => entry.agentKey === agentKey);
    if (!agent) {
      return NextResponse.json(
        { ok: false, error: { code: 'AGENT_NOT_FOUND', message: 'El agente no pertenece a la sesión.' } },
        { status: 404 }
      );
    }

    const meta = metaOf(agent.meta);
    const external = metaOf(meta.external);
    const companyId = typeof external.companyId === 'string' ? external.companyId : '';
    if (!companyId) {
      return NextResponse.json(
        { ok: false, error: { code: 'NOT_EXTERNAL', message: 'El agente no es externo.' } },
        { status: 409 }
      );
    }

    if (isEnterpriseConnectorConfigured()) {
      const result = await disconnectEnterpriseSeat({ companyId, sessionId, agentKey });
      if (!result.ok) {
        return NextResponse.json(
          { ok: false, error: { code: 'DISCONNECT_FAILED', message: result.error } },
          { status: 502 }
        );
      }
    }

    await updateOrchestrationAgentStatus({
      sessionId,
      agentKey,
      status: 'blocked',
      meta: { ...meta, external: { ...external, connected: false } },
    });

    const session = await getOrchestrationSession({ sessionId });
    if ((session as any)?.orchestratorAgentKey === agentKey) {
      await setSessionOrchestrator({ sessionId, agentKey: null });
    }

    return NextResponse.json({ ok: true, agentKey, companyId, disconnected: true });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) } },
      { status: 500 }
    );
  }
}

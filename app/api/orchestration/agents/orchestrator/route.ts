import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, requireDashboardToken, swarmyOperatorStatus } from '@/src/lib/apiSecurity';
import { listOrchestrationAgents, setSessionOrchestrator } from '@/src/lib/convexServer';

export const dynamic = 'force-dynamic';

const SAFE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;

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
    if (hitRateLimit(`agents:orchestrator:${getClientIp(req)}`, 60)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const sessionId = String(body?.sessionId || '').trim();
    const raw = body?.agentKey;
    const agentKey = raw === null || raw === undefined || raw === '' ? null : String(raw).trim();

    if (!SAFE_ID.test(sessionId) || (agentKey && !SAFE_ID.test(agentKey))) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId/agentKey inválidos' } },
        { status: 400 }
      );
    }

    if (agentKey) {
      const agents = await listOrchestrationAgents({ sessionId });
      if (!agents.some((agent: any) => agent.agentKey === agentKey)) {
        return NextResponse.json(
          { ok: false, error: { code: 'AGENT_NOT_FOUND', message: 'El agente no pertenece a la sesión.' } },
          { status: 404 }
        );
      }
    }

    const result = await setSessionOrchestrator({ sessionId, agentKey });
    return NextResponse.json({ ok: true, orchestratorAgentKey: result.orchestratorAgentKey });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) } },
      { status: 500 }
    );
  }
}

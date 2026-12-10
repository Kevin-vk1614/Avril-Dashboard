import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, requireDashboardToken, swarmyOperatorStatus } from '@/src/lib/apiSecurity';
import { getOrchestrationSession, listOrchestrationAgents } from '@/src/lib/convexServer';
import { isEnterpriseConnectorConfigured, listEnterpriseSeats } from '@/src/lib/enterpriseConnector';
import { readActiveOrg } from '@/src/lib/orgSession';
import { resolveExternalSeatRef } from '@/src/modules/agents/agentPersonas';

export const dynamic = 'force-dynamic';

function metaOf(agent: { meta?: unknown }): Record<string, unknown> {
  return agent.meta && typeof agent.meta === 'object' && !Array.isArray(agent.meta)
    ? (agent.meta as Record<string, unknown>)
    : {};
}

export async function GET(req: Request) {
  try {
    // Un miembro del workspace activo puede ver el equipo; el token legacy se
    // mantiene como vía alternativa para automatizaciones.
    const org = readActiveOrg(req);
    if (!org) {
      if (!requireDashboardToken(req)) {
        return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 });
      }
      if (swarmyOperatorStatus(req) !== 'ok') {
        return NextResponse.json(
          { ok: false, error: { code: 'OPERATOR_REQUIRED', message: 'Se requiere operador.' } },
          { status: 403 }
        );
      }
    }
    if (hitRateLimit(`agents:available:${getClientIp(req)}`, 120)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }

    const { searchParams } = new URL(req.url);
    const sessionId = searchParams.get('sessionId')?.trim();
    if (!sessionId) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId requerido' } },
        { status: 400 }
      );
    }

    const session = await getOrchestrationSession({ sessionId });
    if (!session) {
      return NextResponse.json(
        { ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Sesión inexistente' } },
        { status: 404 }
      );
    }

    if (!isEnterpriseConnectorConfigured()) {
      return NextResponse.json({
        ok: true,
        configured: false,
        seats: [],
        agents: [],
        orchestratorAgentKey: (session as any).orchestratorAgentKey ?? null,
      });
    }

    const [seatsResult, agents] = await Promise.all([
      listEnterpriseSeats(),
      listOrchestrationAgents({ sessionId }),
    ]);

    // El conector Enterprise es opcional: si falla, igual se devuelven los
    // agentes de la sesión para poder constituir el equipo nativo.
    const seats = seatsResult.ok ? seatsResult.data.seats : [];
    const connectorError = seatsResult.ok ? null : seatsResult.error;

    return NextResponse.json({
      ok: true,
      configured: seatsResult.ok,
      connectorError,
      seats,
      orchestratorAgentKey: (session as any).orchestratorAgentKey ?? null,
      agents: agents.map((agent: any) => {
        const meta = metaOf(agent);
        const external =
          meta.external && typeof meta.external === 'object' ? (meta.external as Record<string, unknown>) : null;
        return {
          agentKey: agent.agentKey,
          name: agent.name,
          role: agent.role ?? null,
          status: agent.status,
          external: external
            ? {
                source: external.source ?? null,
                engine: external.engine ?? null,
                companyId: external.companyId ?? null,
                connected: external.connected !== false,
                seatRef: external.seatRef ?? null,
              }
            : null,
        };
      }),
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) } },
      { status: 500 }
    );
  }
}

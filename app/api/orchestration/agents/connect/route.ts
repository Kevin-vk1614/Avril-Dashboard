import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, requireDashboardToken, swarmyOperatorStatus } from '@/src/lib/apiSecurity';
import {
  getOrchestrationSession,
  listOrchestrationAgents,
  setSessionOrchestrator,
  updateOrchestrationAgentStatus,
  upsertOrchestrationAgents,
} from '@/src/lib/convexServer';
import { connectEnterpriseSeat, isEnterpriseConnectorConfigured, listEnterpriseSeats } from '@/src/lib/enterpriseConnector';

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
    if (hitRateLimit(`agents:connect:${getClientIp(req)}`, 30)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }

    const body = await req.json().catch(() => ({}));
    const sessionId = String(body?.sessionId || '').trim();
    const companyId = String(body?.companyId || '').trim();
    const role = body?.role === 'orchestrator' ? 'orchestrator' : 'worker';
    const move = body?.move === true;

    if (!SAFE_ID.test(sessionId) || !SAFE_ID.test(companyId)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId/companyId inválidos' } },
        { status: 400 }
      );
    }
    if (!isEnterpriseConnectorConfigured()) {
      return NextResponse.json(
        { ok: false, error: { code: 'CONNECTOR_NOT_CONFIGURED', message: 'Conector Enterprise no configurado.' } },
        { status: 503 }
      );
    }

    const session = await getOrchestrationSession({ sessionId });
    if (!session) {
      return NextResponse.json(
        { ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Sesión inexistente' } },
        { status: 404 }
      );
    }

    const seatsResult = await listEnterpriseSeats();
    if (!seatsResult.ok) {
      return NextResponse.json(
        { ok: false, error: { code: 'CONNECTOR_FAILED', message: seatsResult.error } },
        { status: 502 }
      );
    }
    const seat = seatsResult.data.seats.find((entry) => entry.companyId === companyId);
    if (!seat) {
      return NextResponse.json(
        { ok: false, error: { code: 'SEAT_NOT_FOUND', message: `Seat ${companyId} no disponible.` } },
        { status: 404 }
      );
    }
    if (seat.status !== 'ready') {
      return NextResponse.json(
        { ok: false, error: { code: 'SEAT_NOT_READY', message: `Seat ${companyId} en estado ${seat.status}.` } },
        { status: 409 }
      );
    }

    const agentKey = `ent:${companyId}`;
    const binding = seat.binding;
    if (binding && binding.sessionId !== sessionId && !move) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'SEAT_IN_ANOTHER_SESSION',
            message: 'El agente ya está conectado a otra sesión. Confirma "mover" para revocar el acceso anterior.',
          },
          binding,
        },
        { status: 409 }
      );
    }

    const connected = await connectEnterpriseSeat({ companyId, sessionId, agentKey });
    if (!connected.ok) {
      return NextResponse.json(
        { ok: false, error: { code: 'CONNECT_FAILED', message: connected.error } },
        { status: 502 }
      );
    }

    // Mover: revocar el acceso anterior una vez que el nuevo quedó aplicado.
    if (binding && binding.sessionId !== sessionId) {
      try {
        const oldAgents = await listOrchestrationAgents({ sessionId: binding.sessionId });
        const previous = oldAgents.find((agent: any) => agent.agentKey === binding.agentKey);
        if (previous) {
          const previousMeta = metaOf(previous.meta);
          await updateOrchestrationAgentStatus({
            sessionId: binding.sessionId,
            agentKey: previous.agentKey,
            status: 'blocked',
            meta: {
              ...previousMeta,
              external: { ...metaOf(previousMeta.external), connected: false },
            },
          });
        }
        const oldSession = await getOrchestrationSession({ sessionId: binding.sessionId });
        if ((oldSession as any)?.orchestratorAgentKey === binding.agentKey) {
          await setSessionOrchestrator({ sessionId: binding.sessionId, agentKey: null });
        }
      } catch {
        // El acceso nuevo ya está aplicado; la limpieza del anterior no debe romper la conexión.
      }
    }

    const name = `Enterprise · ${companyId}`;
    await upsertOrchestrationAgents({
      sessionId,
      agents: [
        {
          agentKey,
          name,
          role,
          status: 'idle',
          meta: {
            external: {
              connector: 'enterprise-launcher',
              source: 'enterprise',
              engine: 'hermes',
              seatRef: connected.data.seatRef,
              companyId,
              connected: true,
              // Nueva sesión de runtime en cada conexión: nace después de que el
              // conector confirmó que el MCP está cargado (evita tools cacheadas).
              runtimeEpoch: Date.now(),
            },
          },
        },
      ],
    });

    if (role === 'orchestrator') {
      await setSessionOrchestrator({ sessionId, agentKey });
    }

    return NextResponse.json({
      ok: true,
      agent: { agentKey, name, role },
      seatRef: connected.data.seatRef,
      moved: Boolean(binding && binding.sessionId !== sessionId),
      orchestratorAgentKey: role === 'orchestrator' ? agentKey : null,
    });
  } catch (err) {
    return NextResponse.json(
      { ok: false, error: { code: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : String(err) } },
      { status: 500 }
    );
  }
}

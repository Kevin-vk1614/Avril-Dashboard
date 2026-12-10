import { NextResponse } from 'next/server';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { resetAgentChatContext, restoreAgentChatContext } from '@/src/lib/convexServer';
import { errorResponse, guardRequest, isSafeId } from '@/src/lib/swarmyServer';

/**
 * POST /api/orchestration/agent-chat/reset
 *
 * Reinicia SOLO el contexto conversacional del agente seleccionado. No borra
 * mensajes, resúmenes ni checkpoints: mueve la época del chat y los lectores
 * excluyen todo lo anterior. Con `restore: true`, retira esa época y vuelve a
 * cargar el contexto anterior. No toca Blueprint, intención, equipo, misiones,
 * presupuesto, actividades ni Data.
 */
export async function POST(req: Request) {
  const denied = guardRequest(req, 'agent-chat-reset', 30);
  if (denied) return denied;

  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite reiniciar el contexto del chat.');

  try {
    const body = (await req.json().catch(() => ({}))) as {
      sessionId?: string;
      agentKey?: string;
      restore?: boolean;
    };
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
    const agentKey = typeof body.agentKey === 'string' ? body.agentKey.trim() : '';
    const restore = body.restore === true;
    if (!isSafeId(sessionId) || !isSafeId(agentKey)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId y agentKey son obligatorios.' } },
        { status: 400 }
      );
    }
    if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) {
      return forbiddenResponse();
    }

    const result = restore
      ? await restoreAgentChatContext({ sessionId, agentKey })
      : await resetAgentChatContext({ sessionId, agentKey });
    if (!result.ok) {
      if (result.reason === 'turn_running') {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: 'TURN_RUNNING',
              message:
                'Hay un turno en ejecución. Espera a que termine o detenlo con el botón de detener antes de reiniciar el contexto.',
            },
          },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { ok: false, error: { code: 'CHAT_NOT_FOUND', message: 'El agente todavía no tiene un chat.' } },
        { status: 404 }
      );
    }

    if ('restoredAt' in result) {
      return NextResponse.json({ ok: true, restoredAt: result.restoredAt });
    }
    return NextResponse.json({ ok: true, resetAt: result.resetAt });
  } catch (err) {
    return errorResponse(err, 'AGENT_CHAT_RESET_FAILED');
  }
}

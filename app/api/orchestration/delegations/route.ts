import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import {
  getDelegationChat,
  getOrchestrationSession,
  listAgentToolCalls,
  listMessages,
} from '@/src/lib/convexServer';
import { getLatestAgentCheckpoint } from '@/src/lib/checkpointServer';
import { listAgentDelegations } from '@/src/lib/delegationServer';

/**
 * GET /api/orchestration/delegations?sessionId=
 *   → lista de delegaciones de la sesión (Office).
 *
 * GET /api/orchestration/delegations?sessionId=&delegationId=
 *   → detalle recuperable de UN run: delegación, chat operativo, mensajes,
 *     tool calls y checkpoint. Es el transcript del run, NO el chat humano.
 */
export async function GET(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) {
    return NextResponse.json({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere organización.' } }, { status: 401 });
  }
  const params = new URL(req.url).searchParams;
  const sessionId = params.get('sessionId')?.trim();
  const delegationId = params.get('delegationId')?.trim();
  if (!sessionId) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } }, { status: 400 });
  }
  try {
    const record = await getOrchestrationSession({ sessionId });
    if (!record || String((record as any).organizationId) !== session.organizationId) {
      return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'La sesión no pertenece a la organización.' } }, { status: 403 });
    }
    const delegations = await listAgentDelegations({ sessionId, limit: 30 });

    if (!delegationId) {
      return NextResponse.json({ ok: true, delegations });
    }

    const delegation = delegations.find((row) => String(row._id) === delegationId);
    if (!delegation) {
      return NextResponse.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'La delegación no pertenece a esta sesión.' } },
        { status: 404 }
      );
    }

    const chat = await getDelegationChat({ delegationId: delegation._id }).catch(() => null);
    const [messages, toolCalls, checkpoint] = chat?.chatId
      ? await Promise.all([
          listMessages({ chatId: chat.chatId }).catch(() => []),
          listAgentToolCalls({ chatId: chat.chatId, limit: 20 }).catch(() => []),
          getLatestAgentCheckpoint({ chatId: chat.chatId }).catch(() => null),
        ])
      : [[], [], null];

    return NextResponse.json({
      ok: true,
      delegation,
      chat,
      messages: Array.isArray(messages) ? messages.slice(-120) : [],
      toolCalls,
      checkpoint,
    });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'DELEGATIONS_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron leer las delegaciones.',
        },
      },
      { status: 500 }
    );
  }
}

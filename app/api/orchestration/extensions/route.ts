import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { listAgentCapabilities } from '@/src/lib/swarmyServer';

/**
 * Capacidades de un agente, con el estado de su asignación.
 * El actor sale de la cookie de wallet firmada: el navegador no envía tokens.
 */
export async function GET(req: Request) {
  const session = readSession(req);
  if (!session) {
    return NextResponse.json(
      { ok: false, error: { code: 'UNAUTHORIZED', message: 'Requiere sesión de wallet.' } },
      { status: 401 },
    );
  }

  const { searchParams } = new URL(req.url);
  const sessionId = searchParams.get('sessionId')?.trim();
  const agentKey = searchParams.get('agentKey')?.trim();
  if (!sessionId || !agentKey) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId y agentKey son obligatorios.' } },
      { status: 400 },
    );
  }

  try {
    const capabilities = await listAgentCapabilities({
      sessionId,
      agentKey,
      actorAddress: session.address,
    });
    return NextResponse.json({ ok: true, capabilities });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'EXTENSIONS_LIST_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron listar las capacidades.',
        },
      },
      { status: 403 },
    );
  }
}

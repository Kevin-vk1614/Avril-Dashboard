import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { listExtensionRuns } from '@/src/lib/swarmyServer';

/**
 * Ejecuciones reales de capacidades para un agente (cola durable).
 * Sin polling: el cliente pide cuando el usuario abre la pestaña o pulsa refrescar.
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
  const limitRaw = searchParams.get('limit');
  const limit = limitRaw && Number.isFinite(Number(limitRaw)) ? Number(limitRaw) : 20;
  if (!sessionId || !agentKey) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId y agentKey son obligatorios.' } },
      { status: 400 },
    );
  }

  try {
    const runs = await listExtensionRuns({
      sessionId,
      agentKey,
      actorAddress: session.address,
      limit,
    });
    return NextResponse.json({ ok: true, runs });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'RUNS_LIST_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron listar las ejecuciones.',
        },
      },
      { status: 403 },
    );
  }
}

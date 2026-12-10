import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { getOrchestrationSession } from '@/src/lib/convexServer';
import { issueBoardToken } from '@/src/lib/tasksServer';

/** Token efímero para la suscripción reactiva del tablero (I07). */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`tasks:token:${getClientIp(req)}`, 120)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }
  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim() ?? '';
  if (!sessionId) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta sessionId.' } }, { status: 400 });
  }
  try {
    const session = await getOrchestrationSession({ sessionId });
    if (!session || session.organizationId !== org.organizationId) {
      return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Sesión no encontrada.' } }, { status: 404 });
    }
    const token = await issueBoardToken({
      organizationId: org.organizationId,
      sessionId,
      role: org.role,
    });
    return NextResponse.json({ ok: true, ...token });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'TOKEN_FAILED', message: error instanceof Error ? error.message : 'No se pudo abrir el tablero.' },
      },
      { status: 500 }
    );
  }
}

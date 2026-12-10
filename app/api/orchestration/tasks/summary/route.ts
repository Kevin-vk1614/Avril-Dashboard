import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { getOperatingSummary } from '@/src/lib/tasksServer';

export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`tasks:summary:${getClientIp(req)}`, 180)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }
  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim() ?? '';
  if (!sessionId || !(await sessionBelongsToOrg(sessionId, org.organizationId))) {
    return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Sesión no encontrada.' } }, { status: 404 });
  }
  try {
    return NextResponse.json({
      ok: true,
      ...(await getOperatingSummary({ organizationId: org.organizationId, sessionId })),
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: { code: 'SUMMARY_FAILED', message: error instanceof Error ? error.message : 'No se pudo leer el estado operativo.' } },
      { status: 500 }
    );
  }
}

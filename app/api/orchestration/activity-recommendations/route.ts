import { NextResponse } from 'next/server';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { recommendActivities } from '@/src/lib/activityRecommendations';

export const runtime = 'nodejs';

/**
 * POST /api/orchestration/activity-recommendations
 *
 * Una inferencia acotada (sin historial, tools ni loop) que sugiere hasta 3
 * actividades reales del catálogo. No asigna ni ejecuta nada.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') {
    return forbiddenResponse('Tu rol no permite generar recomendaciones.');
  }
  if (hitRateLimit(`activity-recommendations:${getClientIp(req)}`, 12)) {
    return NextResponse.json(
      { ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas recomendaciones. Espera un momento.' } },
      { status: 429 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
    force?: boolean;
  };
  const sessionId = String(body?.sessionId ?? '').trim();
  if (!sessionId) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } },
      { status: 400 }
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) {
    return forbiddenResponse('La sesión no pertenece a tu workspace.');
  }

  try {
    const result = await recommendActivities({
      organizationId: org.organizationId,
      sessionId,
      actorAddress: org.address,
      force: body?.force === true,
    });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'RECOMMENDATIONS_FAILED',
          message: error instanceof Error ? error.message : 'No se pudieron generar recomendaciones.',
        },
      },
      { status: 500 }
    );
  }
}

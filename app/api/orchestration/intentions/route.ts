import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { NextResponse } from 'next/server';
import { getSessionIntentions, setSessionStrategy } from '@/src/lib/convexServer';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { errorResponse, isSafeId } from '@/src/lib/swarmyServer';

/**
 * GET /api/orchestration/intentions?sessionId=
 *
 * Intención general y particulares persistidas de una sesión. Solo lectura;
 * reutiliza la autenticación del dashboard.
 */
export async function GET(req: Request) {
  try {
    const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
    if (!isSafeId(sessionId)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio' } },
        { status: 400 }
      );
    }

    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    if (hitRateLimit(`orbit:intentions:${getClientIp(req)}`, 120)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
    }
    if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

    const intentions = await getSessionIntentions({ sessionId });
    return NextResponse.json({ ok: true, sessionId, ...intentions });
  } catch (err) {
    return errorResponse(err, 'INTENTIONS_FETCH_FAILED');
  }
}

/**
 * POST /api/orchestration/intentions
 *
 * Define la intención estratégica desde Office ("Definir intención"). Reutiliza
 * el mismo backend de intenciones que usa el orquestador por chat.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite definir la intención.');

  const body = (await req.json().catch(() => ({}))) as { sessionId?: string; strategic?: string };
  const sessionId = String(body.sessionId ?? '').trim();
  const strategic = String(body.strategic ?? '').trim();

  if (!isSafeId(sessionId)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio' } },
      { status: 400 }
    );
  }
  if (strategic.length < 3) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'La intención es demasiado corta.' } },
      { status: 400 }
    );
  }
  if (strategic.length > 600) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'La intención supera los 600 caracteres.' } },
      { status: 400 }
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

  try {
    const intentions = await setSessionStrategy({
      sessionId,
      strategic,
      source: 'user',
      updatedBy: org.address,
    });
    return NextResponse.json({ ok: true, ...intentions });
  } catch (err) {
    return errorResponse(err, 'INTENTIONS_UPDATE_FAILED');
  }
}

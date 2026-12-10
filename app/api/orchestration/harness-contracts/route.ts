import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { isSafeId } from '@/src/lib/swarmyServer';
import { assessHarnessContractsForSession } from '@/src/modules/harness/readinessServer';

/**
 * GET /api/orchestration/harness-contracts?sessionId=
 *
 * Preparación de los cuatro arneses nativos para la sesión activa. Solo lectura:
 * combina Blueprint (I03), capacidades (I01) e intenciones. No ejecuta trabajo.
 */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`harness-contracts:${getClientIp(req)}`, 120)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }

  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
  if (!isSafeId(sessionId)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } },
      { status: 400 }
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

  try {
    const harnesses = await assessHarnessContractsForSession({
      sessionId,
      organizationId: org.organizationId,
      actorAddress: org.address,
    });
    return NextResponse.json({ ok: true, sessionId, harnesses });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'HARNESS_CONTRACTS_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo evaluar la preparación.',
        },
      },
      { status: 500 }
    );
  }
}

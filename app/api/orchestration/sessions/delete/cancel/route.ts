import { NextResponse } from 'next/server';
import { clearSessionDeletionPending } from '@/src/lib/deletionServer';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { isSafeId } from '@/src/lib/swarmyServer';

/** Cancela una eliminación pendiente de sesión y la vuelve a habilitar. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner' && org.role !== 'admin') {
    return forbiddenResponse('Tu rol no permite cancelar la eliminación de sesiones.');
  }

  const body = (await req.json().catch(() => ({}))) as { sessionId?: string };
  const sessionId = String(body.sessionId ?? '').trim();
  if (!isSafeId(sessionId)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } },
      { status: 400 }
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) {
    return forbiddenResponse('La sesión no pertenece a tu workspace.');
  }

  try {
    const result = await clearSessionDeletionPending({ sessionId, actorAddress: org.address });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'SESSION_DELETE_CANCEL_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo cancelar la eliminación.',
        },
      },
      { status: 500 }
    );
  }
}

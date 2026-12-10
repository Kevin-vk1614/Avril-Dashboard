import { NextResponse } from 'next/server';
import { getActiveWork } from '@/src/lib/deletionServer';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { isSafeId } from '@/src/lib/swarmyServer';

/**
 * Trabajo pendiente/en ejecución para la Danger Zone.
 * Sin `sessionIds` devuelve todo el workspace; con ellos, solo esas sesiones.
 */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner' && org.role !== 'admin') {
    return forbiddenResponse('Tu rol no permite consultar el trabajo activo del workspace.');
  }

  const params = new URL(req.url).searchParams;
  const raw = params.get('sessionIds')?.trim() ?? '';
  const sessionIds = raw
    ? raw.split(',').map((value) => value.trim()).filter(Boolean)
    : [];

  for (const sessionId of sessionIds) {
    if (!isSafeId(sessionId)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId inválido.' } },
        { status: 400 }
      );
    }
    if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) {
      return forbiddenResponse('Una sesión no pertenece a tu workspace.');
    }
  }

  try {
    const work = await getActiveWork({
      organizationId: org.organizationId,
      ...(sessionIds.length ? { sessionIds } : {}),
    });
    return NextResponse.json({ ok: true, ...work });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'ACTIVE_WORK_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo leer el trabajo activo.',
        },
      },
      { status: 500 }
    );
  }
}

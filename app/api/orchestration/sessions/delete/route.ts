import { NextResponse } from 'next/server';
import { deleteSession } from '@/src/lib/convexServer';
import { cancelAgentDelegation } from '@/src/lib/delegationServer';
import {
  cancelQueuedActivities,
  getActiveWork,
  markSessionDeletionPending,
} from '@/src/lib/deletionServer';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { isSafeId } from '@/src/lib/swarmyServer';

/**
 * Danger Zone — borra una sesión y su grafo operativo.
 *
 * - La organización sale de la cookie firmada.
 * - Solo owner/admin; Convex revalida el rol contra la membresía.
 * - La sesión debe pertenecer al workspace activo.
 * - Con `cancelActive: true`, primero marca la sesión como "en eliminación",
 *   cancela actividades en cola y solicita cancelar delegaciones activas.
 *   Si queda trabajo running, responde 202 `pending` para que la UI reintente.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner' && org.role !== 'admin') {
    return forbiddenResponse('Tu rol no permite borrar sesiones.');
  }

  const body = (await req.json().catch(() => ({}))) as {
    sessionId?: string;
    confirm?: string;
    cancelActive?: boolean;
  };
  const sessionId = String(body.sessionId ?? '').trim();
  const confirm = String(body.confirm ?? '').trim().toUpperCase();
  const cancelActive = body.cancelActive === true;
  if (!isSafeId(sessionId)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'sessionId es obligatorio.' } },
      { status: 400 },
    );
  }
  if (confirm !== 'ELIMINAR') {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'CONFIRMATION_REQUIRED', message: 'Escribe ELIMINAR para confirmar el borrado.' },
      },
      { status: 400 },
    );
  }
  if (!(await sessionBelongsToOrg(sessionId, org.organizationId))) {
    return forbiddenResponse('La sesión no pertenece a tu workspace.');
  }

  try {
    if (cancelActive) {
      await markSessionDeletionPending({ sessionId, actorAddress: org.address });

      let work = await getActiveWork({
        organizationId: org.organizationId,
        sessionIds: [sessionId],
      });
      await cancelQueuedActivities({
        organizationId: org.organizationId,
        actorAddress: org.address,
        sessionIds: [sessionId],
      });
      for (const delegation of work.delegations) {
        await cancelAgentDelegation(delegation.delegationId).catch(() => {
          // La delegación pudo terminar entre la lectura y la cancelación.
        });
      }

      work = await getActiveWork({
        organizationId: org.organizationId,
        sessionIds: [sessionId],
      });
      if (work.activities.length > 0 || work.delegations.length > 0) {
        return NextResponse.json(
          {
            ok: true,
            pending: true,
            active: work,
            message: 'Eliminación pendiente: esperando a que terminen los procesos activos.',
          },
          { status: 202 },
        );
      }
    } else {
      const work = await getActiveWork({
        organizationId: org.organizationId,
        sessionIds: [sessionId],
      });
      if (work.activities.length > 0 || work.delegations.length > 0) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: 'ACTIVE_WORK',
              message: 'La sesión tiene actividades o delegaciones activas. Usa «Detener y eliminar».',
            },
            active: work,
          },
          { status: 409 },
        );
      }
    }

    const result = await deleteSession({
      organizationId: org.organizationId,
      sessionId,
      actorAddress: org.address,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo borrar la sesión.';
    const forbidden = /forbidden|no pertenece|insufficient_role|admin/i.test(message);
    const notFound = /not_found|session_not_found/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : notFound ? 'SESSION_NOT_FOUND' : 'SESSION_DELETE_FAILED',
          message,
        },
      },
      { status: forbidden ? 403 : notFound ? 404 : 500 },
    );
  }
}

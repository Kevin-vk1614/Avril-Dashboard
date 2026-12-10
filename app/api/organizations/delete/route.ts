import { NextResponse } from 'next/server';
import { cancelAgentDelegation } from '@/src/lib/delegationServer';
import {
  cancelQueuedActivities,
  getActiveWork,
  markOrganizationDeletionPending,
} from '@/src/lib/deletionServer';
import { deleteOrganization } from '@/src/lib/organizationsServer';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  unauthorizedResponse,
} from '@/src/lib/orgSession';
import {
  buildSessionCookie,
  createSessionToken,
  readSession,
} from '@/src/lib/sessionAuth';

/**
 * Danger Zone — borra el workspace completo.
 *
 * - Solo el owner; Convex revalida el rol y el nombre exacto.
 * - Con `cancelActive: true`, marca el workspace/sesiones como "en eliminación",
 *   cancela actividades en cola y solicita cancelar delegaciones activas.
 *   Si queda trabajo running, responde 202 `pending` para que la UI reintente.
 * - Tras borrar, se emite una cookie sin organización activa para que Home
 *   vuelva al estado de bienvenida (crear/unirse a un workspace).
 */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session) return unauthorizedResponse();

  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner') {
    return forbiddenResponse('Solo el owner puede borrar el workspace.');
  }

  const body = (await req.json().catch(() => ({}))) as {
    confirmName?: string;
    organizationId?: string;
    cancelActive?: boolean;
  };
  const confirmName = String(body.confirmName ?? '').trim();
  const requestedOrganizationId = String(body.organizationId ?? '').trim();
  const cancelActive = body.cancelActive === true;
  if (!confirmName) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'Escribe el nombre del workspace para confirmar.' },
      },
      { status: 400 },
    );
  }
  if (!requestedOrganizationId || requestedOrganizationId !== org.organizationId) {
    return forbiddenResponse('El workspace activo cambió. Recarga Home e inténtalo de nuevo.');
  }

  try {
    if (cancelActive) {
      await markOrganizationDeletionPending({
        organizationId: org.organizationId,
        actorAddress: session.address,
      });

      let work = await getActiveWork({ organizationId: org.organizationId });
      await cancelQueuedActivities({
        organizationId: org.organizationId,
        actorAddress: session.address,
      });
      for (const delegation of work.delegations) {
        await cancelAgentDelegation(delegation.delegationId).catch(() => {
          // La delegación pudo terminar entre la lectura y la cancelación.
        });
      }

      work = await getActiveWork({ organizationId: org.organizationId });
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
      const work = await getActiveWork({ organizationId: org.organizationId });
      if (work.activities.length > 0 || work.delegations.length > 0) {
        return NextResponse.json(
          {
            ok: false,
            error: {
              code: 'ACTIVE_WORK',
              message: 'El workspace tiene actividades o delegaciones activas. Usa «Detener y eliminar».',
            },
            active: work,
          },
          { status: 409 },
        );
      }
    }

    const result = await deleteOrganization({
      address: session.address,
      organizationId: org.organizationId,
      confirmName,
    });

    const token = createSessionToken(session.address, {
      authProvider: session.authProvider ?? undefined,
      organizationId: null,
      role: null,
    });
    const res = NextResponse.json(result);
    if (token) res.headers.append('Set-Cookie', buildSessionCookie(token));
    return res;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo borrar el workspace.';
    const forbidden = /forbidden|no pertenece|insufficient_role|owner/i.test(message);
    const mismatch = /confirmation_mismatch/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden
            ? 'FORBIDDEN'
            : mismatch
              ? 'CONFIRMATION_MISMATCH'
              : 'WORKSPACE_DELETE_FAILED',
          message: mismatch ? 'El nombre no coincide con el workspace.' : message,
        },
      },
      { status: forbidden ? 403 : mismatch ? 400 : 500 },
    );
  }
}

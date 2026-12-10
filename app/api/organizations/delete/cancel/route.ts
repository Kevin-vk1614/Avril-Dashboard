import { NextResponse } from 'next/server';
import { clearOrganizationDeletionPending } from '@/src/lib/deletionServer';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
} from '@/src/lib/orgSession';

/** Cancela una eliminación pendiente del workspace y vuelve a habilitarlo. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner') {
    return forbiddenResponse('Solo el owner puede cancelar la eliminación del workspace.');
  }

  const body = (await req.json().catch(() => ({}))) as { organizationId?: string };
  const requestedOrganizationId = String(body.organizationId ?? '').trim();
  if (!requestedOrganizationId || requestedOrganizationId !== org.organizationId) {
    return forbiddenResponse('El workspace activo cambió. Recarga Home e inténtalo de nuevo.');
  }

  try {
    const result = await clearOrganizationDeletionPending({
      organizationId: org.organizationId,
      actorAddress: org.address,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: 'WORKSPACE_DELETE_CANCEL_FAILED',
          message: error instanceof Error ? error.message : 'No se pudo cancelar la eliminación.',
        },
      },
      { status: 500 }
    );
  }
}

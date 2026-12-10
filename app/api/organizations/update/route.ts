import { NextResponse } from 'next/server';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
} from '@/src/lib/orgSession';
import { updateOrganization } from '@/src/lib/organizationsServer';

/** Renombra el workspace activo. Solo admin/owner; Convex revalida el rol. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role !== 'owner' && org.role !== 'admin') {
    return forbiddenResponse('Tu rol no permite cambiar el nombre del workspace.');
  }

  const body = (await req.json().catch(() => ({}))) as { name?: string; organizationId?: string };
  const name = String(body.name ?? '').trim();
  const requestedOrganizationId = String(body.organizationId ?? '').trim();
  if (!requestedOrganizationId || requestedOrganizationId !== org.organizationId) {
    return forbiddenResponse('El workspace activo cambió. Recarga Home e inténtalo de nuevo.');
  }
  if (name.length < 2 || name.length > 80) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'BAD_REQUEST', message: 'El nombre debe tener entre 2 y 80 caracteres.' },
      },
      { status: 400 },
    );
  }

  try {
    const result = await updateOrganization({
      address: org.address,
      organizationId: org.organizationId,
      name,
    });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo renombrar el workspace.';
    const forbidden = /forbidden|no pertenece|insufficient_role|admin/i.test(message);
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: forbidden ? 'FORBIDDEN' : 'WORKSPACE_UPDATE_FAILED',
          message,
        },
      },
      { status: forbidden ? 403 : 500 },
    );
  }
}

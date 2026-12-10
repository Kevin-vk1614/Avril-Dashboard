import { NextResponse } from 'next/server';
import { readActiveOrg, unauthorizedResponse } from '@/src/lib/orgSession';
import { createInvite } from '@/src/lib/organizationsServer';

/** Crea un link de invitación (solo admin/owner de la organización). */
export async function POST(req: Request) {
  const active = readActiveOrg(req);
  if (!active) return unauthorizedResponse();

  const body = (await req.json().catch(() => ({}))) as {
    organizationId?: string;
    role?: string;
    expiresInHours?: number;
  };
  const organizationId = body.organizationId ?? active.organizationId;
  const role = body.role ?? 'operator';

  if (organizationId !== active.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Solo puedes invitar a tu organización activa.' } },
      { status: 403 },
    );
  }
  if (!['admin', 'operator', 'viewer'].includes(role)) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'Rol inválido para invitar.' } },
      { status: 400 },
    );
  }

  try {
    const invite = await createInvite({
      address: active.address,
      organizationId,
      role: role as 'admin' | 'operator' | 'viewer',
      expiresInHours: body.expiresInHours,
    });
    return NextResponse.json({
      ok: true,
      token: invite.token,
      role: invite.role,
      expiresAt: invite.expiresAt,
      path: `/join/${invite.token}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo crear la invitación.';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'INVITE_FAILED', message } },
      { status: forbidden ? 403 : 500 },
    );
  }
}

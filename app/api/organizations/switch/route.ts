import { NextResponse } from 'next/server';
import { buildSessionCookie, createSessionToken, readSession } from '@/src/lib/sessionAuth';
import { listMyOrganizations } from '@/src/lib/organizationsServer';
import { unauthorizedResponse } from '@/src/lib/orgSession';

/** Cambia la organización activa verificando la membresía en servidor. */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session) return unauthorizedResponse();

  const body = (await req.json().catch(() => ({}))) as { organizationId?: string };
  const organizationId = (body.organizationId ?? '').trim();
  if (!organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'organizationId es obligatorio.' } },
      { status: 400 },
    );
  }

  const organizations = await listMyOrganizations(session.address);
  const target = organizations.find((org) => org.organizationId === organizationId);
  if (!target) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'No perteneces a esa organización.' } },
      { status: 403 },
    );
  }

  const token = createSessionToken(session.address, {
    authProvider: session.authProvider ?? undefined,
    organizationId: target.organizationId,
    role: target.role,
  });
  if (!token) {
    return NextResponse.json(
      { ok: false, error: { code: 'SESSION_FAILED', message: 'No se pudo emitir la sesión.' } },
      { status: 500 },
    );
  }

  const res = NextResponse.json({ ok: true, organizationId: target.organizationId, role: target.role });
  res.headers.append('Set-Cookie', buildSessionCookie(token));
  return res;
}

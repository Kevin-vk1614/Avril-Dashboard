import { NextResponse } from 'next/server';
import { buildSessionCookie, createSessionToken, readSession } from '@/src/lib/sessionAuth';
import { acceptInvite } from '@/src/lib/organizationsServer';
import { unauthorizedResponse } from '@/src/lib/orgSession';

/** Acepta una invitación con la wallet autenticada y deja esa organización activa. */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session) return unauthorizedResponse();

  const body = (await req.json().catch(() => ({}))) as { token?: string };
  const token = (body.token ?? '').trim();
  if (!token) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'token es obligatorio.' } },
      { status: 400 },
    );
  }

  try {
    const accepted = await acceptInvite(session.address, token);
    const sessionToken = createSessionToken(session.address, {
      authProvider: session.authProvider ?? undefined,
      organizationId: accepted.organizationId,
      role: accepted.role,
    });
    const res = NextResponse.json({ ok: true, ...accepted });
    if (sessionToken) res.headers.append('Set-Cookie', buildSessionCookie(sessionToken));
    return res;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo aceptar la invitación.';
    const code = /expired|used|not_found/.test(message)
      ? message
      : 'INVITE_FAILED';
    return NextResponse.json({ ok: false, error: { code, message } }, { status: 400 });
  }
}

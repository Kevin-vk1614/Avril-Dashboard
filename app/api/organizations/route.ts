import { NextResponse } from 'next/server';
import { readSession, createSessionToken, buildSessionCookie } from '@/src/lib/sessionAuth';
import { createOrganization, listMyOrganizations } from '@/src/lib/organizationsServer';
import { unauthorizedResponse } from '@/src/lib/orgSession';

/** Organizaciones de la wallet autenticada. */
export async function GET(req: Request) {
  const session = readSession(req);
  if (!session) return unauthorizedResponse();

  const organizations = await listMyOrganizations(session.address);
  return NextResponse.json({
    ok: true,
    organizations,
    activeOrganizationId: session.organizationId ?? null,
    role: session.role ?? null,
  });
}

/** Crea una organización y la deja como activa. */
export async function POST(req: Request) {
  const session = readSession(req);
  if (!session) return unauthorizedResponse();

  const body = (await req.json().catch(() => ({}))) as { name?: string };
  const name = (body.name ?? '').trim();
  if (name.length < 2) {
    return NextResponse.json(
      { ok: false, error: { code: 'BAD_REQUEST', message: 'El nombre debe tener al menos 2 caracteres.' } },
      { status: 400 },
    );
  }

  try {
    const created = await createOrganization(session.address, name);
    const token = createSessionToken(session.address, {
      authProvider: session.authProvider ?? undefined,
      organizationId: created.organizationId,
      role: created.role,
    });
    const res = NextResponse.json({ ok: true, organization: created });
    if (token) res.headers.append('Set-Cookie', buildSessionCookie(token));
    return res;
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        error: { code: 'CREATE_FAILED', message: error instanceof Error ? error.message : 'No se pudo crear.' },
      },
      { status: 500 },
    );
  }
}

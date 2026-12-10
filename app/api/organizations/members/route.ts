import { NextResponse } from 'next/server';
import { readActiveOrg, unauthorizedResponse } from '@/src/lib/orgSession';
import { listOrganizationMembers } from '@/src/lib/organizationsServer';

export async function GET(req: Request) {
  const active = readActiveOrg(req);
  if (!active) return unauthorizedResponse();

  const { searchParams } = new URL(req.url);
  const organizationId = searchParams.get('organizationId') ?? active.organizationId;
  if (organizationId !== active.organizationId) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Solo puedes ver miembros de tu organización activa.' } },
      { status: 403 },
    );
  }

  try {
    const members = await listOrganizationMembers(active.address, organizationId);
    return NextResponse.json({ ok: true, members });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudieron listar los miembros.';
    return NextResponse.json({ ok: false, error: { code: 'MEMBERS_FAILED', message } }, { status: 403 });
  }
}

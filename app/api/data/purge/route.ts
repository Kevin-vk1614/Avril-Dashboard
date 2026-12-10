import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { purgeExpiredRecords } from '@/src/lib/dataServer';
import { dataErrorResponse, isAdminRole, readJsonBody } from '@/src/lib/dataApi';

/** Purga registros vencidos según retentionDays. Solo admin+. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (!isAdminRole(org.role)) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Solo admin u owner pueden purgar datos.' } },
      { status: 403 },
    );
  }
  if (hitRateLimit(`data:purge:post:${getClientIp(req)}`, 20)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas operaciones.' } }, { status: 429 });
  }
  try {
    const body = await readJsonBody(req);
    const result = await purgeExpiredRecords({
      organizationId: org.organizationId,
      actor: org.address,
      ...(typeof body.collectionKey === 'string' ? { collectionKey: body.collectionKey } : {}),
      ...(typeof body.limit === 'number' ? { limit: body.limit } : {}),
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

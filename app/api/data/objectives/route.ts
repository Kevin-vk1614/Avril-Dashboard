import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { listObjectives } from '@/src/lib/dataServer';
import { dataErrorResponse } from '@/src/lib/dataApi';

/** Objetivos de la organización para vincular métricas de datos. */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`data:objectives:get:${getClientIp(req)}`, 120)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas consultas.' } }, { status: 429 });
  }
  try {
    const objectives = await listObjectives(org.organizationId);
    return NextResponse.json({ ok: true, objectives });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

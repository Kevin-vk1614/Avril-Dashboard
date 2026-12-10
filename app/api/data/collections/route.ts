import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { createCollection, getCollection, listCollections, seedTemplates } from '@/src/lib/dataServer';
import { dataErrorResponse, isAdminRole, readJsonBody } from '@/src/lib/dataApi';
import type { DataField } from '@/convex/lib/dataTypes';

/** Colecciones de datos del workspace. */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`data:collections:get:${getClientIp(req)}`, 240)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas consultas.' } }, { status: 429 });
  }
  const collection = new URL(req.url).searchParams.get('collection')?.trim();
  try {
    if (collection) {
      const detail = await getCollection(org.organizationId, collection);
      return NextResponse.json({ ok: true, collection: detail });
    }
    const collections = await listCollections(org.organizationId);
    return NextResponse.json({ ok: true, collections, role: org.role });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

/** Crea una colección o siembra las plantillas CRM/waitlist. Solo admin+. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (!isAdminRole(org.role)) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Solo admin u owner pueden cambiar la estructura.' } },
      { status: 403 },
    );
  }
  if (hitRateLimit(`data:collections:post:${getClientIp(req)}`, 60)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas operaciones.' } }, { status: 429 });
  }
  if (rejectLargePayload(req, 256 * 1024)) {
    return NextResponse.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload demasiado grande.' } }, { status: 413 });
  }
  try {
    const body = await readJsonBody(req);
    const action = typeof body.action === 'string' ? body.action : 'create';
    if (action === 'seed') {
      const bundle = body.bundle;
      if (bundle !== 'crm' && bundle !== 'waitlist' && bundle !== 'all') {
        return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'bundle debe ser crm, waitlist o all.' } }, { status: 400 });
      }
      const result = await seedTemplates({ organizationId: org.organizationId, actor: org.address, bundle });
      return NextResponse.json({ ok: true, ...result });
    }
    if (action !== 'create') {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no soportada.' } }, { status: 400 });
    }
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!key || !name) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Faltan key o nombre.' } }, { status: 400 });
    }
    if (!Array.isArray(body.fields) || !body.fields.length) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'La colección necesita campos.' } }, { status: 400 });
    }
    const dedup =
      body.dedup && typeof body.dedup === 'object' && !Array.isArray(body.dedup)
        ? (body.dedup as { fields: string[]; mode: 'block' | 'warn' | 'merge' })
        : undefined;
    const created = await createCollection({
      organizationId: org.organizationId,
      actor: org.address,
      key,
      name,
      ...(typeof body.description === 'string' ? { description: body.description } : {}),
      fields: body.fields as DataField[],
      ...(dedup ? { dedup } : {}),
      ...(typeof body.displayField === 'string' ? { displayField: body.displayField } : {}),
      ...(typeof body.retentionDays === 'number' ? { retentionDays: body.retentionDays } : {}),
      ...(body.agentAccess === 'none' || body.agentAccess === 'read' || body.agentAccess === 'read_write'
        ? { agentAccess: body.agentAccess }
        : {}),
      source: 'ui',
    });
    return NextResponse.json({ ok: true, collection: created });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

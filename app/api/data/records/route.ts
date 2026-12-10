import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import {
  archiveRecord,
  listRecordEvents,
  queryRecords,
  updateRecord,
  upsertRecord,
} from '@/src/lib/dataServer';
import { dataErrorResponse, isOperatorRole, parseFiltersParam, readJsonBody } from '@/src/lib/dataApi';

/** Consulta registros o recupera uno concreto. */
export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`data:records:get:${getClientIp(req)}`, 300)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas consultas.' } }, { status: 429 });
  }
  const params = new URL(req.url).searchParams;
  const collectionKey = params.get('collection')?.trim();
  const recordId = params.get('recordId')?.trim();
  if (!collectionKey) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta collection.' } }, { status: 400 });
  }
  try {
    const filters = parseFiltersParam(params.get('filters'));
    const limit = Number(params.get('limit') ?? 25);
    const offset = Number(params.get('offset') ?? 0);
    const result = await queryRecords({
      organizationId: org.organizationId,
      collectionKey,
      filters,
      limit: Number.isFinite(limit) ? limit : 25,
      offset: Number.isFinite(offset) ? offset : 0,
      ...(recordId ? { recordId } : {}),
    });
    if (recordId && params.get('events') === '1') {
      const events = await listRecordEvents({ organizationId: org.organizationId, recordId });
      return NextResponse.json({ ok: true, ...result, events });
    }
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

/** Crea/actualiza/archiva registros. Operador+. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (!isOperatorRole(org.role)) {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Se requiere operador para modificar datos.' } },
      { status: 403 },
    );
  }
  if (hitRateLimit(`data:records:post:${getClientIp(req)}`, 180)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas escrituras.' } }, { status: 429 });
  }
  if (rejectLargePayload(req, 256 * 1024)) {
    return NextResponse.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload demasiado grande.' } }, { status: 413 });
  }
  try {
    const body = await readJsonBody(req);
    const action = typeof body.action === 'string' ? body.action : '';
    if (action === 'upsert') {
      const collectionKey = typeof body.collection === 'string' ? body.collection.trim() : '';
      if (!collectionKey) throw new Error('DATA_VALIDATION: Falta collection.');
      if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) {
        throw new Error('DATA_VALIDATION: values debe ser un objeto.');
      }
      const result = await upsertRecord({
        organizationId: org.organizationId,
        collectionKey,
        values: body.values as Record<string, unknown>,
        mode: body.mode === 'upsert' ? 'upsert' : 'create',
        actor: org.address,
        actorKind: 'human',
        ...(typeof body.sourceActivityId === 'string' ? { sourceActivityId: body.sourceActivityId } : {}),
        ...(typeof body.sourceTaskId === 'string' ? { sourceTaskId: body.sourceTaskId } : {}),
      });
      return NextResponse.json({ ok: true, result });
    }
    if (action === 'update') {
      const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
      if (!recordId) throw new Error('DATA_VALIDATION: Falta recordId.');
      if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) {
        throw new Error('DATA_VALIDATION: values debe ser un objeto.');
      }
      const result = await updateRecord({
        organizationId: org.organizationId,
        recordId,
        values: body.values as Record<string, unknown>,
        actor: org.address,
        actorKind: 'human',
        ...(typeof body.expectedVersion === 'number' ? { expectedVersion: body.expectedVersion } : {}),
      });
      return NextResponse.json({ ok: true, result });
    }
    if (action === 'archive') {
      const recordId = typeof body.recordId === 'string' ? body.recordId.trim() : '';
      if (!recordId) throw new Error('DATA_VALIDATION: Falta recordId.');
      const result = await archiveRecord({
        organizationId: org.organizationId,
        recordId,
        actor: org.address,
        actorKind: 'human',
      });
      return NextResponse.json({ ok: true, result });
    }
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no soportada.' } }, { status: 400 });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

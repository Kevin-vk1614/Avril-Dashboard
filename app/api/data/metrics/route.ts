import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { createMetric, listMetrics, measureObjective } from '@/src/lib/dataServer';
import { dataErrorResponse, isAdminRole, isOperatorRole, readJsonBody } from '@/src/lib/dataApi';
import type { DataFilter } from '@/convex/lib/dataTypes';

export async function GET(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`data:metrics:get:${getClientIp(req)}`, 180)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas consultas.' } }, { status: 429 });
  }
  const collectionKey = new URL(req.url).searchParams.get('collection')?.trim();
  if (!collectionKey) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta collection.' } }, { status: 400 });
  }
  try {
    const metrics = await listMetrics({ organizationId: org.organizationId, collectionKey });
    return NextResponse.json({ ok: true, metrics });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

/** Crea una métrica vinculada a un objetivo o mide una existente. */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (hitRateLimit(`data:metrics:post:${getClientIp(req)}`, 90)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Demasiadas operaciones.' } }, { status: 429 });
  }
  if (rejectLargePayload(req, 64 * 1024)) {
    return NextResponse.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload demasiado grande.' } }, { status: 413 });
  }
  try {
    const body = await readJsonBody(req);
    const action = typeof body.action === 'string' ? body.action : 'create';
    if (action === 'measure') {
      if (!isOperatorRole(org.role)) {
        return NextResponse.json({ ok: false, error: { code: 'FORBIDDEN', message: 'Se requiere operador.' } }, { status: 403 });
      }
      const objectiveId = typeof body.objectiveId === 'string' ? body.objectiveId.trim() : '';
      if (!objectiveId) throw new Error('DATA_VALIDATION: Falta objectiveId.');
      const result = await measureObjective({
        organizationId: org.organizationId,
        objectiveId,
        actor: org.address,
        actorKind: 'human',
      });
      return NextResponse.json({ ok: true, result });
    }
    if (action !== 'create') {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no soportada.' } }, { status: 400 });
    }
    if (!isAdminRole(org.role)) {
      return NextResponse.json(
        { ok: false, error: { code: 'FORBIDDEN', message: 'Solo admin u owner pueden vincular métricas.' } },
        { status: 403 },
      );
    }
    const collectionKey = typeof body.collection === 'string' ? body.collection.trim() : '';
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const unit = typeof body.unit === 'string' ? body.unit.trim() : '';
    const objectiveId = typeof body.objectiveId === 'string' ? body.objectiveId.trim() : '';
    const op = body.op;
    if (!collectionKey || !key || !name || !unit || !objectiveId) {
      throw new Error('DATA_VALIDATION: Faltan collection, key, name, unit u objectiveId.');
    }
    if (op !== 'count' && op !== 'sum' && op !== 'avg' && op !== 'min' && op !== 'max') {
      throw new Error('DATA_VALIDATION: Operación no soportada.');
    }
    const result = await createMetric({
      organizationId: org.organizationId,
      actor: org.address,
      collectionKey,
      key,
      name,
      unit,
      op,
      ...(typeof body.fieldKey === 'string' && body.fieldKey ? { fieldKey: body.fieldKey } : {}),
      ...(Array.isArray(body.filters) ? { filters: body.filters as DataFilter[] } : {}),
      objectiveId,
    });
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    return dataErrorResponse(error);
  }
}

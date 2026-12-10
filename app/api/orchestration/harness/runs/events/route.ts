import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import {
  forbiddenResponse,
  orgRequiredResponse,
  readActiveOrg,
  sessionBelongsToOrg,
} from '@/src/lib/orgSession';
import { listOrchestrationEvents } from '@/src/lib/convexServer';
import {
  errorResponse,
  getRunEvents,
  isSafeId,
  listTenantActivities,
} from '@/src/lib/swarmyServer';
import { countRunEventsBySource, mergeRunEvents } from '@/src/lib/runEvents';

/**
 * S3 — eventos auténticos de UN run bajo scope autorizado.
 *
 * GET /api/orchestration/harness/runs/events?sessionId=&runId=
 *
 * Verifica que la sesión pertenezca a la organización activa y que el run tenga
 * una actividad de esa misma sesión antes de devolver eventos del worker o de la
 * traza de sesión. No se asocian eventos por coincidencia textual.
 */
export async function GET(req: Request) {
  try {
    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    if (hitRateLimit(`orbit:run-events:${getClientIp(req)}`, 240)) {
      return NextResponse.json(
        { ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } },
        { status: 429 },
      );
    }

    const params = new URL(req.url).searchParams;
    const sessionId = params.get('sessionId')?.trim() || '';
    const runId = params.get('runId')?.trim() || '';
    if (!sessionId || !(await sessionBelongsToOrg(sessionId, org.organizationId))) {
      return forbiddenResponse();
    }
    if (!runId || !isSafeId(runId)) {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'runId inválido o ausente' } },
        { status: 400 },
      );
    }

    // La relación run → actividad → sesión → organización es la autorización.
    const activities = await listTenantActivities({
      organizationId: org.organizationId,
      sessionId,
      runId,
      includeResult: false,
      limit: 20,
    });
    const scoped = activities.filter((row) => {
      if (row.organizationId && String(row.organizationId) !== String(org.organizationId)) return false;
      if (row.sessionId && String(row.sessionId) !== String(sessionId)) return false;
      return true;
    });
    if (!scoped.length) {
      return NextResponse.json(
        { ok: false, error: { code: 'NOT_FOUND', message: 'El run no pertenece a esta sesión.' } },
        { status: 404 },
      );
    }

    const [workerEvents, sessionEvents] = await Promise.all([
      getRunEvents(runId),
      listOrchestrationEvents({ sessionId, limit: 200 }),
    ]);

    const events = mergeRunEvents({
      workerEvents: Array.isArray(workerEvents) ? workerEvents : [],
      sessionEvents: Array.isArray(sessionEvents) ? sessionEvents : [],
      runId,
      activityIds: scoped.map((row) => row.activityId),
    });

    return NextResponse.json({
      ok: true,
      runId,
      events,
      counts: countRunEventsBySource(events),
    });
  } catch (err) {
    return errorResponse(err, 'RUN_EVENTS_FETCH_FAILED');
  }
}

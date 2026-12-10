import { forbiddenResponse, orgRequiredResponse, readActiveOrg, sessionBelongsToOrg } from '@/src/lib/orgSession';
import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit, rejectLargePayload } from '@/src/lib/apiSecurity';
import { isHarnessType } from '@/convex/lib/harnessActivities';
import type { HarnessType } from '@/convex/lib/harnessActivities';
import { HarnessInputError, normalizeActivityInput } from '@/src/lib/harnessInput';
import {
  assignHarnessActivity,
  errorResponse,
  getHarnessActivityResult,
  isSafeId,
  listTenantActivities,
} from '@/src/lib/swarmyServer';
import type { HarnessActivityRow } from '@/src/lib/swarmyServer';

const STATUSES: HarnessActivityRow['status'][] = ['queued', 'running', 'completed', 'failed', 'blocked', 'cancelled'];

/**
 * GET  /api/orchestration/harness/activities
 *      ?sessionId=&runId=&harnessType=&status=&agentKey=&before=&limit=
 *      ?activityId=  → resultado completo de UNA actividad (a demanda)
 * POST /api/orchestration/harness/activities
 *      { sessionId?, agentKey?, harnessType, activity, missionId?, title?, input? }
 *
 * El tenant/workspace SIEMPRE salen de la configuración del servidor
 * (SWARMY_TENANT_ID / SWARMY_WORKSPACE_ID); el cliente no los elige.
 */
export async function GET(req: Request) {
  try {
    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    if (hitRateLimit(`orbit:activities:${getClientIp(req)}`, 180)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } }, { status: 429 });
    }

    const params = new URL(req.url).searchParams;
    const runId = params.get('runId')?.trim() || undefined;
    const harnessType = params.get('harnessType')?.trim() || undefined;
    const status = params.get('status')?.trim() || undefined;
    const sessionId = params.get('sessionId')?.trim() || undefined;
    const agentKey = params.get('agentKey')?.trim() || undefined;
    const activityId = params.get('activityId')?.trim() || undefined;
    const before = params.get('before')?.trim() || undefined;
    const includeResult = params.get('includeResult') === 'true';
    const limitRaw = Number(params.get('limit') ?? '50');
    const limit = Number.isFinite(limitRaw) ? limitRaw : 50;

    if (runId && !isSafeId(runId)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'runId inválido' } }, { status: 400 });
    }
    if (harnessType && !isHarnessType(harnessType)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'harnessType inválido' } }, { status: 400 });
    }
    if (status && !STATUSES.includes(status as HarnessActivityRow['status'])) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'status inválido' } }, { status: 400 });
    }
    if (agentKey && !isSafeId(agentKey)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'agentKey inválido' } }, { status: 400 });
    }
    if (activityId && !isSafeId(activityId)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'activityId inválido' } }, { status: 400 });
    }
    if (before && !Number.isFinite(Date.parse(before))) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'before inválido' } }, { status: 400 });
    }

    if (sessionId && !(await sessionBelongsToOrg(sessionId, org.organizationId))) return forbiddenResponse();

    // S3 — resultado completo a demanda. Se valida organización y sesión antes
    // de devolver el JSON de la actividad; nunca se sirve el run de otra sesión.
    if (activityId) {
      const activity = await getHarnessActivityResult({ activityId });
      if (!activity) {
        return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Actividad no encontrada' } }, { status: 404 });
      }
      if (String(activity.organizationId ?? '') !== String(org.organizationId)) return forbiddenResponse();
      if (sessionId && String(activity.sessionId ?? '') !== String(sessionId)) return forbiddenResponse();
      return NextResponse.json({ ok: true, activity });
    }

    const activities = await listTenantActivities({
      organizationId: org.organizationId,
      sessionId,
      runId,
      harnessType,
      status: status as HarnessActivityRow['status'] | undefined,
      agentKey,
      before,
      includeResult,
      limit,
    });
    return NextResponse.json({ ok: true, activities });
  } catch (err) {
    return errorResponse(err, 'ACTIVITIES_LIST_FAILED');
  }
}

type AssignBody = {
  sessionId?: unknown;
  missionId?: unknown;
  harnessType?: unknown;
  activity?: unknown;
  agentKey?: unknown;
  title?: unknown;
  input?: unknown;
};

export async function POST(req: Request) {
  if (rejectLargePayload(req, 16 * 1024)) {
    return NextResponse.json({ ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload demasiado grande' } }, { status: 413 });
  }

  try {
    const org = readActiveOrg(req);
    if (!org) return orgRequiredResponse();
    if (org.role === 'viewer') return forbiddenResponse('Tu rol no permite asignar actividades.');
    if (hitRateLimit(`orbit:activities:assign:${getClientIp(req)}`, 30)) {
      return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded' } }, { status: 429 });
    }

    const body = (await req.json().catch(() => ({}))) as AssignBody;
    const normalized = normalizeActivityInput(body.harnessType, body.activity, body.input);
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : undefined;
    const agentKey = typeof body.agentKey === 'string' ? body.agentKey.trim() : undefined;
    if (agentKey && !isSafeId(agentKey)) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'agentKey inválido' } }, { status: 400 });
    }
    if (agentKey && typeof body.sessionId !== 'string') {
      return NextResponse.json(
        { ok: false, error: { code: 'BAD_REQUEST', message: 'agentKey requiere sessionId' } },
        { status: 400 },
      );
    }

    const assigned = await assignHarnessActivity({
      organizationId: org.organizationId,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      ...(agentKey ? { agentKey } : {}),
      ...(typeof body.missionId === 'string' ? { missionId: body.missionId } : {}),
      harnessType: normalized.harnessType as HarnessType,
      activity: body.activity as string,
      title: title || undefined,
      input: normalized.input,
      createdBy: 'dashboard',
    });

    return NextResponse.json({ ok: true, ...assigned }, { status: 201 });
  } catch (err) {
    if (err instanceof HarnessInputError) {
      return NextResponse.json({ ok: false, error: { code: 'BAD_INPUT', message: err.message } }, { status: 400 });
    }
    const detail = err instanceof Error ? err.message : '';
    if (/mission_(not_executable|budget_exhausted|paused|exhausted|cancelled|completed)/.test(detail)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'MISSION_NOT_EXECUTABLE',
            message:
              'La misión vinculada no puede financiar esta actividad. Amplía o reanuda la misión en Office (Misiones) antes de continuar; no se crea ni se amplía automáticamente.',
          },
        },
        { status: 409 },
      );
    }
    if (/agent_not_in_session|agent_harness_mismatch|agent_without_harness|session_required_for_agent/.test(detail)) {
      return NextResponse.json(
        {
          ok: false,
          error: {
            code: 'AGENT_NOT_AUTHORIZED',
            message: 'El agente seleccionado no pertenece a la sesión o no puede ejecutar esa actividad.',
          },
        },
        { status: 403 },
      );
    }
    return errorResponse(err, 'ACTIVITY_ASSIGN_FAILED');
  }
}

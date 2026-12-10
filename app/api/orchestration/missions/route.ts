import { NextResponse } from 'next/server';
import { readSession } from '@/src/lib/sessionAuth';
import { getOrchestrationSession } from '@/src/lib/convexServer';
import {
  cancelAgentMission,
  completeAgentMission,
  createAgentMission,
  increaseAgentMissionBudget,
  listAgentMissions,
  pauseAgentMission,
  resumeAgentMission,
} from '@/src/lib/missionServer';

type Body = {
  action?: 'create' | 'increase' | 'pause' | 'resume' | 'cancel' | 'complete';
  sessionId?: string;
  missionId?: string;
  title?: string;
  objective?: string;
  successCriteria?: string[];
  authorizations?: string[];
  restrictions?: string[];
  authorizedBudgetTokens?: number;
  additionalBudgetTokens?: number;
  parentAgentKey?: string;
  planId?: string;
  objectiveId?: string;
  reason?: string;
};

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

export async function GET(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const sessionId = new URL(req.url).searchParams.get('sessionId')?.trim();
  if (!sessionId) return NextResponse.json({ ok: false, error: 'sessionId_required' }, { status: 400 });
  try {
    const record = await getOrchestrationSession({ sessionId });
    if (!record || String((record as any).organizationId) !== session.organizationId) {
      return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
    }
    const missions = await listAgentMissions(sessionId);
    return NextResponse.json({ ok: true, missions });
  } catch (error) {
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : 'missions_failed' }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = readSession(req);
  if (!session?.organizationId) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 });
  }
  try {
    if (body.action === 'create') {
      const sessionId = body.sessionId?.trim();
      const objective = body.objective?.trim();
      const title = body.title?.trim() || objective?.slice(0, 100) || 'Misión';
      const budget = Number(body.authorizedBudgetTokens);
      if (!sessionId || !objective || !Number.isFinite(budget) || budget <= 0) {
        return NextResponse.json({ ok: false, error: 'sessionId, objective y authorizedBudgetTokens son obligatorios' }, { status: 400 });
      }
      const record = await getOrchestrationSession({ sessionId });
      if (!record || String((record as any).organizationId) !== session.organizationId) {
        return NextResponse.json({ ok: false, error: 'forbidden' }, { status: 403 });
      }
      const mission = await createAgentMission({
        organizationId: session.organizationId,
        sessionId,
        parentAgentKey: body.parentAgentKey?.trim() || (record as any).orchestratorAgentKey || 'swarm-strategy',
        title,
        objective,
        successCriteria: strings(body.successCriteria),
        authorizations: strings(body.authorizations),
        restrictions: strings(body.restrictions),
        authorizedBudgetTokens: budget,
        actorAddress: session.address,
        ...(body.planId ? { planId: body.planId } : {}),
        ...(body.objectiveId ? { objectiveId: body.objectiveId } : {}),
      });
      return NextResponse.json({ ok: true, mission });
    }

    const missionId = body.missionId?.trim();
    if (!missionId) return NextResponse.json({ ok: false, error: 'missionId_required' }, { status: 400 });
    if (body.action === 'increase') {
      const amount = Number(body.additionalBudgetTokens);
      if (!Number.isFinite(amount) || amount <= 0) return NextResponse.json({ ok: false, error: 'additionalBudgetTokens inválido' }, { status: 400 });
      return NextResponse.json({ ok: true, mission: await increaseAgentMissionBudget(missionId, amount, session.address) });
    }
    if (body.action === 'pause') {
      return NextResponse.json({ ok: true, mission: await pauseAgentMission(missionId, session.address) });
    }
    if (body.action === 'resume') {
      return NextResponse.json({ ok: true, mission: await resumeAgentMission(missionId, session.address) });
    }
    if (body.action === 'complete') {
      return NextResponse.json({ ok: true, mission: await completeAgentMission(missionId, session.address) });
    }
    if (body.action === 'cancel') {
      return NextResponse.json({ ok: true, mission: await cancelAgentMission(missionId, session.address, body.reason) });
    }
    return NextResponse.json({ ok: false, error: 'action_invalid' }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'mission_failed';
    const forbidden = /forbidden|Rol insuficiente|no pertenece/i.test(message);
    return NextResponse.json({ ok: false, error: message.slice(0, 300) }, { status: forbidden ? 403 : 500 });
  }
}

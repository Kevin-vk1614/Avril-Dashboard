import { NextResponse } from 'next/server';
import { getClientIp, hitRateLimit } from '@/src/lib/apiSecurity';
import { orgRequiredResponse, readActiveOrg } from '@/src/lib/orgSession';
import { getOrchestrationSession } from '@/src/lib/convexServer';
import {
  activatePlan,
  adoptLegacyTask,
  addTaskComment,
  addTaskEvidence,
  createObjective,
  createPlan,
  createTask,
  createTaskColumn,
  moveTask,
  updateObjectiveMetric,
  updateTask,
} from '@/src/lib/tasksServer';

/**
 * Mutaciones del tablero operativo (I06/I07).
 * La organización sale de la cookie; el body no la elige.
 */
export async function POST(req: Request) {
  const org = readActiveOrg(req);
  if (!org) return orgRequiredResponse();
  if (org.role === 'viewer') {
    return NextResponse.json(
      { ok: false, error: { code: 'FORBIDDEN', message: 'Se requiere operador para modificar tareas.' } },
      { status: 403 }
    );
  }
  if (hitRateLimit(`tasks:post:${getClientIp(req)}`, 180)) {
    return NextResponse.json({ ok: false, error: { code: 'RATE_LIMITED', message: 'Rate limit' } }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'JSON inválido.' } }, { status: 400 });
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : '';
  if (!sessionId) {
    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Falta sessionId.' } }, { status: 400 });
  }

  try {
    const session = await getOrchestrationSession({ sessionId });
    if (!session || session.organizationId !== org.organizationId) {
      return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Sesión no encontrada.' } }, { status: 404 });
    }
    const actor = org.address;
    const text = (value: unknown, max = 400) =>
      typeof value === 'string' ? value.trim().slice(0, max) : undefined;
    const strings = (value: unknown, max = 12) =>
      Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string').slice(0, max)
        : undefined;

    if (action === 'create') {
      const title = text(body.title, 200);
      if (!title) throw new Error('Falta el título.');
      const task = await createTask({
        organizationId: org.organizationId,
        sessionId,
        actor,
        title,
        description: text(body.description, 4_000),
        columnId: text(body.columnId, 80),
        priority: ['low', 'medium', 'high', 'urgent'].includes(String(body.priority))
          ? (body.priority as 'low' | 'medium' | 'high' | 'urgent')
          : 'medium',
        assigneeKind: body.assigneeKind === 'agent' || body.assigneeKind === 'human' ? body.assigneeKind : undefined,
        assigneeAgentKey: text(body.assigneeAgentKey, 80),
        assigneeAddress: text(body.assigneeAddress, 80),
        objectiveId: text(body.objectiveId, 80),
        planId: text(body.planId, 80),
        labels: strings(body.labels, 8),
        dependencies: strings(body.dependencies, 20),
        acceptanceCriteria: strings(body.acceptanceCriteria, 12),
        requirements: Array.isArray(body.requirements) ? body.requirements.slice(0, 12) : undefined,
        blockers: Array.isArray(body.blockers) ? body.blockers.slice(0, 12) : undefined,
        collaborators: Array.isArray(body.collaborators) ? body.collaborators.slice(0, 12) : undefined,
        communicationRefs: strings(body.communicationRefs, 20),
      });
      return NextResponse.json({ ok: true, task });
    }

    if (action === 'update') {
      const taskId = text(body.taskId, 80);
      if (!taskId) throw new Error('Falta taskId.');
      const task = await updateTask({
        taskId,
        actor,
        organizationId: org.organizationId,
        sessionId,
        ...(text(body.title, 200) !== undefined ? { title: text(body.title, 200) } : {}),
        ...(text(body.description, 4_000) !== undefined ? { description: text(body.description, 4_000) } : {}),
        ...(text(body.columnId, 80) !== undefined ? { columnId: text(body.columnId, 80) } : {}),
        ...(body.priority !== undefined ? { priority: body.priority } : {}),
        ...(body.assigneeKind === 'agent' || body.assigneeKind === 'human'
          ? {
              assigneeKind: body.assigneeKind,
              ...(text(body.assigneeAgentKey, 80) ? { assigneeAgentKey: text(body.assigneeAgentKey, 80) } : {}),
              ...(text(body.assigneeAddress, 80) ? { assigneeAddress: text(body.assigneeAddress, 80) } : {}),
            }
          : {}),
        ...(body.clearAssignee === true ? { clearAssignee: true } : {}),
        ...(strings(body.labels, 8) !== undefined ? { labels: strings(body.labels, 8) } : {}),
        ...(strings(body.acceptanceCriteria, 12) !== undefined
          ? { acceptanceCriteria: strings(body.acceptanceCriteria, 12) }
          : {}),
        ...(strings(body.acceptedCriteria, 12) !== undefined
          ? { acceptedCriteria: strings(body.acceptedCriteria, 12) }
          : {}),
        ...(strings(body.dependencies, 20) !== undefined ? { dependencies: strings(body.dependencies, 20) } : {}),
        ...(Array.isArray(body.collaborators) ? { collaborators: body.collaborators.slice(0, 12) } : {}),
        ...(Array.isArray(body.requirements) ? { requirements: body.requirements.slice(0, 12) } : {}),
        ...(strings(body.communicationRefs, 20) !== undefined ? { communicationRefs: strings(body.communicationRefs, 20) } : {}),
        ...(body.objectiveId === null ? {} : text(body.objectiveId, 80) ? { objectiveId: text(body.objectiveId, 80) } : {}),
        ...(body.planId === null ? {} : text(body.planId, 80) ? { planId: text(body.planId, 80) } : {}),
        ...(Array.isArray(body.blockers) ? { blockers: body.blockers.slice(0, 12) } : {}),
        ...(Array.isArray(body.requirements) ? { requirements: body.requirements.slice(0, 12) } : {}),
        ...(strings(body.communicationRefs, 20) !== undefined ? { communicationRefs: strings(body.communicationRefs, 20) } : {}),
      });
      return NextResponse.json({ ok: true, task });
    }

    if (action === 'adoptLegacy') {
      const taskId = text(body.taskId, 80);
      if (!taskId) throw new Error('Falta taskId.');
      return NextResponse.json({ ok: true, task: await adoptLegacyTask({ taskId, sessionId, actor }) });
    }

    if (action === 'move') {
      const taskId = text(body.taskId, 80);
      const columnId = text(body.columnId, 80);
      if (!taskId || !columnId) throw new Error('Faltan taskId y columnId.');
      return NextResponse.json({
        ok: true,
        task: await moveTask({ taskId, columnId, actor, organizationId: org.organizationId, sessionId }),
      });
    }

    if (action === 'comment') {
      const taskId = text(body.taskId, 80);
      const comment = text(body.body, 3_000);
      if (!taskId || !comment) throw new Error('Faltan taskId y comentario.');
      return NextResponse.json({
        ok: true,
        result: await addTaskComment({
          taskId,
          actor,
          organizationId: org.organizationId,
          sessionId,
          actorKind: 'human',
          authorAddress: actor,
          body: comment,
        }),
      });
    }

    if (action === 'evidence') {
      const taskId = text(body.taskId, 80);
      const label = text(body.label, 300);
      if (!taskId || !label) throw new Error('Faltan taskId y evidencia.');
      const kind = ['activity', 'tool', 'message', 'url', 'manual'].includes(String(body.kind))
        ? (body.kind as 'activity' | 'tool' | 'message' | 'url' | 'manual')
        : 'manual';
      return NextResponse.json({
        ok: true,
        result: await addTaskEvidence({
          taskId,
          actor,
          organizationId: org.organizationId,
          sessionId,
          kind,
          label,
          ref: text(body.ref, 500),
          verified: body.verified === true,
        }),
      });
    }

    if (action === 'column') {
      const label = text(body.label, 60);
      if (!label) throw new Error('Falta el nombre de la columna.');
      return NextResponse.json({
        ok: true,
        column: await createTaskColumn({
          organizationId: org.organizationId,
          sessionId,
          actor,
          label,
          category: ['backlog', 'ready', 'in_progress', 'review', 'done', 'custom'].includes(String(body.category))
            ? (body.category as 'backlog' | 'ready' | 'in_progress' | 'review' | 'done' | 'custom')
            : 'custom',
        }),
      });
    }

    if (action === 'plan') {
      const title = text(body.title, 200);
      const summary = text(body.summary, 4_000);
      if (!title || !summary) throw new Error('Faltan título y resumen del plan.');
      return NextResponse.json({
        ok: true,
        plan: await createPlan({
          organizationId: org.organizationId,
          sessionId,
          actor,
          title,
          summary,
          diagnosis: text(body.diagnosis, 4_000),
          strategy: text(body.strategy, 4_000),
          assumptions: strings(body.assumptions, 20),
          risks: strings(body.risks, 20),
          capacityGaps: strings(body.capacityGaps, 20),
          measurementPlan: strings(body.measurementPlan, 20),
        }),
      });
    }

    if (action === 'activatePlan') {
      const planId = text(body.planId, 80);
      if (!planId) throw new Error('Falta planId.');
      return NextResponse.json({ ok: true, result: await activatePlan({ planId, actorAddress: actor, sessionId }) });
    }

    if (action === 'objective') {
      const title = text(body.title, 200);
      const metric = body.metric && typeof body.metric === 'object' ? (body.metric as any) : null;
      if (!title || !metric) throw new Error('Faltan título y métrica.');
      return NextResponse.json({
        ok: true,
        objective: await createObjective({
          organizationId: org.organizationId,
          sessionId,
          actor,
          title,
          description: text(body.description, 2_000),
          planId: text(body.planId, 80),
          owner: text(body.owner, 120),
          metric: {
            name: String(metric.name ?? 'Resultado').slice(0, 120),
            unit: String(metric.unit ?? 'unidades').slice(0, 40),
            baseline: Number.isFinite(Number(metric.baseline)) ? Number(metric.baseline) : undefined,
            target: Number(metric.target) || 0,
            current: Number.isFinite(Number(metric.current)) ? Number(metric.current) : undefined,
            sourceKind: ['none', 'manual', 'activity', 'external'].includes(String(metric.sourceKind))
              ? metric.sourceKind
              : 'none',
            sourceRef: text(metric.sourceRef, 200),
            measurementStatus: ['available', 'unavailable', 'pending'].includes(String(metric.measurementStatus))
              ? metric.measurementStatus
              : 'unavailable',
          },
        }),
      });
    }

    if (action === 'metric') {
      const objectiveId = text(body.objectiveId, 80);
      if (!objectiveId || !Number.isFinite(Number(body.value))) throw new Error('Faltan objectiveId y value.');
      return NextResponse.json({
        ok: true,
        result: await updateObjectiveMetric({
          organizationId: org.organizationId,
          sessionId,
          objectiveId,
          value: Number(body.value),
          source: text(body.source, 120) ?? 'manual',
          evidence: text(body.evidence, 500),
          recordedBy: actor,
        }),
      });
    }

    return NextResponse.json({ ok: false, error: { code: 'BAD_REQUEST', message: 'Acción no reconocida.' } }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo actualizar el tablero.';
    const forbidden = /forbidden|rol|no pertenece|not_member|operator/i.test(message);
    return NextResponse.json(
      { ok: false, error: { code: forbidden ? 'FORBIDDEN' : 'TASK_ACTION_FAILED', message } },
      { status: forbidden ? 403 : 400 }
    );
  }
}

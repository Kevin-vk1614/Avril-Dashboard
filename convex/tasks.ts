/**
 * Operaciones de tareas, planes y objetivos (I06/I07).
 *
 * `tasks.columnId` es la fuente de verdad del estado operativo. Kanban es una
 * proyección de esta tabla; no hay tarjetas paralelas. Las actividades siguen
 * en `harnessActivities` y se enlazan con `taskId`.
 */
import { mutation, query } from './_generated/server';
import { v } from 'convex/values';
import { requireEntity } from './lib/authz';
import { requireOrgRole, resolveActorRole } from './lib/extensionAccess';

const SERVER_SECRET_ENV = 'CONVEX_SERVER_SECRET';
const TOKEN_TTL_MS = 30 * 60 * 1000;

function requireServerSecret(serverSecret: string | undefined) {
  const expected = process.env[SERVER_SECRET_ENV];
  if (!expected || serverSecret !== expected) {
    throw new Error('Unauthorized: invalid or missing server secret.');
  }
}

const COLUMN_DEFS = [
  { key: 'backlog', label: 'Backlog', category: 'backlog', isTerminal: false },
  { key: 'ready', label: 'Ready', category: 'ready', isTerminal: false },
  { key: 'in_progress', label: 'In Progress', category: 'in_progress', isTerminal: false },
  { key: 'review', label: 'Review', category: 'review', isTerminal: false },
  { key: 'done', label: 'Done', category: 'done', isTerminal: true },
] as const;

const priorityValidator = v.union(v.literal('low'), v.literal('medium'), v.literal('high'), v.literal('urgent'));
const columnCategoryValidator = v.union(
  v.literal('backlog'),
  v.literal('ready'),
  v.literal('in_progress'),
  v.literal('review'),
  v.literal('done'),
  v.literal('custom')
);

function nowIso() {
  return new Date().toISOString();
}

function safeKey(value: string, field: string) {
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(trimmed)) throw new Error(`invalid_${field}`);
  return trimmed;
}

async function getSession(ctx: any, organizationId: any, sessionId: any) {
  const session = requireEntity(await ctx.db.get(sessionId), 'Orchestration session');
  if (session.organizationId !== organizationId) throw new Error('session_org_mismatch');
  return session;
}

async function ensureColumns(ctx: any, organizationId: any, sessionId: any, actor: string): Promise<any[]> {
  const existing = await ctx.db
    .query('taskColumns')
    .withIndex('by_session_order', (q: any) => q.eq('sessionId', sessionId))
    .collect();
  if (existing.length) return existing;
  const now = nowIso();
  for (let index = 0; index < COLUMN_DEFS.length; index += 1) {
    const def = COLUMN_DEFS[index];
    await ctx.db.insert('taskColumns', {
      organizationId,
      sessionId,
      key: def.key,
      label: def.label,
      order: index,
      category: def.category,
      isTerminal: def.isTerminal,
      createdBy: actor,
      createdAt: now,
    });
  }
  return await ctx.db
    .query('taskColumns')
    .withIndex('by_session_order', (q: any) => q.eq('sessionId', sessionId))
    .collect();
}

async function resolveAssignee(
  ctx: any,
  organizationId: any,
  sessionId: any,
  input: { kind?: string; agentKey?: string; address?: string }
) {
  if (!input.kind) return {};
  if (input.kind === 'agent') {
    const agentKey = input.agentKey?.trim().toLowerCase();
    if (!agentKey) throw new Error('missing_agent_assignee');
    const agent = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session_agentKey', (q: any) =>
        q.eq('sessionId', sessionId).eq('agentKey', agentKey)
      )
      .first();
    if (!agent) throw new Error('assignee_agent_not_in_session');
    return { assigneeKind: 'agent' as const, assigneeAgentKey: agentKey };
  }
  if (input.kind === 'human') {
    const address = input.address?.trim().toLowerCase();
    if (!address || !/^0x[a-f0-9]{40}$/.test(address)) throw new Error('invalid_human_assignee');
    const user = await ctx.db
      .query('users')
      .withIndex('by_wallet', (q: any) => q.eq('walletAddress', address))
      .first();
    if (!user) throw new Error('assignee_human_not_member');
    const membership = await ctx.db
      .query('memberships')
      .withIndex('by_org_user', (q: any) => q.eq('organizationId', organizationId).eq('userId', user._id))
      .first();
    if (!membership) throw new Error('assignee_human_not_member');
    return { assigneeKind: 'human' as const, assigneeAddress: address };
  }
  throw new Error('invalid_assignee_kind');
}

async function resolveCollaborators(
  ctx: any,
  organizationId: any,
  sessionId: any,
  raw: any[]
) {
  const result: any[] = [];
  for (const entry of raw.slice(0, 12)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const kind = entry.kind === 'agent' || entry.kind === 'human' ? entry.kind : null;
    if (!kind) continue;
    const resolved = await resolveAssignee(ctx, organizationId, sessionId, {
      kind,
      agentKey: typeof entry.agentKey === 'string' ? entry.agentKey : undefined,
      address: typeof entry.address === 'string' ? entry.address : undefined,
    });
    result.push({
      kind,
      ...(resolved.assigneeAgentKey ? { agentKey: resolved.assigneeAgentKey } : {}),
      ...(resolved.assigneeAddress ? { address: resolved.assigneeAddress } : {}),
      ...(typeof entry.name === 'string' ? { name: entry.name.slice(0, 120) } : {}),
    });
  }
  return result;
}

function legacyColumn(task: any): string {
  if (task.status === 'done') return 'done';
  if (task.status === 'in_progress') return 'in_progress';
  return 'backlog';
}

function taskPublic(task: any, columns: any[]) {
  const columnId = task.columnId ?? legacyColumn(task);
  const column = columns.find((entry) => entry.key === columnId) ?? columns[0] ?? null;
  return {
    _id: String(task._id),
    organizationId: String(task.organizationId),
    sessionId: task.sessionId ? String(task.sessionId) : null,
    title: task.title,
    description: task.description ?? null,
    columnId: column?.key ?? columnId,
    columnCategory: column?.category ?? 'backlog',
    isTerminal: column?.isTerminal === true,
    priority: task.priority ?? 'medium',
    assigneeKind: task.assigneeKind ?? null,
    assigneeAgentKey: task.assigneeAgentKey ?? null,
    assigneeAddress: task.assigneeAddress ?? null,
    collaborators: task.collaborators ?? [],
    objectiveId: task.objectiveId ? String(task.objectiveId) : null,
    planId: task.planId ? String(task.planId) : null,
    labels: task.labels ?? [],
    dependencies: (task.dependencies ?? []).map(String),
    requirements: task.requirements ?? [],
    blockers: task.blockers ?? [],
    acceptanceCriteria: task.acceptanceCriteria ?? [],
    acceptedCriteria: task.acceptedCriteria ?? [],
    communicationRefs: task.communicationRefs ?? [],
    createdBy: task.createdBy ?? null,
    updatedAt: task.updatedAt ?? task.createdAt,
    createdAt: task.createdAt,
    legacy: !task.sessionId,
  };
}

async function assertDoneAllowed(ctx: any, task: any, column: any, actor: string) {
  if (column?.category !== 'done') return;
  const criteria: string[] = task.acceptanceCriteria ?? [];
  if (!criteria.length) return;
  if (!actor.startsWith('agent:')) return; // el humano puede forzar, con evento
  const accepted = new Set<string>(task.acceptedCriteria ?? []);
  if (criteria.some((criterion) => !accepted.has(criterion))) {
    throw new Error('done_requires_criteria');
  }
}

function taskEvent(ctx: any, task: any, type: string, actor: string, payload?: unknown) {
  return ctx.db.insert('taskEvents', {
    taskId: task._id,
    organizationId: task.organizationId,
    ...(task.sessionId ? { sessionId: task.sessionId } : {}),
    type,
    actor,
    ...(payload !== undefined ? { payload } : {}),
    createdAt: nowIso(),
  });
}

/** Emite un token efímero para la consulta reactiva del tablero. */
export const issueBoardTokenServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    role: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    await ensureColumns(ctx, args.organizationId, args.sessionId, 'system');
    const token = `bt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}${Math.random()
      .toString(36)
      .slice(2)}`;
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    await ctx.db.insert('boardTokens', {
      token,
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      role: args.role,
      expiresAt,
      createdAt: nowIso(),
    });
    return { token, expiresAt };
  },
});

/** Tablero reactivo: una sola consulta por sesión, aislada por token. */
export const getBoardServer = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('boardTokens')
      .withIndex('by_token', (q) => q.eq('token', args.token))
      .first();
    if (!record) return { ok: false as const, code: 'TOKEN_INVALID' as const };
    if (record.expiresAt < Date.now()) return { ok: false as const, code: 'TOKEN_EXPIRED' as const };
    const session = await ctx.db.get(record.sessionId);
    if (!session || session.organizationId !== record.organizationId) {
      return { ok: false as const, code: 'TOKEN_INVALID' as const };
    }

    const columns = await ctx.db
      .query('taskColumns')
      .withIndex('by_session_order', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const tasks = await ctx.db
      .query('tasks')
      .withIndex('by_session', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const legacy = await ctx.db
      .query('tasks')
      .withIndex('by_org_createdAt', (q) => q.eq('organizationId', record.organizationId))
      .order('desc')
      .take(50);
    const plans = await ctx.db
      .query('plans')
      .withIndex('by_session_version', (q) => q.eq('sessionId', record.sessionId))
      .order('desc')
      .take(20);
    const objectives = await ctx.db
      .query('objectives')
      .withIndex('by_session', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const agents = await ctx.db
      .query('orchestrationAgents')
      .withIndex('by_session', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const memberships = await ctx.db
      .query('memberships')
      .withIndex('by_org_user', (q) => q.eq('organizationId', record.organizationId))
      .collect();
    const latestMeasurements = await Promise.all(
      objectives.map(async (objective: any) => {
        const measurement = await ctx.db
          .query('objectiveMeasurements')
          .withIndex('by_objective', (q: any) => q.eq('objectiveId', objective._id))
          .order('desc')
          .first();
        return measurement
          ? {
              value: measurement.value,
              source: measurement.source,
              evidence: measurement.evidence ?? null,
              recordedBy: measurement.recordedBy,
              createdAt: measurement.createdAt,
            }
          : null;
      })
    );
    const members = await Promise.all(
      memberships.map(async (membership: any) => {
        const user = (await ctx.db.get(membership.userId)) as any;
        return {
          address: user?.walletAddress ?? null,
          email: user?.email ?? null,
          role: membership.role,
          userId: String(membership.userId),
        };
      })
    );
    const activities = await ctx.db
      .query('harnessActivities')
      .withIndex('by_session_createdAt', (q) => q.eq('sessionId', record.sessionId))
      .order('desc')
      .take(200);
    const pendingProposals = await ctx.db
      .query('agentToolProposals')
      .withIndex('by_session', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const approvalsByTask = new Map<string, any[]>();
    for (const proposal of pendingProposals) {
      if (proposal.status !== 'pending' || proposal.expiresAt < Date.now()) continue;
      const taskId = proposal.args && typeof proposal.args === 'object' ? (proposal.args as any).taskId : null;
      if (!taskId) continue;
      const key = String(taskId);
      const list = approvalsByTask.get(key) ?? [];
      list.push({ id: String(proposal._id), tool: proposal.tool, summary: proposal.summary, expiresAt: proposal.expiresAt });
      approvalsByTask.set(key, list);
    }
    const activitiesByTask = new Map<string, any[]>();
    for (const activity of activities) {
      if (!activity.taskId) continue;
      const key = String(activity.taskId);
      const list = activitiesByTask.get(key) ?? [];
      list.push({
        activityId: activity.activityId,
        runId: activity.runId,
        activity: activity.activity,
        title: activity.title,
        status: activity.status,
        harnessType: activity.harnessType,
        createdAt: activity.createdAt,
        finishedAt: activity.finishedAt ?? null,
        error: activity.error ?? null,
        resultPreview: activity.result ? JSON.stringify(activity.result).slice(0, 180) : null,
      });
      activitiesByTask.set(key, list);
    }

    return {
      ok: true as const,
      organizationId: String(record.organizationId),
      sessionId: String(record.sessionId),
      columns,
      tasks: tasks.map((task) => ({
        ...taskPublic(task, columns),
        activities: activitiesByTask.get(String(task._id)) ?? [],
        pendingApprovals: approvalsByTask.get(String(task._id)) ?? [],
      })),
      legacyTasks: legacy
        .filter((task) => !task.sessionId)
        .slice(0, 20)
        .map((task) => ({ ...taskPublic(task, columns), activities: [], pendingApprovals: [] })),
      plans,
      objectives: objectives.map((objective: any, index: number) => ({
        ...objective,
        latestMeasurement: latestMeasurements[index] ?? null,
      })),
      agents: agents.map((agent) => ({
        agentKey: agent.agentKey,
        name: agent.name,
        role: agent.role ?? null,
        status: agent.status,
      })),
      members: members.filter((member: any) => member.address),
      primaryColumnId: columns.find((column) => column.category === 'backlog')?.key ?? columns[0]?.key ?? 'backlog',
      expiresAt: record.expiresAt,
    };
  },
});

/** Resumen mínimo para el gate progresivo de Office. */
export const getOperatingSummaryServer = query({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    const [plans, tasks, objectives] = await Promise.all([
      ctx.db.query('plans').withIndex('by_session_version', (q) => q.eq('sessionId', args.sessionId)).collect(),
      ctx.db.query('tasks').withIndex('by_session', (q) => q.eq('sessionId', args.sessionId)).collect(),
      ctx.db.query('objectives').withIndex('by_session', (q) => q.eq('sessionId', args.sessionId)).collect(),
    ]);
    return {
      plans: plans.length,
      activePlans: plans.filter((plan) => plan.status === 'active').length,
      tasks: tasks.length,
      openTasks: tasks.filter((task) => task.archived !== true && task.columnId !== 'done').length,
      doneTasks: tasks.filter((task) => task.columnId === 'done').length,
      objectives: objectives.length,
    };
  },
});

export const getTaskDetailServer = query({
  args: { token: v.string(), taskId: v.id('tasks') },
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query('boardTokens')
      .withIndex('by_token', (q) => q.eq('token', args.token))
      .first();
    if (!record || record.expiresAt < Date.now()) return { ok: false as const, code: 'TOKEN_INVALID' as const };
    const task = await ctx.db.get(args.taskId);
    if (!task || task.organizationId !== record.organizationId) {
      return { ok: false as const, code: 'TASK_NOT_FOUND' as const };
    }
    if (task.sessionId && task.sessionId !== record.sessionId) {
      return { ok: false as const, code: 'TASK_NOT_FOUND' as const };
    }
    const columns = await ctx.db
      .query('taskColumns')
      .withIndex('by_session_order', (q) => q.eq('sessionId', record.sessionId))
      .collect();
    const [comments, evidence, activities, objective, pendingProposals, history] = await Promise.all([
      ctx.db.query('taskComments').withIndex('by_task', (q) => q.eq('taskId', args.taskId)).order('asc').collect(),
      ctx.db.query('taskEvidence').withIndex('by_task', (q) => q.eq('taskId', args.taskId)).order('asc').collect(),
      ctx.db.query('harnessActivities').withIndex('by_task', (q) => q.eq('taskId', args.taskId)).order('desc').take(30),
      task.objectiveId ? ctx.db.get(task.objectiveId) : null,
      ctx.db.query('agentToolProposals').withIndex('by_session', (q) => q.eq('sessionId', record.sessionId)).collect(),
      ctx.db.query('taskEvents').withIndex('by_task', (q) => q.eq('taskId', args.taskId)).order('desc').take(40),
    ]);
    return {
      ok: true as const,
      task: taskPublic(task, columns),
      comments,
      evidence,
      objective: objective ?? null,
      history: history.map((event: any) => ({
        _id: String(event._id),
        type: event.type,
        actor: event.actor ?? null,
        payload: event.payload ?? null,
        createdAt: event.createdAt,
      })),
      pendingApprovals: pendingProposals
        .filter(
          (proposal: any) =>
            proposal.status === 'pending' &&
            proposal.expiresAt >= Date.now() &&
            proposal.args &&
            typeof proposal.args === 'object' &&
            String(proposal.args.taskId) === String(args.taskId)
        )
        .map((proposal: any) => ({ id: String(proposal._id), tool: proposal.tool, summary: proposal.summary, expiresAt: proposal.expiresAt })),
      activities: activities.map((activity: any) => ({
        activityId: activity.activityId,
        runId: activity.runId,
        activity: activity.activity,
        title: activity.title,
        status: activity.status,
        harnessType: activity.harnessType,
        result: activity.result ?? null,
        error: activity.error ?? null,
        createdAt: activity.createdAt,
        finishedAt: activity.finishedAt ?? null,
      })),
    };
  },
});

export const adoptLegacyTaskServer = mutation({
  args: {
    serverSecret: v.string(),
    taskId: v.id('tasks'),
    sessionId: v.id('orchestrationSessions'),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const task = requireEntity(await ctx.db.get(args.taskId), 'Task');
    if (task.sessionId) throw new Error('task_already_in_session');
    const session = await getSession(ctx, task.organizationId, args.sessionId);
    if (session.organizationId !== task.organizationId) throw new Error('session_org_mismatch');
    const columns = await ensureColumns(ctx, task.organizationId, args.sessionId, args.actor);
    const backlog = columns.find((column: any) => column.category === 'backlog') ?? columns[0];
    await ctx.db.patch(args.taskId, {
      sessionId: args.sessionId,
      columnId: backlog.key,
      updatedAt: nowIso(),
    });
    await taskEvent(ctx, task, 'task.adopted', args.actor, { sessionId: String(args.sessionId) });
    return taskPublic(await ctx.db.get(args.taskId), columns);
  },
});

export const createTaskServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    actor: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    columnId: v.optional(v.string()),
    priority: v.optional(priorityValidator),
    assigneeKind: v.optional(v.union(v.literal('agent'), v.literal('human'))),
    assigneeAgentKey: v.optional(v.string()),
    assigneeAddress: v.optional(v.string()),
    collaborators: v.optional(v.array(v.any())),
    objectiveId: v.optional(v.id('objectives')),
    planId: v.optional(v.id('plans')),
    labels: v.optional(v.array(v.string())),
    dependencies: v.optional(v.array(v.id('tasks'))),
    requirements: v.optional(v.array(v.any())),
    blockers: v.optional(v.array(v.any())),
    acceptanceCriteria: v.optional(v.array(v.string())),
    acceptedCriteria: v.optional(v.array(v.string())),
    communicationRefs: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    const columns = await ensureColumns(ctx, args.organizationId, args.sessionId, args.actor);
    const title = args.title.trim().slice(0, 200);
    if (!title) throw new Error('empty_title');
    const columnId =
      args.columnId ??
      columns.find((column: any) => column.category === 'backlog')?.key ??
      columns[0].key;
    if (!columns.some((column: any) => column.key === columnId)) throw new Error('unknown_column');
    const assignee = await resolveAssignee(ctx, args.organizationId, args.sessionId, {
      kind: args.assigneeKind,
      agentKey: args.assigneeAgentKey,
      address: args.assigneeAddress,
    });
    if (args.objectiveId) {
      const objective = await ctx.db.get(args.objectiveId);
      if (!objective || objective.sessionId !== args.sessionId) throw new Error('objective_not_in_session');
    }
    if (args.planId) {
      const plan = await ctx.db.get(args.planId);
      if (!plan || plan.sessionId !== args.sessionId) throw new Error('plan_not_in_session');
    }
    const collaborators = args.collaborators?.length
      ? await resolveCollaborators(ctx, args.organizationId, args.sessionId, args.collaborators)
      : [];
    const dependencies: any[] = [];
    for (const dependency of args.dependencies ?? []) {
      const row = await ctx.db.get(dependency);
      if (!row || row.organizationId !== args.organizationId) throw new Error('dependency_not_found');
      if (row._id === undefined) continue;
      dependencies.push(row._id);
    }
    const now = nowIso();
    const taskId = await ctx.db.insert('tasks', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      title,
      ...(args.description ? { description: args.description.trim().slice(0, 4_000) } : {}),
      columnId,
      priority: args.priority ?? 'medium',
      ...assignee,
      ...(collaborators.length ? { collaborators } : {}),
      ...(args.objectiveId ? { objectiveId: args.objectiveId } : {}),
      ...(args.planId ? { planId: args.planId } : {}),
      ...(args.labels?.length ? { labels: args.labels.slice(0, 8).map((label) => label.slice(0, 40)) } : {}),
      ...(dependencies.length ? { dependencies } : {}),
      ...(args.requirements?.length ? { requirements: args.requirements.slice(0, 12) } : {}),
      ...(args.blockers?.length ? { blockers: args.blockers.slice(0, 12) } : {}),
      ...(args.acceptanceCriteria?.length
        ? { acceptanceCriteria: args.acceptanceCriteria.slice(0, 12).map((item) => item.slice(0, 300)) }
        : {}),
      ...(args.acceptedCriteria?.length ? { acceptedCriteria: args.acceptedCriteria.slice(0, 12) } : {}),
      ...(args.communicationRefs?.length ? { communicationRefs: args.communicationRefs.slice(0, 20) } : {}),
      createdBy: args.actor,
      updatedAt: now,
      createdAt: now,
    });
    const task = await ctx.db.get(taskId);
    await taskEvent(ctx, task, 'task.created', args.actor);
    return taskPublic(task, columns);
  },
});

export const updateTaskServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    taskId: v.id('tasks'),
    actor: v.string(),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    columnId: v.optional(v.string()),
    priority: v.optional(priorityValidator),
    assigneeKind: v.optional(v.union(v.literal('agent'), v.literal('human'))),
    assigneeAgentKey: v.optional(v.string()),
    assigneeAddress: v.optional(v.string()),
    clearAssignee: v.optional(v.boolean()),
    collaborators: v.optional(v.array(v.any())),
    objectiveId: v.optional(v.id('objectives')),
    planId: v.optional(v.id('plans')),
    labels: v.optional(v.array(v.string())),
    dependencies: v.optional(v.array(v.id('tasks'))),
    requirements: v.optional(v.array(v.any())),
    blockers: v.optional(v.array(v.any())),
    acceptanceCriteria: v.optional(v.array(v.string())),
    acceptedCriteria: v.optional(v.array(v.string())),
    communicationRefs: v.optional(v.array(v.string())),
    accepted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const task = requireEntity(await ctx.db.get(args.taskId), 'Task');
    if (args.organizationId && task.organizationId !== args.organizationId) throw new Error('task_org_mismatch');
    if (args.sessionId && task.sessionId !== args.sessionId) throw new Error('task_session_mismatch');
    if (!task.sessionId) throw new Error('legacy_task_requires_adoption');
    const session = await getSession(ctx, task.organizationId, task.sessionId);
    const columns = await ctx.db
      .query('taskColumns')
      .withIndex('by_session_order', (q) => q.eq('sessionId', task.sessionId as any))
      .collect();
    const patch: Record<string, unknown> = { updatedAt: nowIso() };
    if (args.title !== undefined) {
      const title = args.title.trim().slice(0, 200);
      if (!title) throw new Error('empty_title');
      patch.title = title;
    }
    if (args.description !== undefined) patch.description = args.description.trim().slice(0, 4_000);
    if (args.columnId !== undefined) {
      const targetColumn = columns.find((column) => column.key === args.columnId);
      if (!targetColumn) throw new Error('unknown_column');
      await assertDoneAllowed(
        ctx,
        {
          ...task,
          ...(args.acceptanceCriteria !== undefined ? { acceptanceCriteria: args.acceptanceCriteria } : {}),
          ...(args.acceptedCriteria !== undefined ? { acceptedCriteria: args.acceptedCriteria } : {}),
        },
        targetColumn,
        args.actor
      );
      patch.columnId = args.columnId;
    }
    if (args.priority !== undefined) patch.priority = args.priority;
    if (args.clearAssignee) {
      patch.assigneeKind = undefined;
      patch.assigneeAgentKey = undefined;
      patch.assigneeAddress = undefined;
    } else if (args.assigneeKind !== undefined) {
      Object.assign(
        patch,
        await resolveAssignee(ctx, task.organizationId, task.sessionId, {
          kind: args.assigneeKind,
          agentKey: args.assigneeAgentKey,
          address: args.assigneeAddress,
        })
      );
    }
    if (args.collaborators !== undefined) {
      patch.collaborators = await resolveCollaborators(ctx, task.organizationId, task.sessionId, args.collaborators);
    }
    if (args.labels !== undefined) patch.labels = args.labels;
    if (args.dependencies !== undefined) patch.dependencies = args.dependencies;
    if (args.requirements !== undefined) patch.requirements = args.requirements;
    if (args.blockers !== undefined) patch.blockers = args.blockers;
    if (args.acceptanceCriteria !== undefined) {
      patch.acceptanceCriteria = args.acceptanceCriteria;
      const criteria = new Set(args.acceptanceCriteria);
      patch.acceptedCriteria = ((task.acceptedCriteria ?? []) as string[]).filter((criterion) => criteria.has(criterion));
    }
    if (args.acceptedCriteria !== undefined) {
      const criteria = new Set((args.acceptanceCriteria ?? task.acceptanceCriteria ?? []) as string[]);
      patch.acceptedCriteria = args.acceptedCriteria.filter((criterion) => criteria.has(criterion));
    }
    if (args.communicationRefs !== undefined) patch.communicationRefs = args.communicationRefs;
    if (args.objectiveId !== undefined) {
      const objective = await ctx.db.get(args.objectiveId);
      if (!objective || objective.sessionId !== task.sessionId) throw new Error('objective_not_in_session');
      patch.objectiveId = args.objectiveId;
    }
    if (args.planId !== undefined) {
      const plan = await ctx.db.get(args.planId);
      if (!plan || plan.sessionId !== task.sessionId) throw new Error('plan_not_in_session');
      patch.planId = args.planId;
    }
    await ctx.db.patch(args.taskId, patch);
    await taskEvent(ctx, task, 'task.updated', args.actor, {
      fields: Object.keys(patch).filter((key) => key !== 'updatedAt'),
      accepted: args.accepted === true,
    });
    const updated = await ctx.db.get(args.taskId);
    return taskPublic(updated, columns);
  },
});

export const moveTaskServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    taskId: v.id('tasks'),
    columnId: v.string(),
    actor: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const task = requireEntity(await ctx.db.get(args.taskId), 'Task');
    if (args.organizationId && task.organizationId !== args.organizationId) throw new Error('task_org_mismatch');
    if (args.sessionId && task.sessionId !== args.sessionId) throw new Error('task_session_mismatch');
    if (!task.sessionId) throw new Error('legacy_task_requires_adoption');
    const columns = await ctx.db
      .query('taskColumns')
      .withIndex('by_session_order', (q) => q.eq('sessionId', task.sessionId as any))
      .collect();
    const targetColumn = columns.find((column) => column.key === args.columnId);
    if (!targetColumn) throw new Error('unknown_column');
    await assertDoneAllowed(ctx, task, targetColumn, args.actor);
    await ctx.db.patch(args.taskId, { columnId: args.columnId, updatedAt: nowIso() });
    await taskEvent(ctx, task, 'task.moved', args.actor, { from: task.columnId ?? legacyColumn(task), to: args.columnId });
    return taskPublic({ ...task, columnId: args.columnId, updatedAt: nowIso() }, columns);
  },
});

export const addTaskCommentServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    taskId: v.id('tasks'),
    actor: v.string(),
    actorKind: v.union(v.literal('human'), v.literal('agent')),
    authorAgentKey: v.optional(v.string()),
    authorAddress: v.optional(v.string()),
    authorName: v.optional(v.string()),
    body: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const task = requireEntity(await ctx.db.get(args.taskId), 'Task');
    if (args.organizationId && task.organizationId !== args.organizationId) throw new Error('task_org_mismatch');
    if (args.sessionId && task.sessionId !== args.sessionId) throw new Error('task_session_mismatch');
    if (!task.sessionId) throw new Error('legacy_task_requires_adoption');
    const body = args.body.trim().slice(0, 3_000);
    if (!body) throw new Error('empty_comment');
    await ctx.db.insert('taskComments', {
      taskId: args.taskId,
      organizationId: task.organizationId,
      sessionId: task.sessionId,
      authorKind: args.actorKind,
      ...(args.authorAgentKey ? { authorAgentKey: args.authorAgentKey } : {}),
      ...(args.authorAddress ? { authorAddress: args.authorAddress } : {}),
      ...(args.authorName ? { authorName: args.authorName } : {}),
      body,
      createdAt: nowIso(),
    });
    await ctx.db.patch(args.taskId, { updatedAt: nowIso() });
    await taskEvent(ctx, task, 'task.comment', args.actor, { preview: body.slice(0, 160) });
    return { ok: true as const };
  },
});

export const addTaskEvidenceServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    taskId: v.id('tasks'),
    actor: v.string(),
    kind: v.union(v.literal('activity'), v.literal('tool'), v.literal('message'), v.literal('url'), v.literal('manual')),
    label: v.string(),
    ref: v.optional(v.string()),
    verified: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const task = requireEntity(await ctx.db.get(args.taskId), 'Task');
    if (args.organizationId && task.organizationId !== args.organizationId) throw new Error('task_org_mismatch');
    if (args.sessionId && task.sessionId !== args.sessionId) throw new Error('task_session_mismatch');
    if (!task.sessionId) throw new Error('legacy_task_requires_adoption');
    const label = args.label.trim().slice(0, 300);
    if (!label) throw new Error('empty_evidence');
    await ctx.db.insert('taskEvidence', {
      taskId: args.taskId,
      organizationId: task.organizationId,
      sessionId: task.sessionId,
      kind: args.kind,
      label,
      ...(args.ref ? { ref: args.ref.slice(0, 500) } : {}),
      verified: args.verified === true,
      createdBy: args.actor,
      createdAt: nowIso(),
    });
    await ctx.db.patch(args.taskId, { updatedAt: nowIso() });
    await taskEvent(ctx, task, 'task.evidence', args.actor, { kind: args.kind, label });
    return { ok: true as const };
  },
});

export const createTaskColumnServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    actor: v.string(),
    label: v.string(),
    category: v.optional(columnCategoryValidator),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    const columns = await ensureColumns(ctx, args.organizationId, args.sessionId, args.actor);
    const label = args.label.trim().slice(0, 60);
    if (!label) throw new Error('empty_label');
    const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'column';
    let key = base;
    let suffix = 2;
    while (columns.some((column) => column.key === key)) key = `${base}_${suffix++}`;
    const order = columns.reduce((max: number, column: any) => Math.max(max, column.order), -1) + 1;
    await ctx.db.insert('taskColumns', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      key,
      label,
      order,
      category: args.category ?? 'custom',
      isTerminal: args.category === 'done',
      createdBy: args.actor,
      createdAt: nowIso(),
    });
    return { key, label, order };
  },
});

export const createPlanServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    actor: v.string(),
    title: v.string(),
    summary: v.string(),
    diagnosis: v.optional(v.string()),
    strategy: v.optional(v.string()),
    assumptions: v.optional(v.array(v.string())),
    risks: v.optional(v.array(v.string())),
    capacityGaps: v.optional(v.array(v.string())),
    measurementPlan: v.optional(v.array(v.string())),
    sourceRefs: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    const title = args.title.trim().slice(0, 200);
    const summary = args.summary.trim().slice(0, 4_000);
    if (!title || !summary) throw new Error('empty_plan');
    const existing = await ctx.db
      .query('plans')
      .withIndex('by_session_version', (q) => q.eq('sessionId', args.sessionId))
      .order('desc')
      .first();
    const version = (existing?.version ?? 0) + 1;
    const now = nowIso();
    const planId = await ctx.db.insert('plans', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      version,
      status: 'proposed',
      title,
      summary,
      ...(args.diagnosis ? { diagnosis: args.diagnosis.slice(0, 4_000) } : {}),
      ...(args.strategy ? { strategy: args.strategy.slice(0, 4_000) } : {}),
      assumptions: (args.assumptions ?? []).slice(0, 20).map((item) => item.slice(0, 300)),
      risks: (args.risks ?? []).slice(0, 20).map((item) => item.slice(0, 300)),
      capacityGaps: (args.capacityGaps ?? []).slice(0, 20).map((item) => item.slice(0, 300)),
      measurementPlan: (args.measurementPlan ?? []).slice(0, 20).map((item) => item.slice(0, 300)),
      ...(args.sourceRefs !== undefined ? { sourceRefs: args.sourceRefs } : {}),
      createdBy: args.actor,
      createdAt: now,
    });
    return await ctx.db.get(planId);
  },
});

export const activatePlanServer = mutation({
  args: {
    serverSecret: v.string(),
    sessionId: v.optional(v.id('orchestrationSessions')),
    planId: v.id('plans'),
    actorAddress: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const plan = requireEntity(await ctx.db.get(args.planId), 'Plan');
    if (args.sessionId && plan.sessionId !== args.sessionId) throw new Error('plan_session_mismatch');
    await requireOrgRole(ctx, plan.organizationId, args.actorAddress, 'operator');
    const current = await ctx.db
      .query('plans')
      .withIndex('by_session_status', (q) => q.eq('sessionId', plan.sessionId).eq('status', 'active'))
      .collect();
    const now = nowIso();
    for (const active of current) await ctx.db.patch(active._id, { status: 'superseded' });
    await ctx.db.patch(args.planId, { status: 'active', activatedAt: now });
    // Las tareas y objetivos existentes NO se reinician ni se duplican.
    return { ok: true as const };
  },
});

export const createObjectiveServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    actor: v.string(),
    planId: v.optional(v.id('plans')),
    title: v.string(),
    description: v.optional(v.string()),
    owner: v.optional(v.string()),
    metric: v.object({
      name: v.string(),
      unit: v.string(),
      baseline: v.optional(v.number()),
      target: v.number(),
      current: v.optional(v.number()),
      sourceKind: v.union(v.literal('none'), v.literal('manual'), v.literal('activity'), v.literal('external'), v.literal('data')),
      sourceRef: v.optional(v.string()),
      measurementStatus: v.union(v.literal('available'), v.literal('unavailable'), v.literal('pending')),
    }),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    await getSession(ctx, args.organizationId, args.sessionId);
    if (args.planId) {
      const plan = await ctx.db.get(args.planId);
      if (!plan || plan.sessionId !== args.sessionId) throw new Error('plan_not_in_session');
    }
    const now = nowIso();
    const objectiveId = await ctx.db.insert('objectives', {
      organizationId: args.organizationId,
      sessionId: args.sessionId,
      ...(args.planId ? { planId: args.planId } : {}),
      title: args.title.trim().slice(0, 200),
      ...(args.description ? { description: args.description.slice(0, 2_000) } : {}),
      ...(args.owner ? { owner: args.owner.slice(0, 120) } : {}),
      status: 'active',
      metric: { ...args.metric, name: args.metric.name.slice(0, 120), unit: args.metric.unit.slice(0, 40) },
      createdAt: now,
      updatedAt: now,
    });
    return await ctx.db.get(objectiveId);
  },
});

export const updateObjectiveMetricServer = mutation({
  args: {
    serverSecret: v.string(),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    objectiveId: v.id('objectives'),
    value: v.number(),
    source: v.string(),
    evidence: v.optional(v.string()),
    recordedBy: v.string(),
  },
  handler: async (ctx, args) => {
    requireServerSecret(args.serverSecret);
    const objective = requireEntity(await ctx.db.get(args.objectiveId), 'Objective');
    if (args.organizationId && objective.organizationId !== args.organizationId) throw new Error('objective_org_mismatch');
    if (args.sessionId && objective.sessionId !== args.sessionId) throw new Error('objective_session_mismatch');
    const now = nowIso();
    await ctx.db.insert('objectiveMeasurements', {
      organizationId: objective.organizationId,
      sessionId: objective.sessionId,
      objectiveId: args.objectiveId,
      value: args.value,
      source: args.source.slice(0, 120),
      ...(args.evidence ? { evidence: args.evidence.slice(0, 500) } : {}),
      recordedBy: args.recordedBy.slice(0, 120),
      createdAt: now,
    });
    await ctx.db.patch(args.objectiveId, {
      metric: {
        ...objective.metric,
        current: args.value,
        measurementStatus: 'available',
      },
      updatedAt: now,
    });
    return { ok: true as const };
  },
});

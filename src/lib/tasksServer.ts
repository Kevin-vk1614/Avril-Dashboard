/**
 * Server-only: tablero operativo I06/I07.
 * El estado vive en `tasks`; Kanban es una proyección.
 */
import { ConvexHttpClient } from 'convex/browser';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';
export type BoardTask = {
  _id: string;
  organizationId: string;
  sessionId: string | null;
  title: string;
  description: string | null;
  columnId: string;
  columnCategory: string;
  isTerminal: boolean;
  priority: TaskPriority;
  assigneeKind: 'agent' | 'human' | null;
  assigneeAgentKey: string | null;
  assigneeAddress: string | null;
  collaborators: Array<{ kind: 'agent' | 'human'; agentKey?: string; address?: string; name?: string }>;
  objectiveId: string | null;
  planId: string | null;
  labels: string[];
  dependencies: string[];
  requirements: Array<{ kind?: string; key?: string; label?: string; reason?: string; status?: string }>;
  blockers: Array<{ id?: string; label?: string; kind?: string; resolved?: boolean }>;
  acceptanceCriteria: string[];
  acceptedCriteria: string[];
  communicationRefs: string[];
  createdBy: string | null;
  updatedAt: string;
  createdAt: string;
  legacy: boolean;
  pendingApprovals: Array<{ id: string; tool: string; summary: string; expiresAt: number }>;
  activities: Array<{
    activityId: string;
    runId: string;
    activity: string;
    title: string;
    status: string;
    harnessType: string;
    createdAt: string;
    finishedAt: string | null;
    error: string | null;
    resultPreview: string | null;
  }>;
};

export type BoardColumn = {
  _id: string;
  key: string;
  label: string;
  order: number;
  category: 'backlog' | 'ready' | 'in_progress' | 'review' | 'done' | 'custom';
  isTerminal: boolean;
};

export type BoardPlan = {
  _id: string;
  version: number;
  status: 'proposed' | 'active' | 'superseded';
  title: string;
  summary: string;
  diagnosis?: string;
  strategy?: string;
  assumptions: string[];
  risks: string[];
  capacityGaps: string[];
  measurementPlan: string[];
  createdAt: string;
  activatedAt?: string;
};

export type BoardObjective = {
  _id: string;
  planId?: string;
  title: string;
  description?: string;
  status: string;
  owner?: string;
  metric: {
    name: string;
    unit: string;
    baseline?: number;
    target: number;
    current?: number;
    sourceKind: 'none' | 'manual' | 'activity' | 'external' | 'data';
    sourceRef?: string;
    measurementStatus: 'available' | 'unavailable' | 'pending';
  };
  latestMeasurement?: {
    value: number;
    source: string;
    evidence: string | null;
    recordedBy: string;
    createdAt: string;
  } | null;
};

export type BoardData = {
  ok: true;
  organizationId: string;
  sessionId: string;
  columns: BoardColumn[];
  tasks: BoardTask[];
  legacyTasks: BoardTask[];
  plans: BoardPlan[];
  objectives: BoardObjective[];
  agents: Array<{ agentKey: string; name: string; role: string | null; status: string }>;
  members: Array<{ address: string; email: string; role: string; userId: string }>;
  primaryColumnId: string;
  expiresAt: number;
};

export type TokenResult = { ok: true; token: string; expiresAt: number } | { ok: false; code: string };

export async function issueBoardToken(args: {
  organizationId: string;
  sessionId: string;
  role: string;
}): Promise<{ token: string; expiresAt: number }> {
  return await (client() as any).mutation('tasks:issueBoardTokenServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    sessionId: args.sessionId,
    role: args.role,
  });
}

export async function getBoard(token: string): Promise<BoardData | { ok: false; code: string }> {
  return await (client() as any).query('tasks:getBoardServer', { token });
}

export async function getOperatingSummary(args: {
  organizationId: string;
  sessionId: string;
}): Promise<{ plans: number; activePlans: number; tasks: number; openTasks: number; doneTasks: number; objectives: number }> {
  return await (client() as any).query('tasks:getOperatingSummaryServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function getTaskDetail(token: string, taskId: string): Promise<any> {
  return await (client() as any).query('tasks:getTaskDetailServer', { token, taskId });
}

export async function adoptLegacyTask(args: {
  taskId: string;
  sessionId: string;
  actor: string;
}): Promise<BoardTask> {
  return await (client() as any).mutation('tasks:adoptLegacyTaskServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function createTask(args: {
  organizationId: string;
  sessionId: string;
  actor: string;
  title: string;
  description?: string;
  columnId?: string;
  priority?: TaskPriority;
  assigneeKind?: 'agent' | 'human';
  assigneeAgentKey?: string;
  assigneeAddress?: string;
  objectiveId?: string;
  planId?: string;
  labels?: string[];
  dependencies?: string[];
  requirements?: unknown[];
  blockers?: unknown[];
  acceptanceCriteria?: string[];
  collaborators?: unknown[];
  communicationRefs?: string[];
}): Promise<BoardTask> {
  return await (client() as any).mutation('tasks:createTaskServer', {
    serverSecret: SERVER_SECRET,
    organizationId: args.organizationId,
    sessionId: args.sessionId,
    actor: args.actor,
    title: args.title,
    ...(args.description ? { description: args.description } : {}),
    ...(args.columnId ? { columnId: args.columnId } : {}),
    ...(args.priority ? { priority: args.priority } : {}),
    ...(args.assigneeKind ? { assigneeKind: args.assigneeKind } : {}),
    ...(args.assigneeAgentKey ? { assigneeAgentKey: args.assigneeAgentKey } : {}),
    ...(args.assigneeAddress ? { assigneeAddress: args.assigneeAddress } : {}),
    ...(args.objectiveId ? { objectiveId: args.objectiveId } : {}),
    ...(args.planId ? { planId: args.planId } : {}),
    ...(args.labels?.length ? { labels: args.labels } : {}),
    ...(args.dependencies?.length ? { dependencies: args.dependencies } : {}),
    ...(args.requirements?.length ? { requirements: args.requirements } : {}),
    ...(args.blockers?.length ? { blockers: args.blockers } : {}),
    ...(args.acceptanceCriteria?.length ? { acceptanceCriteria: args.acceptanceCriteria } : {}),
    ...(args.collaborators?.length ? { collaborators: args.collaborators } : {}),
    ...(args.communicationRefs?.length ? { communicationRefs: args.communicationRefs } : {}),
  });
}

export async function updateTask(args: {
  taskId: string;
  actor: string;
  organizationId?: string;
  sessionId?: string;
  [key: string]: unknown;
}): Promise<BoardTask> {
  const { taskId, actor, ...rest } = args;
  return await (client() as any).mutation('tasks:updateTaskServer', {
    serverSecret: SERVER_SECRET,
    taskId,
    actor,
    ...rest,
  });
}

export async function moveTask(args: {
  taskId: string;
  columnId: string;
  actor: string;
  organizationId?: string;
  sessionId?: string;
}): Promise<BoardTask> {
  return await (client() as any).mutation('tasks:moveTaskServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function addTaskComment(args: {
  taskId: string;
  actor: string;
  organizationId?: string;
  sessionId?: string;
  actorKind: 'human' | 'agent';
  body: string;
  authorAgentKey?: string;
  authorAddress?: string;
  authorName?: string;
}): Promise<{ ok: true }> {
  return await (client() as any).mutation('tasks:addTaskCommentServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function addTaskEvidence(args: {
  taskId: string;
  actor: string;
  organizationId?: string;
  sessionId?: string;
  kind: 'activity' | 'tool' | 'message' | 'url' | 'manual';
  label: string;
  ref?: string;
  verified?: boolean;
}): Promise<{ ok: true }> {
  return await (client() as any).mutation('tasks:addTaskEvidenceServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function createTaskColumn(args: {
  organizationId: string;
  sessionId: string;
  actor: string;
  label: string;
  category?: 'backlog' | 'ready' | 'in_progress' | 'review' | 'done' | 'custom';
}): Promise<{ key: string; label: string; order: number }> {
  return await (client() as any).mutation('tasks:createTaskColumnServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function createPlan(args: {
  organizationId: string;
  sessionId: string;
  actor: string;
  title: string;
  summary: string;
  diagnosis?: string;
  strategy?: string;
  assumptions?: string[];
  risks?: string[];
  capacityGaps?: string[];
  measurementPlan?: string[];
  sourceRefs?: unknown;
}): Promise<BoardPlan> {
  return await (client() as any).mutation('tasks:createPlanServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function activatePlan(args: {
  planId: string;
  actorAddress: string;
  sessionId?: string;
}): Promise<{ ok: true }> {
  return await (client() as any).mutation('tasks:activatePlanServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function createObjective(args: {
  organizationId: string;
  sessionId: string;
  actor: string;
  planId?: string;
  title: string;
  description?: string;
  owner?: string;
  metric: BoardObjective['metric'];
}): Promise<BoardObjective> {
  return await (client() as any).mutation('tasks:createObjectiveServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

export async function updateObjectiveMetric(args: {
  organizationId?: string;
  sessionId?: string;
  objectiveId: string;
  value: number;
  source: string;
  evidence?: string;
  recordedBy: string;
}): Promise<{ ok: true }> {
  return await (client() as any).mutation('tasks:updateObjectiveMetricServer', {
    serverSecret: SERVER_SECRET,
    ...args,
  });
}

/** Estado operativo para herramientas de agente (token efímero de lectura). */
export async function getOperatingStateForAgent(args: {
  organizationId: string;
  sessionId: string;
}): Promise<BoardData> {
  const token = await issueBoardToken({
    organizationId: args.organizationId,
    sessionId: args.sessionId,
    role: 'agent',
  });
  const board = await getBoard(token.token);
  if (!board.ok) throw new Error(board.code);
  return board;
}

import { getClient, requireServerSecret } from './convexServer';

export type ActiveWorkActivity = {
  activityId: string;
  title: string;
  activity: string;
  harnessType: string;
  sessionId: string | null;
  status: string;
  claimedBy: string | null;
  createdAt: string;
};

export type ActiveWorkDelegation = {
  delegationId: string;
  sessionId: string;
  childAgentKey: string;
  objective: string;
  status: string;
  cancelRequestedAt: string | null;
  createdAt: string;
};

export type ActiveWork = {
  activities: ActiveWorkActivity[];
  delegations: ActiveWorkDelegation[];
};

/** Trabajo pendiente/en ejecución de una organización o de sesiones concretas. */
export async function getActiveWork(input: {
  organizationId: string;
  sessionIds?: string[];
}): Promise<ActiveWork> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).query('deletion:getActiveWorkServer', {
    serverSecret,
    organizationId: input.organizationId,
    ...(input.sessionIds && input.sessionIds.length ? { sessionIds: input.sessionIds } : {}),
  })) as ActiveWork;
}

/** Cancela solo actividades en cola; las running se esperan. */
export async function cancelQueuedActivities(input: {
  organizationId: string;
  actorAddress: string;
  sessionIds?: string[];
}): Promise<{ cancelled: number; activityIds: string[] }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('deletion:cancelQueuedActivitiesServer', {
    serverSecret,
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
    ...(input.sessionIds && input.sessionIds.length ? { sessionIds: input.sessionIds } : {}),
  })) as { cancelled: number; activityIds: string[] };
}

export async function markSessionDeletionPending(input: {
  sessionId: string;
  actorAddress: string;
}): Promise<{ sessionId: string; deletingAt: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('deletion:markSessionDeletionPendingServer', {
    serverSecret,
    sessionId: input.sessionId,
    actorAddress: input.actorAddress,
  })) as { sessionId: string; deletingAt: string };
}

export async function markOrganizationDeletionPending(input: {
  organizationId: string;
  actorAddress: string;
}): Promise<{ organizationId: string; sessions: number; deletingAt: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('deletion:markOrganizationDeletionPendingServer', {
    serverSecret,
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
  })) as { organizationId: string; sessions: number; deletingAt: string };
}

export async function clearSessionDeletionPending(input: {
  sessionId: string;
  actorAddress: string;
}): Promise<{ sessionId: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('deletion:clearSessionDeletionPendingServer', {
    serverSecret,
    sessionId: input.sessionId,
    actorAddress: input.actorAddress,
  })) as { sessionId: string };
}

export async function clearOrganizationDeletionPending(input: {
  organizationId: string;
  actorAddress: string;
}): Promise<{ organizationId: string }> {
  const client = getClient();
  const serverSecret = requireServerSecret();
  return (await (client as any).mutation('deletion:clearOrganizationDeletionPendingServer', {
    serverSecret,
    organizationId: input.organizationId,
    actorAddress: input.actorAddress,
  })) as { organizationId: string };
}

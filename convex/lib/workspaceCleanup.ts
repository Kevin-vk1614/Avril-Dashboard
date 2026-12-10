/**
 * Borrado en cascada de sesiones y workspaces (Danger Zone).
 *
 * Reglas:
 * - El actor y la organización se resuelven en servidor; este módulo solo
 *   ejecuta el borrado una vez que la mutación ya validó el rol.
 * - Nunca toca datos de otra organización: todo se filtra por
 *   `organizationId` o por los `sessionId`/`chatId` que pertenecen a la sesión.
 * - Es un borrado duro. Si la transacción de Convex falla, no se persiste nada.
 * - Algunas tablas externas/legacy (tenant de OpenClaw, nonces de auth, users)
 *   no se eliminan: no pertenecen al workspace.
 */
type AnyCtx = any;

export type PurgeCounts = Record<string, number>;

async function deleteWhere(
  ctx: AnyCtx,
  table: string,
  field: string,
  value: unknown,
): Promise<number> {
  let deleted = 0;
  for (;;) {
    const batch = await ctx.db
      .query(table)
      .filter((q: any) => q.eq(q.field(field), value))
      .take(100);
    if (!batch.length) break;
    for (const row of batch) {
      await ctx.db.delete(row._id);
      deleted += 1;
    }
  }
  return deleted;
}

async function collectWhere(
  ctx: AnyCtx,
  table: string,
  field: string,
  value: unknown,
): Promise<any[]> {
  return await ctx.db
    .query(table)
    .filter((q: any) => q.eq(q.field(field), value))
    .collect();
}

async function deleteByIds(ctx: AnyCtx, table: string, ids: any[]): Promise<number> {
  let deleted = 0;
  for (const id of ids) {
    await ctx.db.delete(id);
    deleted += 1;
  }
  return deleted;
}

function add(counts: PurgeCounts, table: string, amount: number) {
  counts[table] = (counts[table] ?? 0) + amount;
}

/**
 * Borra una sesión y todo su grafo operativo.
 * - Los deploymentJobs NO se borran: se desvinculan de la sesión para conservar
 *   el historial sin tocar la infraestructura externa.
 * - Solo se borran artefactos de `_storage` referenciados por tool calls de la
 *   sesión (pertenencia demostrada).
 */
export async function deleteSessionCascade(
  ctx: AnyCtx,
  sessionId: any,
  organizationId: any,
): Promise<PurgeCounts> {
  const session = await ctx.db.get(sessionId);
  if (!session) throw new Error('session_not_found');
  if (String(session.organizationId) !== String(organizationId)) {
    throw new Error('session_org_mismatch');
  }

  const counts: PurgeCounts = {};
  const nowIso = new Date().toISOString();

  // Deployment jobs: conservar el job, quitar la referencia a la sesión.
  const deploymentJobs = await collectWhere(ctx, 'deploymentJobs', 'orchestrationSessionId', sessionId);
  for (const job of deploymentJobs) {
    await ctx.db.patch(job._id, { orchestrationSessionId: undefined, updatedAt: nowIso });
  }
  add(counts, 'deploymentJobsUnlinked', deploymentJobs.length);

  // Artefactos de tool calls de esta sesión: la referencia demuestra pertenencia.
  const toolCalls = await collectWhere(ctx, 'agentToolCalls', 'sessionId', sessionId);
  let storageDeleted = 0;
  for (const call of toolCalls) {
    if (typeof call.resultStorageId !== 'string' || !call.resultStorageId) continue;
    try {
      await ctx.storage.delete(call.resultStorageId as any);
      storageDeleted += 1;
    } catch {
      // El artefacto ya no existe o no es accesible: no bloquea el borrado.
    }
  }
  add(counts, 'storageArtifacts', storageDeleted);

  // Chats: el contenedor de la sesión + los chats por agente/delegación.
  const sessionChats = await collectWhere(ctx, 'chats', 'orchestrationSessionId', sessionId);
  const chatIds = new Set<any>();
  if (session.chatId) chatIds.add(session.chatId);
  for (const chat of sessionChats) chatIds.add(chat._id);

  for (const chatId of chatIds) {
    add(counts, 'messages', await deleteWhere(ctx, 'messages', 'chatId', chatId));
    add(
      counts,
      'chatIgnitionDrafts',
      await deleteWhere(ctx, 'chatIgnitionDrafts', 'chatId', chatId),
    );
  }

  // Objetivos con métricas de Data antes de borrar los objetivos.
  const objectives = await collectWhere(ctx, 'objectives', 'sessionId', sessionId);
  for (const objective of objectives) {
    add(counts, 'dataMetrics', await deleteWhere(ctx, 'dataMetrics', 'objectiveId', objective._id));
  }

  // Orden hijos → padres para tareas, planificación y operación.
  const sessionTables: string[] = [
    'agentMissionUsage',
    'agentMissions',
    'agentToolProposals',
    'agentToolCalls',
    'agentCheckpoints',
    'agentDelegations',
    'agentMessages',
    'agentMessageEvents',
    'intentions',
    'metacognitionStates',
    'metacognitionLessons',
    'metacognitionCycles',
    'taskEvidence',
    'taskComments',
    'taskEvents',
    'taskColumns',
    'tasks',
    'objectiveMeasurements',
    'objectives',
    'plans',
    'boardTokens',
    'harnessActivities',
    'orchestrationAgents',
    'orchestrationEvents',
    'agentEvents',
  ];
  for (const table of sessionTables) {
    add(counts, table, await deleteWhere(ctx, table, 'sessionId', sessionId));
  }

  add(counts, 'chats', await deleteByIds(ctx, 'chats', Array.from(chatIds)));
  await ctx.db.delete(sessionId);
  add(counts, 'orchestrationSessions', 1);

  return counts;
}

/**
 * Borra el workspace completo: todas sus sesiones, contexto, memberships,
 * Data, capacidades, integraciones, uso y artefactos del founder flow.
 */
export async function deleteWorkspaceCascade(
  ctx: AnyCtx,
  organizationId: any,
): Promise<PurgeCounts> {
  const counts: PurgeCounts = {};

  const sessions = await ctx.db
    .query('orchestrationSessions')
    .withIndex('by_org_updatedAt', (q: any) => q.eq('organizationId', organizationId))
    .collect();
  for (const session of sessions) {
    const sessionCounts = await deleteSessionCascade(ctx, session._id, organizationId);
    for (const [table, value] of Object.entries(sessionCounts)) add(counts, table, value);
  }

  // Data del workspace: métricas y eventos antes de las colecciones.
  for (const table of [
    'dataMetrics',
    'dataEvents',
    'dataRecordIndex',
    'dataRecords',
    'dataCollections',
  ]) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }

  // Capacidades e integraciones de la organización.
  for (const table of ['agentExtensionAssignments', 'extensions']) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }

  // Contexto compartido de la empresa.
  for (const table of ['workspaceBlueprintRevisions', 'workspaceBlueprints']) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }

  // Uso, auditoría y aprobaciones.
  for (const table of ['approvals', 'auditLogs', 'inferenceUsage']) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }

  // Wallets del workspace y sus permisos.
  const wallets = await collectWhere(ctx, 'wallets', 'organizationId', organizationId);
  for (const wallet of wallets) {
    add(
      counts,
      'walletPermissions',
      await deleteWhere(ctx, 'walletPermissions', 'walletId', wallet._id),
    );
  }
  add(counts, 'wallets', await deleteByIds(ctx, 'wallets', wallets.map((wallet) => wallet._id)));

  // Agentes legacy y sus runs.
  const legacyAgents = await collectWhere(ctx, 'agents', 'organizationId', organizationId);
  for (const agent of legacyAgents) {
    add(counts, 'agentRuns', await deleteWhere(ctx, 'agentRuns', 'agentId', agent._id));
  }
  add(counts, 'agents', await deleteByIds(ctx, 'agents', legacyAgents.map((agent) => agent._id)));
  add(counts, 'agentEvents', await deleteWhere(ctx, 'agentEvents', 'organizationId', organizationId));

  // Founder flow y despliegues del workspace.
  const founderIdeas = await collectWhere(ctx, 'founderIdeas', 'organizationId', organizationId);
  for (const idea of founderIdeas) {
    add(counts, 'founderBriefs', await deleteWhere(ctx, 'founderBriefs', 'ideaId', idea._id));
    add(counts, 'companyOptions', await deleteWhere(ctx, 'companyOptions', 'ideaId', idea._id));
    add(counts, 'selectedRoutes', await deleteWhere(ctx, 'selectedRoutes', 'ideaId', idea._id));
    const companyBlueprints = await collectWhere(ctx, 'companyBlueprints', 'ideaId', idea._id);
    for (const blueprint of companyBlueprints) {
      add(
        counts,
        'ignitionConfigs',
        await deleteWhere(ctx, 'ignitionConfigs', 'blueprintId', blueprint._id),
      );
    }
    add(
      counts,
      'companyBlueprints',
      await deleteByIds(ctx, 'companyBlueprints', companyBlueprints.map((row) => row._id)),
    );
  }
  add(counts, 'founderIdeas', await deleteByIds(ctx, 'founderIdeas', founderIdeas.map((row) => row._id)));

  const deploymentJobs = await collectWhere(ctx, 'deploymentJobs', 'organizationId', organizationId);
  for (const job of deploymentJobs) {
    add(counts, 'runtimeInstances', await deleteWhere(ctx, 'runtimeInstances', 'jobId', job._id));
  }
  add(
    counts,
    'deploymentJobs',
    await deleteByIds(ctx, 'deploymentJobs', deploymentJobs.map((job) => job._id)),
  );

  // Propuestas que referencian chats antes de borrar los chats restantes.
  add(
    counts,
    'agentToolProposals',
    await deleteWhere(ctx, 'agentToolProposals', 'organizationId', organizationId),
  );

  // Chats restantes del workspace (arquitecto, legacy, etc.) y sus mensajes.
  const remainingChats = await collectWhere(ctx, 'chats', 'organizationId', organizationId);
  for (const chat of remainingChats) {
    add(counts, 'messages', await deleteWhere(ctx, 'messages', 'chatId', chat._id));
    add(
      counts,
      'chatIgnitionDrafts',
      await deleteWhere(ctx, 'chatIgnitionDrafts', 'chatId', chat._id),
    );
  }
  add(
    counts,
    'chats',
    await deleteByIds(ctx, 'chats', remainingChats.map((chat) => chat._id)),
  );

  // Restos operativos que pudieran no colgar de una sesión.
  for (const table of [
    'chatIgnitionDrafts',
    'taskEvidence',
    'taskComments',
    'taskEvents',
    'taskColumns',
    'tasks',
    'objectiveMeasurements',
    'objectives',
    'plans',
    'boardTokens',
    'agentMissionUsage',
    'agentMissions',
    'agentCheckpoints',
    'agentDelegations',
    'agentMessages',
    'intentions',
    'metacognitionStates',
    'metacognitionLessons',
    'metacognitionCycles',
    'harnessActivities',
  ]) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }

  // Memberships, invitaciones y la organización.
  for (const table of ['organizationInvites', 'memberships']) {
    add(counts, table, await deleteWhere(ctx, table, 'organizationId', organizationId));
  }
  await ctx.db.delete(organizationId);
  add(counts, 'organizations', 1);

  return counts;
}

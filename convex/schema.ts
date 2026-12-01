import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { areaValidator, subAreaValidator } from './lib/agentAreas';

export default defineSchema({
  users: defineTable({ email: v.string(), walletAddress: v.optional(v.string()), createdAt: v.string() })
    .index('by_email', ['email'])
    .index('by_wallet', ['walletAddress']),
  organizations: defineTable({ name: v.string(), slug: v.string(), createdAt: v.string() }).index('by_slug', ['slug']),
  memberships: defineTable({ userId: v.id('users'), organizationId: v.id('organizations'), role: v.union(v.literal('owner'), v.literal('admin'), v.literal('operator'), v.literal('viewer')) }).index('by_org_user', ['organizationId', 'userId']),
  agents: defineTable({
    organizationId: v.id('organizations'),
    name: v.string(),
    status: v.union(v.literal('active'), v.literal('paused')),
    createdAt: v.string(),
    chatId: v.optional(v.id('chats')),
    area: v.optional(areaValidator),
    subArea: subAreaValidator,
  }).index('by_org', ['organizationId']).index('by_chat', ['chatId']).index('by_org_area', ['organizationId', 'area']),
  orchestrationSessions: defineTable({
    organizationId: v.id('organizations'),
    chatId: v.id('chats'),
    /** Human-facing company label for Agent Office switcher. */
    companyName: v.optional(v.string()),
    status: v.union(
      v.literal('queued'),
      v.literal('spawning'),
      v.literal('active'),
      v.literal('failed'),
      v.literal('completed')
    ),
    spawnRequestId: v.optional(v.string()),
    vpsRef: v.optional(v.string()),
    containerRef: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_chat', ['chatId'])
    .index('by_org_updatedAt', ['organizationId', 'updatedAt']),
  orchestrationAgents: defineTable({
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    parentAgentKey: v.optional(v.string()),
    name: v.string(),
    role: v.optional(v.string()),
    status: v.union(
      v.literal('spawning'),
      v.literal('idle'),
      v.literal('working'),
      v.literal('blocked'),
      v.literal('completed'),
      v.literal('error')
    ),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
    meta: v.optional(v.any()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session', ['sessionId'])
    .index('by_session_agentKey', ['sessionId', 'agentKey']),
  orchestrationEvents: defineTable({
    sessionId: v.id('orchestrationSessions'),
    type: v.string(),
    payload: v.optional(v.any()),
    createdAt: v.string(),
  }).index('by_session', ['sessionId']),
  founderIdeas: defineTable({
    organizationId: v.id('organizations'),
    founderUserId: v.optional(v.id('users')),
    /** Denormalized wallet for luck-flow lookups (also on users.walletAddress). */
    founderWallet: v.optional(v.string()),
    title: v.string(),
    ideaText: v.string(),
    targetUser: v.optional(v.string()),
    problem: v.optional(v.string()),
    monetizationPreference: v.optional(v.string()),
    businessModelPreference: v.optional(v.string()),
    desiredAutomationLevel: v.optional(v.string()),
    skillsResources: v.optional(v.string()),
    timeAvailable: v.optional(v.string()),
    country: v.optional(v.string()),
    language: v.optional(v.string()),
    channelPreferences: v.optional(v.array(v.string())),
    riskTolerance: v.optional(v.string()),
    status: v.union(
      v.literal('draft'),
      v.literal('briefing'),
      v.literal('optioning'),
      v.literal('routed'),
      v.literal('blueprinted'),
      v.literal('ignition_ready'),
      v.literal('launched')
    ),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_org_updatedAt', ['organizationId', 'updatedAt']),
  founderBriefs: defineTable({
    ideaId: v.id('founderIdeas'),
    businessSummary: v.string(),
    clarifiedProblem: v.string(),
    targetCustomer: v.string(),
    likelyOfferType: v.string(),
    likelyRevenuePath: v.string(),
    constraints: v.array(v.string()),
    recommendedLaunchPosture: v.string(),
    uncertaintyFlags: v.array(v.string()),
    rawOutput: v.optional(v.string()),
    promptVersion: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_idea', ['ideaId']),
  companyOptions: defineTable({
    ideaId: v.id('founderIdeas'),
    profile: v.union(v.literal('conservative'), v.literal('balanced'), v.literal('ambitious')),
    optionKey: v.string(),
    name: v.string(),
    businessThesis: v.string(),
    offer: v.string(),
    targetUser: v.string(),
    revenuePath: v.string(),
    minimumCompanyStructure: v.array(v.string()),
    minimumAgentStructure: v.array(v.string()),
    complexityScore: v.number(),
    recommendedLaunchMotion: v.string(),
    fitReason: v.string(),
    rawOutput: v.optional(v.string()),
    promptVersion: v.optional(v.string()),
    createdAt: v.string(),
  }).index('by_idea', ['ideaId']),
  selectedRoutes: defineTable({
    ideaId: v.id('founderIdeas'),
    selectedOptionKey: v.string(),
    selectedProfile: v.union(v.literal('conservative'), v.literal('balanced'), v.literal('ambitious')),
    rationale: v.optional(v.string()),
    selectedByUserId: v.optional(v.id('users')),
    createdAt: v.string(),
  }).index('by_idea', ['ideaId']),
  companyBlueprints: defineTable({
    ideaId: v.id('founderIdeas'),
    routeId: v.id('selectedRoutes'),
    version: v.number(),
    selectedCompanyStructure: v.array(v.string()),
    coreAgents: v.array(v.string()),
    subAgents: v.array(v.string()),
    workflows: v.array(v.string()),
    approvalsNeeded: v.array(v.string()),
    memoryRequirements: v.array(v.string()),
    toolRequirements: v.array(v.string()),
    kpis: v.array(v.string()),
    ignitionPromptInput: v.any(),
    rawOutput: v.optional(v.string()),
    promptVersion: v.optional(v.string()),
    createdAt: v.string(),
  }).index('by_idea', ['ideaId']),
  ignitionConfigs: defineTable({
    blueprintId: v.id('companyBlueprints'),
    prompt: v.string(),
    config: v.any(),
    model: v.optional(v.union(v.literal('codex'), v.literal('opus'), v.literal('venice'))),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_blueprint', ['blueprintId']),
  deploymentJobs: defineTable({
    organizationId: v.id('organizations'),
    ideaId: v.id('founderIdeas'),
    blueprintId: v.id('companyBlueprints'),
    orchestrationSessionId: v.optional(v.id('orchestrationSessions')),
    status: v.union(
      v.literal('draft'),
      v.literal('ready_to_deploy'),
      v.literal('deploying'),
      v.literal('deployed'),
      v.literal('failed'),
      v.literal('queued'),
      v.literal('running'),
      v.literal('succeeded'),
      v.literal('cancelled')
    ),
    provider: v.optional(v.string()),
    target: v.optional(v.string()),
    externalDeploymentId: v.optional(v.string()),
    callbackSecretRef: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_org_updatedAt', ['organizationId', 'updatedAt'])
    .index('by_idea', ['ideaId'])
    .index('by_session', ['orchestrationSessionId']),
  runtimeInstances: defineTable({
    jobId: v.id('deploymentJobs'),
    environment: v.union(v.literal('staging'), v.literal('production')),
    status: v.union(v.literal('starting'), v.literal('healthy'), v.literal('degraded'), v.literal('stopped'), v.literal('failed')),
    endpointUrl: v.optional(v.string()),
    vpsRef: v.optional(v.string()),
    containerRef: v.optional(v.string()),
    lastHeartbeatAt: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_job', ['jobId']),
  agentEvents: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    deploymentJobId: v.optional(v.id('deploymentJobs')),
    runtimeInstanceId: v.optional(v.id('runtimeInstances')),
    agentKey: v.optional(v.string()),
    level: v.union(v.literal('info'), v.literal('warn'), v.literal('error')),
    type: v.string(),
    message: v.string(),
    payload: v.optional(v.any()),
    createdAt: v.string(),
  })
    .index('by_org_time', ['organizationId', 'createdAt'])
    .index('by_session', ['sessionId']),
  agentRuns: defineTable({ organizationId: v.id('organizations'), agentId: v.id('agents'), taskId: v.optional(v.id('tasks')), status: v.union(v.literal('queued'), v.literal('running'), v.literal('success'), v.literal('failed')), createdAt: v.string() }).index('by_agent', ['agentId']),
  tasks: defineTable({ organizationId: v.id('organizations'), title: v.string(), status: v.union(v.literal('todo'), v.literal('in_progress'), v.literal('done')), priority: v.union(v.literal('low'), v.literal('medium'), v.literal('high')), assigneeAgentId: v.optional(v.id('agents')), createdAt: v.string() }).index('by_org_status', ['organizationId', 'status']),
  taskEvents: defineTable({ taskId: v.id('tasks'), type: v.string(), payload: v.optional(v.any()), createdAt: v.string() }).index('by_task', ['taskId']),
  chats: defineTable({
    organizationId: v.optional(v.id('organizations')),
    title: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
    agentId: v.optional(v.id('agents')),
    /**
     * 'architect' = entrevista de founder con Avril (legacy: undefined).
     * 'agent' = conversación 1:1 con un agente del Agent Office.
     */
    kind: v.optional(v.union(v.literal('architect'), v.literal('agent'))),
    /** Solo en kind='agent': sesión de orquestación y agentKey dueños de esta conversación. */
    orchestrationSessionId: v.optional(v.id('orchestrationSessions')),
    agentKey: v.optional(v.string()),
    summary: v.optional(v.string()),
    summaryUpdatedAt: v.optional(v.string()),
  })
    .index('by_org', ['organizationId'])
    .index('by_updatedAt', ['updatedAt'])
    .index('by_agent', ['agentId'])
    .index('by_session_agent', ['orchestrationSessionId', 'agentKey']),
  messages: defineTable({
    chatId: v.id('chats'),
    authorType: v.union(v.literal('human'), v.literal('agent')),
    authorId: v.string(),
    content: v.string(),
    /** Metacognición del turno (S06): fuentes, confianza, límites. Solo en respuestas de agente. */
    meta: v.optional(v.any()),
    createdAt: v.string(),
  })
    .index('by_chat', ['chatId'])
    .index('by_chat_createdAt', ['chatId', 'createdAt']),
  /** Latest Avril chat → ignition export for this thread (full demo path). */
  chatIgnitionDrafts: defineTable({
    organizationId: v.id('organizations'),
    chatId: v.id('chats'),
    phase: v.optional(v.string()),
    status: v.union(v.literal('collecting'), v.literal('ready'), v.literal('spawned')),
    captured: v.optional(v.any()),
    ignitionPrompt: v.optional(v.string()),
    handoffPayload: v.optional(v.any()),
    lastArchitectPayload: v.optional(v.any()),
    spawnSessionId: v.optional(v.id('orchestrationSessions')),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_chat', ['chatId']),
  /**
   * Traza persistida de las tools del orquestador (S03): qué consultó/ejecutó,
   * resultado y a qué run/actividad apuntó. Sobrevive a recargas y es auditable.
   */
  /**
   * Propuestas de ejecución persistidas (S02b punto 2): la confirmación se vincula
   * a este id y solo puede consumirse una vez (claim atómico).
   */
  agentToolProposals: defineTable({
    chatId: v.id('chats'),
    sessionId: v.id('orchestrationSessions'),
    organizationId: v.id('organizations'),
    agentKey: v.string(),
    tool: v.string(),
    args: v.any(),
    summary: v.string(),
    status: v.union(
      v.literal('pending'),
      v.literal('executing'),
      v.literal('executed'),
      v.literal('failed'),
      v.literal('cancelled'),
      v.literal('expired')
    ),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    expiresAt: v.number(),
    claimedAt: v.optional(v.string()),
    finishedAt: v.optional(v.string()),
  })
    .index('by_chat', ['chatId'])
    .index('by_session', ['sessionId'])
    .index('by_status', ['status']),
  agentToolCalls: defineTable({
    chatId: v.id('chats'),
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    tool: v.string(),
    args: v.any(),
    ok: v.boolean(),
    error: v.optional(v.string()),
    runId: v.optional(v.string()),
    activityId: v.optional(v.string()),
    createdAt: v.string(),
  })
    .index('by_chat', ['chatId'])
    .index('by_session', ['sessionId']),
  /**
   * Intención estratégica (una por sesión) y particulares por arnés.
   * Texto breve, persistente, editable por conversación; no es una orden de ejecución.
   */
  intentions: defineTable({
    sessionId: v.id('orchestrationSessions'),
    organizationId: v.id('organizations'),
    scope: v.union(v.literal('strategic'), v.literal('harness')),
    harnessType: v.optional(v.string()),
    body: v.string(),
    source: v.union(v.literal('user'), v.literal('orchestrator'), v.literal('harness')),
    updatedBy: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session', ['sessionId'])
    .index('by_session_scope', ['sessionId', 'scope'])
    .index('by_session_harness', ['sessionId', 'harnessType']),
  /** Metacognition v0.1: estado por agente (habilitado, cadencia, cursor, lease). */
  metacognitionStates: defineTable({
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    organizationId: v.id('organizations'),
    enabled: v.boolean(),
    cadenceMs: v.number(),
    lastCycleAt: v.optional(v.string()),
    lastProcessedAt: v.optional(v.string()),
    leaseOwner: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    lastStatus: v.optional(v.string()),
    lastError: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session_agent', ['sessionId', 'agentKey'])
    .index('by_session', ['sessionId'])
    .index('by_enabled', ['enabled']),
  /** Lecciones privadas por agente; histórico con retiro, nunca se reescribe. */
  metacognitionLessons: defineTable({
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    organizationId: v.id('organizations'),
    lesson: v.string(),
    status: v.union(v.literal('tentative'), v.literal('observed')),
    sourceCycleId: v.string(),
    experienceRefs: v.optional(v.array(v.string())),
    createdAt: v.string(),
    retiredAt: v.optional(v.string()),
  })
    .index('by_session_agent', ['sessionId', 'agentKey'])
    .index('by_session_agent_created', ['sessionId', 'agentKey', 'createdAt']),
  /** Intentos de ciclo (uno por claim); incluye skipped/failed. */
  metacognitionCycles: defineTable({
    sessionId: v.id('orchestrationSessions'),
    agentKey: v.string(),
    organizationId: v.id('organizations'),
    status: v.union(
      v.literal('running'),
      v.literal('success'),
      v.literal('skipped'),
      v.literal('failed')
    ),
    inferenceCalls: v.number(),
    inputCount: v.number(),
    cursorAfter: v.optional(v.string()),
    model: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.string(),
    finishedAt: v.optional(v.string()),
  })
    .index('by_session_agent', ['sessionId', 'agentKey'])
    .index('by_status', ['status']),
  wallets: defineTable({ organizationId: v.id('organizations'), ownerUserId: v.id('users'), provider: v.string(), address: v.string(), createdAt: v.string() }).index('by_org', ['organizationId']),
  walletPermissions: defineTable({ walletId: v.id('wallets'), memberUserId: v.id('users'), permission: v.union(v.literal('view'), v.literal('propose'), v.literal('execute'), v.literal('approve')), createdAt: v.string() }).index('by_wallet_user', ['walletId', 'memberUserId']),
  approvals: defineTable({
    organizationId: v.id('organizations'),
    resourceType: v.string(),
    resourceId: v.string(),
    requestedBy: v.id('users'),
    status: v.union(v.literal('pending'), v.literal('approved'), v.literal('rejected')),
    ideaId: v.optional(v.id('founderIdeas')),
    jobId: v.optional(v.id('deploymentJobs')),
    reason: v.optional(v.string()),
    decisionAt: v.optional(v.string()),
    createdAt: v.string(),
  }).index('by_org_status', ['organizationId', 'status']),
  auditLogs: defineTable({ organizationId: v.id('organizations'), actorUserId: v.optional(v.id('users')), action: v.string(), resourceType: v.string(), resourceId: v.optional(v.string()), metadata: v.optional(v.any()), createdAt: v.string() }).index('by_org_time', ['organizationId', 'createdAt']),

/// Contrato versionado de eventos del orquestador (S00 / W46) - Alejandro y Kevin
  orchestratorEvents: defineTable({
    version: v.string(), // ej. "v1.0"
    tenantId: v.string(), // Aislamiento estricto por cliente
    workspaceId: v.string(),
    runId: v.string(),

    eventType: v.union(
      v.literal("tool.call.failed"),
      v.literal("tool.call.completed"),
      v.literal("support.report.received"),
      v.literal("handoff.created"),
      v.literal("handoff.ack"),
      v.literal("diagnosis.ready"),
      v.literal("patch.proposed"),
      v.literal("approval.decided"),
      v.literal("run.result"),
      v.literal("run.pause"),
      v.literal("run.pause.confirmed"),
      v.literal("error.reported"),
      v.literal("agent.command.sent"),
      v.literal("agent.status"),
      v.literal("agent.paused"),
      v.literal("agent.stopped"),
      // Actividades asignadas desde el Dashboard a los 4 arneses.
      v.literal("activity.assigned"),
      v.literal("activity.started"),
      v.literal("activity.completed"),
      v.literal("activity.failed"),
      v.literal("activity.blocked"),
      // Resultado real del arnés de prospección (reutiliza el trabajo previo).
      v.literal("prospecto.verificado")
    ),

    payload: v.any(),

    // Trazabilidad y resiliencia
    ack: v.boolean(),
    idempotencyKey: v.string(),
    timestamp: v.number(),

    // Soporte DeepSeek y trazabilidad de código
    repository: v.optional(v.string()),
    branch: v.optional(v.string()),
    allowedRoutes: v.optional(v.array(v.string())),
    patchRef: v.optional(v.string()),
    testResultRef: v.optional(v.string()),
    prRef: v.optional(v.string()),

    // Validaciones Human-in-the-loop
    humanApprovalRequired: v.boolean(),
    humanApproved: v.optional(v.boolean()),
  })
    .index("by_tenant_run", ["tenantId", "runId"])
    .index("by_tenant_time", ["tenantId", "timestamp"])
    .index("by_tenant_idempotency", ["tenantId", "idempotencyKey"]),

  // Registro de conexiones activas sin procesos permanentes (Heartbeats por tenant)
  orchestratorConnections: defineTable({
    connectionId: v.string(),
    tenantId: v.string(),
    harnessType: v.optional(v.string()), // 'support' | 'b2b' | 'prospecting' | 'marketing'
    executing: v.optional(v.boolean()),
    isMock: v.optional(v.boolean()),
    lastHeartbeat: v.number(),
  }).index("by_tenant_connection", ["tenantId", "connectionId"]),

  // Actividades asignadas desde el Dashboard y ejecutadas por el worker de arneses.
  // Es la cola durable: una actividad solo pasa a running cuando un worker la reclama.
  harnessActivities: defineTable({
    tenantId: v.string(),
    workspaceId: v.string(),
    activityId: v.string(),
    runId: v.string(),
    harnessType: v.string(), // 'support' | 'b2b' | 'prospecting' | 'marketing'
    activity: v.string(), // clave del catálogo (convex/lib/harnessActivities.ts)
    title: v.string(),
    input: v.optional(v.any()),
    status: v.union(
      v.literal("queued"),
      v.literal("running"),
      v.literal("completed"),
      v.literal("failed"),
      v.literal("blocked"),
      v.literal("cancelled")
    ),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
    startedAt: v.optional(v.string()),
    finishedAt: v.optional(v.string()),
  })
    .index("by_tenant_activity", ["tenantId", "activityId"])
    .index("by_tenant_status", ["tenantId", "status"])
    .index("by_tenant_harness_status", ["tenantId", "harnessType", "status"])
    .index("by_tenant_harness_createdAt", ["tenantId", "harnessType", "createdAt"])
    .index("by_tenant_run", ["tenantId", "runId"])
    .index("by_tenant_createdAt", ["tenantId", "createdAt"]),

// Catálogo de extensiones por tenant/workspace (S01 - Integrador de capacidades)
  extensionRegistry: defineTable({
    tenantId: v.string(),
    workspaceId: v.string(),
    extensionId: v.string(), // ej. "ext-ivan-fetch", "ext-ivan-fs", "ext-valeria-youcom"
    name: v.string(),
    description: v.optional(v.string()),
    type: v.union(v.literal("MCP"), v.literal("API"), v.literal("tool"), v.literal("skill")),
    harnessOrigin: v.string(), // ej. "Iván · Fetch Sandbox (W46)" | "Valeria · You.com MCP (W46)"
    codeUrl: v.optional(v.string()),
    endpointUrl: v.optional(v.string()), // URL pública/interna del servidor MCP o API (sin secretos)
    config: v.optional(v.any()), // Parámetros no secretos (ej. allowedHosts, sandboxRoot)
    tools: v.array(
      v.object({
        id: v.string(),
        name: v.string(),
        description: v.optional(v.string()),
        permission: v.union(v.literal("read"), v.literal("write")),
        requiresHumanApproval: v.optional(v.boolean()),
        inputSchema: v.optional(v.any()),
      })
    ),
    /** Solo para type === "skill": aporta instrucciones al agente, nunca permisos adicionales. */
    instructions: v.optional(v.string()),
    /** Nombre de la variable de entorno en servidor (ej. "YOU_API_KEY"), nunca el valor secreto. */
    defaultCredentialRef: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_tenant_workspace", ["tenantId", "workspaceId"])
    .index("by_tenant_workspace_ext", ["tenantId", "workspaceId", "extensionId"]),

  // Asignación y estado habilitado/deshabilitado por agente/workspace (S01)
  agentExtensionAssignments: defineTable({
    tenantId: v.string(),
    workspaceId: v.string(),
    agentKey: v.string(), // Nodo del Agent Office (ej. "orchestrator", "prospecting", "b2b", etc.)
    extensionId: v.string(),
    enabled: v.boolean(),
    credentialRef: v.optional(v.string()), // Override opcional de env var en servidor
    allowedTools: v.optional(v.array(v.string())), // Subconjunto opcional de tool IDs permitidas
    updatedBy: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_tenant_workspace_agent", ["tenantId", "workspaceId", "agentKey"])
    .index("by_tenant_workspace_agent_ext", ["tenantId", "workspaceId", "agentKey", "extensionId"])
    .index("by_tenant_workspace_ext", ["tenantId", "workspaceId", "extensionId"]),
  });
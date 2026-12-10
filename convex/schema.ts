import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { areaValidator, subAreaValidator } from './lib/agentAreas';
import { dataDedupValidator, dataFieldValidator, dataFilterValidator } from './lib/data';

export default defineSchema({
  users: defineTable({ email: v.string(), walletAddress: v.optional(v.string()), createdAt: v.string() })
    .index('by_email', ['email'])
    .index('by_wallet', ['walletAddress']),
  organizations: defineTable({
    name: v.string(),
    slug: v.string(),
    createdAt: v.string(),
    /** Company Blueprint único del workspace (I03). */
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    /** Danger Zone: el workspace está en proceso de borrado; bloquea nuevas ejecuciones. */
    deletingAt: v.optional(v.string()),
  }).index('by_slug', ['slug']),
  /**
   * Nonces de login SIWE (F1): uno vigente por address, de un solo uso.
   * Se consume al verificar la firma; TTL corto (5 min).
   */
  /**
   * Invitaciones a una organización (F4). El token es el único secreto:
   * quien lo tiene y firma con su wallet puede unirse con el rol indicado.
   */
  organizationInvites: defineTable({
    organizationId: v.id('organizations'),
    token: v.string(),
    role: v.union(v.literal('owner'), v.literal('admin'), v.literal('operator'), v.literal('viewer')),
    createdBy: v.string(),
    expiresAt: v.number(),
    acceptedAt: v.optional(v.number()),
    acceptedBy: v.optional(v.string()),
  })
    .index('by_token', ['token'])
    .index('by_org', ['organizationId']),

  authNonces: defineTable({
    address: v.string(),
    nonce: v.string(),
    expiresAt: v.number(),
  })
    .index('by_address', ['address'])
    .index('by_expiresAt', ['expiresAt']),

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
    /** Blueprint elegido para esta sesión; null/undefined = Blueprint por defecto del workspace. */
    blueprintId: v.optional(v.id('workspaceBlueprints')),
    /** Agente activo como orquestador (null/undefined = orquestador nativo OOTB). */
    orchestratorAgentKey: v.optional(v.string()),
    /** Propósito declarado al crear la sesión desde cero (opcional). */
    purpose: v.optional(v.string()),
    /** Danger Zone: la sesión está en proceso de borrado; bloquea nuevas ejecuciones. */
    deletingAt: v.optional(v.string()),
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
  /**
   * Tareas operativas (I06/I07). `columnId` es la fuente de verdad del estado;
   * `status` se conserva solo para filas legacy (todo/in_progress/done).
   */
  tasks: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    title: v.string(),
    description: v.optional(v.string()),
    /** Legacy: solo para datos anteriores; las tareas nuevas usan columnId. */
    status: v.optional(v.union(v.literal('todo'), v.literal('in_progress'), v.literal('done'))),
    columnId: v.optional(v.string()),
    priority: v.union(v.literal('low'), v.literal('medium'), v.literal('high'), v.literal('urgent')),
    /** Legacy: agente de la tabla antigua. */
    assigneeAgentId: v.optional(v.id('agents')),
    assigneeKind: v.optional(v.union(v.literal('agent'), v.literal('human'))),
    assigneeAgentKey: v.optional(v.string()),
    assigneeAddress: v.optional(v.string()),
    collaborators: v.optional(
      v.array(
        v.object({
          kind: v.union(v.literal('agent'), v.literal('human')),
          agentKey: v.optional(v.string()),
          address: v.optional(v.string()),
          name: v.optional(v.string()),
        })
      )
    ),
    objectiveId: v.optional(v.id('objectives')),
    planId: v.optional(v.id('plans')),
    labels: v.optional(v.array(v.string())),
    dependencies: v.optional(v.array(v.id('tasks'))),
    requirements: v.optional(v.array(v.any())),
    blockers: v.optional(v.array(v.any())),
    acceptanceCriteria: v.optional(v.array(v.string())),
    acceptedCriteria: v.optional(v.array(v.string())),
    communicationRefs: v.optional(v.array(v.string())),
    createdBy: v.optional(v.string()),
    updatedAt: v.optional(v.string()),
    archived: v.optional(v.boolean()),
    createdAt: v.string(),
  })
    .index('by_org_status', ['organizationId', 'status'])
    .index('by_session', ['sessionId'])
    .index('by_session_column', ['sessionId', 'columnId'])
    .index('by_session_updatedAt', ['sessionId', 'updatedAt'])
    .index('by_org_createdAt', ['organizationId', 'createdAt']),

  taskColumns: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    key: v.string(),
    label: v.string(),
    order: v.number(),
    category: v.union(
      v.literal('backlog'),
      v.literal('ready'),
      v.literal('in_progress'),
      v.literal('review'),
      v.literal('done'),
      v.literal('custom')
    ),
    isTerminal: v.boolean(),
    createdBy: v.string(),
    createdAt: v.string(),
  }).index('by_session_order', ['sessionId', 'order']),

  taskEvents: defineTable({
    taskId: v.id('tasks'),
    organizationId: v.optional(v.id('organizations')),
    sessionId: v.optional(v.id('orchestrationSessions')),
    type: v.string(),
    actor: v.optional(v.string()),
    payload: v.optional(v.any()),
    createdAt: v.string(),
  })
    .index('by_task', ['taskId'])
    .index('by_session_createdAt', ['sessionId', 'createdAt']),

  taskComments: defineTable({
    taskId: v.id('tasks'),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    authorKind: v.union(v.literal('human'), v.literal('agent')),
    authorAgentKey: v.optional(v.string()),
    authorAddress: v.optional(v.string()),
    authorName: v.optional(v.string()),
    body: v.string(),
    createdAt: v.string(),
  }).index('by_task', ['taskId']),

  taskEvidence: defineTable({
    taskId: v.id('tasks'),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    kind: v.union(v.literal('activity'), v.literal('tool'), v.literal('message'), v.literal('url'), v.literal('manual')),
    label: v.string(),
    ref: v.optional(v.string()),
    verified: v.boolean(),
    createdBy: v.string(),
    createdAt: v.string(),
  }).index('by_task', ['taskId']),

  plans: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    version: v.number(),
    status: v.union(v.literal('proposed'), v.literal('active'), v.literal('superseded')),
    title: v.string(),
    summary: v.string(),
    diagnosis: v.optional(v.string()),
    strategy: v.optional(v.string()),
    assumptions: v.array(v.string()),
    risks: v.array(v.string()),
    capacityGaps: v.array(v.string()),
    measurementPlan: v.array(v.string()),
    sourceRefs: v.optional(v.any()),
    supersedesPlanId: v.optional(v.id('plans')),
    createdBy: v.string(),
    createdAt: v.string(),
    activatedAt: v.optional(v.string()),
  })
    .index('by_session_version', ['sessionId', 'version'])
    .index('by_session_status', ['sessionId', 'status']),

  objectives: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    planId: v.optional(v.id('plans')),
    title: v.string(),
    description: v.optional(v.string()),
    owner: v.optional(v.string()),
    status: v.union(v.literal('proposed'), v.literal('active'), v.literal('achieved'), v.literal('at_risk'), v.literal('archived')),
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
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session', ['sessionId'])
    .index('by_plan', ['planId']),

  objectiveMeasurements: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    objectiveId: v.id('objectives'),
    value: v.number(),
    source: v.string(),
    evidence: v.optional(v.string()),
    recordedBy: v.string(),
    createdAt: v.string(),
  }).index('by_objective', ['objectiveId']),

  /** Token efímero para la consulta reactiva del tablero. */
  boardTokens: defineTable({
    token: v.string(),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    role: v.string(),
    expiresAt: v.number(),
    createdAt: v.string(),
  }).index('by_token', ['token']),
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
    /**
     * P3.2 — Chat operativo de UNA delegación (run del especialista).
     * Si está presente, la fila NO es una conversación humana: el worker la
     * resuelve por delegationId y no aparece en listados de chat del operador.
     */
    runOfDelegationId: v.optional(v.string()),
    summary: v.optional(v.string()),
    summaryUpdatedAt: v.optional(v.string()),
    /** Último mensaje cubierto por el resumen acumulativo (cursor de compactación). */
    summaryCursor: v.optional(v.string()),
    summaryCursorAt: v.optional(v.string()),
    /** Cuántos mensajes cubre el resumen y su tamaño estimado en tokens. */
    summaryMessageCount: v.optional(v.number()),
    summaryTokens: v.optional(v.number()),
    /**
     * Inicio del contexto conversacional vigente. Los mensajes/resúmenes/
     * checkpoints anteriores quedan archivados lógicamente: no se borran, pero
     * no se devuelven ni entran en la inferencia del nuevo contexto.
     */
    contextResetAt: v.optional(v.string()),
  })
    .index('by_org', ['organizationId'])
    .index('by_updatedAt', ['updatedAt'])
    .index('by_agent', ['agentId'])
    .index('by_session_agent', ['orchestrationSessionId', 'agentKey'])
    .index('by_run_delegation', ['runOfDelegationId']),
  messages: defineTable({
    chatId: v.id('chats'),
    authorType: v.union(v.literal('human'), v.literal('agent')),
    authorId: v.string(),
    content: v.string(),
    /** Metacognición del turno (S06): fuentes, confianza, límites. Solo en respuestas de agente. */
    meta: v.optional(v.any()),
    /** Menciones estructuradas (I05): identidad real, no solo texto. */
    mentions: v.optional(v.array(v.object({ agentKey: v.string(), name: v.string() }))),
    createdAt: v.string(),
  })
    .index('by_chat', ['chatId'])
    .index('by_chat_createdAt', ['chatId', 'createdAt']),

  /**
   * Company Blueprint (I03): UNA entidad por workspace.
   * La unicidad transaccional se ancla en `organizations.blueprintId`: ninguna
   * mutación crea una segunda fila si el workspace ya apunta a una.
   */
  workspaceBlueprints: defineTable({
    organizationId: v.id('organizations'),
    /** Nombre visible del perfil (varios Blueprints por workspace). */
    name: v.optional(v.string()),
    version: v.number(),
    sections: v.array(
      v.object({
        key: v.string(),
        values: v.array(v.string()),
        status: v.union(
          v.literal('confirmed'),
          v.literal('researched'),
          v.literal('hypothesis'),
          v.literal('unknown')
        ),
        sources: v.array(
          v.object({
            kind: v.union(
              v.literal('user'),
              v.literal('url'),
              v.literal('tool'),
              v.literal('activity'),
              v.literal('inference')
            ),
            label: v.string(),
            url: v.optional(v.string()),
            tool: v.optional(v.string()),
            activityId: v.optional(v.string()),
            runId: v.optional(v.string()),
            at: v.string(),
          })
        ),
        notes: v.optional(v.string()),
        updatedAt: v.string(),
        updatedBy: v.string(),
      })
    ),
    createdAt: v.string(),
    updatedAt: v.string(),
    updatedBy: v.string(),
  }).index('by_org', ['organizationId']),

  /** Historial de versiones del Blueprint (append-only). */
  workspaceBlueprintRevisions: defineTable({
    organizationId: v.id('organizations'),
    blueprintId: v.id('workspaceBlueprints'),
    version: v.number(),
    action: v.union(
      v.literal('created'),
      v.literal('user_save'),
      v.literal('agent_research'),
      v.literal('import'),
      v.literal('rename')
    ),
    actor: v.string(),
    snapshot: v.any(),
    createdAt: v.string(),
  })
    .index('by_blueprint_version', ['blueprintId', 'version'])
    .index('by_org', ['organizationId']),
  /**
   * Comunicación interna (I05): mensajes entre agentes/humano con propósito,
   * contexto explícito y trazabilidad. No es una cola de ejecución.
   */
  agentMessages: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    threadId: v.string(),
    parentMessageId: v.optional(v.id('agentMessages')),
    correlationId: v.string(),
    fromKind: v.union(v.literal('human'), v.literal('agent')),
    fromAgentKey: v.optional(v.string()),
    fromAddress: v.optional(v.string()),
    toAgentKey: v.string(),
    purpose: v.union(
      v.literal('mention'),
      v.literal('consult'),
      v.literal('share'),
      v.literal('collaboration'),
      v.literal('delegation_request'),
      v.literal('reply'),
      v.literal('result')
    ),
    subject: v.optional(v.string()),
    body: v.string(),
    contextRefs: v.optional(v.any()),
    status: v.union(
      v.literal('sent'),
      v.literal('delivered'),
      v.literal('acknowledged'),
      v.literal('answered'),
      v.literal('declined'),
      v.literal('expired'),
      v.literal('blocked')
    ),
    depth: v.number(),
    requiresReply: v.boolean(),
    expiresAt: v.optional(v.number()),
    sourceMessageId: v.optional(v.string()),
    metadata: v.optional(v.any()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session_createdAt', ['sessionId', 'createdAt'])
    .index('by_thread', ['threadId'])
    .index('by_session_to', ['sessionId', 'toAgentKey', 'createdAt'])
    .index('by_session_from', ['sessionId', 'fromAgentKey', 'createdAt']),

  /** Eventos de trazabilidad de la comunicación interna (append-only). */
  agentMessageEvents: defineTable({
    messageId: v.id('agentMessages'),
    sessionId: v.id('orchestrationSessions'),
    type: v.string(),
    actor: v.string(),
    payload: v.optional(v.any()),
    createdAt: v.string(),
  })
    .index('by_message', ['messageId'])
    .index('by_session', ['sessionId', 'createdAt']),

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
    /**
     * Resultado completo cuando excede el presupuesto de contexto (I02).
     * El original vive en `_storage` de Convex; el contexto recibe preview + ref.
     */
    resultStorageId: v.optional(v.string()),
    resultSha256: v.optional(v.string()),
    resultBytes: v.optional(v.number()),
    resultPreview: v.optional(v.string()),
    createdAt: v.string(),
  })
    .index('by_chat', ['chatId'])
    .index('by_chat_createdAt', ['chatId', 'createdAt'])
    .index('by_session', ['sessionId']),
  /**
   * P3.1 — Misión operativa autorizada por un operador.
   * Agrupa delegaciones, reanudaciones y consumo de inferencia bajo un solo
   * presupuesto. El modelo nunca modifica `authorizedBudgetTokens`.
   */
  agentMissions: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    parentAgentKey: v.string(),
    planId: v.optional(v.id('plans')),
    objectiveId: v.optional(v.id('objectives')),
    title: v.string(),
    objective: v.string(),
    successCriteria: v.array(v.string()),
    authorizations: v.array(v.string()),
    restrictions: v.array(v.string()),
    status: v.union(
      v.literal('active'),
      v.literal('paused'),
      v.literal('completed'),
      v.literal('cancelled'),
      v.literal('exhausted'),
    ),
    authorizedBudgetTokens: v.number(),
    consumedInputTokens: v.number(),
    consumedOutputTokens: v.number(),
    reservedTokens: v.number(),
    createdBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
    pausedAt: v.optional(v.string()),
    resumedAt: v.optional(v.string()),
    completedAt: v.optional(v.string()),
    cancelReason: v.optional(v.string()),
    lastCheckpointId: v.optional(v.string()),
  })
    .index('by_session_createdAt', ['sessionId', 'createdAt'])
    .index('by_session_status', ['sessionId', 'status'])
    .index('by_status', ['status']),

  agentMissionUsage: defineTable({
    missionId: v.id('agentMissions'),
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    turnId: v.string(),
    delegationId: v.optional(v.id('agentDelegations')),
    agentKey: v.string(),
    kind: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costUsd: v.number(),
    /** S4 — reserva viva de un turno de chat aún no liquidado. */
    reservedTokens: v.optional(v.number()),
    status: v.optional(
      v.union(v.literal('reserved'), v.literal('settled'), v.literal('released')),
    ),
    expiresAt: v.optional(v.number()),
    updatedAt: v.optional(v.string()),
    createdAt: v.string(),
  })
    .index('by_mission_createdAt', ['missionId', 'createdAt'])
    .index('by_mission_turn', ['missionId', 'turnId'])
    .index('by_mission_status', ['missionId', 'status'])
    .index('by_delegation', ['delegationId']),

  /**
   * Checkpoint operativo por paso del turno.
   *
   * `runtime` es estado VERIFICABLE (referencias a agentToolCalls/activities/
   * artefactos y firmas de tools completadas). `modelState` es estado
   * INTERPRETATIVO del modelo (objetivo, plan, próximos pasos, último error).
   * No duplica resultados: solo referencias y resúmenes cortos.
   */
  agentCheckpoints: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    chatId: v.id('chats'),
    agentKey: v.string(),
    turnId: v.string(),
    sequence: v.number(),
    status: v.string(),
    runtime: v.object({
      completedToolCalls: v.array(
        v.object({
          signature: v.string(),
          tool: v.string(),
          toolCallId: v.optional(v.string()),
          agentToolCallId: v.optional(v.string()),
          ok: v.boolean(),
          activityId: v.optional(v.string()),
          runId: v.optional(v.string()),
          artifactRef: v.optional(v.string()),
          summary: v.optional(v.string()),
        }),
      ),
      pendingApprovals: v.array(
        v.object({ id: v.string(), tool: v.string(), summary: v.string() }),
      ),
      observationRefs: v.array(v.string()),
    }),
    modelState: v.object({
      goal: v.string(),
      planSummary: v.optional(v.string()),
      nextSteps: v.array(v.string()),
      lastError: v.optional(
        v.object({
          code: v.string(),
          tool: v.string(),
          path: v.optional(v.string()),
          expected: v.optional(v.string()),
          received: v.optional(v.string()),
          hint: v.optional(v.string()),
        }),
      ),
    }),
    contextHash: v.string(),
    budget: v.any(),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_chat_createdAt', ['chatId', 'createdAt'])
    .index('by_turn', ['turnId']),
  /**
   * P3.0 — Delegación agéntica de un salto.
   *
   * El run del hijo reutiliza el Agent Harness (chat/route), su memoria,
   * herramientas, presupuesto y checkpoint. Esta fila es el contrato entre el
   * padre y el worker: estado, límites, resultado y referencias.
   */
  agentDelegations: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.id('orchestrationSessions'),
    parentAgentKey: v.string(),
    childAgentKey: v.string(),
    childChatId: v.optional(v.string()),
    status: v.union(
      v.literal('queued'),
      v.literal('running'),
      v.literal('completed'),
      v.literal('failed'),
      v.literal('cancelled'),
      v.literal('blocked'),
    ),
    objective: v.string(),
    capsule: v.any(),
    depth: v.number(),
    idempotencyKey: v.string(),
    actorAddress: v.string(),
    missionId: v.optional(v.id('agentMissions')),
    reservedTokens: v.optional(v.number()),
    settledAt: v.optional(v.string()),
    settledInputTokens: v.optional(v.number()),
    settledOutputTokens: v.optional(v.number()),
    globalBudgetTokens: v.number(),
    childBudgetTokens: v.number(),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    calls: v.optional(v.number()),
    activityId: v.optional(v.string()),
    runId: v.optional(v.string()),
    checkpointId: v.optional(v.string()),
    result: v.optional(v.any()),
    error: v.optional(v.string()),
    cancelRequestedAt: v.optional(v.string()),
    parentResumedAt: v.optional(v.string()),
    startedAt: v.optional(v.string()),
    finishedAt: v.optional(v.string()),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_session_createdAt', ['sessionId', 'createdAt'])
    .index('by_parent_createdAt', ['parentAgentKey', 'createdAt'])
    .index('by_idempotency', ['idempotencyKey'])
    .index('by_mission_createdAt', ['missionId', 'createdAt'])
    .index('by_activity', ['activityId'])
    .index('by_status', ['status']),

  /**
   * Telemetría de inferencia (I02): UNA fila por llamada al modelo, con los
   * tokens reales que reporta el proveedor. No es memoria: es medición.
   * `turnId` agrupa todas las llamadas de un mismo turno (incluye el loop).
   */
  inferenceUsage: defineTable({
    organizationId: v.id('organizations'),
    sessionId: v.optional(v.id('orchestrationSessions')),
    chatId: v.optional(v.id('chats')),
    agentKey: v.optional(v.string()),
    turnId: v.string(),
    step: v.number(),
    kind: v.string(),
    provider: v.string(),
    model: v.string(),
    promptTokens: v.number(),
    completionTokens: v.number(),
    totalTokens: v.number(),
    cachedTokens: v.optional(v.number()),
    estimatedPromptTokens: v.number(),
    nativeTools: v.optional(v.boolean()),
    toolSchemaTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    contextBreakdown: v.optional(
      v.object({
        system: v.number(),
        tools: v.number(),
        summary: v.number(),
        history: v.number(),
        loop: v.number(),
        message: v.number(),
        overhead: v.number(),
      }),
    ),
    latencyMs: v.number(),
    ok: v.boolean(),
    errorCode: v.optional(v.string()),
    createdAt: v.string(),
  })
    .index('by_org_time', ['organizationId', 'createdAt'])
    .index('by_session_time', ['sessionId', 'createdAt'])
    .index('by_chat_time', ['chatId', 'createdAt'])
    .index('by_turn', ['turnId']),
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
      // P3.2 — cierre cooperativo de una actividad diferida (delegación).
      v.literal("activity.cancelled"),
      // Recuperación de una actividad legada a un carril de ejecución válido.
      v.literal("activity.recovered"),
      // Resultado real del arnés de prospección (reutiliza el trabajo previo).
      v.literal("prospecto.verificado"),
      v.literal("delegation.created"),
      v.literal("delegation.completed"),
      v.literal("delegation.resumed"),
      // P3.2 — reconciliación de un run abandonado (sin re-ejecutarlo).
      v.literal("delegation.recovered")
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
    harnessType: v.string(), // atribución: arnés o rol del agente que la pidió (p. ej. 'orchestrator')
    /** Carril real de ejecución. Nunca un agente especializado: uno de HARNESS_TYPES. */
    executionHarnessType: v.optional(v.string()),
    /** Agente que solicitó la ejecución (atribución separada del carril). */
    agentKey: v.optional(v.string()),
    /** Dedup de solicitudes equivalentes pendientes/en ejecución. */
    idempotencyKey: v.optional(v.string()),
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
    /** Worker que reclamó la actividad y lease para recuperarla si muere. */
    claimedBy: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    attempt: v.optional(v.number()),
    /** Organización dueña (F4): aísla actividades entre organizaciones. */
    organizationId: v.optional(v.id('organizations')),
    /** Sesión que pidió la actividad (Office la usa para resúmenes). */
    sessionId: v.optional(v.id('orchestrationSessions')),
    /** Tarea operativa a la que pertenece esta ejecución (I06/I07). */
    taskId: v.optional(v.id('tasks')),
    /** Misión que autoriza el gasto de inferencia de esta actividad (O1). */
    missionId: v.optional(v.id('agentMissions')),
    /** Reserva de presupuesto viva mientras la actividad usa inferencia (O1). */
    budgetReservedTokens: v.optional(v.number()),
  })
    .index("by_tenant_activity", ["tenantId", "activityId"])
    .index("by_activity", ["activityId"])
    .index("by_task", ["taskId"])
    .index("by_session_createdAt", ["sessionId", "createdAt"])
    .index("by_tenant_status", ["tenantId", "status"])
    .index("by_tenant_harness_status", ["tenantId", "harnessType", "status"])
    .index("by_tenant_harness_createdAt", ["tenantId", "harnessType", "createdAt"])
    .index("by_tenant_execution_status", ["tenantId", "executionHarnessType", "status"])
    .index("by_tenant_idempotency", ["tenantId", "idempotencyKey"])
    .index("by_tenant_run", ["tenantId", "runId"])
    .index("by_tenant_createdAt", ["tenantId", "createdAt"]),

  /**
   * Registro de capacidades (P2). Catálogo por organización de tools, skills,
   * APIs e integraciones MCP. No ejecuta nada: solo declara qué existe.
   */
  extensions: defineTable({
    organizationId: v.id("organizations"),
    /** Identificador estable dentro de la organización. */
    key: v.string(),
    name: v.string(),
    type: v.union(v.literal("mcp"), v.literal("api"), v.literal("tool"), v.literal("skill")),
    endpointUrl: v.optional(v.string()),
    /** Configuración no secreta: jamás credenciales. */
    config: v.optional(v.any()),
    tools: v.array(
      v.object({
        name: v.string(),
        permission: v.union(v.literal("read"), v.literal("write")),
        requiresHumanApproval: v.boolean(),
      })
    ),
    /** Nombre de variable de entorno a resolver en servidor. Nunca el valor. */
    defaultCredentialRef: v.optional(v.string()),
    /** Preparado para credenciales por organización; V1 solo none/api_key. */
    authMode: v.optional(v.union(v.literal('none'), v.literal('api_key'))),
    authHeaderName: v.optional(v.string()),
    enabled: v.boolean(),
    createdBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_org", ["organizationId"])
    .index("by_org_key", ["organizationId", "key"]),

  /**
   * Asignación de una capacidad a un agente concreto dentro de una sesión.
   * El aislamiento es (organizationId, sessionId, agentKey): dos sesiones con el
   * mismo agentKey no comparten capacidades.
   */
  agentExtensionAssignments: defineTable({
    organizationId: v.id("organizations"),
    sessionId: v.id("orchestrationSessions"),
    agentKey: v.string(),
    extensionId: v.id("extensions"),
    enabled: v.boolean(),
    allowedTools: v.array(v.string()),
    credentialRef: v.optional(v.string()),
    updatedBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_org", ["organizationId"])
    .index("by_session_agent", ["sessionId", "agentKey"])
    .index("by_extension", ["extensionId"])
    .index("by_scope_extension", ["sessionId", "agentKey", "extensionId"]),

  /**
   * P1 — Avril Data (corte vertical).
   *
   * 5 tablas y 13 índices. Los datos son del workspace (organización), no de la
   * sesión; la sesión solo identifica al actor. La estructura vive en
   * `dataCollections.fields`; la fuente de verdad de cada registro es `values`.
   * `dataRecordIndex` es un read model transaccional para filtros y agregados.
   */
  dataCollections: defineTable({
    organizationId: v.id('organizations'),
    key: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    status: v.union(v.literal('active'), v.literal('archived')),
    fields: v.array(dataFieldValidator),
    dedup: v.optional(dataDedupValidator),
    displayField: v.string(),
    agentAccess: v.union(v.literal('none'), v.literal('read'), v.literal('read_write')),
    retentionDays: v.optional(v.number()),
    recordCount: v.number(),
    lastRecordAt: v.optional(v.string()),
    template: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
  }).index('by_org_key', ['organizationId', 'key']),

  dataRecords: defineTable({
    organizationId: v.id('organizations'),
    collectionId: v.id('dataCollections'),
    values: v.any(),
    dedupKey: v.optional(v.string()),
    status: v.union(v.literal('active'), v.literal('archived')),
    source: v.object({
      kind: v.union(
        v.literal('human'),
        v.literal('agent'),
        v.literal('import'),
        v.literal('integration'),
        v.literal('system'),
      ),
      ref: v.optional(v.string()),
      agentKey: v.optional(v.string()),
      sessionId: v.optional(v.string()),
    }),
    createdBy: v.string(),
    updatedBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
    version: v.number(),
  })
    .index('by_collection_status_updated', ['collectionId', 'status', 'updatedAt'])
    .index('by_collection_status_created', ['collectionId', 'status', 'createdAt'])
    .index('by_collection_dedup', ['collectionId', 'dedupKey']),

  dataRecordIndex: defineTable({
    organizationId: v.id('organizations'),
    collectionId: v.id('dataCollections'),
    fieldKey: v.string(),
    recordId: v.id('dataRecords'),
    textValue: v.optional(v.string()),
    numberValue: v.optional(v.number()),
    dateValue: v.optional(v.number()),
    recordCreatedAt: v.string(),
  })
    .index('by_collection_field_text', ['collectionId', 'fieldKey', 'textValue'])
    .index('by_collection_field_number', ['collectionId', 'fieldKey', 'numberValue'])
    .index('by_collection_field_date', ['collectionId', 'fieldKey', 'dateValue'])
    .index('by_record', ['recordId']),

  dataEvents: defineTable({
    organizationId: v.id('organizations'),
    collectionId: v.id('dataCollections'),
    recordId: v.optional(v.id('dataRecords')),
    kind: v.union(
      v.literal('record.created'),
      v.literal('record.updated'),
      v.literal('record.archived'),
      v.literal('record.purged'),
      v.literal('metric.measured'),
    ),
    actorKind: v.union(v.literal('human'), v.literal('agent'), v.literal('system')),
    actorRef: v.string(),
    sourceKind: v.union(
      v.literal('ui'),
      v.literal('agent_tool'),
      v.literal('activity'),
      v.literal('import'),
      v.literal('system'),
    ),
    sourceRef: v.optional(v.string()),
    changedFields: v.optional(v.array(v.string())),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    createdAt: v.string(),
  })
    .index('by_record_createdAt', ['recordId', 'createdAt'])
    .index('by_collection_createdAt', ['collectionId', 'createdAt']),

  dataMetrics: defineTable({
    organizationId: v.id('organizations'),
    collectionId: v.id('dataCollections'),
    key: v.string(),
    name: v.string(),
    unit: v.string(),
    op: v.union(
      v.literal('count'),
      v.literal('sum'),
      v.literal('avg'),
      v.literal('min'),
      v.literal('max'),
    ),
    fieldKey: v.optional(v.string()),
    filters: v.array(dataFilterValidator),
    objectiveId: v.id('objectives'),
    lastValue: v.optional(v.number()),
    lastComputedAt: v.optional(v.string()),
    createdBy: v.string(),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index('by_org_key', ['organizationId', 'key'])
    .index('by_collection', ['collectionId'])
    .index('by_objective', ['objectiveId']),

  /**
   * R3 — Perfiles Custom de Research, versionados por organización.
   * La versión la asigna el servidor; una edición crea una fila nueva.
   */
  researchProfiles: defineTable({
    organizationId: v.id('organizations'),
    profileId: v.string(),
    version: v.number(),
    label: v.string(),
    checks: v.array(v.object({ key: v.string(), description: v.string() })),
    questions: v.array(v.string()),
    preferredSources: v.array(v.string()),
    criteria: v.array(v.string()),
    restrictions: v.array(v.string()),
    deliverables: v.array(v.string()),
    createdBy: v.string(),
    createdAt: v.string(),
  })
    .index('by_org_profile_version', ['organizationId', 'profileId', 'version'])
    .index('by_org', ['organizationId']),
});

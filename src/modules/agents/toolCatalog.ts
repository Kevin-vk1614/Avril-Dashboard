/**
 * Catálogo de herramientas del orquestador (S02).
 *
 * `read`: consultan estado real (Swarmy/Convex) y se ejecutan en el turno.
 * `write`: proponen una acción real; el servidor NO las ejecuta en el turno del
 * modelo. Se devuelve una propuesta y solo se ejecutan cuando el operador confirma
 * explícitamente en la UI (POST con `confirmProposalId`).
 * `direct: true`: escrituras de texto (intenciones) que se aplican en el turno,
 * porque el propio mensaje del usuario es la instrucción; no son acciones de negocio.
 *
 * Puro, sin imports de servidor: prompt, validador y UI comparten la definición.
 * Regla: si una tool no tiene ejecutor real, no existe aquí.
 */

export type AgentToolName =
  | 'run_overview'
  | 'list_activities'
  | 'harness_health'
  | 'list_agents'
  | 'get_activity_result'
  | 'read_artifact'
  | 'assign_activity'
  | 'request_control'
  | 'get_intentions'
  | 'get_my_intention'
  | 'set_strategy'
  | 'set_harness_intention'
  | 'set_my_intention'
  | 'list_extensions'
  | 'list_extension_tools'
  | 'invoke_extension'
  | 'get_company_blueprint'
  | 'save_company_blueprint'
  | 'get_harness_contract'
  | 'consult_agent'
  | 'send_agent_message'
  | 'list_agent_messages'
  | 'request_delegation'
  | 'delegate_to_agent'
  | 'get_delegation_result'
  | 'cancel_delegation'
  | 'get_operating_state'
  | 'get_mission_state'
  | 'propose_mission'
  | 'propose_plan'
  | 'create_task'
  | 'update_task'
  | 'move_task'
  | 'assign_task'
  | 'add_task_comment'
  | 'record_task_evidence'
  | 'request_task_review'
  | 'create_objective'
  | 'update_objective_metric'
  | 'data_list_collections'
  | 'data_get_collection'
  | 'data_query_records'
  | 'data_aggregate'
  | 'data_upsert_record'
  | 'data_update_record'
  | 'data_create_collection'
  | 'data_measure_objective'
  | 'load_tools';

export type AgentToolKind = 'read' | 'write';

export type AgentToolArg = {
  name: string;
  type: 'string' | 'number' | 'object' | 'array' | 'boolean';
  required?: boolean;
  itemType?: 'string' | 'object';
  description: string;
};

export type AgentToolDef = {
  name: AgentToolName;
  kind: AgentToolKind;
  /** Escrituras de intención: se aplican en el turno (no requieren confirmación). */
  direct?: boolean;
  description: string;
  args: AgentToolArg[];
  /** Condiciones que el prompt exige antes de usar la tool (el ejecutor las revalida). */
  preconditions?: string[];
};

export const AGENT_TOOLS: AgentToolDef[] = [
  {
    name: 'run_overview',
    kind: 'read',
    description:
      'Resumen real de un run de Swarmy: número de eventos, rango temporal, tipos de evento, errores recientes y actividades asignadas.',
    args: [{ name: 'runId', type: 'string', required: true, description: 'runId del run (p. ej. run_marketing_...).' }],
  },
  {
    name: 'list_activities',
    kind: 'read',
    description:
      'Actividades de los arneses (cola durable de Convex) con su estado real: queued, running, completed, failed, blocked o cancelled.',
    args: [
      { name: 'runId', type: 'string', description: 'Filtra por runId.' },
      { name: 'harnessType', type: 'string', description: 'support | b2b | prospecting | marketing | research.' },
      { name: 'status', type: 'string', description: 'queued | running | completed | failed | blocked | cancelled.' },
      { name: 'limit', type: 'number', description: '1–50 (default 20).' },
    ],
  },
  {
    name: 'harness_health',
    kind: 'read',
    description:
      'Estado de los arneses según sus heartbeats reales: conectado, ejecutando, último latido y si está stale (>60 s).',
    args: [],
  },
  {
    name: 'list_agents',
    kind: 'read',
    description:
      'Agentes REGISTRADOS en esta sesión (agentKey, nombre, rol y estado). Es la fuente para distinguir el equipo activo del catálogo de arneses; úsala antes de recomendar o delegar. No permite consultar otra sesión.',
    args: [],
  },
  {
    name: 'get_activity_result',
    kind: 'read',
    description:
      'Recupera el resultado real persistido de UNA actividad concreta (bajo demanda). Úsalo para interpretar qué encontró el arnés y decidir el siguiente paso; no cargues todos los resultados. Con waitMs espera a que el worker termine si sigue en cola.',
    args: [
      {
        name: 'activityId',
        type: 'string',
        required: true,
        description: 'activityId devuelto por list_activities, run_overview o invoke_extension.',
      },
      {
        name: 'waitMs',
        type: 'number',
        description: 'Espera máxima en milisegundos (0–10000) si la actividad sigue en cola o ejecutándose.',
      },
    ],
  },
  {
    name: 'read_artifact',
    kind: 'read',
    description:
      'Lee por partes el resultado completo de una herramienta anterior cuando la observación traía una `ref`. Úsala solo si necesitas el detalle que no cupo en el contexto; nunca inventes una ref.',
    args: [
      {
        name: 'ref',
        type: 'string',
        required: true,
        description: 'Referencia exacta que aparece en la observación de la herramienta (ref=...).',
      },
      {
        name: 'offset',
        type: 'number',
        description: 'Carácter inicial (default 0).',
      },
      {
        name: 'limit',
        type: 'number',
        description: 'Caracteres a devolver (200–8000; default 2000).',
      },
    ],
  },
  {
    name: 'list_extensions',
    kind: 'read',
    description:
      'Capacidades (MCP/tools) asignadas a este agente en esta sesión. Devuelve key, tipo, tools permitidas y si están habilitadas. Solo lectura.',
    args: [],
  },
  {
    name: 'list_extension_tools',
    kind: 'read',
    description:
      'Devuelve las tools reales de tus capacidades asignadas con nombre, descripción y esquema de argumentos (leído del servidor MCP o del registro nativo). Úsala antes de invoke_extension si no conoces los argumentos exactos.',
    args: [
      {
        name: 'extensionKey',
        type: 'string',
        description: 'Filtra por una capacidad concreta (ver list_extensions). Si se omite, devuelve todas.',
      },
    ],
  },
  {
    name: 'invoke_extension',
    kind: 'read',
    description:
      'Ejecuta una tool de una capacidad asignada. La encola en la cola durable y espera unos segundos al worker: si termina, devuelve el estado y el resultado real; si sigue en cola, devuelve activityId para consultar con get_activity_result. Solo tools de lectura; las escrituras externas están deshabilitadas.',
    args: [
      { name: 'extensionKey', type: 'string', required: true, description: 'key de la capacidad (ver list_extensions).' },
      { name: 'toolId', type: 'string', required: true, description: 'Nombre exacto de la tool permitida (ver list_extension_tools).' },
      { name: 'args', type: 'object', description: 'Argumentos de la tool (sin secretos).' },
      {
        name: 'forceNew',
        type: 'string',
        description: '"true" solo si el usuario pide repetir aunque exista una solicitud equivalente pendiente o en ejecución.',
      },
    ],
  },
  {
    name: 'get_company_blueprint',
    kind: 'read',
    description:
      'Consulta el Company Blueprint del workspace: identidad, sitio, productos, propuesta de valor, cliente ideal, modelo, canales y recursos. Devuelve cada sección con su estado (confirmed | researched | hypothesis | unknown), fuentes y los huecos explícitos. Solo lectura.',
    args: [],
  },
  {
    name: 'consult_agent',
    kind: 'write',
    direct: true,
    description:
      'Consulta a otro agente nativo de la sesión (orquestador o especialista autorizado). Es una consulta SÍNCRONA, sin herramientas y sin recursión: el destinatario responde con su propia memoria relevante, intención, Company Blueprint y contrato. No ejecuta acciones ni crea actividades. Devuelve la respuesta real para que la sintetices.',
    args: [
      { name: 'agentKey', type: 'string', required: true, description: 'agentKey real del destinatario (p. ej. marketing, prospecting, b2b, support).' },
      { name: 'question', type: 'string', required: true, description: 'Pregunta concreta y breve; incluye qué decisión necesitas.' },
      {
        name: 'contextRefs',
        type: 'object',
        description:
          'Cápsula explícita: { blueprintKeys?: string[], activityIds?: string[], runIds?: string[], includeSenderSummary?: boolean, constraints?: string[] }. No se envía el historial privado completo.',
      },
      { name: 'threadId', type: 'string', description: 'Hilo existente para mantener la trazabilidad.' },
    ],
  },
  {
    name: 'send_agent_message',
    kind: 'write',
    direct: true,
    description:
      'Envía un mensaje asíncrono a otro agente de la sesión (compartir información, pedir colaboración o entregar un resultado). Se persiste en su inbox; no lo despierta, no lo ejecuta y no crea actividades.',
    args: [
      { name: 'toAgentKey', type: 'string', required: true, description: 'agentKey del destinatario.' },
      { name: 'purpose', type: 'string', required: true, description: 'share | collaboration | result' },
      { name: 'body', type: 'string', required: true, description: 'Mensaje breve y autosuficiente.' },
      { name: 'subject', type: 'string', description: 'Asunto corto.' },
      { name: 'contextRefs', type: 'object', description: 'Referencias explícitas (Blueprint, actividad, run).' },
      { name: 'threadId', type: 'string', description: 'Hilo existente.' },
      { name: 'parentMessageId', type: 'string', description: 'Mensaje al que responde.' },
    ],
  },
  {
    name: 'list_agent_messages',
    kind: 'read',
    description:
      'Lista mensajes internos de la sesión: inbox, enviados, un hilo completo o la sesión. Devuelve remitente, destinatario, propósito, estado, cuerpo y referencias.',
    args: [
      { name: 'direction', type: 'string', required: true, description: 'inbox | sent | thread | session' },
      { name: 'agentKey', type: 'string', description: 'Para inbox/sent; por defecto tu propio agentKey.' },
      { name: 'threadId', type: 'string', description: 'Requerido para direction=thread.' },
      { name: 'limit', type: 'number', description: '1–50 (default 20).' },
    ],
  },
  {
    name: 'request_delegation',
    kind: 'write',
    direct: true,
    description:
      'Solicita a otro agente que se encargue de una actividad. Solo crea un mensaje delegation_request con la actividad propuesta: NO la ejecuta ni la encola. La delegación real sigue requiriendo confirmación humana mediante assign_activity.',
    args: [
      { name: 'toAgentKey', type: 'string', required: true, description: 'agentKey del especialista.' },
      { name: 'activity', type: 'string', required: true, description: 'Clave de actividad del catálogo.' },
      { name: 'input', type: 'object', description: 'Input propuesto (sin secretos).' },
      { name: 'title', type: 'string', description: 'Título corto.' },
      { name: 'reason', type: 'string', description: 'Por qué se delega y qué se espera.' },
      { name: 'threadId', type: 'string', description: 'Hilo existente.' },
    ],
  },
  {
    name: 'delegate_to_agent',
    kind: 'write',
    direct: true,
    description:
      'Inicia un run independiente de un especialista activo (marketing, prospecting, b2b, support, research). El hijo usa su propia memoria, intención, tools, presupuesto y checkpoint. Devuelve delegationId; usa get_delegation_result para recuperar el resultado. No es recursivo: el hijo no puede delegar.',
    args: [
      { name: 'agentKey', type: 'string', required: true, description: 'Especialista activo: marketing | prospecting | b2b | support | research.' },
      { name: 'objective', type: 'string', required: true, description: 'Objetivo concreto y medible del run hijo.' },
      {
        name: 'context',
        type: 'object',
        description: 'Cápsula explícita: hechos, restricciones, URLs, activityIds y criterios. No incluye el historial privado del padre.',
      },
      { name: 'childBudgetTokens', type: 'number', description: 'Tope de entrada del hijo (máx. 48k), siempre dentro del presupuesto de la misión activa.' },
      { name: 'missionId', type: 'string', description: 'Misión activa que autoriza el presupuesto; si se omite se usa la misión activa de la sesión.' },
      { name: 'forceNew', type: 'string', description: '"true" para crear otra ejecución aunque exista una equivalente.' },
    ],
  },
  {
    name: 'get_delegation_result',
    kind: 'read',
    description:
      'Lee el estado y resultado de una delegación: queued/running/completed/failed/cancelled, resumen, tool calls, checkpoint y artefactos. waitMs permite esperar sin polling continuo.',
    args: [
      { name: 'delegationId', type: 'string', required: true, description: 'Id devuelto por delegate_to_agent.' },
      { name: 'waitMs', type: 'number', description: 'Espera acotada (0–10000 ms).' },
    ],
  },
  {
    name: 'cancel_delegation',
    kind: 'write',
    direct: true,
    description:
      'Solicita cancelar una delegación. Si sigue en cola, la cancela; si está corriendo, marca cancelRequestedAt y el runner dejará de resumir al padre.',
    args: [{ name: 'delegationId', type: 'string', required: true, description: 'Id de la delegación.' }],
  },
  {
    name: 'get_operating_state',
    kind: 'read',
    description:
      'Lee el estado operativo de la sesión: plan vigente, objetivos medibles, columnas y tareas. Un especialista ve sus tareas asignadas, las que creó sin responsable y las tareas sin responsable en Backlog/Ready. Usa esto antes de organizar o ejecutar.',
    args: [
      { name: 'includeDone', type: 'string', description: 'Incluir tareas Done (default true).' },
      { name: 'objectiveId', type: 'string', description: 'Filtrar por objetivo.' },
    ],
  },
  {
    name: 'get_mission_state',
    kind: 'read',
    description:
      'Lee el estado REAL de las misiones de esta sesión: misión activa, presupuesto autorizado/consumido/reservado/disponible, criterios, autorizaciones y restricciones. Plan y objetivos NO son una misión ni autorizan gasto.',
    args: [
      { name: 'missionId', type: 'string', description: 'Misión concreta; si se omite devuelve la activa y las recientes.' },
    ],
  },
  {
    name: 'propose_mission',
    kind: 'write',
    description:
      'Propone crear una misión operativa que autoriza presupuesto. NO la crea: requiere confirmación explícita del operador. Incluye objetivo medible, criterios de éxito, autorizaciones, restricciones y un tope de tokens fundamentado en la tarea. El modelo nunca crea ni amplía presupuesto por su cuenta.',
    preconditions: [
      'Debe existir un objetivo concreto del usuario y un especialista/equipo capaz de ejecutarlo.',
      'El presupuesto propuesto debe estar justificado por la tarea y ser revisable por el operador.',
      'La misión queda pendiente hasta que el operador confirme la tarjeta.',
    ],
    args: [
      { name: 'title', type: 'string', required: true, description: 'Título corto de la misión.' },
      { name: 'objective', type: 'string', required: true, description: 'Objetivo verificable y acotado.' },
      { name: 'successCriteria', type: 'array', itemType: 'string', required: true, description: 'Lista de criterios de éxito medibles.' },
      { name: 'authorizations', type: 'array', itemType: 'string', required: true, description: 'Lista de acciones autorizadas (p. ej. leer y escribir en una colección).' },
      { name: 'restrictions', type: 'array', itemType: 'string', required: true, description: 'Lista de restricciones (p. ej. no contactar, no publicar).' },
      { name: 'authorizedBudgetTokens', type: 'number', required: true, description: 'Tope de tokens a autorizar (el operador puede ajustarlo antes de aprobar).' },
      { name: 'planId', type: 'string', description: 'Plan relacionado, si existe. Opcional: una misión no requiere plan.' },
      { name: 'objectiveId', type: 'string', description: 'Objetivo del plan relacionado, si existe. Opcional.' },
    ],
  },
  {
    name: 'propose_plan',
    kind: 'write',
    direct: true,
    description:
      'Propone una versión nueva del plan (status proposed) y puede crear objetivos y tareas en Backlog en la misma operación. No activa el plan, no reinicia ni duplica tareas existentes y no ejecuta actividades. Solo el orquestador.',
    args: [
      { name: 'title', type: 'string', required: true, description: 'Título del plan.' },
      { name: 'summary', type: 'string', required: true, description: 'Resumen ejecutivo.' },
      { name: 'diagnosis', type: 'string', description: 'Diagnóstico basado en Blueprint, contratos y resultados.' },
      { name: 'strategy', type: 'string', description: 'Estrategia y fases.' },
      { name: 'assumptions', type: 'object', description: 'Supuestos explícitos.' },
      { name: 'risks', type: 'object', description: 'Riesgos.' },
      { name: 'capacityGaps', type: 'object', description: 'Capacidades/conocimiento faltante según I04.' },
      { name: 'measurementPlan', type: 'object', description: 'Cómo se medirá el resultado.' },
      {
        name: 'objectives',
        type: 'array', itemType: 'object',
        description:
          'Objetivos medibles: [{title, description?, metric:{name,unit,baseline?,target,sourceKind,sourceRef?,measurementStatus}}]. Si no hay fuente, usa sourceKind none y measurementStatus unavailable.',
      },
      {
        name: 'tasks',
        type: 'array', itemType: 'object',
        description:
          'Tareas iniciales en Backlog: [{title, description?, priority?, objectiveIndex?, assigneeAgentKey?, assigneeAddress?, labels?, acceptanceCriteria?, requirements?, blockers?}]. No se ejecutan.',
      },
    ],
  },
  {
    name: 'create_task',
    kind: 'write',
    direct: true,
    description:
      'Crea una tarea independiente (sin plan u objetivo obligatorio). El orquestador puede asignarla a un agente o humano real de la organización; un especialista crea en Backlog, sin responsable por defecto o para sí mismo si lo pide el operador.',
    args: [
      { name: 'title', type: 'string', required: true, description: 'Título.' },
      { name: 'description', type: 'string', description: 'Descripción.' },
      { name: 'priority', type: 'string', description: 'low | medium | high | urgent' },
      { name: 'assigneeAgentKey', type: 'string', description: 'agentKey real de la sesión.' },
      { name: 'assigneeAddress', type: 'string', description: 'Wallet de un miembro humano.' },
      { name: 'objectiveId', type: 'string', description: 'Objetivo opcional.' },
      { name: 'planId', type: 'string', description: 'Plan opcional.' },
      { name: 'labels', type: 'array', itemType: 'string', description: 'Etiquetas.' },
      { name: 'acceptanceCriteria', type: 'array', itemType: 'string', description: 'Criterios de aceptación.' },
      { name: 'acceptedCriteria', type: 'array', itemType: 'string', description: 'Criterios ya cumplidos; no marcar Done con pendientes.' },
      { name: 'requirements', type: 'array', description: 'Requisitos I04.' },
      { name: 'blockers', type: 'array', description: 'Bloqueos explícitos.' },
      { name: 'dependencies', type: 'array', itemType: 'string', description: 'Ids de tareas de las que depende.' },
      { name: 'collaborators', type: 'array', itemType: 'object', description: 'Colaboradores reales: [{kind, agentKey|address, name?}].' },
      { name: 'communicationRefs', type: 'array', itemType: 'string', description: 'Ids de mensajes internos relacionados.' },
    ],
  },
  {
    name: 'update_task',
    kind: 'write',
    direct: true,
    description:
      'Actualiza una o varias tareas existentes en una llamada (updates). Usa clearAssignee:true en cada tarea para dejarla sin responsable junto con sus criterios y evidencia textual. Solo tareas propias si eres especialista.',
    args: [
      { name: 'taskId', type: 'string', description: 'Id de la tarea para actualización individual.' },
      { name: 'updates', type: 'array', itemType: 'object', description: 'Lote de 1–8 actualizaciones: [{taskId, description?, acceptanceCriteria?, clearAssignee?, ...}]. No combinar con argumentos individuales.' },
      { name: 'clearAssignee', type: 'boolean', description: 'Quita responsable en la misma escritura; conserva los demás campos.' },
      { name: 'title', type: 'string', description: 'Nuevo título.' },
      { name: 'description', type: 'string', description: 'Nueva descripción.' },
      { name: 'columnId', type: 'string', description: 'Columna destino.' },
      { name: 'priority', type: 'string', description: 'low | medium | high | urgent' },
      { name: 'labels', type: 'array', itemType: 'string', description: 'Etiquetas.' },
      { name: 'blockers', type: 'array', description: 'Lista de bloqueos.' },
      { name: 'acceptanceCriteria', type: 'array', itemType: 'string', description: 'Criterios de aceptación.' },
      { name: 'acceptedCriteria', type: 'array', itemType: 'string', description: 'Criterios ya cumplidos; no marcar Done con pendientes.' },
      { name: 'dependencies', type: 'array', itemType: 'string', description: 'Ids de tareas de las que depende.' },
      { name: 'collaborators', type: 'array', itemType: 'object', description: 'Colaboradores reales.' },
      { name: 'requirements', type: 'array', description: 'Requisitos I04.' },
    ],
  },
  {
    name: 'move_task',
    kind: 'write',
    direct: true,
    description:
      'Mueve una tarea a otra columna. No ejecuta actividades ni sustituye aprobaciones. Un especialista solo mueve sus tareas.',
    args: [
      { name: 'taskId', type: 'string', required: true, description: 'Id de la tarea.' },
      { name: 'columnId', type: 'string', required: true, description: 'backlog | ready | in_progress | review | done | clave personalizada' },
    ],
  },
  {
    name: 'assign_task',
    kind: 'write',
    direct: true,
    description:
      'Asigna una tarea a un agente o humano real de la organización. Solo el orquestador reasigna a otros; un especialista puede quitar su propia asignación con clear=true. No ejecuta nada.',
    args: [
      { name: 'taskId', type: 'string', required: true, description: 'Id de la tarea.' },
      { name: 'assigneeAgentKey', type: 'string', description: 'Agente real de la sesión.' },
      { name: 'assigneeAddress', type: 'string', description: 'Wallet de un miembro humano.' },
      { name: 'clear', type: 'string', description: 'Quitar responsable.' },
    ],
  },
  {
    name: 'add_task_comment',
    kind: 'write',
    direct: true,
    description: 'Comenta una tarea con autoría real. Sirve para avances, impedimentos y preguntas.',
    args: [
      { name: 'taskId', type: 'string', required: true, description: 'Id de la tarea.' },
      { name: 'body', type: 'string', required: true, description: 'Comentario.' },
    ],
  },
  {
    name: 'record_task_evidence',
    kind: 'write',
    direct: true,
    description:
      'Añade evidencia a una tarea (resultado de actividad, URL, mensaje o nota). Una tarea no pasa a Done automáticamente.',
    args: [
      { name: 'taskId', type: 'string', required: true, description: 'Id de la tarea.' },
      { name: 'label', type: 'string', required: true, description: 'Evidencia.' },
      { name: 'kind', type: 'string', description: 'activity | tool | message | url | manual' },
      { name: 'ref', type: 'string', description: 'Referencia o URL.' },
      { name: 'verified', type: 'string', description: 'true si está verificada.' },
    ],
  },
  {
    name: 'request_task_review',
    kind: 'write',
    direct: true,
    description: 'Mueve una tarea propia a Review y deja un comentario de solicitud. No la marca Done.',
    args: [
      { name: 'taskId', type: 'string', required: true, description: 'Id de la tarea.' },
      { name: 'note', type: 'string', description: 'Qué debe revisarse.' },
    ],
  },
  // P1 — Avril Data. Tools compactas: descubrir esquema bajo demanda y operar
  // con filtros deterministas. La estructura se propone; los humanos la aprueban.
  {
    name: 'load_tools',
    kind: 'read',
    description:
      'Carga bajo demanda los esquemas exactos de otras tools del agente. Úsala cuando necesites una tool que no está en tu set inicial; no inventes nombres ni argumentos.',
    args: [
      {
        name: 'tools',
        type: 'array', itemType: 'string',
        required: true,
        description: 'Nombres exactos del catálogo; se cargan hasta 6 por llamada.',
      },
      { name: 'reason', type: 'string', description: 'Por qué la necesitas.' },
    ],
  },
  {
    name: 'data_list_collections',
    kind: 'read',
    description:
      'Lista las colecciones de datos del workspace (conteo, dedup, acceso del agente y retención). Úsala antes de consultar o escribir; no inventes colecciones.',
    args: [],
  },
  {
    name: 'data_get_collection',
    kind: 'read',
    description:
      'Devuelve el esquema de una colección: campos, tipos, requeridos, indexados, opciones y relaciones. Consúltalo antes de escribir; no inventes campos.',
    args: [{ name: 'collection', type: 'string', required: true, description: 'key de la colección.' }],
  },
  {
    name: 'data_query_records',
    kind: 'read',
    description:
      'Consulta registros con filtros deterministas. Solo campos indexados (o $createdAt/$source). Devuelve IDs, valores, etiquetas de relación y total. Máximo 25 por página.',
    args: [
      { name: 'collection', type: 'string', required: true, description: 'key de la colección.' },
      {
        name: 'filters',
        type: 'array', itemType: 'object',
        description: 'Array [{field, op, value}] con op eq|in|prefix|gte|lte. Máx. 4.',
      },
      { name: 'limit', type: 'number', description: '1–25 (default 10).' },
      { name: 'offset', type: 'number', description: 'Desde 0; máximo 2000.' },
      { name: 'recordId', type: 'string', description: 'Devuelve un registro concreto.' },
    ],
  },
  {
    name: 'data_aggregate',
    kind: 'read',
    description:
      'Agrega registros de forma determinista: count, sum, avg, min, max o groupBy. Úsalo para cifras reales; no inventes métricas ni progreso.',
    args: [
      { name: 'collection', type: 'string', required: true, description: 'key de la colección.' },
      { name: 'op', type: 'string', required: true, description: 'count | sum | avg | min | max' },
      { name: 'fieldKey', type: 'string', description: 'Campo numérico para sum/avg/min/max.' },
      { name: 'filters', type: 'array', itemType: 'object', description: 'Array [{field, op, value}].' },
      { name: 'groupBy', type: 'string', description: 'Campo indexado para agrupar.' },
    ],
  },
  {
    name: 'data_upsert_record',
    kind: 'write',
    direct: true,
    description:
      'Crea o actualiza un registro con dedup. mode=create respeta la política de la colección; mode=upsert actualiza el existente. Requiere agentAccess read_write; el servidor añade procedencia y límites.',
    args: [
      { name: 'collection', type: 'string', required: true, description: 'key de la colección.' },
      { name: 'values', type: 'object', required: true, description: 'Valores tipados según el esquema.' },
      { name: 'mode', type: 'string', description: 'create | upsert (default upsert).' },
      { name: 'sourceActivityId', type: 'string', description: 'activityId real que originó el dato.' },
      { name: 'sourceTaskId', type: 'string', description: 'taskId real que originó el dato.' },
    ],
  },
  {
    name: 'data_update_record',
    kind: 'write',
    direct: true,
    description:
      'Actualiza campos de un registro existente. Solo envía los campos que cambian; expectedVersion evita pisadas. Requiere agentAccess read_write.',
    args: [
      { name: 'recordId', type: 'string', required: true, description: 'ID del registro.' },
      { name: 'values', type: 'object', required: true, description: 'Campos a actualizar.' },
      { name: 'expectedVersion', type: 'number', description: 'Versión leída; si cambió, falla.' },
    ],
  },
  {
    name: 'data_create_collection',
    kind: 'write',
    description:
      'Solicita crear una colección (cambio estructural). Genera una propuesta; un humano admin debe confirmarla. No se aplica en el turno.',
    args: [
      { name: 'key', type: 'string', required: true, description: 'Slug único: minúsculas y guion bajo.' },
      { name: 'name', type: 'string', required: true, description: 'Nombre visible.' },
      { name: 'description', type: 'string', description: 'Para qué sirve la colección.' },
      {
        name: 'fields',
        type: 'array', itemType: 'object',
        required: true,
        description:
          'Array de campos [{key,label,type,required,indexed,options?,relation?}]. Tipos: text,longtext,number,currency,boolean,date,datetime,email,phone,url,select,multiselect,relation,user.',
      },
      { name: 'dedupFields', type: 'array', itemType: 'string', description: 'Keys de campos para dedup (máx. 2).' },
      { name: 'dedupMode', type: 'string', description: 'block | warn | merge' },
      { name: 'retentionDays', type: 'number', description: '1–3650; opcional.' },
      { name: 'rationale', type: 'string', description: 'Por qué hace falta y qué problema resuelve.' },
    ],
  },
  {
    name: 'data_measure_objective',
    kind: 'write',
    direct: true,
    description:
      'Mide un objetivo con su métrica de datos vinculada. El servidor calcula y registra la medición; no acepta un valor del modelo. Solo orquestador.',
    args: [
      { name: 'objectiveId', type: 'string', required: true, description: 'ID del objetivo.' },
    ],
  },
  {
    name: 'create_objective',
    kind: 'write',
    direct: true,
    description:
      'Crea un objetivo medible. Si no existe fuente de medición, decláralo (sourceKind none, measurementStatus unavailable); no inventes progreso. Solo orquestador.',
    args: [
      { name: 'title', type: 'string', required: true, description: 'Título.' },
      { name: 'metricName', type: 'string', required: true, description: 'Nombre de la métrica.' },
      { name: 'unit', type: 'string', required: true, description: 'Unidad de la métrica.' },
      { name: 'target', type: 'number', required: true, description: 'Valor objetivo.' },
      { name: 'baseline', type: 'number', description: 'Valor inicial.' },
      { name: 'sourceKind', type: 'string', description: 'none | manual | activity | external' },
      { name: 'sourceRef', type: 'string', description: 'Fuente concreta.' },
      { name: 'measurementStatus', type: 'string', description: 'available | unavailable | pending' },
    ],
  },
  {
    name: 'update_objective_metric',
    kind: 'write',
    direct: true,
    description:
      'Registra una medición real de un objetivo con fuente y evidencia. No deriva el progreso del número de tareas. Solo orquestador.',
    args: [
      { name: 'objectiveId', type: 'string', required: true, description: 'Id del objetivo.' },
      { name: 'value', type: 'number', required: true, description: 'Valor medido.' },
      { name: 'source', type: 'string', required: true, description: 'De dónde sale el dato.' },
      { name: 'evidence', type: 'string', description: 'Evidencia que respalda el valor.' },
    ],
  },
  {
    name: 'get_harness_contract',
    kind: 'read',
    description:
      'Evalúa el contrato y la preparación de un arnés (o del equipo) contra el Company Blueprint, las capacidades asignadas y la intención vigente. Devuelve qué tenemos, qué falta, qué es investigable, qué necesita el humano, qué actividades pueden comenzar, qué capacidades son implementadas/conectables/no desarrolladas, si el arnés tiene agente activo y el estado de cada requisito. Si pasas `activity`, evalúa explícitamente esa actividad aunque la intención no la dispare. Úsalo antes de recomendar, delegar o prometer trabajo. Solo lectura.',
    args: [
      { name: 'harnessType', type: 'string', description: 'marketing | prospecting | b2b | support | research. Si se omite, evalúa todos.' },
      { name: 'activity', type: 'string', description: 'Enfoca una actividad concreta del contrato.' },
      {
        name: 'additionalRequirements',
        type: 'array', itemType: 'object',
        description:
          'Requisitos adicionales que identifiques por contexto: [{kind:"knowledge"|"capability"|"input", key, label?, reason?, activity?, required?}]. El motor verifica su disponibilidad real; por defecto son advisory y no bloquean. Marca required:true solo si de verdad bloquea la actividad.',
      },
    ],
  },
  {
    name: 'save_company_blueprint',
    kind: 'write',
    direct: true,
    description:
      'Guarda investigaciones e hipótesis en el Company Blueprint del workspace. Se aplica en el turno como información PENDIENTE DE REVISIÓN (researched o hypothesis); nunca la marca como confirmada ni sobrescribe una sección confirmada. Cada sección exige al menos una fuente real (URL, tool o activityId).',
    args: [
      {
        name: 'sections',
        type: 'array', itemType: 'object',
        required: true,
        description:
          'Array de { key, values: string[], status: "researched" | "hypothesis", sources: [{kind: "user"|"url"|"tool"|"activity"|"inference", label, url?, tool?, activityId?, runId?}], notes? }. Keys: identity, website, products_services, value_proposition, ideal_customer, business_model, channels, resources_constraints.',
      },
      { name: 'summary', type: 'string', description: 'Resumen breve de lo investigado y de lo que sigue faltando.' },
    ],
  },
  {
    name: 'assign_activity',
    kind: 'write',
    description:
      'Propone encolar una actividad real de un arnés con agente activo (crea run + actividad queued; la ejecuta el worker). Requiere confirmación del operador.',
    preconditions: [
      'El arnés destino debe tener un agente activo en esta sesión.',
      'Requiere confirmación explícita del operador.',
    ],
    args: [
      { name: 'harnessType', type: 'string', description: 'Orquestador: arnés destino (obligatorio). Agente de arnés: se ignora; el servidor usa el suyo.' },
      {
        name: 'activity',
        type: 'string',
        required: true,
        description:
          'Clave exacta del catálogo: support_ticket_triage | incident_triage | b2b_intake_original | account_qualification | github_discovery_original | github_discovery | discover_prospects | marketing_campaign | site_audit | research_plan | research_evidence | research_analysis | research_review | research_recommendation.',
      },
      { name: 'input', type: 'object', description: 'Input de la actividad según su definición (sin secretos). support_ticket_triage exige { ticket: { ticketId, message, scope?, email?, category?, createdAt?, clientIp? } }: ticket puede ser un arreglo (máx. 20), message y ticketId son obligatorios, y el texto va en message (no en body).' },
      { name: 'title', type: 'string', description: 'Título corto opcional para el run.' },
      { name: 'taskId', type: 'string', description: 'Tarea del tablero a la que se vincula esta ejecución.' },
      { name: 'missionId', type: 'string', description: 'Misión activa autorizada por el operador. Obligatoria para discover_prospects; el servidor no la sustituye por la última activa.' },
    ],
  },
  {
    name: 'request_control',
    kind: 'write',
    description:
      'Propone registrar una solicitud de pause o kill para un agente de un run. Es una SOLICITUD: no se confirma hasta que llegue agent.paused/agent.stopped. Requiere confirmación del operador.',
    args: [
      { name: 'runId', type: 'string', required: true, description: 'runId del run.' },
      { name: 'agentKey', type: 'string', required: true, description: 'agentKey del agente.' },
      { name: 'command', type: 'string', required: true, description: 'pause | kill.' },
    ],
  },
  {
    name: 'get_intentions',
    kind: 'read',
    description:
      'Consulta la intención general de la sesión y las intenciones particulares de los arneses. Úsalo para saber el rumbo antes de decidir.',
    args: [],
  },
  {
    name: 'get_my_intention',
    kind: 'read',
    description:
      'Consulta tu intención particular (y la intención general de la sesión). Úsalo si necesitas recordar tu mandato.',
    args: [],
  },
  {
    name: 'set_strategy',
    kind: 'write',
    direct: true,
    description:
      'Actualiza la intención general y/o las particulares cuando el usuario toma una decisión estratégica o pide cambiarla. Texto breve (≤600 caracteres por intención). No es una orden de ejecución. Solo aplica intenciones a arneses con agente activo; informa de las omitidas.',
    preconditions: [
      'Debe existir una decisión o petición de cambio del usuario; una pregunta informativa no autoriza el cambio.',
      'Solo se aplican intenciones a arneses con agente activo; el resto se omite y se reporta.',
    ],
    args: [
      { name: 'strategic', type: 'string', description: 'Intención general de la sesión (una o dos frases).' },
      {
        name: 'harnessIntentions',
        type: 'object',
        description: 'Lista de { harnessType, body } con una intención breve por arnés.',
      },
    ],
  },
  {
    name: 'set_harness_intention',
    kind: 'write',
    direct: true,
    description:
      'Actualiza la intención particular de un arnés con agente activo cuando el usuario toma una decisión o pide el cambio. Texto breve (≤600 caracteres).',
    preconditions: [
      'El arnés debe tener un agente activo en esta sesión.',
      'Debe existir una decisión o petición de cambio del usuario para ese arnés.',
    ],
    args: [
      { name: 'harnessType', type: 'string', required: true, description: 'support | b2b | prospecting | marketing | research.' },
      { name: 'body', type: 'string', required: true, description: 'Intención breve del arnés.' },
    ],
  },
  {
    name: 'set_my_intention',
    kind: 'write',
    description:
      'Propone cambiar tu propia intención particular cuando el usuario te lo pida. Requiere confirmación del operador; no se aplica en el turno. Texto breve (≤600 caracteres).',
    args: [{ name: 'body', type: 'string', required: true, description: 'Nueva intención breve.' }],
  },
];

export function getAgentTool(name: string): AgentToolDef | null {
  return AGENT_TOOLS.find((tool) => tool.name === name) ?? null;
}

export function isWriteTool(name: string): boolean {
  return getAgentTool(name)?.kind === 'write';
}

/** Tools disponibles para un agente. El orquestador ve todas; un arnés solo las suyas. */
const HARNESS_TOOL_NAMES: AgentToolName[] = [
  'list_activities',
  'get_activity_result',
  'read_artifact',
  'assign_activity',
  'get_my_intention',
  'set_my_intention',
  // Capacidades asignadas al agente: cada arnés puede descubrirlas e invocarlas
  // (solo lectura). El servidor revalida que la asignación sea de ese agente.
  'list_extensions',
  'list_extension_tools',
  'invoke_extension',
  'get_company_blueprint',
  'get_harness_contract',
  'consult_agent',
  'send_agent_message',
  'list_agent_messages',
  'request_delegation',
  'get_operating_state',
  'get_mission_state',
  'propose_plan',
  'create_task',
  'update_task',
  'move_task',
  'assign_task',
  'add_task_comment',
  'record_task_evidence',
  'request_task_review',
  'create_objective',
  'data_list_collections',
  'data_get_collection',
  'data_query_records',
  'data_aggregate',
  'data_upsert_record',
  'data_update_record',
  'data_create_collection',
  'load_tools',
  'update_objective_metric',
];

/** Tools que solo tienen sentido para un arnés (no para el orquestador). */
const HARNESS_ONLY_TOOL_NAMES = new Set<AgentToolName>(['get_my_intention', 'set_my_intention']);

export function toolsForAgent(
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): AgentToolDef[] {
  if (options.authorized === false) return [];
  if (harnessType) return AGENT_TOOLS.filter((tool) => HARNESS_TOOL_NAMES.includes(tool.name));
  if (options.orchestrator === false) return [];
  return AGENT_TOOLS.filter((tool) => !HARNESS_ONLY_TOOL_NAMES.has(tool.name));
}

export function isToolAllowedForAgent(
  name: string,
  harnessType: string | null,
  options: { authorized?: boolean; orchestrator?: boolean } = {}
): boolean {
  return toolsForAgent(harnessType, options).some((tool) => tool.name === name);
}

/** Escritura de intención que se aplica en el turno (sin propuesta). */
export function isDirectWrite(name: string): boolean {
  return getAgentTool(name)?.direct === true;
}

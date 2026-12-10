export type HomeLanguage = 'en' | 'es';

/**
 * Copy for the private Home (`/home`). Self-contained so the app shell does not
 * depend on the marketing language provider.
 *
 * Three sections: organizations (live data), connected agents (runtime types +
 * instance cards, UI only) and the harness library (Avril-provided + custom).
 */
export const homeCopy = {
  en: {
    eyebrow: 'Home',
    workspaceTitle: 'Workspace',
    workspaceSubtitle: 'Sessions, agents, harnesses, blueprints, data and workspace settings.',
    tabs: {
      organizations: 'Sessions',
      agents: 'Agents',
      harnesses: 'Harnesses',
      blueprint: 'Blueprint',
      data: 'Data',
      settings: 'Settings',
    },
    common: {
      loading: 'Loading…',
      untitled: 'Untitled organization',
      updated: 'Updated',
      of: 'of',
      preview: 'Preview',
      status: {
        queued: 'queued',
        spawning: 'spawning',
        active: 'active',
        failed: 'failed',
        completed: 'completed',
      },
    },
    organizations: {
      title: 'Sessions',
      subtitle:
        'Every session is an office with its own team of agents. Open one to direct the work.',
      open: 'Open session',
      create: 'New session',
      refresh: 'Refresh',
      searchPlaceholder: 'Search by name…',
      clearSearch: 'Clear search',
      filtersLabel: 'Filter by status',
      filterAll: 'All',
      filterActive: 'Active',
      filterPending: 'Pending',
      filterFailed: 'Failed',
      sortLabel: 'Sort by',
      sortUpdated: 'Last updated',
      sortName: 'Name',
      errorTitle: 'We could not load your sessions',
      retry: 'Try again',
      emptyTitle: 'This workspace has no sessions yet',
      emptyBody:
        'Create the first one: describe the company and Avril opens the office with a team of agents.',
      emptyCta: 'New session',
      noMatchesTitle: 'No matching sessions',
      noMatchesBody: 'Try another name or change the status filter.',
      clearFilters: 'Clear filters',
      organization: 'session',
      organizations: 'sessions',
      agent: 'agent',
      agents: 'agents',
      demoNote:
        'Workspace scoped: these sessions belong to your active workspace.',
      invite: 'Invite colleague',
      inviteReady: 'Invitation link · valid 7 days · role operator',
      inviteCopy: 'Copy',
      inviteCopied: 'Copied',
      inviteClose: 'Close',
      inviteError: 'Could not create the invitation.',
    },
    welcome: {
      title: 'Welcome to Avril',
      subtitle:
        'Your workspace is where your sessions live. Create one, or join a team with an invitation.',
      existingTitle: 'Your workspaces',
      activate: 'Activate',
      createTitle: 'Create a workspace',
      createBody: 'A new space with its own sessions, agents and members.',
      namePlaceholder: 'Workspace name',
      createCta: 'Create workspace',
      joinTitle: 'Join with an invitation',
      joinBody: 'Paste the link your colleague shared (or the token).',
      joinPlaceholder: 'https://…/join/… or token',
      joinCta: 'Join workspace',
      createError: 'We could not create the workspace.',
      joinError: 'We could not accept the invitation.',
      needName: 'Give the workspace a name (2+ characters).',
      needToken: 'Paste an invitation link or token.',
    },
    agents: {
      title: 'Connected agents',
      subtitle:
        'Agents with their own runtime. Connect one to an organization and it works alongside the native team.',
      runtimesTitle: 'Runtime types',
      runtimesSubtitle: 'Runtimes an agent can come from.',
      instancesTitle: 'Agent instances',
      instancesSubtitle: 'One card per connected agent, grouped by runtime.',
      connect: 'Connect agent',
      emptyTitle: 'No agents connected',
      emptyBody:
        'Each connected agent gets a card with its name, runtime, status and assigned organization.',
      fields: {
        name: 'Name',
        runtime: 'Runtime',
        status: 'Status',
        organization: 'Organization',
      },
      notConnected: 'Not connected',
      noOrganization: 'No organization',
      actions: {
        configure: 'Configure',
        assign: 'Assign',
        disconnect: 'Disconnect',
      },
      pending:
        'Connecting, configuring, assigning and disconnecting agents needs the connected-agents backend, which is not in this build.',
      actionPending: 'Needs the connected-agents backend',
      items: [
        {
          key: 'openclaw',
          name: 'OpenClaw',
          description: 'Orchestration runtime reached through the OpenClaw bridge.',
        },
        {
          key: 'hermes',
          name: 'Hermes',
          description: 'Runtime for enterprise seats, managed outside Avril.',
        },
        {
          key: 'deepseek',
          name: 'DeepSeek Harness',
          description: 'Agent runtime for DeepSeek harnesses.',
        },
      ],
    },
    harnesses: {
      title: 'Harness library',
      subtitle:
        'Specialized harnesses an organization can staff, or that a connected agent can reuse.',
      add: 'Add harness',
      providedTitle: 'Provided by Avril',
      customTitle: 'Your harnesses',
      providedBadge: 'Avril',
      customBadge: 'Custom',
      customEmptyTitle: 'No custom harnesses yet',
      customEmptyBody:
        'Add your own harness to reuse it across organizations and connected agents.',
      capabilities: 'Capabilities',
      runtimeNative: 'Avril runtime',
      runtimeExternal: 'External agents',
      actions: {
        configure: 'Configure',
        assignOrg: 'To organization',
        assignOrgShort: 'Organization',
        assignAgent: 'To external agent',
        assignAgentShort: 'External agent',
      },
      pending:
        'Adding, configuring and assigning harnesses needs the harness library backend, which is not in this build.',
      actionPending: 'Needs the harness library backend',
      items: [
        {
          key: 'marketing',
          name: 'Marketing',
          description: 'Turns a brief into researched, fact-checked content — without publishing.',
        },
        {
          key: 'prospecting',
          name: 'Prospecting',
          description:
            'Finds and verifies profiles, prioritizes candidates with evidence and proposes the next step.',
        },
        {
          key: 'b2b',
          name: 'B2B',
          description:
            'Classifies inbound requests, spots missing data and qualifies accounts before a person sends anything.',
        },
        {
          key: 'support',
          name: 'Support',
          description:
            'Triages tickets and incidents, detects severity and prepares the handoff to development.',
        },
        {
          key: 'research',
          name: 'Research',
          description:
            'Reduces uncertainty with authorized evidence, compares alternatives and reviews before recommending — without executing the decision.',
        },
      ],
    },
  },
  es: {
    eyebrow: 'Inicio',
    workspaceTitle: 'Espacio de trabajo',
    workspaceSubtitle: 'Sesiones, agentes, arneses, blueprints, datos y ajustes del workspace.',
    tabs: {
      organizations: 'Sesiones',
      agents: 'Agentes',
      harnesses: 'Arneses',
      blueprint: 'Blueprint',
      data: 'Datos',
      settings: 'Ajustes',
    },
    common: {
      loading: 'Cargando…',
      untitled: 'Organización sin nombre',
      updated: 'Actualizada',
      of: 'de',
      preview: 'Vista previa',
      status: {
        queued: 'en cola',
        spawning: 'creando',
        active: 'activa',
        failed: 'fallida',
        completed: 'completada',
      },
    },
    organizations: {
      title: 'Sesiones',
      subtitle:
        'Cada sesión es una oficina con su propio equipo de agentes. Abre una para dirigir el trabajo.',
      open: 'Abrir sesión',
      create: 'Nueva sesión',
      refresh: 'Actualizar',
      searchPlaceholder: 'Buscar por nombre…',
      clearSearch: 'Limpiar búsqueda',
      filtersLabel: 'Filtrar por estado',
      filterAll: 'Todas',
      filterActive: 'Activas',
      filterPending: 'Pendientes',
      filterFailed: 'Fallidas',
      sortLabel: 'Ordenar por',
      sortUpdated: 'Última actualización',
      sortName: 'Nombre',
      errorTitle: 'No pudimos cargar tus sesiones',
      retry: 'Reintentar',
      emptyTitle: 'Este espacio aún no tiene sesiones',
      emptyBody:
        'Crea la primera: describe la empresa y Avril abre la oficina con un equipo de agentes.',
      emptyCta: 'Nueva sesión',
      noMatchesTitle: 'No hay coincidencias',
      noMatchesBody: 'Prueba con otro nombre o cambia el filtro de estado.',
      clearFilters: 'Limpiar filtros',
      organization: 'sesión',
      organizations: 'sesiones',
      agent: 'agente',
      agents: 'agentes',
      demoNote:
        'Ámbito de workspace: estas sesiones pertenecen a tu espacio activo.',
      invite: 'Invitar colega',
      inviteReady: 'Link de invitación · válido 7 días · rol operator',
      inviteCopy: 'Copiar',
      inviteCopied: 'Copiado',
      inviteClose: 'Cerrar',
      inviteError: 'No se pudo crear la invitación.',
    },
    welcome: {
      title: 'Bienvenido a Avril',
      subtitle:
        'Tu espacio de trabajo es donde viven tus sesiones. Crea uno o únete a un equipo con una invitación.',
      existingTitle: 'Tus espacios de trabajo',
      activate: 'Activar',
      createTitle: 'Crear un espacio de trabajo',
      createBody: 'Un espacio nuevo con sus propias sesiones, agentes y miembros.',
      namePlaceholder: 'Nombre del espacio',
      createCta: 'Crear espacio',
      joinTitle: 'Unirme con una invitación',
      joinBody: 'Pega el link que te compartió tu colega (o el token).',
      joinPlaceholder: 'https://…/join/… o token',
      joinCta: 'Unirme al espacio',
      createError: 'No se pudo crear el espacio de trabajo.',
      joinError: 'No se pudo aceptar la invitación.',
      needName: 'Ponle un nombre al espacio (2+ caracteres).',
      needToken: 'Pega un link de invitación o un token.',
    },
    agents: {
      title: 'Agentes conectados',
      subtitle:
        'Agentes con runtime propio. Conecta uno a una organización y trabaja junto al equipo nativo.',
      runtimesTitle: 'Tipos de runtime',
      runtimesSubtitle: 'Runtimes de los que puede venir un agente.',
      instancesTitle: 'Instancias de agentes',
      instancesSubtitle: 'Una tarjeta por agente conectado, agrupada por runtime.',
      connect: 'Conectar agente',
      emptyTitle: 'No hay agentes conectados',
      emptyBody:
        'Cada agente conectado tendrá una tarjeta con su nombre, runtime, estado y organización asignada.',
      fields: {
        name: 'Nombre',
        runtime: 'Runtime',
        status: 'Estado',
        organization: 'Organización',
      },
      notConnected: 'Sin conectar',
      noOrganization: 'Sin organización',
      actions: {
        configure: 'Configurar',
        assign: 'Asignar',
        disconnect: 'Desconectar',
      },
      pending:
        'Conectar, configurar, asignar y desconectar agentes requiere el backend de agentes conectados, que no está en esta versión.',
      actionPending: 'Requiere el backend de agentes conectados',
      items: [
        {
          key: 'openclaw',
          name: 'OpenClaw',
          description: 'Runtime de orquestación alcanzado a través del bridge de OpenClaw.',
        },
        {
          key: 'hermes',
          name: 'Hermes',
          description: 'Runtime para seats empresariales, gestionado fuera de Avril.',
        },
        {
          key: 'deepseek',
          name: 'DeepSeek Harness',
          description: 'Runtime de agentes para arneses de DeepSeek.',
        },
      ],
    },
    harnesses: {
      title: 'Librería de arneses',
      subtitle:
        'Arneses especializados que una organización puede cubrir, o que un agente conectado puede reutilizar.',
      add: 'Añadir arnés',
      providedTitle: 'Proporcionados por Avril',
      customTitle: 'Tus arneses',
      providedBadge: 'Avril',
      customBadge: 'Propio',
      customEmptyTitle: 'Todavía no hay arneses propios',
      customEmptyBody:
        'Añade tu propio arnés para reutilizarlo en organizaciones y agentes conectados.',
      capabilities: 'Capacidades',
      runtimeNative: 'Runtime de Avril',
      runtimeExternal: 'Agentes externos',
      actions: {
        configure: 'Configurar',
        assignOrg: 'A organización',
        assignOrgShort: 'Organización',
        assignAgent: 'A agente externo',
        assignAgentShort: 'Agente externo',
      },
      pending:
        'Añadir, configurar y asignar arneses requiere el backend de la librería de arneses, que no está en esta versión.',
      actionPending: 'Requiere el backend de la librería de arneses',
      items: [
        {
          key: 'marketing',
          name: 'Marketing',
          description: 'Convierte un briefing en contenido investigado y verificado, sin publicar nada.',
        },
        {
          key: 'prospecting',
          name: 'Prospección',
          description:
            'Descubre y verifica perfiles, prioriza candidatos con evidencia y propone el siguiente paso.',
        },
        {
          key: 'b2b',
          name: 'B2B',
          description:
            'Clasifica solicitudes entrantes, detecta datos faltantes y califica cuentas antes de que alguien envíe nada.',
        },
        {
          key: 'support',
          name: 'Soporte',
          description:
            'Hace triaje de tickets e incidentes, detecta severidad y prepara el handoff para desarrollo.',
        },
        {
          key: 'research',
          name: 'Investigación',
          description:
            'Reduce la incertidumbre con evidencia autorizada, compara alternativas y revisa antes de recomendar, sin ejecutar la decisión.',
        },
      ],
    },
  },
} as const;

export type HomeCopy = (typeof homeCopy)[HomeLanguage];

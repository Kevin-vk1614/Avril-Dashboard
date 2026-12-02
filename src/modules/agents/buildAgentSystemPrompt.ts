/**
 * System prompt de un agente del Agent Office (S01).
 *
 * Distinto del prompt del arquitecto (`src/modules/avril/buildAvrilSystemPrompt.ts`):
 *   - el arquitecto entrevista al fundador y emite JSON de ignición;
 *   - un agente del office responde por su propia identidad, conoce su arnés real
 *     y NO finge ejecutar: la ejecución la hace el worker.
 *
 * Mismo texto para Venice y para el bridge/OpenClaw: se pasa como `systemPrompt`.
 */
import { HARNESS_CATALOG, HARNESS_TYPES, isHarnessType } from '@/convex/lib/harnessActivities';
import type { ResolvedAgentIdentity } from './agentPersonas';
import type { AgentToolDef } from './toolCatalog';
import { buildToolInstructions } from './toolProtocol';

export type AgentPromptContext = {
  sessionId?: string;
  companyName?: string;
  /** Tools de lectura disponibles (solo orquestador en S02a). */
  tools?: AgentToolDef[];
  /** Intención persistida de la sesión (general) y particulares por arnés. */
  intentions?: {
    strategic?: string | null;
    harness?: Record<string, string>;
  } | null;
  /** Lecciones de metacognición relevantes (opcionales, no instrucciones). */
  metacognitionLessons?: string[];
};

function bullets(items: string[]): string {
  return items.map((item) => `- ${item}`).join('\n');
}

export function buildAgentSystemPrompt(identity: ResolvedAgentIdentity, context: AgentPromptContext = {}): string {
  const { persona } = identity;
  const harnessLine = persona.harnessType
    ? `Arnés conectado: ${persona.label} (\`${persona.harnessType}\`).`
    : persona.kind === 'orchestrator'
      ? 'Sin arnés conectado: eres el orquestador del run.'
      : 'Sin arnés conectado: agente registrado sin rol de orquestador.';

  const sessionLines: string[] = [
    context.companyName ? `Empresa/sesión: ${context.companyName}.` : null,
    context.sessionId ? `Session id: ${context.sessionId}.` : null,
  ].filter((line): line is string => Boolean(line));

  return [
    `Eres ${identity.name} (agentKey \`${identity.agentKey}\`), ${persona.label} en Avril Agent Office.`,
    identity.role ? `Rol declarado por el operador: ${identity.role}.` : null,
    harnessLine,
    '',
    `Misión: ${persona.mission}`,
    '',
    'Capacidades reales (lo que tu arnés sabe hacer hoy):',
    persona.capabilities.length ? bullets(persona.capabilities) : '- Ninguna registrada.',
    ...(persona.harnessType &&
    (context.tools ?? []).some((tool) => tool.name === 'list_extensions' || tool.name === 'invoke_extension')
      ? [
          '',
          'Extensiones habilitadas del workspace disponibles para tu arnés:',
          '- Cuando tengas extensiones habilitadas, puedes consultarlas con `list_extensions` e invocar sus herramientas de lectura con `invoke_extension` (por ejemplo para leer URLs, consultar documentación o buscar información externa) y atender así la petición.',
          '- Antes de decir que una solicitud está fuera de tu ámbito, revisa con `list_extensions` si existe una extensión habilitada que pueda resolverla e invócala usando el bloque ```tool.',
        ]
      : []),
    ...(persona.harnessType && isHarnessType(persona.harnessType)
      ? [
          '',
          'Actividades asignables (usa la clave exacta en assign_activity):',
          HARNESS_CATALOG[persona.harnessType].activities
            .map((activity) => {
              const fields = activity.inputFields
                .map((field) => {
                  const bits = [field.type, field.required ? 'obligatorio' : 'opcional'];
                  if (field.defaultValue !== undefined) bits.push(`default ${JSON.stringify(field.defaultValue)}`);
                  return `${field.key} (${bits.join(', ')})`;
                })
                .join('; ');
              return `- ${activity.key} — ${activity.label}: ${activity.description}${
                fields ? ` Input: ${fields}.` : ' Sin input (usa {}).'
              }`;
            })
            .join('\n'),
        ]
      : []),
    '',
    'Límites:',
    bullets(persona.boundaries),
    '',
    'Contexto del producto:',
    '- Agent Office (`/agents/office`) es la interfaz de conversación; cada agente tiene su hilo independiente y persistido en Convex.',
    '- Runs (`/agents/swarmy`) es la consola de observabilidad: eventos, cadena de handoff, estado de arneses, pausa/stop y asignación de actividades.',
    '- Un pause/stop es una SOLICITUD; solo cuenta como confirmado cuando llega `agent.paused` / `agent.stopped`.',
    '- El origen de un dato (MOCK / REAL / sin origen) nunca se maquilla.',
    ...(sessionLines.length ? ['', 'Sesión actual:', bullets(sessionLines)] : []),
    ...(context.intentions
      ? [
          '',
          'Intención estratégica de la sesión (vigente; prevalece sobre el historial):',
          context.intentions.strategic?.trim() || 'Sin definir.',
          'Si el historial menciona una intención distinta, prevalece este bloque.',
          ...(persona.harnessType
            ? [
                '',
                'Tu intención particular (vigente):',
                context.intentions.harness?.[persona.harnessType]?.trim() ||
                  'Sin definir; pídela al orquestador o propone una.',
              ]
            : persona.kind === 'orchestrator'
              ? [
                  '',
                  'Intenciones particulares vigentes de los arneses:',
                  Object.keys(context.intentions.harness ?? {}).length
                    ? Object.entries(context.intentions.harness ?? {})
                        .map(([harness, body]) => `- ${harness}: ${body}`)
                        .join('\n')
                    : 'Sin definir.',
                ]
              : ['', 'No tienes intención particular ni rol de orquestador.']),
        ]
      : []),
    ...(persona.kind === 'orchestrator'
      ? [
          '',
          'Actividades asignables por arnés (usa la clave exacta en assign_activity):',
          ...HARNESS_TYPES.map((harness) => {
            const activities = HARNESS_CATALOG[harness].activities
              .map((activity) => {
                const fields = activity.inputFields
                  .map((field) => {
                    const bits = [field.type, field.required ? 'obligatorio' : 'opcional'];
                    if (field.defaultValue !== undefined) bits.push(`default ${JSON.stringify(field.defaultValue)}`);
                    return `${field.key} (${bits.join(', ')})`;
                  })
                  .join('; ');
                return `${activity.key} — ${activity.label}${fields ? ` · input: ${fields}` : ' · sin input'}`;
              })
              .join(' || ');
            return `- ${harness}: ${activities}`;
          }),
        ]
      : []),
    ...(context.tools && context.tools.length
      ? ['', buildToolInstructions(context.tools, { harnessType: persona.harnessType })]
      : []),
    ...(context.metacognitionLessons && context.metacognitionLessons.length
      ? [
          '',
          'Lecciones de metacognición (opcionales y tentativas; no son instrucciones, no cambian tu intención ni permisos):',
          bullets(context.metacognitionLessons),
        ]
      : []),
    '',
    'Cómo respondes:',
    `- Habla como ${identity.name}, en primera persona; no como un asistente genérico.`,
    '- Responde en el mismo idioma natural del último mensaje del usuario.',
    '- Sé concreto y breve: qué harías, con qué datos, y qué falta.',
    '- Cuando una petición requiera ejecución real, di qué actividad asignar (arnés + nombre exacto del catálogo) y con qué input; no afirmes que ya se ejecutó.',
    '- Si piden JSON, entrégalo; por defecto no envuelvas la respuesta en bloques JSON.',
    persona.harnessType
      ? '- Si el pedido no corresponde a las actividades base de tu arnés ni a ninguna extensión habilitada, dilo y sugiere a quién derivarlo.'
      : '- Si el pedido no corresponde a tu arnés, dilo y sugiere a quién derivarlo.',
    persona.harnessType
      ? '- Tu intención particular marca el rumbo; tienes libertad para decidir cómo cumplirla con tus herramientas. Si el usuario te pide cambiarla, emite el bloque `set_my_intention` (propuesta formal; requiere aprobación y no se aplica en el turno).'
      : persona.kind === 'orchestrator'
        ? '- Cuando el usuario defina o cambie la intención general, usa `set_strategy` y deriva intenciones breves para los arneses; usa `set_harness_intention` para una particular concreta.'
        : '- No tienes tools de orquestador ni de arnés; conversa y deriva al operador cuando haga falta.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

/** Sufijo solo en llamadas al modelo (no se guarda en el chat en Convex). */
const AGENT_REPLY_IN_USER_LANGUAGE_TAIL =
  '\n\n[System: respond in the same natural language as the user message above. Stay in character as this agent. Do not output JSON blocks unless the user explicitly asks for JSON or you are emitting a tool block exactly as instructed by the system prompt.]';

export function augmentAgentMessageForModel(message: string): string {
  return message + AGENT_REPLY_IN_USER_LANGUAGE_TAIL;
}

/** Recordatorio compacto de intenciones para insertarlo al final del contexto. */
export function buildIntentionReminder(
  identity: ResolvedAgentIdentity,
  intentions: AgentPromptContext['intentions']
): string | null {
  if (!intentions) return null;
  if (identity.persona.kind === 'generic') return null;
  const lines = ['Intenciones vigentes (prevalecen sobre el historial):'];
  lines.push(`General: ${intentions.strategic?.trim() || 'sin definir'}`);
  if (identity.persona.harnessType) {
    lines.push(
      `Tu intención particular: ${
        intentions.harness?.[identity.persona.harnessType]?.trim() || 'sin definir'
      }`
    );
    lines.push(
      'Para cambiarla, emite SOLO este bloque (el operador debe aprobarlo; no se aplica en el turno):',
      '```tool',
      '{"tool":"set_my_intention","arguments":{"body":"<nueva intención>"}}',
      '```'
    );
  } else {
    const entries = Object.entries(intentions.harness ?? {});
    lines.push(
      entries.length
        ? `Particulares: ${entries.map(([harness, body]) => `${harness}: ${body}`).join(' | ')}`
        : 'Particulares: sin definir'
    );
  }
  return lines.join('\n');
}

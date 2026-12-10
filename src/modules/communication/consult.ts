/**
 * Consulta interna síncrona (I05).
 *
 * El destinatario recibe:
 *   - su propia persona, contrato (I04), intención y Company Blueprint (I03);
 *   - su propia memoria resumida y su ventana reciente (I02);
 *   - una cápsula explícita del remitente (pregunta + referencias), nunca todo
 *     el historial privado del remitente.
 *
 * La consulta es un turno único, SIN herramientas y SIN recursión. No ejecuta
 * acciones externas ni crea actividades.
 */
import { buildAgentSystemPrompt } from '@/src/modules/agents/buildAgentSystemPrompt';
import { resolveAgentIdentity } from '@/src/modules/agents/agentPersonas';
import { getHarnessContract, isHarnessKey } from '@/convex/lib/harnessContracts';
import type { HarnessContract } from '@/convex/lib/harnessContracts';
import {
  getChatMemory,
  getOrCreateAgentChat,
  getSessionIntentions,
  listOrchestrationAgents,
  listRecentMessages,
  sendAgentMessage,
} from '@/src/lib/convexServer';
import { getWorkspaceBlueprint } from '@/src/lib/blueprintServer';
import { readMemoryConfig } from '@/src/modules/memory/config';
import { estimateTokens, selectRecentMessages } from '@/src/modules/memory/context';
import { callOpenAICompatible } from '@/src/lib/inference';
import type { InferenceConfig } from '@/src/lib/inference';
import {
  appendCommunicationEvent,
  createAgentMessage,
  listAgentMessages,
  updateAgentMessageStatus,
} from '@/src/lib/communicationServer';
import type { AgentMessageRow } from '@/src/lib/communicationServer';

const CONSULT_CONTEXT_MAX_TOKENS = 3_000;
const CONSULT_REPLY_MAX_TOKENS = 1_500;
const CONSULT_TIMEOUT_MS = 45_000;
const CONSULT_MIN_RECENT_TOKENS = 600;
const SENDER_SUMMARY_MAX_TOKENS = 400;

export type ConsultContextRefs = {
  blueprintKeys?: string[];
  activityIds?: string[];
  runIds?: string[];
  includeSenderSummary?: boolean;
  constraints?: string[];
};

export type ConsultAgentInput = {
  sessionId: string;
  organizationId: string;
  fromAgentKey: string;
  toAgentKey: string;
  question: string;
  contextRefs?: ConsultContextRefs;
  threadId?: string;
  correlationId?: string;
};

export type ConsultAgentResult =
  | {
      ok: true;
      reply: string;
      message: AgentMessageRow;
      replyMessage: AgentMessageRow;
      threadId: string;
      correlationId: string;
      durationMs: number;
      tokens: number;
    }
  | { ok: false; error: string; message?: AgentMessageRow };

function resolveInference(): { ok: true; config: InferenceConfig } | { ok: false; missing: string[] } {
  // Venice/DeepSeek es la ruta efectiva de Auto y de las consultas internas.
  const veniceKey = process.env.VENICE_INFERENCE_KEY?.trim();
  if (veniceKey) {
    return {
      ok: true,
      config: {
        baseUrl: process.env.VENICE_INFERENCE_URL?.trim() || 'https://api.venice.ai/api/v1',
        apiKey: veniceKey,
        model: process.env.VENICE_MODEL?.trim() || 'deepseek-v4-1-flash-1017',
      },
    };
  }
  return { ok: false, missing: ['VENICE_INFERENCE_KEY'] };
}

function isExternalAgent(agent: any): boolean {
  const meta = agent?.meta && typeof agent.meta === 'object' ? agent.meta : {};
  return Boolean(meta.external && (meta.external.connected !== undefined || meta.external.seatRef));
}

function contractBlock(contract: HarnessContract): string {
  return [
    `Tu contrato (${contract.label}, v${contract.version}):`,
    `- Responsabilidad: ${contract.mission}`,
    `- Especialización: ${contract.specialization}`,
    `- No es tu responsabilidad: ${contract.notResponsible.join(' | ')}`,
    `- Restricciones: ${contract.constraints.join(' | ')}`,
  ].join('\n');
}

function blueprintBlock(
  blueprint: Awaited<ReturnType<typeof getWorkspaceBlueprint>>['blueprint'],
  keys: string[] | undefined
): string {
  const sections = blueprint.sections.filter((section) => {
    if (!keys?.length) return false;
    return keys.includes(section.key);
  });
  const selected = sections.length ? sections : blueprint.sections.filter((section) => section.status !== 'unknown').slice(0, 6);
  if (!selected.length) return 'Company Blueprint: sin información relevante todavía.';
  return [
    'Company Blueprint relevante (estado real):',
    ...selected.map(
      (section) =>
        `- ${section.key} [${section.status}]: ${section.values.slice(0, 4).join(' · ') || '—'}`
    ),
  ].join('\n');
}

function contextRefsBlock(refs: ConsultContextRefs | undefined): string {
  if (!refs) return '';
  const lines: string[] = [];
  if (refs.activityIds?.length) lines.push(`- Actividades referenciadas: ${refs.activityIds.slice(0, 6).join(', ')}`);
  if (refs.runIds?.length) lines.push(`- Runs referenciados: ${refs.runIds.slice(0, 6).join(', ')}`);
  if (refs.constraints?.length) lines.push(`- Restricciones del remitente: ${refs.constraints.slice(0, 6).join(' | ')}`);
  return lines.join('\n');
}

function sanitizeReply(raw: string): string {
  return String(raw ?? '')
    .replace(/```tool[ \t]*\r?\n[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 4_000);
}

export async function consultAgent(input: ConsultAgentInput): Promise<ConsultAgentResult> {
  const question = input.question.trim();
  if (!question) return { ok: false, error: 'La consulta está vacía.' };
  if (question.length > 2_000) return { ok: false, error: 'La consulta supera 2.000 caracteres.' };
  const fromAgentKey = input.fromAgentKey.trim().toLowerCase();
  const toAgentKey = input.toAgentKey.trim().toLowerCase();
  if (fromAgentKey === toAgentKey) return { ok: false, error: 'No puedes consultarte a ti mismo.' };
  const agents = (await listOrchestrationAgents({ sessionId: input.sessionId })) as any[];
  const sender = agents.find((agent) => agent.agentKey === fromAgentKey);
  const recipient = agents.find((agent) => agent.agentKey === toAgentKey);
  if (!sender) return { ok: false, error: 'El remitente no está en la sesión.' };
  if (!recipient) return { ok: false, error: 'El destinatario no está en la sesión.' };
  if (isExternalAgent(recipient)) {
    return { ok: false, error: 'Los agentes externos todavía no participan en la consulta interna.' };
  }

  if (input.threadId) {
    const existing = await listAgentMessages({
      sessionId: input.sessionId,
      direction: 'thread',
      threadId: input.threadId,
      limit: 50,
    }).catch(() => []);
    if (existing.some((message) => message.depth >= 2)) {
      return { ok: false, error: 'El hilo alcanzó la profundidad máxima; evita respuestas recursivas.' };
    }
  }

  const questionMessage = await createAgentMessage({
    sessionId: input.sessionId,
    organizationId: input.organizationId,
    fromKind: 'agent',
    fromAgentKey: fromAgentKey,
    toAgentKey: toAgentKey,
    purpose: 'consult',
    subject: `Consulta a ${recipient.name ?? toAgentKey}`,
    body: question,
    contextRefs: input.contextRefs ?? {},
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.correlationId ? { correlationId: input.correlationId } : {}),
    requiresReply: true,
  });

  await appendCommunicationEvent({
    sessionId: input.sessionId,
    type: 'agent.message.consult.requested',
    payload: {
      messageId: questionMessage._id,
      threadId: questionMessage.threadId,
      from: fromAgentKey,
      to: toAgentKey,
      purpose: 'consult',
    },
  }).catch(() => {});

  try {
    const memoryConfig = readMemoryConfig();
    const [intentions, blueprintResponse, recipientChat] = await Promise.all([
      getSessionIntentions({ sessionId: input.sessionId }).catch(() => null),
      getWorkspaceBlueprint({ organizationId: input.organizationId, sessionId: input.sessionId }),
      getOrCreateAgentChat({ sessionId: input.sessionId, agentKey: toAgentKey }),
    ]);

    const identity = resolveAgentIdentity(
      {
        agentKey: recipient.agentKey,
        name: recipient.name,
        role: recipient.role,
        meta: recipient.meta,
      },
      { orchestratorAgentKey: null }
    );
    const contract = isHarnessKey(toAgentKey) ? getHarnessContract(toAgentKey) : null;

    const systemPrompt = [
      buildAgentSystemPrompt(identity, {
        sessionId: input.sessionId,
        tools: [],
        intentions,
        companyBlueprint: blueprintResponse.blueprint,
        blueprintMaxTokens: memoryConfig.blueprintMaxTokens,
      }),
      contract ? contractBlock(contract) : '',
      'Esta es una CONSULTA INTERNA de otro agente, no del usuario final. Responde con tu perspectiva y tu conocimiento actual.',
      'No tienes herramientas en este turno: no consultes a otros, no delegues, no ejecutes acciones y no propongas actividades como si ya estuvieran hechas.',
      'Sé concreto y breve; distingue lo confirmado de lo hipotético; si falta un dato, dilo.',
    ]
      .filter(Boolean)
      .join('\n\n');

    const recipientRecent = await listRecentMessages({
      chatId: recipientChat.chatId,
      limit: memoryConfig.recentMessageLimit,
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      agentKey: toAgentKey,
    }).catch(() => []);

    let senderSummary = '';
    if (input.contextRefs?.includeSenderSummary) {
      try {
        const senderChat = await getOrCreateAgentChat({
          sessionId: input.sessionId,
          agentKey: fromAgentKey,
        });
        const senderMemory = senderChat.summary?.trim()
          ? senderChat.summary.trim()
          : (await getChatMemory({
              chatId: senderChat.chatId,
              organizationId: input.organizationId,
              sessionId: input.sessionId,
              agentKey: fromAgentKey,
            })).summary ?? '';
        if (senderMemory) {
          senderSummary = senderMemory.slice(0, SENDER_SUMMARY_MAX_TOKENS * 4);
        }
      } catch {
        senderSummary = '';
      }
    }

    const capsule = [
      `[Consulta interna de ${sender.name ?? fromAgentKey} (@${fromAgentKey})]`,
      `Pregunta: ${question}`,
      '',
      blueprintBlock(blueprintResponse.blueprint, input.contextRefs?.blueprintKeys),
      contextRefsBlock(input.contextRefs),
      senderSummary ? `Resumen relevante del remitente (no es tu historial):\n${senderSummary}` : '',
      '',
      'Responde como si te preguntara un colega del mismo equipo. No repitas su pregunta; entrega tu análisis y qué información falta.',
    ]
      .filter(Boolean)
      .join('\n');

    const contextBudgetTokens = CONSULT_CONTEXT_MAX_TOKENS - estimateTokens(systemPrompt) - estimateTokens(capsule);
    const boundedRecent = selectRecentMessages(
      recipientRecent,
      Math.max(CONSULT_MIN_RECENT_TOKENS, contextBudgetTokens),
      {
        maxMessageTokens: memoryConfig.messageMaxTokens,
        minKeep: 2,
      }
    );
    const messages = [
      { role: 'system' as const, content: systemPrompt },
      ...(recipientChat.summary ? [{ role: 'system' as const, content: `Tu memoria acumulativa:\n${recipientChat.summary}` }] : []),
      ...boundedRecent.selected.map((message) => ({
        role: message.authorType === 'agent' ? ('assistant' as const) : ('user' as const),
        content: message.content,
      })),
      { role: 'user' as const, content: capsule },
    ];

    const inference = resolveInference();
    if (!inference.ok) {
      await updateAgentMessageStatus({
        messageId: questionMessage._id,
        status: 'blocked',
        actor: `agent:${fromAgentKey}`,
        metadata: { error: `Falta configuración: ${inference.missing.join(', ')}` },
      }).catch(() => {});
      return { ok: false, error: `Falta configuración de inferencia: ${inference.missing.join(', ')}.` };
    }

    const started = Date.now();
    const completion = await callOpenAICompatible({
      config: inference.config,
      messages,
      temperature: 0.35,
      maxTokens: CONSULT_REPLY_MAX_TOKENS,
      timeoutMs: CONSULT_TIMEOUT_MS,
    });
    const durationMs = Date.now() - started;

    if (!completion.ok) {
      await updateAgentMessageStatus({
        messageId: questionMessage._id,
        status: 'blocked',
        actor: `agent:${fromAgentKey}`,
        metadata: { error: completion.message },
      }).catch(() => {});
      return { ok: false, error: completion.message };
    }

    const reply = sanitizeReply(completion.text);
    if (!reply) {
      await updateAgentMessageStatus({
        messageId: questionMessage._id,
        status: 'blocked',
        actor: `agent:${fromAgentKey}`,
        metadata: { error: 'Respuesta vacía' },
      }).catch(() => {});
      return { ok: false, error: 'El agente consultado devolvió una respuesta vacía.' };
    }

    const replyMessage = await createAgentMessage({
      sessionId: input.sessionId,
      organizationId: input.organizationId,
      fromKind: 'agent',
      fromAgentKey: toAgentKey,
      toAgentKey: fromAgentKey,
      purpose: 'reply',
      subject: `Respuesta de ${recipient.name ?? toAgentKey}`,
      body: reply,
      parentMessageId: questionMessage._id,
      threadId: questionMessage.threadId,
      correlationId: questionMessage.correlationId,
      metadata: { durationMs, tokens: estimateTokens(reply) },
    });

    await updateAgentMessageStatus({
      messageId: replyMessage._id,
      status: 'delivered',
      actor: `agent:${toAgentKey}`,
    }).catch(() => {});

    await updateAgentMessageStatus({
      messageId: questionMessage._id,
      status: 'answered',
      actor: `agent:${toAgentKey}`,
      metadata: { replyMessageId: replyMessage._id, durationMs },
    }).catch(() => {});

    await appendCommunicationEvent({
      sessionId: input.sessionId,
      type: 'agent.message.consult.replied',
      payload: {
        messageId: questionMessage._id,
        replyMessageId: replyMessage._id,
        threadId: questionMessage.threadId,
        from: toAgentKey,
        to: fromAgentKey,
        purpose: 'reply',
        durationMs,
      },
    }).catch(() => {});

    // Traza visible en el chat del remitente y disponible para su memoria.
    try {
      const senderChat = await getOrCreateAgentChat({
        sessionId: input.sessionId,
        agentKey: fromAgentKey,
      });
      const trace = [
        `[Comunicación interna · consulta a @${recipient.name ?? toAgentKey}]`,
        `Pregunta: ${question.slice(0, 500)}`,
        `Respuesta de @${recipient.name ?? toAgentKey}: ${reply.slice(0, 1_500)}`,
      ].join('\n');
      await sendAgentMessage({
        chatId: senderChat.chatId,
        content: trace,
        authorId: fromAgentKey,
        meta: {
          internalCommunication: {
            threadId: questionMessage.threadId,
            messageId: questionMessage._id,
            replyMessageId: replyMessage._id,
            toAgentKey: toAgentKey,
            purpose: 'consult',
            status: 'answered',
            correlationId: questionMessage.correlationId,
          },
        },
      });
    } catch {
      // La traza no debe romper la consulta ya respondida.
    }

    return {
      ok: true,
      reply,
      message: questionMessage,
      replyMessage,
      threadId: questionMessage.threadId,
      correlationId: questionMessage.correlationId,
      durationMs,
      tokens: estimateTokens(reply),
    };
  } catch (error) {
    await updateAgentMessageStatus({
      messageId: questionMessage._id,
      status: 'blocked',
      actor: `agent:${fromAgentKey}`,
      metadata: { error: error instanceof Error ? error.message : 'Error en la consulta' },
    }).catch(() => {});
    return { ok: false, error: error instanceof Error ? error.message : 'Error en la consulta.' };
  }
}

/**
 * Server-only: comunicación interna (I05).
 *
 * Store-and-forward; no hay worker ni polling. La ejecución sigue en
 * `harnessActivities`.
 */
import { ConvexHttpClient } from 'convex/browser';
import { getOrCreateAgentChat, sendAgentMessage } from '@/src/lib/convexServer';

const CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL || '';
const SERVER_SECRET = process.env.CONVEX_SERVER_SECRET || '';

function client(): ConvexHttpClient {
  if (!CONVEX_URL) throw new Error('Missing CONVEX URL.');
  if (!SERVER_SECRET) throw new Error('Missing CONVEX_SERVER_SECRET.');
  return new ConvexHttpClient(CONVEX_URL);
}

export type CommunicationPurpose =
  | 'mention'
  | 'consult'
  | 'share'
  | 'collaboration'
  | 'delegation_request'
  | 'reply'
  | 'result';

export type CommunicationStatus =
  | 'sent'
  | 'delivered'
  | 'acknowledged'
  | 'answered'
  | 'declined'
  | 'expired'
  | 'blocked';

export type AgentMessageRow = {
  _id: string;
  threadId: string;
  parentMessageId: string | null;
  correlationId: string;
  fromKind: 'human' | 'agent';
  fromAgentKey: string | null;
  fromAddress: string | null;
  toAgentKey: string;
  purpose: CommunicationPurpose;
  subject: string | null;
  body: string;
  contextRefs: unknown;
  status: CommunicationStatus;
  depth: number;
  requiresReply: boolean;
  sourceMessageId: string | null;
  metadata: unknown;
  createdAt: string;
  updatedAt: string;
};

export async function createAgentMessage(args: {
  sessionId: string;
  organizationId?: string;
  fromKind: 'human' | 'agent';
  fromAgentKey?: string;
  fromAddress?: string;
  toAgentKey: string;
  purpose: CommunicationPurpose;
  subject?: string;
  body: string;
  contextRefs?: unknown;
  threadId?: string;
  parentMessageId?: string;
  correlationId?: string;
  sourceMessageId?: string;
  requiresReply?: boolean;
  metadata?: unknown;
}): Promise<AgentMessageRow> {
  return await (client() as any).mutation('agentMessages:createAgentMessageServer', {
    serverSecret: SERVER_SECRET,
    sessionId: args.sessionId,
    ...(args.organizationId ? { organizationId: args.organizationId } : {}),
    fromKind: args.fromKind,
    ...(args.fromAgentKey ? { fromAgentKey: args.fromAgentKey } : {}),
    ...(args.fromAddress ? { fromAddress: args.fromAddress } : {}),
    toAgentKey: args.toAgentKey.trim().toLowerCase(),
    purpose: args.purpose,
    ...(args.subject ? { subject: args.subject } : {}),
    body: args.body,
    ...(args.contextRefs !== undefined ? { contextRefs: args.contextRefs } : {}),
    ...(args.threadId ? { threadId: args.threadId } : {}),
    ...(args.parentMessageId ? { parentMessageId: args.parentMessageId } : {}),
    ...(args.correlationId ? { correlationId: args.correlationId } : {}),
    ...(args.sourceMessageId ? { sourceMessageId: args.sourceMessageId } : {}),
    ...(args.requiresReply !== undefined ? { requiresReply: args.requiresReply } : {}),
    ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
  });
}

export async function updateAgentMessageStatus(args: {
  messageId: string;
  status: CommunicationStatus;
  actor: string;
  metadata?: unknown;
}): Promise<AgentMessageRow> {
  return await (client() as any).mutation('agentMessages:updateAgentMessageStatusServer', {
    serverSecret: SERVER_SECRET,
    messageId: args.messageId,
    status: args.status,
    actor: args.actor,
    ...(args.metadata !== undefined ? { metadata: args.metadata } : {}),
  });
}

export async function listAgentMessages(args: {
  sessionId: string;
  direction: 'inbox' | 'sent' | 'thread' | 'session';
  agentKey?: string;
  threadId?: string;
  limit?: number;
  status?: CommunicationStatus;
}): Promise<AgentMessageRow[]> {
  return await (client() as any).query('agentMessages:listAgentMessagesServer', {
    serverSecret: SERVER_SECRET,
    sessionId: args.sessionId,
    direction: args.direction,
    ...(args.agentKey ? { agentKey: args.agentKey.trim().toLowerCase() } : {}),
    ...(args.threadId ? { threadId: args.threadId } : {}),
    ...(args.limit ? { limit: args.limit } : {}),
    ...(args.status ? { status: args.status } : {}),
  });
}

export async function listAgentMessageEvents(args: {
  sessionId: string;
  limit?: number;
}): Promise<Array<{ _id: string; messageId: string; type: string; actor: string; payload: unknown; createdAt: string }>> {
  return await (client() as any).query('agentMessages:listAgentMessageEventsServer', {
    serverSecret: SERVER_SECRET,
    sessionId: args.sessionId,
    ...(args.limit ? { limit: args.limit } : {}),
  });
}

/** Traza visible en el chat del remitente (no altera el hilo del destinatario). */
export async function recordCommunicationTrace(args: {
  sessionId: string;
  agentKey: string;
  content: string;
  meta: Record<string, unknown>;
}): Promise<void> {
  try {
    const chat = await getOrCreateAgentChat({ sessionId: args.sessionId, agentKey: args.agentKey });
    await sendAgentMessage({
      chatId: chat.chatId,
      content: args.content,
      authorId: args.agentKey,
      meta: { internalCommunication: args.meta },
    });
  } catch {
    // La traza no debe romper la comunicación ya persistida.
  }
}

/** Evento de sesión visible en la timeline (Runs/Office). */
export async function appendCommunicationEvent(args: {
  sessionId: string;
  type: string;
  payload?: unknown;
}): Promise<void> {
  await (client() as any).mutation('serverOrchestration:appendSessionEventServer', {
    serverSecret: SERVER_SECRET,
    sessionId: args.sessionId,
    type: args.type,
    ...(args.payload !== undefined ? { payload: args.payload } : {}),
  });
}

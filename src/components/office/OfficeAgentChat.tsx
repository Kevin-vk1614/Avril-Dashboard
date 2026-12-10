'use client';

/**
 * Chat 1:1 con un agente del Agent Office (F05.2 · Chat Experience).
 *
 * Contratos intactos: `/api/orchestration/agent-chat` para el historial,
 * `/api/chat/respond` para enviar, confirmar o cancelar propuestas.
 *
 * UI: compositor con textarea autoajustable (2–10 líneas), scroll pegado al
 * fondo con botón de regreso, borradores aislados por workspace/sesión/agente,
 * copia de mensajes y bloques de código, y estados explícitos.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { ArrowDown, AtSign, Check, Copy, FileText, Image as ImageIcon, Mic, Paperclip, Send, Smile, Square, X } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { GeneratedBlocks } from '@/components/generative/generated-blocks';
import { genUiToPlainText } from '@/src/modules/generativeUi/copyText';
import { GenUiActionsProvider } from '@/components/generative/actions-context';
import { buildTeamContinuationMessage } from '@/src/lib/activateNativeAgents';
import { cn } from '@/lib/utils';
import { shouldApplyChatResponse } from '@/src/lib/chatTurnIsolation';
import { displayAgentKeyName, displayAgentName, displayAgentRole } from '@/src/lib/agentDisplay';
import type { GenUiDocument } from '@/src/modules/generativeUi/schema';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import remarkBreaks from 'remark-breaks';

type AgentOption = {
  agentKey: string;
  name: string;
  role?: string;
  status: string;
};

type TurnMetaLite = {
  confidence: 'high' | 'medium' | 'low';
  sources: string[];
  tools: Array<{ tool: string; ok: boolean; error?: string }>;
  unknowns: string[];
  generatedAt: string;
  /** Generative UI (v1): documento validado que renderiza el catálogo. */
  genui?: GenUiDocument | null;
  genuiSummary?: { blocks?: number } | null;
  internalCommunication?: {
    threadId?: string;
    messageId?: string;
    replyMessageId?: string;
    toAgentKey?: string;
    purpose?: string;
    status?: string;
  };
};

type ServerMessage = {
  _id: string;
  authorType: 'human' | 'agent' | string;
  authorId: string;
  content: string;
  meta?: TurnMetaLite | null;
  mentions?: Array<{ agentKey: string; name: string }> | null;
  createdAt: string;
};

type PendingMessage = { content: string; at: number };

type ToolProposal = {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  summary: string;
  expiresAt?: number;
};

type ServerProposal = {
  _id: string;
  tool: string;
  args: unknown;
  summary: string;
  status: string;
  createdAt: string;
  expiresAt: number;
};

type ServerToolCall = {
  _id: string;
  tool: string;
  ok: boolean;
  error: string | null;
  runId: string | null;
  activityId: string | null;
  createdAt: string;
};

type ModelChoice = 'auto' | 'openai' | 'venice' | 'codex' | 'opus' | 'mock';

/**
 * El hilo es append-only: si el último mensaje no cambió, conservamos el array
 * y evitamos re-renders (y saltos de scroll) en cada poll de 4 s.
 */
function sameMessageRows(current: ServerMessage[], rows: ServerMessage[]): boolean {
  if (current === rows) return true;
  if (current.length !== rows.length) return false;
  if (current.length === 0) return true;
  const lastCurrent = current[current.length - 1];
  const lastNext = rows[rows.length - 1];
  return (
    lastCurrent._id === lastNext._id &&
    lastCurrent.content === lastNext.content &&
    lastCurrent.createdAt === lastNext.createdAt
  );
}

function sameToolCallRows(current: ServerToolCall[], rows: ServerToolCall[]): boolean {
  if (current === rows) return true;
  if (current.length !== rows.length) return false;
  if (current.length === 0) return true;
  return current[current.length - 1]._id === rows[rows.length - 1]._id;
}

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const POLL_MS = 4000;
const MODEL_STORAGE_KEY = 'avril-dashboard:agent-model';
const DRAFT_PREFIX = 'avril-dashboard:chat-draft:v1';

function draftKey(scope: string, agentKey: string) {
  return `${DRAFT_PREFIX}:${scope}:${agentKey}`;
}

function readDraft(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeDraft(key: string, text: string) {
  if (typeof window === 'undefined') return;
  try {
    if (text.trim()) window.localStorage.setItem(key, text);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore quota
  }
}

/** Extrae el texto plano de un bloque de código para poder copiarlo. */
function textOf(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node && typeof node === 'object' && 'props' in node) {
    return textOf((node as { props?: { children?: React.ReactNode } }).props?.children);
  }
  return '';
}

function CopyButton({ text, label = 'Copiar', inverted = false }: { text: string; label?: string; inverted?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(text).then(() => {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        });
      }}
      aria-label={copied ? 'Copiado' : label}
      className={cn(
        'inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors',
        inverted
          ? 'border-black/15 bg-black/5 text-[#0b0f14]/70 hover:text-[#0b0f14]'
          : 'border-white/15 bg-white/5 text-zinc-300 hover:text-white'
      )}
    >
      {copied ? <Check size={10} aria-hidden /> : <Copy size={10} aria-hidden />}
      {copied ? 'Copiado' : label}
    </button>
  );
}

function CodeBlock({ children, inverted = false }: { children: React.ReactNode; inverted?: boolean }) {
  const code = textOf(children);
  return (
    <div className="group relative my-2">
      <div className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <CopyButton text={code} />
      </div>
      <pre
        className={cn(
          'overflow-x-auto rounded-lg border p-3 text-[12px] leading-relaxed',
          inverted ? 'border-black/15 bg-black/5 text-[#0b0f14]' : 'border-white/10 bg-black/50'
        )}
      >
        {children}
      </pre>
    </div>
  );
}

function MarkdownBody({ content, inverted = false }: { content: string; inverted?: boolean }) {
  return (
    <div
      className={cn(
        'chat-markdown min-w-0 break-words text-sm leading-relaxed',
        inverted && 'text-[#0b0f14]'
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[rehypeSanitize]}
        components={{
          a: (props) => (
            <a
              {...props}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'underline underline-offset-2 hover:opacity-80',
                inverted ? 'text-[#0a5b66]' : 'text-brand'
              )}
            />
          ),
          table: (props) => (
            <div className={cn('my-2 overflow-x-auto rounded-lg border', inverted ? 'border-black/15' : 'border-white/10')}>
              <table {...props} className="w-full border-collapse text-xs" />
            </div>
          ),
          pre: ({ children }) => <CodeBlock inverted={inverted}>{children}</CodeBlock>,
          code: ({ children, className, ...rest }) => (
            <code
              {...rest}
              className={cn(
                'break-words rounded px-1 py-0.5 font-mono text-[12px]',
                inverted ? 'bg-black/10 text-[#0b0f14]' : 'bg-white/10 text-foreground',
                className
              )}
            >
              {children}
            </code>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

/** Al entrar a un hilo (o cambiar de agente) se muestran los mensajes recientes. */
function JumpToLatest({ agentKey, ready }: { agentKey: string; ready: boolean }) {
  const { scrollToBottom } = useStickToBottomContext();
  useEffect(() => {
    if (!ready) return;
    // Varios intentos cortos: el alto final depende de fuentes y markdown.
    const timers = [120, 350, 750, 1200].map((delay) =>
      window.setTimeout(() => void scrollToBottom('instant'), delay)
    );
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [agentKey, ready, scrollToBottom]);
  return null;
}

function ScrollDownButton() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  if (isAtBottom) return null;
  return (
    <button
      type="button"
      onClick={() => void scrollToBottom('smooth')}
      aria-label="Ir al último mensaje"
      className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-white/15 bg-background/90 p-2 text-foreground shadow-lg backdrop-blur transition-colors hover:bg-surface motion-reduce:transition-none"
    >
      <ArrowDown size={14} aria-hidden />
    </button>
  );
}

export default function OfficeAgentChat({
  agents,
  sessionId,
  selectedAgentKey,
  onSelectAgent,
  draft,
  starterPrompt,
  onDraftConsumed,
  conversationContext,
  onConversationContextConsumed,
  draftScope = 'default',
}: {
  agents: AgentOption[];
  sessionId: string;
  selectedAgentKey: string | null;
  onSelectAgent: (key: string) => void;
  draft?: string | null;
  /** Prompt de onboarding que solo debe aparecer hasta el primer envío. */
  starterPrompt?: string | null;
  onDraftConsumed?: () => void;
  /** Contexto de una revisión: el siguiente envío va en modo conversacional. */
  conversationContext?: { activityId: string; agentKey?: string } | null;
  onConversationContextConsumed?: () => void;
  /** Aísla borradores por workspace (la página pasa `org:session`). */
  draftScope?: string;
}) {
  const [messages, setMessages] = useState<ServerMessage[]>([]);
  const [contextResetAt, setContextResetAt] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [chatId, setChatId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [model, setModel] = useState<ModelChoice>('auto');
  const [modelUsed, setModelUsed] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingMessage | null>(null);
  const [selectedMentions, setSelectedMentions] = useState<Array<{ agentKey: string; name: string }>>([]);
  const [proposal, setProposal] = useState<ToolProposal | null>(null);
  /** Ids de propuestas pendientes según el servidor; null = aún sin cargar. */
  const [pendingProposalIds, setPendingProposalIds] = useState<Set<string> | null>(null);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [toolNote, setToolNote] = useState<string | null>(null);
  const [toolCalls, setToolCalls] = useState<ServerToolCall[]>([]);
  const [selectorOpen, setSelectorOpen] = useState(false);
  type DraftAttachment = { id: string; name: string; size: number; kind: 'text' | 'image'; content?: string };
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [composerNotice, setComposerNotice] = useState('');
  const [listening, setListening] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [mentionOpen, setMentionOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const sendingRef = useRef(false);
  /** S2 — invalida respuestas de un turno que ya no pertenece al hilo visible. */
  const sendSeqRef = useRef(0);
  const threadKeyRef = useRef<string | null>(null);

  /**
   * Si el agente seleccionado desaparece un instante del poll de la sesión, NO
   * cambiamos de hilo ni desmontamos el chat: conservamos la key seleccionada
   * con una identidad de respaldo hasta que vuelva.
   */
  const selectedAgent = selectedAgentKey
    ? agents.find((agent) => agent.agentKey === selectedAgentKey) ?? null
    : null;
  const activeAgent =
    selectedAgent ??
    (selectedAgentKey
      ? { agentKey: selectedAgentKey, name: selectedAgentKey, role: undefined, status: 'idle' }
      : agents[0] ?? null);
  const activeAgentKey = activeAgent?.agentKey ?? null;
  const threadKey = sessionId && activeAgentKey ? `${sessionId}::${activeAgentKey}` : null;
  const activeAgentKeyRef = useRef<string | null>(activeAgentKey);
  const loadedThreadKeyRef = useRef<string | null>(null);
  /** Cambia al reiniciar el contexto para descartar loads que ya estaban en vuelo. */
  const contextEpochRef = useRef(0);
  const currentDraftKey = activeAgentKey ? draftKey(draftScope, activeAgentKey) : null;
  const rawStarterDraft = activeAgent?.role === 'orchestrator' ? starterPrompt ?? null : null;
  const [starterConsumed, setStarterConsumed] = useState(false);
  const starterDraft = starterConsumed ? null : rawStarterDraft;
  /** En pantallas táctiles Enter no envía: se usa el botón. */
  const coarsePointer = useRef(false);

  const authHeaders = useMemo<Record<string, string>>(() => {
    const headers: Record<string, string> = {};
    if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;
    return headers;
  }, []);

  const starterStorageKey = currentDraftKey ? `${currentDraftKey}:starter-consumed` : null;

  /**
   * La página padre pasa `onDraftConsumed` inline: guardamos la última versión
   * en un ref para que `consumeStarter` (y `load`) no cambien de identidad en
   * cada render del padre y el hilo no se reinicie en cada poll de sesión.
   */
  const onDraftConsumedRef = useRef(onDraftConsumed);
  useEffect(() => {
    onDraftConsumedRef.current = onDraftConsumed;
  }, [onDraftConsumed]);

  const consumeStarter = useCallback(() => {
    if (starterStorageKey) {
      try {
        window.localStorage.setItem(starterStorageKey, '1');
      } catch {
        // private mode
      }
    }
    if (rawStarterDraft) {
      setInput((current) => (current.trim() === rawStarterDraft.trim() ? '' : current));
      if (currentDraftKey) writeDraft(currentDraftKey, '');
    }
    setStarterConsumed(true);
    onDraftConsumedRef.current?.();
  }, [starterStorageKey, rawStarterDraft, currentDraftKey]);

  useEffect(() => {
    if (!starterStorageKey) {
      setStarterConsumed(false);
      return;
    }
    try {
      setStarterConsumed(window.localStorage.getItem(starterStorageKey) === '1');
    } catch {
      setStarterConsumed(false);
    }
  }, [starterStorageKey]);

  useEffect(() => {
    if (!starterConsumed || !rawStarterDraft) return;
    if (input.trim() !== rawStarterDraft.trim()) return;
    setInput('');
    if (currentDraftKey) writeDraft(currentDraftKey, '');
  }, [starterConsumed, rawStarterDraft, currentDraftKey, input]);

  useEffect(() => {
    coarsePointer.current =
      typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(MODEL_STORAGE_KEY);
      if (saved === 'auto' || saved === 'openai' || saved === 'venice' || saved === 'codex' || saved === 'opus' || saved === 'mock') {
        setModel(saved);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, model);
    } catch {
      // ignore
    }
  }, [model]);

  useEffect(() => {
    setSelectedMentions([]);
  }, [selectedAgentKey]);

  const load = useCallback(async (): Promise<ServerMessage[]> => {
    if (!sessionId || !activeAgentKey) {
      // No tocamos el historial: un hueco transitorio del poll de agentes no
      // debe borrar la conversación visible.
      return [];
    }
    const requestedAgentKey = activeAgentKey;
    const requestedEpoch = contextEpochRef.current;
    const query = new URLSearchParams({ sessionId, agentKey: activeAgentKey });
    try {
      const res = await fetch(`/api/orchestration/agent-chat?${query.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders,
      });
      const data = await res.json().catch(() => ({}));
      if (activeAgentKeyRef.current !== requestedAgentKey) return [];
      if (contextEpochRef.current !== requestedEpoch) return [];
      if (!res.ok || data?.ok === false) {
        if (res.status === 404) {
          // Si el hilo aún no existe, el cambio de hilo ya dejó messages=[].
          // Si es un 404 transitorio, conservamos el historial visible.
          setChatId(null);
          setPendingProposalIds(new Set());
          setError(null);
          return [];
        }
        setError(data?.error?.message ?? `No se pudo cargar la conversación (HTTP ${res.status}).`);
        return [];
      }
      setError(null);
      setChatId(typeof data.chatId === 'string' ? data.chatId : null);
      setContextResetAt(typeof data.contextResetAt === 'string' ? data.contextResetAt : null);
      const rows = Array.isArray(data.messages) ? (data.messages as ServerMessage[]) : [];
      setMessages((current) => {
        if (sameMessageRows(current, rows)) return current;
        // El poll puede devolver [] durante una escritura; no vaciamos la vista.
        if (rows.length === 0 && current.length > 0) return current;
        return rows;
      });
      if (rawStarterDraft && rows.some((message) => message.authorType === 'human')) {
        consumeStarter();
      }
      const nextToolCalls = Array.isArray(data.toolCalls) ? (data.toolCalls as ServerToolCall[]) : [];
      setToolCalls((current) => (sameToolCallRows(current, nextToolCalls) ? current : nextToolCalls));
      const proposals = Array.isArray(data.proposals) ? (data.proposals as ServerProposal[]) : [];
      const nextPendingProposalIds = new Set(proposals.map((entry) => entry._id));
      setPendingProposalIds((current) => {
        if (
          current &&
          current.size === nextPendingProposalIds.size &&
          [...nextPendingProposalIds].every((id) => current.has(id))
        ) {
          return current;
        }
        return nextPendingProposalIds;
      });
      setProposal((current) =>
        current ??
        (proposals[0]
          ? {
              id: proposals[0]._id,
              tool: proposals[0].tool,
              arguments: (proposals[0].args ?? {}) as Record<string, unknown>,
              summary: proposals[0].summary,
              expiresAt: proposals[0].expiresAt,
            }
          : null)
      );
      return rows;
    } catch (err) {
      if (activeAgentKeyRef.current !== requestedAgentKey) return [];
      setError(err instanceof Error ? err.message : 'No se pudo cargar la conversación.');
      return [];
    }
  }, [sessionId, activeAgentKey, authHeaders, consumeStarter, rawStarterDraft]);

  /**
   * El intervalo de polling no debe depender de la identidad de `load`:
   * cualquier callback inestable del padre reiniciaría el hilo cada 4 s.
   */
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  useEffect(() => {
    activeAgentKeyRef.current = activeAgentKey;
  }, [activeAgentKey]);

  // Polling de fondo: un solo intervalo por sesión, independiente del hilo.
  useEffect(() => {
    if (!sessionId) return;
    const id = setInterval(() => {
      if (!activeAgentKeyRef.current) return;
      void loadRef.current();
    }, POLL_MS);
    return () => clearInterval(id);
  }, [sessionId]);

  // Solo un cambio REAL de hilo limpia el historial y enciende "Cargando".
  // Un `threadKey` null transitorio no borra nada; el mismo hilo se refresca
  // en segundo plano sin reiniciar loading ni desmontar los bloques.
  // S2 — al cambiar de agente/sesión se aborta el envío en vuelo y se invalida
  // su secuencia: una respuesta de A nunca se aplica al hilo B.
  useEffect(() => {
    if (threadKeyRef.current === threadKey) return;
    threadKeyRef.current = threadKey;
    sendSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    sendingRef.current = false;
    setSending(false);
  }, [threadKey]);

  useEffect(() => {
    if (!threadKey) return;

    if (loadedThreadKeyRef.current === threadKey) {
      void loadRef.current();
      return;
    }

    loadedThreadKeyRef.current = threadKey;
    setMessages([]);
    setChatId(null);
    setContextResetAt(null);
    setError(null);
    setPending(null);
    setToolNote(null);
    setToolCalls([]);
    setProposal(null);
    setPendingProposalIds(null);
    setBusyProposalId(null);
    setSelectorOpen(false);
    setLoading(true);
    void loadRef.current().finally(() => setLoading(false));
  }, [threadKey]);

  // Borrador: se lee al entrar y se guarda al escribir.
  useEffect(() => {
    if (!currentDraftKey) {
      setInput('');
      return;
    }
    const stored = readDraft(currentDraftKey);
    // Un borrador explícito de la página (p. ej. CTA de preparación) manda sobre el starter.
    setInput(draft?.trim() ? draft : stored ?? starterDraft ?? '');
    // Solo al cambiar de hilo: no pisar lo que el usuario escribe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDraftKey]);

  useEffect(() => {
    const next = draft ?? starterDraft;
    if (!next) return;
    setInput((current) => (current.trim() ? current : next));
  }, [draft, starterDraft]);

  useEffect(() => {
    if (!currentDraftKey) return;
    writeDraft(currentDraftKey, input);
  }, [input, currentDraftKey]);

  // El mensaje optimista desaparece cuando el servidor ya lo persistió.
  useEffect(() => {
    if (!pending) return;
    const persisted = messages.some((message) => {
      if (message.authorType !== 'human') return false;
      if (message.content.trim() !== pending.content) return false;
      const at = Date.parse(message.createdAt);
      return !Number.isFinite(at) || at >= pending.at - 5000;
    });
    if (persisted) setPending(null);
  }, [messages, pending]);

  /** Adjuntos: los de texto se incorporan al mensaje; las imágenes piden multimodal. */
  async function addFiles(files: FileList | File[]) {
    const list = Array.from(files);
    const accepted: DraftAttachment[] = [];
    let notice = '';
    for (const file of list) {
      if (file.size > 200_000) {
        notice = 'Cada archivo debe pesar menos de 200 KB.';
        continue;
      }
      if (file.type.startsWith('image/')) {
        accepted.push({ id: `att-${file.name}-${file.size}`, name: file.name, size: file.size, kind: 'image' });
        continue;
      }
      const textish = /(^text\/)|(json|xml|csv|markdown|x-yaml)/i.test(file.type) || /\.(txt|md|json|csv|ya?ml|log)$/i.test(file.name);
      if (!textish) {
        notice = 'Por ahora solo se adjuntan imágenes y archivos de texto.';
        continue;
      }
      const content = await file.text();
      accepted.push({ id: `att-${file.name}-${file.size}`, name: file.name, size: file.size, kind: 'text', content });
    }
    setAttachments((current) => [...current, ...accepted]);
    setComposerNotice(notice);
  }

  function insertAtCursor(text: string) {
    const el = inputRef.current;
    if (!el) {
      setInput((current) => current + text);
      return;
    }
    const start = el.selectionStart ?? input.length;
    const end = el.selectionEnd ?? input.length;
    const next = `${input.slice(0, start)}${text}${input.slice(end)}`;
    setInput(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + text.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function toggleVoice() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        onresult: (event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => never;
    };
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Recognition) {
      setComposerNotice('Tu navegador no permite dictado por voz.');
      return;
    }
    const recognition = new Recognition();
    recognition.lang = document.documentElement.lang || 'es-MX';
    recognition.interimResults = false;
    recognition.continuous = true;
    recognition.onresult = (event) => {
      let transcript = '';
      for (let index = 0; index < event.results.length; index += 1) {
        transcript += event.results[index][0].transcript;
      }
      if (transcript.trim()) insertAtCursor(transcript.trim() + ' ');
    };
    recognition.onerror = () => {
      setListening(false);
      setComposerNotice('No se pudo usar el micrófono.');
    };
    recognition.onend = () => setListening(false);
    recognitionRef.current = recognition;
    recognition.start();
    setListening(true);
  }

  const sendText = useCallback(
    async (text: string, mentions: Array<{ agentKey: string; name: string }> = []) => {
      const clean = text.trim();
      if (!clean || !activeAgent || !sessionId || sendingRef.current) return;
      const requestedThreadKey = threadKey;
      const requestId = ++sendSeqRef.current;
      const reviewContext =
        conversationContext &&
        (!conversationContext.agentKey || conversationContext.agentKey === activeAgent.agentKey)
          ? conversationContext
          : null;
      sendingRef.current = true;
      consumeStarter();
      const startedAt = Date.now();
      setInput('');
      setSelectedMentions([]);
      setSending(true);
      setError(null);
      setToolNote(null);
      setProposal(null);
      setPending({ content: clean, at: startedAt });
      setAttachments([]);
      setComposerNotice('');
      if (currentDraftKey) writeDraft(currentDraftKey, '');

      try {
        const controller = new AbortController();
        abortRef.current = controller;
        const res = await fetch('/api/chat/respond', {
          method: 'POST',
          credentials: 'include',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            sessionId,
            agentKey: activeAgent.agentKey,
            message: clean,
            model,
            ...(mentions.length ? { mentions } : {}),
            ...(reviewContext
              ? {
                  interactionMode: 'conversation',
                  reviewActivityId: reviewContext.activityId,
                }
              : {}),
          }),
        });
        abortRef.current = null;
        const data = await res.json().catch(() => ({}));
        // La respuesta pertenece al hilo que la pidió; si el operador cambió
        // de agente, se descarta y el poll del nuevo hilo manda.
        if (
          !shouldApplyChatResponse({
            requestedThreadKey,
            currentThreadKey: threadKeyRef.current,
            requestSeq: requestId,
            currentSeq: sendSeqRef.current,
          })
        ) {
          return;
        }

        if (!res.ok || data?.ok === false) {
          // ¿Se guardó el mensaje aunque fallara la respuesta? Evita reenviar y duplicar.
          const rows = await load();
          const persisted = rows.some(
            (message) =>
              message.authorType === 'human' &&
              message.content.trim() === clean &&
              Date.parse(message.createdAt) >= startedAt - 5000
          );
          if (persisted) {
            setError('El mensaje se guardó, pero la respuesta falló. Revisa el hilo antes de reenviar.');
          } else {
            setInput((current) => {
              if (current.trim()) return current;
              if (currentDraftKey) writeDraft(currentDraftKey, clean);
              return clean;
            });
            setError(
              res.status >= 500
                ? 'No se pudo confirmar el envío. Tu texto sigue aquí para reintentar.'
                : data?.error?.message ?? `No se pudo enviar (HTTP ${res.status}). Tu texto sigue aquí.`
            );
          }
          setPending(null);
          return;
        }

        if (typeof data.chatId === 'string') setChatId(data.chatId);
        if (typeof data.model === 'string') setModelUsed(data.model);
        if (reviewContext) onConversationContextConsumed?.();

        const rawProposal = data?.proposal;
        if (
          data?.requiresConfirmation === true &&
          rawProposal &&
          typeof rawProposal.id === 'string' &&
          typeof rawProposal.tool === 'string'
        ) {
          setProposal({
            id: rawProposal.id,
            tool: rawProposal.tool,
            arguments: (rawProposal.arguments ?? {}) as Record<string, unknown>,
            summary: typeof rawProposal.summary === 'string' ? rawProposal.summary : '',
            ...(typeof rawProposal.expiresAt === 'number' ? { expiresAt: rawProposal.expiresAt } : {}),
          });
        }

        const calls = Array.isArray(data?.toolCalls)
          ? (data.toolCalls as Array<{ tool?: string; ok?: boolean }>)
          : [];
        if (calls.length) {
          setToolNote(
            `Herramienta${calls.length > 1 ? 's' : ''}: ${calls
              .map((call) => `${call.tool ?? '?'}${call.ok === false ? ' (error)' : ''}`)
              .join(', ')}`
          );
        }
      } catch (caught) {
        // Un cambio de hilo ya invalidó este envío: no se pinta su error ni su
        // aviso en el hilo nuevo.
        if (sendSeqRef.current !== requestId) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') {
          // Dejamos de esperar: el agente puede seguir procesando en el servidor.
          setPending(null);
          setComposerNotice('Dejaste de esperar la respuesta. El agente puede continuar procesando.');
          return;
        }
        // Red caída: puede haberse persistido o no. Se comprueba antes de restaurar.
        const rows = await load().catch(() => [] as ServerMessage[]);
        const persisted = rows.some(
          (message) =>
            message.authorType === 'human' &&
            message.content.trim() === clean &&
            Date.parse(message.createdAt) >= startedAt - 5000
        );
        if (!persisted) {
          setInput((current) => {
            if (current.trim()) return current;
            if (currentDraftKey) writeDraft(currentDraftKey, clean);
            return clean;
          });
          setError('Error de conexión: el mensaje no se envió. Tu texto sigue aquí para reintentar.');
        } else {
          setError('El mensaje se guardó, pero la conexión falló antes de la respuesta.');
        }
        setPending(null);
      } finally {
        if (sendSeqRef.current === requestId) {
          sendingRef.current = false;
          setSending(false);
          void load();
          inputRef.current?.focus();
        }
      }
    },
    [
      activeAgent,
      sessionId,
      authHeaders,
      load,
      model,
      currentDraftKey,
      consumeStarter,
      conversationContext,
      onConversationContextConsumed,
      threadKey,
    ]
  );

  const clearChatContext = useCallback(async () => {
    if (!activeAgent || !sessionId) return;
    if (clearing) return;
    if (sending || sendingRef.current) {
      setError('Hay un turno en ejecución. Espera a que termine o detenlo antes de usar /clear.');
      return;
    }

    const targetAgentKey = activeAgent.agentKey;
    setClearing(true);
    setError(null);
    try {
      const res = await fetch('/api/orchestration/agent-chat/reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ sessionId, agentKey: targetAgentKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        setError(
          data?.error?.message ??
            'No se pudo reiniciar el contexto. Espera a que termine el turno actual.'
        );
        return;
      }
      if (activeAgentKeyRef.current !== targetAgentKey) return;

      // Cambia la época antes de limpiar: cualquier load anterior en vuelo
      // queda descartado y no puede reintroducir mensajes del hilo archivado.
      contextEpochRef.current += 1;
      setContextResetAt(typeof data.resetAt === 'string' ? data.resetAt : new Date().toISOString());
      setMessages([]);
      setPending(null);
      setProposal(null);
      setPendingProposalIds(new Set());
      setBusyProposalId(null);
      setToolCalls([]);
      setToolNote(null);
      setError(null);
      setComposerNotice('');
      setInput('');
      setSelectedMentions([]);
      setAttachments([]);
      if (currentDraftKey) writeDraft(currentDraftKey, '');
      consumeStarter();
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo reiniciar el contexto.');
    } finally {
      setClearing(false);
      inputRef.current?.focus();
    }
  }, [
    activeAgent,
    clearing,
    sending,
    sessionId,
    authHeaders,
    currentDraftKey,
    consumeStarter,
    load,
  ]);

  const restoreChatContext = useCallback(async () => {
    if (!activeAgent || !sessionId || restoring) return;
    if (sending || sendingRef.current) {
      setError('Hay un turno en ejecución. Espera a que termine o detenlo antes de recargar el contexto.');
      return;
    }

    const targetAgentKey = activeAgent.agentKey;
    setRestoring(true);
    setError(null);
    setComposerNotice('');
    try {
      const res = await fetch('/api/orchestration/agent-chat/reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ sessionId, agentKey: targetAgentKey, restore: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        setError(
          data?.error?.message ??
            'No se pudo recargar el contexto. Espera a que termine el turno actual.'
        );
        return;
      }
      if (activeAgentKeyRef.current !== targetAgentKey) return;

      contextEpochRef.current += 1;
      setContextResetAt(null);
      setMessages([]);
      setPending(null);
      setProposal(null);
      setPendingProposalIds(new Set());
      setBusyProposalId(null);
      setToolCalls([]);
      setToolNote(null);
      setError(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo recargar el contexto.');
    } finally {
      setRestoring(false);
      inputRef.current?.focus();
    }
  }, [activeAgent, restoring, sending, sessionId, authHeaders, load]);

  const sendMessage = useCallback(async () => {
    if (clearing) return;
    if (input.trim().toLowerCase() === '/clear') {
      await clearChatContext();
      return;
    }
    if (attachments.some((attachment) => attachment.kind === 'image')) {
      setComposerNotice('Las imágenes requieren soporte multimodal del proveedor; todavía no se envían.');
      return;
    }
    const textAttachments = attachments.filter((attachment) => attachment.kind === 'text' && attachment.content);
    const composed = [
      input.trim(),
      ...textAttachments.map((attachment) => `\n\n[Archivo: ${attachment.name}]\n${attachment.content}`),
    ]
      .join('')
      .trim();
    if (!composed) return;
    await sendText(composed, selectedMentions);
  }, [attachments, input, selectedMentions, sendText, clearing, clearChatContext]);

  /** Confirmación por id: la usan tanto el banner como las tarjetas del mensaje. */
  const confirmProposalById = useCallback(
    async (proposalId: string, overrides?: { budget?: number }) => {
      if (!proposalId || !activeAgent || !sessionId || sending) return;
      setSending(true);
      setBusyProposalId(proposalId);
      setError(null);
      try {
        const res = await fetch('/api/chat/respond', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            sessionId,
            agentKey: activeAgent.agentKey,
            confirmProposalId: proposalId,
            ...(overrides?.budget !== undefined ? { proposalBudgetTokens: overrides.budget } : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.ok === false) {
          setError(data?.error?.message ?? `No se pudo ejecutar la acción (HTTP ${res.status}).`);
          if (res.status === 404 || res.status === 409) {
            setProposal((current) => (current?.id === proposalId ? null : current));
            setPendingProposalIds((current) => {
              if (!current) return current;
              const next = new Set(current);
              next.delete(proposalId);
              return next;
            });
            void load();
          }
          return;
        }
        setProposal((current) => (current?.id === proposalId ? null : current));
        setPendingProposalIds((current) => {
          if (!current) return current;
          const next = new Set(current);
          next.delete(proposalId);
          return next;
        });
        setToolNote(
          data?.proposalStatus === 'failed'
            ? 'La acción falló; revisa el detalle en el hilo.'
            : 'Acción ejecutada. Revisa el resultado en el hilo.'
        );
        if (typeof data?.warning === 'string' && data.warning) setError(data.warning);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo ejecutar la acción.');
      } finally {
        setSending(false);
        setBusyProposalId(null);
        void load();
        inputRef.current?.focus();
      }
    },
    [activeAgent, sessionId, sending, authHeaders, load]
  );

  const cancelProposalById = useCallback(
    async (proposalId: string) => {
      if (!proposalId || !activeAgent || !sessionId || sending) return;
      setSending(true);
      setBusyProposalId(proposalId);
      setError(null);
      try {
        const res = await fetch('/api/chat/respond', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({ sessionId, agentKey: activeAgent.agentKey, cancelProposalId: proposalId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.ok === false) {
          setError(data?.error?.message ?? `No se pudo cancelar la propuesta (HTTP ${res.status}).`);
          return;
        }
        setProposal((current) => (current?.id === proposalId ? null : current));
        setPendingProposalIds((current) => {
          if (!current) return current;
          const next = new Set(current);
          next.delete(proposalId);
          return next;
        });
        setToolNote(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'No se pudo cancelar la propuesta.');
      } finally {
        setSending(false);
        setBusyProposalId(null);
        void load();
      }
    },
    [activeAgent, sessionId, sending, authHeaders, load]
  );

  const confirmProposal = useCallback(async () => {
    if (proposal) await confirmProposalById(proposal.id);
  }, [proposal, confirmProposalById]);

  const cancelProposal = useCallback(async () => {
    if (proposal) await cancelProposalById(proposal.id);
  }, [proposal, cancelProposalById]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return; // IME
    if (coarsePointer.current) return; // móvil: Enter = salto de línea
    event.preventDefault();
    void sendMessage();
  };

  const visibleMessages = useMemo(() => {
    if (!pending) return messages;
    const alreadyThere = messages.some(
      (message) =>
        message.authorType === 'human' &&
        message.content.trim() === pending.content &&
        Date.parse(message.createdAt) >= pending.at - 5000
    );
    if (alreadyThere) return messages;
    return [
      ...messages,
      {
        _id: 'pending-user',
        authorType: 'human',
        authorId: 'user',
        content: pending.content,
        createdAt: new Date(pending.at).toISOString(),
      } satisfies ServerMessage,
    ];
  }, [messages, pending]);

  /** Propuestas que ya se muestran como tarjeta dentro de un mensaje. */
  const blockProposalIds = useMemo(() => {
    const ids = new Set<string>();
    for (const message of messages) {
      const blocks = message.meta?.genui?.blocks;
      if (!Array.isArray(blocks)) continue;
      for (const block of blocks) {
        if (block?.type !== 'approval') continue;
        const proposalId = (block as { props?: { proposalId?: unknown } }).props?.proposalId;
        if (typeof proposalId === 'string') ids.add(proposalId);
      }
    }
    return ids;
  }, [messages]);

  if (!activeAgent) {
    return (
      <GlassPanel className="flex h-full min-h-[200px] items-center justify-center p-6">
        <p className="text-xs text-muted-foreground">No hay agentes en esta sesión todavía.</p>
      </GlassPanel>
    );
  }

  return (
    <GlassPanel className="flex h-full min-h-0 flex-col overflow-hidden">
      {/* Cabecera compacta: identidad + selector + modelo */}
      <div className="relative flex flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2">
        <button
          type="button"
          onClick={() => setSelectorOpen((value) => !value)}
          aria-expanded={selectorOpen}
          aria-haspopup="listbox"
          className="flex min-w-0 items-center gap-2 rounded-lg border border-border/60 bg-background/40 px-2.5 py-1.5 text-left transition-colors hover:border-brand/40"
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-active" aria-hidden />
          <span className="truncate font-heading text-sm text-foreground">{displayAgentName(activeAgent)}</span>
          <span className="truncate text-[11px] text-muted-foreground">{displayAgentRole(activeAgent)}</span>
          <span className="ml-1 shrink-0 rounded-full border border-neutral-line bg-neutral-soft px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-neutral-text">
            {activeAgent.status}
          </span>
        </button>

        <span className="text-[11px] text-muted-foreground">
          {visibleMessages.length} msg{visibleMessages.length === 1 ? '' : 's'}
        </span>

        <div className="ml-auto flex items-center gap-2">
          <span className="hidden text-[10px] text-muted-foreground sm:inline" title="Modelo realmente usado en la última respuesta">
            {modelUsed ?? 'Auto'}
          </span>
          <select
            value={model}
            onChange={(event) => setModel(event.target.value as ModelChoice)}
            title="Proveedor de inferencia"
            aria-label="Proveedor de inferencia"
            className="rounded-md border border-border/60 bg-background/40 px-1.5 py-1 text-[11px] text-foreground"
          >
            <option value="auto">Auto · DeepSeek</option>
            <option value="openai">OpenAI-compatible</option>
            <option value="venice">Venice</option>
            <option value="codex">Codex (bridge)</option>
            <option value="opus">Opus (bridge)</option>
            {process.env.NODE_ENV !== 'production' && <option value="mock">Mock (solo dev)</option>}
          </select>
        </div>

        {selectorOpen && (
          <div
            role="listbox"
            className="absolute left-3 top-full z-20 mt-1 max-h-64 w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl border border-border/70 bg-background/95 p-1 shadow-2xl backdrop-blur-xl"
          >
            {agents.map((agent) => (
              <button
                key={agent.agentKey}
                type="button"
                role="option"
                aria-selected={agent.agentKey === activeAgent.agentKey}
                onClick={() => {
                  onSelectAgent(agent.agentKey);
                  setSelectorOpen(false);
                }}
                className={cn(
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-surface/70',
                  agent.agentKey === activeAgent.agentKey && 'bg-brand/10'
                )}
              >
                <span className="truncate text-sm text-foreground">{displayAgentName(agent)}</span>
                <span className="ml-auto truncate text-[10px] text-muted-foreground">{displayAgentRole(agent)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {contextResetAt ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-mint-line bg-mint-soft px-3 py-1.5 text-[10px] text-mint-text">
          <span className="font-heading uppercase tracking-[0.12em]">Contexto reiniciado</span>
          <span className="text-muted-foreground">
            {new Date(contextResetAt).toLocaleString()}
          </span>
          <span className="text-muted-foreground">El trabajo de la sesión se conserva.</span>
          <button
            type="button"
            onClick={() => void restoreChatContext()}
            disabled={restoring || clearing || sending}
            title="Vuelve a cargar el contexto anterior al reinicio"
            className="ml-auto rounded-full border border-mint-line bg-background/30 px-2.5 py-1 font-heading text-[10px] text-mint-text transition-colors hover:bg-background/50 disabled:opacity-50"
          >
            {restoring ? 'Recargando…' : 'Recargar contexto'}
          </button>
        </div>
      ) : null}

      {clearing ? (
        <p className="border-b border-border/40 bg-background/20 px-3 py-1 text-[10px] text-muted-foreground">
          Reiniciando contexto…
        </p>
      ) : null}

      {error && (
        <p role="alert" className="border-b border-danger-line bg-danger-soft px-3 py-1.5 text-[11px] text-danger-text">
          {error}
        </p>
      )}
      {toolNote && (
        <p className="border-b border-border/40 bg-background/20 px-3 py-1 text-[10px] text-muted-foreground">{toolNote}</p>
      )}
      {toolCalls.some((call) => call.tool === 'save_company_blueprint' && call.ok) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-400/20 bg-emerald-400/10 px-3 py-1.5 text-[10px] text-emerald-200">
          <span>Company Blueprint actualizado. Revísalo y edítalo antes de continuar.</span>
          <a href="/blueprint" className="rounded-full border border-emerald-400/40 px-2 py-0.5 text-emerald-100 hover:bg-emerald-400/10">
            Revisar tarjeta
          </a>
        </div>
      )}
      {toolCalls.length > 0 && (
        <details className="border-b border-border/40 bg-background/20 px-3 py-1.5">
          <summary className="cursor-pointer select-none text-[10px] text-muted-foreground">
            Traza de {displayAgentName(activeAgent)} · {toolCalls.length}
          </summary>
          <ul className="mt-1 space-y-0.5">
            {toolCalls.slice(0, 10).map((call) => (
              <li key={call._id} className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <span className="font-mono text-foreground/80">{call.tool}</span>
                <span className={call.ok ? 'text-success-text' : 'text-danger-text'}>{call.ok ? 'ok' : 'error'}</span>
                <span>{new Date(call.createdAt).toLocaleTimeString()}</span>
                {call.runId && (
                  <a href={`/agents/swarmy?runId=${encodeURIComponent(call.runId)}`} className="text-brand hover:underline">
                    Ver run
                  </a>
                )}
                {call.error && <span className="text-danger-text/80">{call.error.slice(0, 100)}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Conversación con scroll pegado al fondo */}
      <StickToBottom className="relative min-h-0 flex-1" initial="smooth" resize="smooth">
        <JumpToLatest agentKey={activeAgentKey ?? ''} ready={!loading && visibleMessages.length > 0} />
        <StickToBottom.Content className="px-3 py-4 md:px-4">
          <GenUiActionsProvider
            value={{
              pendingProposalIds,
              busyProposalId,
              onConfirmProposal: (proposalId, overrides) => void confirmProposalById(proposalId, overrides),
              onCancelProposal: (proposalId) => void cancelProposalById(proposalId),
              sessionId,
              activeAgentKeys: agents.map((agent) => agent.agentKey),
              onTeamActivated: (keys) => {
                void sendText(buildTeamContinuationMessage(keys));
              },
            }}
          >
          <div className="mx-auto w-full max-w-3xl space-y-4">
            {visibleMessages.length === 0 && (
              <div className="flex min-h-[180px] items-center justify-center">
                <div className="space-y-1 text-center">
                  <p className="text-sm text-muted-foreground">
                    {loading ? 'Cargando conversación…' : `Empieza a hablar con ${displayAgentName(activeAgent)}`}
                  </p>
                  <p className="text-[11px] text-muted-foreground/80">
                    Hilo propio por agente, guardado en la sesión. La ejecución real se sigue en Runs.
                  </p>
                </div>
              </div>
            )}

            {visibleMessages.map((message) => {
              const isHuman = message.authorType === 'human';
              const authorAgent = agents.find((agent) => agent.agentKey === message.authorId);
              const authorName = isHuman
                ? ''
                : authorAgent
                  ? displayAgentName(authorAgent)
                  : message.authorId
                    ? displayAgentKeyName(message.authorId)
                    : displayAgentName(activeAgent);
              return (
                <div key={message._id} className={cn('group flex flex-col gap-1', isHuman ? 'items-end' : 'items-start')}>
                  {!isHuman && (
                    <p className="pl-1 text-[10px] font-heading uppercase tracking-wide text-muted-foreground">{authorName}</p>
                  )}
                  <div
                    className={cn(
                      'relative max-w-[92%] rounded-2xl border px-3.5 py-2.5 md:max-w-[85%]',
                      isHuman
                        ? 'border-direction-line bg-direction-soft text-foreground'
                        : 'border-sky-400/20 bg-surface/30 text-foreground/90'
                    )}
                  >
                    {message.meta?.internalCommunication && (
                      <p className="mb-1.5 inline-flex flex-wrap items-center gap-1 rounded-full border border-active-line bg-active-soft px-2 py-0.5 text-[10px] text-active-text">
                        Comunicación interna · @
                        {message.meta.internalCommunication.toAgentKey
                          ? displayAgentKeyName(message.meta.internalCommunication.toAgentKey)
                          : 'agente'}{' '}
                        ·{' '}
                        {message.meta.internalCommunication.status ?? 'sent'}
                      </p>
                    )}
                    <MarkdownBody content={message.content} />
                    {!isHuman && message.meta?.genui && <GeneratedBlocks doc={message.meta.genui} />}
                    {message.mentions && message.mentions.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {message.mentions.map((mention) => (
                          <span
                            key={mention.agentKey}
                            className="rounded-full border border-border/60 bg-surface/60 px-2 py-0.5 text-[10px] text-muted-foreground"
                          >
                            @
                            {displayAgentName(
                              agents.find((agent) => agent.agentKey === mention.agentKey) ?? {
                                agentKey: mention.agentKey,
                                name: mention.name,
                              }
                            )}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-[10px] text-muted-foreground">
                        {new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        <CopyButton
                          text={[message.content, genUiToPlainText(message.meta?.genui)]
                            .filter(Boolean)
                            .join('\n\n')}
                        />
                      </span>
                    </div>
                    {!isHuman && message.meta && !message.meta.internalCommunication && (
                      <details className="mt-1 border-t border-white/10 pt-1 text-[10px] text-muted-foreground">
                        <summary className="cursor-pointer select-none">Cómo lo sé · {message.meta.confidence}</summary>
                        <ul className="mt-1 space-y-0.5">
                          {message.meta.sources.length > 0 && <li>Fuentes: {message.meta.sources.join(' · ')}</li>}
                          {message.meta.tools.length > 0 && (
                            <li>
                              Herramientas:{' '}
                              {message.meta.tools.map((tool) => `${tool.tool}${tool.ok ? '' : ' (error)'}`).join(', ')}
                            </li>
                          )}
                          {message.meta.unknowns.map((unknown) => (
                            <li key={unknown}>Límite: {unknown}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex items-start gap-2">
                <div className="rounded-2xl border border-border/60 bg-surface/70 px-3.5 py-2.5">
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                    {displayAgentName(activeAgent)}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5" aria-label="Esperando respuesta">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-active motion-reduce:animate-none" />
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-active [animation-delay:150ms] motion-reduce:animate-none" />
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-active [animation-delay:300ms] motion-reduce:animate-none" />
                    <span className="ml-1 text-[10px] text-muted-foreground">Esperando respuesta…</span>
                  </div>
                </div>
              </div>
            )}
          </div>
          </GenUiActionsProvider>
        </StickToBottom.Content>
        <ScrollDownButton />
      </StickToBottom>

      {proposal && !blockProposalIds.has(proposal.id) && (
        <div className="space-y-1.5 border-t border-approval-line bg-approval-soft px-3 py-2">
          <p className="font-heading text-[10px] uppercase tracking-wide text-approval-text">Acción pendiente de confirmación</p>
          <p className="whitespace-pre-wrap text-[11px] text-foreground/90">{proposal.summary || proposal.tool}</p>
          <p className="text-[10px] text-muted-foreground">
            {proposal.expiresAt
              ? `Válida hasta ${new Date(proposal.expiresAt).toLocaleTimeString()}`
              : 'Sin caducidad indicada por el servidor'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void confirmProposal()}
              disabled={sending}
              className="rounded-full border border-approval bg-approval px-3 py-1 font-heading text-[11px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              Confirmar
            </button>
            <button
              type="button"
              onClick={() => void cancelProposal()}
              disabled={sending}
              className="rounded-full border border-neutral-line bg-neutral-soft px-3 py-1 text-[11px] text-neutral-text transition-colors hover:opacity-80 disabled:opacity-50"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Compositor */}
      <div className="border-t border-border/60 px-3 py-2.5">
        <div className="mx-auto w-full max-w-3xl">
          <div
            onDragOver={(event) => {
              if (event.dataTransfer.types.includes('Files')) event.preventDefault();
            }}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files?.length) void addFiles(event.dataTransfer.files);
            }}
            className="rounded-xl border border-sky-400/30 bg-white/[0.055] transition-colors focus-within:border-sky-400/60 focus-within:bg-white/[0.075] focus-within:ring-2 focus-within:ring-sky-400/15"
          >
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-1.5 px-2 pt-2">
                {attachments.map((attachment) => (
                  <span
                    key={attachment.id}
                    className="flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 py-0.5 pl-1.5 pr-1 text-[11px] text-zinc-200"
                  >
                    {attachment.kind === 'image' ? <ImageIcon size={12} aria-hidden /> : <FileText size={12} aria-hidden />}
                    <span className="max-w-[140px] truncate text-foreground/90">{attachment.name}</span>
                    <button
                      type="button"
                      aria-label={`Quitar ${attachment.name}`}
                      onClick={() => setAttachments((current) => current.filter((item) => item.id !== attachment.id))}
                      className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <X size={11} aria-hidden />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <TextareaAutosize
              ref={inputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={(event) => {
                const files = Array.from(event.clipboardData?.files ?? []);
                if (files.length) {
                  event.preventDefault();
                  void addFiles(files);
                }
              }}
              placeholder={`Mensaje para ${displayAgentName(activeAgent)}…`}
              minRows={2}
              maxRows={10}
              aria-label={`Mensaje para ${displayAgentName(activeAgent)}`}
              className="max-h-[min(40dvh,20rem)] w-full resize-none bg-transparent px-3 py-2 text-sm leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
            />

            <div className="mt-1 flex items-center gap-1 border-t border-white/10 px-1.5 pb-1.5 pt-1.5">
              <input
                ref={fileRef}
                type="file"
                multiple
                accept="image/*,.txt,.md,.json,.csv,.yml,.yaml,.log"
                className="sr-only"
                tabIndex={-1}
                aria-hidden
                onChange={(event) => {
                  if (event.target.files?.length) void addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                aria-label="Adjuntar archivo"
                title="Adjuntar archivo"
                onClick={() => fileRef.current?.click()}
                className="grid h-8 w-8 place-items-center rounded-lg border border-white/15 bg-white/[0.04] text-zinc-300 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
              >
                <Paperclip size={15} aria-hidden />
              </button>

              <button
                type="button"
                aria-label={listening ? 'Detener dictado' : 'Dictar por voz'}
                title={listening ? 'Detener dictado' : 'Dictar por voz'}
                onClick={toggleVoice}
                className={cn(
                  'grid h-8 w-8 place-items-center rounded-lg border transition-colors',
                  listening
                    ? 'border-active bg-active text-black'
                    : 'border-white/15 bg-white/[0.04] text-zinc-300 hover:border-white/25 hover:bg-white/10 hover:text-white'
                )}
              >
                <Mic size={15} aria-hidden />
              </button>

              <div className="relative">
                <button
                  type="button"
                  aria-label="Insertar emoji"
                  aria-expanded={emojiOpen}
                  onClick={() => {
                    setEmojiOpen((value) => !value);
                    setMentionOpen(false);
                  }}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-white/15 bg-white/[0.04] text-zinc-300 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
                >
                  <Smile size={15} aria-hidden />
                </button>
                {emojiOpen && (
                  <div className="absolute bottom-full left-0 z-30 mb-2 grid w-[176px] grid-cols-4 gap-0.5 rounded-xl border border-border/70 bg-background/95 p-1 shadow-lg">
                    {['👍', '🎉', '🙏', '🔥', '✨', '👀', '🚀', '💡'].map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          insertAtCursor(emoji);
                          setEmojiOpen(false);
                        }}
                        className="grid h-9 w-9 place-items-center rounded-lg text-lg hover:bg-surface/70"
                        aria-label={`Insertar ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="relative">
                <button
                  type="button"
                  aria-label="Mencionar agente"
                  aria-expanded={mentionOpen}
                  onClick={() => {
                    setMentionOpen((value) => !value);
                    setEmojiOpen(false);
                  }}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-white/15 bg-white/[0.04] text-zinc-300 transition-colors hover:border-white/25 hover:bg-white/10 hover:text-white"
                >
                  <AtSign size={15} aria-hidden />
                </button>
                {mentionOpen && (
                  <div className="absolute bottom-full left-0 z-30 mb-2 w-56 rounded-xl border border-border/70 bg-background/95 p-1 shadow-lg">
                    {agents.map((agent) => (
                      <button
                        key={agent.agentKey}
                        type="button"
                        onClick={() => {
                          insertAtCursor(`@${displayAgentName(agent)} `);
                          setSelectedMentions((current) =>
                            current.some((entry) => entry.agentKey === agent.agentKey)
                              ? current
                              : [...current, { agentKey: agent.agentKey, name: displayAgentName(agent) }]
                          );
                          setMentionOpen(false);
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-surface/70"
                      >
                        <span className="truncate text-foreground">{displayAgentName(agent)}</span>
                        <span className="ml-auto truncate text-[10px] text-muted-foreground">{displayAgentRole(agent)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <select
                value={model}
                onChange={(event) => setModel(event.target.value as ModelChoice)}
                aria-label="Proveedor de inferencia"
                title="Proveedor de inferencia"
                className="ml-1 rounded-md border border-white/15 bg-white/5 px-1.5 py-1 text-[10px] text-foreground"
              >
                <option value="auto">Auto · DeepSeek</option>
                <option value="openai">OpenAI-compatible</option>
                <option value="venice">Venice</option>
                <option value="codex">Codex (bridge)</option>
                <option value="opus">Opus (bridge)</option>
                {process.env.NODE_ENV !== 'production' && <option value="mock">Mock (dev)</option>}
              </select>

              <span className="ml-auto pr-1 text-[11px] tabular-nums text-zinc-400">
                {input.length.toLocaleString()}
              </span>

              {sending ? (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  aria-label="Dejar de esperar la respuesta"
                  title="Dejar de esperar (el agente puede continuar)"
                  className="grid h-9 w-9 place-items-center rounded-lg border border-neutral-line bg-neutral-soft text-neutral-text transition-colors hover:opacity-80"
                >
                  <Square size={13} aria-hidden />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  disabled={clearing || (!input.trim() && attachments.length === 0)}
                  aria-label="Enviar mensaje"
                  className="grid h-9 w-9 place-items-center rounded-lg border border-brand/50 bg-brand/25 text-brand transition-colors hover:bg-brand/35 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  <Send size={15} aria-hidden />
                </button>
              )}
            </div>
          </div>

          {composerNotice && (
            <p className="mt-1.5 rounded-lg border border-approval-line bg-approval-soft px-2 py-1 text-[11px] text-approval-text">
              {composerNotice}
            </p>
          )}

          <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-zinc-400">
            <span>
              {sending
                ? 'Esperando respuesta…'
                : coarsePointer.current
                  ? 'Enter añade una línea · usa el botón para enviar'
                  : 'Enter envía · Shift+Enter nueva línea'}
            </span>
            <span className="tabular-nums">{input.length.toLocaleString()} caracteres</span>
          </div>
        </div>
      </div>

    </GlassPanel>
  );
}

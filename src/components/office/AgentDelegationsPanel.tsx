'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type Delegation = {
  _id: string;
  parentAgentKey: string;
  childAgentKey: string;
  status: string;
  objective: string;
  childChatId: string | null;
  activityId: string | null;
  runId: string | null;
  missionId: string | null;
  reservedTokens: number;
  childBudgetTokens: number;
  inputTokens: number | null;
  outputTokens: number | null;
  calls: number | null;
  checkpointId: string | null;
  result: { summary?: string; text?: string } | null;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  settledAt: string | null;
  parentResumedAt: string | null;
};

type RunMessage = {
  _id: string;
  authorType: string;
  authorId: string;
  content: string;
  createdAt: string;
};

type RunToolCall = {
  _id: string;
  tool: string;
  ok: boolean;
  error?: string | null;
  createdAt: string;
};

type RunDetail = {
  delegation: Delegation;
  chat: { chatId: string; agentKey: string; status: string } | null;
  messages: RunMessage[];
  toolCalls: RunToolCall[];
  checkpoint: { _id: string; status: string; modelState?: { goal?: string; nextSteps?: string[] } } | null;
};

const TONE: Record<string, string> = {
  queued: 'border-approval-line bg-approval-soft text-approval-text',
  running: 'border-active-line bg-active-soft text-active-text',
  completed: 'border-success-line bg-success-soft text-success-text',
  failed: 'border-danger-line bg-danger-soft text-danger-text',
  cancelled: 'border-neutral-line bg-neutral-soft text-neutral-text',
  blocked: 'border-danger-line bg-danger-soft text-danger-text',
};

function shortId(value: string | null | undefined): string {
  return value ? `${value.slice(0, 12)}…` : '—';
}

export default function AgentDelegationsPanel({ sessionId }: { sessionId: string }) {
  const [rows, setRows] = useState<Delegation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/orchestration/delegations?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) throw new Error(body?.error?.message ?? 'No se pudieron leer las delegaciones.');
      setRows(Array.isArray(body.delegations) ? body.delegations : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo delegaciones.');
    }
  }, [sessionId]);

  const loadDetail = useCallback(
    async (delegationId: string) => {
      setDetailLoading(true);
      setDetailError(null);
      try {
        const res = await fetch(
          `/api/orchestration/delegations?sessionId=${encodeURIComponent(sessionId)}&delegationId=${encodeURIComponent(delegationId)}`,
          { cache: 'no-store', credentials: 'include' }
        );
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body?.ok !== true) throw new Error(body?.error?.message ?? 'No se pudo leer el run.');
        setDetail(body as RunDetail);
      } catch (err) {
        setDetailError(err instanceof Error ? err.message : 'Error leyendo el run.');
      } finally {
        setDetailLoading(false);
      }
    },
    [sessionId]
  );

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    if (expanded) void loadDetail(expanded);
  }, [expanded, loadDetail]);

  const toggle = (delegationId: string) => {
    setExpanded((current) => (current === delegationId ? null : delegationId));
    setDetail(null);
    setDetailError(null);
  };

  return (
    <section className="space-y-2 rounded-lg border border-border/60 bg-background/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">Delegaciones</p>
          <p className="text-[10px] text-muted-foreground">
            Runs independientes de especialistas: estado, presupuesto, checkpoint y transcript del run.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            void load();
            if (expanded) void loadDetail(expanded);
          }}
          className="rounded border border-border px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          Actualizar
        </button>
      </div>
      {error ? <p className="text-[11px] text-danger-text">{error}</p> : null}
      {!error && rows.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">Aún no hay delegaciones en esta sesión.</p>
      ) : null}
      <div className="space-y-1.5">
        {rows.map((row) => (
          <article key={row._id} className="rounded border border-border/50 bg-background/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <p className="text-[11px] font-medium text-foreground">
                @{row.parentAgentKey} → @{row.childAgentKey}
              </p>
              <div className="flex items-center gap-1.5">
                <span
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[9px] uppercase tracking-wide',
                    TONE[row.status] ?? TONE.queued
                  )}
                >
                  {row.status}
                </span>
                <button
                  type="button"
                  onClick={() => toggle(row._id)}
                  className="rounded border border-border px-1.5 py-0.5 text-[9px] text-muted-foreground hover:text-foreground"
                >
                  {expanded === row._id ? 'Ocultar run' : 'Ver run'}
                </button>
              </div>
            </div>
            <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{row.objective}</p>
            <p className="mt-1 text-[9px] text-muted-foreground">
              {row.inputTokens != null
                ? `${row.inputTokens} tok in · ${row.outputTokens ?? 0} out · ${row.calls ?? 0} calls`
                : 'sin métricas todavía'}
              {` · reserva ${row.reservedTokens}/${row.childBudgetTokens}`}
              {row.checkpointId ? ` · checkpoint ${shortId(row.checkpointId)}` : ''}
              {row.parentResumedAt ? ' · padre reanudado' : ''}
            </p>
            <p className="mt-0.5 text-[9px] text-muted-foreground">
              delegación {shortId(row._id)}
              {row.activityId ? ` · activity ${shortId(row.activityId)}` : ''}
              {row.childChatId ? ` · chat ${shortId(row.childChatId)}` : ' · sin chat de run'}
            </p>
            {row.error ? <p className="text-[10px] text-danger-text">{row.error}</p> : null}
            {row.result?.summary ? (
              <p className="mt-1 line-clamp-2 text-[10px] text-foreground/80">{row.result.summary}</p>
            ) : null}

            {expanded === row._id ? (
              <div className="mt-2 space-y-2 rounded border border-border/40 bg-background/40 p-2">
                {detailLoading ? <p className="text-[10px] text-muted-foreground">Cargando transcript del run…</p> : null}
                {detailError ? <p className="text-[10px] text-danger-text">{detailError}</p> : null}
                {!detailLoading && detail && detail.delegation._id === row._id ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[9px] uppercase tracking-wide text-muted-foreground">Transcript del run</p>
                      <p className="text-[9px] text-muted-foreground">
                        {detail.messages.length} mensaje(s) · {detail.toolCalls.length} tool(s)
                      </p>
                    </div>
                    <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                      {detail.messages.length === 0 ? (
                        <p className="text-[10px] text-muted-foreground">El run aún no tiene mensajes.</p>
                      ) : (
                        detail.messages.map((message) => (
                          <div key={message._id} className="rounded border border-border/30 bg-background/40 p-1.5">
                            <p className="text-[9px] text-muted-foreground">
                              {message.authorType === 'human' ? 'operador' : message.authorId || 'agente'} ·{' '}
                              {new Date(message.createdAt).toLocaleTimeString()}
                            </p>
                            <p className="whitespace-pre-wrap text-[10px] text-foreground/90">
                              {message.content.length > 1_200 ? `${message.content.slice(0, 1_200)}…` : message.content}
                            </p>
                          </div>
                        ))
                      )}
                    </div>
                    {detail.toolCalls.length ? (
                      <div className="space-y-0.5">
                        <p className="text-[9px] uppercase tracking-wide text-muted-foreground">Tools del run</p>
                        {detail.toolCalls.slice(0, 10).map((call) => (
                          <p key={call._id} className="text-[9px] text-muted-foreground">
                            <span className={call.ok ? 'text-success-text' : 'text-danger-text'}>
                              {call.ok ? 'ok' : 'error'}
                            </span>{' '}
                            {call.tool}
                            {call.error ? ` · ${call.error.slice(0, 80)}` : ''}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {detail.checkpoint?.modelState?.goal ? (
                      <p className="text-[9px] text-muted-foreground">
                        Checkpoint {detail.checkpoint.status}: {detail.checkpoint.modelState.goal.slice(0, 180)}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}

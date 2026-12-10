'use client';

/**
 * S3 — historial de Runs.
 *
 * - La lista no trae `result` completo: sólo resumen público.
 * - El detalle (JSON y eventos del run) se pide al abrir la fila.
 * - Los eventos se asocian por `runId`/`activityId` persistidos, no por texto.
 * - Error de lectura ≠ lista vacía. Hay paginación explícita del historial.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { HARNESS_CATALOG, isHarnessType } from '@/convex/lib/harnessActivities';
import { Pill } from '@/src/components/office/SwarmyPanels';
import SessionTimeline from '@/src/components/office/SessionTimeline';
import { HandoffChainPanel, HarnessPanel } from '@/src/components/office/SwarmyPanels';
import AgentDelegationsPanel from '@/src/components/office/AgentDelegationsPanel';
import type { HarnessActivityItem } from '@/src/components/office/HarnessActivityPanel';
import { displayAgentName } from '@/src/lib/agentDisplay';
import { humanActivityLabel } from '@/src/lib/activityDisplay';
import { resolveActivityAttribution } from '@/src/lib/activityAttribution';
import { mergeActivityPage } from '@/src/lib/runActivities';
import { countRunEventsBySource, type MergedRunEvent } from '@/src/lib/runEvents';
import { toUiBadge } from '@/src/lib/statusBadge';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const PAGE_SIZE = 30;
const SUMMARY_LABELS: Record<string, string> = {
  summary: 'Resumen',
  url: 'URL',
  finalUrl: 'URL final',
  domain: 'Dominio',
  title: 'Título',
  discovered: 'Descubiertos',
  verified: 'Verificados',
  rejected: 'Rechazados',
  targets: 'Objetivos',
  reachable: 'Accesibles',
  qualified: 'Calificadas',
  score: 'Score',
  findings: 'Hallazgos',
  mode: 'Modo',
  pieces: 'Piezas',
  completed: 'Completadas',
  failed: 'Fallidas',
  tokens: 'Tokens',
  model: 'Modelo',
};

type EventItem = {
  _id: string;
  type: string;
  payload?: unknown;
  createdAt: string;
};

type AgentLite = {
  agentKey: string;
  name: string;
  role?: string;
  status: string;
  meta?: unknown;
};

function formatDate(value: string): string {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString() : '—';
}

/** S1/S3 — ejecutor verificable primero; `createdBy` es autor, no ejecutor. */
function responsibleAgent(activity: HarnessActivityItem, agents: AgentLite[]): string {
  const attribution = resolveActivityAttribution(activity, agents);
  const byKey = attribution.agentKey
    ? agents.find((agent) => agent.agentKey === attribution.agentKey)
    : undefined;
  if (byKey) {
    return attribution.source === 'lane'
      ? `${displayAgentName(byKey)} · por carril`
      : displayAgentName(byKey);
  }
  if (attribution.agentKey) return `${attribution.agentKey} · no está en la sesión`;
  if (attribution.lane && isHarnessType(attribution.lane)) {
    return `${HARNESS_CATALOG[attribution.lane].label} · sin agente atribuible`;
  }
  return 'Sin atribución verificable';
}

function resultSummary(activity: HarnessActivityItem): string {
  const result =
    activity.result && typeof activity.result === 'object' && !Array.isArray(activity.result)
      ? (activity.result as Record<string, unknown>)
      : {};
  const summary =
    activity.summary && typeof activity.summary === 'object' && !Array.isArray(activity.summary)
      ? (activity.summary as Record<string, unknown>)
      : result.summary && typeof result.summary === 'object' && !Array.isArray(result.summary)
        ? (result.summary as Record<string, unknown>)
        : {};
  const entries = Object.entries(summary).slice(0, 3);
  if (entries.length) {
    return entries
      .map(([key, value]) => `${SUMMARY_LABELS[key] ?? key}: ${String(value).slice(0, 100)}`)
      .join(' · ');
  }
  if (typeof activity.result === 'string') return activity.result.slice(0, 240);
  if (activity.result !== undefined && activity.result !== null) {
    const rendered = JSON.stringify(activity.result);
    return rendered.length > 300 ? `${rendered.slice(0, 300)}…` : rendered;
  }
  if (activity.error) return activity.error.slice(0, 240);
  if (activity.status === 'completed') return 'Completada sin resumen textual; abre el detalle para verificar.';
  if (activity.status === 'running') return 'En ejecución; todavía no hay resultado.';
  if (activity.status === 'queued') return 'En cola; el worker aún no la reclamó.';
  if (activity.status === 'blocked') return 'Bloqueada; requiere una acción humana.';
  if (activity.status === 'failed') return 'Fallida; abre el detalle para ver el error.';
  return 'Sin resultado persistido.';
}

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

function RunRow({
  sessionId,
  activity,
  agents,
}: {
  sessionId: string;
  activity: HarnessActivityItem;
  agents: AgentLite[];
}) {
  const [detail, setDetail] = useState<HarnessActivityItem | null>(null);
  const [events, setEvents] = useState<MergedRunEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [eventsError, setEventsError] = useState('');
  const loadedRef = useRef(false);
  const badge = toUiBadge(activity.status);

  const loadDetail = useCallback(async () => {
    if (loadedRef.current || loading) return;
    loadedRef.current = true;
    setLoading(true);
    setDetailError('');
    setEventsError('');
    try {
      const [detailRes, eventsRes] = await Promise.all([
        fetch(
          `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&activityId=${encodeURIComponent(activity.activityId)}`,
          { credentials: 'include', cache: 'no-store', headers: authHeaders() },
        ).catch(() => null),
        fetch(
          `/api/orchestration/harness/runs/events?sessionId=${encodeURIComponent(sessionId)}&runId=${encodeURIComponent(activity.runId)}`,
          { credentials: 'include', cache: 'no-store', headers: authHeaders() },
        ).catch(() => null),
      ]);

      if (detailRes) {
        const body = await detailRes.json().catch(() => ({}));
        if (detailRes.ok && body?.ok === true && body.activity) {
          setDetail(body.activity as HarnessActivityItem);
        } else {
          setDetailError(body?.error?.message ?? 'No se pudo leer el resultado completo.');
        }
      } else {
        setDetailError('No se pudo leer el resultado completo.');
      }

      if (eventsRes) {
        const body = await eventsRes.json().catch(() => ({}));
        if (eventsRes.ok && body?.ok === true) {
          setEvents(Array.isArray(body.events) ? (body.events as MergedRunEvent[]) : []);
        } else {
          setEventsError(body?.error?.message ?? 'No se pudieron leer los eventos del run.');
        }
      } else {
        setEventsError('No se pudieron leer los eventos del run.');
      }
    } finally {
      setLoading(false);
    }
  }, [activity.activityId, activity.runId, sessionId, loading]);

  const displayed = detail ?? activity;
  const json = JSON.stringify(displayed, null, 2);
  const truncated = json.length > 30_000;
  const eventCounts = countRunEventsBySource(events);

  return (
    <details
      className="rounded-xl border border-border/60 bg-background/30"
      onToggle={(event) => {
        if (event.currentTarget.open) void loadDetail();
      }}
    >
      <summary className="cursor-pointer p-3">
        <div className="grid grid-cols-1 gap-1.5 text-[11px] md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto_auto] md:items-center md:gap-3">
          <span className="min-w-0 truncate font-medium text-foreground">{humanActivityLabel(activity)}</span>
          <span className="truncate text-muted-foreground">{responsibleAgent(activity, agents)}</span>
          <span><Pill label={badge.label} tone={badge.tone} /></span>
          <span className="text-muted-foreground">{formatDate(activity.createdAt)}</span>
          <span className="line-clamp-2 text-muted-foreground md:col-span-4">{resultSummary(activity)}</span>
        </div>
      </summary>

      <div className="space-y-3 border-t border-border/50 px-3 py-3">
        <div className="grid grid-cols-1 gap-1 text-[10px] text-muted-foreground sm:grid-cols-2">
          <p>Activity ID: <span className="break-all font-mono text-foreground/70">{activity.activityId}</span></p>
          <p>Run ID: <span className="break-all font-mono text-foreground/70">{activity.runId}</span></p>
          <p>
            Carril de ejecución:{' '}
            <span className="font-mono text-foreground/70">
              {displayed.executionHarnessType || displayed.harnessType}
            </span>
          </p>
          <p>
            Agente ejecutor:{' '}
            <span className="font-mono text-foreground/70">
              {displayed.agentKey || 'sin identidad persistida'}
            </span>
          </p>
          <p>
            Solicitada por: <span className="font-mono text-foreground/70">{displayed.createdBy}</span>
          </p>
          <p>
            Worker / intento:{' '}
            <span className="font-mono text-foreground/70">
              {displayed.claimedBy || 'sin worker registrado'}
              {typeof displayed.attempt === 'number' ? ` · intento ${displayed.attempt}` : ''}
            </span>
          </p>
          <p className="sm:col-span-2">
            <Link
              href={`/agents/swarmy?runId=${encodeURIComponent(activity.runId)}`}
              className="text-brand hover:underline"
            >
              Abrir este run en la consola técnica
            </Link>
          </p>
        </div>

        {displayed.error ? (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-200">
            {displayed.error}
          </p>
        ) : null}

        <div className="rounded-lg border border-border/50 bg-background/20 px-2.5 py-2">
          <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Resultado persistido</p>
          {loading ? (
            <p className="mt-1 text-[11px] text-muted-foreground">Cargando resultado y eventos…</p>
          ) : detailError ? (
            <p className="mt-1 text-[11px] text-rose-200">{detailError}</p>
          ) : detail?.result === undefined && !detail?.summary ? (
            <p className="mt-1 text-[11px] text-muted-foreground">
              Esta actividad no tiene resultado ni resumen persistido. El estado mostrado es el real.
            </p>
          ) : (
            <p className="mt-1 whitespace-pre-wrap break-words text-[11px] text-foreground/85">
              {resultSummary(displayed)}
            </p>
          )}
        </div>

        <details className="rounded-lg border border-border/50 bg-background/20 px-2.5 py-2">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">
            JSON completo de la actividad {loading ? '· cargando…' : ''}
          </summary>
          {detailError ? (
            <div className="mt-2 space-y-1">
              <p className="text-[10px] text-rose-200">{detailError}</p>
              <button
                type="button"
                onClick={() => {
                  loadedRef.current = false;
                  void loadDetail();
                }}
                className="text-[10px] text-brand hover:underline"
              >
                Reintentar detalle
              </button>
            </div>
          ) : (
            <>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
                {truncated ? json.slice(0, 30_000) : json}
              </pre>
              {truncated ? (
                <p className="mt-1 text-[10px] text-amber-200">
                  Vista truncada a 30.000 caracteres. El registro completo sigue en la consola.
                </p>
              ) : null}
            </>
          )}
        </details>

        <details className="rounded-lg border border-border/50 bg-background/20 px-2.5 py-2">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">
            Eventos del run {loading ? '· cargando…' : `(${events.length})`}
          </summary>
          {eventsError ? (
            <div className="mt-2 space-y-1">
              <p className="text-[10px] text-rose-200">{eventsError}</p>
              <button
                type="button"
                onClick={() => {
                  loadedRef.current = false;
                  void loadDetail();
                }}
                className="text-[10px] text-brand hover:underline"
              >
                Reintentar eventos
              </button>
            </div>
          ) : loading ? (
            <p className="mt-2 text-[10px] text-muted-foreground">Cargando eventos…</p>
          ) : events.length ? (
            <div className="mt-2 max-h-72 overflow-auto">
              <p className="mb-1 text-[10px] text-muted-foreground">
                Worker: {eventCounts.worker} · Sesión: {eventCounts.session}
              </p>
              <SessionTimeline events={events} />
            </div>
          ) : (
            <p className="mt-1 text-[10px] text-muted-foreground">
              Sin eventos persistidos para este run.
            </p>
          )}
        </details>
      </div>
    </details>
  );
}

export default function RunsOverview({
  sessionId,
  agents,
  events,
}: {
  sessionId: string;
  agents: AgentLite[];
  events: EventItem[];
}) {
  const [activities, setActivities] = useState<HarnessActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const epochRef = useRef(0);

  useEffect(() => {
    const epoch = ++epochRef.current;
    let live = true;
    setLoading(true);
    setError('');
    setActivities([]);
    setHasMore(false);
    async function load() {
      try {
        const res = await fetch(
          `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=false&limit=${PAGE_SIZE}`,
          { credentials: 'include', cache: 'no-store', headers: authHeaders() },
        );
        const body = await res.json().catch(() => ({}));
        if (!live || epoch !== epochRef.current) return;
        if (!res.ok || body?.ok !== true) {
          setError('No se pudieron leer los runs. No es una lista vacía: la lectura falló.');
          return;
        }
        const rows = Array.isArray(body.activities) ? (body.activities as HarnessActivityItem[]) : [];
        setActivities(rows);
        setHasMore(rows.length >= PAGE_SIZE);
      } catch {
        if (live && epoch === epochRef.current) {
          setError('No se pudieron leer los runs. No es una lista vacía: la lectura falló.');
        }
      } finally {
        if (live && epoch === epochRef.current) setLoading(false);
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [sessionId, refreshNonce]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !activities.length) return;
    const before = activities[activities.length - 1]?.createdAt;
    if (!before) return;
    const epoch = epochRef.current;
    setLoadingMore(true);
    setError('');
    try {
      const res = await fetch(
        `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=false&limit=${PAGE_SIZE}&before=${encodeURIComponent(before)}`,
        { credentials: 'include', cache: 'no-store', headers: authHeaders() },
      );
      const body = await res.json().catch(() => ({}));
      if (epoch !== epochRef.current) return;
      if (!res.ok || body?.ok !== true) {
        setError('No se pudo cargar el historial anterior.');
        return;
      }
      const page = Array.isArray(body.activities) ? (body.activities as HarnessActivityItem[]) : [];
      setActivities((current) => mergeActivityPage(current, page));
      setHasMore(page.length >= PAGE_SIZE);
    } catch {
      if (epoch === epochRef.current) setError('No se pudo cargar el historial anterior.');
    } finally {
      setLoadingMore(false);
    }
  }, [activities, loadingMore, sessionId]);

  const ordered = useMemo(
    () => [...activities].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    [activities],
  );

  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4 md:p-5">
      <GlassPanel className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className={cn(avrilTypography.card, 'text-sm')}>Runs de la sesión</h4>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Actividad, agente ejecutor, estado, fecha y resultado. El detalle y los eventos se cargan al abrir cada run.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setRefreshNonce((value) => value + 1)}
              className="rounded-full border border-border/70 bg-background/40 px-3 py-1 font-heading text-[11px] text-muted-foreground hover:text-foreground"
            >
              Actualizar
            </button>
            <Link
              href="/agents/swarmy"
              className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 font-heading text-[11px] text-brand hover:bg-brand/25"
            >
              Abrir consola de Runs
            </Link>
          </div>
        </div>

        {error ? (
          <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2">
            <p className="text-[11px] text-amber-200">{error}</p>
            <button
              type="button"
              onClick={() => setRefreshNonce((value) => value + 1)}
              className="text-[10px] text-brand hover:underline"
            >
              Reintentar lectura
            </button>
          </div>
        ) : null}

        {loading ? (
          <p className="rounded-xl border border-border/50 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground">
            Cargando runs…
          </p>
        ) : !error && ordered.length === 0 ? (
          <p className="rounded-xl border border-border/50 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground">
            Sin actividades registradas en esta sesión.
          </p>
        ) : ordered.length ? (
          <div className="space-y-2">
            {ordered.map((activity) => (
              <RunRow
                key={activity.activityId}
                sessionId={sessionId}
                activity={activity}
                agents={agents}
              />
            ))}
            {hasMore ? (
              <button
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className="w-full rounded-xl border border-border/60 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                {loadingMore ? 'Cargando historial…' : 'Cargar runs anteriores'}
              </button>
            ) : (
              <p className="text-center text-[10px] text-muted-foreground">
                {ordered.length} run(s) · no hay historial anterior en esta sesión.
              </p>
            )}
          </div>
        ) : null}
      </GlassPanel>

      <details className="rounded-xl border border-border/50 bg-background/20">
        <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
          Timeline completo y cadena de handoff
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-border/50 p-3 lg:grid-cols-2">
          <div className="h-[420px] min-h-0">
            <SessionTimeline events={events} />
          </div>
          <HandoffChainPanel events={events} />
        </div>
      </details>

      {/* S2 — delegaciones y diagnóstico técnico viven en trazabilidad, no en Team. */}
      <details className="rounded-xl border border-border/50 bg-background/20">
        <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
          Delegaciones y diagnóstico técnico
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-border/50 p-3 lg:grid-cols-2">
          <AgentDelegationsPanel sessionId={sessionId} />
          <HarnessPanel agents={agents} />
        </div>
      </details>
    </div>
  );
}

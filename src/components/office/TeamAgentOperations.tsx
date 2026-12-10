'use client';

import { useEffect, useMemo, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { HARNESS_CATALOG, isHarnessType } from '@/convex/lib/harnessActivities';
import type { HarnessType } from '@/convex/lib/harnessActivities';
import type { HarnessReadiness } from '@/src/modules/harness/readiness';
import {
  ActivityResultsPanel,
  type HarnessActivityItem,
} from '@/src/components/office/HarnessActivityPanel';
import { Pill } from '@/src/components/office/SwarmyPanels';
import { displayAgentName } from '@/src/lib/agentDisplay';
import { humanActivityName } from '@/src/lib/activityDisplay';
import { pickAgentActivities, pickCurrentAndLastResult } from '@/src/lib/activityAttribution';
import TeamActivityPreflight from '@/src/components/office/TeamActivityPreflight';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

const AGENT_STATUS_LABEL: Record<string, string> = {
  spawning: 'Iniciando',
  idle: 'Disponible',
  working: 'Trabajando',
  blocked: 'Requiere aprobación',
  completed: 'Completado',
  error: 'Error',
};

const ACTIVITY_STATUS_LABEL: Record<string, string> = {
  startable: 'Disponible',
  startable_with_caveats: 'Disponible con salvedades',
  needs_human: 'Requiere configuración',
  needs_research: 'Requiere investigación',
  demo_only: 'Solo demo',
  not_triggered: 'Sin actividad disparada',
};

const RUN_STATUS_LABEL: Record<string, string> = {
  queued: 'En cola',
  running: 'En curso',
  completed: 'Completada',
  failed: 'Fallida',
  blocked: 'Bloqueada',
  cancelled: 'Cancelada',
};

type OperationTab = 'work' | 'workflow' | 'results';

function agentHarness(agent: { agentKey: string; role?: string }): HarnessType | null {
  if (isHarnessType(agent.role)) return agent.role;
  if (isHarnessType(agent.agentKey)) return agent.agentKey;
  return null;
}

export default function TeamAgentOperations({
  sessionId,
  agent,
  agents,
  activities,
  activitiesError,
  onOpenRuns,
}: {
  sessionId: string;
  agent: {
    agentKey: string;
    name: string;
    role?: string;
    status: 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';
  };
  /** S1 — equipo completo para atribuir sin mezclar especialistas. */
  agents: Array<{
    agentKey: string;
    name: string;
    role?: string;
    status: 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';
  }>;
  /** S1 — lectura compartida por la página (scope ya validado en servidor). */
  activities: HarnessActivityItem[];
  activitiesError?: string;
  onOpenRuns: () => void;
}) {
  const harness = agentHarness(agent);
  const agentCannotOperate = agent.status === 'error';
  const [readiness, setReadiness] = useState<HarnessReadiness | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<OperationTab>('work');
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [preflightActivity, setPreflightActivity] = useState<string | null>(null);
  const [resultDetail, setResultDetail] = useState<HarnessActivityItem | null>(null);
  const [resultLoading, setResultLoading] = useState(false);
  const [resultError, setResultError] = useState('');

  useEffect(() => {
    setTab('work');
    setSelectedResultId(null);
    setPreflightActivity(null);
  }, [agent.agentKey]);

  useEffect(() => {
    let live = true;
    const headers: Record<string, string> = DASHBOARD_TOKEN
      ? { 'x-dashboard-token': DASHBOARD_TOKEN }
      : {};
    async function load() {
      try {
        const contractsRes = await fetch(
          `/api/orchestration/harness-contracts?sessionId=${encodeURIComponent(sessionId)}`,
          { credentials: 'include', cache: 'no-store', headers },
        ).catch(() => null);
        if (!live) return;
        if (contractsRes?.ok && harness) {
          const body = await contractsRes.json().catch(() => ({}));
          const rows = Array.isArray(body?.harnesses) ? (body.harnesses as HarnessReadiness[]) : [];
          setReadiness(rows.find((entry) => entry.harnessType === harness) ?? null);
          setError('');
        }
      } catch {
        if (live) setError('No se pudo leer el contrato de este especialista.');
      }
    }
    void load();
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void load();
    }, 5_000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [sessionId, harness]);

  const availableActivities = useMemo(() => {
    if (readiness?.activities?.length) return readiness.activities.slice(0, 6);
    if (!harness) return [];
    return HARNESS_CATALOG[harness as keyof typeof HARNESS_CATALOG].activities.slice(0, 6).map((activity) => ({
      activity: activity.key,
      label: activity.label,
      status: 'not_triggered',
      humanNeeds: [] as string[],
    }));
  }, [harness, readiness]);

  // S1 — sólo el trabajo atribuido a este agente; nunca toda la sesión.
  const agentActivities = useMemo(
    () => pickAgentActivities(activities, agent.agentKey, agents),
    [activities, agent.agentKey, agents],
  );
  const running = agentActivities.filter(
    (activity) => activity.status === 'queued' || activity.status === 'running',
  );
  const completed = agentActivities.filter((activity) => activity.status === 'completed');
  const failed = agentActivities.filter(
    (activity) => activity.status === 'failed' || activity.status === 'blocked',
  );
  const { current: currentWork, lastResult } = pickCurrentAndLastResult(agentActivities);
  const selectedResult =
    completed.find((activity) => activity.activityId === selectedResultId) ?? completed[0] ?? null;
  const selectedResultActivityId = selectedResult?.activityId ?? null;

  // S3 — el resultado completo se pide sólo al abrir Resultados, no en el poll.
  useEffect(() => {
    if (tab !== 'results' || !selectedResultActivityId) {
      setResultDetail(null);
      setResultError('');
      return;
    }
    let live = true;
    setResultDetail(null);
    setResultLoading(true);
    setResultError('');
    fetch(
      `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&activityId=${encodeURIComponent(selectedResultActivityId)}`,
      { credentials: 'include', cache: 'no-store', headers: { ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}) } },
    )
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!live) return;
        if (!response.ok || body?.ok !== true || !body.activity) {
          setResultError('No se pudo leer el resultado completo.');
          return;
        }
        setResultDetail(body.activity as HarnessActivityItem);
      })
      .catch(() => {
        if (live) setResultError('No se pudo leer el resultado completo.');
      })
      .finally(() => {
        if (live) setResultLoading(false);
      });
    return () => {
      live = false;
    };
  }, [tab, selectedResultActivityId, sessionId]);

  const tabs: Array<{ id: OperationTab; label: string; count?: number }> = [
    { id: 'work', label: 'Trabajo', count: availableActivities.length + running.length + failed.length },
    { id: 'workflow', label: 'Workflow' },
    { id: 'results', label: 'Resultados', count: completed.length },
  ];

  return (
    <>
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-muted-foreground">
            Espacio de trabajo
          </p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>{displayAgentName(agent)}</h4>
          <p className="text-[11px] text-muted-foreground">
            {AGENT_STATUS_LABEL[agent.status] ?? agent.status}
            {harness
              ? ` · ${HARNESS_CATALOG[harness as keyof typeof HARNESS_CATALOG].label}`
              : agent.role === 'orchestrator'
                ? ' · Coordinación'
                : ' · Sin arnés'}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {currentWork
              ? `En curso: ${humanActivityName(currentWork)}`
              : lastResult
                ? `Último resultado: ${humanActivityName(lastResult)}`
                : 'Sin ejecución en curso.'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-1 border-b border-border/50 pb-2">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'rounded-full border px-3 py-1 text-[11px]',
              tab === item.id
                ? 'border-brand/40 bg-brand/15 text-foreground'
                : 'border-border/60 bg-background/30 text-muted-foreground hover:text-foreground'
            )}
          >
            {item.label}
            {typeof item.count === 'number' && item.count > 0 ? ` · ${item.count}` : ''}
          </button>
        ))}
      </div>

      {error || activitiesError ? (
        <p className="text-[10px] text-amber-200">{error || activitiesError}</p>
      ) : null}

      {tab === 'work' ? (
        <div className="space-y-3">
          <section>
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Disponibles</p>
              <span className="text-[10px] text-muted-foreground">Elige una para revisar el preflight</span>
            </div>
            {availableActivities.length ? (
              <ul className="mt-1 space-y-1">
                {availableActivities.map((activity) => (
                  <li key={activity.activity} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/25 px-2.5 py-1.5">
                    <span className="min-w-0 flex-1 truncate text-[11px] text-foreground">{activity.label}</span>
                    <span className="flex items-center gap-2">
                      <Pill
                        label={ACTIVITY_STATUS_LABEL[activity.status] ?? activity.status}
                        tone={activity.status === 'startable' ? 'success' : activity.status === 'needs_human' ? 'danger' : 'neutral'}
                      />
                      <button
                        type="button"
                        onClick={() => setPreflightActivity(activity.activity)}
                        disabled={!harness || agentCannotOperate}
                        className="text-[10px] text-brand hover:underline disabled:opacity-40"
                      >
                        Iniciar
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[10px] text-muted-foreground">
                {harness
                  ? 'Sin actividades disponibles en el contrato.'
                  : 'Avril coordina las actividades de la sesión.'}
              </p>
            )}
            {agentCannotOperate ? (
              <p className="mt-1 text-[10px] text-amber-200">
                El agente está en error; no se inician actividades nuevas hasta recuperarlo.
              </p>
            ) : null}
          </section>

          <section>
            <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">En ejecución</p>
            {running.length ? (
              <ul className="mt-1 space-y-1">
                {running.map((activity) => (
                  <li key={activity.activityId} className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/25 px-2.5 py-1.5">
                    <span className="truncate text-[11px] text-foreground">{humanActivityName(activity)}</span>
                    <Pill label={RUN_STATUS_LABEL[activity.status] ?? activity.status} tone="info" />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[10px] text-muted-foreground">Sin actividades en cola o en curso.</p>
            )}
          </section>

          <section>
            <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Completadas</p>
            {completed.length ? (
              <ul className="mt-1 space-y-1">
                {completed.slice(0, 5).map((activity) => (
                  <li key={activity.activityId} className="flex items-center justify-between gap-2 rounded-lg border border-border/50 bg-background/25 px-2.5 py-1.5">
                    <span className="truncate text-[11px] text-foreground">{humanActivityName(activity)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedResultId(activity.activityId);
                        setTab('results');
                      }}
                      className="shrink-0 text-[10px] text-brand hover:underline"
                    >
                      Ver resultado
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[10px] text-muted-foreground">Sin actividades completadas.</p>
            )}
          </section>

          {failed.length ? (
            <section>
              <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Con incidencias</p>
              <ul className="mt-1 space-y-1">
                {failed.slice(0, 3).map((activity) => (
                  <li key={activity.activityId} className="rounded-lg border border-rose-500/20 bg-rose-500/5 px-2.5 py-1.5">
                    <span className="block truncate text-[11px] text-foreground">{humanActivityName(activity)}</span>
                    <span className="block truncate text-[10px] text-rose-200">{activity.error || (RUN_STATUS_LABEL[activity.status] ?? activity.status)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === 'workflow' ? (
        <div className="space-y-2">
          <p className="text-[11px] text-foreground">Este agente aún no tiene workflows configurados.</p>
          <p className="text-[10px] text-muted-foreground">
            Workflow es una vista de estado: no se activa nada desde aquí. Las actividades reales están en Trabajo
            y su trazabilidad en Runs.
          </p>
        </div>
      ) : null}

      {tab === 'results' ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Resultados</p>
            <button type="button" onClick={onOpenRuns} className="text-[10px] text-brand hover:underline">
              Ver trazabilidad en Runs
            </button>
          </div>
          {completed.length > 1 ? (
            <div className="flex flex-wrap gap-1">
              {completed.slice(0, 4).map((activity) => (
                <button
                  key={activity.activityId}
                  type="button"
                  onClick={() => setSelectedResultId(activity.activityId)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-[10px]',
                    selectedResult?.activityId === activity.activityId
                      ? 'border-brand/40 bg-brand/15 text-foreground'
                      : 'border-border/60 text-muted-foreground'
                  )}
                >
                  {humanActivityName(activity)}
                </button>
              ))}
            </div>
          ) : null}
          {resultLoading ? (
            <p className="text-[10px] text-muted-foreground">Cargando resultado completo…</p>
          ) : resultError ? (
            <p className="text-[10px] text-amber-200">{resultError}</p>
          ) : null}
          {selectedResult ? (
            <ActivityResultsPanel activities={[resultDetail ?? selectedResult]} />
          ) : (
            <p className="text-[10px] text-muted-foreground">Sin resultados completados para este especialista.</p>
          )}
        </div>
      ) : null}
    </GlassPanel>
    {preflightActivity && harness ? (
      <TeamActivityPreflight
        sessionId={sessionId}
        agentKey={agent.agentKey}
        agentName={displayAgentName(agent)}
        harnessType={harness}
        activityKey={preflightActivity}
        onClose={() => setPreflightActivity(null)}
      />
    ) : null}
    </>
  );
}

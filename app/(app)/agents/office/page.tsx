'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import OfficeAgentChat from '@/src/components/office/OfficeAgentChat';
import RunsOverview from '@/src/components/office/RunsOverview';
import TasksBoard from '@/src/components/office/TasksBoard';
import AgentExtensionsPanel from '@/src/components/office/AgentExtensionsPanel';
import AgentMissionsPanel from '@/src/components/office/AgentMissionsPanel';
import ResearchProfilesPanel from '@/src/components/office/ResearchProfilesPanel';
import CompanyBlueprintCard from '@/src/components/office/CompanyBlueprintCard';
import { displayAgentKeyName, displayAgentName } from '@/src/lib/agentDisplay';
import TeamSetupCard from '@/src/components/office/TeamSetupCard';
import OfficeActivitySelector from '@/src/components/office/OfficeActivitySelector';
import OfficeVisualTeam from '@/src/components/office/OfficeVisualTeam';
import TeamAgentOperations from '@/src/components/office/TeamAgentOperations';
import { activeHarnessKeysFromAgents } from '@/src/modules/agents/activeTeam';
import { useSessionActivities } from '@/src/lib/useSessionActivities';
import BlueprintWorkspace from '@/src/components/blueprint/BlueprintWorkspace';
import DataWorkspace from '@/src/components/data/DataWorkspace';
import AddAgentDialog from '@/src/components/office/AddAgentDialog';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { SectionBackdrop } from '@/components/patterns/section-backdrop';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { readLastOfficeSessionId, rememberOfficeSessionId } from '@/src/lib/officeSessionMemory';
import type { SessionIntentions } from '@/src/lib/convexServer';
import { ORCHESTRATION_DEMO_SHARED_ORG } from '@/src/lib/orchestrationDemoScope';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type Session = {
  _id: string;
  organizationId?: string;
  chatId?: string;
  companyName?: string;
  chatTitle?: string;
  orchestratorAgentKey?: string;
  status: 'queued' | 'spawning' | 'active' | 'failed' | 'completed';
  spawnRequestId?: string;
  vpsRef?: string;
  containerRef?: string;
  error?: string;
  purpose?: string | null;
  createdAt: string;
  updatedAt: string;
};

type SessionSummary = Session & {
  chatTitle?: string;
  companyName?: string;
  agentCount?: number;
};

function companyLabel(session: { companyName?: string; chatTitle?: string } | null | undefined) {
  const raw = session?.companyName?.trim() || session?.chatTitle?.trim() || '';
  if (!raw) return 'Untitled company';
  // Client-side guard while older Convex rows still carry Venice template titles.
  if (/^#?\s*agent\s*brief\b/i.test(raw)) return 'Untitled company';
  return raw;
}

type Agent = {
  _id: string;
  agentKey: string;
  parentAgentKey?: string;
  name: string;
  role?: string;
  status: 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';
  x?: number;
  y?: number;
  meta?: unknown;
};

type EventItem = {
  _id: string;
  type: string;
  payload?: unknown;
  createdAt: string;
};



function statusTone(status: Session['status']) {
  switch (status) {
    case 'active':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'spawning':
    case 'queued':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
    case 'failed':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    default:
      return 'border-border/60 bg-surface/50 text-muted-foreground';
  }
}

function useAuthHeaders() {
  return useMemo<Record<string, string>>(() => {
    const headers: Record<string, string> = {};
    if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;
    return headers;
  }, []);
}

/** Prefer last-opened session, else newest company (API returns updatedAt desc). */
function pickDefaultSessionId(
  sessions: SessionSummary[],
  lastSessionId: string | null
): string | null {
  if (!sessions.length) return null;

  // DEMO: shared org — production should filter `sessions` by wallet user first.
  void ORCHESTRATION_DEMO_SHARED_ORG;

  const sorted = [...sessions].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );

  if (lastSessionId && sorted.some((s) => s._id === lastSessionId)) {
    return lastSessionId;
  }

  return sorted[0]?._id ?? null;
}

function useCompanySessions(authHeaders: Record<string, string>, reloadKey = '') {
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const res = await fetch('/api/orchestration/sessions?limit=50', {
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders,
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok) {
          // 429 = límite temporal del servidor: se reintenta solo en el próximo ciclo.
          if (res.status !== 429) {
            setError(data?.error?.message || 'Failed to load companies');
          }
          setSessions([]);
          return;
        }
        setSessions(Array.isArray(data.sessions) ? data.sessions : []);
        setError('');
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load companies');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [authHeaders, reloadKey]);

  return { sessions, loading, error };
}

function OfficeCompaniesSidebar({
  sessions,
  loading,
  error,
  activeSessionId,
  onSelect,
  onCollapse,
}: {
  sessions: SessionSummary[];
  loading: boolean;
  error: string;
  activeSessionId: string;
  onSelect: (sessionId: string) => void;
  onCollapse?: () => void;
}) {
  return (
    <aside className="flex h-full min-h-0 w-full flex-col border-r border-border/50 bg-surface/30">
      <div className="shrink-0 border-b border-border/50 px-3 py-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1">
            <p className="text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Sessions
            </p>
            <p className="text-xs text-muted-foreground">Sessions in your active workspace</p>
          </div>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Contraer sesiones"
              title="Contraer sesiones"
              className="hidden shrink-0 rounded-lg border border-border/70 p-1.5 text-muted-foreground hover:text-foreground xl:inline-flex"
            >
              <ChevronsLeft size={14} aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/40 px-3 py-2">
        <Link href="/start" className="text-[11px] text-brand hover:underline">
          + New session
        </Link>
      </div>

      {error && (
        <p className="mx-3 mt-3 shrink-0 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
          {error}
        </p>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 [scrollbar-gutter:stable]">
        {loading && sessions.length === 0 ? (
          <p className="px-2 py-3 text-xs text-muted-foreground">Loading…</p>
        ) : sessions.length === 0 ? (
          <div className="space-y-2 px-2 py-3 text-xs text-muted-foreground">
            <p>No office sessions yet.</p>
            <p className="text-[11px]">Create one via Form/Chat → Send to OpenClaw.</p>
          </div>
        ) : (
          <ul className="space-y-1">
            {sessions.map((session) => {
              const selected = session._id === activeSessionId;
              return (
                <li key={session._id}>
                  <button
                    type="button"
                    onClick={() => onSelect(session._id)}
                    className={cn(
                      'w-full rounded-xl border px-2.5 py-2.5 text-left transition-colors',
                      selected
                        ? 'border-brand/40 bg-brand/10'
                        : 'border-transparent bg-transparent hover:border-border/60 hover:bg-background/40'
                    )}
                  >
                    <p
                      className={cn(
                        'truncate text-sm font-heading',
                        selected ? 'text-foreground' : 'text-foreground/90'
                      )}
                    >
                      {companyLabel(session)}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                      {new Date(session.updatedAt).toLocaleString()}
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      <span
                        className={cn(
                          'rounded-full border px-1.5 py-0.5 text-[9px] font-heading uppercase tracking-wide',
                          statusTone(session.status)
                        )}
                      >
                        {session.status}
                      </span>
                      <span className="rounded-full border border-border/60 bg-surface/40 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                        {session.agentCount ?? 0} agents
                      </span>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}

function OfficeEmptyState({
  loading,
  onResumeLast,
}: {
  loading?: boolean;
  onResumeLast?: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <GlassPanel className="max-w-md space-y-4 p-6 text-center">
        <Eyebrow>Agent Office</Eyebrow>
        <div>
          <h2 className={cn(avrilTypography.display, 'text-2xl')}>
            {loading ? 'Opening your company…' : 'No companies yet'}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {loading
              ? 'Restoring your latest Agent Office session.'
              : 'Create one via Build from my idea → Send to OpenClaw. It will open here automatically next time.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onResumeLast && (
            <MarketingBrandButton label="Resume last" onClick={onResumeLast} className="!min-w-0" />
          )}
          <MarketingBrandButton label="Build from my idea" href="/start/idea" className="!min-w-0" />
        </div>
      </GlassPanel>
    </div>
  );
}
type OfficeView = 'office' | 'team' | 'tasks' | 'data' | 'runs';

const OFFICE_VIEWS: Array<{ id: OfficeView; label: string }> = [
  { id: 'office', label: 'Office' },
  { id: 'team', label: 'Team' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'data', label: 'Data' },
  { id: 'runs', label: 'Runs' },
];
const WIZARD_STEPS = [
  { title: 'Blueprint', hint: 'Contexto de la empresa' },
  { title: 'Intención', hint: 'Objetivo de la sesión' },
  { title: 'Equipo', hint: 'Especialistas activos' },
  { title: 'Actividad', hint: 'Primer trabajo' },
] as const;
type WizardStep = 0 | 1 | 2 | 3;
const WIZARD_STORAGE_PREFIX = 'avril-dashboard:office-wizard:v2:';

function wizardStorageKey(sessionId: string) {
  return `${WIZARD_STORAGE_PREFIX}${sessionId}`;
}

function WizardProgress({ step }: { step: WizardStep }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/60 bg-background/30 px-2.5 py-2">
      {WIZARD_STEPS.map((item, index) => (
        <div key={item.title} className="flex items-center gap-1.5">
          <span
            className={cn(
              'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-heading',
              index === step
                ? 'bg-brand text-black'
                : index < step
                  ? 'bg-mint text-black'
                  : 'border border-border/60 text-muted-foreground'
            )}
          >
            {index + 1}
          </span>
          <span className={cn('text-[10px]', index === step ? 'text-foreground' : 'text-muted-foreground')}>
            {item.title}
          </span>
          {index < WIZARD_STEPS.length - 1 ? <span className="text-muted-foreground/50">·</span> : null}
        </div>
      ))}
    </div>
  );
}

function OfficeSessionWorkspace({ sessionId }: { sessionId: string }) {
  const [session, setSession] = useState<Session | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedAgentKey, setSelectedAgentKey] = useState<string | null>(null);
  const [view, setView] = useState<OfficeView>('office');
  const [intentions, setIntentions] = useState<SessionIntentions | null>(null);
  const [intentionsLoading, setIntentionsLoading] = useState(false);
  const [intentionsError, setIntentionsError] = useState('');
  const [intentionDraft, setIntentionDraft] = useState('');
  const [editingIntention, setEditingIntention] = useState(false);
  const [savingIntention, setSavingIntention] = useState(false);
  const [chatDraft, setChatDraft] = useState<string | null>(null);
  const [conversationContext, setConversationContext] = useState<{ activityId: string; agentKey: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [connectionWarning, setConnectionWarning] = useState(false);
  const [showAddAgent, setShowAddAgent] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [wizardStep, setWizardStep] = useState<WizardStep>(0);
  const [wizardCompleted, setWizardCompleted] = useState(false);
  const [wizardReady, setWizardReady] = useState(false);
  const [teamChatOpen, setTeamChatOpen] = useState(true);
  const [teamChatExpanded, setTeamChatExpanded] = useState(false);
  const [operatingSummary, setOperatingSummary] = useState<{
    plans: number;
    activePlans: number;
    tasks: number;
    openTasks: number;
    doneTasks: number;
    objectives: number;
  } | null>(null);

  const authHeaders = useAuthHeaders();
  // S1 — lectura compartida por Team y el organigrama; el scope se valida en servidor.
  const {
    activities: sessionActivities,
    error: sessionActivitiesError,
  } = useSessionActivities(sessionId);

  useEffect(() => {
    let cancelled = false;
    if (!sessionId) return undefined;
    fetch(`/api/orchestration/tasks/summary?sessionId=${encodeURIComponent(sessionId)}`, {
      credentials: 'include',
      cache: 'no-store',
      headers: authHeaders,
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok && data?.ok) {
          setOperatingSummary({
            plans: Number(data.plans) || 0,
            activePlans: Number(data.activePlans) || 0,
            tasks: Number(data.tasks) || 0,
            openTasks: Number(data.openTasks) || 0,
            doneTasks: Number(data.doneTasks) || 0,
            objectives: Number(data.objectives) || 0,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, view, reloadNonce, authHeaders]);

  useEffect(() => {
    rememberOfficeSessionId(sessionId);
    setSelectedAgentKey(null);
    setStatusMessage('');
  }, [sessionId]);

  useEffect(() => {
    setWizardReady(false);
    try {
      const raw = window.localStorage.getItem(wizardStorageKey(sessionId));
      const parsed = raw ? JSON.parse(raw) : null;
      const savedStep = Number(parsed?.step);
      setWizardStep(
        savedStep === 1 || savedStep === 2 || savedStep === 3 ? savedStep : 0
      );
      setWizardCompleted(parsed?.completed === true);
    } catch {
      setWizardStep(0);
      setWizardCompleted(false);
    }
    setWizardReady(true);
  }, [sessionId]);

useEffect(() => {
    let active = true;

    let failures = 0;

    async function loadState() {
      // Con la pestaña en segundo plano no se refresca: evita gastar cupo.
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const res = await fetch(`/api/orchestration/session?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
          headers: authHeaders,
        });
        if (!active) return;

        // 429 es transitorio (protección del servidor): no se pinta como error.
        if (res.status === 429) {
          failures += 1;
          if (failures >= 5) setConnectionWarning(true);
          return;
        }

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          failures += 1;
          if (failures >= 5) setConnectionWarning(true);
          return;
        }

        failures = 0;
        setConnectionWarning(false);
        setSession(data.session ?? null);
        setAgents(Array.isArray(data.agents) ? data.agents : []);
        setEvents(Array.isArray(data.events) ? data.events : []);
        setStatusMessage('');
      } catch {
        if (!active) return;
        failures += 1;
        if (failures >= 5) setConnectionWarning(true);
      }
    }

    void loadState();
    const id = setInterval(loadState, 1200);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void loadState();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sessionId, authHeaders, reloadNonce]);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.agentKey === selectedAgentKey) ?? null,
    [agents, selectedAgentKey]
  );

  // Con equipo pero sin selección, abrir a Avril: es el interlocutor predeterminado.
  useEffect(() => {
    if (selectedAgentKey || agents.length === 0) return;
    const metaOf = (agent: Agent) =>
      agent.meta && typeof agent.meta === 'object' ? (agent.meta as Record<string, unknown>) : {};
    const configuredKey = session?.orchestratorAgentKey?.trim();
    const orchestrator =
      (configuredKey ? agents.find((agent) => agent.agentKey === configuredKey) : null) ??
      agents.find((agent) => agent.agentKey === 'swarm-strategy') ??
      agents.find((agent) => metaOf(agent).orchestrator === true) ??
      agents.find((agent) => agent.role === 'orchestrator');
    if (orchestrator) setSelectedAgentKey(orchestrator.agentKey);
  }, [agents, selectedAgentKey, session?.orchestratorAgentKey]);
  const orchestratorAgent = useMemo(() => {
    const metaOf = (agent: Agent) =>
      agent.meta && typeof agent.meta === 'object' ? (agent.meta as Record<string, unknown>) : {};
    const configuredKey = session?.orchestratorAgentKey?.trim();
    return (
      (configuredKey ? agents.find((agent) => agent.agentKey === configuredKey) : null) ??
      agents.find((agent) => agent.agentKey === 'swarm-strategy') ??
      agents.find((agent) => metaOf(agent).orchestrator === true) ??
      agents.find((agent) => agent.role === 'orchestrator') ??
      null
    );
  }, [agents, session?.orchestratorAgentKey]);

  const specialistAgents = agents.filter(
    (agent) => agent.role !== 'orchestrator' && agent.agentKey !== 'swarm-strategy'
  );
  // S1 — la membresía no se infiere del estado de la última ejecución: un
  // agente registrado sigue visible aunque su última actividad haya terminado.
  // Para operar sólo se excluye un agente en error explícito (carril no sano);
  // no se confunde con trabajo histórico completado.
  const executableSpecialists = specialistAgents.filter((agent) => agent.status !== 'error');
  const activeHarnesses = activeHarnessKeysFromAgents(executableSpecialists);
  const officeAgents = useMemo(() => {
    const next = new Map<string, Agent>();
    if (orchestratorAgent) next.set(orchestratorAgent.agentKey, orchestratorAgent);
    for (const agent of specialistAgents) next.set(agent.agentKey, agent);
    return [...next.values()];
  }, [orchestratorAgent, specialistAgents]);
  const visualAgents = useMemo(
    () => officeAgents.map((agent) => ({ ...agent, name: displayAgentName(agent) })),
    [officeAgents]
  );
  const hasTeam = specialistAgents.length > 0;
  const hasIntention = Boolean(intentions?.strategic?.trim());
  const hasPlan = (operatingSummary?.plans ?? 0) > 0 || (operatingSummary?.tasks ?? 0) > 0;
  const wizardCanContinue =
    wizardStep === 0 ? true : wizardStep === 1 ? hasIntention : wizardStep === 2 ? specialistAgents.length > 0 : true;

  const persistWizard = useCallback(
    (step: WizardStep, completed: boolean) => {
      setWizardStep(step);
      setWizardCompleted(completed);
      try {
        window.localStorage.setItem(
          wizardStorageKey(sessionId),
          JSON.stringify({ step, completed, updatedAt: new Date().toISOString() })
        );
      } catch {
        // localStorage puede estar bloqueado; el wizard sigue funcionando en memoria.
      }
    },
    [sessionId]
  );

  function advanceWizard() {
    if (!wizardCanContinue) return;
    if (wizardStep === 3) {
      persistWizard(3, true);
      setTeamChatOpen(true);
      setView('team');
      return;
    }
    persistWizard((wizardStep + 1) as WizardStep, false);
  }

  function previousWizard() {
    if (wizardStep === 0) return;
    persistWizard((wizardStep - 1) as WizardStep, false);
  }

  function selectTeamAgent(agentKey: string) {
    setSelectedAgentKey(agentKey);
    setTeamChatOpen(true);
  }

  const defaultChatPrompt = useMemo(() => {
    const goal = intentions?.strategic?.trim();
    if (!goal) {
      return 'Ayúdame a definir la intención estratégica de esta sesión. Hazme solo las preguntas necesarias y propón una formulación concreta. No actives el equipo ni ejecutes actividades todavía.';
    }
    if (!hasTeam) {
      return `Tengo esta intención general: “${goal}”. Antes de recomendar equipo, haz esto en orden:
1. Consulta el Company Blueprint de este workspace y dime qué sabemos y qué falta.
2. Si está vacío o falta la URL, pídeme únicamente la URL pública de mi empresa. No me pidas que explique toda la empresa ni lo que ya esté en el Blueprint.
3. Cuando te dé la URL, investígala con tus capacidades de lectura (web-fetch/You.com) y guarda en el Blueprint solo lo verificable: identidad, sitio, propuesta de valor, cliente ideal, productos, canales y lo que falte.
4. Devuélveme un resumen de lo que encontraste y lo que sigue siendo hipótesis o desconocido, para que yo pueda editar la tarjeta.
5. Después recomiéndame qué arneses activar y por qué.
No actives el equipo ni ejecutes actividades sin mi confirmación.`;
    }
    const team = specialistAgents.map((agent) => agent.name).join(', ');
    if (!hasPlan) {
      return `Tengo esta intención general: “${goal}”. El equipo activo es: ${team}. Construye un plan estratégico breve, objetivos medibles y las primeras tareas en Backlog. Revisa el Company Blueprint y los contratos antes de proponer. No ejecutes actividades.`;
    }
    return `Tengo esta intención general: “${goal}”. El equipo activo es: ${team}. Revisa el plan, las tareas y la evidencia actual; dime qué falta y propón el siguiente ajuste sin ejecutar actividades.`;
  }, [intentions?.strategic, hasTeam, hasPlan, specialistAgents]);

  const askOrchestrator = useCallback((prompt: string, context?: { activityId: string }) => {
    const orchestratorKey = orchestratorAgent?.agentKey ?? 'swarm-strategy';
    setChatDraft(prompt);
    setConversationContext(context ? { ...context, agentKey: orchestratorKey } : null);
    setSelectedAgentKey(orchestratorKey);
    setTeamChatOpen(true);
    setView('team');
  }, [orchestratorAgent?.agentKey]);

  async function setOrchestrator(agentKey: string | null) {
    if (!sessionId) return;
    const res = await fetch('/api/orchestration/agents/orchestrator', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ sessionId, agentKey }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      setStatusMessage(data?.error?.message || 'No se pudo cambiar el coordinador.');
      return;
    }
    setStatusMessage(
      agentKey ? `Coordinación de la sesión: ${displayAgentKeyName(agentKey)}.` : 'Avril (nativo).'
    );
    setReloadNonce((value) => value + 1);
  }

  const loadIntentions = useCallback(async () => {
    if (!sessionId) return;
    setIntentionsLoading(true);
    setIntentionsError('');
    try {
      const res = await fetch(`/api/orchestration/intentions?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders,
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) return; // transitorio: se reintenta al refrescar
      if (!res.ok || !data?.ok) {
        setIntentionsError(data?.error?.message || 'No se pudieron cargar las intenciones.');
        return;
      }
      setIntentions({ strategic: data.strategic ?? null, harness: data.harness ?? {}, updatedAt: data.updatedAt ?? null });
    } catch (error) {
      setIntentionsError(error instanceof Error ? error.message : 'Error de red');
    } finally {
      setIntentionsLoading(false);
    }
  }, [sessionId, authHeaders]);

  useEffect(() => {
    void loadIntentions();
  }, [loadIntentions]);

  useEffect(() => {
    if (!editingIntention) setIntentionDraft(intentions?.strategic ?? '');
  }, [intentions, editingIntention]);

  async function saveIntention() {
    const value = intentionDraft.trim();
    if (value.length < 3) return;
    setSavingIntention(true);
    try {
      const res = await fetch('/api/orchestration/intentions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ sessionId, strategic: value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setIntentionsError(data?.error?.message || 'No se pudo guardar la intención.');
        return;
      }
      setIntentions({ strategic: data.strategic ?? null, harness: data.harness ?? {}, updatedAt: data.updatedAt ?? null });
      setEditingIntention(false);
    } catch (error) {
      setIntentionsError(error instanceof Error ? error.message : 'Error de red');
    } finally {
      setSavingIntention(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <header className="shrink-0 space-y-3 border-b border-border/50 px-4 py-3 md:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className={cn(avrilTypography.display, 'truncate text-xl md:text-2xl')}>
              {session ? companyLabel(session) : 'Agent Office'}
            </h2>
            <p className="max-w-2xl truncate text-xs text-muted-foreground">
              {session?.purpose?.trim() || 'Sin propósito definido todavía.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {session && (
              <span
                className={cn(
                  'rounded-full border px-3 py-1 text-xs font-heading uppercase tracking-wide',
                  statusTone(session.status)
                )}
              >
                {session.status}
              </span>
            )}
          </div>
        </div>

        <nav className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none]" aria-label="Agent Office sections">
          {OFFICE_VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              aria-current={view === item.id ? 'page' : undefined}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 font-heading text-xs transition-colors',
                view === item.id
                  ? 'border-brand/40 bg-brand/15 text-brand'
                  : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      {connectionWarning && (
        <p className="mx-4 mt-3 rounded-lg border border-border/60 bg-surface/50 px-3 py-2 text-[11px] text-muted-foreground">
          Sin conexión con el servidor, reintentando…
        </p>
      )}

      {statusMessage && (
        <p className="mx-4 mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {statusMessage}
        </p>
      )}

      <div
        className={cn(
          'min-h-0 flex-1',
          view === 'team' ? 'overflow-hidden' : 'overflow-y-auto overscroll-contain [scrollbar-gutter:stable]'
        )}
      >
        {view === 'office' && (
          <div className="p-4 md:p-5">
            <div className="mx-auto w-full max-w-4xl space-y-4">
            {wizardReady && !wizardCompleted ? <WizardProgress step={wizardStep} /> : null}
            {wizardCompleted ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-3 py-2">
                <p className="text-[11px] text-emerald-100">Configuración completada. Las tarjetas quedan expuestas para editarlas cuando quieras.</p>
                <button
                  type="button"
                  onClick={() => { setTeamChatOpen(true); setView('team'); }}
                  className="rounded-full border border-emerald-400/30 px-3 py-1 text-[10px] text-emerald-100"
                >
                  Abrir Team
                </button>
              </div>
            ) : null}
            {wizardCompleted || wizardStep === 0 ? (
              <CompanyBlueprintCard sessionId={sessionId} onAskOrchestrator={askOrchestrator} />
            ) : null}

            {/* 2. Dirección estratégica */}
            {wizardCompleted || wizardStep === 1 ? (
            <details
              className="rounded-2xl border border-border/60 bg-background/20"
              {...(wizardCompleted || wizardStep === 1 || !hasIntention ? { open: true } : {})}
            >
              <summary className="cursor-pointer px-4 py-3 text-xs font-medium text-foreground">
                Intención estratégica
              </summary>
            <div
              id="session-intention"
              className="space-y-3 rounded-2xl border p-5"
              style={{ backgroundColor: 'var(--sem-mint-soft)', borderColor: 'var(--sem-mint-line)' }}
            >
              <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-mint-text">
                2 · Dirección estratégica
              </p>

              {!hasIntention && !editingIntention ? (
                <>
                  <h3 className={cn(avrilTypography.display, 'text-xl text-foreground md:text-2xl')}>
                    ¿Qué vamos a conseguir?
                  </h3>
                  <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    Define el objetivo de esta sesión a partir del contexto del Blueprint. Avril ya está disponible; el equipo se completa después.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingIntention(true)}
                      className="rounded-full border border-mint bg-mint px-4 py-1.5 font-heading text-xs font-semibold text-black transition-opacity hover:opacity-90"
                    >
                      Definir intención
                    </button>
                  </div>
                </>
              ) : editingIntention ? (
                <>
                  <h3 className={cn(avrilTypography.display, 'text-lg')}>
                    {hasIntention ? 'Modificar la intención' : '¿Qué vamos a conseguir?'}
                  </h3>
                  <textarea
                    value={intentionDraft}
                    onChange={(event) => setIntentionDraft(event.target.value)}
                    rows={3}
                    maxLength={600}
                    placeholder="Ejemplo: conseguir los primeros 10 clientes de Avril en México."
                    className="w-full rounded-xl border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50"
                  />
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={savingIntention || intentionDraft.trim().length < 3}
                      onClick={() => void saveIntention()}
                      className="rounded-full border border-mint bg-mint px-4 py-1.5 font-heading text-xs font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      {savingIntention ? 'Guardando…' : 'Guardar intención'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingIntention(false);
                        setIntentionDraft(intentions?.strategic ?? '');
                      }}
                      className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Cancelar
                    </button>
                    <span className="text-[11px] text-muted-foreground">{intentionDraft.trim().length}/600</span>
                  </div>
                </>
              ) : (
                <>
                  <h3 className="text-lg leading-relaxed text-foreground">{intentions?.strategic}</h3>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingIntention(true)}
                      className="rounded-full border border-mint-line px-3 py-1.5 font-heading text-xs text-mint-text hover:bg-mint-soft"
                    >
                      Modificar
                    </button>
                    {intentions?.updatedAt && (
                      <span className="text-[11px] text-muted-foreground">
                        Actualizada {new Date(intentions.updatedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                  {Object.keys(intentions?.harness ?? {}).length > 0 && (
                    <div className="space-y-1 border-t border-border/50 pt-2">
                      <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                        Intenciones individuales
                      </p>
                      <ul className="space-y-1">
                        {Object.entries(intentions?.harness ?? {}).map(([harness, body]) => (
                          <li key={harness} className="text-xs text-muted-foreground">
                            <span className="font-heading text-foreground/80">{harness}</span> · {body}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}

              {intentionsError && (
                <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {intentionsError}
                </p>
              )}
            </div>

            </details>
            ) : null}

            {wizardCompleted || wizardStep === 2 ? (
            hasIntention ? (
              <TeamSetupCard
                sessionId={sessionId}
                agents={agents.map((agent) => ({
                  agentKey: agent.agentKey,
                  name: agent.name,
                  role: agent.role ?? '',
                  status: agent.status,
                }))}
                intention={intentions?.strategic ?? ''}
                onChanged={() => setReloadNonce((value) => value + 1)}
                onOpenTeam={() => setView('team')}
              />
            ) : (
              <p className="rounded-xl border border-border/60 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground">
                Define la intención estratégica para configurar el equipo.
              </p>
            )
            ) : null}

            {wizardCompleted || wizardStep === 3 ? (
            hasIntention && activeHarnesses.length > 0 ? (
              <OfficeActivitySelector
                sessionId={sessionId}
                activeHarnesses={activeHarnesses}
                intention={intentions?.strategic ?? ''}
                onTalkToAvril={() =>
                  askOrchestrator(
                    'No veo una actividad recomendada para esta intención. Ayúdame a decidir el siguiente paso sin ejecutar nada.'
                  )
                }
                onReviewResults={(prompt, activityId) =>
                  askOrchestrator(prompt, { activityId })
                }
              />
            ) : (
              <p className="rounded-xl border border-border/60 bg-background/30 px-3 py-2 text-[11px] text-muted-foreground">
                Activa al menos un especialista para empezar a trabajar.
              </p>
            )
            ) : null}

            {!wizardCompleted ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-3">
                <button
                  type="button"
                  onClick={previousWizard}
                  disabled={wizardStep === 0}
                  className="rounded-full border border-border/60 bg-background/40 px-3 py-1.5 text-[11px] text-muted-foreground disabled:opacity-40"
                >
                  Anterior
                </button>
                <p className="text-[10px] text-muted-foreground">
                  Paso {wizardStep + 1} de {WIZARD_STEPS.length}
                  {wizardStep === 3
                    ? ' · Puedes finalizar sin iniciar una actividad; no se crea ninguna ejecución.'
                    : ''}
                </p>
                <button
                  type="button"
                  onClick={advanceWizard}
                  disabled={!wizardCanContinue}
                  className="rounded-full border border-brand/40 bg-brand/15 px-4 py-1.5 font-heading text-[11px] text-foreground disabled:opacity-40"
                >
                  {wizardStep === 3 ? 'Finalizar y abrir Team' : 'Continuar'}
                </button>
              </div>
            ) : null}

            <details className="rounded-xl border border-border/50 bg-background/20">
              <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
                Configuración avanzada: Blueprint, misiones y presupuestos
              </summary>
              <div className="space-y-4 border-t border-border/50 p-3">
                <BlueprintWorkspace sessionId={sessionId} />
                <AgentMissionsPanel sessionId={sessionId} />
                <ResearchProfilesPanel />
                <GlassPanel className="space-y-3 p-4">
                  <h4 className={cn(avrilTypography.card, 'text-sm')}>Quién coordina la sesión</h4>
                  <p className="text-xs text-muted-foreground">
                    Actual: {session?.orchestratorAgentKey
                      ? displayAgentName(
                          agents.find((agent) => agent.agentKey === session.orchestratorAgentKey) ?? {
                            agentKey: session.orchestratorAgentKey,
                            name: session.orchestratorAgentKey,
                          }
                        )
                      : 'Avril'}
                  </p>
                  <button
                    type="button"
                    disabled={!session?.orchestratorAgentKey}
                    onClick={() => void setOrchestrator(null)}
                    className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                  >
                    Usar Avril (nativo)
                  </button>
                </GlassPanel>
              </div>
            </details>
            </div>
          </div>
        )}

        {view === 'team' && (
          <div className="flex h-full min-h-0 flex-col lg:flex-row">
            <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-4 md:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] text-muted-foreground">
                  Selecciona un agente en el organigrama para abrir su espacio de trabajo.
                </p>
                <MarketingBrandButton
                  label="Añadir agente"
                  onClick={() => setShowAddAgent(true)}
                  className="!min-w-0"
                />
              </div>

              <OfficeVisualTeam
                sessionId={sessionId}
                agents={visualAgents}
                activities={sessionActivities}
                orchestratorAgentKey={session?.orchestratorAgentKey ?? orchestratorAgent?.agentKey ?? null}
                selectedAgentKey={selectedAgentKey}
                onSelectAgent={selectTeamAgent}
              />

              {selectedAgent ? (
                <TeamAgentOperations
                  sessionId={sessionId}
                  agent={selectedAgent}
                  agents={agents}
                  activities={sessionActivities}
                  activitiesError={sessionActivitiesError}
                  onOpenRuns={() => setView('runs')}
                />
              ) : (
                <GlassPanel className="space-y-2 p-4">
                  <p className="text-sm text-foreground">Todavía no hay agentes en la sesión.</p>
                  <p className="text-[11px] text-muted-foreground">
                    Añade a Avril y a los especialistas para constituir el equipo.
                  </p>
                </GlassPanel>
              )}

              <details className="rounded-xl border border-border/50 bg-background/20">
                <summary className="cursor-pointer px-3 py-2 text-[11px] text-muted-foreground">
                  Configuración avanzada y trazabilidad
                </summary>
                <div className="space-y-4 border-t border-border/50 p-3">
                  {selectedAgent ? (
                    <AgentExtensionsPanel sessionId={sessionId} agentKey={selectedAgent.agentKey} />
                  ) : null}
                </div>
              </details>
            </div>

            <aside
              className={cn(
                'min-h-[420px] w-full shrink-0 flex-col border-t border-border/50 bg-background/20',
                'lg:min-h-0 lg:border-l lg:border-t-0',
                teamChatExpanded ? 'lg:w-[620px]' : 'lg:w-[380px]',
                // S2 — contraer no desmonta el chat: conserva hilo, borradores y
                // propuestas en vuelo; sólo se oculta visualmente.
                teamChatOpen ? 'flex' : 'hidden',
              )}
            >
                <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3 py-2">
                  <p className="truncate text-xs font-medium text-foreground">
                    Chat con {selectedAgent ? displayAgentName(selectedAgent) : 'Avril'}
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setTeamChatExpanded((value) => !value)}
                      className="text-[10px] text-brand hover:underline"
                    >
                      {teamChatExpanded ? 'Reducir' : 'Ampliar'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTeamChatOpen(false)}
                      className="text-[10px] text-muted-foreground hover:text-foreground"
                    >
                      Contraer
                    </button>
                  </div>
                </div>
                <div id="office-agent-chat" className="min-h-0 flex-1">
                  <OfficeAgentChat
                    agents={agents.map((agent) => ({
                      agentKey: agent.agentKey,
                      name: agent.name,
                      role: agent.role,
                      status: agent.status,
                    }))}
                    sessionId={sessionId}
                    selectedAgentKey={selectedAgentKey}
                    onSelectAgent={selectTeamAgent}
                    draft={chatDraft}
                    starterPrompt={defaultChatPrompt}
                    onDraftConsumed={() => setChatDraft(null)}
                    conversationContext={conversationContext}
                    onConversationContextConsumed={() => setConversationContext(null)}
                    draftScope={`${session?.organizationId ?? 'org'}:${sessionId}`}
                  />
                </div>
            </aside>
            {!teamChatOpen ? (
              <button
                type="button"
                onClick={() => setTeamChatOpen(true)}
                className="w-10 shrink-0 border-l border-border/50 bg-background/20 text-[10px] text-muted-foreground hover:text-foreground"
                title="Abrir chat"
              >
                Chat
              </button>
            ) : null}
          </div>
        )}

        {view === 'tasks' && (
          <div className="p-4 md:p-5">
            <TasksBoard sessionId={sessionId} />
          </div>
        )}

        {view === 'data' && (
          <div className="p-4 md:p-5">
            <DataWorkspace />
          </div>
        )}

        {view === 'runs' && (
          <RunsOverview sessionId={sessionId} agents={agents} events={events} />
        )}
      </div>

      {showAddAgent && (
        <AddAgentDialog
          sessionId={sessionId}
          orchestratorAgentKey={session?.orchestratorAgentKey ?? null}
          onClose={() => setShowAddAgent(false)}
          onChanged={() => setReloadNonce((value) => value + 1)}
        />
      )}
    </div>
  );
}

function AgentOfficePageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const sessionId = searchParams.get('sessionId')?.trim() || '';
  const authHeaders = useAuthHeaders();

  const { sessions, loading, error } = useCompanySessions(authHeaders, sessionId);
  const [lastSessionId, setLastSessionId] = useState<string | null>(null);
  const [sidebarOpenMobile, setSidebarOpenMobile] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [autoOpenAttempted, setAutoOpenAttempted] = useState(false);

  useEffect(() => {
    setLastSessionId(readLastOfficeSessionId());
    try {
      setSidebarCollapsed(window.localStorage.getItem('avril-dashboard:office-sidebar-collapsed') === '1');
    } catch {
      // ignore
    }
  }, [sessionId]);

  function toggleSidebar() {
    setSidebarCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem('avril-dashboard:office-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  // Si el workspace activo cambió, el `sessionId` de la URL puede pertenecer a
  // la organización anterior. Nunca dejamos la página consultando una sesión
  // ajena: se sustituye por una sesión válida del workspace o por el selector.
  useEffect(() => {
    if (!sessionId || loading) return;
    if (sessions.some((session) => String(session._id) === String(sessionId))) return;
    const fallback = pickDefaultSessionId(sessions, null);
    router.replace(
      fallback
        ? `/agents/office?sessionId=${encodeURIComponent(fallback)}`
        : '/agents/office'
    );
  }, [sessionId, loading, sessions, router]);

  // Default: open last / best company in the agents workspace (no empty picker).
  useEffect(() => {
    if (sessionId || loading || autoOpenAttempted) return;
    setAutoOpenAttempted(true);
    const defaultId = pickDefaultSessionId(sessions, readLastOfficeSessionId());
    if (!defaultId) return;
    rememberOfficeSessionId(defaultId);
    router.replace(`/agents/office?sessionId=${encodeURIComponent(defaultId)}`);
  }, [sessionId, loading, sessions, autoOpenAttempted, router]);

  function openSession(nextId: string) {
    rememberOfficeSessionId(nextId);
    setSidebarOpenMobile(false);
    router.push(`/agents/office?sessionId=${encodeURIComponent(nextId)}`);
  }

  const showLoadingEmpty = !sessionId && (loading || (!autoOpenAttempted && sessions.length > 0));

  return (
    <SectionBackdrop className="avril-marketing flex h-[calc(100dvh-5rem)] min-h-0 flex-col overflow-hidden md:h-[calc(100dvh-6.5rem)]">
      <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/30 xl:flex-row">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3 py-2 xl:hidden">
          <button
            type="button"
            onClick={() => setSidebarOpenMobile((v) => !v)}
            className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground transition-colors hover:text-foreground"
          >
            {sidebarOpenMobile ? 'Hide sessions' : 'Sessions'}
          </button>
          {sessionId ? (
            <p className="truncate font-mono text-[10px] text-muted-foreground">{sessionId.slice(0, 16)}…</p>
          ) : (
            <p className="text-xs text-muted-foreground">Opening company…</p>
          )}
        </div>

        {sidebarCollapsed && (
          <div className="hidden w-[52px] shrink-0 flex-col items-center gap-3 border-r border-border/50 bg-surface/30 py-3 xl:flex">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Expandir sesiones"
              title="Expandir sesiones"
              className="rounded-lg border border-border/70 p-1.5 text-muted-foreground hover:text-foreground"
            >
              <ChevronsRight size={14} aria-hidden />
            </button>
            <span
              className="text-[10px] font-heading uppercase tracking-[0.24em] text-muted-foreground"
              style={{ writingMode: 'vertical-rl' }}
            >
              Sessions
            </span>
          </div>
        )}

        <div
          className={cn(
            'min-h-0',
            sidebarCollapsed ? 'xl:hidden' : 'xl:flex xl:h-full xl:w-[260px] xl:shrink-0',
            sidebarOpenMobile ? 'flex max-h-[36vh] shrink-0 xl:max-h-none xl:h-full' : 'hidden xl:flex'
          )}
        >
          <OfficeCompaniesSidebar
            sessions={sessions}
            loading={loading}
            error={error}
            activeSessionId={sessionId}
            onSelect={openSession}
            onCollapse={toggleSidebar}
          />
        </div>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {sessionId ? (
            <OfficeSessionWorkspace sessionId={sessionId} />
          ) : (
            <OfficeEmptyState
              loading={showLoadingEmpty}
              onResumeLast={
                lastSessionId
                  ? () => {
                      openSession(lastSessionId);
                    }
                  : undefined
              }
            />
          )}
        </div>
      </div>
    </SectionBackdrop>
  );
}

export default function AgentOfficePage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted-foreground">Loading office…</div>}>
      <AgentOfficePageContent />
    </Suspense>
  );
}

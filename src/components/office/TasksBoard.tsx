'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { CheckCircle2, CircleAlert, Clock3, Plus, Search, Tag, UserRound, X } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import type { BoardColumn, BoardData, BoardObjective, BoardTask } from '@/src/lib/tasksServer';

type AssigneeOption = { value: string; label: string; kind: 'agent' | 'human' };

const PRIORITY: Record<string, { label: string; className: string }> = {
  urgent: { label: 'Urgente', className: 'border-rose-400/40 bg-rose-400/10 text-rose-200' },
  high: { label: 'Alta', className: 'border-amber-400/40 bg-amber-400/10 text-amber-200' },
  medium: { label: 'Media', className: 'border-sky-400/30 bg-sky-400/10 text-sky-200' },
  low: { label: 'Baja', className: 'border-border/60 bg-surface/50 text-muted-foreground' },
};

function initials(label: string) {
  return label
    .replace(/^0x/, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

type TaskScope = 'all' | 'agent' | 'orchestrator';

export default function TasksBoard({
  sessionId,
  scope = 'all',
  focusAgentKey,
  embedded = false,
}: {
  sessionId: string;
  /** `agent` limita al especialista; `orchestrator` muestra el trabajo general de Avril. */
  scope?: TaskScope;
  focusAgentKey?: string | null;
  embedded?: boolean;
}) {
  const [token, setToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [newColumn, setNewColumn] = useState('');
  const [addingColumn, setAddingColumn] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterAssignee, setFilterAssignee] = useState('all');
  const [draft, setDraft] = useState({ title: '', description: '', priority: 'medium', assignee: '', columnId: '', labels: '', criteria: '' });
  const [createDraft, setCreateDraft] = useState({
    title: '',
    description: '',
    priority: 'medium',
    assignee: '',
    columnId: '',
    objectiveId: '',
    labels: '',
    criteria: '',
  });
  const [comment, setComment] = useState('');
  const [evidenceLabel, setEvidenceLabel] = useState('');
  const [evidenceRef, setEvidenceRef] = useState('');
  const [metricDraft, setMetricDraft] = useState<Record<string, string>>({});
  const detailRef = useRef<HTMLDivElement | null>(null);

  const loadToken = useCallback(async () => {
    setTokenError(null);
    try {
      const res = await fetch(`/api/orchestration/tasks/token?sessionId=${encodeURIComponent(sessionId)}`, {
        credentials: 'include',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? 'No se pudo abrir el tablero.');
      setToken(data.token);
    } catch (cause) {
      setTokenError(cause instanceof Error ? cause.message : 'No se pudo abrir el tablero.');
    }
  }, [sessionId]);

  useEffect(() => {
    void loadToken();
  }, [loadToken]);

  const query = useQuery(api.tasks.getBoardServer, token ? { token } : 'skip');
  const board = query as BoardData | { ok: false; code: string } | undefined;
  const validBoard = board && board.ok ? board : undefined;

  useEffect(() => {
    if (board && board.ok === false && board.code === 'TOKEN_EXPIRED') void loadToken();
  }, [board, loadToken]);

  const detailQuery = useQuery(
    api.tasks.getTaskDetailServer,
    token && selectedTaskId ? { token, taskId: selectedTaskId as any } : 'skip'
  );
  const detail = detailQuery as any;

  const taskById = useMemo(() => {
    const map = new Map<string, BoardTask>();
    for (const task of validBoard?.tasks ?? []) map.set(task._id, task);
    return map;
  }, [validBoard?.tasks]);

  const assignees = useMemo<AssigneeOption[]>(() => {
    if (!validBoard) return [];
    return [
      ...validBoard.agents.map((agent) => ({
        value: `agent:${agent.agentKey}`,
        label: agent.name || agent.agentKey,
        kind: 'agent' as const,
      })),
      ...validBoard.members
        .filter((member) => member.address)
        .map((member) => ({
          value: `human:${member.address}`,
          label: member.email || shortAddress(member.address),
          kind: 'human' as const,
        })),
    ];
  }, [validBoard]);

  const assigneeLabel = (task: BoardTask) => {
    if (task.assigneeKind === 'agent' && task.assigneeAgentKey) {
      return validBoard?.agents.find((agent) => agent.agentKey === task.assigneeAgentKey)?.name ?? task.assigneeAgentKey;
    }
    if (task.assigneeKind === 'human' && task.assigneeAddress) {
      return validBoard?.members.find((member) => member.address === task.assigneeAddress)?.email ?? shortAddress(task.assigneeAddress);
    }
    return null;
  };

  const filteredTasks = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (validBoard?.tasks ?? []).filter((task) => {
      if (needle && !`${task.title} ${task.description ?? ''} ${task.labels.join(' ')}`.toLowerCase().includes(needle)) return false;
      if (scope === 'agent' && focusAgentKey) {
        const assigned = task.assigneeAgentKey === focusAgentKey;
        const collaborates = task.collaborators.some(
          (collaborator) => collaborator.kind === 'agent' && collaborator.agentKey === focusAgentKey
        );
        if (!assigned && !collaborates) return false;
      }
      if (scope === 'orchestrator' && focusAgentKey) {
        const fromOrchestrator =
          task.assigneeAgentKey === focusAgentKey ||
          task.createdBy === focusAgentKey ||
          (!task.assigneeAgentKey && !task.assigneeAddress);
        if (!fromOrchestrator) return false;
      }
      if (filterAssignee === 'unassigned') return !task.assigneeKind;
      if (filterAssignee.startsWith('agent:') && task.assigneeAgentKey !== filterAssignee.slice(6)) return false;
      if (filterAssignee.startsWith('human:') && task.assigneeAddress !== filterAssignee.slice(6)) return false;
      return true;
    });
  }, [validBoard?.tasks, search, filterAssignee, scope, focusAgentKey]);

  const tasksByColumn = useMemo(() => {
    const map = new Map<string, BoardTask[]>();
    for (const column of validBoard?.columns ?? []) map.set(column.key, []);
    for (const task of filteredTasks) {
      const list = map.get(task.columnId) ?? [];
      list.push(task);
      map.set(task.columnId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const order = { urgent: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
        return (order[a.priority] ?? 9) - (order[b.priority] ?? 9);
      });
    }
    return map;
  }, [validBoard?.columns, filteredTasks]);

  const currentPlan = validBoard?.plans[0] ?? null;

  useEffect(() => {
    if (!detail?.task) return;
    setDraft({
      title: detail.task.title,
      description: detail.task.description ?? '',
      priority: detail.task.priority,
      assignee: detail.task.assigneeKind
        ? `${detail.task.assigneeKind}:${detail.task.assigneeKind === 'agent' ? detail.task.assigneeAgentKey : detail.task.assigneeAddress}`
        : '',
      columnId: detail.task.columnId,
      labels: (detail.task.labels ?? []).join(', '),
      criteria: (detail.task.acceptanceCriteria ?? []).join('\n'),
    });
    // El formulario se reinicia al cambiar de tarea; no en cada comentario/edición externa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.task?._id]);

  const run = useCallback(
    async (payload: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch('/api/orchestration/tasks', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, ...payload }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data?.ok === false) throw new Error(data?.error?.message ?? 'No se pudo guardar.');
        return data;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'No se pudo guardar.');
        return null;
      } finally {
        setBusy(false);
      }
    },
    [sessionId]
  );

  const applyAssignee = (value: string) => {
    if (!value) return { clearAssignee: true };
    const [kind, ...rest] = value.split(':');
    const target = rest.join(':');
    return kind === 'agent'
      ? { assigneeKind: 'agent', assigneeAgentKey: target }
      : { assigneeKind: 'human', assigneeAddress: target };
  };

  const createTask = async () => {
    if (!createDraft.title.trim()) return;
    const result = await run({
      action: 'create',
      title: createDraft.title,
      description: createDraft.description,
      priority: createDraft.priority,
      columnId: createDraft.columnId || validBoard?.primaryColumnId,
      objectiveId: createDraft.objectiveId || undefined,
      ...(createDraft.assignee ? applyAssignee(createDraft.assignee) : {}),
      labels: createDraft.labels.split(',').map((item) => item.trim()).filter(Boolean),
      acceptanceCriteria: createDraft.criteria.split('\n').map((item) => item.trim()).filter(Boolean),
    });
    if (result) {
      setCreateOpen(false);
      setCreateDraft({ title: '', description: '', priority: 'medium', assignee: '', columnId: '', objectiveId: '', labels: '', criteria: '' });
    }
  };

  const saveDetail = async () => {
    if (!selectedTaskId) return;
    const result = await run({
      action: 'update',
      taskId: selectedTaskId,
      title: draft.title,
      description: draft.description,
      priority: draft.priority,
      columnId: draft.columnId,
      labels: draft.labels.split(',').map((item) => item.trim()).filter(Boolean),
      acceptanceCriteria: draft.criteria.split('\n').map((item) => item.trim()).filter(Boolean),
      ...(draft.assignee ? applyAssignee(draft.assignee) : { clearAssignee: true }),
    });
    if (result) setError(null);
  };

  const toggleBlocker = async (blocker: any) => {
    if (!selectedTaskId || !detail?.task) return;
    const blockers = (detail.task.blockers ?? []).map((entry: any) =>
      (entry.id ?? entry.label) === (blocker.id ?? blocker.label) ? { ...entry, resolved: !entry.resolved } : entry
    );
    await run({ action: 'update', taskId: selectedTaskId, blockers });
  };

  const addBlocker = async () => {
    if (!selectedTaskId || !detail?.task) return;
    const label = window.prompt('¿Qué bloquea la tarea?');
    if (!label?.trim()) return;
    const blockers = [
      ...(detail.task.blockers ?? []),
      { id: `blk_${Date.now().toString(36)}`, label: label.trim(), kind: 'manual', resolved: false },
    ];
    await run({ action: 'update', taskId: selectedTaskId, blockers });
  };

  const updateMetric = async (objective: BoardObjective) => {
    const raw = metricDraft[objective._id];
    const value = Number(raw);
    if (!Number.isFinite(value)) return;
    const result = await run({
      action: 'metric',
      objectiveId: objective._id,
      value,
      source: 'manual',
      evidence: 'Actualización manual desde Kanban',
    });
    if (result) setMetricDraft((current) => ({ ...current, [objective._id]: '' }));
  };

  if (tokenError) {
    return (
      <div className="mx-auto w-full max-w-3xl p-4 md:p-6">
        <GlassPanel className="space-y-3 p-6">
          <h4 className={cn(avrilTypography.card, 'text-sm')}>Operaciones</h4>
          <p className="text-sm text-muted-foreground">{tokenError}</p>
          <button className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-xs text-brand" onClick={() => void loadToken()}>
            Reintentar
          </button>
        </GlassPanel>
      </div>
    );
  }

  if (!token || !board) {
    return <div className="p-6 text-sm text-muted-foreground">Abriendo tablero operativo…</div>;
  }

  if (!validBoard) {
    return (
      <div className="p-6 text-sm text-muted-foreground">
        El tablero no está disponible. <button className="text-brand underline" onClick={() => void loadToken()}>Reintentar</button>
      </div>
    );
  }

  return (
    <div className={cn('flex h-full min-h-0 flex-col gap-3', embedded ? 'p-0' : 'p-3 md:p-4')}>
      <GlassPanel className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-heading text-[10px] uppercase tracking-[0.22em] text-muted-foreground">Operaciones · Kanban</p>
            <h4 className={cn(avrilTypography.card, 'mt-0.5 text-base')}>{currentPlan ? currentPlan.title : 'Tablero de la sesión'}</h4>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {currentPlan
                ? `Plan v${currentPlan.version} · ${currentPlan.status === 'active' ? 'activo' : 'propuesto'}`
                : 'Las tareas son la fuente de verdad; el tablero es su representación.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {currentPlan && currentPlan.status !== 'active' && (
              <button
                className="rounded-full border border-emerald-400/40 bg-emerald-400/10 px-3 py-1.5 text-[11px] text-emerald-200"
                onClick={() => void run({ action: 'activatePlan', planId: currentPlan._id })}
                disabled={busy}
              >
                Activar plan
              </button>
            )}
            {currentPlan && (
              <button className="rounded-full border border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground" onClick={() => setPlanOpen((value) => !value)}>
                {planOpen ? 'Ocultar plan' : 'Ver plan'}
              </button>
            )}
            <button
              className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-[11px] text-brand"
              onClick={() => {
                setCreateDraft((current) => ({ ...current, columnId: validBoard.primaryColumnId }));
                setCreateOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" /> Nueva tarea
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-w-[180px] flex-1 items-center gap-1.5 rounded-full border border-border/60 bg-surface/40 px-3 py-1.5 text-[11px] text-muted-foreground">
            <Search className="h-3.5 w-3.5" />
            <input
              className="w-full bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
              placeholder="Buscar tareas, etiquetas…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <select
            className="rounded-full border border-border/60 bg-surface/40 px-3 py-1.5 text-[11px] text-muted-foreground outline-none"
            value={filterAssignee}
            onChange={(event) => setFilterAssignee(event.target.value)}
          >
            <option value="all">Todo el equipo</option>
            <option value="unassigned">Sin responsable</option>
            {assignees.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            {addingColumn ? (
              <>
                <input
                  autoFocus
                  className="w-32 rounded-full border border-border/60 bg-surface/40 px-2.5 py-1.5 text-[11px] outline-none"
                  placeholder="Columna"
                  value={newColumn}
                  onChange={(event) => setNewColumn(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && newColumn.trim()) {
                      void run({ action: 'column', label: newColumn }).then((result) => {
                        if (result) { setNewColumn(''); setAddingColumn(false); }
                      });
                    }
                    if (event.key === 'Escape') setAddingColumn(false);
                  }}
                />
                <button
                  className="rounded-full border border-brand/40 bg-brand/15 px-2.5 py-1 text-[10px] text-brand disabled:opacity-40"
                  disabled={!newColumn.trim()}
                  onClick={() => {
                    void run({ action: 'column', label: newColumn }).then((result) => {
                      if (result) { setNewColumn(''); setAddingColumn(false); }
                    });
                  }}
                >
                  Crear
                </button>
                <button className="text-[11px] text-muted-foreground" onClick={() => setAddingColumn(false)}>Cancelar</button>
              </>
            ) : (
              <button className="rounded-full border border-dashed border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground" onClick={() => setAddingColumn(true)}>
                + Columna
              </button>
            )}
          </div>
        </div>

        {error && <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-3 py-1.5 text-[11px] text-rose-200">{error}</p>}

        {planOpen && currentPlan && (
          <div className="grid gap-3 rounded-xl border border-border/50 bg-surface/30 p-3 text-[11px] text-muted-foreground md:grid-cols-2">
            <div>
              <p className="font-heading uppercase tracking-wide text-foreground/80">Estrategia</p>
              <p className="mt-1 whitespace-pre-wrap">{currentPlan.summary}</p>
              {currentPlan.diagnosis && <p className="mt-2 whitespace-pre-wrap"><span className="text-foreground/80">Diagnóstico:</span> {currentPlan.diagnosis}</p>}
              {currentPlan.strategy && <p className="mt-2 whitespace-pre-wrap">{currentPlan.strategy}</p>}
            </div>
            <div className="space-y-1">
              {currentPlan.assumptions.length > 0 && <p><span className="text-foreground/80">Supuestos:</span> {currentPlan.assumptions.join(' · ')}</p>}
              {currentPlan.capacityGaps.length > 0 && <p><span className="text-foreground/80">Capacidades faltantes:</span> {currentPlan.capacityGaps.join(' · ')}</p>}
              {currentPlan.risks.length > 0 && <p><span className="text-foreground/80">Riesgos:</span> {currentPlan.risks.join(' · ')}</p>}
              {currentPlan.measurementPlan.length > 0 && <p><span className="text-foreground/80">Medición:</span> {currentPlan.measurementPlan.join(' · ')}</p>}
            </div>
            <div className="md:col-span-2">
              <p className="font-heading uppercase tracking-wide text-foreground/80">Versiones</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {validBoard.plans.map((plan) => (
                  <span
                    key={plan._id}
                    className={cn(
                      'rounded-full border px-2 py-0.5 text-[10px]',
                      plan.status === 'active'
                        ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-200'
                        : plan.status === 'proposed'
                          ? 'border-amber-400/30 bg-amber-400/10 text-amber-200'
                          : 'border-border/50 text-muted-foreground'
                    )}
                  >
                    v{plan.version} · {plan.status}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {(validBoard.objectives ?? []).length > 0 && (
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {validBoard.objectives.map((objective) => {
              const current = objective.metric.current ?? objective.metric.baseline ?? 0;
              const pct = objective.metric.target > 0 ? Math.min(100, Math.round((current / objective.metric.target) * 100)) : 0;
              const unavailable = objective.metric.measurementStatus === 'unavailable' || objective.metric.sourceKind === 'none';
              return (
                <div key={objective._id} className="rounded-xl border border-border/50 bg-surface/30 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-medium text-foreground">{objective.title}</p>
                    {unavailable ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[9px] text-amber-200">
                        <CircleAlert className="h-3 w-3" /> Sin fuente
                      </span>
                    ) : (
                      <span className="text-[10px] text-muted-foreground">{pct}%</span>
                    )}
                  </div>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    {current} / {objective.metric.target} {objective.metric.unit} · {objective.metric.name}
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-border/40">
                    <div className="h-full rounded-full bg-active" style={{ width: `${unavailable ? 0 : pct}%` }} />
                  </div>
                  {objective.latestMeasurement && (
                    <p className="mt-1 truncate text-[9px] text-muted-foreground" title={objective.latestMeasurement.evidence ?? undefined}>
                      Medición: {objective.latestMeasurement.value} · {objective.latestMeasurement.source}
                      {objective.latestMeasurement.evidence ? ` · ${objective.latestMeasurement.evidence}` : ''}
                    </p>
                  )}
                  <div className="mt-2 flex items-center gap-1.5">
                    <input
                      className="w-20 rounded-md border border-border/60 bg-surface/50 px-2 py-1 text-[10px] outline-none"
                      placeholder="Valor real"
                      inputMode="decimal"
                      value={metricDraft[objective._id] ?? ''}
                      onChange={(event) => setMetricDraft((currentDraft) => ({ ...currentDraft, [objective._id]: event.target.value }))}
                    />
                    <button
                      className="rounded-md border border-border/60 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
                      onClick={() => void updateMetric(objective)}
                      disabled={busy}
                    >
                      Registrar
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>

      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
        {validBoard.columns
          .slice()
          .sort((a, b) => a.order - b.order)
          .map((column) => {
            const tasks = tasksByColumn.get(column.key) ?? [];
            return (
              <section
                key={column.key}
                className="flex w-[280px] shrink-0 flex-col rounded-2xl border border-border/50 bg-surface/20"
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => {
                  if (!dragging) return;
                  const task = taskById.get(dragging);
                  setDragging(null);
                  if (!task || task.columnId === column.key) return;
                  void run({ action: 'move', taskId: task._id, columnId: column.key });
                }}
              >
                <header className="flex items-center justify-between gap-2 border-b border-border/40 px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-active/70" />
                    <h5 className="font-heading text-[11px] uppercase tracking-wide text-foreground/80">{column.label}</h5>
                    <span className="rounded-full bg-border/40 px-1.5 py-0.5 text-[9px] text-muted-foreground">{tasks.length}</span>
                  </div>
                  <button
                    className="rounded-full p-1 text-muted-foreground hover:bg-surface/60 hover:text-foreground"
                    title={`Nueva tarea en ${column.label}`}
                    onClick={() => {
                      setCreateDraft((current) => ({ ...current, columnId: column.key }));
                      setCreateOpen(true);
                    }}
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </header>
                <div className="flex min-h-[80px] flex-1 flex-col gap-2 overflow-y-auto p-2">
                  {tasks.map((task) => {
                    const priority = PRIORITY[task.priority] ?? PRIORITY.medium;
                    const label = assigneeLabel(task);
                    const blockers = (task.blockers ?? []).filter((blocker) => !blocker.resolved);
                    const pendingApproval = task.pendingApprovals.length > 0 || task.activities.some((activity) => activity.status === 'blocked');
                    return (
                      <article
                        key={task._id}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData('text/plain', task._id);
                          setDragging(task._id);
                        }}
                        onDragEnd={() => setDragging(null)}
                        onClick={() => setSelectedTaskId(task._id)}
                        className={cn(
                          'cursor-pointer rounded-xl border border-border/60 bg-surface/60 p-2.5 shadow-sm transition-colors hover:border-active/40 hover:bg-surface/80',
                          dragging === task._id && 'opacity-50'
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px]', priority.className)}>{priority.label}</span>
                          {task.labels.slice(0, 2).map((tag) => (
                            <span key={tag} className="inline-flex items-center gap-0.5 rounded-full bg-border/30 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                              <Tag className="h-2.5 w-2.5" />{tag}
                            </span>
                          ))}
                        </div>
                        <h6 className="mt-1.5 text-xs font-medium leading-snug text-foreground">{task.title}</h6>
                        {task.description && <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{task.description}</p>}
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {blockers.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-1.5 py-0.5 text-[9px] text-amber-200">
                              <CircleAlert className="h-2.5 w-2.5" /> {blockers.length} bloqueo{blockers.length > 1 ? 's' : ''}
                            </span>
                          )}
                          {pendingApproval && (
                            <span className="rounded-full border border-sky-400/30 bg-sky-400/10 px-1.5 py-0.5 text-[9px] text-sky-200">Aprobación</span>
                          )}
                          {(task.acceptanceCriteria ?? []).length > 0 && (
                            <span className="rounded-full bg-border/30 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                              {(task.acceptedCriteria ?? []).length}/{(task.acceptanceCriteria ?? []).length} criterios
                            </span>
                          )}
                          {task.activities.length > 0 && (
                            <span className="inline-flex items-center gap-0.5 rounded-full bg-border/30 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                              <Clock3 className="h-2.5 w-2.5" /> {task.activities.length}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <span className="truncate text-[9px] text-muted-foreground">
                            {task.objectiveId ? validBoard.objectives.find((objective) => objective._id === task.objectiveId)?.title : 'Tarea independiente'}
                          </span>
                          {label ? (
                            <span className="inline-flex shrink-0 items-center gap-1 text-[9px] text-muted-foreground" title={label}>
                              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-active/20 text-[8px] text-active-text">{initials(label)}</span>
                              <span className="max-w-[72px] truncate">{label}</span>
                            </span>
                          ) : (
                            <UserRound className="h-3 w-3 shrink-0 text-muted-foreground/60" />
                          )}
                        </div>
                      </article>
                    );
                  })}
                  {tasks.length === 0 && <p className="px-2 py-4 text-center text-[10px] text-muted-foreground/60">Sin tareas</p>}
                </div>
              </section>
            );
          })}
      </div>

      {validBoard.legacyTasks.length > 0 && (
        <GlassPanel className="p-3">
          <p className="text-[10px] text-muted-foreground">
            {validBoard.legacyTasks.length} tarea(s) anteriores sin sesión se conservan en la base y no se han borrado ni modificado.
          </p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {validBoard.legacyTasks.map((task) => (
              <button
                key={task._id}
                className="rounded-full border border-border/60 px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground"
                onClick={() => void run({ action: 'adoptLegacy', taskId: task._id })}
                title="Incorporar esta tarea a la sesión actual"
              >
                {task.title} · adoptar
              </button>
            ))}
          </div>
        </GlassPanel>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-[210] flex items-center justify-center bg-black/50 p-4" onClick={() => setCreateOpen(false)}>
          <div className="w-full max-w-lg rounded-2xl border border-border/60 bg-background p-4 shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h4 className={cn(avrilTypography.card, 'text-sm')}>Nueva tarea</h4>
              <button onClick={() => setCreateOpen(false)} className="text-muted-foreground"><X className="h-4 w-4" /></button>
            </div>
            <div className="mt-3 grid gap-2">
              <input className="rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-sm outline-none" placeholder="Título" value={createDraft.title} onChange={(event) => setCreateDraft((current) => ({ ...current, title: event.target.value }))} autoFocus />
              <textarea className="min-h-[72px] rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs outline-none" placeholder="Descripción" value={createDraft.description} onChange={(event) => setCreateDraft((current) => ({ ...current, description: event.target.value }))} />
              <div className="grid grid-cols-2 gap-2">
                <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={createDraft.columnId || validBoard.primaryColumnId} onChange={(event) => setCreateDraft((current) => ({ ...current, columnId: event.target.value }))}>
                  {validBoard.columns.map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}
                </select>
                <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={createDraft.priority} onChange={(event) => setCreateDraft((current) => ({ ...current, priority: event.target.value }))}>
                  <option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option><option value="urgent">Urgente</option>
                </select>
              </div>
              <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={createDraft.assignee} onChange={(event) => setCreateDraft((current) => ({ ...current, assignee: event.target.value }))}>
                <option value="">Sin responsable</option>
                {assignees.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
              <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={createDraft.objectiveId} onChange={(event) => setCreateDraft((current) => ({ ...current, objectiveId: event.target.value }))}>
                <option value="">Sin objetivo (independiente)</option>
                {validBoard.objectives.map((objective) => <option key={objective._id} value={objective._id}>{objective.title}</option>)}
              </select>
              <input className="rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs outline-none" placeholder="Etiquetas separadas por coma" value={createDraft.labels} onChange={(event) => setCreateDraft((current) => ({ ...current, labels: event.target.value }))} />
              <textarea className="min-h-[56px] rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs outline-none" placeholder="Criterios de aceptación (uno por línea)" value={createDraft.criteria} onChange={(event) => setCreateDraft((current) => ({ ...current, criteria: event.target.value }))} />
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button className="rounded-full border border-border/60 px-3 py-1.5 text-xs text-muted-foreground" onClick={() => setCreateOpen(false)}>Cancelar</button>
              <button className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-xs text-brand" onClick={() => void createTask()} disabled={busy || !createDraft.title.trim()}>Crear</button>
            </div>
          </div>
        </div>
      )}

      {selectedTaskId && (
        <div className="fixed inset-0 z-[200] bg-black/30" onClick={() => setSelectedTaskId(null)}>
          <div
            ref={detailRef}
            className="absolute right-0 top-16 h-[calc(100%-4rem)] w-full max-w-xl overflow-y-auto border-l border-border/60 bg-background p-4 shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            {!detail?.task ? (
              <p className="text-sm text-muted-foreground">Cargando tarea…</p>
            ) : (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <input className="w-full bg-transparent text-base font-medium text-foreground outline-none" value={draft.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} />
                    <p className="mt-1 text-[10px] text-muted-foreground">Actualizada {new Date(detail.task.updatedAt).toLocaleString()}</p>
                    {detail.objective && (
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        Objetivo: {detail.objective.title} · {detail.objective.metric?.current ?? 0}/{detail.objective.metric?.target ?? 0} {detail.objective.metric?.unit ?? ''}
                        {detail.objective.metric?.measurementStatus === 'unavailable' ? ' · sin fuente' : ''}
                      </p>
                    )}
                  </div>
                  <button onClick={() => setSelectedTaskId(null)} className="text-muted-foreground"><X className="h-4 w-4" /></button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={draft.columnId} onChange={(event) => setDraft((current) => ({ ...current, columnId: event.target.value }))}>
                    {validBoard.columns.map((column) => <option key={column.key} value={column.key}>{column.label}</option>)}
                  </select>
                  <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={draft.priority} onChange={(event) => setDraft((current) => ({ ...current, priority: event.target.value }))}>
                    <option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option><option value="urgent">Urgente</option>
                  </select>
                  <select className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" value={draft.assignee} onChange={(event) => setDraft((current) => ({ ...current, assignee: event.target.value }))}>
                    <option value="">Sin responsable</option>
                    {assignees.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                  <input className="rounded-lg border border-border/60 bg-surface/40 px-2 py-2 text-xs outline-none" placeholder="Etiquetas" value={draft.labels} onChange={(event) => setDraft((current) => ({ ...current, labels: event.target.value }))} />
                </div>
                <textarea className="min-h-[90px] w-full rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs outline-none" placeholder="Descripción" value={draft.description} onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))} />
                <div>
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Criterios de aceptación</p>
                  <textarea className="mt-1 min-h-[64px] w-full rounded-lg border border-border/60 bg-surface/40 px-3 py-2 text-xs outline-none" placeholder="Uno por línea" value={draft.criteria} onChange={(event) => setDraft((current) => ({ ...current, criteria: event.target.value }))} />
                  {(detail.task.acceptanceCriteria ?? []).length > 0 && (
                    <div className="mt-1.5 space-y-1">
                      {(detail.task.acceptanceCriteria ?? []).map((criterion: string) => {
                        const accepted = (detail.task.acceptedCriteria ?? []).includes(criterion);
                        return (
                          <label key={criterion} className="flex items-start gap-2 rounded-lg border border-border/40 bg-surface/30 px-2 py-1.5 text-[10px] text-muted-foreground">
                            <input
                              type="checkbox"
                              checked={accepted}
                              onChange={() => {
                                const current = new Set<string>(detail.task.acceptedCriteria ?? []);
                                if (accepted) current.delete(criterion); else current.add(criterion);
                                void run({ action: 'update', taskId: selectedTaskId, acceptedCriteria: [...current] });
                              }}
                            />
                            <span className={cn(accepted && 'text-foreground/80')}>{criterion}</span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="flex justify-end">
                  <button className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-xs text-brand" onClick={() => void saveDetail()} disabled={busy}>Guardar</button>
                </div>

                <section>
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Bloqueos</p>
                    <button className="text-[10px] text-muted-foreground hover:text-foreground" onClick={() => void addBlocker()}>+ Añadir</button>
                  </div>
                  <div className="mt-1 space-y-1">
                    {(detail.task.blockers ?? []).length === 0 && <p className="text-[10px] text-muted-foreground/60">Sin bloqueos.</p>}
                    {(detail.task.blockers ?? []).map((blocker: any, index: number) => (
                      <label key={blocker.id ?? index} className="flex items-center gap-2 rounded-lg border border-border/40 bg-surface/30 px-2 py-1.5 text-[11px]">
                        <input type="checkbox" checked={blocker.resolved === true} onChange={() => void toggleBlocker(blocker)} />
                        <span className={cn('flex-1', blocker.resolved && 'line-through text-muted-foreground')}>{blocker.label ?? blocker.kind ?? 'Bloqueo'}</span>
                      </label>
                    ))}
                  </div>
                </section>

                {(detail.pendingApprovals ?? []).length > 0 && (
                  <section className="rounded-lg border border-sky-400/30 bg-sky-400/10 p-2 text-[10px] text-sky-100">
                    <p className="font-heading uppercase tracking-wide">Aprobación humana pendiente</p>
                    {(detail.pendingApprovals ?? []).map((approval: any) => (
                      <p key={approval.id} className="mt-1">{approval.summary || approval.tool} · confirma o cancela en el chat del agente.</p>
                    ))}
                  </section>
                )}

                <section>
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Actividades y resultados</p>
                  <div className="mt-1 space-y-1.5">
                    {(detail.activities ?? []).length === 0 && <p className="text-[10px] text-muted-foreground/60">Sin ejecuciones vinculadas. Una ejecución completada no marca la tarea como Done.</p>}
                    {(detail.activities ?? []).map((activity: any) => (
                      <div key={activity.activityId} className="rounded-lg border border-border/40 bg-surface/30 p-2 text-[10px] text-muted-foreground">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground/80">{activity.title}</span>
                          <span className={cn('rounded-full px-1.5 py-0.5', activity.status === 'completed' ? 'bg-emerald-400/10 text-emerald-200' : activity.status === 'failed' ? 'bg-rose-400/10 text-rose-200' : 'bg-border/30')}>{activity.status}</span>
                        </div>
                        {activity.error && <p className="mt-1 text-rose-200">{activity.error}</p>}
                        {activity.result && <pre className="mt-1 max-h-24 overflow-auto whitespace-pre-wrap break-words text-[9px]">{JSON.stringify(activity.result).slice(0, 1200)}</pre>}
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Evidencia</p>
                  <div className="mt-1 space-y-1">
                    {(detail.evidence ?? []).map((item: any) => (
                      <p key={item._id} className="rounded-lg border border-border/40 bg-surface/30 px-2 py-1.5 text-[10px] text-muted-foreground">
                        <span className="text-foreground/80">{item.label}</span> · {item.kind}{item.verified ? ' · verificada' : ''}
                      </p>
                    ))}
                  </div>
                  <div className="mt-1 flex gap-1.5">
                    <input className="min-w-0 flex-1 rounded-lg border border-border/60 bg-surface/40 px-2 py-1.5 text-[10px] outline-none" placeholder="Evidencia" value={evidenceLabel} onChange={(event) => setEvidenceLabel(event.target.value)} />
                    <input className="w-24 rounded-lg border border-border/60 bg-surface/40 px-2 py-1.5 text-[10px] outline-none" placeholder="Ref" value={evidenceRef} onChange={(event) => setEvidenceRef(event.target.value)} />
                    <button className="rounded-lg border border-border/60 px-2 py-1.5 text-[10px] text-muted-foreground" onClick={async () => {
                      if (!evidenceLabel.trim()) return;
                      const result = await run({ action: 'evidence', taskId: selectedTaskId, kind: 'manual', label: evidenceLabel, ref: evidenceRef });
                      if (result) { setEvidenceLabel(''); setEvidenceRef(''); }
                    }}>Añadir</button>
                  </div>
                </section>

                <section>
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Comentarios</p>
                  <div className="mt-1 space-y-1">
                    {(detail.comments ?? []).map((item: any) => (
                      <p key={item._id} className="rounded-lg border border-border/40 bg-surface/30 px-2 py-1.5 text-[10px] text-muted-foreground">
                        <span className="text-foreground/80">{item.authorName ?? item.authorAgentKey ?? shortAddress(item.authorAddress ?? '')}:</span> {item.body}
                      </p>
                    ))}
                  </div>
                  <div className="mt-1 flex gap-1.5">
                    <input className="min-w-0 flex-1 rounded-lg border border-border/60 bg-surface/40 px-2 py-1.5 text-[10px] outline-none" placeholder="Comentar" value={comment} onChange={(event) => setComment(event.target.value)} />
                    <button className="rounded-lg border border-border/60 px-2 py-1.5 text-[10px] text-muted-foreground" onClick={async () => {
                      if (!comment.trim()) return;
                      const result = await run({ action: 'comment', taskId: selectedTaskId, body: comment });
                      if (result) setComment('');
                    }}>Enviar</button>
                  </div>
                </section>

                <section>
                  <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Historial</p>
                  <div className="mt-1 max-h-40 space-y-1 overflow-y-auto">
                    {(detail.history ?? []).map((event: any) => (
                      <p key={event._id} className="flex justify-between gap-2 text-[9px] text-muted-foreground">
                        <span>{event.type}{event.actor ? ` · ${event.actor}` : ''}</span>
                        <span>{new Date(event.createdAt).toLocaleString()}</span>
                      </p>
                    ))}
                  </div>
                </section>

                <p className="border-t border-border/40 pt-2 text-[9px] text-muted-foreground/70">
                  La columna es el estado operativo. Mover una tarjeta no ejecuta actividades ni sustituye la aprobación humana de `assign_activity`.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

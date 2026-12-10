'use client';

/**
 * Actividades de los 4 arneses (solo presentación + el POST de asignación).
 *
 *   <ActivityAssignPanel onAssigned={(runId) => ...} />
 *   <ActivityResultsPanel activities={...} />   resultados reales persistidos en Convex
 *
 * La UI no simula ejecución: muestra lo que devolvió el worker y, si no hay
 * worker, deja la actividad en cola con el estado real.
 */

import { useMemo, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { HARNESS_CATALOG, HARNESS_TYPES, getActivityDef, isHarnessType } from '@/convex/lib/harnessActivities';
import type { ActivityDef, HarnessType } from '@/convex/lib/harnessActivities';
import type { HarnessReadiness } from '@/src/modules/harness/readiness';
import { naturalActivityLabel, type ActivityRecommendationResult } from '@/src/modules/harness/activityRecommendation';
import { toUiBadge } from '@/src/lib/statusBadge';
import { OriginPill, Pill } from '@/src/components/office/SwarmyPanels';
import type { Tone } from '@/src/lib/statusBadge';

export type HarnessActivityItem = {
  activityId: string;
  runId: string;
  harnessType: string;
  /** Carril real de ejecución; puede diferir de `harnessType` (atribución). */
  executionHarnessType?: string;
  /** Identidad persistida del agente ejecutor, si fue asignada explícitamente. */
  agentKey?: string;
  activity: string;
  title: string;
  input?: unknown;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'blocked' | 'cancelled';
  summary?: unknown;
  result?: unknown;
  error?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
  organizationId?: string;
  sessionId?: string;
  missionId?: string;
  taskId?: string;
  budgetReservedTokens?: number;
  claimedBy?: string;
  leaseExpiresAt?: number;
  attempt?: number;
};

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

const SUMMARY_LABELS: Record<string, string> = {
  queries: 'Búsquedas',
  discovered: 'Descubiertos',
  rejected: 'Rechazados',
  verified: 'Verificados',
  top5: 'Top 5',
  rateRatio: 'Conversión %',
  usedToken: 'Con GITHUB_TOKEN',
  githubRequests: 'Llamadas a GitHub',
  rateLimitRemaining: 'Rate limit restante',
  targets: 'Objetivos',
  reachable: 'Accesibles',
  unreachable: 'No accesibles',
  qualified: 'Calificadas',
  averageScore: 'Score promedio',
  url: 'URL',
  finalUrl: 'URL final',
  httpStatus: 'HTTP',
  title: 'Título',
  wordCount: 'Palabras',
  h1: 'H1',
  h2: 'H2',
  cta: 'CTAs',
  findings: 'Hallazgos',
  score: 'Score',
  fetchedAt: 'Consultado',
  windowHours: 'Ventana (h)',
  severity: 'Severidad',
  errorEvents: 'Errores',
  failedActivities: 'Actividades fallidas',
  blockedActivities: 'Bloqueadas',
  groups: 'Grupos',
  latestAt: 'Último',
  scannedEvents: 'Eventos leídos',
  mode: 'Modo',
  requests: 'Solicitudes',
  ready: 'Listas para validar',
  missingData: 'Faltan datos',
  outOfScope: 'Fuera de alcance',
  duplicates: 'Duplicadas',
  draftsNotSent: 'Borradores sin enviar',
  tickets: 'Tickets',
  valid: 'Válidos',
  errors: 'Errores',
  escalated: 'Escalados',
  faqResolved: 'Resueltos por FAQ',
  critical: 'Críticos',
  high: 'Alta severidad',
  pieces: 'Piezas',
  completed: 'Completadas',
  failed: 'Fallidas',
  materials: 'Materiales',
  durationSeconds: 'Duración (s)',
  tokens: 'Tokens',
  model: 'Modelo',
  requiresHumanReview: 'Revisión humana',
  historySize: 'Histórico',
  durationMs: 'Duración (ms)',
};

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function formatDateTime(iso?: string) {
  if (!iso) return '—';
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toLocaleString() : iso;
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function defaultsFor(harness: HarnessType, activityKey: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of getActivityDef(harness, activityKey).inputFields) {
    values[field.key] = field.defaultValue !== undefined ? String(field.defaultValue) : '';
  }
  return values;
}

function valuesFor(
  harness: HarnessType,
  activityKey: string,
  prefill: Record<string, Record<string, string>>
): Record<string, string> {
  const values = defaultsFor(harness, activityKey);
  for (const [key, value] of Object.entries(prefill[`${harness}:${activityKey}`] ?? {})) {
    if (typeof value === 'string' && value.trim()) values[key] = value;
  }
  return values;
}

const DEFAULT_HARNESS: HarnessType = 'prospecting';
const BLOCKED_ACTIVITY_STATUSES = new Set(['needs_human', 'demo_only', 'needs_research']);

export type ActivityRecommendation = {
  harnessType: HarnessType;
  activity: string;
  reason?: string;
};

export type ActivityMissionOption = {
  id: string;
  title?: string;
  status?: string;
};

export function ActivityAssignPanel({
  onAssigned,
  allowedHarnesses = HARNESS_TYPES,
  recommended = [],
  readiness = [],
  prefill = {},
  cautions = {},
  initialHarness,
  initialActivity,
  embedded = false,
  sessionId,
  missions = [],
  llmRecommendations = [],
  minimal = false,
}: {
  onAssigned?: (runId: string, activityId: string) => void;
  /** Arneses visibles; por defecto todos (S00). En Office se pasan los activos. */
  allowedHarnesses?: readonly HarnessType[];
  recommended?: ActivityRecommendation[];
  readiness?: HarnessReadiness[];
  /** Valores iniciales por `${harness}:${activity}`. El usuario puede editarlos. */
  prefill?: Record<string, Record<string, string>>;
  /** Advertencia para prototipos fijos o con datos sintéticos. */
  cautions?: Record<string, string>;
  initialHarness?: HarnessType;
  initialActivity?: string;
  embedded?: boolean;
  /** Si se pasa, la asignación queda ligada a esta sesión y valida permisos/misión. */
  sessionId?: string;
  /** Misiones existentes para actividades que exigen una explícita. */
  missions?: ActivityMissionOption[];
  /** Recomendaciones validadas de una única inferencia; nunca se ejecutan. */
  llmRecommendations?: ActivityRecommendationResult[];
  /** Modo Office: oculta detalles técnicos y copy de worker/Colvex. */
  minimal?: boolean;
}) {
  const allowed = allowedHarnesses.length ? allowedHarnesses : HARNESS_TYPES;
  const firstHarness =
    initialHarness && allowed.includes(initialHarness) ? initialHarness : allowed[0] ?? DEFAULT_HARNESS;
  const firstActivity =
    initialActivity && HARNESS_CATALOG[firstHarness].activities.some((activity) => activity.key === initialActivity)
      ? initialActivity
      : getActivityDef(firstHarness).key;
  const [harness, setHarness] = useState<HarnessType>(firstHarness);
  const [activityKey, setActivityKey] = useState<string>(firstActivity);
  const [values, setValues] = useState<Record<string, string>>(() => valuesFor(firstHarness, firstActivity, prefill));
  const [title, setTitle] = useState('');
  const [missionId, setMissionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<{ runId: string; activityId: string } | null>(null);

  const def = getActivityDef(harness, activityKey);
  const recommendedSet = useMemo(
    () =>
      new Set(
        [...recommended, ...llmRecommendations].map(
          (entry) => `${entry.harnessType}:${entry.activity}`
        )
      ),
    [recommended, llmRecommendations]
  );
  const readinessByHarness = useMemo(
    () => new Map(readiness.map((entry) => [entry.harnessType, entry])),
    [readiness]
  );
  const selectedState = activityState(harness, def.key);

  function activityState(nextHarness: HarnessType, nextActivity: string) {
    const readinessEntry = readinessByHarness.get(nextHarness);
    if (!readinessEntry) return null;
    const activity = readinessEntry.activities.find((entry) => entry.activity === nextActivity);
    if (!activity) return null;
    const catalogActivity = HARNESS_CATALOG[nextHarness].activities.find(
      (entry) => entry.key === nextActivity
    );
    if (sessionId && catalogActivity?.requiresMission && missions.length === 0) {
      return {
        label: 'BLOQUEADA' as const,
        tone: 'danger' as const,
        detail: 'Falta una misión existente; no se crea automáticamente.',
      };
    }
    if (recommendedSet.has(`${nextHarness}:${nextActivity}`)) {
      return { label: 'RECOMENDADA' as const, tone: 'success' as const, detail: activity.activeBecause.join(' · ') };
    }
    if (BLOCKED_ACTIVITY_STATUSES.has(activity.status)) {
      return {
        label: 'BLOQUEADA' as const,
        tone: 'danger' as const,
        detail: activity.humanNeeds.slice(0, 3).join(' · ') || 'Revisa requisitos y configuración.',
      };
    }
    return { label: 'DISPONIBLE' as const, tone: 'neutral' as const, detail: activity.activeBecause.join(' · ') };
  }

  function isPertinent(nextHarness: HarnessType, nextActivity: string) {
    return Boolean(
      readinessByHarness
        .get(nextHarness)
        ?.activities.find((entry) => entry.activity === nextActivity)
        ?.activeBecause.length
    );
  }

  function applyActivity(nextHarness: HarnessType, nextActivityKey: string) {
    setHarness(nextHarness);
    setActivityKey(nextActivityKey);
    setValues(valuesFor(nextHarness, nextActivityKey, prefill));
    setTitle('');
    setMissionId('');
    setError('');
    setCreated(null);
  }

  function selectHarness(next: HarnessType) {
    applyActivity(next, getActivityDef(next).key);
  }

  function selectActivity(next: ActivityDef) {
    applyActivity(harness, next.key);
  }

  function selectModelRecommendation(recommendation: ActivityRecommendationResult) {
    if (!allowed.includes(recommendation.harnessType)) return;
    applyActivity(recommendation.harnessType, recommendation.activity);
  }

  async function submit() {
    if (busy) return;
    const missionRequired = Boolean(sessionId && def.requiresMission);
    if (missionRequired && !missionId) {
      setError('Selecciona una misión existente para esta actividad.');
      return;
    }
    setBusy(true);
    setError('');
    setCreated(null);
    try {
      const res = await fetch('/api/orchestration/harness/activities', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          ...(sessionId ? { sessionId } : {}),
          ...(missionId ? { missionId } : {}),
          harnessType: harness,
          activity: def.key,
          title: title.trim() || undefined,
          input: values,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok === false) {
        setError(body?.error?.message ?? `No se pudo asignar (HTTP ${res.status}).`);
        return;
      }
      setCreated({ runId: body.runId, activityId: body.activityId });
      onAssigned?.(body.runId, body.activityId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo asignar la actividad.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassPanel
      showBrandLine={!embedded}
      className={cn('space-y-4', embedded ? '!border-0 !bg-transparent !p-0 !shadow-none' : 'p-4')}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className={cn(avrilTypography.card, 'text-sm')}>{minimal ? 'Selector manual' : 'Asignar actividad'}</h3>
          <p className="text-[11px] text-muted-foreground">
            {minimal
              ? 'Elige cualquier actividad del catálogo y completa solo lo que falte.'
              : 'El Dashboard encola en Convex. El worker ejecuta de verdad y guarda el resultado; si no está corriendo, la actividad queda en cola (no se simula).'}
          </p>
        </div>
        {minimal ? null : (
          <Pill label="REAL" tone="success" title="La actividad solo se marca completada cuando un worker real la ejecuta." />
        )}
      </div>

      {llmRecommendations.length ? (
        <div className="space-y-2">
          <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
            Recomendaciones del modelo
          </p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {llmRecommendations.slice(0, 3).map((recommendation) => {
              const recommendationHarness = HARNESS_CATALOG[recommendation.harnessType];
              const recommendationActivity = recommendationHarness?.activities.find(
                (activity) => activity.key === recommendation.activity
              );
              if (!recommendationActivity || !allowed.includes(recommendation.harnessType)) return null;
              const selected =
                harness === recommendation.harnessType && activityKey === recommendation.activity;
              return (
                <button
                  key={`${recommendation.harnessType}:${recommendation.activity}`}
                  type="button"
                  onClick={() => selectModelRecommendation(recommendation)}
                  className={cn(
                    'rounded-xl border p-2.5 text-left transition-colors',
                    selected ? 'border-brand/60 bg-brand/10' : 'border-border/60 bg-background/30 hover:border-border'
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-heading text-[10px] uppercase tracking-wide text-muted-foreground">
                      {recommendationHarness.label}
                    </span>
                    <Pill label="MODELO" tone="success" />
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-foreground">{recommendationActivity.label}</p>
                  <p className="mt-1 text-[10px] text-muted-foreground">{recommendation.reason}</p>
                  <p className="mt-1 text-[10px] text-foreground/80">
                    <span className="font-heading uppercase tracking-wide text-muted-foreground">Esperado: </span>
                    {recommendation.expectedResult}
                  </p>
                  {Object.keys(recommendation.parameters).length ? (
                    <p className="mt-1 break-words font-mono text-[9px] text-muted-foreground">
                      {Object.entries(recommendation.parameters)
                        .map(([key, value]) => `${key}=${value}`)
                        .join(' · ')}
                    </p>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {allowed.map((key) => {
          const item = HARNESS_CATALOG[key];
          const active = key === harness;
          return (
            <button
              key={key}
              type="button"
              onClick={() => selectHarness(key)}
              className={cn(
                'rounded-xl border p-2.5 text-left transition-colors',
                active ? 'border-brand/50 bg-brand/10' : 'border-border/60 bg-background/30 hover:border-border'
              )}
            >
              <p className="font-heading text-xs text-foreground">{item.label}</p>
              <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">{item.description}</p>
            </button>
          );
        })}
      </div>

      <div className="space-y-2">
        <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">Actividad</p>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          {[...HARNESS_CATALOG[harness].activities]
            .sort(
              (a, b) =>
                Number(recommendedSet.has(`${harness}:${b.key}`)) -
                  Number(recommendedSet.has(`${harness}:${a.key}`)) ||
                Number(isPertinent(harness, b.key)) - Number(isPertinent(harness, a.key))
            )
            .map((activity) => {
            const active = activity.key === def.key;
            const state = activityState(harness, activity.key);
            const caution = cautions[`${harness}:${activity.key}`];
            return (
              <button
                key={activity.key}
                type="button"
                onClick={() => selectActivity(activity)}
                className={cn(
                  'rounded-xl border p-2.5 text-left transition-colors',
                  active ? 'border-brand/50 bg-brand/10' : 'border-border/60 bg-background/30 hover:border-border'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <p className="font-heading text-xs text-foreground">{minimal ? naturalActivityLabel(activity.label) : activity.label}</p>
                  <span className="flex flex-wrap items-center gap-1">
                    {state ? <Pill label={state.label} tone={state.tone} title={state.detail || undefined} /> : null}
                    {minimal ? null : (
                      <Pill
                        label={activity.origin === 'original' ? 'ORIGINAL' : 'ADICIONAL'}
                        tone={activity.origin === 'original' ? 'success' : 'neutral'}
                        title={
                          activity.origin === 'original'
                            ? 'Ejecuta el código original del estudiante, vendorizado en harness/original/.'
                            : 'Capacidad adicional que ya funcionaba en el Dashboard.'
                        }
                      />
                    )}
                  </span>
                </div>
                <p className="mt-0.5 line-clamp-2 text-[10px] text-muted-foreground">{activity.description}</p>
                {caution ? (
                  <p className="mt-1 text-[9px] text-amber-200">
                    {minimal ? 'Requiere datos propios para una ejecución útil.' : caution}
                  </p>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      <div className="rounded-xl border border-border/60 bg-background/30 p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium text-foreground">{minimal ? naturalActivityLabel(def.label) : def.label}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">{def.description}</p>
            {selectedState ? (
              <p className="mt-1 text-[10px] text-muted-foreground">
                <Pill label={selectedState.label} tone={selectedState.tone} title={selectedState.detail || undefined} />{' '}
                {selectedState.detail}
              </p>
            ) : null}
            {cautions[`${harness}:${def.key}`] ? (
              <p className="mt-1 text-[10px] text-amber-200">
                {minimal
                  ? 'Requiere datos propios para una ejecución útil.'
                  : cautions[`${harness}:${def.key}`]}
              </p>
            ) : null}
          </div>
          {!minimal && def.sourceUrl && (
            <a href={def.sourceUrl} target="_blank" rel="noreferrer" className="text-[10px] text-brand hover:underline">
              Código original
            </a>
          )}
        </div>

        {sessionId && def.requiresMission ? (
          <label className="mt-3 block text-[11px] text-muted-foreground">
            <span className="font-heading uppercase tracking-wide">Misión existente *</span>
            <select
              value={missionId}
              onChange={(event) => setMissionId(event.target.value)}
              className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
            >
              <option value="">Selecciona una misión autorizada…</option>
              {missions.map((mission) => (
                <option key={mission.id} value={mission.id}>
                  {mission.title ?? mission.id}
                  {mission.status ? ` · ${mission.status}` : ''}
                </option>
              ))}
            </select>
            {missions.length === 0 ? (
              <span className="mt-1 block text-[10px] text-amber-200">
                No hay misiones en esta sesión. Créala desde el chat o el panel de misiones; no se crea automáticamente.
              </span>
            ) : null}
          </label>
        ) : null}

        {def.inputFields.length === 0 ? (
          <p className="mt-3 rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-[11px] text-muted-foreground">
            {minimal ? 'Sin parámetros adicionales.' : 'Esta actividad usa la configuración original, sin parámetros adicionales.'}
          </p>
        ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
          {def.inputFields.map((field) => (
            <label key={field.key} className={cn('block text-[11px] text-muted-foreground', (field.type === 'textarea' || field.type === 'select') && 'md:col-span-2')}>
              <span className="font-heading uppercase tracking-wide">
                {field.label}
                {field.required ? ' *' : ''}
              </span>
              {field.type === 'textarea' ? (
                <textarea
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  rows={field.rows ?? 3}
                  className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 font-mono text-[11px] text-foreground"
                />
              ) : field.type === 'select' ? (
                <select
                  value={values[field.key] ?? field.options?.[0]?.value ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
                >
                  {(field.options ?? []).map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type={field.type === 'number' ? 'number' : 'text'}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  min={field.min}
                  max={field.max}
                  className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
                />
              )}
              {field.help && <span className="mt-1 block text-[10px] text-muted-foreground/80">{field.help}</span>}
            </label>
          ))}
          <label className="block text-[11px] text-muted-foreground md:col-span-2">
            <span className="font-heading uppercase tracking-wide">Título (opcional)</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={def.defaultTitle}
              className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
            />
          </label>
        </div>
        )}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy}
            className="inline-flex h-9 items-center justify-center rounded-full border border-brand/40 bg-brand/15 px-4 font-heading text-xs text-foreground transition-colors hover:bg-brand/25 disabled:opacity-50"
          >
            {busy ? 'Iniciando…' : minimal ? 'Iniciar actividad' : 'Asignar actividad'}
          </button>
          {minimal ? null : (
            <span className="text-[10px] text-muted-foreground">
              Se crea un run nuevo y la actividad queda <span className="font-mono">queued</span> hasta que el worker la reclame.
            </span>
          )}
        </div>

        {error && (
          <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">{error}</p>
        )}
        {created && (
          <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-300">
            {minimal ? 'Actividad iniciada.' : (
              <>
                En cola · activityId <span className="font-mono">{created.activityId}</span> · runId{' '}
                <span className="font-mono">{created.runId}</span>
              </>
            )}
          </p>
        )}
      </div>
    </GlassPanel>
  );
}

function SummaryGrid({ summary }: { summary: unknown }) {
  const record = asRecord(summary);
  const entries = Object.entries(record);
  if (!entries.length) return null;
  return (
    <dl className="grid grid-cols-2 gap-1.5 md:grid-cols-3">
      {entries.map(([key, value]) => (
        <div key={key} className="rounded-lg border border-border/50 bg-background/30 px-2 py-1.5">
          <dt className="text-[9px] font-heading uppercase tracking-wide text-muted-foreground">{SUMMARY_LABELS[key] ?? key}</dt>
          <dd className="break-words text-[11px] text-foreground">{displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProspectingItems({ items }: { items: unknown[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const item = asRecord(raw);
        const handle = typeof item.handle === 'string' ? item.handle : `#${index + 1}`;
        const profile = typeof item.url_perfil === 'string' ? item.url_perfil : undefined;
        const evidence = typeof item.url_exacta_evidencia === 'string' ? item.url_exacta_evidencia : undefined;
        return (
          <li key={`${handle}-${index}`} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[11px] text-foreground">@{handle}</p>
              <div className="flex flex-wrap gap-1">
                {typeof item.prioridad === 'number' && item.prioridad <= 5 && (
                  <Pill label={`Top ${item.prioridad}`} tone="success" />
                )}
                {typeof item.tipo_comprador === 'string' && <Pill label={String(item.tipo_comprador)} tone="info" />}
                {typeof item.nivel_confianza === 'string' && <Pill label={`Confianza ${item.nivel_confianza}`} tone="neutral" />}
              </div>
            </div>
            {typeof item.cita_textual_fuente === 'string' && (
              <p className="mt-1 break-words text-[11px] italic text-muted-foreground">{item.cita_textual_fuente}</p>
            )}
            {typeof item.oferta_sugerida === 'string' && (
              <p className="mt-1 text-[11px] text-foreground/90">Oferta: {item.oferta_sugerida}</p>
            )}
            <div className="mt-1 flex flex-wrap gap-2 text-[10px]">
              {profile && (
                <a href={profile} target="_blank" rel="noreferrer" className="text-brand hover:underline">
                  Perfil
                </a>
              )}
              {evidence && (
                <a href={evidence} target="_blank" rel="noreferrer" className="text-brand hover:underline">
                  Evidencia
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function B2BItems({ items }: { items: unknown[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const item = asRecord(raw);
        const url = typeof item.finalUrl === 'string' ? item.finalUrl : typeof item.url === 'string' ? item.url : undefined;
        const tech = Array.isArray(item.tech) ? item.tech : [];
        const reasons = Array.isArray(item.reasons) ? item.reasons : [];
        return (
          <li key={`${url ?? index}`} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="break-words text-[11px] text-foreground">{String(item.name ?? url ?? `#${index + 1}`)}</p>
              <div className="flex flex-wrap gap-1">
                {item.reachable === false ? (
                  <Pill label="No accesible" tone="danger" />
                ) : (
                  <Pill label={`HTTP ${String(item.httpStatus ?? '?')}`} tone="success" />
                )}
                {typeof item.score === 'number' && <Pill label={`Score ${item.score}/10`} tone={item.score >= 6 ? 'success' : 'neutral'} />}
                {typeof item.fit === 'string' && <Pill label={`Fit ${item.fit}`} tone="info" />}
              </div>
            </div>
            {url && (
              <a href={url} target="_blank" rel="noreferrer" className="mt-1 block break-all text-[10px] text-brand hover:underline">
                {url}
              </a>
            )}
            {typeof item.error === 'string' && <p className="mt-1 text-[11px] text-rose-300">{item.error}</p>}
            {tech.length > 0 && (
              <p className="mt-1 text-[10px] text-muted-foreground">Stack: {tech.map((t) => String(t)).join(' · ')}</p>
            )}
            {reasons.length > 0 && <p className="mt-1 text-[10px] text-muted-foreground">{reasons.map((r) => String(r)).join(' · ')}</p>}
          </li>
        );
      })}
    </ul>
  );
}

function MarketingFindings({ items }: { items: unknown[] }) {
  const toneFor = (severity: unknown): Tone =>
    severity === 'high' ? 'danger' : severity === 'medium' ? 'warning' : 'neutral';
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const item = asRecord(raw);
        return (
          <li key={index} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-foreground">{String(item.message ?? 'Hallazgo')}</p>
              <Pill label={String(item.severity ?? 'info')} tone={toneFor(item.severity)} />
            </div>
            {typeof item.area === 'string' && <p className="mt-0.5 text-[10px] text-muted-foreground">{item.area}</p>}
            {typeof item.recommendation === 'string' && (
              <p className="mt-1 text-[10px] text-foreground/80">→ {item.recommendation}</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function SupportGroups({ items }: { items: unknown[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const item = asRecord(raw);
        const examples = Array.isArray(item.examples) ? item.examples : [];
        return (
          <li key={index} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="break-words font-mono text-[11px] text-foreground">{String(item.key ?? `Grupo ${index + 1}`)}</p>
              <Pill label={`${String(item.count ?? 0)} incidente(s)`} tone="warning" />
            </div>
            {examples.map((rawExample, i) => {
              const example = asRecord(rawExample);
              return (
                <p key={i} className="mt-1 break-words text-[10px] text-muted-foreground">
                  {formatDateTime(typeof example.at === 'string' ? example.at : undefined)} · {String(example.message ?? '—')}
                  {typeof example.runId === 'string' && <span className="font-mono"> · {example.runId}</span>}
                </p>
              );
            })}
          </li>
        );
      })}
    </ul>
  );
}


function B2BOriginalItems({ items }: { items: unknown[] }) {
  const toneFor = (estado: unknown): Tone =>
    estado === 'listo_para_validar'
      ? 'success'
      : estado === 'faltan_datos'
        ? 'warning'
        : estado === 'duplicado'
          ? 'warning'
          : estado === 'fuera_de_alcance'
            ? 'muted'
            : 'neutral';
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const item = asRecord(raw);
        const datos = asRecord(item.datos);
        const faltantes = Array.isArray(item.faltantes) ? item.faltantes : [];
        const banderas = asRecord(item.banderas);
        return (
          <li key={String(item.id ?? index)} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-foreground">
                <span className="font-mono">{String(item.id ?? `#${index + 1}`)}</span> ·{' '}
                {String(datos.empresa ?? datos.nombre ?? 'Sin empresa')}
              </p>
              <div className="flex flex-wrap gap-1">
                <Pill label={String(item.estado ?? 'sin estado')} tone={toneFor(item.estado)} />
                {banderas.urgente === true && <Pill label="Urgente" tone="danger" />}
                {banderas.pide_precio === true && <Pill label="Pide precio" tone="warning" />}
              </div>
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground">
              {[datos.servicio, datos.ubicacion, datos.metros ? `${String(datos.metros)} m²` : undefined, datos.frecuencia]
                .filter(Boolean)
                .map((x) => String(x))
                .join(' · ') || 'Sin datos extraídos'}
            </p>
            {faltantes.length > 0 && (
              <p className="mt-1 text-[10px] text-amber-200">Faltan: {faltantes.map((f) => String(f)).join(', ')}</p>
            )}
            {typeof item.borrador_respuesta === 'string' && item.borrador_respuesta && (
              <details className="mt-1 rounded-lg border border-border/60 bg-background/30 px-2 py-1">
                <summary className="cursor-pointer text-[10px] text-muted-foreground">Borrador (NO enviado)</summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
                  {item.borrador_respuesta}
                </pre>
              </details>
            )}
            <p className="mt-1 text-[10px] text-muted-foreground">enviado: {item.enviado === true ? 'sí' : 'no'}</p>
          </li>
        );
      })}
    </ul>
  );
}

function SupportOriginalItems({ items }: { items: unknown[] }) {
  return (
    <ul className="space-y-1.5">
      {items.map((raw, index) => {
        const ticket = asRecord(raw);
        if (typeof ticket.error === 'string') {
          return (
            <li key={index} className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-300">
              ticket[{index}]: {ticket.error}
            </li>
          );
        }
        const dev = asRecord(ticket.devHandoff);
        const reply = asRecord(ticket.publicReplyDraft);
        const redactions = Array.isArray(ticket.redactions) ? ticket.redactions : [];
        return (
          <li key={String(ticket.ticketId ?? index)} className="rounded-xl border border-border/60 bg-background/40 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-[11px] text-foreground">{String(ticket.ticketId ?? `#${index + 1}`)}</p>
              <div className="flex flex-wrap gap-1">
                <Pill label={String(ticket.category ?? 'sin categoría')} tone="info" />
                <Pill label={String(ticket.severity ?? '—')} tone={ticket.severity === 'critical' ? 'danger' : 'warning'} />
                <Pill label={ticket.mustEscalate === true ? 'ESCALAR' : 'FAQ'} tone={ticket.mustEscalate === true ? 'danger' : 'success'} />
              </div>
            </div>
            {typeof ticket.handoffSummary === 'string' && (
              <p className="mt-1 break-words text-[11px] text-foreground/90">{ticket.handoffSummary}</p>
            )}
            {Array.isArray(ticket.escalationReasons) && ticket.escalationReasons.length > 0 && (
              <p className="mt-1 text-[10px] text-amber-200">Motivos: {ticket.escalationReasons.map((r) => String(r)).join(', ')}</p>
            )}
            {redactions.length > 0 && (
              <p className="mt-1 text-[10px] text-emerald-300">Secretos enmascarados: {redactions.map((r) => String(r)).join(', ')}</p>
            )}
            <details className="mt-1 rounded-lg border border-border/60 bg-background/30 px-2 py-1">
              <summary className="cursor-pointer text-[10px] text-muted-foreground">Dev handoff</summary>
              <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
                {JSON.stringify(dev, null, 2)}
              </pre>
            </details>
            {typeof reply.text === 'string' && reply.text && (
              <details className="mt-1 rounded-lg border border-border/60 bg-background/30 px-2 py-1">
                <summary className="cursor-pointer text-[10px] text-muted-foreground">
                  Borrador FAQ ({String(reply.sendStatus ?? 'NOT_SENT')}; requiere aprobación)
                </summary>
                <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
                  {reply.text}
                </pre>
              </details>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function MarketingCampaignMaterials({ items, report }: { items: unknown[]; report?: unknown }) {
  return (
    <div className="space-y-2">
      <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
        Material generado, NO publicado. Requiere revisión y aprobación humana antes de publicar.
      </p>
      {items.map((raw, index) => {
        const material = asRecord(raw);
        return (
          <details key={index} className="rounded-lg border border-border/60 bg-background/30 px-2 py-1.5">
            <summary className="cursor-pointer text-[10px] text-muted-foreground">
              {String(material.file ?? `Material ${index + 1}`)}
            </summary>
            <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
              {String(material.content ?? '')}
            </pre>
          </details>
        );
      })}
      {report !== undefined && report !== null && (
        <details className="rounded-lg border border-border/60 bg-background/30 px-2 py-1.5">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">Reporte de ejecución</summary>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
            {JSON.stringify(report, null, 2)}
          </pre>
        </details>
      )}
    </div>
  );
}

function ActivityResultBody({ activity }: { activity: HarnessActivityItem }) {
  const result = asRecord(activity.result);
  const items = Array.isArray(result.items) ? result.items : [];
  const rejections = Array.isArray(result.rejections) ? result.rejections : [];
  const summary = activity.summary ?? result.summary;
  const kind = typeof result.kind === 'string' ? result.kind : activity.harnessType;

  return (
    <div className="space-y-2">
      <SummaryGrid summary={summary} />
      {items.length > 0 &&
        (kind === 'prospecting' || kind === 'prospecting_original' ? (
          <ProspectingItems items={items} />
        ) : kind === 'b2b' ? (
          <B2BItems items={items} />
        ) : kind === 'b2b_original' ? (
          <B2BOriginalItems items={items} />
        ) : kind === 'marketing' ? (
          <MarketingFindings items={items} />
        ) : kind === 'marketing_original' ? (
          <MarketingCampaignMaterials items={items} report={result.report} />
        ) : kind === 'support' ? (
          <SupportGroups items={items} />
        ) : (
          <SupportOriginalItems items={items} />
        ))}
      {typeof result.note === 'string' && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{result.note}</p>
      )}
      {rejections.length > 0 && (
        <details className="rounded-lg border border-border/60 bg-background/30 px-2 py-1.5">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">
            Rechazos del gate ({rejections.length})
          </summary>
          <ul className="mt-1 space-y-0.5">
            {rejections.map((raw, index) => {
              const rejection = asRecord(raw);
              return (
                <li key={index} className="text-[10px] text-muted-foreground">
                  <span className="font-mono">@{String(rejection.handle ?? '?')}</span> · {String(rejection.motivo ?? '—')}
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {Object.keys(result).length > 0 && (
        <details className="rounded-lg border border-border/60 bg-background/30 px-2 py-1.5">
          <summary className="cursor-pointer text-[10px] text-muted-foreground">Ver JSON completo</summary>
          <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-[10px] text-foreground/80">
            {JSON.stringify(result, null, 2).slice(0, 20_000)}
          </pre>
        </details>
      )}
    </div>
  );
}

export function ActivityResultsPanel({ activities }: { activities: HarnessActivityItem[] }) {
  const ordered = useMemo(
    () => [...activities].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)),
    [activities]
  );

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={cn(avrilTypography.card, 'text-sm')}>Actividades del run</h4>
        <span className="text-[10px] text-muted-foreground">{ordered.length} asignada(s)</span>
      </div>

      {ordered.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          Este run no tiene actividades asignadas. Usa “Asignar actividad” para encolar una.
        </p>
      ) : (
        <ul className="space-y-2">
          {ordered.map((activity) => {
            const badge = toUiBadge(activity.status);
            const catalog = isHarnessType(activity.harnessType) ? HARNESS_CATALOG[activity.harnessType] : null;
            const activityDef = catalog?.activities.find((item) => item.key === activity.activity) ?? null;
            return (
              <li key={activity.activityId} className="rounded-xl border border-border/60 bg-background/30 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground">
                      {catalog?.label ?? activity.harnessType} · {activityDef?.label ?? activity.title}
                    </p>
                    <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                      {activity.activityId} · creada {formatDateTime(activity.createdAt)}
                      {activity.finishedAt ? ` · cerrada ${formatDateTime(activity.finishedAt)}` : ''}
                    </p>
                    {activityDef?.sourceUrl && (
                      <a href={activityDef.sourceUrl} target="_blank" rel="noreferrer" className="mt-0.5 inline-block text-[10px] text-brand hover:underline">
                        Código original
                      </a>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Pill label={badge.label} tone={badge.tone} />
                    <Pill
                      label={activityDef?.origin === 'original' ? 'ORIGINAL' : 'ADICIONAL'}
                      tone={activityDef?.origin === 'original' ? 'success' : 'neutral'}
                    />
                    <OriginPill origin="real" />
                  </div>
                </div>

                {activity.status === 'queued' && (
                  <p className="mt-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2 py-1.5 text-[11px] text-sky-300">
                    En cola. El worker aún no la reclama. Inícialo con <span className="font-mono">npm run harness:worker</span>.
                  </p>
                )}
                {activity.status === 'running' && (
                  <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-300">
                    Ejecutando en el worker…
                  </p>
                )}
                {activity.error && (
                  <p className="mt-2 break-words rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-1.5 text-[11px] text-rose-300">
                    {activity.error}
                  </p>
                )}
                {activity.status === 'completed' && <div className="mt-2"><ActivityResultBody activity={activity} /></div>}
              </li>
            );
          })}
        </ul>
      )}
    </GlassPanel>
  );
}

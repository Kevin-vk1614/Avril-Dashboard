'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { HARNESS_CATALOG, type ActivityDef, type HarnessType } from '@/convex/lib/harnessActivities';
import type { HarnessReadiness } from '@/src/modules/harness/readiness';
import {
  ACTIVITY_RECOMMENDATION_VERSION,
  activityRecommendationCaution,
  naturalActivityLabel,
  type ActivityRecommendationResponse,
  type ActivityRecommendationResult,
} from '@/src/modules/harness/activityRecommendation';
import {
  ActivityAssignPanel,
  ActivityResultsPanel,
  type ActivityMissionOption,
  type ActivityRecommendation,
  type HarnessActivityItem,
} from '@/src/components/office/HarnessActivityPanel';
import { Pill } from '@/src/components/office/SwarmyPanels';
import { toUiBadge } from '@/src/lib/statusBadge';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type BlueprintSection = { key?: string; status?: string; values?: string[] };

type CachedRecommendations = {
  key: string;
  recommendations: ActivityRecommendationResult[];
  reason?: string;
};

type Preflight = {
  recommendation: ActivityRecommendationResult;
  values: Record<string, string>;
  missionId: string;
};

const BLOCKED_ACTIVITY_STATUSES = new Set(['needs_human', 'demo_only', 'needs_research']);
const TERMINAL_ACTIVITY_STATUSES = new Set(['completed', 'failed', 'blocked', 'cancelled']);
const RESULT_SUMMARY_HIDDEN = new Set([
  'model',
  'tokens',
  'durationSeconds',
  'durationMs',
  'usedToken',
  'githubRequests',
  'rateLimitRemaining',
]);

const FALLBACK_MESSAGES: Record<string, string> = {
  no_intention: 'Aún no hay una intención estratégica clara.',
  no_active_harnesses: 'No hay especialistas activos en esta sesión.',
  no_recommendable_activities: 'No encontramos actividades adecuadas para esta intención.',
  inference_not_configured: 'El recomendador no está disponible en este momento.',
  inference_failed: 'No se pudieron generar recomendaciones ahora mismo.',
  invalid_recommendations: 'No se pudieron generar recomendaciones válidas.',
  context_unavailable: 'No se pudo leer el contexto de la empresa.',
  readiness_unavailable: 'No se pudo comprobar la disponibilidad de las actividades.',
};

function hashContext(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function readCachedRecommendations(sessionId: string): CachedRecommendations | null {
  try {
    const raw = window.sessionStorage.getItem(`avril:activity-recommendations:${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRecommendations;
    return parsed && typeof parsed.key === 'string' && Array.isArray(parsed.recommendations)
      ? parsed
      : null;
  } catch {
    return null;
  }
}

function writeCachedRecommendations(sessionId: string, value: CachedRecommendations) {
  try {
    window.sessionStorage.setItem(
      `avril:activity-recommendations:${sessionId}`,
      JSON.stringify(value)
    );
  } catch {
    // sessionStorage puede estar bloqueado; la caché del servidor sigue vigente.
  }
}

function oneSentence(value: string): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  const first = clean.match(/^.*?[.!?](?:\s|$)/)?.[0] ?? clean;
  return first.length > 220 ? `${first.slice(0, 217).trimEnd()}…` : first;
}

function recommendationKey(recommendation: Pick<ActivityRecommendationResult, 'harnessType' | 'activity'>) {
  return `${recommendation.harnessType}:${recommendation.activity}`;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.slice(0, 4).join(', ');
  if (typeof value === 'object') return JSON.stringify(value).slice(0, 180);
  return String(value).slice(0, 180);
}

function inputValues(value: unknown): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, entry] of Object.entries(asRecord(value))) {
    if (entry === null || entry === undefined || entry === '') continue;
    output[key] = typeof entry === 'object' ? JSON.stringify(entry) : String(entry);
  }
  return output;
}

function sameParameters(left: unknown, right: Record<string, string>): boolean {
  const a = inputValues(left);
  const keys = new Set([...Object.keys(a), ...Object.keys(right)]);
  for (const key of keys) {
    if (String(a[key] ?? '') !== String(right[key] ?? '')) return false;
  }
  return true;
}

function buildReviewPrompt(activity: HarnessActivityItem): string {
  const harness = HARNESS_CATALOG[activity.harnessType as HarnessType];
  const def = harness?.activities.find((entry) => entry.key === activity.activity);
  const specialist = harness?.label ?? activity.harnessType;
  const label = def ? naturalActivityLabel(def.label) : activity.title;
  return `Revisa conmigo el resultado de la actividad «${label}» de ${specialist}. Ayúdame a interpretarlo y decidir el siguiente paso. No ejecutes acciones.`;
}

export default function OfficeActivitySelector({
  sessionId,
  activeHarnesses,
  intention,
  onTalkToAvril,
  onReviewResults,
  onAssigned,
}: {
  sessionId: string;
  activeHarnesses: HarnessType[];
  intention: string;
  onTalkToAvril?: () => void;
  onReviewResults?: (prompt: string, activityId: string) => void;
  onAssigned?: (runId: string, activityId: string) => void;
}) {
  const [readiness, setReadiness] = useState<HarnessReadiness[]>([]);
  const [sections, setSections] = useState<BlueprintSection[]>([]);
  const [missions, setMissions] = useState<ActivityMissionOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [contextNonce, setContextNonce] = useState(0);
  const [error, setError] = useState('');
  const [modelRecommendations, setModelRecommendations] = useState<ActivityRecommendationResult[]>([]);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState('');
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [preflightEditing, setPreflightEditing] = useState(false);
  const [startingKey, setStartingKey] = useState('');
  const [startError, setStartError] = useState('');
  const [started, setStarted] = useState('');
  const [activities, setActivities] = useState<HarnessActivityItem[]>([]);
  const [activityError, setActivityError] = useState('');
  const [currentActivityId, setCurrentActivityId] = useState('');
  const forceNextRef = useRef(false);

  useEffect(() => {
    let live = true;
    async function load() {
      setLoading(true);
      setError('');
      setModelRecommendations([]);
      setModelError('');
      setPreflight(null);
      setPreflightEditing(false);
      setStartError('');
      setStarted('');
      const headers: Record<string, string> = DASHBOARD_TOKEN
        ? { 'x-dashboard-token': DASHBOARD_TOKEN }
        : {};
      const [contractRes, blueprintRes, missionsRes] = await Promise.all([
        fetch(`/api/orchestration/harness-contracts?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'include',
          cache: 'no-store',
          headers,
        }).catch(() => null),
        fetch(`/api/orchestration/blueprint?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'include',
          cache: 'no-store',
          headers,
        }).catch(() => null),
        fetch(`/api/orchestration/missions?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'include',
          cache: 'no-store',
          headers,
        }).catch(() => null),
      ]);
      if (!live) return;

      if (contractRes?.ok) {
        const data = await contractRes.json().catch(() => ({}));
        setReadiness(Array.isArray(data?.harnesses) ? data.harnesses : []);
      } else {
        setError('No se pudo comprobar la disponibilidad; puedes explorar actividades o hablar con Avril.');
      }

      if (blueprintRes?.ok) {
        const data = await blueprintRes.json().catch(() => ({}));
        const next = Array.isArray(data?.blueprint?.sections) ? data.blueprint.sections : [];
        setSections(next);
      }
      if (missionsRes?.ok) {
        const data = await missionsRes.json().catch(() => ({}));
        const rows = Array.isArray(data?.missions) ? data.missions : [];
        setMissions(
          rows
            .filter((mission: any) => mission && typeof mission._id === 'string')
            .map((mission: any) => ({
              id: mission._id,
              title: typeof mission.title === 'string' ? mission.title : undefined,
              status: typeof mission.status === 'string' ? mission.status : undefined,
            }))
        );
      }
      setLoading(false);
    }
    void load();
    return () => {
      live = false;
    };
  }, [sessionId, contextNonce]);

  const refreshActivities = useCallback(async () => {
    try {
      const response = await fetch(
        `/api/orchestration/harness/activities?sessionId=${encodeURIComponent(sessionId)}&includeResult=true&limit=20`,
        {
          credentials: 'include',
          cache: 'no-store',
          headers: DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {},
        }
      );
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        activities?: HarnessActivityItem[];
      };
      if (!response.ok || body.ok !== true) {
        setActivityError('No se pudo consultar el estado de la actividad.');
        return;
      }
      setActivities(Array.isArray(body.activities) ? body.activities : []);
      setActivityError('');
    } catch {
      setActivityError('No se pudo consultar el estado de la actividad.');
    }
  }, [sessionId]);

  useEffect(() => {
    void refreshActivities();
  }, [refreshActivities]);

  const hasLiveActivity = activities.some(
    (activity) => activity.status === 'queued' || activity.status === 'running'
  );

  useEffect(() => {
    if (!hasLiveActivity) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refreshActivities();
    }, 3_000);
    return () => clearInterval(timer);
  }, [hasLiveActivity, refreshActivities]);

  const currentActivity = useMemo(() => {
    const ordered = [...activities].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    return (
      (currentActivityId
        ? ordered.find((activity) => activity.activityId === currentActivityId)
        : null) ??
      ordered[0] ??
      null
    );
  }, [activities, currentActivityId]);

  const prefill = useMemo(() => {
    const known = (key: string) => {
      const section = sections.find((entry) => entry.key === key);
      if (!section || section.status === 'unknown' || section.status === 'hypothesis') return [];
      return (section.values ?? []).filter(Boolean);
    };
    const website = known('website').find((value) => /^https?:\/\//i.test(value.trim()))?.trim();
    const idealCustomer = known('ideal_customer').join(' · ').trim();
    const values: Record<string, Record<string, string>> = {};
    if (website) values['site_audit:site_audit'] = { url: website };
    if (idealCustomer) values['discover_prospects:discover_prospects'] = { icp: idealCustomer };
    return values;
  }, [sections]);

  const contextFingerprint = useMemo(() => {
    const relevantSections = sections
      .filter((section) => section.status !== 'unknown' && (section.values ?? []).length > 0)
      .map((section) => ({
        key: section.key,
        status: section.status ?? 'unknown',
        values: (section.values ?? []).slice(0, 3),
      }));
    const relevantReadiness = readiness
      .filter((entry) => activeHarnesses.includes(entry.harnessType as HarnessType))
      .map((entry) => ({
        harnessType: entry.harnessType,
        active: entry.active,
        activities: entry.activities.map((activity) => ({
          activity: activity.activity,
          status: activity.status,
          activeBecause: activity.activeBecause,
          humanNeeds: activity.humanNeeds,
        })),
      }));
    return hashContext(
      JSON.stringify({
        version: ACTIVITY_RECOMMENDATION_VERSION,
        sessionId,
        intention: intention.trim(),
        activeHarnesses,
        blueprint: relevantSections,
        readiness: relevantReadiness,
      })
    );
  }, [sections, readiness, activeHarnesses, intention, sessionId]);

  const { recommended, cautions, initialHarness, initialActivity } = useMemo(() => {
    const readinessByHarness = new Map(readiness.map((entry) => [entry.harnessType, entry]));
    const recommendedNext: ActivityRecommendation[] = [];
    const cautionNext: Record<string, string> = {};

    for (const harnessType of activeHarnesses) {
      for (const activity of HARNESS_CATALOG[harnessType].activities) {
        const key = `${harnessType}:${activity.key}`;
        const caution = activityRecommendationCaution(harnessType, activity.key);
        if (caution) cautionNext[key] = caution;

        const readinessActivity = readinessByHarness
          .get(harnessType)
          ?.activities.find((entry) => entry.activity === activity.key);
        const pertinent = Boolean(readinessActivity?.activeBecause.length);
        const missionBlocked = Boolean(activity.requiresMission && missions.length === 0);
        const blocked = readinessActivity
          ? BLOCKED_ACTIVITY_STATUSES.has(readinessActivity.status) || missionBlocked
          : missionBlocked;
        if (pertinent && !blocked && !cautionNext[key]) {
          recommendedNext.push({
            harnessType,
            activity: activity.key,
            reason: readinessActivity?.activeBecause.join(' · '),
          });
        }
      }
    }

    let initial = recommendedNext[0];
    if (!initial) {
      for (const harnessType of activeHarnesses) {
        for (const activity of HARNESS_CATALOG[harnessType].activities) {
          const readinessActivity = readinessByHarness
            .get(harnessType)
            ?.activities.find((entry) => entry.activity === activity.key);
          const blocked =
            (readinessActivity ? BLOCKED_ACTIVITY_STATUSES.has(readinessActivity.status) : false) ||
            Boolean(activity.requiresMission && missions.length === 0);
          if (!blocked && !cautionNext[`${harnessType}:${activity.key}`]) {
            initial = { harnessType, activity: activity.key };
            break;
          }
        }
        if (initial) break;
      }
    }
    const firstHarness =
      initial?.harnessType ?? activeHarnesses[0] ?? HARNESS_CATALOG.marketing.key;
    const firstActivity = initial?.activity ?? HARNESS_CATALOG[firstHarness].activities[0]?.key;
    return {
      recommended: recommendedNext,
      cautions: cautionNext,
      initialHarness: firstHarness,
      initialActivity: firstActivity,
    };
  }, [activeHarnesses, readiness, missions]);

  const prefillWithModel = useMemo(() => {
    const next: Record<string, Record<string, string>> = {};
    for (const [key, values] of Object.entries(prefill)) next[key] = { ...values };
    for (const recommendation of modelRecommendations) {
      const key = recommendationKey(recommendation);
      next[key] = { ...(next[key] ?? {}), ...recommendation.parameters };
    }
    return next;
  }, [prefill, modelRecommendations]);

  useEffect(() => {
    if (loading) return;
    if (!intention.trim() || activeHarnesses.length === 0) {
      setModelRecommendations([]);
      setModelLoading(false);
      setModelError('');
      return;
    }

    const force = forceNextRef.current;
    forceNextRef.current = false;
    if (!force) {
      const cached = readCachedRecommendations(sessionId);
      if (cached && cached.key === contextFingerprint) {
        setModelRecommendations(cached.recommendations);
        setModelError(
          cached.reason
            ? FALLBACK_MESSAGES[cached.reason] ??
                'No se pudieron generar recomendaciones; puedes explorar otras actividades o hablar con Avril.'
            : ''
        );
        setModelLoading(false);
        return;
      }
    }

    const controller = new AbortController();
    let alive = true;
    setModelLoading(true);
    setModelError('');
    fetch('/api/orchestration/activity-recommendations', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, force }),
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as
          | ActivityRecommendationResponse
          | { ok: false; error?: { message?: string } };
        if (!alive) return;
        if (!response.ok || body?.ok !== true) {
          setModelRecommendations([]);
          setModelError(
            'No se pudieron generar recomendaciones; puedes explorar otras actividades o hablar con Avril.'
          );
          return;
        }
        const payload = body as ActivityRecommendationResponse;
        if (payload.recommendations.length) {
          setModelRecommendations(payload.recommendations);
          setModelError('');
          writeCachedRecommendations(sessionId, {
            key: contextFingerprint,
            recommendations: payload.recommendations,
          });
        } else {
          const message =
            FALLBACK_MESSAGES[payload.reason ?? ''] ??
            'No hay recomendaciones para esta intención; puedes explorar otras actividades o hablar con Avril.';
          setModelRecommendations([]);
          setModelError(message);
          writeCachedRecommendations(sessionId, {
            key: contextFingerprint,
            recommendations: [],
            ...(payload.reason ? { reason: payload.reason } : {}),
          });
        }
      })
      .catch((error: unknown) => {
        if (!alive || (error instanceof DOMException && error.name === 'AbortError')) return;
        setModelRecommendations([]);
        setModelError(
          'No se pudieron generar recomendaciones; puedes explorar otras actividades o hablar con Avril.'
        );
      })
      .finally(() => {
        if (alive) setModelLoading(false);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [loading, sessionId, intention, activeHarnesses.length, contextFingerprint]);

  function regenerate() {
    forceNextRef.current = true;
    setLoading(true);
    setContextNonce((value) => value + 1);
  }

  function activityFor(recommendation: ActivityRecommendationResult): ActivityDef | null {
    return (
      HARNESS_CATALOG[recommendation.harnessType]?.activities.find(
        (activity) => activity.key === recommendation.activity
      ) ?? null
    );
  }

  function valuesFor(recommendation: ActivityRecommendationResult) {
    return { ...(prefillWithModel[recommendationKey(recommendation)] ?? {}) };
  }

  function effectiveParameters(recommendation: ActivityRecommendationResult) {
    const activity = activityFor(recommendation);
    const values = valuesFor(recommendation);
    if (!activity) return values;
    for (const field of activity.inputFields) {
      if (!String(values[field.key] ?? '').trim() && field.defaultValue !== undefined) {
        values[field.key] = String(field.defaultValue);
      }
    }
    return values;
  }

  function completedWithSameParameters(recommendation: ActivityRecommendationResult) {
    const params = effectiveParameters(recommendation);
    return activities.some(
      (activity) =>
        activity.status === 'completed' &&
        activity.harnessType === recommendation.harnessType &&
        activity.activity === recommendation.activity &&
        sameParameters(activity.input, params)
    );
  }

  const visibleModelRecommendations = modelRecommendations.filter(
    (recommendation) => !completedWithSameParameters(recommendation)
  );
  const visibleRecommended = recommended.filter(
    (recommendation) => !completedWithSameParameters({
      harnessType: recommendation.harnessType,
      activity: recommendation.activity,
      reason: recommendation.reason ?? '',
      parameters: {},
      expectedResult: '',
    })
  );
  const effectiveRecommended = visibleModelRecommendations.length
    ? visibleModelRecommendations.map((recommendation) => ({
        harnessType: recommendation.harnessType,
        activity: recommendation.activity,
        reason: recommendation.reason,
      }))
    : visibleRecommended;

  function missingRequired(recommendation: ActivityRecommendationResult, values: Record<string, string>) {
    const activity = activityFor(recommendation);
    return activity
      ? activity.inputFields.filter((field) => {
          if (field.required !== true) return false;
          const value = String(values[field.key] ?? '').trim();
          if (!value) return true;
          if (field.type === 'url') {
            const candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
            try {
              const parsed = new URL(candidate);
              return !['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname.includes('.');
            } catch {
              return true;
            }
          }
          if (field.type === 'number') {
            const numeric = Number(value);
            if (!Number.isFinite(numeric)) return true;
            if (field.min !== undefined && numeric < field.min) return true;
            if (field.max !== undefined && numeric > field.max) return true;
          }
          return false;
        })
      : [];
  }

  function blockedReason(recommendation: ActivityRecommendationResult): string | null {
    const harness = readiness.find((entry) => entry.harnessType === recommendation.harnessType);
    const activity = harness?.activities.find((entry) => entry.activity === recommendation.activity);
    if (!activity) return null;
    if (!BLOCKED_ACTIVITY_STATUSES.has(activity.status)) return null;
    return (
      activity.humanNeeds.slice(0, 2).join(' · ') ||
      'Esta actividad aún no está disponible para ejecutarse.'
    );
  }

  function execute(
    recommendation: ActivityRecommendationResult,
    values: Record<string, string>,
    missionId: string
  ) {
    const key = recommendationKey(recommendation);
    setStartingKey(key);
    setStartError('');
    setStarted('');
    fetch('/api/orchestration/harness/activities', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        ...(missionId ? { missionId } : {}),
        harnessType: recommendation.harnessType,
        activity: recommendation.activity,
        input: values,
      }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          runId?: string;
          activityId?: string;
          error?: { message?: string };
        };
        if (!response.ok || body.ok !== true) {
          setStartError(body.error?.message ?? 'No se pudo iniciar la actividad.');
          return;
        }
        const activity = activityFor(recommendation);
        setStarted(`${activity ? naturalActivityLabel(activity.label) : 'La actividad'} iniciada.`);
        setPreflight(null);
        if (body.activityId) {
          setCurrentActivityId(body.activityId);
          void refreshActivities();
        }
        if (body.runId && body.activityId) onAssigned?.(body.runId, body.activityId);
      })
      .catch(() => setStartError('No se pudo iniciar la actividad.'))
      .finally(() => setStartingKey(''));
  }

  function startRecommendation(
    recommendation: ActivityRecommendationResult,
    overrideValues?: Record<string, string>
  ) {
    const activity = activityFor(recommendation);
    if (!activity) return;
    const values = overrideValues ? { ...overrideValues } : valuesFor(recommendation);
    // Los selects traen una opción inicial declarada por el catálogo; no son
    // datos libres ni una invención del modelo.
    for (const field of activity.inputFields) {
      if (field.type === 'select' && !values[field.key]) {
        values[field.key] =
          field.options?.[0]?.value ??
          (field.defaultValue !== undefined ? String(field.defaultValue) : '');
      }
    }
    const missing = missingRequired(recommendation, values);
    const missionRequired = activity.requiresMission === true;
    const blocked = blockedReason(recommendation);
    if (missing.length || missionRequired || blocked) {
      setPreflight({ recommendation, values, missionId: '' });
      setPreflightEditing(missing.length > 0);
      setStartError(blocked ?? '');
      setStarted('');
      return;
    }
    execute(recommendation, values, '');
  }

  function confirmPreflight() {
    if (!preflight) return;
    const activity = activityFor(preflight.recommendation);
    if (!activity) return;
    const missing = missingRequired(preflight.recommendation, preflight.values);
    const missionMissing = activity.requiresMission === true && !preflight.missionId;
    const blocked = blockedReason(preflight.recommendation);
    if (missing.length) {
      setStartError('Completa los datos obligatorios para iniciar.');
      return;
    }
    if (missionMissing) {
      setStartError('Selecciona una misión existente para iniciar.');
      return;
    }
    if (blocked) {
      setStartError(blocked);
      return;
    }
    execute(preflight.recommendation, preflight.values, preflight.missionId);
  }

  const preflightActivity = preflight ? activityFor(preflight.recommendation) : null;
  const preflightMissing = preflight
    ? missingRequired(preflight.recommendation, preflight.values)
    : [];
  const preflightFields = preflightActivity
    ? preflightActivity.inputFields.filter((field) => field.required === true)
    : [];
  const blueprintUrl = prefill['site_audit:site_audit']?.url ?? '';
  const preflightBlocked = preflight ? blockedReason(preflight.recommendation) : null;
  const preflightNeedsMission = Boolean(preflightActivity?.requiresMission);
  const preflightReady =
    Boolean(preflight) &&
    !preflightBlocked &&
    preflightMissing.length === 0 &&
    (!preflightNeedsMission || Boolean(preflight?.missionId));

  const currentStatusBadge = currentActivity ? toUiBadge(currentActivity.status) : null;
  const currentTerminal = currentActivity
    ? TERMINAL_ACTIVITY_STATUSES.has(currentActivity.status)
    : false;
  const currentResult = currentActivity ? asRecord(currentActivity.result) : {};
  const currentSummary = currentActivity
    ? asRecord(currentActivity.summary ?? currentResult.summary)
    : {};
  const currentSummaryEntries = Object.entries(currentSummary)
    .filter(([key]) => !RESULT_SUMMARY_HIDDEN.has(key))
    .slice(0, 6);

  function repeatCurrent() {
    if (!currentActivity || !HARNESS_CATALOG[currentActivity.harnessType as HarnessType]) return;
    startRecommendation(
      {
        harnessType: currentActivity.harnessType as HarnessType,
        activity: currentActivity.activity,
        reason: 'Repetición solicitada por el usuario.',
        parameters: {},
        expectedResult: '',
      },
      inputValues(currentActivity.input)
    );
  }

  return (
    <GlassPanel className="space-y-3 p-4">
      <div>
        <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          4 · Comenzar a trabajar
        </p>
        <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>Tu equipo está listo</h4>
        <p className="mt-1 max-w-2xl text-[11px] text-muted-foreground">
          Elige una actividad recomendada para tu intención. Si falta algún dato, lo verás antes de iniciar.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] text-muted-foreground">
          {modelLoading
            ? 'Buscando recomendaciones…'
            : visibleModelRecommendations.length
              ? 'Recomendaciones para tu intención.'
              : effectiveRecommended.length
                ? 'Otras sugerencias disponibles en el catálogo.'
                : 'Sin recomendaciones para esta intención.'}
        </p>
        <button
          type="button"
          onClick={regenerate}
          disabled={modelLoading || loading}
          className="rounded-full border border-border/60 bg-background/40 px-2.5 py-1 text-[10px] text-foreground transition-colors hover:border-border disabled:opacity-50"
        >
          Regenerar recomendaciones
        </button>
      </div>

      {error ? (
        <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          {error}
        </p>
      ) : null}
      {activityError && !currentActivity ? (
        <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-[11px] text-amber-200">
          {activityError}
        </p>
      ) : null}

      {currentActivity ? (
        <div className="rounded-xl border border-border/60 bg-background/30 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                Actividad actual
              </p>
              <p className="mt-0.5 text-sm font-medium text-foreground">
                {HARNESS_CATALOG[currentActivity.harnessType as HarnessType]
                  ? naturalActivityLabel(
                      HARNESS_CATALOG[currentActivity.harnessType as HarnessType].activities.find(
                        (activity) => activity.key === currentActivity.activity
                      )?.label ?? currentActivity.title
                    )
                  : currentActivity.title}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {HARNESS_CATALOG[currentActivity.harnessType as HarnessType]?.label ?? currentActivity.harnessType}
              </p>
            </div>
            {currentStatusBadge ? <Pill label={currentStatusBadge.label} tone={currentStatusBadge.tone} /> : null}
          </div>

          {currentActivity.status === 'queued' ? (
            <p className="mt-2 text-[11px] text-muted-foreground">
              En cola. Se actualizará automáticamente cuando empiece a ejecutarse.
            </p>
          ) : null}
          {currentActivity.status === 'running' ? (
            <p className="mt-2 text-[11px] text-muted-foreground">Ejecutando. El estado se actualiza automáticamente.</p>
          ) : null}
          {currentActivity.error ? (
            <p className="mt-2 text-[10px] text-rose-300">{currentActivity.error}</p>
          ) : null}
          {activityError ? <p className="mt-2 text-[10px] text-rose-300">{activityError}</p> : null}

          {currentActivity.status === 'completed' ? (
            <div className="mt-2">
              {currentSummaryEntries.length ? (
                <dl className="grid grid-cols-2 gap-1.5 md:grid-cols-3">
                  {currentSummaryEntries.map(([key, value]) => (
                    <div key={key} className="rounded-lg border border-border/50 bg-background/30 px-2 py-1.5">
                      <dt className="text-[9px] font-heading uppercase tracking-wide text-muted-foreground">
                        {key.replaceAll('_', ' ')}
                      </dt>
                      <dd className="break-words text-[11px] text-foreground">{displayValue(value)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-[11px] text-muted-foreground">Resultado disponible en el detalle.</p>
              )}
            </div>
          ) : null}

          {currentTerminal ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {onReviewResults ? (
                <button
                  type="button"
                  onClick={() => onReviewResults(buildReviewPrompt(currentActivity), currentActivity.activityId)}
                  className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-foreground transition-colors hover:bg-brand/25"
                >
                  Revisar resultados con Avril
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => repeatCurrent()}
                className="rounded-full border border-border/60 bg-background/40 px-3 py-1 text-[11px] text-foreground"
              >
                Repetir actividad
              </button>
              <button
                type="button"
                onClick={regenerate}
                disabled={modelLoading}
                className="rounded-full border border-border/60 bg-background/40 px-3 py-1 text-[11px] text-foreground disabled:opacity-50"
              >
                Recomendar siguiente actividad
              </button>
            </div>
          ) : null}

          {currentActivity.status === 'completed' ? (
            <details className="mt-2 rounded-lg border border-border/50 bg-background/20 px-2 py-1.5">
              <summary className="cursor-pointer text-[10px] text-muted-foreground">Ver resultado completo</summary>
              <div className="mt-2">
                <ActivityResultsPanel activities={[currentActivity]} />
              </div>
            </details>
          ) : null}
        </div>
      ) : null}

      {loading ? (
        <p className="text-[11px] text-muted-foreground">Evaluando actividades y contexto…</p>
      ) : activeHarnesses.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">No hay especialistas activos en esta sesión.</p>
      ) : (
        <>
          {visibleModelRecommendations.length ? (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {visibleModelRecommendations.slice(0, 3).map((recommendation) => {
                const activity = activityFor(recommendation);
                if (!activity) return null;
                const missing = missingRequired(recommendation, valuesFor(recommendation));
                const missionRequired = activity.requiresMission === true;
                const blocked = blockedReason(recommendation);
                const selected =
                  preflight?.recommendation.harnessType === recommendation.harnessType &&
                  preflight?.recommendation.activity === recommendation.activity;
                return (
                  <article
                    key={recommendationKey(recommendation)}
                    className={cn(
                      'flex flex-col rounded-xl border bg-background/30 p-3',
                      selected ? 'border-brand/60' : 'border-border/60'
                    )}
                  >
                    <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                      {HARNESS_CATALOG[recommendation.harnessType].label} · responsable
                    </p>
                    <h5 className="mt-0.5 text-sm font-medium text-foreground">{naturalActivityLabel(activity.label)}</h5>
                    <p className="mt-1 text-[11px] text-muted-foreground">{oneSentence(activity.description)}</p>
                    <p className="mt-2 text-[11px] text-foreground/80">
                      <span className="font-heading uppercase tracking-wide text-muted-foreground">Resultado: </span>
                      {recommendation.expectedResult}
                    </p>
                    {(missing.length || missionRequired || blocked) && !selected ? (
                      <p className="mt-1 text-[10px] text-amber-200">
                        {blocked ? 'Requiere una revisión antes de iniciar.' : 'Faltan datos o autorización.'}
                      </p>
                    ) : null}
                    <div className="mt-auto pt-3">
                      <button
                        type="button"
                        onClick={() => startRecommendation(recommendation)}
                        disabled={startingKey === recommendationKey(recommendation)}
                        className="inline-flex h-8 items-center justify-center rounded-full border border-brand/40 bg-brand/15 px-3 font-heading text-[11px] text-foreground transition-colors hover:bg-brand/25 disabled:opacity-50"
                      >
                        {startingKey === recommendationKey(recommendation)
                          ? 'Iniciando…'
                          : 'Iniciar actividad'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : modelLoading ? (
            <p className="text-[11px] text-muted-foreground">Buscando recomendaciones…</p>
          ) : (
            <div className="rounded-xl border border-border/60 bg-background/30 p-3">
              <p className="text-[12px] font-medium text-foreground">
                No hay actividades recomendadas para esta intención.
              </p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {modelError
                  ? `${modelError}${
                      recommended.length
                        ? ' Hay sugerencias por intención en el catálogo; puedes explorarlas abajo.'
                        : ' Puedes explorar el catálogo completo o pedirle a Avril que te ayude a decidir.'
                    }`
                  : recommended.length
                    ? 'Hay otras sugerencias por intención en el catálogo; puedes explorarlas abajo.'
                    : 'No hay otras actividades pertinentes y ejecutables ahora mismo. Puedes continuar con Avril.'}
              </p>
              {onTalkToAvril ? (
                <button
                  type="button"
                  onClick={onTalkToAvril}
                  className="mt-2 rounded-full border border-border/60 bg-background/40 px-3 py-1 text-[11px] text-foreground transition-colors hover:border-border"
                >
                  Hablar con Avril
                </button>
              ) : null}
            </div>
          )}

          {preflight ? (
            <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3">
              <p className="text-[11px] font-medium text-foreground">
                Antes de iniciar: {preflightActivity ? naturalActivityLabel(preflightActivity.label) : 'actividad'}
              </p>
              {preflightBlocked ? (
                <p className="mt-1 text-[10px] text-amber-200">{preflightBlocked}</p>
              ) : null}
              {preflightFields.length ? (
                preflightEditing ? (
                <div className="mt-2 space-y-2">
                  <p className="text-[10px] text-muted-foreground">
                    {preflightMissing.length
                      ? 'Completa o corrige los datos obligatorios:'
                      : 'Datos obligatorios completos.'}
                  </p>
                  {preflightFields.map((field) => (
                    <label key={field.key} className="block text-[10px] text-muted-foreground">
                      <span className="font-heading uppercase tracking-wide">
                        {field.label} *
                      </span>
                      {field.type === 'textarea' ? (
                        <textarea
                          value={preflight.values[field.key] ?? ''}
                          onChange={(event) =>
                            setPreflight((current) =>
                              current
                                ? {
                                    ...current,
                                    values: { ...current.values, [field.key]: event.target.value },
                                  }
                                : current
                            )
                          }
                          rows={3}
                          className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
                        />
                      ) : field.type === 'select' ? (
                        <select
                          value={preflight.values[field.key] ?? field.options?.[0]?.value ?? ''}
                          onChange={(event) =>
                            setPreflight((current) =>
                              current
                                ? {
                                    ...current,
                                    values: { ...current.values, [field.key]: event.target.value },
                                  }
                                : current
                            )
                          }
                          className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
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
                          value={preflight.values[field.key] ?? ''}
                          onChange={(event) =>
                            setPreflight((current) =>
                              current
                                ? {
                                    ...current,
                                    values: { ...current.values, [field.key]: event.target.value },
                                  }
                                : current
                            )
                          }
                          min={field.min}
                          max={field.max}
                          className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
                        />
                      )}
                    </label>
                  ))}
                  {preflightFields.some((field) => field.type === 'url') && blueprintUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setPreflight((current) =>
                          current
                            ? {
                                ...current,
                                values: { ...current.values, url: blueprintUrl },
                              }
                            : current
                        )
                      }
                      className="text-[10px] text-brand hover:underline"
                    >
                      Usar la URL del Blueprint: {blueprintUrl}
                    </button>
                  ) : null}
                </div>
                ) : (
                  <div className="mt-2 rounded-lg border border-border/60 bg-background/40 p-2">
                    <p className="text-[10px] text-muted-foreground">Datos obligatorios completos.</p>
                    {preflightFields.map((field) => (
                      <p key={field.key} className="mt-1 text-[11px] text-foreground">
                        {field.label}:{' '}
                        <span className="font-medium">{preflight.values[field.key] ?? '—'}</span>
                        {field.type === 'url' && blueprintUrl === preflight.values[field.key] ? (
                          <span className="text-[10px] text-muted-foreground"> · desde Blueprint</span>
                        ) : null}
                      </p>
                    ))}
                    <button
                      type="button"
                      onClick={() => setPreflightEditing(true)}
                      className="mt-1 text-[10px] text-brand hover:underline"
                    >
                      Editar datos
                    </button>
                  </div>
                )
              ) : (
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Esta actividad no requiere datos obligatorios.
                </p>
              )}
              {preflightNeedsMission ? (
                <label className="mt-2 block text-[10px] text-muted-foreground">
                  <span className="font-heading uppercase tracking-wide">Misión existente *</span>
                  <select
                    value={preflight.missionId}
                    onChange={(event) =>
                      setPreflight((current) =>
                        current ? { ...current, missionId: event.target.value } : current
                      )
                    }
                    className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
                  >
                    <option value="">Selecciona una misión…</option>
                    {missions.map((mission) => (
                      <option key={mission.id} value={mission.id}>
                        {mission.title ?? mission.id}
                        {mission.status ? ` · ${mission.status}` : ''}
                      </option>
                    ))}
                  </select>
                  {missions.length === 0 ? (
                    <span className="mt-1 block text-[10px] text-amber-200">
                      No hay misiones existentes. Créala desde el chat o el panel de misiones; no se crea automáticamente.
                    </span>
                  ) : null}
                </label>
              ) : null}
              {startError ? <p className="mt-2 text-[10px] text-rose-300">{startError}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void confirmPreflight()}
                  disabled={!preflightReady || Boolean(startingKey)}
                  className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-foreground transition-colors hover:bg-brand/25 disabled:opacity-50"
                >
                  {startingKey ? 'Iniciando…' : 'Iniciar actividad'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreflight(null);
                    setPreflightEditing(false);
                    setStartError('');
                  }}
                  className="rounded-full border border-border/60 bg-background/40 px-3 py-1 text-[11px] text-muted-foreground"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : null}

          {started ? (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
              {started}
            </p>
          ) : null}
          {startError && !preflight ? (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
              {startError}
            </p>
          ) : null}

          <details className="rounded-xl border border-border/60 bg-background/20">
            <summary className="cursor-pointer px-3 py-2 text-[11px] font-medium text-foreground">
              Explorar otras actividades
            </summary>
            <div className="border-t border-border/50 p-2">
              <ActivityAssignPanel
                embedded
                minimal
                allowedHarnesses={activeHarnesses}
                recommended={effectiveRecommended}
                readiness={readiness}
                prefill={prefillWithModel}
                cautions={cautions}
                initialHarness={effectiveRecommended[0]?.harnessType ?? initialHarness}
                initialActivity={effectiveRecommended[0]?.activity ?? initialActivity}
                sessionId={sessionId}
                missions={missions}
                onAssigned={onAssigned}
              />
            </div>
          </details>
        </>
      )}
    </GlassPanel>
  );
}

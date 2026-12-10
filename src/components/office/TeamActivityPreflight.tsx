'use client';

/**
 * S2 — preflight de una actividad concreta dentro de Team.
 *
 * No inicia nada al abrirse: el operador revisa parámetros reales, requisitos
 * faltantes y misión; sólo el botón de confirmación hace el POST existente. Al
 * cancelar no se crea ninguna actividad. El doble clic queda bloqueado por un
 * ref, no sólo por el estado de React.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { HARNESS_CATALOG, getActivityDef, isHarnessType } from '@/convex/lib/harnessActivities';
import type { ActivityDef, HarnessType } from '@/convex/lib/harnessActivities';
import {
  activityDisplayLabel,
  activityInitialValues,
  canSubmitPreflight,
  isActivityKey,
  missingRequiredFields,
  missionRequirementMessage,
  type BlueprintSectionLite,
} from '@/src/lib/activityPreflight';
import { cn } from '@/lib/utils';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const BLOCKED_STATUSES = new Set(['needs_human', 'demo_only', 'needs_research']);

type ReadinessActivity = {
  activity: string;
  status: string;
  humanNeeds: string[];
  activeBecause: string[];
};

type ReadinessHarness = {
  harnessType: string;
  activities: ReadinessActivity[];
};

type MissionOption = {
  _id: string;
  title?: string;
  status?: string;
  availableTokens?: number;
};

export default function TeamActivityPreflight({
  sessionId,
  agentKey,
  agentName,
  harnessType,
  activityKey,
  onClose,
  onStarted,
}: {
  sessionId: string;
  agentKey: string;
  agentName: string;
  harnessType: HarnessType;
  activityKey: string;
  onClose: () => void;
  onStarted?: (result: { activityId: string; runId: string; status: string }) => void;
}) {
  const activity: ActivityDef | null = useMemo(
    () => (isActivityKey(harnessType, activityKey) ? getActivityDef(harnessType, activityKey) : null),
    [harnessType, activityKey],
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [readiness, setReadiness] = useState<ReadinessActivity | null>(null);
  const [missions, setMissions] = useState<MissionOption[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [title, setTitle] = useState('');
  const [missionId, setMissionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState('');
  const [started, setStarted] = useState<{ activityId: string; runId: string; status: string } | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let live = true;
    const headers: Record<string, string> = DASHBOARD_TOKEN
      ? { 'x-dashboard-token': DASHBOARD_TOKEN }
      : {};
    async function load() {
      setLoading(true);
      setLoadError('');
      setReadiness(null);
      setMissions([]);
      try {
        const [contractsRes, blueprintRes, missionsRes] = await Promise.all([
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
        const contracts = contractsRes?.ok ? await contractsRes.json().catch(() => ({})) : {};
        const blueprint = blueprintRes?.ok ? await blueprintRes.json().catch(() => ({})) : {};
        const missionBody = missionsRes?.ok ? await missionsRes.json().catch(() => ({})) : {};
        if (!live) return;

        const harnessRows = Array.isArray(contracts?.harnesses)
          ? (contracts.harnesses as ReadinessHarness[])
          : [];
        const harnessReadiness = harnessRows.find((row) => row.harnessType === harnessType) ?? null;
        setReadiness(
          harnessReadiness?.activities.find((entry) => entry.activity === activityKey) ?? null,
        );

        const sections: BlueprintSectionLite[] = Array.isArray(blueprint?.blueprint?.sections)
          ? blueprint.blueprint.sections
          : [];
        setValues(
          activityInitialValues({
            harnessType,
            activityKey,
            sections,
          }),
        );

        setMissions(
          Array.isArray(missionBody?.missions)
            ? (missionBody.missions as MissionOption[]).filter((mission) => mission.status === 'active')
            : [],
        );
      } catch (error) {
        if (live) setLoadError(error instanceof Error ? error.message : 'No se pudo preparar la actividad.');
      } finally {
        if (live) setLoading(false);
      }
    }
    void load();
    return () => {
      live = false;
    };
  }, [sessionId, harnessType, activityKey]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const missing = activity ? missingRequiredFields(activity, values) : [];
  // Si el contrato no se pudo leer, no se afirma que la actividad esté lista.
  // `not_triggered` solo indica que la intención no la recomienda; si el
  // operador la elige manualmente se ejecuta igual, con sus requisitos reales.
  const blockedReason = !loading && (!readiness || loadError)
    ? 'No se pudo confirmar el contrato de este arnés; no se inicia sin verificación del servidor.'
    : readiness && BLOCKED_STATUSES.has(readiness.status)
      ? readiness.humanNeeds.slice(0, 3).join(' · ') || 'Esta actividad aún no está disponible para ejecutarse.'
      : null;
  const requiresMission = Boolean(activity?.requiresMission);
  const ready = Boolean(activity) &&
    canSubmitPreflight({
      missingCount: missing.length,
      blockedReason,
      requiresMission,
      missionId,
      busy,
    });

  async function submit() {
    if (!activity || submittingRef.current || !ready) return;
    submittingRef.current = true;
    setBusy(true);
    setStartError('');
    try {
      const res = await fetch('/api/orchestration/harness/activities', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}) },
        body: JSON.stringify({
          sessionId,
          agentKey,
          ...(missionId ? { missionId } : {}),
          harnessType,
          activity: activityKey,
          ...(title.trim() ? { title: title.trim() } : {}),
          input: values,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) {
        setStartError(body?.error?.message ?? `No se pudo iniciar la actividad (HTTP ${res.status}).`);
        return;
      }
      const result = {
        activityId: String(body.activityId ?? ''),
        runId: String(body.runId ?? ''),
        status: String(body.status ?? 'queued'),
      };
      setStarted(result);
      onStarted?.(result);
    } catch (error) {
      setStartError(error instanceof Error ? error.message : 'No se pudo iniciar la actividad.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  if (!activity) {
    return (
      <Overlay onClose={onClose}>
        <GlassPanel className="w-full max-w-lg space-y-3 p-4">
          <p className={cn(avrilTypography.card, 'text-sm')}>Actividad no válida</p>
          <p className="text-[11px] text-muted-foreground">
            Esa actividad no pertenece al contrato de {isHarnessType(harnessType) ? HARNESS_CATALOG[harnessType].label : harnessType}.
          </p>
          <button type="button" onClick={onClose} className="rounded-full border border-border/60 px-3 py-1 text-[11px]">
            Cerrar
          </button>
        </GlassPanel>
      </Overlay>
    );
  }

  return (
    <Overlay onClose={busy ? () => {} : onClose}>
      <GlassPanel className="max-h-[86vh] w-full max-w-2xl overflow-y-auto space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-muted-foreground">
              Iniciar actividad
            </p>
            <h4 className={cn(avrilTypography.card, 'mt-0.5 truncate text-sm')}>
              {activityDisplayLabel(harnessType, activityKey)}
            </h4>
            <p className="text-[11px] text-muted-foreground">
              {agentName} · {HARNESS_CATALOG[harnessType].label}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground disabled:opacity-40"
          >
            Cerrar
          </button>
        </div>

        <p className="text-[11px] text-muted-foreground">{activity.description}</p>

        {loading ? <p className="text-[11px] text-muted-foreground">Leyendo contrato, Blueprint y misiones…</p> : null}
        {loadError ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
            {loadError}. Puedes revisar los parámetros, pero no se iniciará sin contrato.
          </p>
        ) : null}
        {blockedReason ? (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
            Bloqueada: {blockedReason}
          </p>
        ) : null}

        {activity.inputFields.length ? (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {activity.inputFields.map((field) => (
              <label
                key={field.key}
                className={cn(
                  'block text-[11px] text-muted-foreground',
                  (field.type === 'textarea' || field.type === 'select') && 'md:col-span-2',
                )}
              >
                <span className="font-heading uppercase tracking-wide">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
                {field.type === 'textarea' ? (
                  <textarea
                    value={values[field.key] ?? ''}
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                    placeholder={field.placeholder}
                    rows={field.rows ?? 3}
                    className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 font-mono text-[11px] text-foreground"
                  />
                ) : field.type === 'select' ? (
                  <select
                    value={values[field.key] ?? field.options?.[0]?.value ?? ''}
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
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
                    onChange={(event) => setValues((current) => ({ ...current, [field.key]: event.target.value }))}
                    placeholder={field.placeholder}
                    min={field.min}
                    max={field.max}
                    className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
                  />
                )}
                {field.help ? <span className="mt-1 block text-[10px] text-muted-foreground/80">{field.help}</span> : null}
                {field.required && !String(values[field.key] ?? '').trim() ? (
                  <span className="mt-1 block text-[10px] text-amber-200">Falta este dato obligatorio.</span>
                ) : null}
              </label>
            ))}
            <label className="block text-[11px] text-muted-foreground md:col-span-2">
              <span className="font-heading uppercase tracking-wide">Título (opcional)</span>
              <input
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={activity.defaultTitle}
                className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
              />
            </label>
          </div>
        ) : (
          <p className="rounded-lg border border-border/60 bg-background/40 px-2 py-1.5 text-[11px] text-muted-foreground">
            Esta actividad no necesita parámetros adicionales.
          </p>
        )}

        {requiresMission ? (
          <label className="block text-[11px] text-muted-foreground">
            <span className="font-heading uppercase tracking-wide">Misión existente *</span>
            <select
              value={missionId}
              onChange={(event) => setMissionId(event.target.value)}
              className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
            >
              <option value="">Selecciona una misión autorizada…</option>
              {missions.map((mission) => (
                <option key={mission._id} value={mission._id}>
                  {mission.title ?? mission._id}
                  {typeof mission.availableTokens === 'number' ? ` · ${mission.availableTokens} tokens` : ''}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-[10px] text-muted-foreground">
              {missionRequirementMessage(requiresMission, missions.length)}
            </span>
          </label>
        ) : null}

        {missing.length ? (
          <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
            Faltan datos obligatorios: {missing.map((field) => field.label).join(', ')}.
          </p>
        ) : null}
        {startError ? (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-200">
            {startError}
          </p>
        ) : null}
        {started ? (
          <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-200">
            Actividad {started.status === 'running' ? 'en ejecución' : 'en cola'} · activityId{' '}
            <span className="font-mono">{started.activityId}</span> · runId{' '}
            <span className="font-mono">{started.runId}</span>. El resultado aparecerá cuando el worker real la cierre.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!ready || Boolean(started)}
            className="inline-flex h-9 items-center justify-center rounded-full border border-brand/40 bg-brand/15 px-4 font-heading text-xs text-foreground transition-colors hover:bg-brand/25 disabled:opacity-50"
          >
            {busy ? 'Iniciando…' : 'Confirmar y poner en cola'}
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-full border border-border/60 bg-background/40 px-3 py-1.5 text-[11px] text-muted-foreground disabled:opacity-40"
          >
            {started ? 'Cerrar' : 'Cancelar'}
          </button>
          <span className="text-[10px] text-muted-foreground">
            No se crea nada hasta confirmar. Si el worker no está activo, queda en cola.
          </span>
        </div>
      </GlassPanel>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3" onClick={onClose}>
      <div role="dialog" aria-modal="true" onClick={(event) => event.stopPropagation()} className="w-full max-w-2xl">
        {children}
      </div>
    </div>
  );
}

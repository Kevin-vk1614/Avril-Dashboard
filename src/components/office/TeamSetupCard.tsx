'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Sparkles, Users } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';
import { displayAgentName, isNativeOrchestrator, NATIVE_ORCHESTRATOR_DESCRIPTION } from '@/src/lib/agentDisplay';
import { recommendHarnesses } from '@/src/modules/team/recommendation';
import { activateNativeAgents, type TeamActivationKind } from '@/src/lib/activateNativeAgents';

type Agent = { agentKey: string; name: string; role: string; status: string };
type BlueprintSection = { status?: string; values?: string[] };
type BlueprintResponse = { ok?: boolean; blueprint?: { sections?: BlueprintSection[] } };

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

const OPTIONS = [
  { key: 'marketing', label: 'Marketing', hint: 'Posicionamiento, landing y campañas' },
  { key: 'prospecting', label: 'Prospección', hint: 'Descubrimiento de oportunidades' },
  { key: 'b2b', label: 'B2B', hint: 'Cualificación y relación con cuentas' },
  { key: 'support', label: 'Soporte', hint: 'Tickets, incidencias y handoff' },
  { key: 'research', label: 'Investigación', hint: 'Evidencia, comparación y recomendación' },
] as const;

const HARNESS_LABELS: Record<string, string> = {
  marketing: 'Marketing',
  prospecting: 'Prospección',
  b2b: 'B2B',
  support: 'Soporte',
  research: 'Investigación',
};

export default function TeamSetupCard({
  sessionId,
  agents,
  intention,
  onChanged,
  onOpenTeam,
}: {
  sessionId: string;
  agents: Agent[];
  intention: string;
  onChanged: () => void;
  onOpenTeam: () => void;
}) {
  const orchestrator = agents.find((agent) => agent.role === 'orchestrator' || agent.agentKey === 'swarm-strategy');
  const activeSpecialists = agents.filter(
    (agent) =>
      agent.role !== 'orchestrator' &&
      agent.agentKey !== 'swarm-strategy' &&
      agent.status !== 'error' &&
      agent.status !== 'completed'
  );
  const active = new Set(activeSpecialists.map((agent) => agent.agentKey));
  const activeRoles = new Set(activeSpecialists.map((agent) => agent.role));
  const [blueprintContext, setBlueprintContext] = useState('');
  const [selected, setSelected] = useState<TeamActivationKind[]>([]);
  const [expanded, setExpanded] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    async function loadBlueprintContext() {
      try {
        const res = await fetch(`/api/orchestration/blueprint?sessionId=${encodeURIComponent(sessionId)}`, {
          credentials: 'include',
          cache: 'no-store',
          headers: DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {},
        });
        const data = (await res.json().catch(() => ({}))) as BlueprintResponse;
        if (!live || !res.ok || !data?.ok) return;
        const sections = Array.isArray(data.blueprint?.sections) ? data.blueprint.sections : [];
        const context = sections
          .filter((section) => section.status !== 'unknown' && (section.values?.length ?? 0) > 0)
          .map((section) => (section.values ?? []).join(' · '))
          .join('\n')
          .slice(0, 4_000);
        if (live) setBlueprintContext(context);
      } catch {
        // La recomendación sigue funcionando solo con la intención.
      }
    }
    void loadBlueprintContext();
    return () => {
      live = false;
    };
  }, [sessionId]);

  const recommendations = useMemo(
    () => recommendHarnesses(intention, blueprintContext),
    [intention, blueprintContext]
  );
  const recommendationByKey = useMemo(
    () => new Map(recommendations.map((recommendation) => [recommendation.key, recommendation])),
    [recommendations]
  );
  const orderedOptions = useMemo(
    () =>
      [...OPTIONS].sort(
        (a, b) =>
          Number(Boolean(recommendationByKey.get(b.key))) -
          Number(Boolean(recommendationByKey.get(a.key)))
      ),
    [recommendationByKey]
  );

  // Si ya hay especialistas, la tarjeta arranca contraída. Al confirmar el
  // equipo se contrae sola y muestra únicamente los arneses activos.
  useEffect(() => {
    setExpanded(activeSpecialists.length === 0);
  }, [activeSpecialists.length]);

  async function addAgents(keys: TeamActivationKind[]) {
    if (!keys.length) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await activateNativeAgents(sessionId, keys);
      if (outcome.activated.length || outcome.alreadyActive.length) {
        setSelected([]);
        onChanged();
      }
      if (outcome.failed.length) {
        setError(
          outcome.failed.map((failure) => `${failure.key}: ${failure.error}`).join(' · ') ||
            'No se pudo activar el equipo completo.'
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            3 · Equipo de trabajo
          </p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>
            {expanded ? 'Especialistas recomendados' : 'Equipo confirmado'}
          </h4>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {expanded
              ? 'La recomendación combina la intención y el Blueprint. Tú eliges a quién activar.'
              : `Estos arneses están activos en la sesión. ${
                  orchestrator ? displayAgentName(orchestrator) : 'Avril'
                } los coordina.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeSpecialists.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((value) => !value)}
              className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {expanded ? 'Contraer' : 'Editar equipo'}
            </button>
          ) : null}
          <button type="button" onClick={onOpenTeam} className="text-[10px] text-brand hover:underline">
            Abrir Team
          </button>
        </div>
      </div>

      {!expanded && activeSpecialists.length > 0 ? (
        <div className="space-y-2 rounded-xl border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-heading uppercase tracking-wide text-emerald-200/80">
              Arneses activos
            </p>
            <span className="text-[10px] text-emerald-200/70">
              {activeSpecialists.length} en la sesión
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeSpecialists.map((agent) => (
              <span
                key={agent.agentKey}
                title={agent.name}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[10px] text-emerald-100"
              >
                <Check className="h-2.5 w-2.5" />
                {HARNESS_LABELS[agent.role] ?? agent.name}
              </span>
            ))}
          </div>
          <p className="text-[10px] text-muted-foreground">
            Coordinación: {orchestrator ? displayAgentName(orchestrator) : 'Avril'}. No se ejecutan actividades.
          </p>
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/10 px-2.5 py-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-400/20 text-[9px] text-emerald-200">
              O
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-foreground">
                {orchestrator ? displayAgentName(orchestrator) : 'Avril'}
              </p>
              <p className="text-[10px] text-muted-foreground">
                {!orchestrator || isNativeOrchestrator(orchestrator)
                  ? NATIVE_ORCHESTRATOR_DESCRIPTION
                  : 'Coordina el equipo'}
              </p>
            </div>
            {!orchestrator && (
              <button
                type="button"
                className="rounded-full border border-emerald-400/40 px-2 py-1 text-[10px] text-emerald-200"
                onClick={() => void addAgents(['orchestrator'])}
                disabled={busy}
              >
                Activar a Avril
              </button>
            )}
          </div>

          {activeSpecialists.length > 0 && (
            <div className="rounded-lg border border-border/50 bg-surface/30 px-2.5 py-2">
              <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                Equipo activo
              </p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {activeSpecialists.map((agent) => (
                  <span
                    key={agent.agentKey}
                    className="rounded-full border border-border/60 px-2 py-0.5 text-[10px] text-muted-foreground"
                  >
                    {HARNESS_LABELS[agent.role] ?? agent.name}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            {orderedOptions.map((option) => {
              const recommendation = recommendationByKey.get(option.key);
              const already = active.has(option.key) || activeRoles.has(option.key);
              const checked = already || selected.includes(option.key);
              return (
                <label
                  key={option.key}
                  className={cn(
                    'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2',
                    checked ? 'border-brand/40 bg-brand/10' : 'border-border/50 bg-surface/20',
                    already && 'cursor-default opacity-80'
                  )}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={checked}
                    disabled={already || busy}
                    onChange={() =>
                      setSelected((current) =>
                        current.includes(option.key)
                          ? current.filter((key) => key !== option.key)
                          : [...current, option.key]
                      )
                    }
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-foreground">
                      {option.label}
                      {recommendation ? (
                        <span className="rounded-full border border-brand/30 bg-brand/10 px-1.5 py-0.5 text-[8px] text-brand">
                          <Sparkles className="mr-0.5 inline h-2.5 w-2.5" /> recomendado
                        </span>
                      ) : null}
                      {already && (
                        <span className="inline-flex items-center gap-0.5 text-[9px] text-emerald-300">
                          <Check className="h-2.5 w-2.5" /> activo
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-[10px] text-muted-foreground">{option.hint}</span>
                    <span className="mt-0.5 block text-[10px] text-muted-foreground/80">
                      {recommendation
                        ? `${recommendation.reason}${blueprintContext ? ' Contrastado con el Blueprint.' : ''}`
                        : 'Disponible en el catálogo; puedes activarlo si lo necesitas.'}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-border/40 pt-2">
            <button
              type="button"
              disabled={busy || selected.length === 0}
              onClick={() => void addAgents(selected)}
              className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:opacity-40"
            >
              {busy
                ? 'Activando…'
                : selected.length
                  ? `Confirmar y activar ${selected.length} especialista${selected.length === 1 ? '' : 's'}`
                  : 'Selecciona especialistas'}
            </button>
            <button
              type="button"
              onClick={onOpenTeam}
              className="text-[10px] text-muted-foreground hover:text-foreground"
            >
              Añadir otro agente
            </button>
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-muted-foreground/70">
              <Users className="h-3 w-3" /> sin aprovisionamiento externo
            </span>
          </div>
        </>
      )}

      {error && (
        <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          {error}
        </p>
      )}
    </GlassPanel>
  );
}

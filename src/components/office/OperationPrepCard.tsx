'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, CircleAlert, Database, RefreshCw, Target, Users } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

type AgentLite = { agentKey: string; name: string; role?: string; status?: string };

type MissionLite = {
  _id: string;
  title: string;
  objective: string;
  status: string;
  authorizedBudgetTokens: number;
  availableTokens: number;
};

type CollectionLite = {
  key: string;
  name: string;
  agentAccess: string;
  dedup: { fields: string[]; mode: string } | null;
  recordCount: number;
};

type BlueprintLite = {
  sections?: Array<{ status?: string; values?: string[] }>;
};

function isReady(agent: AgentLite) {
  return agent.agentKey === 'prospecting' || agent.role === 'prospecting';
}

/**
 * O2 — pegamento de preparación. No crea estructura: muestra el estado real de
 * Blueprint, misión, equipo y colección, y enlaza a los paneles existentes.
 * Cuando todo está listo, prellena el chat del orquestador con la receta
 * `discover_prospects`; la aprobación sigue siendo humana.
 */
export default function OperationPrepCard({
  sessionId,
  agents,
  onOpenBlueprint,
  onOpenTeam,
  onAskOrchestrator,
}: {
  sessionId: string;
  agents: AgentLite[];
  onOpenBlueprint: () => void;
  onOpenTeam: () => void;
  onAskOrchestrator: (prompt: string) => void;
}) {
  const [missions, setMissions] = useState<MissionLite[]>([]);
  const [collections, setCollections] = useState<CollectionLite[]>([]);
  const [blueprint, setBlueprint] = useState<BlueprintLite | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [missionRes, collectionRes, blueprintRes] = await Promise.all([
        fetch(`/api/orchestration/missions?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
        }),
        fetch('/api/data/collections', { cache: 'no-store', credentials: 'include' }),
        fetch(`/api/orchestration/blueprint?sessionId=${encodeURIComponent(sessionId)}`, {
          cache: 'no-store',
          credentials: 'include',
        }),
      ]);
      const missionBody = await missionRes.json().catch(() => ({}));
      const collectionBody = await collectionRes.json().catch(() => ({}));
      const blueprintBody = await blueprintRes.json().catch(() => ({}));
      if (!missionRes.ok || missionBody?.ok !== true) throw new Error(missionBody?.error ?? 'No se pudieron leer las misiones.');
      if (!collectionRes.ok || collectionBody?.ok !== true) {
        throw new Error(collectionBody?.error?.message ?? 'No se pudieron leer las colecciones.');
      }
      setMissions(Array.isArray(missionBody.missions) ? missionBody.missions : []);
      setCollections(Array.isArray(collectionBody.collections) ? collectionBody.collections : []);
      setBlueprint(blueprintBody?.ok === true && blueprintBody.blueprint ? blueprintBody.blueprint : null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo leer la preparación.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  const activeMission = useMemo(
    () =>
      missions.find((mission) => mission.status === 'active') ??
      missions.find((mission) => mission.status === 'paused') ??
      null,
    [missions],
  );
  const writableCollections = useMemo(
    () => collections.filter((collection) => collection.agentAccess === 'read_write'),
    [collections],
  );
  const preferredCollection = useMemo(() => {
    return (
      writableCollections.find((collection) => /prospect|psic|lead|allowlist/i.test(`${collection.key} ${collection.name}`)) ??
      writableCollections[0] ??
      null
    );
  }, [writableCollections]);
  const blueprintKnown = useMemo(() => {
    const sections = blueprint?.sections ?? [];
    return sections.filter((section) => section.status && section.status !== 'unknown' && (section.values ?? []).length > 0).length;
  }, [blueprint]);
  const prospectingActive = agents.some(isReady);
  const ready = Boolean(activeMission && prospectingActive && preferredCollection);

  function ask() {
    if (!activeMission || !preferredCollection) return;
    onAskOrchestrator(
      [
        `Continúa la misión “${activeMission.title}”: ${activeMission.objective}`,
        `Asigna la actividad discover_prospects al arnés de Prospección para obtener 3 prospectos nuevos y verificables, y persistirlos en la colección “${preferredCollection.key}” de Avril Data.`,
        'No contactes a nadie. Respeta el presupuesto de la misión: máximo 5 búsquedas y 20 candidatos. Propón la actividad con su tarjeta de aprobación; no la ejecutes sin confirmación.',
      ].join('\n'),
    );
  }

  const rows = [
    {
      key: 'blueprint',
      icon: BookOpen,
      label: 'Blueprint',
      detail: blueprintKnown > 0 ? `${blueprintKnown} sección(es) con información` : 'Sin información confirmada todavía',
      ok: blueprintKnown > 0,
      action: 'Abrir Blueprint',
      onClick: onOpenBlueprint,
    },
    {
      key: 'mission',
      icon: Target,
      label: 'Misión y presupuesto',
      detail: activeMission
        ? `${activeMission.title} · ${activeMission.availableTokens.toLocaleString('es-MX')} disponibles`
        : 'Sin misión activa',
      ok: Boolean(activeMission),
      action: 'Abrir Team',
      onClick: onOpenTeam,
    },
    {
      key: 'team',
      icon: Users,
      label: 'Equipo',
      detail: prospectingActive ? 'Prospección activa' : 'Prospección no activa',
      ok: prospectingActive,
      action: 'Abrir Team',
      onClick: onOpenTeam,
    },
    {
      key: 'resources',
      icon: Database,
      label: 'Recursos',
      detail: preferredCollection
        ? `${preferredCollection.key} · ${preferredCollection.recordCount} registro(s)`
        : 'Sin colección con escritura de agentes',
      ok: Boolean(preferredCollection),
      action: 'Abrir Data',
      onClick: () => {
        window.location.href = '/data';
      },
    },
  ] as const;

  return (
    <GlassPanel className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
            Preparación operativa
          </p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>Blueprint → misión → equipo → recursos</h4>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Los estados salen de Convex. No se crea nada desde esta tarjeta.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className="h-3 w-3" /> Actualizar
        </button>
      </div>

      {error && (
        <p className="rounded-lg border border-danger-line bg-danger-soft px-2.5 py-2 text-[11px] text-danger-text">{error}</p>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {rows.map((row) => (
          <div key={row.key} className="rounded-xl border border-border/60 bg-background/30 px-3 py-2">
            <div className="flex items-center gap-2">
              {row.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-success-text" />
              ) : (
                <CircleAlert className="h-3.5 w-3.5 text-approval-text" />
              )}
              <row.icon className="h-3.5 w-3.5 text-muted-foreground" />
              <p className="text-[11px] font-medium text-foreground">{row.label}</p>
            </div>
            <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{loading ? 'Leyendo…' : row.detail}</p>
            <button
              type="button"
              onClick={row.onClick}
              className="mt-1 text-[10px] text-brand hover:underline"
            >
              {row.action}
            </button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
        <p className="text-[10px] text-muted-foreground">
          {ready
            ? 'Todo listo. La asignación se propone en el chat y requiere tu aprobación.'
            : 'Completa los pasos pendientes con los paneles existentes; el botón se habilita cuando el estado real lo permite.'}
        </p>
        <button
          type="button"
          disabled={!ready}
          onClick={ask}
          className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-[11px] text-brand disabled:cursor-not-allowed disabled:opacity-50"
        >
          Pedir 3 prospectos al orquestador
        </button>
      </div>
    </GlassPanel>
  );
}

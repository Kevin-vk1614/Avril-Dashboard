'use client';

import { useEffect, useMemo, useState } from 'react';
import OfficeWorld2D from '@/src/components/office/OfficeWorld2D';
import type { HarnessActivityItem } from '@/src/components/office/HarnessActivityPanel';
import { displayAgentName } from '@/src/lib/agentDisplay';
import { humanActivityName } from '@/src/lib/activityDisplay';
import { pickCurrentAndLastResult, resolveActivityAttribution } from '@/src/lib/activityAttribution';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

const TRANSFER_STATUS: Record<string, string> = {
  queued: 'en cola',
  running: 'en curso',
  completed: 'completada',
  failed: 'fallida',
  blocked: 'bloqueada',
  cancelled: 'cancelada',
};

type VisualAgent = {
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

type DelegationLite = {
  parentAgentKey?: string;
  childAgentKey?: string;
  status?: string;
};

/**
 * Canvas operativo de Team: organigrama real y transferencias observadas.
 * No dibuja colaboraciones sin una delegación persistida.
 */
export default function OfficeVisualTeam({
  sessionId,
  agents,
  activities,
  orchestratorAgentKey,
  selectedAgentKey,
  onSelectAgent,
}: {
  sessionId: string;
  agents: VisualAgent[];
  /** Coordinador configurado por la sesión; Avril es el fallback. */
  orchestratorAgentKey?: string | null;
  /** S1 — lectura compartida por la página; no se vuelve a pedir aquí. */
  activities: HarnessActivityItem[];
  selectedAgentKey: string | null;
  onSelectAgent: (agentKey: string) => void;
}) {
  const [delegations, setDelegations] = useState<DelegationLite[]>([]);

  useEffect(() => {
    let live = true;
    const headers: Record<string, string> = DASHBOARD_TOKEN
      ? { 'x-dashboard-token': DASHBOARD_TOKEN }
      : {};
    async function load() {
      try {
        const delegationsRes = await fetch(
          `/api/orchestration/delegations?sessionId=${encodeURIComponent(sessionId)}`,
          { credentials: 'include', cache: 'no-store', headers },
        ).catch(() => null);
        if (!live) return;
        if (delegationsRes?.ok) {
          const body = await delegationsRes.json().catch(() => ({}));
          setDelegations(Array.isArray(body?.delegations) ? body.delegations : []);
        }
      } catch {
        // El canvas conserva la última lectura buena.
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
  }, [sessionId]);

  const latestActivityByAgent = useMemo(() => {
    // S1 — atribución por identidad persistida o carril inequívoco. Un agente
    // genérico no hereda el trabajo de un arnés sólo por compartir sesión.
    const byAgent = new Map<string, HarnessActivityItem[]>();
    for (const activity of activities) {
      const attribution = resolveActivityAttribution(activity, agents);
      if (!attribution.agentKey) continue;
      const rows = byAgent.get(attribution.agentKey) ?? [];
      rows.push(activity);
      byAgent.set(attribution.agentKey, rows);
    }
    const result: Record<string, string> = {};
    for (const agent of agents) {
      const { current, lastResult } = pickCurrentAndLastResult(byAgent.get(agent.agentKey) ?? []);
      result[agent.agentKey] = current
        ? `En curso · ${humanActivityName(current)}`
        : lastResult
          ? `Último · ${humanActivityName(lastResult)}`
          : 'Sin actividad actual';
    }
    return result;
  }, [activities, agents]);

  const orchestrator =
    (orchestratorAgentKey
      ? agents.find((agent) => agent.agentKey === orchestratorAgentKey)
      : undefined) ??
    agents.find(
      (agent) =>
        agent.role === 'orchestrator' ||
        agent.agentKey === 'swarm-strategy' ||
        (agent.meta &&
          typeof agent.meta === 'object' &&
          (agent.meta as Record<string, unknown>).orchestrator === true)
    );
  const knownKeys = new Set(agents.map((agent) => agent.agentKey));
  const explicitHierarchy = agents
    .filter((agent) => agent.parentAgentKey && knownKeys.has(agent.parentAgentKey))
    .map((agent) => `${displayAgentName(
      agents.find((candidate) => candidate.agentKey === agent.parentAgentKey) ?? null
    )} → ${displayAgentName(agent)}`);
  const hierarchy = orchestrator
    ? agents.filter((agent) => agent.agentKey !== orchestrator.agentKey)
    : [];
  const transfers = [...new Map(
    delegations
      .filter((delegation) => delegation.parentAgentKey && delegation.childAgentKey)
      .filter(
        (delegation) =>
          knownKeys.has(String(delegation.parentAgentKey)) &&
          knownKeys.has(String(delegation.childAgentKey))
      )
      .map((delegation) => [
        `${delegation.parentAgentKey}:${delegation.childAgentKey}`,
        delegation,
      ])
  ).values()];

  return (
    <div className="space-y-2">
      <OfficeWorld2D
        agents={agents}
        selectedAgentKey={selectedAgentKey}
        onSelectAgent={onSelectAgent}
        lastActivityByAgent={latestActivityByAgent}
      />

      <div className="flex flex-col gap-1 rounded-xl border border-border/50 bg-background/30 px-3 py-2 text-[10px] text-muted-foreground">
        <p>
          <span className="font-heading uppercase tracking-wide text-foreground/70">Jerarquía:</span>{' '}
          {explicitHierarchy.length
            ? explicitHierarchy.join(' · ')
            : orchestrator
              ? `${displayAgentName(orchestrator)} → ${
                  hierarchy.length
                    ? hierarchy.map((agent) => displayAgentName(agent)).join(', ')
                    : 'sin especialistas'
                }`
              : 'sin coordinador registrado'}
        </p>
        <p>
          <span className="font-heading uppercase tracking-wide text-foreground/70">Transferencias reales:</span>{' '}
          {transfers.length
            ? transfers
                .map(
                  (delegation) =>
                    `${displayAgentName(
                      agents.find((agent) => agent.agentKey === delegation.parentAgentKey) ?? null
                    )} → ${displayAgentName(
                      agents.find((agent) => agent.agentKey === delegation.childAgentKey) ?? null
                    )} (${TRANSFER_STATUS[delegation.status ?? ''] ?? delegation.status ?? 'registrada'})`
                )
                .join(' · ')
            : 'sin delegaciones registradas'}
        </p>
      </div>
    </div>
  );
}

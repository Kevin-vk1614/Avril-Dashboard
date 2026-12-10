'use client';

/**
 * Capacidades y ejecuciones de un agente (P5).
 *
 * Basado en el detalle de nodo de Kevin (PR #8) reducido a lo que nuestro
 * contrato soporta: sin datos simulados, sin polling y sin tokens en el
 * navegador. El actor viaja en la cookie de wallet firmada.
 */

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { isNativeOrchestrator } from '@/src/lib/agentDisplay';
import type { HarnessReadiness } from '@/src/modules/harness/readiness';

type CapabilityTool = { name: string; permission: string; requiresHumanApproval: boolean };

type Capability = {
  extensionId: string;
  assignmentId: string | null;
  key: string;
  name: string;
  type: string;
  tools: CapabilityTool[];
  extensionEnabled: boolean;
  assigned: boolean;
  assignmentEnabled: boolean;
  allowedTools: string[];
  updatedAt: string;
};

type Run = {
  activityId: string;
  runId: string;
  status: string;
  toolId: string;
  extensionKey: string;
  createdAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: Record<string, unknown> | null;
};

type Tab = 'capabilities' | 'runs' | 'contract';

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: 'no-store', credentials: 'include', ...init });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body?.ok === true, status: res.status, body };
}

const READINESS_LABEL: Record<string, string> = {
  ready: 'Listo',
  partial: 'Parcial',
  blocked: 'Bloqueado',
  not_triggered: 'Sin actividad disparada',
};

const ACTIVITY_LABEL: Record<string, string> = {
  startable: 'Ejecutable',
  startable_with_caveats: 'Ejecutable con salvedades',
  demo_only: 'Solo demo',
  needs_research: 'Requiere investigación',
  needs_human: 'No ejecutable',
  not_triggered: 'Sin actividad disparada',
};

const READINESS_TONE: Record<string, string> = {
  ready: 'border-mint-line bg-mint-soft text-mint-text',
  partial: 'border-step-line bg-step-soft text-step-text',
  blocked: 'border-danger-line bg-danger-soft text-danger-text',
  not_triggered: 'border-neutral-line bg-neutral-soft text-neutral-text',
};

const ACTIVITY_TONE: Record<string, string> = {
  startable: 'border-mint-line bg-mint-soft text-mint-text',
  startable_with_caveats: 'border-active-line bg-active-soft text-active-text',
  demo_only: 'border-step-line bg-step-soft text-step-text',
  needs_research: 'border-active-line bg-active-soft text-active-text',
  needs_human: 'border-approval-line bg-approval-soft text-approval-text',
  not_triggered: 'border-neutral-line bg-neutral-soft text-neutral-text',
};

function StatusBadge({ status }: { status: string }) {
  const tone =
    status === 'completed'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : status === 'running'
        ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
        : status === 'queued'
          ? 'border-white/15 bg-white/5 text-muted-foreground'
          : 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  return (
    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide', tone)}>
      {status}
    </span>
  );
}

function ReadinessBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'rounded-full border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide',
        READINESS_TONE[status] ?? READINESS_TONE.not_triggered
      )}
      title={`Estado de actividades: ${status}`}
    >
      {READINESS_LABEL[status] ?? status.replaceAll('_', ' ')}
    </span>
  );
}

function MembershipBadge({ readiness }: { readiness: HarnessReadiness }) {
  const label =
    readiness.active === true
      ? 'Arnés activo'
      : readiness.active === false
        ? 'Sin agente activo'
        : 'Membresía no verificada';
  const tone =
    readiness.active === true
      ? 'border-mint-line bg-mint-soft text-mint-text'
      : readiness.active === false
        ? 'border-neutral-line bg-neutral-soft text-neutral-text'
        : 'border-approval-line bg-approval-soft text-approval-text';
  return (
    <span
      className={cn('rounded-full border px-2 py-0.5 text-[10px] font-medium', tone)}
      title={readiness.agentStatus ? `Estado del agente: ${readiness.agentStatus}` : undefined}
    >
      {label}
      {readiness.agentStatus ? ` · ${readiness.agentStatus}` : ''}
    </span>
  );
}

function ActivityBadge({ status }: { status: string }) {
  return (
    <span
      className={cn(
        'rounded-full border px-1.5 py-0.5 text-[9px] uppercase tracking-wide',
        ACTIVITY_TONE[status] ?? ACTIVITY_TONE.not_triggered
      )}
      title={`Estado de actividad: ${status}`}
    >
      {ACTIVITY_LABEL[status] ?? status.replaceAll('_', ' ')}
    </span>
  );
}

function ContractDetail({ readiness, agentIsNative }: { readiness: HarnessReadiness; agentIsNative: boolean }) {
  const activityEntries = readiness.activities;
  const configGaps = readiness.needsHuman.filter((requirement) => requirement.kind === 'config');
  return (
    <div className="space-y-2 rounded-lg border border-border/60 bg-background/40 p-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">{readiness.label} · contrato v{readiness.contractVersion}</p>
          <p className="text-[10px] text-muted-foreground">{readiness.mission}</p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1">
          <MembershipBadge readiness={readiness} />
          <ReadinessBadge status={readiness.status} />
        </div>
      </div>
      <p className="text-[10px] text-muted-foreground">{readiness.summary.headline}</p>

      <div className="grid gap-1 sm:grid-cols-2">
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Cobertura de responsabilidad</p>
          <ul className="space-y-0.5">
            {readiness.domains.map((domain) => (
              <li key={domain.id} className="text-[10px] text-foreground/80">
                {domain.label}{' '}
                <span className="text-muted-foreground">
                  ({domain.implemented === 'full' ? 'cubierto' : domain.implemented === 'partial' ? 'parcial' : 'no conectado'})
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Conocimiento base</p>
          <p className="text-[10px] text-foreground/80">
            {readiness.knowledge.map((entry) => `${entry.label} (${entry.minimum})`).join(' · ')}
          </p>
          <p className="mt-1 text-[10px] uppercase tracking-wide text-muted-foreground">Capacidades</p>
          <p className="text-[10px] text-foreground/80">
            {readiness.capabilities
              .map((entry) => {
                const configGap = configGaps.find((requirement) =>
                  requirement.activityKeys.includes(entry.key)
                );
                const state =
                  entry.status === 'implemented'
                    ? `implementada${configGap ? ` · falta ${configGap.key}` : ' · configurada'}`
                    : entry.status === 'connectable'
                      ? 'conectable'
                      : 'no desarrollada';
                return `${entry.label} (${state})`;
              })
              .join(' · ')}
          </p>
        </div>
      </div>

      <div>
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Resultados que puede producir</p>
        <p className="text-[10px] text-foreground/80">{readiness.outputs.map((entry) => entry.label).join(' · ')}</p>
      </div>

      {readiness.notResponsible.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">No es su responsabilidad</p>
          <p className="text-[10px] text-foreground/80">{readiness.notResponsible.join(' · ')}</p>
        </div>
      ) : null}

      {readiness.constraints.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Restricciones</p>
          <p className="text-[10px] text-foreground/80">{readiness.constraints.join(' · ')}</p>
        </div>
      ) : null}

      <p className="font-mono text-[9px] text-muted-foreground">
        disponibles {readiness.summary.counts.available} · provisionales {readiness.summary.counts.provisional} · hipótesis{' '}
        {readiness.summary.counts.hypothesis} · investigables {readiness.summary.counts.researchable} · humano{' '}
        {readiness.summary.counts.needsHuman} · futuras {readiness.summary.counts.notConnected}
      </p>

      <div>
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Requisitos dinámicos activos</p>
        <p className="text-[10px] text-foreground/80">
          {readiness.dynamic.activeRules.length
            ? readiness.dynamic.activeRules.map((rule) => rule.label).join(' · ')
            : 'Ningún requisito dinámico activado por la intención actual.'}
        </p>
        {readiness.dynamic.intentionText ? (
          <p className="text-[9px] text-muted-foreground">Intención: {readiness.dynamic.intentionText.slice(0, 220)}</p>
        ) : null}
        {readiness.dynamic.additionalRequirements.length ? (
          <p className="text-[9px] text-muted-foreground">
            Extras de {agentIsNative ? 'Avril' : 'este agente'}: {readiness.dynamic.additionalRequirements.map((extra) => `${extra.kind}:${extra.key}`).join(' · ')}
          </p>
        ) : null}
      </div>

      <div className="space-y-1">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Actividades</p>
        {activityEntries.length === 0 ? (
          <p className="text-[10px] text-muted-foreground">No hay actividades declaradas en el contrato de este arnés.</p>
        ) : (
          activityEntries.map((activity) => {
            const pertinent = activity.status !== 'not_triggered';
            const executable =
              activity.status === 'startable' || activity.status === 'startable_with_caveats';
            const configPending = activity.requirements.some(
              (requirement) => requirement.kind === 'config' && requirement.status === 'needs_human'
            );
            return (
            <div key={activity.activity} className="rounded border border-border/50 px-2 py-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <p className="text-[11px] text-foreground">{activity.label}</p>
                <ActivityBadge status={activity.status} />
              </div>
              <p className="text-[9px] text-muted-foreground">
                Implementada · {pertinent ? 'pertinente' : 'sin actividad disparada'} ·{' '}
                {executable ? 'ejecutable' : 'no ejecutable'} · config{' '}
                {configPending ? 'pendiente' : 'ok'}
                {activity.countsAsReal ? ' · datos reales' : ' · no cuenta como resultado real'}
                {activity.confidence !== 'none' ? ` · confianza ${activity.confidence}` : ''}
                {activity.defaultsUsed.length ? ` · defaults: ${activity.defaultsUsed.join(', ')}` : ''}
              </p>
              {activity.humanNeeds.length ? (
                <p className="text-[9px] text-approval-text">Humano: {activity.humanNeeds.slice(0, 3).join(' · ')}</p>
              ) : null}
              {activity.researchable.length ? (
                <p className="text-[9px] text-active-text">
                  Investigable: {activity.researchable.slice(0, 3).map((entry) => entry.label).join(', ')}
                </p>
              ) : null}
            </div>
            );
          })
        )}
      </div>

      {readiness.needsHuman.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-approval-text">Necesita el humano</p>
          <ul className="space-y-0.5">
            {readiness.needsHuman.slice(0, 6).map((entry) => (
              <li key={entry.id} className="text-[10px] text-foreground/80">
                {entry.humanAction ?? entry.label}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {readiness.researchable.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-active-text">Podemos investigar</p>
          <p className="text-[10px] text-foreground/80">{readiness.researchable.slice(0, 6).map((entry) => entry.label).join(', ')}</p>
        </div>
      ) : null}

      {readiness.hypothesis.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-step-text">Hipótesis (no confirmado)</p>
          <p className="text-[10px] text-foreground/80">{readiness.hypothesis.slice(0, 6).map((entry) => entry.label).join(', ')}</p>
        </div>
      ) : null}

      {readiness.expansion.length ? (
        <div>
          <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Capacidades futuras (no conectadas)</p>
          <p className="text-[10px] text-foreground/80">{readiness.expansion.slice(0, 8).map((entry) => entry.label).join(', ')}</p>
        </div>
      ) : null}
    </div>
  );
}

export default function AgentExtensionsPanel({ sessionId, agentKey }: { sessionId: string; agentKey: string }) {
  const [tab, setTab] = useState<Tab>('capabilities');
  const [capabilities, setCapabilities] = useState<Capability[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [contracts, setContracts] = useState<HarnessReadiness[]>([]);
  const [loading, setLoading] = useState(false);
  const [runsLoading, setRunsLoading] = useState(false);
  const [contractLoading, setContractLoading] = useState(false);
  const [contractError, setContractError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadCapabilities = useCallback(async () => {
    setLoading(true);
    setError(null);
    const { ok, status, body } = await getJson(
      `/api/orchestration/extensions?sessionId=${encodeURIComponent(sessionId)}&agentKey=${encodeURIComponent(agentKey)}`,
    );
    if (ok) setCapabilities(body.capabilities ?? []);
    else setError(status === 401 ? 'Inicia sesión con tu wallet para ver capacidades.' : body?.error?.message ?? 'No se pudieron cargar las capacidades.');
    setLoading(false);
  }, [sessionId, agentKey]);

  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    setError(null);
    const { ok, status, body } = await getJson(
      `/api/orchestration/extensions/runs?sessionId=${encodeURIComponent(sessionId)}&agentKey=${encodeURIComponent(agentKey)}`,
    );
    if (ok) setRuns(body.runs ?? []);
    else setError(status === 401 ? 'Inicia sesión con tu wallet para ver ejecuciones.' : body?.error?.message ?? 'No se pudieron cargar las ejecuciones.');
    setRunsLoading(false);
  }, [sessionId, agentKey]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  const loadContracts = useCallback(async () => {
    setContractLoading(true);
    setContractError(null);
    const { ok, status, body } = await getJson(
      `/api/orchestration/harness-contracts?sessionId=${encodeURIComponent(sessionId)}`,
    );
    if (ok) setContracts(body.harnesses ?? []);
    else
      setContractError(
        status === 401
          ? 'Inicia sesión con tu wallet para ver la preparación.'
          : body?.error?.message ?? 'No se pudo evaluar la preparación.',
      );
    setContractLoading(false);
  }, [sessionId]);

  useEffect(() => {
    if (tab === 'runs') void loadRuns();
    if (tab === 'contract') void loadContracts();
  }, [tab, loadRuns, loadContracts]);

  async function toggle(capability: Capability) {
    const nextEnabled = !(capability.assigned && capability.assignmentEnabled);
    setBusyId(capability.extensionId);
    setError(null);
    const { ok, status, body } = await getJson('/api/orchestration/extensions/toggle', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        agentKey,
        extensionId: capability.extensionId,
        enabled: nextEnabled,
      }),
    });
    if (!ok) {
      setError(
        status === 403
          ? body?.error?.message ?? 'Tu rol no permite administrar capacidades.'
          : body?.error?.message ?? 'No se pudo actualizar la capacidad.',
      );
    }
    await loadCapabilities();
    setBusyId(null);
  }

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-background/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1">
          {(['capabilities', 'runs', 'contract'] as Tab[]).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                'rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors',
                tab === value ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'capabilities' ? 'Capacidades' : value === 'runs' ? 'Ejecuciones' : 'Contrato'}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => (tab === 'runs' ? void loadRuns() : tab === 'contract' ? void loadContracts() : void loadCapabilities())}
          className="rounded-lg border border-white/10 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
        >
          Actualizar
        </button>
      </div>

      {error && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{error}</p>}

      {tab === 'capabilities' && (
        <div className="space-y-1.5">
          {loading && <p className="text-xs text-muted-foreground">Cargando capacidades…</p>}
          {!loading && capabilities.length === 0 && (
            <p className="text-xs text-muted-foreground">Esta organización no tiene capacidades registradas.</p>
          )}
          {capabilities.map((capability) => {
            const enabled = capability.assigned && capability.assignmentEnabled;
            return (
              <div key={capability.extensionId} className="rounded-lg border border-border/60 bg-background/40 p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">{capability.name}</p>
                    <p className="font-mono text-[10px] text-muted-foreground">
                      {capability.key} · {capability.type} · {capability.tools.length} tool(s)
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge status={enabled ? 'enabled' : 'disabled'} />
                    <button
                      type="button"
                      disabled={busyId === capability.extensionId || !capability.extensionEnabled}
                      onClick={() => void toggle(capability)}
                      className={cn(
                        'rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors',
                        enabled
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                          : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20',
                        (busyId === capability.extensionId || !capability.extensionEnabled) && 'opacity-50',
                      )}
                    >
                      {busyId === capability.extensionId ? '…' : enabled ? 'Deshabilitar' : 'Habilitar'}
                    </button>
                  </div>
                </div>
                <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                  tools: {capability.tools.map((tool) => `${tool.name}(${tool.permission})`).join(', ')}
                  {capability.assigned ? ` · permitidas: ${capability.allowedTools.join(', ') || '—'}` : ' · sin asignar'}
                </p>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'runs' && (
        <div className="space-y-1.5">
          {runsLoading && <p className="text-xs text-muted-foreground">Cargando ejecuciones…</p>}
          {!runsLoading && runs.length === 0 && (
            <p className="text-xs text-muted-foreground">Sin ejecuciones de capacidades para este agente.</p>
          )}
          {runs.map((run) => (
            <div key={run.activityId} className="rounded-lg border border-border/60 bg-background/40 p-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-[10px] text-foreground">
                  {run.extensionKey} · {run.toolId}
                </p>
                <StatusBadge status={run.status} />
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {new Date(run.createdAt).toLocaleString()} · {run.activityId}
                {typeof run.summary?.latencyMs === 'number' ? ` · ${run.summary.latencyMs} ms` : ''}
                {typeof run.summary?.httpStatus === 'number' ? ` · HTTP ${run.summary.httpStatus}` : ''}
              </p>
              {run.error && <p className="mt-1 text-[10px] text-rose-300">{run.error}</p>}
            </div>
          ))}
        </div>
      )}

      {tab === 'contract' && (
        <div className="space-y-1.5">
          {contractLoading && <p className="text-xs text-muted-foreground">Evaluando contratos y preparación…</p>}
          {contractError && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              {contractError}
            </p>
          )}
          {!contractLoading && !contractError && contracts.length === 0 && (
            <p className="text-xs text-muted-foreground">Sin contratos evaluables en esta sesión.</p>
          )}
          {contracts.map((readiness) => (
            <details
              key={readiness.harnessType}
              open={readiness.harnessType === agentKey}
              className="rounded-lg border border-border/60 bg-background/40"
            >
              <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 px-2.5 py-2">
                <span className="text-xs font-medium text-foreground">{readiness.label}</span>
                <span className="flex items-center gap-2">
                  <span className="text-[9px] text-muted-foreground">
                    {readiness.active === true ? 'Activo' : readiness.active === false ? 'Sin agente' : 'Membresía ?'} ·{' '}
                    {readiness.startable.length} ejecutables · {readiness.summary.counts.needsHuman} humano
                  </span>
                  <ReadinessBadge status={readiness.status} />
                </span>
              </summary>
              <div className="border-t border-border/50 p-2">
                <ContractDetail readiness={readiness} agentIsNative={isNativeOrchestrator(agentKey)} />
              </div>
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

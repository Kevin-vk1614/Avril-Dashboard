'use client';

/**
 * Add Agent — conectar agentes externos a esta sesión.
 * Primera fuente: Avril Enterprise (conector del launcher Hermes).
 * La UI no conoce el runtime: sólo seats, roles y estado.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { displayAgentKeyName, isNativeOrchestrator, NATIVE_ORCHESTRATOR_DESCRIPTION } from '@/src/lib/agentDisplay';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type Seat = {
  companyId: string;
  name: string;
  engine: string;
  status: string;
  url: string | null;
  apiPort: number | null;
  binding: { sessionId: string; agentKey: string } | null;
};

type ExternalAgent = {
  agentKey: string;
  name: string;
  role: string | null;
  status: string;
  external: {
    source: string | null;
    engine: string | null;
    companyId: string | null;
    connected: boolean;
    seatRef: string | null;
  } | null;
};

type Props = {
  sessionId: string;
  orchestratorAgentKey: string | null;
  onClose: () => void;
  onChanged: () => void;
};

const NATIVE_OPTIONS = [
  { kind: 'orchestrator', key: 'swarm-strategy', label: 'Avril', hint: NATIVE_ORCHESTRATOR_DESCRIPTION },
  { kind: 'support', key: 'support', label: 'Soporte', hint: 'Triaje de tickets e incidentes' },
  { kind: 'b2b', key: 'b2b', label: 'B2B', hint: 'Cualificación de cuentas' },
  { kind: 'prospecting', key: 'prospecting', label: 'Prospección', hint: 'Descubrimiento de oportunidades' },
  { kind: 'marketing', key: 'marketing', label: 'Marketing', hint: 'Auditoría de sitio y campañas' },
  { kind: 'research', key: 'research', label: 'Investigación', hint: 'Evidencia, comparación y recomendación' },
] as const;

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

export default function AddAgentDialog({ sessionId, orchestratorAgentKey, onClose, onChanged }: Props) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [seats, setSeats] = useState<Seat[]>([]);
  const [agents, setAgents] = useState<ExternalAgent[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [role, setRole] = useState<'worker' | 'orchestrator'>('worker');
  const [move, setMove] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [orchestratorKey, setOrchestratorKey] = useState<string | null>(orchestratorAgentKey);
  const [connectorConfigured, setConnectorConfigured] = useState(false);
  const [mounted, setMounted] = useState(false);

  const nativeKeys = useMemo(() => new Set(agents.map((agent) => agent.agentKey)), [agents]);

  async function addNative(kind: string) {
    setBusy(`native:${kind}`);
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/orchestration/agents/native', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ sessionId, kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || 'No se pudo añadir el agente nativo.');
        return;
      }
      setNotice(data.created ? 'Agente añadido a la sesión.' : 'Ese agente ya estaba en la sesión.');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de red');
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await fetch(`/api/orchestration/agents/available?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
        headers: authHeaders(),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || 'No se pudieron cargar los agentes.');
        return;
      }
      setSeats(Array.isArray(data.seats) ? data.seats : []);
      setAgents(Array.isArray(data.agents) ? data.agents : []);
      setOrchestratorKey(data.orchestratorAgentKey ?? null);
      setConnectorConfigured(data.configured === true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de red');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  // Escape cierra el diálogo.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    void load();
  }, [load]);

  const externalAgents = useMemo(
    () => agents.filter((agent) => agent.external && Boolean(agent.external.companyId)),
    [agents]
  );
  const selectedSeat = seats.find((seat) => seat.companyId === selected) ?? null;
  const bindingElsewhere = Boolean(selectedSeat?.binding && selectedSeat.binding.sessionId !== sessionId);

  async function connect() {
    if (!selectedSeat) return;
    setBusy('connect');
    setNotice('');
    setError('');
    try {
      const res = await fetch('/api/orchestration/agents/connect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({
          sessionId,
          companyId: selectedSeat.companyId,
          role,
          move: move || !bindingElsewhere,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        if (data?.error?.code === 'SEAT_IN_ANOTHER_SESSION') {
          setError('Ese agente ya está conectado a otra sesión. Marcá “mover” para revocar el acceso anterior.');
          return;
        }
        setError(data?.error?.message || 'No se pudo conectar el agente.');
        return;
      }
      setNotice(`${selectedSeat.name} conectado${role === 'orchestrator' ? ' como orquestador' : ''}.`);
      setSelected(null);
      setMove(false);
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function disconnect(agent: ExternalAgent) {
    if (!agent.external?.companyId) return;
    if (!window.confirm(`¿Desconectar ${agent.name}? Se revoca su acceso MCP y su lugar en el router.`)) return;
    setBusy(`disconnect:${agent.agentKey}`);
    setError('');
    try {
      const res = await fetch('/api/orchestration/agents/disconnect', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ sessionId, agentKey: agent.agentKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || 'No se pudo desconectar.');
        return;
      }
      setNotice(`${agent.name} desconectado.`);
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function makeOrchestrator(agentKey: string | null) {
    setBusy('orchestrator');
    setError('');
    try {
      const res = await fetch('/api/orchestration/agents/orchestrator', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ sessionId, agentKey }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        setError(data?.error?.message || 'No se pudo cambiar el coordinador.');
        return;
      }
      setOrchestratorKey(data.orchestratorAgentKey ?? null);
      setNotice(
        data.orchestratorAgentKey
          ? `Coordinación: ${displayAgentKeyName(data.orchestratorAgentKey)}`
          : 'Avril (nativo) restaurado.'
      );
      await load();
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  if (!mounted) return null;

  // Portal al body: el panel que lo contiene tiene backdrop-blur y crea un
  // contexto de apilamiento, así que un `fixed` normal quedaba recortado por
  // el topbar. Con portal, el diálogo se centra sobre el viewport completo.
  return createPortal(
    <div
      className="fixed inset-0 z-[100] overflow-y-auto bg-black/70 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <div className="flex min-h-full items-center justify-center p-4 md:p-8">
        <div
          className="relative flex max-h-[calc(100vh-2rem)] w-full max-w-3xl flex-col rounded-2xl border border-white/10 bg-[#0b0f14] shadow-2xl"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-agent-title"
          onClick={(event) => event.stopPropagation()}
        >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div>
            <p className="text-[11px] font-heading uppercase tracking-[0.14em] text-muted-foreground">Add Agent</p>
            <h3 id="add-agent-title" className="text-lg font-heading font-semibold text-foreground">
              Conectar un agente a esta sesión
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Añade el equipo de Avril a esta sesión. Si tu empresa usa agentes externos, también puedes conectarlos aquí.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs text-white transition-colors hover:bg-white/15"
          >
            <X className="h-3.5 w-3.5" aria-hidden />
            Cerrar
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">{error}</p>
          )}
          {notice && (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
              {notice}
            </p>
          )}

          <section className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <h4 className="mb-1 text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Equipo nativo de Avril
            </h4>
            <p className="mb-2 text-[11px] text-muted-foreground">
              Avril y arneses de Swarmy. Trabajan dentro de esta sesión y organización.
            </p>
            <ul className="space-y-1.5">
              {NATIVE_OPTIONS.map((option) => {
                const added = nativeKeys.has(option.key);
                return (
                  <li
                    key={option.kind}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-black/20 px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-white">{option.label}</p>
                      <p className="truncate text-[10px] text-muted-foreground">{option.hint}</p>
                    </div>
                    <button
                      type="button"
                      disabled={added || busy !== null}
                      onClick={() => void addNative(option.kind)}
                      className={
                        added
                          ? 'rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[10px] text-emerald-300'
                          : 'rounded-full border border-white/20 bg-white/5 px-2.5 py-1 text-[10px] text-white hover:bg-white/15 disabled:opacity-50'
                      }
                    >
                      {busy === `native:${option.kind}` ? '…' : added ? 'Añadido' : 'Añadir'}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          {((connectorConfigured && seats.length > 0) || externalAgents.length > 0) && (
            <details className="rounded-xl border border-white/10 bg-white/[0.02] p-3">
              <summary className="cursor-pointer text-[11px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
                Agentes externos · Enterprise (en desarrollo)
                {seats.length > 0 ? ` · ${seats.length}` : ''}
              </summary>
              <div className="mt-3 space-y-4">
          <section>
            <h4 className="mb-2 text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Disponibles para conectar
            </h4>
            {loading ? (
              <p className="text-xs text-muted-foreground">Cargando seats…</p>
            ) : seats.length === 0 ? (
              <p className="text-xs text-muted-foreground">No hay seats Enterprise listos.</p>
            ) : (
              <ul className="space-y-2">
                {seats.map((seat) => {
                  const isHere = Boolean(seat.binding && seat.binding.sessionId === sessionId);
                  const isElsewhere = Boolean(seat.binding && seat.binding.sessionId !== sessionId);
                  return (
                    <li
                      key={seat.companyId}
                      className={`rounded-xl border p-3 ${
                        selected === seat.companyId
                          ? 'border-brand/50 bg-brand/10'
                          : 'border-border/60 bg-surface/40'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="flex min-w-0 cursor-pointer items-center gap-2">
                          <input
                            type="radio"
                            name="seat"
                            checked={selected === seat.companyId}
                            onChange={() => {
                              setSelected(seat.companyId);
                              setMove(false);
                              setRole(orchestratorKey ? 'worker' : 'worker');
                            }}
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium text-foreground">{seat.name}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              {seat.engine} · {seat.status}
                              {seat.url ? ` · ${seat.url.replace(/\/login$/, '')}` : ''}
                            </span>
                          </span>
                        </label>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide ${
                            isHere
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : isElsewhere
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                                : 'border-border/60 text-muted-foreground'
                          }`}
                        >
                          {isHere ? 'En esta sesión' : isElsewhere ? 'En otra sesión' : 'Disponible'}
                        </span>
                      </div>

                      {selected === seat.companyId && (
                        <div className="mt-3 space-y-2 border-t border-border/40 pt-3">
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            <label className="flex items-center gap-1">
                              <input
                                type="radio"
                                name="role"
                                checked={role === 'worker'}
                                onChange={() => setRole('worker')}
                              />
                              Worker
                            </label>
                            <label className="flex items-center gap-1">
                              <input
                                type="radio"
                                name="role"
                                checked={role === 'orchestrator'}
                                onChange={() => setRole('orchestrator')}
                              />
                              Orquestador
                            </label>
                            <span className="text-muted-foreground">
                              {role === 'orchestrator'
                                ? 'Reemplaza al orquestador actual (uno por sesión).'
                                : 'Trabaja bajo el orquestador activo.'}
                            </span>
                          </div>

                          {bindingElsewhere && (
                            <label className="flex items-start gap-2 text-xs text-amber-200">
                              <input type="checkbox" checked={move} onChange={(e) => setMove(e.target.checked)} />
                              Mover a esta sesión y revocar el acceso anterior (
                              {selectedSeat?.binding?.agentKey}).
                            </label>
                          )}

                          <button
                            type="button"
                            disabled={busy === 'connect' || (bindingElsewhere && !move)}
                            onClick={() => void connect()}
                            className="rounded-lg bg-brand px-3 py-1.5 text-xs font-heading font-medium text-background disabled:opacity-50"
                          >
                            {busy === 'connect' ? 'Conectando…' : 'Conectar agente'}
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="border-t border-border/50 pt-4">
            <h4 className="mb-2 text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Quién coordina la sesión
            </h4>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-border/60 px-2 py-0.5 text-muted-foreground">
                {orchestratorKey && !isNativeOrchestrator(orchestratorKey)
                  ? `${displayAgentKeyName(orchestratorKey)} (externo)`
                  : 'Avril (nativo)'}
              </span>
              <button
                type="button"
                disabled={busy === 'orchestrator' || !orchestratorKey}
                onClick={() => void makeOrchestrator(null)}
                className="rounded-lg border border-border/70 px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Usar Avril (nativo)
              </button>
            </div>
          </section>

          <section className="border-t border-border/50 pt-4">
            <h4 className="mb-2 text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Conectados a esta sesión
            </h4>
            {externalAgents.length === 0 ? (
              <p className="text-xs text-muted-foreground">Ninguno todavía.</p>
            ) : (
              <ul className="space-y-2">
                {externalAgents.map((agent) => {
                  const connected = agent.external?.connected !== false;
                  return (
                    <li
                      key={agent.agentKey}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/60 bg-surface/40 p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm text-foreground">
                          {agent.name}{' '}
                          <span className="text-[11px] text-muted-foreground">({agent.agentKey})</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {agent.external?.engine ?? 'runtime'} · {connected ? 'conectado' : 'desconectado'}
                          {orchestratorKey === agent.agentKey ? ' · orquestador' : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {connected && orchestratorKey !== agent.agentKey && (
                          <button
                            type="button"
                            disabled={busy === 'orchestrator'}
                            onClick={() => void makeOrchestrator(agent.agentKey)}
                            className="rounded-lg border border-border/70 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                          >
                            Hacer orquestador
                          </button>
                        )}
                        {connected && (
                          <button
                            type="button"
                            disabled={busy === `disconnect:${agent.agentKey}`}
                            onClick={() => void disconnect(agent)}
                            className="rounded-lg border border-rose-500/40 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/10 disabled:opacity-50"
                          >
                            {busy === `disconnect:${agent.agentKey}` ? 'Desconectando…' : 'Desconectar'}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
              </div>
            </details>
          )}
        </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

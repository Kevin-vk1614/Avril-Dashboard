'use client';

/**
 * Detalle de nodo del Agent Office (S01 · Kevin): General · Extensions · Runs.
 * Consume el contrato de Alejandro (feat/s01-backend):
 *   GET/POST /api/orchestration/swarmy/extensions   (listar / toggle por agente)
 *   GET      /api/orchestration/swarmy/runs + /run  (eventos reales de ejecución)
 * El estado habilitado/deshabilitado SIEMPRE se muestra tal como lo devuelve el servidor
 * (se vuelve a leer tras cada cambio); no hay estado optimista que pueda mentir.
 * La lógica pura (secretos, runs, normalización) vive en src/lib/agentExtensionsView.ts.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { Pill, OriginPill } from '@/src/components/office/SwarmyPanels';
import {
  apiErrorMessage,
  extensionRunsFromEvents,
  normalizeExtensions,
  pickIntent,
  safeHttpUrl,
} from '@/src/lib/agentExtensionsView';
import type { ExtensionItem, ExtensionRun, IntentionsLike, RunEventLike } from '@/src/lib/agentExtensionsView';
import { simulatedRunEvents } from '@/src/lib/agentExtensionsFixtures';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const EXT_API = '/api/orchestration/swarmy/extensions';
const RUNS_API = '/api/orchestration/swarmy/runs';
const RUN_API = '/api/orchestration/swarmy/run';
const INTENTIONS_API = '/api/orchestration/intentions';
// El rate limit del backend es por IP en ventanas de 5 min: /runs 60, /run 180.
// 5 runs cada 20 s = 15 + 75 peticiones por ventana (con margen). Pausa si la pestaña está oculta.
const MAX_RUNS_SCANNED = 5;
const RUNS_POLL_MS = 20000;
const RATE_LIMIT_BACKOFF_MS = 60000;

type Tab = 'general' | 'extensions' | 'runs';
const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'general', label: 'General' },
  { id: 'extensions', label: 'Extensions' },
  { id: 'runs', label: 'Runs' },
];

export type AgentNodeDetailAgent = {
  agentKey: string;
  name: string;
  role?: string;
  status: string;
  meta?: unknown;
};

function authHeaders(): Record<string, string> {
  return DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {};
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

async function api(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; body: any }> {
  const res = await fetch(url, {
    cache: 'no-store',
    credentials: 'include',
    ...init,
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...authHeaders() },
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok && body?.ok !== false, status: res.status, body };
}

function backendMissingMessage(status: number, body: unknown, fallback: string): string {
  if (status === 404) {
    return 'El backend de extensiones (feat/s01-backend, Alejandro) todavía no está en esta rama.';
  }
  return apiErrorMessage(body, fallback);
}

function ExternalLink({ href, children }: { href?: string; children: React.ReactNode }) {
  const safe = safeHttpUrl(href);
  if (!safe) return <span className="text-muted-foreground">Sin enlace disponible</span>;
  return (
    <a href={safe} target="_blank" rel="noopener noreferrer" className="text-brand hover:underline">
      {children}
    </a>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/60 bg-background/40 p-2.5">
      <p className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
      <div className="mt-1 break-words text-xs text-foreground">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

function GeneralTab({
  agent,
  sessionId,
  extensions,
}: {
  agent: AgentNodeDetailAgent;
  sessionId?: string;
  extensions: ExtensionItem[];
}) {
  const meta = asRecord(agent.meta);
  const harnessType =
    (typeof meta.harnessType === 'string' && meta.harnessType) ||
    (typeof meta.harness === 'string' && meta.harness) ||
    undefined;
  const origin = meta.isMock === true ? 'mock' : meta.isMock === false ? 'real' : 'unknown';
  const metaCodeUrl = safeHttpUrl(meta.codeUrl);

  const [intentions, setIntentions] = useState<IntentionsLike>(null);
  const [intentState, setIntentState] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let active = true;
    if (!sessionId) {
      setIntentState('ready');
      return;
    }
    setIntentState('loading');
    api(`${INTENTIONS_API}?sessionId=${encodeURIComponent(sessionId)}`)
      .then((r) => {
        if (!active) return;
        if (!r.ok) {
          setIntentState('error');
          return;
        }
        setIntentions({ strategic: r.body?.strategic ?? null, harness: r.body?.harness ?? {} });
        setIntentState('ready');
      })
      .catch(() => active && setIntentState('error'));
    return () => {
      active = false;
    };
  }, [sessionId]);

  const intent = pickIntent(intentions, harnessType);
  const enabledExts = extensions.filter((e) => e.enabled);

  return (
    <div className="space-y-2">
      <Field label="Intención">
        {intentState === 'loading' && <span className="text-muted-foreground">Cargando…</span>}
        {intentState === 'error' && <span className="text-amber-200">No se pudo leer la intención.</span>}
        {intentState === 'ready' &&
          (intent ? (
            <>
              <p className="whitespace-pre-wrap">{intent.text}</p>
              <p className="mt-1 text-[10px] text-muted-foreground">
                {intent.scope === 'harness' ? 'Particular del arnés' : 'Estratégica de la sesión'}
              </p>
            </>
          ) : (
            <span className="text-muted-foreground">Sin intención definida.</span>
          ))}
      </Field>

      <Field label="Origen del arnés">
        <div className="flex flex-wrap items-center gap-1.5">
          <span>{harnessType ?? 'Sin arnés declarado'}</span>
          <OriginPill origin={origin} />
        </div>
        {enabledExts.length > 0 && (
          <ul className="mt-1.5 space-y-0.5 text-[11px] text-muted-foreground">
            {enabledExts.map((e) => (
              <li key={e.extensionId}>
                {e.name} · {e.harnessOrigin}
              </li>
            ))}
          </ul>
        )}
      </Field>

      <Field label="Enlace al código">
        {metaCodeUrl || enabledExts.some((e) => e.codeUrl) ? (
          <ul className="space-y-0.5">
            {metaCodeUrl && (
              <li>
                <ExternalLink href={metaCodeUrl}>Código del agente</ExternalLink>
              </li>
            )}
            {enabledExts
              .filter((e) => e.codeUrl)
              .map((e) => (
                <li key={e.extensionId}>
                  <ExternalLink href={e.codeUrl ?? undefined}>{e.name}</ExternalLink>
                </li>
              ))}
          </ul>
        ) : (
          <span className="text-muted-foreground">No disponible todavía.</span>
        )}
      </Field>

      <Field label="Nodo">
        <p className="font-mono text-[11px]">{agent.agentKey}</p>
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Extensions
// ---------------------------------------------------------------------------

function ExtensionsTab({
  agentKey,
  extensions,
  state,
  error,
  reload,
}: {
  agentKey: string;
  extensions: ExtensionItem[];
  state: 'loading' | 'ready' | 'error';
  error: string;
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState('');
  const [seeding, setSeeding] = useState(false);

  async function toggle(ext: ExtensionItem) {
    const next = !ext.enabled;
    setBusy((b) => ({ ...b, [ext.extensionId]: true }));
    setMessage('');
    try {
      const r = await api(EXT_API, {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle', agentKey, extensionId: ext.extensionId, enabled: next }),
      });
      if (!r.ok) {
        setMessage(backendMissingMessage(r.status, r.body, `No se pudo ${next ? 'habilitar' : 'deshabilitar'} ${ext.name}.`));
        return;
      }
      await reload(); // el estado mostrado es el que el servidor persistió
      setMessage(`${ext.name} ${next ? 'habilitada' : 'deshabilitada'} para este agente.`);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Error de red.');
    } finally {
      setBusy((b) => ({ ...b, [ext.extensionId]: false }));
    }
  }

  async function seed() {
    setSeeding(true);
    setMessage('');
    try {
      const r = await api(EXT_API, { method: 'POST', body: JSON.stringify({ action: 'seed_defaults' }) });
      if (!r.ok) setMessage(backendMissingMessage(r.status, r.body, 'No se pudo cargar el catálogo.'));
      else await reload();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Error de red.');
    } finally {
      setSeeding(false);
    }
  }

  if (state === 'loading' && extensions.length === 0) {
    return <p className="text-xs text-muted-foreground">Cargando extensiones…</p>;
  }
  if (state === 'error') {
    return (
      <div className="space-y-2">
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{error}</p>
        <button type="button" onClick={() => void reload()} className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground hover:text-foreground">
          Reintentar
        </button>
      </div>
    );
  }
  if (extensions.length === 0) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">No hay extensiones registradas en este workspace.</p>
        <button
          type="button"
          disabled={seeding}
          onClick={() => void seed()}
          className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          {seeding ? 'Cargando…' : 'Cargar catálogo por defecto (W46)'}
        </button>
        {message && <p className="text-[11px] text-amber-200">{message}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {extensions.map((ext) => (
        <div key={ext.extensionId} className="rounded-xl border border-border/60 bg-background/40 p-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-heading font-semibold text-foreground">{ext.name}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <Pill label={ext.type} tone="info" />
                <Pill label={ext.enabled ? 'Habilitada' : 'Deshabilitada'} tone={ext.enabled ? 'success' : 'muted'} />
                {!ext.assigned && <Pill label="Sin asignar" tone="neutral" title="Aún no se ha habilitado nunca para este agente." />}
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={ext.enabled}
              aria-label={`${ext.enabled ? 'Deshabilitar' : 'Habilitar'} ${ext.name}`}
              disabled={busy[ext.extensionId]}
              onClick={() => void toggle(ext)}
              className={cn(
                'flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-heading transition-colors disabled:opacity-50',
                ext.enabled
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
              )}
            >
              <span
                aria-hidden
                style={{
                  display: 'inline-block',
                  width: 8,
                  height: 8,
                  borderRadius: 9999,
                  backgroundColor: ext.enabled ? '#34d399' : '#9ca3af',
                }}
              />
              {busy[ext.extensionId] ? '…' : ext.enabled ? 'Deshabilitar' : 'Habilitar'}
            </button>
          </div>
          {ext.description && <p className="mt-1.5 text-[11px] text-muted-foreground">{ext.description}</p>}
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            Origen: {ext.harnessOrigin}
            {ext.codeUrl && (
              <>
                {' · '}
                <ExternalLink href={ext.codeUrl}>código</ExternalLink>
              </>
            )}
          </p>
          {ext.tools.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {ext.tools.map((t) => (
                <Pill
                  key={t.id}
                  label={`${t.id}${t.permission === 'write' ? ' · escritura' : ''}`}
                  tone={t.permission === 'write' ? 'warning' : 'neutral'}
                  title={t.requiresHumanApproval ? 'Requiere aprobación humana' : t.description}
                />
              ))}
            </div>
          )}
        </div>
      ))}
      {message && <p className="text-[11px] text-muted-foreground">{message}</p>}
      <p className="text-[10px] text-muted-foreground">
        El estado se guarda en el servidor y se conserva al refrescar. Una extensión deshabilitada no permite nuevas ejecuciones.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

const RUN_STATUS: Record<ExtensionRun['status'], { label: string; tone: 'success' | 'danger' | 'warning' }> = {
  ok: { label: 'OK', tone: 'success' },
  failed: { label: 'Error', tone: 'danger' },
  blocked: { label: 'Rechazada', tone: 'warning' },
};

function RunCard({ r }: { r: ExtensionRun }) {
  const st = RUN_STATUS[r.status];
  return (
    <div className="rounded-xl border border-border/60 bg-background/40 p-2.5">
      <div className="flex flex-wrap items-center gap-1">
        <span className="font-mono text-xs text-foreground">{r.tool}</span>
        <Pill label={st.label} tone={st.tone} />
        <OriginPill origin={r.origin} />
        {typeof r.httpStatus === 'number' && <Pill label={`HTTP ${r.httpStatus}`} tone="neutral" />}
        {r.errorKind && <Pill label={r.errorKind} tone="danger" title="Clasificación del error" />}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        {r.extensionName}
        {r.provider ? ` · proveedor ${r.provider}` : ''}
        {r.harnessOrigin ? ` · ${r.harnessOrigin}` : ''} · {new Date(r.at).toLocaleTimeString()}
        {r.codeUrl && (
          <>
            {' · '}
            <ExternalLink href={r.codeUrl}>código</ExternalLink>
          </>
        )}
      </p>
      {(r.errorSource || r.rpcCode !== undefined || r.code || typeof r.latencyMs === 'number') && (
        <p className="text-[11px] text-muted-foreground">
          {[
            r.errorSource ? `origen del error: ${r.errorSource}` : null,
            r.rpcCode !== undefined ? `RPC ${r.rpcCode}` : null,
            r.code ? `código ${r.code}` : null,
            typeof r.latencyMs === 'number' ? `${r.latencyMs} ms` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      <p className="font-mono text-[10px] text-muted-foreground">
        run {r.runId}
        {r.requestId ? ` · request ${r.requestId}` : ''}
      </p>
      {r.note && <p className="mt-1 text-[11px] text-amber-200">{r.note}</p>}
      {r.output !== undefined && r.output !== '' && (
        <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface/50 p-2 font-mono text-[11px] text-emerald-200">
          {r.output}
        </pre>
      )}
      {r.error !== undefined && (
        <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface/50 p-2 font-mono text-[11px] text-rose-300">
          {r.code ? `[${r.code}] ` : ''}
          {r.error}
        </pre>
      )}
    </div>
  );
}

function RunsTab({ agentKey }: { agentKey: string }) {
  const [runs, setRuns] = useState<ExtensionRun[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [notice, setNotice] = useState('');
  const [tick, setTick] = useState(0); // refresco manual
  const [showSimulated, setShowSimulated] = useState(false);
  const simulated = useMemo(() => extensionRunsFromEvents(simulatedRunEvents(agentKey), agentKey), [agentKey]);

  useEffect(() => {
    let active = true;
    let pausedUntil = 0;

    async function load(force: boolean) {
      if (!force && (document.hidden || Date.now() < pausedUntil)) return;
      try {
        const list = await api(RUNS_API);
        if (!active) return;
        if (list.status === 429) {
          pausedUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
          setNotice('Demasiadas solicitudes al servidor. Se reintenta en 1 minuto.');
          setState((prev) => (prev === 'loading' ? 'error' : prev));
          return;
        }
        if (!list.ok) {
          setNotice(backendMissingMessage(list.status, list.body, 'No se pudo leer el historial de runs.'));
          setState((prev) => (prev === 'loading' ? 'error' : prev));
          return;
        }
        const runIds: string[] = (Array.isArray(list.body?.runs) ? list.body.runs : [])
          .map((r: unknown) => asRecord(r).runId)
          .filter((id: unknown): id is string => typeof id === 'string')
          .slice(0, MAX_RUNS_SCANNED);

        const details = await Promise.all(runIds.map((id) => api(`${RUN_API}?runId=${encodeURIComponent(id)}`).catch(() => null)));
        if (!active) return;
        if (details.some((d) => d?.status === 429)) {
          pausedUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
          setNotice('Demasiadas solicitudes al servidor. Se reintenta en 1 minuto.');
        } else {
          setNotice('');
        }
        const events: RunEventLike[] = details.flatMap((d) => (d?.ok && Array.isArray(d.body?.events) ? d.body.events : []));
        setRuns(extensionRunsFromEvents(events, agentKey));
        setState('ready');
      } catch (err) {
        if (!active) return;
        setNotice(err instanceof Error ? err.message : 'Error de red.');
        setState((prev) => (prev === 'loading' ? 'error' : prev));
      }
    }

    void load(true);
    const id = setInterval(() => void load(false), RUNS_POLL_MS);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [agentKey, tick]);

  const refreshButton = (
    <button
      type="button"
      onClick={() => setTick((t) => t + 1)}
      className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground hover:text-foreground"
    >
      Actualizar
    </button>
  );

  const simulatedButton = (
    <button
      type="button"
      onClick={() => setShowSimulated((v) => !v)}
      className="rounded-full border border-border/70 bg-surface/60 px-3 py-1 text-xs font-heading text-muted-foreground hover:text-foreground"
    >
      {showSimulated ? 'Ocultar ejemplo simulado' : 'Ver ejemplo simulado'}
    </button>
  );
  const simulatedBlock = showSimulated && (
    <div className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/5 p-2">
      <p className="text-[11px] font-heading text-amber-200">
        EJEMPLO SIMULADO — no son ejecuciones reales ni se llamó a ningún proveedor.
      </p>
      {simulated.map((r) => (
        <RunCard key={r.id} r={r} />
      ))}
    </div>
  );

  if (state === 'loading') return <p className="text-xs text-muted-foreground">Cargando runs…</p>;
  if (state === 'error') {
    return (
      <div className="space-y-2">
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{notice}</p>
        <div className="flex flex-wrap gap-2">
          {refreshButton}
          {simulatedButton}
        </div>
        {simulatedBlock}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] text-muted-foreground">Se actualiza cada 20 s.</p>
        <div className="flex flex-wrap gap-2">
          {refreshButton}
          {simulatedButton}
        </div>
      </div>
      {simulatedBlock}
      {notice && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">{notice}</p>
      )}
      {runs.length === 0 && (
        <p className="text-xs text-muted-foreground">
          Este agente aún no tiene ejecuciones de extensiones. Habilita una y pídele por chat que la use.
        </p>
      )}
      {runs.map((r) => (
        <RunCard key={r.id} r={r} />
      ))}
      <p className="text-[10px] text-muted-foreground">Los secretos se ocultan en argumentos, resultados y errores.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Contenedor
// ---------------------------------------------------------------------------

export default function AgentNodeDetail({
  agent,
  sessionId,
}: {
  agent: AgentNodeDetailAgent;
  sessionId?: string;
}) {
  const [tab, setTab] = useState<Tab>('general');
  const [extensions, setExtensions] = useState<ExtensionItem[]>([]);
  const [extState, setExtState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [extError, setExtError] = useState('');

  const loadExtensions = useCallback(async () => {
    try {
      const r = await api(`${EXT_API}?agentKey=${encodeURIComponent(agent.agentKey)}`);
      if (!r.ok) {
        setExtError(backendMissingMessage(r.status, r.body, 'No se pudieron leer las extensiones.'));
        setExtState('error');
        return;
      }
      setExtensions(normalizeExtensions(r.body?.extensions));
      setExtError('');
      setExtState('ready');
    } catch (err) {
      setExtError(err instanceof Error ? err.message : 'Error de red.');
      setExtState('error');
    }
  }, [agent.agentKey]);

  // Al cambiar de nodo: volver a General y releer extensiones (estado real del servidor).
  useEffect(() => {
    setTab('general');
    setExtensions([]);
    setExtState('loading');
    void loadExtensions();
  }, [loadExtensions]);

  const enabledCount = useMemo(() => extensions.filter((e) => e.enabled).length, [extensions]);

  return (
    <div className="mt-3 border-t border-border/50 pt-3" data-testid="agent-node-detail">
      <div role="tablist" aria-label="Detalle del agente" className="mb-3 flex gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-heading transition-colors',
              tab === t.id
                ? 'border-brand/40 bg-brand/15 text-brand'
                : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
            )}
          >
            {t.label}
            {t.id === 'extensions' && extState === 'ready' ? ` (${enabledCount}/${extensions.length})` : ''}
          </button>
        ))}
      </div>

      {tab === 'general' && <GeneralTab agent={agent} sessionId={sessionId} extensions={extensions} />}
      {tab === 'extensions' && (
        <ExtensionsTab agentKey={agent.agentKey} extensions={extensions} state={extState} error={extError} reload={loadExtensions} />
      )}
      {tab === 'runs' && <RunsTab agentKey={agent.agentKey} />}
    </div>
  );
}

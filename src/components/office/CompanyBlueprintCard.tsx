'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Loader2,
  Pencil,
  RefreshCw,
} from 'lucide-react';
import { BLUEPRINT_SECTIONS, STATUS_LABELS } from '@/convex/lib/blueprint';
import type { KnowledgeStatus } from '@/convex/lib/blueprint';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

type Section = { key: string; values: string[]; status: KnowledgeStatus };
type Blueprint = { id?: string; name?: string; sections: Section[]; version?: number };
type Profile = { id: string; name: string; version: number; updatedAt: string; isDefault: boolean };
type Gaps = { missing?: string[]; pendingReview?: string[] };

type ResearchPhase =
  | 'idle'
  | 'saving'
  | 'fetching'
  | 'analyzing'
  | 'persisting'
  | 'done'
  | 'skipped'
  | 'error';

type ResearchState = {
  phase: ResearchPhase;
  message?: string;
};

type ResearchEvent =
  | { type: 'progress'; phase: ResearchPhase; message: string }
  | {
      type: 'done';
      status: 'completed' | 'skipped';
      applied?: string[];
      skipped?: Array<{ key: string; reason: string }>;
      reason?: string;
    }
  | { type: 'error'; code?: string; message?: string };

function sectionDefinition(key: string) {
  return BLUEPRINT_SECTIONS.find((section) => section.key === key);
}

function sectionLabel(key: string) {
  return sectionDefinition(key)?.label ?? key;
}

function normalizeUrlInput(raw: string): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(candidate);
    if (!url.hostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function skippedMessage(reason: string | undefined): string {
  if (reason === 'already_researched') {
    return 'Este Blueprint ya tenía una investigación para esta URL; no se repitió.';
  }
  if (reason === 'all_confirmed') {
    return 'Todas las secciones están confirmadas; no hay nada nuevo que investigar.';
  }
  return 'No se pudo aplicar información nueva; el contexto inicial se conservó.';
}

export default function CompanyBlueprintCard({
  variant = 'default',
  sessionId,
}: {
  onAskOrchestrator?: (prompt: string) => void;
  variant?: 'default' | 'sidebar';
  sessionId?: string;
}) {
  const [blueprint, setBlueprint] = useState<Blueprint | null>(null);
  const [gaps, setGaps] = useState<Gaps>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [research, setResearch] = useState<ResearchState>({ phase: 'idle' });
  const [expanded, setExpanded] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editingSectionKey, setEditingSectionKey] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState<string | null>(null);
  const [emptyName, setEmptyName] = useState('');
  const [emptyWebsite, setEmptyWebsite] = useState('');
  const [emptyDescription, setEmptyDescription] = useState('');
  const saveLock = useRef(false);
  const researchLock = useRef(false);

  const expandedStorageKey = `avril-dashboard:blueprint-card-expanded:${sessionId ?? 'workspace'}`;
  const researching = ['saving', 'fetching', 'analyzing', 'persisting'].includes(research.phase);
  const busy = saving || researching;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (sessionId) params.set('sessionId', sessionId);
      const res = await fetch(`/api/orchestration/blueprint${params.size ? `?${params}` : ''}`, {
        credentials: 'include',
        cache: 'no-store',
        headers: DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) throw new Error(data?.error?.message ?? 'No se pudo cargar el Blueprint.');
      setBlueprint(data.blueprint ?? null);
      setGaps(data.gaps ?? {});
      setProfiles(Array.isArray(data.blueprints) ? data.blueprints : []);
      setActiveProfileId(data.blueprint?.id ?? data.activeBlueprintId ?? null);
      const next: Record<string, string> = {};
      for (const section of data.blueprint?.sections ?? []) next[section.key] = (section.values ?? []).join('\n');
      setDraft(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el Blueprint.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setResearch({ phase: 'idle' });
  }, [sessionId]);

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(expandedStorageKey);
      setExpanded(stored !== '0');
    } catch {
      // private mode: se mantiene el estado en memoria
    }
  }, [expandedStorageKey]);

  useEffect(() => {
    if (!editing || !editingSectionKey) return;
    const element = document.getElementById(`blueprint-section-${editingSectionKey}`);
    if (element instanceof HTMLTextAreaElement) {
      element.focus();
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [editing, editingSectionKey]);

  const sections = blueprint?.sections ?? [];
  const known = sections.filter(
    (section) => section.status !== 'unknown' && (section.values?.length ?? 0) > 0
  );
  const hasContext = known.length > 0;
  const fullyConfirmed = BLUEPRINT_SECTIONS.every((definition) => {
    const section = sections.find((entry) => entry.key === definition.key);
    return section?.status === 'confirmed' && (section.values?.length ?? 0) > 0;
  });
  const missing =
    gaps.missing ?? sections.filter((section) => section.status === 'unknown').map((section) => section.key);
  const pendingReview = gaps.pendingReview ?? [];

  function toggleExpanded() {
    setEditing(false);
    setEditingSectionKey(null);
    setExpanded((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(expandedStorageKey, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleEditing() {
    if (editing) {
      setEditing(false);
      setEditingSectionKey(null);
      return;
    }
    setEditing(true);
    setEditingSectionKey(null);
  }

  function editSection(key: string) {
    setEditing(true);
    setEditingSectionKey(key);
  }

  async function saveSection(key: string, values: string[], status: KnowledgeStatus) {
    const res = await fetch('/api/orchestration/blueprint', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'content-type': 'application/json',
        ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
      },
      body: JSON.stringify({
        action: values.length ? 'save' : 'mark_unknown',
        ...(sessionId ? { sessionId } : {}),
        key,
        values,
        status,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error?.message ?? `No se pudo guardar ${sectionLabel(key)}.`);
    }
  }

  /** Investigación automática acotada; el contexto inicial ya está guardado. */
  async function runResearch(options?: { force?: boolean }) {
    if (researchLock.current) return;
    researchLock.current = true;
    setEditing(false);
    setEditingSectionKey(null);
    setResearch({ phase: 'fetching', message: 'Preparando investigación…' });
    try {
      const res = await fetch('/api/orchestration/blueprint/research', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
        },
        body: JSON.stringify({
          ...(sessionId ? { sessionId } : {}),
          ...(options?.force ? { force: true } : {}),
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error?.message ?? 'La investigación no se pudo iniciar.');
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('application/x-ndjson') || !res.body) {
        const data = await res.json().catch(() => ({}));
        if (data?.ok === true && data?.status === 'skipped') {
          if (data.reason === 'nothing_applied') {
            setResearch({ phase: 'error', message: skippedMessage(data.reason) });
          } else {
            setResearch({ phase: 'skipped', message: skippedMessage(data.reason) });
          }
          await load();
          return;
        }
        throw new Error(data?.error?.message ?? 'La investigación no devolvió progreso.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newline = buffer.indexOf('\n');
        while (newline >= 0) {
          const line = buffer.slice(0, newline).trim();
          buffer = buffer.slice(newline + 1);
          newline = buffer.indexOf('\n');
          if (!line) continue;

          let event: ResearchEvent;
          try {
            event = JSON.parse(line) as ResearchEvent;
          } catch {
            continue;
          }

          if (event.type === 'progress') {
            setResearch({ phase: event.phase, message: event.message });
          } else if (event.type === 'error') {
            throw new Error(event.message ?? 'La investigación falló.');
          } else if (event.type === 'done') {
            finished = true;
            if (event.status === 'skipped') {
              setResearch({
                phase: event.reason === 'nothing_applied' ? 'error' : 'skipped',
                message: skippedMessage(event.reason),
              });
            } else {
              const applied = Array.isArray(event.applied) ? event.applied.length : 0;
              setResearch({
                phase: 'done',
                message:
                  applied > 0
                    ? `Investigación completada · ${applied} sección${applied === 1 ? '' : 'es'} actualizada${
                        applied === 1 ? '' : 's'
                      }.`
                    : 'Investigación completada sin secciones nuevas.',
              });
            }
            await load();
          }
        }
      }

      if (!finished) throw new Error('La investigación terminó sin respuesta del servidor.');
    } catch (cause) {
      setResearch({
        phase: 'error',
        message:
          cause instanceof Error
            ? cause.message
            : 'La investigación falló. El contexto inicial se conservó.',
      });
    } finally {
      researchLock.current = false;
    }
  }

  /** Primer contexto: nombre + URL opcional + descripción libre. */
  async function saveEmptyContext() {
    if (saveLock.current) return;
    saveLock.current = true;
    const name = emptyName.trim();
    if (name.length < 2) {
      setError('Escribe el nombre de la empresa, marca o proyecto.');
      saveLock.current = false;
      return;
    }
    const normalizedWebsite = normalizeUrlInput(emptyWebsite);
    if (normalizedWebsite === null) {
      setError('La URL no es válida. Ejemplo: https://tuempresa.com');
      saveLock.current = false;
      return;
    }

    setSaving(true);
    setError(null);
    setResearch({ phase: 'saving', message: 'Guardando contexto…' });
    try {
      const identity = [name, emptyDescription.trim()].filter(Boolean);
      await saveSection('identity', identity, 'confirmed');
      if (normalizedWebsite) await saveSection('website', [normalizedWebsite], 'confirmed');
      setSaving(false);
      setExpanded(true);
      await load();
      await runResearch();
    } catch (cause) {
      setSaving(false);
      setResearch({ phase: 'idle' });
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el contexto.');
    } finally {
      saveLock.current = false;
    }
  }

  /** Confirma una sección investigada sin cambiar sus valores. */
  async function confirmSection(section: Section) {
    if (!section.values.length || section.status === 'confirmed') return;
    setSaving(true);
    setError(null);
    try {
      await saveSection(section.key, section.values, 'confirmed');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo confirmar la sección.');
    } finally {
      setSaving(false);
    }
  }

  /** Edición de las ocho secciones con los mismos estados y API. */
  async function save() {
    if (!editing) return;
    setSaving(true);
    setError(null);
    try {
      for (const definition of BLUEPRINT_SECTIONS) {
        const key = definition.key;
        const values = (draft[key] ?? '')
          .split('\n')
          .map((value) => value.trim())
          .filter(Boolean);
        const current = sections.find((section) => section.key === key);
        const currentValues = current?.values ?? [];
        const unchanged =
          currentValues.length === values.length &&
          currentValues.every((value, index) => value === values[index]);
        if (unchanged) continue;
        await saveSection(key, values, values.length ? 'confirmed' : 'unknown');
      }
      setEditing(false);
      setEditingSectionKey(null);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el contexto.');
    } finally {
      setSaving(false);
    }
  }

  async function selectProfile(nextId: string) {
    if (!sessionId || !nextId || nextId === activeProfileId) return;
    setSaving(true);
    setError(null);
    setEditing(false);
    setEditingSectionKey(null);
    setResearch({ phase: 'idle' });
    try {
      const res = await fetch('/api/orchestration/blueprint', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
        },
        body: JSON.stringify({ action: 'selectSession', sessionId, blueprintId: nextId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error?.message ?? 'No se pudo cargar el Blueprint en la sesión.');
      }
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo cargar el Blueprint en la sesión.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <GlassPanel
      className={cn(
        'space-y-3 p-4',
        variant === 'sidebar' && 'border-brand/35 text-foreground',
        fullyConfirmed &&
          '!border-sky-400/50 !bg-sky-500/15 shadow-[0_0_0_1px_rgba(56,189,248,0.06),0_20px_50px_rgba(2,132,199,0.12)]'
      )}
      style={
        variant === 'sidebar' && !fullyConfirmed
          ? {
              backgroundColor: 'color-mix(in oklab, var(--brand) 22%, #071018)',
              borderColor: 'color-mix(in oklab, var(--brand) 50%, transparent)',
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p
            className={cn(
              'font-heading text-[10px] uppercase tracking-[0.16em]',
              fullyConfirmed
                ? 'text-sky-200'
                : variant === 'sidebar'
                  ? 'text-brand'
                  : 'text-muted-foreground'
            )}
          >
            {variant === 'sidebar' ? 'Source of truth · Company Blueprint' : '1 · Company Blueprint'}
          </p>
          <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm', variant === 'sidebar' && 'text-foreground')}>
            {hasContext ? 'Contexto de la empresa' : 'Empecemos por tu empresa'}
          </h4>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {hasContext
              ? 'Contexto compartido del workspace. Cada sesión puede elegir un perfil.'
              : 'El Blueprint es la base de todo: identidad, oferta y cliente ideal. Puedes completar el resto después.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasContext ? (
            <button
              type="button"
              onClick={toggleExpanded}
              className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              {expanded ? 'Contraer' : 'Expandir'}
            </button>
          ) : null}
          {hasContext && expanded ? (
            <button
              type="button"
              disabled={busy}
              onClick={toggleEditing}
              className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              <Pencil className="h-3 w-3" /> {editing ? 'Cerrar' : 'Editar'}
            </button>
          ) : null}
          <Link href="/blueprint" className="inline-flex items-center gap-1 text-[10px] text-brand hover:underline">
            Blueprint completo <ArrowUpRight className="h-3 w-3" />
          </Link>
        </div>
      </div>

      {sessionId && profiles.length > 1 && (
        <label className="flex items-center gap-2 rounded-lg border border-brand/25 bg-background/25 px-2.5 py-1.5 text-[10px] text-muted-foreground">
          <span className="shrink-0">Blueprint de la sesión</span>
          <select
            value={activeProfileId ?? ''}
            onChange={(event) => void selectProfile(event.target.value)}
            disabled={busy}
            className="min-w-0 flex-1 rounded border border-border/50 bg-background/70 px-1.5 py-1 text-[10px] text-foreground outline-none"
          >
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
                {profile.isDefault ? ' · default' : ''}
              </option>
            ))}
          </select>
        </label>
      )}

      {research.phase !== 'idle' ? (
        <div className="rounded-lg border border-sky-400/30 bg-sky-400/10 px-2.5 py-2 text-[10px] text-sky-100">
          <div className="flex items-start gap-1.5">
            {researching ? (
              <Loader2 className="mt-0.5 h-3 w-3 shrink-0 animate-spin" />
            ) : research.phase === 'error' ? (
              <CircleAlert className="mt-0.5 h-3 w-3 shrink-0 text-rose-200" />
            ) : (
              <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-emerald-200" />
            )}
            <div className="min-w-0 flex-1">
              <p>{research.message ?? 'Investigación en curso…'}</p>
              {research.phase === 'error' ? (
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void runResearch()}
                    disabled={busy}
                    className="rounded-full border border-sky-400/40 bg-sky-400/10 px-2 py-0.5 text-[10px] text-sky-100 disabled:opacity-50"
                  >
                    Reintentar investigación
                  </button>
                  <span className="text-[9px] text-sky-100/70">El contexto inicial se conservó.</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {loading && <p className="text-xs text-muted-foreground">Consultando la memoria empresarial…</p>}
      {error && (
        <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-[11px] text-rose-200">
          {error}
        </p>
      )}

      {!loading && (
        <>
          {!hasContext ? (
            <>
              <div className="space-y-2 rounded-xl border border-border/60 bg-surface/20 p-3">
                <div className="flex items-center gap-2">
                  <Building2 className="h-3.5 w-3.5 text-brand" />
                  <p className="text-xs font-medium text-foreground">Empecemos por lo básico</p>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                      Empresa, marca o proyecto
                    </span>
                    <input
                      value={emptyName}
                      onChange={(event) => setEmptyName(event.target.value)}
                      disabled={busy}
                      placeholder="Ej. Avril, MotusDAO, brahma-content…"
                      className="w-full rounded-lg border border-border/60 bg-surface/40 px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                      URL pública (opcional)
                    </span>
                    <input
                      value={emptyWebsite}
                      onChange={(event) => setEmptyWebsite(event.target.value)}
                      disabled={busy}
                      placeholder="https://…"
                      className="w-full rounded-lg border border-border/60 bg-surface/40 px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50 disabled:opacity-60"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-2">
                    <span className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                      Descripción libre
                    </span>
                    <textarea
                      rows={2}
                      value={emptyDescription}
                      onChange={(event) => setEmptyDescription(event.target.value)}
                      disabled={busy}
                      placeholder="Qué hace, a quién sirve o qué quieres construir…"
                      className="w-full resize-y rounded-lg border border-border/60 bg-surface/40 px-2.5 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50 disabled:opacity-60"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] text-muted-foreground">
                    Con esto ya hay contexto; el resto se puede completar después.
                  </p>
                  <button
                    type="button"
                    disabled={busy || emptyName.trim().length < 2}
                    onClick={() => void saveEmptyContext()}
                    className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
                  >
                    {saving ? 'Guardando…' : 'Guardar contexto'}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                <span className="rounded-full border border-border/60 bg-surface/40 px-2 py-0.5">
                  {blueprint?.name ?? 'Blueprint'}
                </span>
                <span className="rounded-full border border-border/60 bg-surface/40 px-2 py-0.5">
                  {known.length}/8 secciones con información
                </span>
                {fullyConfirmed ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-400/10 px-2 py-0.5 text-sky-200">
                    <CheckCircle2 className="h-3 w-3" /> Blueprint confirmado
                  </span>
                ) : pendingReview.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-amber-200">
                    <CircleAlert className="h-3 w-3" /> {pendingReview.length} por revisar
                  </span>
                ) : null}
              </div>

              {expanded ? (
                editing ? (
                  <div
                    className={cn(
                      'grid gap-2 rounded-xl border border-border/60 bg-black/20 p-3',
                      variant === 'sidebar' ? 'grid-cols-1' : 'sm:grid-cols-2'
                    )}
                  >
                    {BLUEPRINT_SECTIONS.map((definition) => (
                      <label key={definition.key} className="space-y-1">
                        <span
                          className={cn(
                            'text-[10px] font-heading uppercase tracking-wide',
                            editingSectionKey === definition.key ? 'text-brand' : 'text-muted-foreground'
                          )}
                        >
                          {definition.label}
                        </span>
                        <textarea
                          id={`blueprint-section-${definition.key}`}
                          rows={definition.key === 'website' ? 1 : 2}
                          value={draft[definition.key] ?? ''}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, [definition.key]: event.target.value }))
                          }
                          placeholder={definition.placeholder}
                          className={cn(
                            'w-full resize-y rounded-lg border bg-surface/40 px-2 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50',
                            editingSectionKey === definition.key ? 'border-brand/50' : 'border-border/60'
                          )}
                        />
                      </label>
                    ))}
                    <div
                      className={cn(
                        'flex items-center justify-end gap-2',
                        variant === 'sidebar' ? '' : 'sm:col-span-2'
                      )}
                    >
                      <button
                        type="button"
                        className="text-[11px] text-muted-foreground"
                        onClick={() => {
                          setEditing(false);
                          setEditingSectionKey(null);
                        }}
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void save()}
                        className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:opacity-50"
                      >
                        {saving ? 'Guardando…' : 'Guardar cambios'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className={cn('grid gap-2', variant === 'sidebar' ? 'grid-cols-1' : 'sm:grid-cols-2')}>
                    {BLUEPRINT_SECTIONS.map((definition) => {
                      const section = sections.find((entry) => entry.key === definition.key);
                      const values = section?.values ?? [];
                      const status = section?.status ?? 'unknown';
                      const hasValue = status !== 'unknown' && values.length > 0;
                      return (
                        <div
                          key={definition.key}
                          className={cn(
                            'rounded-lg border px-2.5 py-2',
                            hasValue
                              ? 'border-border/50 bg-surface/30'
                              : 'border-dashed border-border/50 bg-surface/10'
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[10px] font-heading uppercase tracking-wide text-muted-foreground">
                              {definition.short}
                            </p>
                            <span className="rounded-full bg-border/30 px-1.5 py-0.5 text-[9px] text-muted-foreground">
                              {STATUS_LABELS[status]}
                            </span>
                          </div>
                          {hasValue ? (
                            <p className="mt-1 line-clamp-3 text-[11px] text-foreground/90">
                              {values.join(' · ')}
                            </p>
                          ) : (
                            <p className="mt-1 text-[10px] text-muted-foreground">Sin dato todavía.</p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => editSection(definition.key)}
                              className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-surface/40 px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                            >
                              <Pencil className="h-2.5 w-2.5" /> Editar
                            </button>
                            {hasValue && status !== 'confirmed' && section ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void confirmSection(section)}
                                className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[9px] text-emerald-200 disabled:opacity-50"
                              >
                                <Check className="h-2.5 w-2.5" /> Confirmar
                              </button>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-1.5">
                    {known.slice(0, 4).map((section) => (
                      <span
                        key={section.key}
                        className="rounded-full border border-border/60 bg-surface/40 px-2 py-0.5 text-[10px] text-muted-foreground"
                      >
                        {sectionLabel(section.key)}
                      </span>
                    ))}
                    {known.length > 4 ? (
                      <span className="rounded-full border border-border/60 bg-surface/40 px-2 py-0.5 text-[10px] text-muted-foreground">
                        +{known.length - 4}
                      </span>
                    ) : null}
                  </div>
                  {missing.length > 0 ? (
                    <p className="text-[10px] text-amber-200/90">
                      Falta por resolver: {missing.map(sectionLabel).join(' · ')}
                    </p>
                  ) : null}
                  <p className="text-[10px] text-muted-foreground">Expandir para ver las 8 secciones y editar.</p>
                </div>
              )}
            </>
          )}

          {hasContext ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/40 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runResearch({ force: true })}
                className="inline-flex items-center gap-1 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-1 text-[10px] text-sky-200 disabled:opacity-50"
              >
                {researching ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                {researching ? 'Actualizando…' : 'Actualizar investigación'}
              </button>
              {fullyConfirmed ? (
                <span className="inline-flex items-center gap-1 text-[10px] text-sky-200/80">
                  <CheckCircle2 className="h-3 w-3" /> Confirmado por ti
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </GlassPanel>
  );
}

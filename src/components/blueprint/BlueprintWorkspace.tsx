'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BookOpen, CheckCircle2, ExternalLink, HelpCircle, Pencil, RefreshCw, Sparkles } from 'lucide-react';
import {
  BLUEPRINT_SECTIONS,
  STATUS_LABELS,
  getSectionDef,
} from '@/convex/lib/blueprint';
import type {
  BlueprintGaps,
  BlueprintSection,
  KnowledgeStatus,
  WorkspaceBlueprint,
} from '@/convex/lib/blueprint';
import { cn } from '@/lib/utils';

type BlueprintResponse = {
  ok: boolean;
  organizationName?: string;
  blueprint?: WorkspaceBlueprint;
  gaps?: BlueprintGaps;
  role?: string;
  error?: { code?: string; message?: string };
};

type EditState = {
  key: string;
  values: string;
  status: KnowledgeStatus;
  notes: string;
  sourceUrl: string;
};

const STATUS_TONE: Record<KnowledgeStatus, string> = {
  confirmed: 'border-mint-line bg-mint-soft text-mint-text',
  researched: 'border-active-line bg-active-soft text-active-text',
  hypothesis: 'border-step-line bg-step-soft text-step-text',
  unknown: 'border-neutral-line bg-neutral-soft text-neutral-text',
};

const EDITABLE_ROLES = new Set(['operator', 'admin', 'owner']);

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function sectionFrom(blueprint: WorkspaceBlueprint | undefined, key: string): BlueprintSection | undefined {
  return blueprint?.sections.find((section) => section.key === key);
}

function SourceRow({ source }: { source: BlueprintSection['sources'][number] }) {
  const label = source.label || source.url || source.activityId || source.tool || source.kind;
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
      <span className="rounded border border-border/60 px-1.5 py-0.5 uppercase tracking-wide">{source.kind}</span>
      {source.url ? (
        <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground/80 hover:underline">
          {label}
          <ExternalLink size={10} />
        </a>
      ) : (
        <span className="text-foreground/80">{label}</span>
      )}
      {source.activityId ? <span className="font-mono">{source.activityId}</span> : null}
      {source.runId ? <span className="font-mono">{source.runId}</span> : null}
      {source.tool ? <span className="font-mono">{source.tool}</span> : null}
    </li>
  );
}

export default function BlueprintWorkspace({
  sessionId,
  blueprintId,
  onRenamed,
}: {
  sessionId?: string;
  blueprintId?: string;
  onRenamed?: () => void;
} = {}) {
  const [data, setData] = useState<BlueprintResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (sessionId) params.set('sessionId', sessionId);
      if (blueprintId) params.set('blueprintId', blueprintId);
      const res = await fetch(`/api/orchestration/blueprint${params.size ? `?${params}` : ''}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = (await res.json().catch(() => ({}))) as BlueprintResponse;
      if (!res.ok || body.ok !== true) {
        setError(body.error?.message ?? `No se pudo cargar el Blueprint (HTTP ${res.status}).`);
      } else {
        setData(body);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar el Blueprint.');
    } finally {
      setLoading(false);
    }
  }, [sessionId, blueprintId]);

  useEffect(() => {
    void load();
  }, [load]);

  const blueprint = data?.blueprint;
  const gaps = data?.gaps;
  const canEdit = EDITABLE_ROLES.has(data?.role ?? '');
  const confirmedCount = gaps?.confirmed.length ?? 0;
  const pendingCount = gaps?.pendingReview.length ?? 0;
  const missingCount = gaps?.missing.length ?? BLUEPRINT_SECTIONS.length;

  const missingLabels = useMemo(
    () => (gaps?.missing ?? []).map((key) => getSectionDef(key).short),
    [gaps]
  );

  async function post(body: Record<string, unknown>, busyKey: string) {
    setBusy(busyKey);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/orchestration/blueprint', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          ...body,
          ...(sessionId ? { sessionId } : {}),
          ...(!sessionId && (blueprintId ?? data?.blueprint?.id)
            ? { blueprintId: blueprintId ?? data?.blueprint?.id }
            : {}),
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as BlueprintResponse & {
        imported?: string[];
        skipped?: string[];
        reason?: string;
        ideaTitle?: string;
      };
      if (!res.ok || payload.ok !== true) {
        setError(payload.error?.message ?? `No se pudo guardar (HTTP ${res.status}).`);
        return null;
      }
      if (payload.blueprint) {
        setData((current) => ({
          ...(current ?? { ok: true }),
          blueprint: payload.blueprint,
          gaps: payload.gaps ?? current?.gaps,
        }));
      }
      return payload;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar.');
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function saveSection() {
    if (!editing) return;
    const values = editing.values.split('\n').map((value) => value.trim()).filter(Boolean);
    const result = await post(
      {
        action: 'save',
        key: editing.key,
        values,
        status: editing.status,
        notes: editing.notes,
        sourceUrl: editing.sourceUrl,
      },
      `save:${editing.key}`
    );
    if (result) {
      setEditing(null);
      setNotice('Sección guardada.');
    }
  }

  async function confirmSection(section: BlueprintSection) {
    const result = await post(
      {
        action: 'save',
        key: section.key,
        values: section.values,
        status: 'confirmed',
        notes: section.notes ?? '',
        sourceUrl: section.sources.find((source) => source.url)?.url ?? '',
      },
      `confirm:${section.key}`
    );
    if (result) setNotice(`“${getSectionDef(section.key).short}” confirmada por el usuario.`);
  }

  async function markUnknown(section: BlueprintSection) {
    const result = await post({ action: 'mark_unknown', key: section.key }, `unknown:${section.key}`);
    if (result) {
      setEditing(null);
      setNotice(`“${getSectionDef(section.key).short}” marcada como desconocida.`);
    }
  }

  async function importFromFounder() {
    const result = await post({ action: 'import' }, 'import');
    if (!result) return;
    const imported = result.imported ?? [];
    const reason = result.reason;
    if (reason === 'no_founder_data') {
      setNotice('Este workspace no tiene un intake de Vibe Founding para importar.');
    } else if (reason === 'nothing_to_import') {
      setNotice('No hay secciones desconocidas que se puedan rellenar desde Vibe Founding.');
    } else {
      setNotice(
        `Importadas ${imported.length} sección(es) como hipótesis pendientes de revisión${
          result.ideaTitle ? ` desde “${result.ideaTitle}”` : ''
        }.`
      );
    }
  }

  async function renameBlueprint() {
    const name = nameDraft.trim();
    if (name.length < 2) return;
    const result = await post({ action: 'rename', name }, 'rename');
    if (result) {
      setRenaming(false);
      setNotice('Nombre actualizado.');
      onRenamed?.();
    }
  }

  function startEdit(section: BlueprintSection) {
    setEditing({
      key: section.key,
      values: section.values.join('\n'),
      status: section.status === 'unknown' ? 'hypothesis' : section.status,
      notes: section.notes ?? '',
      sourceUrl: section.sources.find((source) => source.url)?.url ?? '',
    });
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 pb-10">
      <header className="space-y-3">
        <p className="text-[10px] font-heading uppercase tracking-[0.18em] text-muted-foreground">Workspace</p>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            {renaming ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  autoFocus
                  value={nameDraft}
                  maxLength={80}
                  onChange={(event) => setNameDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void renameBlueprint();
                    if (event.key === 'Escape') setRenaming(false);
                  }}
                  className="min-w-[220px] rounded-lg border border-brand/40 bg-background/60 px-2.5 py-1.5 text-lg text-foreground outline-none focus:border-brand/60"
                  aria-label="Nombre del Blueprint"
                />
                <button
                  type="button"
                  disabled={busy === 'rename' || nameDraft.trim().length < 2}
                  onClick={() => void renameBlueprint()}
                  className="rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-xs text-brand disabled:opacity-40"
                >
                  {busy === 'rename' ? 'Guardando…' : 'Guardar'}
                </button>
                <button type="button" className="text-xs text-muted-foreground" onClick={() => setRenaming(false)}>Cancelar</button>
              </div>
            ) : (
              <h1 className="flex flex-wrap items-center gap-2 text-2xl tracking-tight md:text-3xl">
                <BookOpen className="h-6 w-6 text-brand" />
                {blueprint?.name && blueprint.name !== 'Blueprint' ? blueprint.name : 'Company Blueprint'}
                {blueprint?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(blueprint.name ?? 'Blueprint');
                      setRenaming(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-border/60 px-2 py-1 text-[10px] text-muted-foreground hover:text-foreground"
                    title="Renombrar Blueprint"
                  >
                    <Pencil className="h-3 w-3" /> Renombrar
                  </button>
                )}
              </h1>
            )}
            <p className="max-w-2xl text-sm text-muted-foreground">
              La memoria empresarial del workspace. Puedes tener varios Blueprints para distintos productos o puertas;
              cada sesión elige cuál usar. Cada dato conserva su estado y sus fuentes.
            </p>
            <p className="text-[11px] text-muted-foreground">
              {data?.organizationName ?? 'Workspace'} · v{blueprint?.version ?? 0} · actualizado {formatDate(blueprint?.updatedAt)}
            </p>
            <div className="max-w-2xl rounded-xl border border-brand/30 bg-brand/10 px-3 py-2 text-[11px] leading-relaxed text-brand/90">
              Este Blueprint es la memoria compartida del workspace. Puedes crear varios perfiles y elegir en cada sesión cuál usar; así no repites el contexto entre productos o puertas.
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <RefreshCw size={13} /> Actualizar
            </button>
            {canEdit ? (
              <button
                type="button"
                onClick={() => void importFromFounder()}
                disabled={busy === 'import'}
                className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <Sparkles size={13} /> {busy === 'import' ? 'Importando…' : 'Importar desde Vibe Founding'}
              </button>
            ) : null}
            <Link
              href="/agents/office"
              className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand hover:bg-brand/15"
            >
              Investigar con el orquestador
            </Link>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          <div className="rounded-xl border border-mint-line bg-mint-soft px-4 py-3">
            <p className="text-[10px] uppercase tracking-[0.14em] text-mint-text">Confirmado por el usuario</p>
            <p className="text-xl font-semibold text-foreground">{confirmedCount}/8</p>
          </div>
          <div className="rounded-xl border border-step-line bg-step-soft px-4 py-3">
            <p className="text-[10px] uppercase tracking-[0.14em] text-step-text">Pendiente de revisión</p>
            <p className="text-xl font-semibold text-foreground">{pendingCount}</p>
          </div>
          <div className="rounded-xl border border-neutral-line bg-neutral-soft px-4 py-3">
            <p className="text-[10px] uppercase tracking-[0.14em] text-neutral-text">Desconocido</p>
            <p className="text-xl font-semibold text-foreground">{missingCount}</p>
          </div>
        </div>

        <div className="rounded-xl border border-border/60 bg-surface/40 px-4 py-3 text-xs text-muted-foreground">
          <p>
            Para investigar, abre Office y dale al orquestador la URL de tu empresa. Guardará lo verificable como
            <span className="text-active-text"> investigado</span> o
            <span className="text-step-text"> hipótesis</span>; solo tú puedes confirmarlo.
          </p>
          <p className="mt-1">
            Si el orquestador no puede leer la web, asígnale la capacidad <span className="font-mono text-foreground/80">web-fetch</span> en
            Office → Team → Capacidades.
          </p>
          {missingLabels.length ? (
            <p className="mt-1">
              Falta explícitamente: <span className="text-foreground/80">{missingLabels.join(', ')}</span>.
            </p>
          ) : null}
        </div>

        {error ? (
          <p className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-text">{error}</p>
        ) : null}
        {notice ? (
          <p className="rounded-lg border border-mint-line bg-mint-soft px-3 py-2 text-xs text-mint-text">{notice}</p>
        ) : null}
      </header>

      {loading ? (
        <p className="text-sm text-muted-foreground">Cargando Blueprint…</p>
      ) : (
        <div className="grid gap-3">
          {BLUEPRINT_SECTIONS.map((def) => {
            const section = sectionFrom(blueprint, def.key);
            if (!section) return null;
            const isEditing = editing?.key === def.key;
            return (
              <section key={def.key} className="rounded-2xl border border-border/60 bg-surface/40 p-4 md:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-heading text-sm text-foreground">{def.label}</h2>
                      <span className={cn('rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide', STATUS_TONE[section.status])}>
                        {STATUS_LABELS[section.status]}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground">{def.description}</p>
                  </div>
                  {canEdit && !isEditing ? (
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => startEdit(section)}
                        className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        <Pencil size={11} /> Editar
                      </button>
                      {section.status !== 'confirmed' && section.values.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => void confirmSection(section)}
                          disabled={busy === `confirm:${section.key}`}
                          className="inline-flex items-center gap-1 rounded-full border border-mint-line bg-mint-soft px-2.5 py-1 text-[11px] text-mint-text disabled:opacity-50"
                        >
                          <CheckCircle2 size={11} /> Confirmar
                        </button>
                      ) : null}
                      {section.status !== 'unknown' ? (
                        <button
                          type="button"
                          onClick={() => void markUnknown(section)}
                          disabled={busy === `unknown:${section.key}`}
                          className="inline-flex items-center gap-1 rounded-full border border-border/70 px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                        >
                          <HelpCircle size={11} /> Desconocido
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                {isEditing ? (
                  <div className="mt-4 space-y-3">
                    <textarea
                      value={editing.values}
                      onChange={(event) => setEditing({ ...editing, values: event.target.value })}
                      rows={4}
                      disabled={editing.status === 'unknown'}
                      placeholder={def.placeholder}
                      className="w-full rounded-xl border border-border/70 bg-background/40 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50 disabled:opacity-50"
                    />
                    <p className="text-[10px] text-muted-foreground">Un valor por línea.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="space-y-1 text-[11px] text-muted-foreground">
                        Estado
                        <select
                          value={editing.status}
                          onChange={(event) => setEditing({ ...editing, status: event.target.value as KnowledgeStatus })}
                          className="w-full rounded-lg border border-border/70 bg-background/40 px-2 py-1.5 text-xs text-foreground"
                        >
                          <option value="confirmed">Confirmado por mí</option>
                          <option value="researched">Investigado</option>
                          <option value="hypothesis">Hipótesis</option>
                          <option value="unknown">Desconocido</option>
                        </select>
                      </label>
                      <label className="space-y-1 text-[11px] text-muted-foreground">
                        Fuente (URL opcional)
                        <input
                          value={editing.sourceUrl}
                          onChange={(event) => setEditing({ ...editing, sourceUrl: event.target.value })}
                          placeholder="https://…"
                          className="w-full rounded-lg border border-border/70 bg-background/40 px-2 py-1.5 text-xs text-foreground"
                        />
                      </label>
                    </div>
                    <textarea
                      value={editing.notes}
                      onChange={(event) => setEditing({ ...editing, notes: event.target.value })}
                      rows={2}
                      placeholder="Notas o aclaraciones (opcional)"
                      className="w-full rounded-xl border border-border/70 bg-background/40 px-3 py-2 text-xs text-foreground outline-none focus:border-brand/50"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => void saveSection()}
                        disabled={busy === `save:${def.key}`}
                        className="rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-xs text-brand disabled:opacity-50"
                      >
                        {busy === `save:${def.key}` ? 'Guardando…' : 'Guardar'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditing(null)}
                        className="rounded-full border border-border/70 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 space-y-3">
                    {section.values.length ? (
                      <ul className="space-y-1 text-sm text-foreground/90">
                        {section.values.map((value) => (
                          <li key={value} className="flex gap-2">
                            <span className="mt-2 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brand/50" />
                            <span>{value}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-muted-foreground">
                        Desconocido explícitamente. {def.key === 'website' ? 'Añade la URL o pídesela al orquestador.' : 'Añade información o investiga con el orquestador.'}
                      </p>
                    )}
                    {section.notes ? <p className="text-[11px] text-muted-foreground">{section.notes}</p> : null}
                    {section.sources.length ? (
                      <ul className="space-y-1">
                        {section.sources.map((source, index) => (
                          <SourceRow key={`${source.kind}-${source.label}-${index}`} source={source} />
                        ))}
                      </ul>
                    ) : null}
                    {section.status === 'confirmed' ? (
                      <p className="text-[10px] uppercase tracking-wide text-mint-text">El agente no sobrescribe esta sección</p>
                    ) : null}
                    <p className="text-[10px] text-muted-foreground">Actualizado {formatDate(section.updatedAt)}</p>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

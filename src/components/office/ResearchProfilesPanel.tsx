'use client';

/**
 * R3 — Perfiles de Research. Los ocho integrados vienen del pin del manifest;
 * los Custom son de la organización y cada guardado crea una versión nueva.
 *
 * Editor mínimo: no rediseña superficies existentes y reutiliza el patrón
 * GlassPanel del resto de Office.
 */
import { useCallback, useEffect, useState } from 'react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

type BuiltInProfile = { key: string; label: string };
type CustomProfile = {
  id?: string;
  profileId: string;
  version: number;
  label: string;
};

const EMPTY_FORM = {
  profileId: '',
  label: '',
  checks: '',
  questions: '',
  criteria: '',
  deliverables: '',
  restrictions: '',
  preferredSources: '',
};

function lines(value: string): string[] {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function checksFromText(value: string) {
  return lines(value).map((line) => {
    const separator = line.indexOf(':');
    if (separator < 0) return { key: line.trim(), description: line.trim() };
    return {
      key: line.slice(0, separator).trim(),
      description: line.slice(separator + 1).trim(),
    };
  });
}

export default function ResearchProfilesPanel() {
  const [builtIns, setBuiltIns] = useState<BuiltInProfile[]>([]);
  const [custom, setCustom] = useState<CustomProfile[]>([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/orchestration/research/profiles', {
        credentials: 'include',
        cache: 'no-store',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) {
        setError(body?.error?.message ?? 'No se pudieron leer los perfiles.');
        return;
      }
      setBuiltIns(Array.isArray(body.builtIns) ? body.builtIns : []);
      setCustom(Array.isArray(body.custom) ? body.custom : []);
      setError('');
    } catch {
      setError('No se pudieron leer los perfiles.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (busy) return;
    setBusy(true);
    setSaved('');
    setError('');
    try {
      const res = await fetch('/api/orchestration/research/profiles', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: form.profileId.trim(),
          label: form.label.trim(),
          checks: checksFromText(form.checks),
          questions: lines(form.questions),
          criteria: lines(form.criteria),
          deliverables: lines(form.deliverables),
          restrictions: lines(form.restrictions),
          preferredSources: lines(form.preferredSources),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) {
        setError(body?.error?.message ?? 'No se pudo guardar el perfil.');
        return;
      }
      setSaved(`Perfil ${body.profile?.profileId ?? ''} v${body.profile?.version ?? ''} guardado.`);
      setForm(EMPTY_FORM);
      await load();
    } catch {
      setError('No se pudo guardar el perfil.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <GlassPanel className="space-y-3 p-4">
      <div>
        <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
          Investigación
        </p>
        <h4 className={cn(avrilTypography.card, 'mt-0.5 text-sm')}>Perfiles de Research</h4>
        <p className="mt-1 text-[11px] text-muted-foreground">
          Ocho perfiles integrados y perfiles Custom versionados por organización. El agente usa el
          perfil del plan; una edición crea una versión nueva y no altera misiones en curso.
        </p>
      </div>

      <div className="flex flex-wrap gap-1">
        {builtIns.map((profile) => (
          <span
            key={profile.key}
            className="rounded-full border border-border/60 bg-background/40 px-2 py-0.5 text-[10px] text-muted-foreground"
          >
            {profile.label}
          </span>
        ))}
      </div>

      <div className="space-y-1">
        <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Custom de la organización</p>
        {loading ? (
          <p className="text-[11px] text-muted-foreground">Leyendo perfiles…</p>
        ) : custom.length ? (
          custom.map((profile) => (
            <p key={`${profile.profileId}:${profile.version}`} className="text-[11px] text-foreground">
              {profile.profileId} · {profile.label} · v{profile.version}
            </p>
          ))
        ) : (
          <p className="text-[11px] text-muted-foreground">Sin perfiles custom todavía.</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">ID del perfil</span>
          <input
            value={form.profileId}
            onChange={(event) => setForm((current) => ({ ...current, profileId: event.target.value }))}
            placeholder="growth-research"
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">Nombre</span>
          <input
            value={form.label}
            onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))}
            placeholder="Growth research"
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-xs text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground md:col-span-2">
          <span className="font-heading uppercase tracking-wide">Checks (una por línea: key: descripción)</span>
          <textarea
            value={form.checks}
            onChange={(event) => setForm((current) => ({ ...current, checks: event.target.value }))}
            placeholder="qualified_demand: Assess demonstrated demand from the target segment."
            rows={3}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 font-mono text-[11px] text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">Preguntas (una por línea)</span>
          <textarea
            value={form.questions}
            onChange={(event) => setForm((current) => ({ ...current, questions: event.target.value }))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">Criterios</span>
          <textarea
            value={form.criteria}
            onChange={(event) => setForm((current) => ({ ...current, criteria: event.target.value }))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">Entregables</span>
          <textarea
            value={form.deliverables}
            onChange={(event) => setForm((current) => ({ ...current, deliverables: event.target.value }))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground">
          <span className="font-heading uppercase tracking-wide">Restricciones</span>
          <textarea
            value={form.restrictions}
            onChange={(event) => setForm((current) => ({ ...current, restrictions: event.target.value }))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
        <label className="block text-[10px] text-muted-foreground md:col-span-2">
          <span className="font-heading uppercase tracking-wide">Fuentes preferidas (opcional)</span>
          <textarea
            value={form.preferredSources}
            onChange={(event) => setForm((current) => ({ ...current, preferredSources: event.target.value }))}
            rows={2}
            className="mt-1 w-full rounded-lg border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground"
          />
        </label>
      </div>

      {error ? <p className="text-[11px] text-rose-300">{error}</p> : null}
      {saved ? <p className="text-[11px] text-emerald-300">{saved}</p> : null}

      <button
        type="button"
        onClick={() => void save()}
        disabled={busy || !form.profileId.trim() || !form.label.trim()}
        className="inline-flex h-8 items-center justify-center rounded-full border border-brand/40 bg-brand/15 px-3 font-heading text-[11px] text-foreground disabled:opacity-50"
      >
        {busy ? 'Guardando…' : 'Guardar nueva versión'}
      </button>
    </GlassPanel>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Copy, Plus } from 'lucide-react';
import BlueprintWorkspace from '@/src/components/blueprint/BlueprintWorkspace';
import { cn } from '@/lib/utils';

type Profile = { id: string; name: string; version: number; updatedAt: string; isDefault: boolean };

export function BlueprintHomePanel({ organizationId }: { organizationId: string | null }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [copyCurrent, setCopyCurrent] = useState(true);

  const load = useCallback(async () => {
    if (!organizationId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/orchestration/blueprint', { cache: 'no-store', credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok !== true) throw new Error(data?.error?.message ?? 'No se pudieron cargar los Blueprints.');
      const rows: Profile[] = Array.isArray(data.blueprints) ? data.blueprints : [];
      setProfiles(rows);
      setSelectedId((current) => {
        if (current && rows.some((row) => row.id === current)) return current;
        return data.activeBlueprintId ?? rows[0]?.id ?? null;
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron cargar los Blueprints.');
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    const clean = name.trim();
    if (clean.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/orchestration/blueprint', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name: clean,
          ...(copyCurrent && selectedId ? { copyFromId: selectedId } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok !== true) throw new Error(data?.error?.message ?? 'No se pudo crear el Blueprint.');
      setCreating(false);
      setName('');
      await load();
      if (data.blueprint?.id) setSelectedId(data.blueprint.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo crear el Blueprint.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-3 self-start rounded-2xl border border-border/60 bg-surface/40 p-3 lg:sticky lg:top-4">
        <div>
          <p className="font-heading text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Blueprints</p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            Varios perfiles para el mismo workspace: producto, puerta o mercado.
          </p>
        </div>

        <div className="space-y-1">
          {loading && <p className="px-2 py-2 text-[11px] text-muted-foreground">Cargando…</p>}
          {!loading && profiles.length === 0 && (
            <p className="rounded-lg border border-dashed border-border/60 px-2.5 py-2 text-[11px] text-muted-foreground">
              Aún no hay un Blueprint. Crea el primero.
            </p>
          )}
          {profiles.map((profile) => {
            const active = profile.id === selectedId;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => setSelectedId(profile.id)}
                className={cn(
                  'flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors',
                  active
                    ? 'border-brand/40 bg-brand/10 text-foreground'
                    : 'border-border/50 bg-background/20 text-muted-foreground hover:border-brand/30 hover:text-foreground'
                )}
              >
                <BookOpen className={cn('mt-0.5 h-3.5 w-3.5 shrink-0', active ? 'text-brand' : 'text-muted-foreground')} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[11px] font-medium">{profile.name}</span>
                  <span className="block text-[9px] uppercase tracking-wide text-muted-foreground">
                    v{profile.version}{profile.isDefault ? ' · default' : ''}
                  </span>
                </span>
              </button>
            );
          })}
        </div>

        {creating ? (
          <div className="space-y-2 rounded-lg border border-brand/30 bg-brand/5 p-2.5">
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ej. Academia · psicólogos"
              maxLength={80}
              className="w-full rounded-md border border-border/60 bg-background/60 px-2 py-1.5 text-[11px] text-foreground outline-none focus:border-brand/50"
              onKeyDown={(event) => {
                if (event.key === 'Enter') void create();
                if (event.key === 'Escape') setCreating(false);
              }}
            />
            <label className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <input type="checkbox" checked={copyCurrent} onChange={(event) => setCopyCurrent(event.target.checked)} />
              Copiar el Blueprint actual
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" className="text-[10px] text-muted-foreground" onClick={() => setCreating(false)}>Cancelar</button>
              <button
                type="button"
                disabled={busy || name.trim().length < 2}
                onClick={() => void create()}
                className="rounded-full border border-brand/40 bg-brand/15 px-2.5 py-1 text-[10px] text-brand disabled:opacity-40"
              >
                {busy ? 'Creando…' : 'Crear'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-brand/35 bg-brand/10 px-2.5 py-2 text-[11px] text-brand hover:bg-brand/15"
          >
            <Plus className="h-3.5 w-3.5" /> Añadir blueprint
          </button>
        )}

        <p className="flex items-start gap-1 text-[9px] leading-relaxed text-muted-foreground/70">
          <Copy className="mt-0.5 h-2.5 w-2.5 shrink-0" /> Puedes crear uno vacío o copiar el actual para no repetir el proceso.
        </p>
        {error && <p className="rounded-lg border border-rose-400/30 bg-rose-400/10 px-2 py-1.5 text-[10px] text-rose-200">{error}</p>}
      </aside>

      <div className="min-w-0">
        {selectedId ? (
          <BlueprintWorkspace blueprintId={selectedId} onRenamed={() => void load()} />
        ) : (
          <div className="rounded-2xl border border-border/60 bg-surface/40 p-5">
            <p className="text-sm text-foreground">Este workspace todavía no tiene Blueprint.</p>
            <p className="mt-1 text-xs text-muted-foreground">Crea el primero para empezar a compartir contexto entre sesiones.</p>
            <button type="button" onClick={() => setCreating(true)} className="mt-3 rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 text-xs text-brand">
              Añadir blueprint
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

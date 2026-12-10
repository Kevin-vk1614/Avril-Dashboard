'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

type Mission = {
  _id: string;
  title: string;
  objective: string;
  status: string;
  authorizedBudgetTokens: number;
  consumedTokens: number;
  reservedTokens: number;
  availableTokens: number;
  successCriteria: string[];
  restrictions: string[];
  parentAgentKey: string;
  lastCheckpointId: string | null;
  updatedAt: string;
};

const TONE: Record<string, string> = {
  active: 'border-active-line bg-active-soft text-active-text',
  paused: 'border-approval-line bg-approval-soft text-approval-text',
  exhausted: 'border-danger-line bg-danger-soft text-danger-text',
  completed: 'border-success-line bg-success-soft text-success-text',
  cancelled: 'border-neutral-line bg-neutral-soft text-neutral-text',
};

export default function AgentMissionsPanel({ sessionId }: { sessionId: string }) {
  const [missions, setMissions] = useState<Mission[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    title: '',
    objective: '',
    criteria: '',
    authorizations: '',
    restrictions: '',
    budget: '80000',
  });

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/orchestration/missions?sessionId=${encodeURIComponent(sessionId)}`, {
        cache: 'no-store',
        credentials: 'include',
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) throw new Error(body?.error ?? 'No se pudieron leer las misiones.');
      setMissions(Array.isArray(body.missions) ? body.missions : []);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error leyendo misiones.');
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 4_000);
    return () => clearInterval(timer);
  }, [load]);

  const createMission = async () => {
    setCreating(true);
    setError(null);
    try {
      const lines = (value: string) =>
        value
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean);
      const criteria = lines(form.criteria);
      const authorizations = lines(form.authorizations);
      const restrictions = lines(form.restrictions);
      const budget = Number(form.budget);
      if (!form.objective.trim()) throw new Error('El objetivo es obligatorio.');
      if (!Number.isFinite(budget) || budget < 4_000) throw new Error('El presupuesto debe ser ≥ 4.000 tokens.');
      const res = await fetch('/api/orchestration/missions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          action: 'create',
          sessionId,
          title: form.title.trim() || form.objective.trim().slice(0, 100),
          objective: form.objective.trim(),
          successCriteria: criteria,
          authorizations,
          restrictions,
          authorizedBudgetTokens: Math.trunc(budget),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) {
        throw new Error(body?.error?.message ?? body?.error ?? 'No se pudo crear la misión.');
      }
      setForm({ title: '', objective: '', criteria: '', authorizations: '', restrictions: '', budget: '80000' });
      setShowCreate(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo crear la misión.');
    } finally {
      setCreating(false);
    }
  };

  const act = async (missionId: string, action: 'pause' | 'resume' | 'increase' | 'cancel') => {
    setBusy(true);
    try {
      let additionalBudgetTokens: number | undefined;
      if (action === 'increase') {
        const raw = window.prompt('Tokens adicionales para autorizar:');
        if (!raw) return;
        additionalBudgetTokens = Number(raw);
        if (!Number.isFinite(additionalBudgetTokens) || additionalBudgetTokens <= 0) return;
      }
      const res = await fetch('/api/orchestration/missions', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action, missionId, ...(additionalBudgetTokens ? { additionalBudgetTokens } : {}) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || body?.ok !== true) throw new Error(body?.error ?? 'Acción fallida.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Acción fallida.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-2 rounded-lg border border-border/60 bg-background/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-xs font-heading uppercase tracking-[0.12em] text-muted-foreground">Misiones</p>
          <p className="text-[10px] text-muted-foreground">Presupuesto autorizado, consumido, reservado y disponible.</p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((value) => !value)}
          className="rounded border border-border px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground"
        >
          {showCreate ? 'Cerrar' : 'Nueva misión'}
        </button>
      </div>
      {showCreate ? (
        <div className="space-y-1.5 rounded border border-border/50 bg-background/30 p-2">
          <input
            value={form.title}
            onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
            placeholder="Título (opcional)"
            className="w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
          />
          <textarea
            value={form.objective}
            onChange={(event) => setForm((current) => ({ ...current, objective: event.target.value }))}
            placeholder="Objetivo verificable"
            rows={2}
            className="w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
          />
          <textarea
            value={form.criteria}
            onChange={(event) => setForm((current) => ({ ...current, criteria: event.target.value }))}
            placeholder="Criterios de éxito (uno por línea)"
            rows={2}
            className="w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
          />
          <textarea
            value={form.authorizations}
            onChange={(event) => setForm((current) => ({ ...current, authorizations: event.target.value }))}
            placeholder="Autorizaciones (una por línea): leer fuentes públicas, escribir en la colección…"
            rows={2}
            className="w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
          />
          <textarea
            value={form.restrictions}
            onChange={(event) => setForm((current) => ({ ...current, restrictions: event.target.value }))}
            placeholder="Restricciones (una por línea): no contactar, no publicar…"
            rows={2}
            className="w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
          />
          <label className="block text-[9px] text-muted-foreground">
            Tope de tokens
            <input
              type="number"
              min={4_000}
              max={4_000_000}
              step={1_000}
              value={form.budget}
              onChange={(event) => setForm((current) => ({ ...current, budget: event.target.value }))}
              className="mt-0.5 w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[10px] text-foreground"
            />
          </label>
          <button
            type="button"
            disabled={creating}
            onClick={() => void createMission()}
            className="rounded border border-brand/40 bg-brand/15 px-2 py-1 text-[10px] text-brand disabled:opacity-50"
          >
            {creating ? 'Creando…' : 'Crear misión autorizada'}
          </button>
          <p className="text-[9px] text-muted-foreground">Requiere rol admin/owner; el modelo no puede crear ni ampliar este presupuesto.</p>
        </div>
      ) : null}
      {error ? <p className="text-[11px] text-danger-text">{error}</p> : null}
      {!error && missions.length === 0 ? <p className="text-[11px] text-muted-foreground">Sin misiones en esta sesión.</p> : null}
      <div className="space-y-2">
        {missions.map((mission) => (
          <article key={mission._id} className="rounded border border-border/50 bg-background/30 p-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <p className="text-[11px] font-medium text-foreground">{mission.title}</p>
              <span className={cn('rounded-full border px-2 py-0.5 text-[9px] uppercase tracking-wide', TONE[mission.status] ?? TONE.active)}>
                {mission.status}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-[10px] text-muted-foreground">{mission.objective}</p>
            <div className="mt-2 grid grid-cols-2 gap-1 text-[9px] text-muted-foreground sm:grid-cols-4">
              <span>Autorizado<br /><b className="text-foreground">{mission.authorizedBudgetTokens.toLocaleString()}</b></span>
              <span>Consumido<br /><b className="text-foreground">{mission.consumedTokens.toLocaleString()}</b></span>
              <span>Reservado<br /><b className="text-foreground">{mission.reservedTokens.toLocaleString()}</b></span>
              <span>Disponible<br /><b className="text-foreground">{mission.availableTokens.toLocaleString()}</b></span>
            </div>
            <p className="mt-1 text-[9px] text-muted-foreground">
              @{mission.parentAgentKey}
              {mission.lastCheckpointId ? ` · checkpoint ${mission.lastCheckpointId.slice(0, 10)}…` : ''}
            </p>
            {mission.restrictions.length ? (
              <p className="mt-1 text-[9px] text-muted-foreground">Restricciones: {mission.restrictions.slice(0, 3).join(' · ')}</p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-1">
              {mission.status === 'active' ? (
                <button type="button" disabled={busy} onClick={() => void act(mission._id, 'pause')} className="rounded border border-border px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground disabled:opacity-50">Pausar</button>
              ) : null}
              {mission.status === 'paused' || mission.status === 'exhausted' ? (
                <button type="button" disabled={busy} onClick={() => void act(mission._id, 'resume')} className="rounded border border-border px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground disabled:opacity-50">Reanudar</button>
              ) : null}
              {mission.status !== 'cancelled' && mission.status !== 'completed' ? (
                <button type="button" disabled={busy} onClick={() => void act(mission._id, 'increase')} className="rounded border border-border px-2 py-0.5 text-[9px] text-muted-foreground hover:text-foreground disabled:opacity-50">Ampliar</button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

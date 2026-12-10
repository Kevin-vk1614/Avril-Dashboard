'use client';

/**
 * Estado "sin espacio de trabajo" de Home (Flujo 02).
 *
 * No es un error: la wallet autenticada todavía no tiene workspace activo.
 * Ofrece las tres salidas reales: activar uno existente, crear uno nuevo o
 * unirse con una invitación. Reutiliza las APIs de organizaciones.
 */

import { useState } from 'react';
import { Building2, LogIn, Plus } from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import type { HomeCopy } from '@/lib/home-copy';
import { cn } from '@/lib/utils';

type Workspace = { organizationId: string; name: string; role: string };

function extractToken(input: string): string {
  const value = input.trim();
  if (!value) return '';
  const match = value.match(/\/join\/([^/?#\s]+)/);
  if (match) return match[1];
  return value;
}

export function WorkspaceWelcome({ t, workspaces }: { t: HomeCopy; workspaces: Workspace[] }) {
  const o = t.welcome;
  const [name, setName] = useState('');
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState<'create' | 'join' | string | null>(null);
  const [error, setError] = useState('');

  async function createWorkspace() {
    const value = name.trim();
    if (value.length < 2) {
      setError(o.needName);
      return;
    }
    setBusy('create');
    setError('');
    try {
      const res = await fetch('/api/organizations', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: value }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.ok) throw new Error(body?.error?.message ?? o.createError);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : o.createError);
      setBusy(null);
    }
  }

  async function joinWorkspace() {
    const token = extractToken(invite);
    if (!token) {
      setError(o.needToken);
      return;
    }
    setBusy('join');
    setError('');
    try {
      const res = await fetch('/api/organizations/invites/accept', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body?.ok) throw new Error(body?.error?.message ?? o.joinError);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : o.joinError);
      setBusy(null);
    }
  }

  async function activate(organizationId: string) {
    setBusy(organizationId);
    setError('');
    try {
      const res = await fetch('/api/organizations/switch', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ organizationId }),
      });
      if (!res.ok) throw new Error(o.createError);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : o.createError);
      setBusy(null);
    }
  }

  return (
    <section className="space-y-5">
      <header className="space-y-2">
        <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-brand">{t.workspaceTitle}</p>
        <h2 className={cn(avrilTypography.section, 'text-2xl text-foreground')}>{o.title}</h2>
        <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{o.subtitle}</p>
      </header>

      {error && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">{error}</p>
      )}

      {workspaces.length > 0 && (
        <GlassPanel className="space-y-3 p-5">
          <h3 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{o.existingTitle}</h3>
          <ul className="space-y-2">
            {workspaces.map((workspace) => (
              <li key={workspace.organizationId}>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void activate(workspace.organizationId)}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-border/70 bg-surface/60 px-3 py-2 text-left text-sm text-foreground hover:border-brand/40 hover:bg-brand/10 disabled:opacity-50"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Building2 size={15} className="text-brand" aria-hidden />
                    <span className="truncate">{workspace.name}</span>
                  </span>
                  <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {busy === workspace.organizationId ? '…' : o.activate}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <GlassPanel className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2">
            <Plus size={16} className="text-brand" aria-hidden />
            <h3 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{o.createTitle}</h3>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{o.createBody}</p>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={o.namePlaceholder}
            className="rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50"
          />
          <MarketingBrandButton
            label={busy === 'create' ? '…' : o.createCta}
            onClick={() => void createWorkspace()}
            disabled={busy !== null}
            motion="calm"
          />
        </GlassPanel>

        <GlassPanel className="flex flex-col gap-3 p-5">
          <div className="flex items-center gap-2">
            <LogIn size={16} className="text-brand" aria-hidden />
            <h3 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{o.joinTitle}</h3>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{o.joinBody}</p>
          <input
            value={invite}
            onChange={(event) => setInvite(event.target.value)}
            placeholder={o.joinPlaceholder}
            className="rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50"
          />
          <MarketingBrandButton
            label={busy === 'join' ? '…' : o.joinCta}
            onClick={() => void joinWorkspace()}
            disabled={busy !== null}
            motion="calm"
          />
        </GlassPanel>
      </div>
    </section>
  );
}

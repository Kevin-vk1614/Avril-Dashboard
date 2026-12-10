'use client';

/**
 * Selector de organización (F4): lista las organizaciones de la wallet, permite
 * crear una nueva, cambiar la activa y generar links de invitación.
 *
 * La organización activa vive en la cookie de sesión; al cambiarla se recarga
 * para que todas las consultas usen el nuevo ámbito.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Building2, Check, ChevronDown, Copy, Plus, UserPlus } from 'lucide-react';
import { cn } from '@/lib/utils';

type Org = { organizationId: string; name: string; slug: string; role: string };

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  operator: 'Operator',
  viewer: 'Viewer',
};

export default function WorkspaceSwitcher() {
  const [open, setOpen] = useState(false);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/organizations', { cache: 'no-store', credentials: 'include' });
    const body = await res.json().catch(() => ({}));
    if (body?.ok) {
      setError(null);
      setOrgs(body.organizations ?? []);
      setActiveId(body.activeOrganizationId ?? null);
      setRole(body.role ?? null);
    } else {
      setError(body?.error?.message ?? 'No se pudieron cargar tus espacios de trabajo.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Al abrir el menú o volver a la pestaña, refresca: la sesión pudo cambiar
  // (login, invitación aceptada, cambio de organización en otra pestaña).
  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const active = orgs.find((org) => org.organizationId === activeId) ?? orgs[0] ?? null;
  const canAdmin = role === 'owner' || role === 'admin';

  async function switchTo(organizationId: string) {
    if (organizationId === activeId) return;
    setBusy(true);
    const res = await fetch('/api/organizations/switch', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ organizationId }),
    });
    setBusy(false);
    if (res.ok) window.location.reload();
    else setError('No se pudo cambiar de espacio de trabajo.');
  }

  async function createOrg() {
    const name = newName.trim();
    if (name.length < 2) return;
    setBusy(true);
    const res = await fetch('/api/organizations', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    setBusy(false);
    if (res.ok) window.location.reload();
    else setError('No se pudo crear el espacio de trabajo.');
  }

  async function invite() {
    setBusy(true);
    setInviteLink(null);
    const res = await fetch('/api/organizations/invites', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ role: 'operator' }),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (res.ok && body?.path) {
      setInviteLink(`${window.location.origin}${body.path}`);
    } else {
      setError(body?.error?.message ?? 'No se pudo crear la invitación.');
    }
  }

  if (loading) {
    return <span className="hidden text-[11px] text-muted-foreground sm:inline">Cargando espacio…</span>;
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-white/10 hover:text-white"
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <Building2 className="h-3.5 w-3.5" aria-hidden />
        <span className="max-w-[120px] truncate">{active?.name ?? 'Sin espacio de trabajo'}</span>
        {role && (
          <span className="hidden shrink-0 rounded-full border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground sm:inline">
            {ROLE_LABEL[role] ?? role}
          </span>
        )}
        <ChevronDown className="h-3 w-3" aria-hidden />
      </button>

      {open && (
        <div className="absolute left-0 z-[70] mt-2 w-[min(20rem,calc(100vw-1.5rem))] rounded-xl border border-white/10 bg-[#0b0f14] p-3 shadow-xl">
          {error && <p className="mb-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">{error}</p>}

          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Tus espacios de trabajo</p>
            {role && <span className="text-[10px] text-muted-foreground">{ROLE_LABEL[role] ?? role}</span>}
          </div>

          {orgs.length > 0 && !activeId && (
            <p className="mb-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200">
              Elige un espacio de trabajo para activarlo y ver sus sesiones.
            </p>
          )}

          <div className="max-h-56 space-y-1 overflow-auto">
            {orgs.length === 0 && <p className="text-xs text-muted-foreground">Aún no perteneces a ninguna.</p>}
            {orgs.map((org) => (
              <button
                key={org.organizationId}
                type="button"
                disabled={busy}
                onClick={() => void switchTo(org.organizationId)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs',
                  org.organizationId === activeId
                    ? 'border-brand/40 bg-brand/10 text-foreground'
                    : 'border-transparent text-muted-foreground hover:bg-white/5 hover:text-foreground',
                )}
              >
                <span className="truncate">{org.name}</span>
                <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                  {ROLE_LABEL[org.role] ?? org.role}
                  {org.organizationId === activeId && <Check className="h-3 w-3" aria-hidden />}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-3 space-y-2 border-t border-white/10 pt-2">
            {creating ? (
              <div className="flex gap-1">
                <input
                  value={newName}
                  onChange={(event) => setNewName(event.target.value)}
                  placeholder="Nombre del espacio de trabajo"
                  className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs text-foreground"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void createOrg()}
                  className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300"
                >
                  Crear
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-white/5 hover:text-foreground"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden /> Crear espacio de trabajo
              </button>
            )}

            {canAdmin && active && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void invite()}
                className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] text-muted-foreground hover:bg-white/5 hover:text-foreground"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden /> Invitar colega (operator)
              </button>
            )}

            {inviteLink && (
              <div className="rounded-lg border border-white/10 bg-black/30 p-2">
                <p className="mb-1 text-[10px] text-muted-foreground">Link de invitación (7 días):</p>
                <div className="flex items-center gap-1">
                  <input readOnly value={inviteLink} className="min-w-0 flex-1 bg-transparent text-[10px] text-foreground" />
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(inviteLink)}
                    className="rounded-md border border-white/10 p-1 text-muted-foreground hover:text-foreground"
                    aria-label="Copiar link"
                  >
                    <Copy className="h-3 w-3" aria-hidden />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

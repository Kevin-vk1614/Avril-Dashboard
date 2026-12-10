'use client';

import { useEffect, useState } from 'react';

export type ActiveWorkspaceState = {
  loading: boolean;
  activeOrganizationId: string | null;
  organizationCount: number;
};

const EMPTY: ActiveWorkspaceState = {
  loading: true,
  activeOrganizationId: null,
  organizationCount: 0,
};

/**
 * La pregunta "¿hay un workspace activo?" la necesitan el Topbar, el Sidebar y
 * los enlaces directos a Datos. Se resuelve una sola vez por carga de página y
 * se comparte entre consumidores para no repetir `/api/organizations`.
 *
 * `null` en `activeOrganizationId` significa que la wallet puede tener
 * workspaces, pero ninguno está activo. En ese caso la UI de workspace se
 * oculta y se conserva la creación/unión por invitación en Home.
 */
let cached: ActiveWorkspaceState | null = null;
let inflight: Promise<ActiveWorkspaceState> | null = null;
const listeners = new Set<(state: ActiveWorkspaceState) => void>();

function emit(next: ActiveWorkspaceState) {
  cached = next;
  for (const listener of listeners) listener(next);
}

export async function loadActiveWorkspace(): Promise<ActiveWorkspaceState> {
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const res = await fetch('/api/organizations', { cache: 'no-store', credentials: 'include' });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        activeOrganizationId?: string | null;
        organizations?: unknown[];
      };
      const next: ActiveWorkspaceState = {
        loading: false,
        activeOrganizationId: res.ok && body?.ok ? body.activeOrganizationId ?? null : null,
        organizationCount: Array.isArray(body?.organizations) ? body.organizations.length : 0,
      };
      emit(next);
      return next;
    } catch {
      const next: ActiveWorkspaceState = {
        loading: false,
        activeOrganizationId: null,
        organizationCount: 0,
      };
      emit(next);
      return next;
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export function useActiveWorkspace(): ActiveWorkspaceState {
  const [state, setState] = useState<ActiveWorkspaceState>(cached ?? EMPTY);

  useEffect(() => {
    let mounted = true;
    const listener = (next: ActiveWorkspaceState) => {
      if (mounted) setState(next);
    };

    listeners.add(listener);
    if (cached) setState(cached);
    void loadActiveWorkspace();

    return () => {
      mounted = false;
      listeners.delete(listener);
    };
  }, []);

  return state;
}

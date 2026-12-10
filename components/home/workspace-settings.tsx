'use client';

import {
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ElementType,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Building2,
  Copy,
  Database,
  History,
  Layers,
  Plug,
  RefreshCw,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import { cn } from '@/lib/utils';

type OrgRole = 'owner' | 'admin' | 'operator' | 'viewer';

type Organization = {
  organizationId: string;
  name: string;
  slug: string;
  role: OrgRole;
  createdAt?: string;
};

type Member = {
  userId: string;
  role: OrgRole;
  walletAddress: string | null;
  email: string | null;
};

type SessionRow = {
  _id: string;
  companyName?: string;
  chatTitle?: string;
  status: string;
  updatedAt?: string;
  createdAt?: string;
  agentCount?: number;
  deletingAt?: string;
};

type ActiveWorkActivity = {
  activityId: string;
  title: string;
  activity: string;
  harnessType: string;
  sessionId: string | null;
  status: string;
  claimedBy: string | null;
  createdAt: string;
};

type ActiveWorkDelegation = {
  delegationId: string;
  sessionId: string;
  childAgentKey: string;
  objective: string;
  status: string;
  cancelRequestedAt: string | null;
  createdAt: string;
};

type ActiveWork = {
  activities: ActiveWorkActivity[];
  delegations: ActiveWorkDelegation[];
};

type PendingDeletion = {
  kind: 'sessions' | 'workspace';
  sessionIds: string[];
  active: ActiveWork;
  confirmText: string;
};

type BlueprintProfile = {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
  isDefault: boolean;
};

type Collection = {
  key: string;
  name: string;
  recordCount: number;
  agentAccess?: string;
};

type OrganizationsResponse = {
  ok?: boolean;
  role?: OrgRole | null;
  organizations?: Organization[];
  activeOrganizationId?: string | null;
};

type MembersResponse = { ok?: boolean; members?: Member[] };
type SessionsResponse = { ok?: boolean; sessions?: SessionRow[] };
type BlueprintsResponse = {
  ok?: boolean;
  blueprint?: { id?: string; name?: string; isDefault?: boolean } | null;
  blueprints?: BlueprintProfile[];
  activeBlueprintId?: string | null;
};
type CollectionsResponse = { ok?: boolean; collections?: Collection[] };

const ROLE_LABEL: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  operator: 'Operator',
  viewer: 'Viewer',
};

const SESSION_DELETE_CONFIRM = 'ELIMINAR';
const EMPTY_ACTIVE: ActiveWork = { activities: [], delegations: [] };
const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    cache: 'no-store',
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(DASHBOARD_TOKEN ? { 'x-dashboard-token': DASHBOARD_TOKEN } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: { message?: string } } & T;
  if (!res.ok || body.ok === false) {
    throw new Error(body.error?.message ?? `No se pudo completar la operación (HTTP ${res.status}).`);
  }
  return body;
}

function formatDate(value: string | null | undefined) {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

function shortWallet(value: string | null | undefined) {
  if (!value) return '—';
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

function sessionLabel(session: SessionRow) {
  return session.companyName?.trim() || session.chatTitle?.trim() || 'Sesión sin nombre';
}

function roleTone(role: OrgRole) {
  if (role === 'owner') return 'border-mint-line bg-mint-soft text-mint-text';
  if (role === 'admin') return 'border-active-line bg-active-soft text-active-text';
  if (role === 'operator') return 'border-step-line bg-step-soft text-step-text';
  return 'border-neutral-line bg-neutral-soft text-neutral-text';
}

function Badge({ children, tone }: { children: ReactNode; tone?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] uppercase tracking-wide',
        tone ?? 'border-border/60 bg-surface/60 text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}

function Section({
  title,
  description,
  icon: Icon,
  children,
  danger,
}: {
  title: string;
  description?: string;
  icon: ElementType;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <GlassPanel className={cn('space-y-3 p-4 md:p-5', danger && 'border-danger/40')}>
      <div className="flex items-start gap-2.5">
        <span
          className={cn(
            'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
            danger ? 'border-danger/40 bg-danger/10 text-danger' : 'border-brand/30 bg-brand/10 text-brand',
          )}
        >
          {createElement(Icon, { size: 14 })}
        </span>
        <div className="min-w-0">
          <h3 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{title}</h3>
          {description ? (
            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
      </div>
      {children}
    </GlassPanel>
  );
}

function RoadmapCard({
  title,
  body,
  icon: Icon,
}: {
  title: string;
  body: string;
  icon: ElementType;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-surface/30 px-3 py-2.5">
      <div className="flex items-center gap-2">
        {createElement(Icon, { size: 13, className: 'text-muted-foreground' })}
        <p className="text-[11px] font-medium text-foreground">{title}</p>
        <span className="ml-auto rounded-full border border-border/60 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-muted-foreground">
          Próximamente
        </span>
      </div>
      <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{body}</p>
    </div>
  );
}

function activeWorkCount(work: ActiveWork | null | undefined) {
  return (work?.activities.length ?? 0) + (work?.delegations.length ?? 0);
}

function mergeActiveWork(items: Array<ActiveWork | null | undefined>): ActiveWork {
  const activities = new Map<string, ActiveWorkActivity>();
  const delegations = new Map<string, ActiveWorkDelegation>();
  for (const item of items) {
    if (!item) continue;
    for (const activity of item.activities) activities.set(activity.activityId, activity);
    for (const delegation of item.delegations) delegations.set(delegation.delegationId, delegation);
  }
  return { activities: [...activities.values()], delegations: [...delegations.values()] };
}

function sessionNameFor(id: string | null | undefined, sessions: SessionRow[]) {
  if (!id) return 'workspace';
  const row = sessions.find((session) => session._id === id);
  return row ? sessionLabel(row) : `${id.slice(0, 12)}…`;
}

function ActiveWorkList({
  work,
  sessions,
  loading,
}: {
  work: ActiveWork | null;
  sessions: SessionRow[];
  loading?: boolean;
}) {
  if (loading) {
    return <p className="text-[10px] text-muted-foreground">Consultando actividades y delegaciones activas…</p>;
  }
  if (!work) return null;
  if (!work.activities.length && !work.delegations.length) {
    return <p className="text-[10px] text-muted-foreground">No hay actividades ni delegaciones activas.</p>;
  }
  return (
    <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-step-line bg-step-soft/40 p-2">
      {work.activities.map((activity) => (
        <div key={`a-${activity.activityId}`} className="rounded-md bg-black/20 px-2 py-1">
          <p className="truncate text-[10px] font-medium text-foreground">
            Actividad · {activity.title || activity.activity}
          </p>
          <p className="truncate text-[9px] text-muted-foreground">
            {sessionNameFor(activity.sessionId, sessions)} · {activity.harnessType} · {activity.status}
          </p>
        </div>
      ))}
      {work.delegations.map((delegation) => (
        <div key={`d-${delegation.delegationId}`} className="rounded-md bg-black/20 px-2 py-1">
          <p className="truncate text-[10px] font-medium text-foreground">
            Delegación · @{delegation.childAgentKey}
          </p>
          <p className="truncate text-[9px] text-muted-foreground">
            {sessionNameFor(delegation.sessionId, sessions)} · {delegation.status}
            {delegation.cancelRequestedAt ? ' · deteniéndose' : ''} · {delegation.objective.slice(0, 90)}
          </p>
        </div>
      ))}
    </div>
  );
}

function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  requireText,
  hint,
  busy,
  error,
  details,
  confirmDisabled,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  requireText: string;
  hint: string;
  busy: boolean;
  error: string;
  details?: ReactNode;
  confirmDisabled?: boolean;
  onCancel: () => void;
  onConfirm: (text: string) => void;
}) {
  const [text, setText] = useState('');

  useEffect(() => {
    if (open) setText('');
  }, [open]);

  if (!open) return null;

  const normalized = text.trim();
  const matches =
    requireText === SESSION_DELETE_CONFIRM
      ? normalized.toUpperCase() === SESSION_DELETE_CONFIRM
      : normalized === requireText;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-2xl border border-danger/40 bg-[var(--avril-surface,#0b0d10)] p-5 shadow-2xl">
        <div className="flex items-start gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-danger/40 bg-danger/10 text-danger">
            <AlertTriangle size={16} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </div>

        {details ? <div className="mt-3">{details}</div> : null}

        <label className="mt-4 block space-y-1.5">
          <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
            Confirmación
          </span>
          <input
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={requireText === SESSION_DELETE_CONFIRM ? SESSION_DELETE_CONFIRM : requireText}
            className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-danger/60"
            disabled={busy}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && matches && !busy && !confirmDisabled) onConfirm(text);
            }}
          />
          <span className="text-[10px] text-muted-foreground">{hint}</span>
        </label>

        {error ? (
          <p className="mt-2 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-[11px] text-danger">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-full border border-border/70 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(text)}
            disabled={!matches || busy || confirmDisabled}
            className="inline-flex items-center gap-1.5 rounded-full border border-danger bg-danger px-3 py-1.5 text-[11px] font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 size={12} />
            {busy ? 'Borrando…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function WorkspaceSettings({
  organizationId,
  onSessionsChanged,
  onOpenBlueprint,
  onOpenData,
  onOpenOffice,
}: {
  organizationId: string;
  onSessionsChanged?: () => void;
  onOpenBlueprint?: () => void;
  onOpenData?: () => void;
  onOpenOffice?: () => void;
}) {
  const [org, setOrg] = useState<Organization | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [profiles, setProfiles] = useState<BlueprintProfile[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [nameDraft, setNameDraft] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [inviteRole, setInviteRole] = useState<'admin' | 'operator' | 'viewer'>('operator');
  const [inviteDays, setInviteDays] = useState('7');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [selectedSessionIds, setSelectedSessionIds] = useState<string[]>([]);
  const [confirmKind, setConfirmKind] = useState<'sessions' | 'workspace' | null>(null);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState('');
  const [dialogActiveWork, setDialogActiveWork] = useState<ActiveWork | null>(null);
  const [dialogActiveLoading, setDialogActiveLoading] = useState(false);
  const [pendingDeletion, setPendingDeletion] = useState<PendingDeletion | null>(null);
  const [pendingError, setPendingError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const orgs = await apiJson<OrganizationsResponse>('/api/organizations');
      const organizations = Array.isArray(orgs.organizations) ? orgs.organizations : [];
      const active = organizations.find((row) => row.organizationId === organizationId) ?? null;
      if (!active) {
        setOrg(null);
        setError('No se encontró el workspace activo. Recarga Home e inténtalo de nuevo.');
        return;
      }
      setOrg(active);
      setNameDraft(active.name);

      const [membersBody, sessionsBody, blueprintBody, collectionsBody] = await Promise.all([
        apiJson<MembersResponse>('/api/organizations/members').catch(() => ({ members: [] })),
        apiJson<SessionsResponse>('/api/orchestration/sessions?limit=100').catch(() => ({ sessions: [] })),
        apiJson<BlueprintsResponse>('/api/orchestration/blueprint').catch(() => ({ blueprints: [] })),
        apiJson<CollectionsResponse>('/api/data/collections').catch(() => ({ collections: [] })),
      ]);

      setMembers(Array.isArray(membersBody.members) ? membersBody.members : []);
      setSessions(Array.isArray(sessionsBody.sessions) ? sessionsBody.sessions : []);
      setProfiles(Array.isArray(blueprintBody.blueprints) ? blueprintBody.blueprints : []);
      setCollections(Array.isArray(collectionsBody.collections) ? collectionsBody.collections : []);
      setSelectedSessionIds((current) =>
        current.filter((id) => (sessionsBody.sessions ?? []).some((session) => session._id === id)),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron cargar los ajustes.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const role = org?.role ?? 'viewer';
  const canManageSessions = role === 'owner' || role === 'admin';
  const isOwner = role === 'owner';
  const totalRecords = useMemo(
    () => collections.reduce((sum, collection) => sum + (collection.recordCount ?? 0), 0),
    [collections],
  );
  const defaultProfile = useMemo(
    () => profiles.find((profile) => profile.isDefault) ?? profiles[0] ?? null,
    [profiles],
  );
  const allSessionsSelected =
    sessions.length > 0 && sessions.every((session) => selectedSessionIds.includes(session._id));

  function refresh() {
    setRefreshing(true);
    void load();
  }

  function toggleSession(id: string) {
    setSelectedSessionIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  function toggleAllSessions() {
    setSelectedSessionIds(allSessionsSelected ? [] : sessions.map((session) => session._id));
  }

  async function saveName() {
    const name = nameDraft.trim();
    if (!org || name.length < 2 || name === org.name) return;
    setSavingName(true);
    setError('');
    setNotice('');
    try {
      await apiJson('/api/organizations/update', {
        method: 'POST',
        body: JSON.stringify({ name, organizationId: org.organizationId }),
      });
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo renombrar el workspace.');
      setSavingName(false);
    }
  }

  async function createInvite() {
    if (!org) return;
    setInviteBusy(true);
    setInviteError('');
    setInviteLink('');
    try {
      const days = Math.min(7, Math.max(1, Number(inviteDays) || 7));
      const body = await apiJson<{ path?: string }>('/api/organizations/invites', {
        method: 'POST',
        body: JSON.stringify({
          role: inviteRole,
          expiresInHours: days * 24,
          organizationId: org.organizationId,
        }),
      });
      if (body.path) setInviteLink(`${window.location.origin}${body.path}`);
    } catch (cause) {
      setInviteError(cause instanceof Error ? cause.message : 'No se pudo crear la invitación.');
    } finally {
      setInviteBusy(false);
    }
  }

  async function copyInvite() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setNotice('Invitación copiada.');
    } catch {
      setInviteError('No se pudo copiar el link. Cópialo manualmente.');
    }
  }

  async function fetchActiveWork(sessionIds?: string[]): Promise<ActiveWork> {
    const params = new URLSearchParams();
    if (sessionIds && sessionIds.length) params.set('sessionIds', sessionIds.join(','));
    const body = await apiJson<{ activities?: ActiveWorkActivity[]; delegations?: ActiveWorkDelegation[] }>(
      `/api/orchestration/sessions/active-work${params.size ? `?${params}` : ''}`,
    );
    return {
      activities: Array.isArray(body.activities) ? body.activities : [],
      delegations: Array.isArray(body.delegations) ? body.delegations : [],
    };
  }

  async function openSessionsConfirm() {
    if (!selectedSessionIds.length) return;
    setDangerError('');
    setDialogActiveWork(null);
    setDialogActiveLoading(true);
    setConfirmKind('sessions');
    try {
      setDialogActiveWork(await fetchActiveWork(selectedSessionIds));
    } catch (cause) {
      setDangerError(
        cause instanceof Error ? cause.message : 'No se pudo consultar el trabajo activo.',
      );
    } finally {
      setDialogActiveLoading(false);
    }
  }

  async function openWorkspaceConfirm() {
    setDangerError('');
    setDialogActiveWork(null);
    setDialogActiveLoading(true);
    setConfirmKind('workspace');
    try {
      setDialogActiveWork(await fetchActiveWork());
    } catch (cause) {
      setDangerError(
        cause instanceof Error ? cause.message : 'No se pudo consultar el trabajo activo.',
      );
    } finally {
      setDialogActiveLoading(false);
    }
  }

  async function deleteSessionsNow(sessionIds: string[], confirmation: string) {
    const deleted: string[] = [];
    const pending: Array<{ sessionId: string; active: ActiveWork }> = [];
    const failures: string[] = [];
    for (const sessionId of sessionIds) {
      try {
        const result = await apiJson<{ pending?: boolean; active?: ActiveWork }>(
          '/api/orchestration/sessions/delete',
          {
            method: 'POST',
            body: JSON.stringify({
              sessionId,
              confirm: confirmation.trim().toUpperCase(),
              cancelActive: true,
            }),
          },
        );
        if (result.pending) {
          pending.push({ sessionId, active: result.active ?? EMPTY_ACTIVE });
        } else {
          deleted.push(sessionId);
        }
      } catch (cause) {
        await apiJson('/api/orchestration/sessions/delete/cancel', {
          method: 'POST',
          body: JSON.stringify({ sessionId }),
        }).catch(() => undefined);
        failures.push(`${sessionId}: ${cause instanceof Error ? cause.message : 'error'}`);
      }
    }
    return { deleted, pending, failures };
  }

  async function deleteWorkspaceNow(confirmation: string) {
    if (!org) throw new Error('No hay workspace activo.');
    return await apiJson<{ pending?: boolean; active?: ActiveWork }>('/api/organizations/delete', {
      method: 'POST',
      body: JSON.stringify({
        confirmName: confirmation.trim(),
        organizationId: org.organizationId,
        cancelActive: true,
      }),
    });
  }

  async function confirmDeleteSessions(confirmation: string) {
    if (!selectedSessionIds.length) return;
    if (confirmation.trim().toUpperCase() !== SESSION_DELETE_CONFIRM) {
      setDangerError(`Escribe ${SESSION_DELETE_CONFIRM} para confirmar.`);
      return;
    }
    setDangerBusy(true);
    setDangerError('');
    setPendingError('');
    const outcome = await deleteSessionsNow(selectedSessionIds, confirmation);
    setDangerBusy(false);
    setSessions((current) => current.filter((session) => !outcome.deleted.includes(session._id)));
    setSelectedSessionIds([]);

    if (outcome.pending.length) {
      setConfirmKind(null);
      setPendingDeletion({
        kind: 'sessions',
        sessionIds: outcome.pending.map((entry) => entry.sessionId),
        active: mergeActiveWork(outcome.pending.map((entry) => entry.active)),
        confirmText: confirmation,
      });
      setNotice('Eliminación pendiente: esperando a que terminen los procesos activos.');
      onSessionsChanged?.();
      void load();
    } else {
      setConfirmKind(null);
      if (outcome.deleted.length) {
        setNotice(
          `${outcome.deleted.length} sesión${outcome.deleted.length === 1 ? '' : 'es'} eliminada${
            outcome.deleted.length === 1 ? '' : 's'
          }.`,
        );
        onSessionsChanged?.();
        void load();
      }
    }
    if (outcome.failures.length) {
      setError(`No se pudieron borrar ${outcome.failures.length} sesión(es): ${outcome.failures.join(' · ')}`);
    }
  }

  async function confirmDeleteWorkspace(confirmation: string) {
    if (!org) return;
    if (confirmation.trim() !== org.name) {
      setDangerError('El nombre no coincide con el workspace.');
      return;
    }
    setDangerBusy(true);
    setDangerError('');
    setPendingError('');
    try {
      const result = await deleteWorkspaceNow(confirmation);
      if (result.pending) {
        setConfirmKind(null);
        setPendingDeletion({
          kind: 'workspace',
          sessionIds: [],
          active: result.active ?? EMPTY_ACTIVE,
          confirmText: confirmation,
        });
        setNotice('Eliminación pendiente: esperando a que terminen los procesos activos.');
        setDangerBusy(false);
        return;
      }
      window.location.href = '/home';
    } catch (cause) {
      await apiJson('/api/organizations/delete/cancel', {
        method: 'POST',
        body: JSON.stringify({ organizationId: org.organizationId }),
      }).catch(() => undefined);
      setDangerError(cause instanceof Error ? cause.message : 'No se pudo borrar el workspace.');
      setDangerBusy(false);
    }
  }

  async function retryPendingDeletion(force = false) {
    if (!pendingDeletion || (pendingError && !force)) return;
    setDangerBusy(true);
    setPendingError('');
    try {
      if (pendingDeletion.kind === 'workspace') {
        const result = await deleteWorkspaceNow(pendingDeletion.confirmText);
        if (result.pending) {
          setPendingDeletion({
            ...pendingDeletion,
            active: result.active ?? pendingDeletion.active,
          });
        } else {
          window.location.href = '/home';
          return;
        }
      } else {
        const outcome = await deleteSessionsNow(
          pendingDeletion.sessionIds,
          pendingDeletion.confirmText,
        );
        setSessions((current) => current.filter((session) => !outcome.deleted.includes(session._id)));
        if (outcome.pending.length) {
          setPendingDeletion({
            ...pendingDeletion,
            sessionIds: outcome.pending.map((entry) => entry.sessionId),
            active: mergeActiveWork(outcome.pending.map((entry) => entry.active)),
          });
        } else {
          setPendingDeletion(null);
          setNotice('Sesiones eliminadas.');
          onSessionsChanged?.();
          void load();
          return;
        }
        if (outcome.failures.length) {
          setPendingError(outcome.failures.join(' · '));
        }
      }
    } catch (cause) {
      setPendingError(cause instanceof Error ? cause.message : 'No se pudo completar la eliminación.');
    } finally {
      setDangerBusy(false);
    }
  }

  async function cancelPendingDeletion() {
    if (!pendingDeletion) return;
    setDangerBusy(true);
    setPendingError('');
    try {
      if (pendingDeletion.kind === 'workspace') {
        await apiJson('/api/organizations/delete/cancel', {
          method: 'POST',
          body: JSON.stringify({ organizationId: org?.organizationId }),
        });
      } else {
        for (const sessionId of pendingDeletion.sessionIds) {
          await apiJson('/api/orchestration/sessions/delete/cancel', {
            method: 'POST',
            body: JSON.stringify({ sessionId }),
          });
        }
      }
      setPendingDeletion(null);
      setNotice('Eliminación pendiente cancelada. El workspace/sesión vuelve a estar disponible.');
      onSessionsChanged?.();
      void load();
    } catch (cause) {
      setPendingError(
        cause instanceof Error ? cause.message : 'No se pudo cancelar la eliminación pendiente.',
      );
    } finally {
      setDangerBusy(false);
    }
  }

  useEffect(() => {
    if (!pendingDeletion || pendingError) return undefined;
    const timer = setTimeout(() => {
      void retryPendingDeletion();
    }, 5_000);
    return () => clearTimeout(timer);
    // El reintento se reprograma cuando cambia el objeto pendingDeletion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingDeletion, pendingError]);

  if (loading) {
    return (
      <div className="flex min-h-[30vh] items-center justify-center text-sm text-muted-foreground">
        Cargando ajustes del workspace…
      </div>
    );
  }

  if (!org) {
    return (
      <div className="rounded-2xl border border-danger/40 bg-danger/10 p-6 text-sm text-danger">
        {error || 'No se encontró el workspace activo.'}
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-4xl space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-[10px] font-heading uppercase tracking-[0.16em] text-muted-foreground">Workspace</p>
          <h1 className={cn(avrilTypography.display, 'text-2xl md:text-3xl')}>Ajustes</h1>
          <p className="text-xs text-muted-foreground">
            Configuración de <span className="text-foreground">{org.name}</span> · {org.slug} ·{' '}
            <Badge tone={roleTone(role)}>{ROLE_LABEL[role]}</Badge>
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-surface/60 px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw size={13} className={refreshing ? 'animate-spin' : undefined} /> Actualizar
        </button>
      </header>

      {error ? (
        <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
      ) : null}
      {notice ? (
        <p className="rounded-lg border border-mint-line bg-mint-soft px-3 py-2 text-xs text-mint-text">{notice}</p>
      ) : null}

      <Section
        title="General"
        description="Identidad del workspace. El slug se mantiene estable para no romper enlaces."
        icon={Building2}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1.5">
            <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Nombre
            </span>
            <input
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
              maxLength={80}
              disabled={!canManageSessions || savingName}
              className="w-full rounded-lg border border-border/70 bg-black/30 px-3 py-2 text-sm text-foreground outline-none focus:border-brand/50 disabled:opacity-60"
            />
          </label>
          <div className="space-y-1.5">
            <span className="text-[10px] font-heading uppercase tracking-[0.12em] text-muted-foreground">
              Slug
            </span>
            <div className="rounded-lg border border-border/60 bg-surface/30 px-3 py-2 font-mono text-xs text-muted-foreground">
              {org.slug}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
          <span>Creado {formatDate(org.createdAt)}</span>
          <span>·</span>
          <span>Tu rol: {ROLE_LABEL[role]}</span>
        </div>
        <button
          type="button"
          onClick={() => void saveName()}
          disabled={!canManageSessions || savingName || nameDraft.trim().length < 2 || nameDraft.trim() === org.name}
          className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-[11px] text-brand disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Save size={12} /> {savingName ? 'Guardando…' : 'Guardar nombre'}
        </button>
      </Section>

      <Section
        title="Miembros y acceso"
        description="Quién pertenece al workspace y con qué rol. Invita con un link de un solo uso."
        icon={Users}
      >
        {members.length === 0 ? (
          <p className="text-xs text-muted-foreground">No se pudieron leer los miembros.</p>
        ) : (
          <ul className="space-y-1.5">
            {members.map((member) => (
              <li
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface/30 px-2.5 py-1.5"
              >
                <span className="min-w-0">
                  <span className="block truncate font-mono text-[11px] text-foreground/90">
                    {shortWallet(member.walletAddress)}
                  </span>
                  <span className="block truncate text-[10px] text-muted-foreground">
                    {member.email ?? 'sin email'}
                  </span>
                </span>
                <Badge tone={roleTone(member.role)}>{ROLE_LABEL[member.role]}</Badge>
              </li>
            ))}
          </ul>
        )}

        <div className="rounded-xl border border-border/60 bg-surface/20 p-3">
          <div className="flex items-center gap-2">
            <UserPlus size={13} className="text-brand" />
            <p className="text-[11px] font-medium text-foreground">Invitar a alguien</p>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_110px_auto]">
            <select
              value={inviteRole}
              onChange={(event) => setInviteRole(event.target.value as 'admin' | 'operator' | 'viewer')}
              disabled={!canManageSessions || inviteBusy}
              className="rounded-lg border border-border/70 bg-black/30 px-2.5 py-2 text-xs text-foreground outline-none focus:border-brand/50 disabled:opacity-60"
            >
              <option value="operator">Operator · trabaja en sesiones</option>
              <option value="admin">Admin · gestiona el workspace</option>
              <option value="viewer">Viewer · solo lectura</option>
            </select>
            <label className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-black/30 px-2.5 py-2 text-xs text-muted-foreground">
              <span className="shrink-0">Días</span>
              <input
                type="number"
                min={1}
                max={7}
                value={inviteDays}
                onChange={(event) => setInviteDays(event.target.value)}
                disabled={!canManageSessions || inviteBusy}
                className="w-full bg-transparent text-foreground outline-none disabled:opacity-60"
              />
            </label>
            <button
              type="button"
              onClick={() => void createInvite()}
              disabled={!canManageSessions || inviteBusy}
              className="rounded-full border border-brand/40 bg-brand/10 px-3 py-2 text-[11px] text-brand disabled:cursor-not-allowed disabled:opacity-40"
            >
              {inviteBusy ? 'Creando…' : 'Crear invitación'}
            </button>
          </div>
          {inviteError ? <p className="mt-2 text-[10px] text-danger">{inviteError}</p> : null}
          {inviteLink ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-mint-line bg-mint-soft px-2.5 py-2">
              <input
                readOnly
                value={inviteLink}
                className="min-w-0 flex-1 bg-transparent font-mono text-[10px] text-mint-text outline-none"
              />
              <button
                type="button"
                onClick={() => void copyInvite()}
                className="inline-flex items-center gap-1 rounded-full border border-mint-line px-2 py-1 text-[10px] text-mint-text"
              >
                <Copy size={10} /> Copiar
              </button>
            </div>
          ) : null}
          <p className="mt-2 text-[10px] text-muted-foreground">
            Cambiar roles, remover miembros y transferir propiedad llegarán en la siguiente iteración.
          </p>
        </div>
      </Section>

      <div className="grid gap-3 md:grid-cols-2">
        <Section
          title="Blueprints"
          description="Contextos compartidos de la empresa. Cada sesión puede elegir uno."
          icon={BookOpen}
        >
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <Badge>{profiles.length} perfiles</Badge>
            {defaultProfile ? <Badge tone={roleTone('admin')}>default: {defaultProfile.name}</Badge> : null}
          </div>
          <p className="text-[10px] text-muted-foreground">
            Los valores viven en cada Blueprint. Aquí solo se gobernará el perfil por defecto y la política de
            investigación.
          </p>
          <button
            type="button"
            onClick={onOpenBlueprint}
            className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-[11px] text-brand"
          >
            Abrir Blueprint
          </button>
        </Section>

        <Section
          title="Data y privacidad"
          description="Colecciones del workspace, acceso de agentes y retención."
          icon={Database}
        >
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <Badge>{collections.length} colecciones</Badge>
            <Badge>{totalRecords.toLocaleString('es-MX')} registros</Badge>
          </div>
          <p className="text-[10px] text-muted-foreground">
            El acceso por agente (`none` / `read` / `read_write`), el dedup y la retención se configuran por
            colección.
          </p>
          <button
            type="button"
            onClick={onOpenData}
            className="inline-flex items-center gap-1 rounded-full border border-brand/40 bg-brand/10 px-3 py-1.5 text-[11px] text-brand"
          >
            Abrir Data
          </button>
        </Section>
      </div>

      <Section
        title="Equipo, autonomía e integraciones"
        description="Defaults del workspace y gobierno de la operación."
        icon={Sparkles}
      >
        <div className="grid gap-2 sm:grid-cols-2">
          <RoadmapCard
            title="Equipo por defecto"
            body="Orquestador, arneses sugeridos y capacidades base para sesiones nuevas. La activación seguirá siendo por sesión."
            icon={Layers}
          />
          <RoadmapCard
            title="Aprobaciones y presupuesto"
            body="Qué escrituras requieren aprobación, tope por misión y auto-continuación. Hoy cada propuesta se aprueba en la sesión."
            icon={ShieldAlert}
          />
          <RoadmapCard
            title="Integraciones"
            body="MCP, Enterprise, APIs y referencias de credenciales. Nunca secretos en el navegador."
            icon={Plug}
          />
          <RoadmapCard
            title="Uso y costos"
            body="Tokens y costo por sesión, agente y modelo, con alertas y topes mensuales."
            icon={BarChart3}
          />
          <RoadmapCard
            title="Auditoría"
            body="Historial de cambios de Blueprint, equipo, Data y aprobaciones, con exportación."
            icon={History}
          />
          <RoadmapCard
            title="Ciclo de vida"
            body="Archivar, transferir propiedad, rotar invitaciones y borrar datos por colección."
            icon={AlertTriangle}
          />
        </div>
        <button
          type="button"
          onClick={onOpenOffice}
          className="inline-flex items-center gap-1 rounded-full border border-border/70 px-3 py-1.5 text-[11px] text-muted-foreground hover:text-foreground"
        >
          Abrir Office → Team
        </button>
      </Section>

      <Section
        title="Danger Zone"
        description="Acciones destructivas. Se piden confirmaciones explícitas y el servidor revalida el rol. Si hay trabajo activo, «Detener y eliminar» cancela lo pendiente y espera a que termine lo que ya está en ejecución."
        icon={AlertTriangle}
        danger
      >
        {pendingDeletion ? (
          <div className="rounded-xl border border-step-line bg-step-soft p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h4 className="text-xs font-semibold text-foreground">Eliminación pendiente</h4>
                <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                  Se solicitaron las detenciones. El borrado se completará automáticamente cuando no quede
                  trabajo activo.
                </p>
              </div>
              <Badge tone="border-step-line bg-step-soft text-step-text">
                {activeWorkCount(pendingDeletion.active)} activos
              </Badge>
            </div>
            <div className="mt-2">
              <ActiveWorkList work={pendingDeletion.active} sessions={sessions} />
            </div>
            {pendingError ? (
              <p className="mt-2 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-[10px] text-danger">
                {pendingError}
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void retryPendingDeletion(true)}
                disabled={dangerBusy}
                className="rounded-full border border-step-line bg-step px-2.5 py-1 text-[10px] font-semibold text-black disabled:opacity-40"
              >
                {dangerBusy ? 'Comprobando…' : 'Reintentar ahora'}
              </button>
              <button
                type="button"
                onClick={() => void cancelPendingDeletion()}
                disabled={dangerBusy}
                className="rounded-full border border-border/60 px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                Cancelar eliminación pendiente
              </button>
            </div>
          </div>
        ) : null}

        <div className="rounded-xl border border-danger/40 bg-danger/5 p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-foreground">Borrar sesiones</h4>
              <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                Selecciona una o varias sesiones. Se borran su chat, equipo, misiones, tareas y actividades.
              </p>
            </div>
            <Badge tone="border-danger/40 bg-danger/10 text-danger">{selectedSessionIds.length} seleccionadas</Badge>
          </div>

          {sessions.length === 0 ? (
            <p className="mt-2 text-[11px] text-muted-foreground">No hay sesiones en este workspace.</p>
          ) : (
            <>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px]">
                <button
                  type="button"
                  onClick={toggleAllSessions}
                  disabled={!canManageSessions}
                  className="rounded-full border border-border/60 px-2 py-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
                >
                  {allSessionsSelected ? 'Limpiar selección' : 'Seleccionar todas'}
                </button>
                <span className="text-muted-foreground">{sessions.length} sesiones</span>
              </div>
              <div className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
                {sessions.map((session) => {
                  const checked = selectedSessionIds.includes(session._id);
                  return (
                    <label
                      key={session._id}
                      className={cn(
                        'flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5',
                        checked ? 'border-danger/40 bg-danger/10' : 'border-border/60 bg-surface/30',
                        !canManageSessions && 'cursor-not-allowed opacity-60',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!canManageSessions}
                        onChange={() => toggleSession(session._id)}
                        className="mt-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[11px] font-medium text-foreground">
                          {sessionLabel(session)}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {session.status} · {session.agentCount ?? 0} agentes · {formatDate(session.updatedAt)}
                          {session.deletingAt ? ' · eliminación pendiente' : ''}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => void openSessionsConfirm()}
                disabled={!canManageSessions || selectedSessionIds.length === 0}
                className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-danger bg-danger px-3 py-1.5 text-[11px] font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Trash2 size={12} /> Eliminar sesiones seleccionadas
              </button>
            </>
          )}
          {!canManageSessions ? (
            <p className="mt-2 text-[10px] text-muted-foreground">
              Solo owner/admin pueden borrar sesiones.
            </p>
          ) : null}
        </div>

        <div className="rounded-xl border border-danger/40 bg-danger/5 p-3">
          <h4 className="text-xs font-semibold text-foreground">Borrar workspace</h4>
          <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
            Elimina el workspace, sus sesiones, blueprints, colecciones de Data, capacidades, uso y memberships.
            Esta acción no se puede deshacer. Si hay muchas sesiones o datos, bórralas primero desde la lista para
            reducir el tamaño de la operación.
          </p>
          <button
            type="button"
            onClick={() => void openWorkspaceConfirm()}
            disabled={!isOwner}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-danger bg-danger px-3 py-1.5 text-[11px] font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Trash2 size={12} /> Eliminar workspace
          </button>
          {!isOwner ? (
            <p className="mt-2 text-[10px] text-muted-foreground">
              Solo el owner puede borrar el workspace.
            </p>
          ) : null}
        </div>
      </Section>

      <ConfirmDialog
        open={confirmKind === 'sessions'}
        title="Eliminar sesiones"
        description={`Se eliminarán ${selectedSessionIds.length} sesión${
          selectedSessionIds.length === 1 ? '' : 'es'
        } y todo su trabajo asociado. Si hay trabajo activo, se detendrá antes de borrar. Esta acción no se puede deshacer.`}
        confirmLabel={
          activeWorkCount(dialogActiveWork) > 0 ? 'Detener y eliminar' : 'Eliminar sesiones'
        }
        requireText={SESSION_DELETE_CONFIRM}
        hint={`Escribe ${SESSION_DELETE_CONFIRM} para confirmar.`}
        busy={dangerBusy}
        error={dangerError}
        details={
          <ActiveWorkList
            work={dialogActiveWork}
            sessions={sessions}
            loading={dialogActiveLoading}
          />
        }
        confirmDisabled={dialogActiveLoading || dialogActiveWork === null}
        onCancel={() => {
          if (!dangerBusy) {
            setConfirmKind(null);
            setDangerError('');
            setDialogActiveWork(null);
          }
        }}
        onConfirm={(text) => void confirmDeleteSessions(text)}
      />

      <ConfirmDialog
        open={confirmKind === 'workspace'}
        title="Eliminar workspace"
        description={`Se eliminará “${org.name}” con todas sus sesiones, contextos y datos. Si hay trabajo activo, se detendrá antes de borrar. Esta acción no se puede deshacer.`}
        confirmLabel={
          activeWorkCount(dialogActiveWork) > 0 ? 'Detener y eliminar' : 'Eliminar workspace'
        }
        requireText={org.name}
        hint={`Escribe el nombre exacto del workspace para confirmar.`}
        busy={dangerBusy}
        error={dangerError}
        details={
          <ActiveWorkList
            work={dialogActiveWork}
            sessions={sessions}
            loading={dialogActiveLoading}
          />
        }
        confirmDisabled={dialogActiveLoading || dialogActiveWork === null}
        onCancel={() => {
          if (!dangerBusy) {
            setConfirmKind(null);
            setDangerError('');
            setDialogActiveWork(null);
          }
        }}
        onConfirm={(text) => void confirmDeleteWorkspace(text)}
      />
    </div>
  );
}

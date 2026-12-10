'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownAZ,
  ArrowUpRight,
  Building2,
  Clock,
  RefreshCw,
  Search,
  SearchX,
  TriangleAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { CosmicButton } from '@/components/ui/cosmic-button';
import { MarketingBrandButton } from '@/components/marketing/marketing-brand-button';
import { avrilTypography } from '@/lib/avril-tokens';
import type { HomeCopy, HomeLanguage } from '@/lib/home-copy';
import {
  filterOrganizations,
  organizationName,
  sortOrganizations,
  type OrganizationSummary,
  type SortKey,
  type StatusFilter,
} from '@/lib/home-organizations';
import { cn } from '@/lib/utils';
import { ORCHESTRATION_DEMO_SHARED_ORG } from '@/src/lib/orchestrationDemoScope';

/** Only existing creation path: the founder flow picks idea or opportunities. */
const CREATE_ORGANIZATION_HREF = '/start';

const STATUS_FILTERS: Array<{
  key: StatusFilter;
  labelKey: 'filterAll' | 'filterActive' | 'filterPending' | 'filterFailed';
}> = [
  { key: 'all', labelKey: 'filterAll' },
  { key: 'active', labelKey: 'filterActive' },
  { key: 'pending', labelKey: 'filterPending' },
  { key: 'failed', labelKey: 'filterFailed' },
];

const SORT_OPTIONS: Array<{ key: SortKey; labelKey: 'sortUpdated' | 'sortName' }> = [
  { key: 'updated', labelKey: 'sortUpdated' },
  { key: 'name', labelKey: 'sortName' },
];

function statusLabel(t: HomeCopy, status?: string) {
  if (!status) return '—';
  const labels = t.common.status as Record<string, string>;
  return labels[status] ?? status;
}

function statusTone(status?: string) {
  switch (status) {
    case 'active':
      return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
    case 'spawning':
    case 'queued':
      return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
    case 'failed':
      return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
    default:
      return 'border-border/60 bg-surface/50 text-muted-foreground';
  }
}

function formatUpdated(iso: string | undefined, language: HomeLanguage) {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(language === 'es' ? 'es-MX' : 'en-US', { dateStyle: 'medium' }).format(date);
}

function OrganizationCard({
  org,
  t,
  language,
  onInvite,
  inviteBusy,
}: {
  org: OrganizationSummary;
  t: HomeCopy;
  language: HomeLanguage;
  onInvite?: () => void;
  inviteBusy?: boolean;
}) {
  const o = t.organizations;
  const agents = org.agentCount ?? 0;
  const agentLabel = agents === 1 ? o.agent : o.agents;
  const updated = formatUpdated(org.updatedAt, language);

  return (
    <GlassPanel className="flex flex-col gap-4 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-raised">
            <Building2 size={17} className="text-brand" aria-hidden />
          </div>
          <h3 className={cn(avrilTypography.card, 'truncate text-base text-foreground')}>
            {organizationName(org, t.common.untitled)}
          </h3>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full border px-2 py-0.5 font-heading text-[10px] uppercase tracking-wide',
            statusTone(org.status)
          )}
        >
          {statusLabel(t, org.status)}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
        <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5">
          {agents} {agentLabel}
        </span>
        {updated && (
          <span className="rounded-full border border-border/60 bg-surface/50 px-2 py-0.5">
            {t.common.updated} · {updated}
          </span>
        )}
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 pt-1">
        <Link
          href={`/agents/office?sessionId=${encodeURIComponent(org._id)}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/15 px-3 py-1.5 font-heading text-xs text-brand transition-colors hover:bg-brand/25"
        >
          {o.open}
          <ArrowUpRight size={13} aria-hidden />
        </Link>
        {onInvite && (
          <button
            type="button"
            onClick={onInvite}
            disabled={inviteBusy}
            className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-3 py-1.5 font-heading text-xs text-muted-foreground transition-colors hover:bg-white/5 hover:text-foreground disabled:opacity-50"
          >
            <UserPlus size={13} aria-hidden />
            {inviteBusy ? '…' : o.invite}
          </button>
        )}
      </div>
    </GlassPanel>
  );
}

function LoadingState({ t }: { t: HomeCopy }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
      <span className="sr-only">{t.common.loading}</span>
      {[0, 1, 2].map((i) => (
        <GlassPanel key={i} className="flex flex-col gap-4 p-5" showBrandLine={false}>
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 shrink-0 animate-pulse rounded-xl bg-surface-raised" />
            <div className="h-3.5 w-2/3 animate-pulse rounded-full bg-surface-raised" />
          </div>
          <div className="h-2.5 w-1/2 animate-pulse rounded-full bg-surface-raised/70" />
          <div className="mt-auto h-7 w-32 animate-pulse rounded-full bg-brand/10" />
        </GlassPanel>
      ))}
    </div>
  );
}

function OrganizationsToolbar({
  t,
  query,
  onQueryChange,
  status,
  onStatusChange,
  sortKey,
  onSortChange,
}: {
  t: HomeCopy;
  query: string;
  onQueryChange: (value: string) => void;
  status: StatusFilter;
  onStatusChange: (value: StatusFilter) => void;
  sortKey: SortKey;
  onSortChange: (value: SortKey) => void;
}) {
  const o = t.organizations;

  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
      <div className="relative w-full lg:max-w-xs">
        <Search
          size={15}
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <label htmlFor="organization-search" className="sr-only">
          {o.searchPlaceholder}
        </label>
        <input
          id="organization-search"
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder={o.searchPlaceholder}
          className="w-full rounded-full border border-border/70 bg-surface/60 py-2 pl-9 pr-9 text-sm text-foreground placeholder:text-muted-foreground/70 focus:border-brand/50 focus:outline-none focus:ring-2 focus:ring-brand/20"
        />
        {query.length > 0 && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            aria-label={o.clearSearch}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-muted-foreground transition-colors hover:text-foreground"
          >
            <X size={14} aria-hidden />
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between lg:justify-end">
        <div
          role="group"
          aria-label={o.filtersLabel}
          className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] sm:mx-0 sm:pb-0"
        >
          {STATUS_FILTERS.map((filter) => (
            <button
              key={filter.key}
              type="button"
              aria-pressed={status === filter.key}
              onClick={() => onStatusChange(filter.key)}
              className={cn(
                'shrink-0 rounded-full border px-3 py-1.5 font-heading text-xs transition-colors',
                status === filter.key
                  ? 'border-brand/40 bg-brand/15 text-brand'
                  : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
              )}
            >
              {o[filter.labelKey]}
            </button>
          ))}
        </div>

        <div
          role="group"
          aria-label={o.sortLabel}
          className="inline-flex w-fit items-center gap-0.5 rounded-full border border-border/70 bg-surface/60 p-0.5 text-xs"
        >
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={sortKey === option.key}
              onClick={() => onSortChange(option.key)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors',
                sortKey === option.key
                  ? 'bg-brand/20 text-brand'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.key === 'updated' ? (
                <Clock size={12} aria-hidden />
              ) : (
                <ArrowDownAZ size={12} aria-hidden />
              )}
              {o[option.labelKey]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function OrganizationsPanel({
  t,
  language,
  organizations,
  loading,
  error,
  onRefresh,
  canInvite = false,
}: {
  t: HomeCopy;
  language: HomeLanguage;
  organizations: OrganizationSummary[];
  loading: boolean;
  error: string;
  onRefresh: () => void;
  canInvite?: boolean;
}) {
  const o = t.organizations;
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState('');
  const [inviteCopied, setInviteCopied] = useState(false);

  async function createInvite() {
    setInviteBusy(true);
    setInviteError('');
    setInviteCopied(false);
    try {
      const res = await fetch('/api/organizations/invites', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ role: 'operator' }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.path) {
        setInviteLink(`${window.location.origin}${body.path}`);
      } else {
        setInviteError(body?.error?.message ?? o.inviteError);
      }
    } catch {
      setInviteError(o.inviteError);
    } finally {
      setInviteBusy(false);
    }
  }

  async function copyInvite() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2000);
    } catch {
      setInviteCopied(false);
    }
  }

  // Filtering and sorting happen in memory over the already-loaded list.
  const visibleOrganizations = useMemo(() => {
    const filtered = filterOrganizations(organizations, {
      query,
      status: statusFilter,
      untitled: t.common.untitled,
    });
    return sortOrganizations(filtered, {
      key: sortKey,
      locale: language === 'es' ? 'es' : 'en',
      untitled: t.common.untitled,
    });
  }, [organizations, query, statusFilter, sortKey, language, t.common.untitled]);

  const clearFilters = useCallback(() => {
    setQuery('');
    setStatusFilter('all');
  }, []);

  const showInitialLoading = loading && organizations.length === 0;
  const showErrorState = Boolean(error) && !loading && organizations.length === 0;
  const showEmptyState = !loading && !error && organizations.length === 0;
  const hasOrganizations = organizations.length > 0;
  const hasMatches = visibleOrganizations.length > 0;

  const total = organizations.length;
  const visibleCount = visibleOrganizations.length;
  const noun = (count: number) => (count === 1 ? o.organization : o.organizations);
  const resultsLabel =
    visibleCount === total ? `${total} ${noun(total)}` : `${visibleCount} ${t.common.of} ${total} ${noun(total)}`;

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className={cn(avrilTypography.section, 'text-lg md:text-xl')}>{o.title}</h2>
          <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{o.subtitle}</p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label={o.refresh}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-border/70 bg-surface/60 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw size={15} className={cn(loading && 'animate-spin')} aria-hidden />
          </button>
          <CosmicButton href={CREATE_ORGANIZATION_HREF}>{o.create}</CosmicButton>
        </div>
      </div>

      {ORCHESTRATION_DEMO_SHARED_ORG && (
        <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
          {o.demoNote}
        </p>
      )}

      {error && hasOrganizations && (
        <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
          {o.errorTitle} · {error}
        </p>
      )}

      {showInitialLoading && <LoadingState t={t} />}

      {showErrorState && (
        <GlassPanel className="flex flex-col items-center gap-4 px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10">
            <TriangleAlert size={18} className="text-rose-300" aria-hidden />
          </div>
          <div className="space-y-2">
            <h3 className={cn(avrilTypography.section, 'text-lg')}>{o.errorTitle}</h3>
            <p className="mx-auto max-w-md break-words font-mono text-[11px] leading-relaxed text-muted-foreground">
              {error}
            </p>
          </div>
          <MarketingBrandButton label={o.retry} onClick={onRefresh} motion="calm" />
        </GlassPanel>
      )}

      {showEmptyState && (
        <GlassPanel className="flex flex-col items-center gap-4 px-6 py-12 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
            <Building2 size={18} className="text-brand" aria-hidden />
          </div>
          <div className="space-y-2">
            <h3 className={cn(avrilTypography.section, 'text-lg')}>{o.emptyTitle}</h3>
            <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">{o.emptyBody}</p>
          </div>
          <CosmicButton href={CREATE_ORGANIZATION_HREF}>{o.emptyCta}</CosmicButton>
        </GlassPanel>
      )}

      {hasOrganizations && (
        <div className="space-y-4">
          <OrganizationsToolbar
            t={t}
            query={query}
            onQueryChange={setQuery}
            status={statusFilter}
            onStatusChange={setStatusFilter}
            sortKey={sortKey}
            onSortChange={setSortKey}
          />

          <p className="text-[11px] text-muted-foreground" aria-live="polite">
            {resultsLabel}
          </p>

          {(inviteLink || inviteError) && (
            <div className="rounded-xl border border-border/70 bg-surface/50 p-3 text-xs">
              {inviteError ? (
                <p className="text-rose-300">{inviteError}</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-muted-foreground">{o.inviteReady}</span>
                  <code className="min-w-0 flex-1 truncate rounded-md border border-border/60 bg-black/30 px-2 py-1 text-[11px] text-foreground">
                    {inviteLink}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyInvite()}
                    className="rounded-full border border-brand/40 bg-brand/15 px-2.5 py-1 font-heading text-[11px] text-brand hover:bg-brand/25"
                  >
                    {inviteCopied ? o.inviteCopied : o.inviteCopy}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setInviteLink(null);
                      setInviteError('');
                    }}
                    className="rounded-full border border-border/70 px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    {o.inviteClose}
                  </button>
                </div>
              )}
            </div>
          )}

          {hasMatches ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {visibleOrganizations.map((org) => (
                <OrganizationCard
                  key={org._id}
                  org={org}
                  t={t}
                  language={language}
                  onInvite={canInvite ? () => void createInvite() : undefined}
                  inviteBusy={inviteBusy}
                />
              ))}
            </div>
          ) : (
            <GlassPanel className="flex flex-col items-center gap-4 px-6 py-12 text-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-surface-raised">
                <SearchX size={18} className="text-brand" aria-hidden />
              </div>
              <div className="space-y-2">
                <h3 className={cn(avrilTypography.section, 'text-lg')}>{o.noMatchesTitle}</h3>
                <p className="mx-auto max-w-md text-sm leading-relaxed text-muted-foreground">
                  {o.noMatchesBody}
                </p>
              </div>
              <MarketingBrandButton label={o.clearFilters} onClick={clearFilters} motion="calm" />
            </GlassPanel>
          )}
        </div>
      )}
    </section>
  );
}

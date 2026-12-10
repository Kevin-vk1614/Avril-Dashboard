/**
 * Pure filtering/sorting helpers for the private Home.
 * Kept framework-free so they can be exercised without a browser.
 */

export type OrganizationSummary = {
  _id: string;
  companyName?: string;
  chatTitle?: string;
  status?: string;
  agentCount?: number;
  updatedAt?: string;
};

export type StatusFilter = 'all' | 'active' | 'pending' | 'failed';
export type SortKey = 'updated' | 'name';

/** `queued` and `spawning` are "not started yet" — both surface as pending. */
const PENDING_STATUSES = new Set(['queued', 'spawning']);

/** Lowercase, accent-insensitive text so "Avril" matches "Ávril" and vice versa. */
export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Display name, with the same legacy-title guard used by Agent Office. */
export function organizationName(org: OrganizationSummary, untitled: string): string {
  const raw = org.companyName?.trim() || org.chatTitle?.trim() || '';
  if (!raw) return untitled;
  // Older rows still carry Venice template titles ("# Agent brief …").
  if (/^#?\s*agent\s*brief\b/i.test(raw)) return untitled;
  return raw;
}

export function matchesStatusFilter(status: string | undefined, filter: StatusFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'active':
      return status === 'active';
    case 'failed':
      return status === 'failed';
    case 'pending':
      return status !== undefined && PENDING_STATUSES.has(status);
    default:
      return true;
  }
}

export function filterOrganizations(
  organizations: OrganizationSummary[],
  options: { query: string; status: StatusFilter; untitled: string }
): OrganizationSummary[] {
  const needle = normalizeText(options.query);
  return organizations.filter((org) => {
    if (!matchesStatusFilter(org.status, options.status)) return false;
    if (!needle) return true;
    return normalizeText(organizationName(org, options.untitled)).includes(needle);
  });
}

export function sortOrganizations(
  organizations: OrganizationSummary[],
  options: { key: SortKey; locale: string; untitled: string }
): OrganizationSummary[] {
  const collator = new Intl.Collator(options.locale, { sensitivity: 'base', numeric: true });
  return [...organizations].sort((a, b) => {
    if (options.key === 'name') {
      return collator.compare(organizationName(a, options.untitled), organizationName(b, options.untitled));
    }
    return timestamp(b.updatedAt) - timestamp(a.updatedAt);
  });
}

function timestamp(iso: string | undefined): number {
  if (!iso) return 0;
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? 0 : value;
}

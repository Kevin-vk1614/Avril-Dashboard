'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Eyebrow } from '@/components/patterns/eyebrow';
import { avrilTypography } from '@/lib/avril-tokens';
import { homeCopy, type HomeLanguage } from '@/lib/home-copy';
import type { OrganizationSummary } from '@/lib/home-organizations';
import { cn } from '@/lib/utils';
import { ConnectedAgentsPanel } from './connected-agents-panel';
import { HarnessLibraryPanel } from './harness-library-panel';
import { OrganizationsPanel } from './organizations-panel';
import { WorkspaceWelcome } from './workspace-welcome';
import { BlueprintHomePanel } from './blueprint-home-panel';
import DataWorkspace from '@/src/components/data/DataWorkspace';
import WorkspaceSettings from './workspace-settings';

const DASHBOARD_TOKEN = process.env.NEXT_PUBLIC_DASHBOARD_APP_TOKEN ?? '';
const LANGUAGE_STORAGE_KEY = 'avril.home.language';

const TABS = ['organizations', 'agents', 'harnesses', 'blueprint', 'data', 'settings'] as const;
type HomeTab = (typeof TABS)[number];

const tabId = (value: HomeTab) => `home-tab-${value}`;
const panelId = (value: HomeTab) => `home-panel-${value}`;

export function HomeView() {
  const [language, setLanguage] = useState<HomeLanguage>('en');
  const [workspaceRole, setWorkspaceRole] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Array<{ organizationId: string; name: string; role: string }>>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [needsWorkspace, setNeedsWorkspace] = useState(false);
  const [tab, setTab] = useState<HomeTab>('organizations');
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const t = homeCopy[language];

  useEffect(() => {
    const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'en' || stored === 'es') setLanguage(stored);

    const hash = window.location.hash.replace('#', '') as HomeTab;
    if ((TABS as readonly string[]).includes(hash)) setTab(hash);
  }, []);

  const changeLanguage = useCallback((next: HomeLanguage) => {
    setLanguage(next);
    try {
      window.localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      /* private mode: keep in-memory language */
    }
  }, []);

  const selectTab = useCallback((next: HomeTab, focus = false) => {
    setTab(next);
    if (focus) tabRefs.current[TABS.indexOf(next)]?.focus();
    try {
      window.history.replaceState(null, '', `#${next}`);
    } catch {
      /* ignore history failures */
    }
  }, []);

  function onTabKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = TABS.indexOf(tab);
    let nextIndex: number | null = null;

    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = TABS.length - 1;

    if (nextIndex === null) return;
    event.preventDefault();
    const next = TABS[nextIndex];
    if (next) selectTab(next, true);
  }

  const refresh = useCallback(() => setReloadKey((key) => key + 1), []);

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError('');
      try {
        const headers: Record<string, string> = {};
        if (DASHBOARD_TOKEN) headers['x-dashboard-token'] = DASHBOARD_TOKEN;

        const [res, orgsRes] = await Promise.all([
          fetch('/api/orchestration/sessions?limit=50', {
            cache: 'no-store',
            credentials: 'include',
            headers,
          }),
          fetch('/api/organizations', { cache: 'no-store', credentials: 'include' }).catch(() => null),
        ]);
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (orgsRes?.ok) {
          const orgsData = (await orgsRes.json().catch(() => ({}))) as {
            ok?: boolean;
            role?: string | null;
            organizations?: Array<{ organizationId: string; name: string; role: string }>;
            activeOrganizationId?: string | null;
          };
          if (orgsData.ok) {
            setWorkspaceRole(orgsData.role ?? null);
            setWorkspaces(orgsData.organizations ?? []);
            setActiveWorkspaceId(orgsData.activeOrganizationId ?? null);
          }
        }

        if (!res.ok) {
          // 409 = la wallet aún no tiene workspace activo: no es un error de carga,
          // es el estado "sin espacio de trabajo" y se pinta con bienvenida.
          if (res.status !== 409) {
            setError(data?.error?.message || `HTTP ${res.status}`);
          }
          setNeedsWorkspace(res.status === 409);
          setOrganizations([]);
          return;
        }
        setNeedsWorkspace(false);
        setOrganizations(Array.isArray(data.sessions) ? data.sessions : []);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Network error');
        setOrganizations([]);
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 pb-10 font-sans">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-2">
          <Eyebrow>{t.eyebrow}</Eyebrow>
          <h1 className={cn(avrilTypography.display, 'text-2xl md:text-3xl')}>{t.workspaceTitle}</h1>
          {!needsWorkspace ? (
            <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{t.workspaceSubtitle}</p>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-full border border-border/70 bg-surface/60 p-0.5 text-xs">
            {(['en', 'es'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => changeLanguage(code)}
                aria-pressed={language === code}
                className={cn(
                  'rounded-full px-2.5 py-1 uppercase transition-colors',
                  language === code
                    ? 'bg-brand/20 text-brand'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                {code}
              </button>
            ))}
          </div>
        </div>
      </header>

      {needsWorkspace ? (
        <WorkspaceWelcome t={t} workspaces={workspaces} />
      ) : (
        <>
          <div
            role="tablist"
            aria-label={t.workspaceTitle}
            onKeyDown={onTabKeyDown}
            className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
          >
            {TABS.map((value, index) => (
              <button
                key={value}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                type="button"
                role="tab"
                id={tabId(value)}
                aria-selected={tab === value}
                aria-controls={panelId(value)}
                tabIndex={tab === value ? 0 : -1}
                onClick={() => selectTab(value)}
                className={cn(
                  'shrink-0 rounded-full border px-3 py-1.5 font-heading text-xs transition-colors',
                  tab === value
                    ? 'border-brand/40 bg-brand/15 text-brand'
                    : 'border-border/70 bg-surface/60 text-muted-foreground hover:text-foreground'
                )}
              >
                {t.tabs[value]}
              </button>
            ))}
          </div>

          <div
            role="tabpanel"
            id={panelId('organizations')}
            aria-labelledby={tabId('organizations')}
            hidden={tab !== 'organizations'}
          >
            <OrganizationsPanel
              t={t}
              language={language}
              organizations={organizations}
              loading={loading}
              error={error}
              canInvite={workspaceRole === 'owner' || workspaceRole === 'admin'}
              onRefresh={refresh}
            />
          </div>

          <div role="tabpanel" id={panelId('agents')} aria-labelledby={tabId('agents')} hidden={tab !== 'agents'}>
            <ConnectedAgentsPanel t={t} />
          </div>

          <div
            role="tabpanel"
            id={panelId('harnesses')}
            aria-labelledby={tabId('harnesses')}
            hidden={tab !== 'harnesses'}
          >
            <HarnessLibraryPanel t={t} />
          </div>

          <div
            role="tabpanel"
            id={panelId('blueprint')}
            aria-labelledby={tabId('blueprint')}
            hidden={tab !== 'blueprint'}
          >
            <BlueprintHomePanel organizationId={activeWorkspaceId} />
          </div>

          <div
            role="tabpanel"
            id={panelId('data')}
            aria-labelledby={tabId('data')}
            hidden={tab !== 'data'}
          >
            {tab === 'data' ? (
              activeWorkspaceId ? (
                <DataWorkspace />
              ) : (
                <div className="rounded-2xl border border-border/60 bg-surface/40 p-6 text-sm text-muted-foreground">
                  Selecciona o crea un workspace para ver sus datos.
                </div>
              )
            ) : null}
          </div>

          <div
            role="tabpanel"
            id={panelId('settings')}
            aria-labelledby={tabId('settings')}
            hidden={tab !== 'settings'}
          >
            {tab === 'settings' ? (
              activeWorkspaceId ? (
                <WorkspaceSettings
                  organizationId={activeWorkspaceId}
                  onSessionsChanged={refresh}
                  onOpenBlueprint={() => selectTab('blueprint')}
                  onOpenData={() => selectTab('data')}
                  onOpenOffice={() => {
                    window.location.href = '/agents/office';
                  }}
                />
              ) : (
                <div className="rounded-2xl border border-border/60 bg-surface/40 p-6 text-sm text-muted-foreground">
                  Selecciona o crea un workspace para ver sus ajustes.
                </div>
              )
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

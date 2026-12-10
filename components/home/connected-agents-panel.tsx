'use client';

import {
  BrainCircuit,
  Building2,
  PlugZap,
  Plus,
  Server,
  Settings2,
  Terminal,
  type LucideIcon,
} from 'lucide-react';
import { GlassPanel } from '@/components/patterns/glass-panel';
import { avrilTypography } from '@/lib/avril-tokens';
import type { HomeCopy } from '@/lib/home-copy';
import { cn } from '@/lib/utils';
import { PendingActionButton } from './pending-action';

const AGENT_ICONS: Record<string, LucideIcon> = {
  openclaw: Terminal,
  hermes: Server,
  deepseek: BrainCircuit,
};

type AgentInstance = {
  id: string;
  name: string;
  runtimeKey: string;
  runtimeName: string;
  status: string;
  organizationName: string;
  preview?: boolean;
};

/**
 * Prepared agent card: name, runtime, status and assigned organization, plus the
 * configure / assign / disconnect actions. Rendered from `agents` — empty today
 * because there is no connected-agents backend, so only the preview card shows.
 */
function AgentInstanceCard({ t, agent }: { t: HomeCopy; agent: AgentInstance }) {
  const a = t.agents;

  return (
    <GlassPanel
      className={cn('flex flex-col gap-3 p-4', agent.preview && 'border-dashed bg-surface/30')}
      showBrandLine={!agent.preview}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-raised">
            <PlugZap size={13} className="text-brand" aria-hidden />
          </div>
          <h4 className="truncate font-heading text-sm text-foreground">{agent.name}</h4>
        </div>
        <span
          className={cn(
            'shrink-0 rounded-full border px-2 py-0.5 font-heading text-[9px] uppercase tracking-wide',
            agent.preview
              ? 'border-border/70 bg-surface/40 text-muted-foreground'
              : 'border-brand/30 bg-brand/10 text-brand'
          )}
        >
          {agent.preview ? t.common.preview : agent.status}
        </span>
      </div>

      <dl className="space-y-1 text-[11px]">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{a.fields.runtime}</dt>
          <dd className="truncate text-foreground/85">{agent.runtimeName}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{a.fields.status}</dt>
          <dd className="truncate text-foreground/85">
            {agent.preview ? a.notConnected : agent.status}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">{a.fields.organization}</dt>
          <dd className="truncate text-foreground/85">{agent.organizationName}</dd>
        </div>
      </dl>

      <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
        <PendingActionButton icon={Settings2} label={a.actions.configure} hint={a.actionPending} />
        <PendingActionButton icon={Building2} label={a.actions.assign} hint={a.actionPending} />
        <PendingActionButton icon={PlugZap} label={a.actions.disconnect} hint={a.actionPending} />
      </div>
    </GlassPanel>
  );
}

export function ConnectedAgentsPanel({ t }: { t: HomeCopy }) {
  const a = t.agents;
  const agents: AgentInstance[] = [];

  return (
    <section className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h2 className={cn(avrilTypography.section, 'text-lg md:text-xl')}>{a.title}</h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">{a.subtitle}</p>
        </div>
        <PendingActionButton
          icon={Plus}
          label={a.connect}
          hint={a.actionPending}
          variant="primary"
          className="shrink-0"
        />
      </div>

      <div className="space-y-3">
        <div className="space-y-0.5">
          <h3 className="font-heading text-xs uppercase tracking-[0.12em] text-brand">
            {a.runtimesTitle}
          </h3>
          <p className="text-[11px] text-muted-foreground">{a.runtimesSubtitle}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {a.items.map((item) => {
            const Icon = AGENT_ICONS[item.key] ?? Terminal;
            return (
              <GlassPanel key={item.key} className="flex items-start gap-3 p-4" showBrandLine={false}>
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-raised">
                  <Icon size={15} className="text-brand" aria-hidden />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <h4 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{item.name}</h4>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {item.description}
                  </p>
                </div>
              </GlassPanel>
            );
          })}
        </div>
      </div>

      <div className="space-y-3">
        <div className="space-y-0.5">
          <h3 className="font-heading text-xs uppercase tracking-[0.12em] text-brand">
            {a.instancesTitle}
          </h3>
          <p className="text-[11px] text-muted-foreground">{a.instancesSubtitle}</p>
        </div>

        {agents.length > 0 ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {agents.map((agent) => (
              <AgentInstanceCard key={agent.id} t={t} agent={agent} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <AgentInstanceCard
              t={t}
              agent={{
                id: 'preview',
                name: '—',
                runtimeKey: 'openclaw',
                runtimeName: '—',
                status: t.agents.notConnected,
                organizationName: t.agents.noOrganization,
                preview: true,
              }}
            />
            <GlassPanel className="flex flex-col justify-center gap-2 p-5 sm:col-span-1 xl:col-span-2">
              <h4 className={cn(avrilTypography.card, 'text-sm text-foreground')}>{a.emptyTitle}</h4>
              <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">{a.emptyBody}</p>
            </GlassPanel>
          </div>
        )}
      </div>

      <p className="rounded-xl border border-border/60 bg-surface/40 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
        {a.pending}
      </p>
    </section>
  );
}

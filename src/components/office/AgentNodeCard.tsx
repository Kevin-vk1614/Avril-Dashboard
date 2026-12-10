'use client';

import { cn } from '@/lib/utils';

type AgentNode = {
  _id: string;
  agentKey: string;
  parentAgentKey?: string;
  name: string;
  role?: string;
  status: 'spawning' | 'idle' | 'working' | 'blocked' | 'completed' | 'error';
  x?: number;
  y?: number;
};

const STATUS_LABELS: Record<AgentNode['status'], string> = {
  spawning: 'Iniciando',
  idle: 'Disponible',
  working: 'Trabajando',
  blocked: 'Requiere aprobación',
  completed: 'Completado',
  error: 'Error',
};

const STATUS_STYLES: Record<AgentNode['status'], string> = {
  spawning: 'bg-blue-400',
  idle: 'bg-slate-400',
  working: 'bg-emerald-400 animate-pulse',
  blocked: 'bg-amber-400 animate-pulse',
  completed: 'bg-cyan-400',
  error: 'bg-rose-400 animate-pulse',
};

export default function AgentNodeCard({
  agent,
  selected,
  onClick,
  lastActivity,
  variant = 'absolute',
}: {
  agent: AgentNode;
  selected?: boolean;
  onClick?: () => void;
  lastActivity?: string;
  /** `panel` conserva la tarjeta en el flujo; `absolute` mantiene el uso espacial previo. */
  variant?: 'absolute' | 'panel';
}) {
  const isPanel = variant === 'panel';
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        isPanel
          ? 'glass w-full rounded-xl px-3 py-2 text-left smooth-transition'
          : 'absolute glass min-w-[170px] max-w-[220px] rounded-xl px-3 py-2 text-left smooth-transition',
        selected ? 'ring-2 ring-accent' : 'hover:ring-1 hover:ring-white/20'
      )}
      style={isPanel ? undefined : { left: agent.x ?? 0, top: agent.y ?? 0 }}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-sm font-semibold text-white">{agent.name}</p>
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_STYLES[agent.status]}`} />
      </div>
      <p className="mt-0.5 truncate text-[11px] text-muted">{agent.role || 'Agent'}</p>
      <p className="mt-0.5 truncate text-[10px] text-muted/70">
        {STATUS_LABELS[agent.status]} · {agent.agentKey}
      </p>
      {lastActivity ? (
        <p className="mt-1 line-clamp-2 text-[10px] text-muted">{lastActivity}</p>
      ) : null}
    </button>
  );
}

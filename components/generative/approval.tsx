'use client';

import { useEffect, useState } from 'react';
import type { ApprovalBlock } from '@/src/modules/generativeUi/schema';
import { cn } from '@/lib/utils';
import { BlockShell } from './block-shell';
import { ToneChip } from './tones';
import { useGenUiActions } from './actions-context';

/**
 * Tarjeta de aprobación vinculada a una propuesta REAL del servidor.
 *
 * El estado no se guarda en el bloque: se deriva de las propuestas pendientes
 * que devuelve `GET /api/orchestration/agent-chat`. Si la propuesta ya no está
 * pendiente (ejecutada, cancelada o caducada), la tarjeta queda informativa.
 */
export function ApprovalCard({ block }: { block: ApprovalBlock }) {
  const actions = useGenUiActions();
  const { proposalId, tool, summary, expiresAt, destructive, missionBudget, missionObjective, missionCriteria } = block.props;
  const [budget, setBudget] = useState<number>(missionBudget ?? 0);
  useEffect(() => {
    if (typeof missionBudget === 'number') setBudget(missionBudget);
  }, [missionBudget]);
  const budgetValid = typeof missionBudget !== 'number' || (Number.isFinite(budget) && budget >= 4_000 && budget <= 4_000_000);

  const known = actions?.pendingProposalIds !== null && actions?.pendingProposalIds !== undefined;
  const pending = known ? Boolean(actions?.pendingProposalIds?.has(proposalId)) : false;
  const expired = typeof expiresAt === 'number' && expiresAt < Date.now();
  const busy = actions?.busyProposalId === proposalId;
  const actionable = known && pending && !expired && !busy && budgetValid;

  const status = expired
    ? { label: 'Caducada', tone: 'neutral' as const }
    : !known
      ? { label: 'Verificando…', tone: 'neutral' as const }
      : pending
        ? { label: 'Pendiente', tone: 'warning' as const }
        : { label: 'Resuelta o sin acciones pendientes', tone: 'neutral' as const };

  return (
    <BlockShell
      title={block.props.title}
      sources={block.sources}
      accent={destructive ? 'danger' : 'approval'}
      className={destructive ? 'bg-danger-soft/40' : 'bg-approval-soft/40'}
    >
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <ToneChip tone={status.tone}>{status.label}</ToneChip>
        <span className="font-mono text-[9px] text-muted-foreground">{tool}</span>
        {typeof expiresAt === 'number' && (
          <span className="text-[9px] text-muted-foreground">
            · Válida hasta {new Date(expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      <p className="mt-1.5 whitespace-pre-wrap text-[11px] leading-relaxed text-foreground/90">{summary}</p>

      {typeof missionBudget === 'number' ? (
        <div className="mt-2 space-y-1 rounded-lg border border-border/50 bg-background/30 p-2">
          {missionObjective ? (
            <p className="text-[10px] text-muted-foreground">
              <span className="font-medium text-foreground/90">Objetivo:</span> {missionObjective.slice(0, 300)}
            </p>
          ) : null}
          {missionCriteria?.length ? (
            <p className="text-[10px] text-muted-foreground">
              <span className="font-medium text-foreground/90">Criterios:</span> {missionCriteria.slice(0, 4).join(' · ')}
            </p>
          ) : null}
          <label className="block text-[10px] text-muted-foreground">
            Tope de tokens a autorizar (editable)
            <input
              type="number"
              min={4_000}
              max={4_000_000}
              step={1_000}
              value={budget}
              disabled={!pending || expired || busy}
              onChange={(event) => setBudget(Number(event.target.value))}
              className="mt-0.5 w-full rounded border border-border/60 bg-background/60 px-2 py-1 text-[11px] text-foreground"
            />
          </label>
          <p className="text-[9px] text-muted-foreground">La misión no existe hasta que confirmes. El modelo no puede ampliar este tope.</p>
        </div>
      ) : null}

      {actionable || busy ? (
        <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label="Propuesta de acción">
          <button
            type="button"
            onClick={() =>
              actions?.onConfirmProposal(
                proposalId,
                typeof missionBudget === 'number' ? { budget: Math.trunc(budget) } : undefined
              )
            }
            disabled={!actionable}
            className={cn(
              'rounded-full border px-3 py-1 font-heading text-[11px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50',
              destructive ? 'border-danger bg-danger' : 'border-approval bg-approval'
            )}
          >
            {busy ? 'Ejecutando…' : 'Confirmar'}
          </button>
          <button
            type="button"
            onClick={() => actions?.onCancelProposal(proposalId)}
            disabled={!actionable}
            className="rounded-full border border-neutral-line bg-neutral-soft px-3 py-1 text-[11px] text-neutral-text transition-opacity hover:opacity-80 disabled:opacity-50"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[9px] text-muted-foreground">
          {expired
            ? 'Esta propuesta caducó; pide una nueva al agente.'
            : pending
              ? 'Esperando al servidor…'
              : 'No hay acciones pendientes para esta propuesta.'}
        </p>
      )}
    </BlockShell>
  );
}

'use client';

import { useRef, useState } from 'react';
import { Check, CircleAlert, Loader2, Sparkles } from 'lucide-react';
import type { TeamPickerBlock } from '@/src/modules/generativeUi/schema';
import { activateNativeAgents, type NativeAgentActivationOutcome, type TeamActivationKind } from '@/src/lib/activateNativeAgents';
import { useGenUiActions } from './actions-context';
import { BlockShell } from './block-shell';

/**
 * Selección de equipo desde el chat. No ejecuta nada por sí sola: el clic del
 * usuario llama al endpoint existente de Team y, si hay éxito, continúa el hilo
 * hacia intenciones y planificación.
 */
export function TeamPicker({ block }: { block: TeamPickerBlock }) {
  const actions = useGenUiActions();
  const active = new Set(actions?.activeAgentKeys ?? []);
  const [selected, setSelected] = useState<TeamActivationKind[]>([]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<NativeAgentActivationOutcome | null>(null);
  const continuedRef = useRef(false);

  const inactiveOptions = block.props.options.filter((option) => !active.has(option.key));
  const activeOptions = block.props.options.filter((option) => active.has(option.key));
  const canContinue = Boolean(actions?.sessionId) && !busy;

  async function activate() {
    if (!actions?.sessionId || busy || continuedRef.current) return;
    const keys = selected.filter((key) => !active.has(key));
    setBusy(true);
    setOutcome(null);
    try {
      const result = await activateNativeAgents(actions.sessionId, keys);
      setOutcome(result);
      const ready = [...result.activated, ...result.alreadyActive];
      if (ready.length && !continuedRef.current) {
        continuedRef.current = true;
        actions.onTeamActivated(ready);
      }
    } finally {
      setBusy(false);
    }
  }

  function continueWithActive() {
    if (!actions || busy || continuedRef.current) return;
    const keys = activeOptions.map((option) => option.key);
    if (!keys.length) return;
    continuedRef.current = true;
    actions.onTeamActivated(keys);
  }

  return (
    <BlockShell
      title={block.props.title}
      subtitle={block.props.subtitle}
      sources={block.sources}
    >
      <div className="mt-2 space-y-1.5">
        {block.props.options.map((option) => {
          const isActive = active.has(option.key);
          const checked = isActive || selected.includes(option.key);
          return (
            <label
              key={option.key}
              className="flex cursor-pointer items-start gap-2 rounded-lg border border-border/40 px-2 py-1.5 hover:border-border"
            >
              <input
                type="checkbox"
                className="mt-0.5"
                checked={checked}
                disabled={isActive || busy}
                onChange={() =>
                  setSelected((current) =>
                    current.includes(option.key)
                      ? current.filter((key) => key !== option.key)
                      : [...current, option.key]
                  )
                }
              />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-foreground">
                  {option.name}
                  {option.recommended && (
                    <span className="inline-flex items-center gap-0.5 rounded-full border border-brand/30 bg-brand/10 px-1.5 py-0.5 text-[9px] text-brand">
                      <Sparkles size={9} aria-hidden /> recomendado
                    </span>
                  )}
                  {isActive && (
                    <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-1.5 py-0.5 text-[9px] text-emerald-200">
                      <Check size={9} aria-hidden /> activo
                    </span>
                  )}
                </span>
                {option.reason && <span className="mt-0.5 block text-[10px] text-muted-foreground">{option.reason}</span>}
              </span>
            </label>
          );
        })}
      </div>

      {outcome && (
        <div className="mt-2 space-y-1 text-[10px]">
          {outcome.activated.length > 0 && (
            <p className="text-emerald-200">Activados: {outcome.activated.join(', ')}.</p>
          )}
          {outcome.alreadyActive.length > 0 && (
            <p className="text-muted-foreground">Ya estaban activos: {outcome.alreadyActive.join(', ')}.</p>
          )}
          {outcome.failed.length > 0 && (
            <p className="flex items-start gap-1 text-rose-200">
              <CircleAlert size={11} className="mt-0.5 shrink-0" aria-hidden />
              <span>{outcome.failed.map((failure) => `${failure.key}: ${failure.error}`).join(' · ')}</span>
            </p>
          )}
        </div>
      )}

      {inactiveOptions.length > 0 ? (
        <>
          <p className="mt-2 text-[9px] text-muted-foreground">
            La activación incluye la capacidad existente de lectura web (`fetch_url`) para investigar con fuentes públicas; no habilita escrituras externas.
          </p>
          <button
            type="button"
            onClick={() => void activate()}
            disabled={!canContinue || selected.length === 0}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy && <Loader2 size={11} className="animate-spin" aria-hidden />}
            {busy ? 'Activando…' : 'Activar y continuar'}
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={continueWithActive}
          disabled={!canContinue}
          className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-brand/40 bg-brand/15 px-3 py-1 text-[11px] text-brand disabled:cursor-not-allowed disabled:opacity-40"
        >
          Continuar con intenciones y plan
        </button>
      )}

      {!actions?.sessionId && (
        <p className="mt-2 text-[10px] text-muted-foreground">No hay una sesión activa para activar el equipo.</p>
      )}
    </BlockShell>
  );
}

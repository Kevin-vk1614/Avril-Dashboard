'use client';

import { createContext, useContext } from 'react';

export type GenUiActions = {
  /** null = todavía no sabemos qué propuestas siguen pendientes. */
  pendingProposalIds: Set<string> | null;
  busyProposalId: string | null;
  onConfirmProposal: (proposalId: string, overrides?: { budget?: number }) => void;
  onCancelProposal: (proposalId: string) => void;
  /** Sesión activa para acciones acotadas, como activar el equipo desde el chat. */
  sessionId: string | null;
  /** Agentes ya activos, para no ofrecer duplicados en `team_picker`. */
  activeAgentKeys: string[];
  /** Tras activar, el chat continúa con intenciones y planificación. */
  onTeamActivated: (keys: string[]) => void;
};

const GenUiActionsContext = createContext<GenUiActions | null>(null);

export function GenUiActionsProvider({
  value,
  children,
}: {
  value: GenUiActions;
  children: React.ReactNode;
}) {
  return <GenUiActionsContext.Provider value={value}>{children}</GenUiActionsContext.Provider>;
}

export function useGenUiActions(): GenUiActions | null {
  return useContext(GenUiActionsContext);
}

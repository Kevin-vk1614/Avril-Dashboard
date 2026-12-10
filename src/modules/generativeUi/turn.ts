/**
 * Generative UI · composición del documento de un turno.
 *
 * Regla clave: las tarjetas de aprobación NO las escribe el modelo. Cuando el
 * turno crea una propuesta real (`agentToolProposals`), el servidor inyecta el
 * bloque `approval` con el `proposalId` verdadero.
 */
import {
  GENUI_MAX_BLOCKS,
  teamPickerPropsSchema,
  GENUI_MAX_BYTES,
  approvalPropsSchema,
  genUiByteLength,
  genUiDocumentSchema,
} from './schema.ts';
import type { GenUiBlock, GenUiDocument, GenUiModelBlock } from './schema.ts';

export type TurnProposalForUi = {
  id: string;
  tool: string;
  summary: string;
  expiresAt?: number;
  /** C2 — datos editables de una misión antes de aprobar. */
  mission?: {
    budget: number;
    objective: string;
    criteria: string[];
  } | null;
};

const APPROVAL_TITLES: Record<string, string> = {
  assign_activity: 'Asignar una actividad',
  request_control: 'Solicitar control del agente',
  set_my_intention: 'Cambiar la intención del agente',
  propose_mission: 'Crear misión y autorizar presupuesto',
  data_create_collection: 'Crear colección de datos',
};

export function approvalTitleForTool(tool: string): string {
  return APPROVAL_TITLES[tool] ?? `Confirmar ${tool}`;
}

function uniqueApprovalId(blocks: GenUiBlock[]): string {
  if (!blocks.some((block) => block.id === 'approval')) return 'approval';
  let index = 1;
  while (blocks.some((block) => block.id === `approval_${index}`)) index += 1;
  return `approval_${index}`;
}

/**
 * Une los bloques válidos del modelo con la aprobación real (si existe),
 * respeta los topes y devuelve un documento listo para `messages.meta.genui`.
 */
export function buildTurnGenUi(input: {
  blocks: GenUiModelBlock[];
  proposal?: TurnProposalForUi | null;
  /** C4 — tarjeta de equipo inyectada por estado cuando el modelo no la emitió. */
  teamPicker?: {
    title: string;
    subtitle?: string;
    options: Array<{ key: 'support' | 'b2b' | 'prospecting' | 'marketing' | 'research'; name: string; reason?: string; recommended?: boolean }>;
  } | null;
  rejected?: number;
}): { doc: GenUiDocument | null; rejected: number } {
  const blocks: GenUiBlock[] = [...input.blocks];
  let rejected = input.rejected ?? 0;

  // Las tarjetas inyectadas por el servidor no se descartan por el tope.
  const reserved = (input.proposal ? 1 : 0) + (input.teamPicker ? 1 : 0);
  const modelLimit = Math.max(0, GENUI_MAX_BLOCKS - reserved);
  while (blocks.length > modelLimit) {
    blocks.pop();
    rejected += 1;
  }

  if (input.teamPicker) {
    const parsedPicker = teamPickerPropsSchema.safeParse(input.teamPicker);
    if (parsedPicker.success) {
      const idBase = 'equipo';
      let id = idBase;
      let index = 1;
      while (blocks.some((block) => block.id === id)) {
        id = `${idBase}_${index}`;
        index += 1;
      }
      blocks.push({ id, type: 'team_picker', props: parsedPicker.data });
    } else {
      rejected += 1;
    }
  }

  if (input.proposal) {
    const approval = approvalPropsSchema.safeParse({
      proposalId: input.proposal.id,
      tool: input.proposal.tool,
      title: approvalTitleForTool(input.proposal.tool),
      summary: input.proposal.summary,
      ...(typeof input.proposal.expiresAt === 'number' ? { expiresAt: input.proposal.expiresAt } : {}),
      ...(input.proposal.mission
        ? {
            missionBudget: input.proposal.mission.budget,
            missionObjective: input.proposal.mission.objective,
            missionCriteria: input.proposal.mission.criteria,
          }
        : {}),
      destructive: input.proposal.tool === 'request_control',
    });
    if (approval.success) {
      blocks.push({ id: uniqueApprovalId(blocks), type: 'approval', props: approval.data });
    } else {
      rejected += 1;
    }
  }

  const document: { v: 1; blocks: GenUiBlock[] } = { v: 1, blocks };
  while (blocks.length > 0 && genUiByteLength(document) > GENUI_MAX_BYTES) {
    // Recorta primero bloques del modelo; la aprobación se conserva.
    let removeAt = -1;
    for (let index = blocks.length - 1; index >= 0; index -= 1) {
      if (blocks[index].type !== 'approval') {
        removeAt = index;
        break;
      }
    }
    if (removeAt === -1) break;
    blocks.splice(removeAt, 1);
    rejected += 1;
  }

  if (blocks.length === 0) return { doc: null, rejected };

  const parsed = genUiDocumentSchema.safeParse(document);
  if (!parsed.success) return { doc: null, rejected: rejected + 1 };
  return { doc: parsed.data, rejected };
}

/**
 * Confirmar/cancelar una propuesta es una mutación: exige `operator` o más.
 * La comprobación real vive en el route handler; este helper es la misma regla
 * compartida con los tests.
 */
export function canDecideProposals(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin' || role === 'operator';
}

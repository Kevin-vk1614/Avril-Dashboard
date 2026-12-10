/**
 * Generative UI · extracción del bloque ```ui desde el texto del modelo.
 *
 * El bloque es un documento JSON (`{v, blocks}`) dentro de un fence. Es el
 * mismo patrón que ya usa `toolProtocol.ts` para las herramientas: nada se
 * ejecuta ni se muestra si no valida.
 */
import {
  GENUI_MAX_BLOCKS,
  parseModelGenUiBlock,
} from './schema.ts';
import type { GenUiModelBlock } from './schema.ts';

const UI_FENCE = /```ui[ \t]*\r?\n([\s\S]*?)```/gi;
const UI_FENCE_OPEN = /```ui[ \t]*\r?\n/i;

export type ExtractedGenUi = {
  blocks: GenUiModelBlock[];
  rejected: number;
};

/**
 * JSON.parse tolerante a dos fallos típicos del modelo dentro del fence:
 * BOM/ruido alrededor y caracteres de control crudos dentro de strings.
 */
function parseUiJson(source: string): unknown {
  const trimmed = source.replace(/^\uFEFF/, '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // segundo intento: recorta al objeto exterior y normaliza control chars
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  const slice = trimmed.slice(start, end + 1).replace(/[\u0000-\u001F]+/g, ' ');
  try {
    return JSON.parse(slice);
  } catch {
    return null;
  }
}

/**
 * Extrae todos los bloques `ui` del texto. Tolera fences repetidos, JSON roto
 * y bloques inválidos: se descartan uno a uno y se cuentan en `rejected`.
 */
export function extractGenUi(rawText: string): ExtractedGenUi {
  const text = String(rawText ?? '');
  const blocks: GenUiModelBlock[] = [];
  const seen = new Set<string>();
  let rejected = 0;

  UI_FENCE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = UI_FENCE.exec(text)) !== null) {
    const parsed = parseUiJson(match[1]);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      rejected += 1;
      continue;
    }

    const rawBlocks = (parsed as { blocks?: unknown }).blocks;
    if (!Array.isArray(rawBlocks)) {
      rejected += 1;
      continue;
    }

    for (const rawBlock of rawBlocks) {
      if (blocks.length >= GENUI_MAX_BLOCKS) {
        rejected += 1;
        continue;
      }
      const result = parseModelGenUiBlock(rawBlock);
      if (!result.ok) {
        rejected += 1;
        continue;
      }
      if (seen.has(result.value.id)) {
        rejected += 1;
        continue;
      }
      seen.add(result.value.id);
      blocks.push(result.value);
    }
  }

  return { blocks, rejected };
}

/**
 * Quita los fences `ui` del texto visible. También recorta un fence sin cierre
 * para que el usuario nunca vea JSON crudo.
 */
export function stripGenUiBlocks(rawText: string): string {
  let text = String(rawText ?? '').replace(/```ui[ \t]*\r?\n[\s\S]*?```/gi, '');
  const unterminated = text.search(UI_FENCE_OPEN);
  if (unterminated !== -1) text = text.slice(0, unterminated);
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

/** true si el texto contiene al menos un fence `ui` (aunque sea inválido). */
export function hasGenUiFence(rawText: string): boolean {
  UI_FENCE_OPEN.lastIndex = 0;
  return UI_FENCE_OPEN.test(String(rawText ?? ''));
}

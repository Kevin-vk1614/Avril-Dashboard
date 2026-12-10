'use client';

import { useMemo } from 'react';
import { parseGenUiDocument } from '@/src/modules/generativeUi/schema';
import { BlockView } from './registry';

/**
 * Renderiza `messages.meta.genui`. Vuelve a validar con Zod en el cliente
 * (defensa en profundidad): si el documento no es válido no se pinta nada, y
 * nunca se muestra JSON crudo al usuario.
 */
export function GeneratedBlocks({ doc }: { doc: unknown }) {
  const parsed = useMemo(() => parseGenUiDocument(doc), [doc]);
  if (!parsed.ok) return null;

  return (
    <div className="mt-2 space-y-2" data-genui="1">
      {parsed.value.blocks.map((block) => (
        <BlockView key={block.id} block={block} />
      ))}
    </div>
  );
}

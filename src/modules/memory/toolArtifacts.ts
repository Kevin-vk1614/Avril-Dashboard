/**
 * Artefactos de resultados de herramientas (I02 endurecido).
 *
 * Regla: un resultado voluminoso NUNCA se pierde y NUNCA se inyecta completo.
 * El original se sube a `_storage` de Convex (aislado por chat/sesión/agente) y
 * el contexto recibe un preview corto + una `ref` que el agente puede leer por
 * slices con la tool `read_artifact`.
 *
 * Server-only: usa Convex y `node:crypto`.
 */
import { createHash } from 'node:crypto';
import type { MemoryConfig } from './config.ts';
import { estimateTokens } from './context.ts';
import {
  createToolArtifactUpload,
  getToolArtifactRef,
  readToolArtifactStorage,
} from '../../lib/convexServer.ts';

export type StoredToolArtifact = {
  storageId: string;
  sha256: string;
  bytes: number;
  preview: string;
};

export type ToolArtifactScope = {
  chatId: string;
  sessionId: string;
  agentKey: string;
};

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

export function artifactPreview(text: string, maxChars: number): string {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  const max = Math.max(120, Math.trunc(maxChars));
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/**
 * Guarda el resultado completo si excede el umbral configurado.
 * Devuelve `null` cuando el resultado es pequeño y cabe tal cual en el contexto.
 */
export async function storeToolArtifact(input: {
  content: string;
  scope: ToolArtifactScope;
  config: MemoryConfig;
}): Promise<StoredToolArtifact | null> {
  const content = String(input.content ?? '');
  if (!content.trim()) return null;

  const tokens = estimateTokens(content);
  // El llamador decide; este umbral es la última barrera para no archivar ruido.
  const minTokens = Math.min(input.config.artifactThresholdTokens, input.config.observationMaxTokens);
  if (tokens <= minTokens) return null;

  const bytes = Buffer.byteLength(content, 'utf8');
  const sha256 = sha256Hex(content);

  const uploadUrl = await createToolArtifactUpload(input.scope);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  let res: Response;
  try {
    res = await fetch(uploadUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: content,
      cache: 'no-store',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
  if (!res.ok) {
    throw new Error(`No se pudo subir el artefacto (${res.status}).`);
  }

  const payload = (await res.json().catch(() => null)) as { storageId?: unknown } | null;
  const storageId = typeof payload?.storageId === 'string' ? payload.storageId : '';
  if (!storageId) throw new Error('Convex no devolvió storageId para el artefacto.');

  return {
    storageId,
    sha256,
    bytes,
    preview: artifactPreview(content, input.config.artifactPreviewChars),
  };
}

export type ToolArtifactSlice = {
  content: string;
  offset: number;
  limit: number;
  totalChars: number;
  nextOffset: number;
  done: boolean;
  ref: string;
  tool: string;
  sha256: string | null;
  bytes: number | null;
};

/**
 * Lee un slice exacto de un artefacto. Primero valida la `ref` en Convex
 * (chat/sesión/agente); el `storageId` no viene del modelo.
 */
export async function readToolArtifact(input: {
  scope: ToolArtifactScope;
  ref: string;
  offset?: number;
  limit?: number;
}): Promise<ToolArtifactSlice> {
  const ref = String(input.ref ?? '').trim();
  if (!ref) throw new Error('Falta la referencia del artefacto (ref).');

  const meta = await getToolArtifactRef({ ...input.scope, ref });
  const offset = Math.max(0, Math.trunc(input.offset ?? 0));
  const limit = Math.max(200, Math.min(Math.trunc(input.limit ?? 2_000), 8_000));

  const slice = await readToolArtifactStorage({ storageId: meta.storageId, offset, limit });

  return {
    ...slice,
    ref,
    tool: meta.tool,
    sha256: meta.sha256,
    bytes: meta.bytes,
  };
}

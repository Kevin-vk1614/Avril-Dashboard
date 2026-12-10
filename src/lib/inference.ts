/**
 * Proveedor de inferencia genérico, compatible con la API de OpenAI
 * (`POST {baseUrl}/chat/completions`).
 *
 * Configuración por entorno (solo servidor):
 *   INFERENCE_BASE_URL   p. ej. https://api.openai.com/v1  (o .../v1/chat/completions)
 *   INFERENCE_API_KEY    Bearer token
 *   INFERENCE_MODEL      Model ID (p. ej. gpt-4o-mini, nvidia/..., venice-uncensored)
 *   INFERENCE_TEMPERATURE opcional (default 0.45)
 *   INFERENCE_TIMEOUT_MS  opcional (default 60000)
 *
 * `resolveAutoInferenceConfig()` es la ÚNICA fuente de verdad para "Auto":
 * Venice/DeepSeek primero (proveedor por defecto de Avril) y el proveedor
 * genérico OpenAI-compatible después. La compactación de I02 usa la misma
 * resolución, para que un despliegue DeepSeek/NIM no dependa de Venice.
 */

import { resolveVeniceModel } from './veniceModel.ts';

export type ChatMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

export type InferenceConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type InferenceConfigResult =
  | { ok: true; config: InferenceConfig }
  | { ok: false; missing: string[] };

/** Tokens reales reportados por el proveedor (`usage`). */
export type InferenceUsage = {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  /** Tokens de prompt servidos desde caché, cuando el proveedor lo informa. */
  cachedTokens?: number;
};

export type InferenceProviderKey = 'venice' | 'generic';

export type ResolvedInferenceConfig =
  | { ok: true; provider: InferenceProviderKey; config: InferenceConfig; label: string }
  | { ok: false; missing: string[] };

export type NativeToolCall = {
  id: string;
  name: string;
  /** Argumentos ya parseados; si el JSON fue inválido, queda `{ __raw: string }`. */
  args: unknown;
};

export type NativeToolDefinition = {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type InferenceResult =
  | { ok: true; text: string; toolCalls?: NativeToolCall[]; usage?: InferenceUsage }
  | {
      ok: false;
      code: 'INFERENCE_TIMEOUT' | 'INFERENCE_ERROR';
      message: string;
      retryable: boolean;
      /** Uso real cuando el proveedor respondió pero sin texto útil. */
      usage?: InferenceUsage;
    };

export function readInferenceConfig(): InferenceConfigResult {
  const baseUrl = process.env.INFERENCE_BASE_URL?.trim() ?? '';
  const apiKey = process.env.INFERENCE_API_KEY?.trim() ?? '';
  const model = process.env.INFERENCE_MODEL?.trim() ?? '';

  const missing: string[] = [];
  if (!baseUrl) missing.push('INFERENCE_BASE_URL');
  if (!apiKey) missing.push('INFERENCE_API_KEY');
  if (!model) missing.push('INFERENCE_MODEL');
  if (missing.length > 0) return { ok: false, missing };

  return { ok: true, config: { baseUrl, apiKey, model } };
}

export function hasInferenceConfig(): boolean {
  return readInferenceConfig().ok;
}

/**
 * Venice (DeepSeek por defecto). Acepta `VENICE_INFERENCE_KEY` o la admin key
 * que ya usaba el Dashboard; la URL puede venir con o sin `/chat/completions`.
 */
export function readVeniceConfig(): InferenceConfigResult {
  const apiKey = process.env.VENICE_INFERENCE_KEY?.trim() || process.env.VENICE_ADMIN_KEY?.trim() || '';
  if (!apiKey) return { ok: false, missing: ['VENICE_INFERENCE_KEY'] };

  return {
    ok: true,
    config: {
      baseUrl: process.env.VENICE_INFERENCE_URL?.trim() || 'https://api.venice.ai/api/v1',
      apiKey,
      model: resolveVeniceModel(),
    },
  };
}

export function hasVeniceConfig(): boolean {
  return readVeniceConfig().ok;
}

/**
 * Resolución de "Auto": Venice/DeepSeek es el proveedor predeterminado de Avril;
 * si no está configurado, se usa el proveedor genérico OpenAI-compatible.
 * Devuelve los nombres exactos que faltan para que el error sea accionable.
 */
export function resolveAutoInferenceConfig(): ResolvedInferenceConfig {
  const venice = readVeniceConfig();
  if (venice.ok) {
    return {
      ok: true,
      provider: 'venice',
      config: venice.config,
      label: `Venice · ${venice.config.model}`,
    };
  }

  const generic = readInferenceConfig();
  if (generic.ok) {
    return {
      ok: true,
      provider: 'generic',
      config: generic.config,
      label: `OpenAI-compatible · ${generic.config.model}`,
    };
  }

  return {
    ok: false,
    missing: [...new Set([...venice.missing, ...generic.missing])],
  };
}

/** Acepta base `https://host/v1` y también la URL completa de chat completions. */
export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function inferenceTemperature(): number {
  const raw = Number(process.env.INFERENCE_TEMPERATURE ?? '0.45');
  if (!Number.isFinite(raw)) return 0.45;
  return Math.min(2, Math.max(0, raw));
}

function inferenceTimeoutMs(): number {
  const raw = Number(process.env.INFERENCE_TIMEOUT_MS ?? '60000');
  if (!Number.isFinite(raw) || raw < 1000) return 60000;
  return Math.min(180000, Math.trunc(raw));
}

/** Normaliza el bloque `usage` de proveedores OpenAI-compatible. */
export function extractUsage(data: unknown): InferenceUsage | undefined {
  if (!data || typeof data !== 'object') return undefined;
  const raw = (data as Record<string, unknown>).usage;
  if (!raw || typeof raw !== 'object') return undefined;
  const usage = raw as Record<string, unknown>;

  const read = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;

  const promptTokens = read(usage.prompt_tokens ?? usage.input_tokens);
  const completionTokens = read(usage.completion_tokens ?? usage.output_tokens);
  const totalTokens = read(usage.total_tokens) || promptTokens + completionTokens;
  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) return undefined;

  const details = usage.prompt_tokens_details;
  const cachedTokens = read(
    (details && typeof details === 'object'
      ? (details as Record<string, unknown>).cached_tokens
      : undefined) ?? usage.cached_tokens
  );

  return {
    promptTokens,
    completionTokens,
    totalTokens,
    ...(cachedTokens > 0 ? { cachedTokens } : {}),
  };
}

export function extractToolCalls(data: unknown): NativeToolCall[] {
  if (!data || typeof data !== 'object') return [];
  const record = data as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || !choices.length) return [];
  const message = (choices[0] as Record<string, unknown>)?.message as Record<string, unknown> | undefined;
  const rawCalls = message?.tool_calls;
  if (!Array.isArray(rawCalls)) return [];
  const calls: NativeToolCall[] = [];
  for (const raw of rawCalls) {
    if (!raw || typeof raw !== 'object') continue;
    const call = raw as Record<string, unknown>;
    const fn = call.function as Record<string, unknown> | undefined;
    const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
    if (!name) continue;
    const rawArgs = fn?.arguments;
    let args: unknown = {};
    if (typeof rawArgs === 'string' && rawArgs.trim()) {
      try {
        args = JSON.parse(rawArgs);
      } catch {
        args = { __raw: rawArgs };
      }
    } else if (rawArgs && typeof rawArgs === 'object') {
      args = rawArgs;
    }
    calls.push({
      id: typeof call.id === 'string' && call.id ? call.id : `call_${calls.length + 1}`,
      name,
      args,
    });
  }
  return calls;
}

function extractText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const record = data as Record<string, unknown>;
  const choices = record.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const message = (choices[0] as Record<string, unknown>)?.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === 'string' && content.trim()) return content.trim();
    if (Array.isArray(content)) {
      const joined = content
        .map((part) =>
          part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string'
            ? String((part as Record<string, unknown>).text)
            : '',
        )
        .join('')
        .trim();
      if (joined) return joined;
    }
  }
  for (const key of ['reply', 'text', 'message'] as const) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export async function callOpenAICompatible(input: {
  config: InferenceConfig;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  tools?: NativeToolDefinition[];
  parallelToolCalls?: boolean;
  /** Fuerza una tool concreta (tool_choice). Solo para guardas de cierre. */
  toolChoice?: unknown;
}): Promise<InferenceResult> {
  const timeoutMs = Math.min(180000, Math.max(1000, input.timeoutMs ?? inferenceTimeoutMs()));
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(chatCompletionsUrl(input.config.baseUrl), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.config.apiKey}`,
      },
      body: JSON.stringify({
        model: input.config.model,
        messages: input.messages,
        temperature: input.temperature ?? inferenceTemperature(),
        ...(input.maxTokens && input.maxTokens > 0 ? { max_tokens: input.maxTokens } : {}),
        ...(input.tools?.length
          ? { tools: input.tools, tool_choice: input.toolChoice ?? 'auto' }
          : {}),
        ...(input.tools?.length && input.parallelToolCalls !== undefined
          ? { parallel_tool_calls: input.parallelToolCalls }
          : {}),
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    const rawBody = await res.text().catch(() => '');
    if (!res.ok) {
      return {
        ok: false,
        code: 'INFERENCE_ERROR',
        message: `Inference respondió ${res.status}${rawBody ? `: ${rawBody.slice(0, 180)}` : ''}`,
        retryable: res.status >= 500 || res.status === 429,
      };
    }

    let data: unknown = null;
    try {
      data = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      return {
        ok: false,
        code: 'INFERENCE_ERROR',
        message: 'Inference devolvió un cuerpo que no es JSON.',
        retryable: true,
      };
    }

    const text = extractText(data);
    const toolCalls = extractToolCalls(data);
    if (text || toolCalls.length) {
      return { ok: true, text, ...(toolCalls.length ? { toolCalls } : {}), usage: extractUsage(data) };
    }

    return {
      ok: false,
      code: 'INFERENCE_ERROR',
      message: 'Inference no devolvió texto de respuesta.',
      retryable: true,
      usage: extractUsage(data),
    };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      code: aborted ? 'INFERENCE_TIMEOUT' : 'INFERENCE_ERROR',
      message: aborted
        ? `Inference agotó el tiempo (${timeoutMs} ms).`
        : err instanceof Error
          ? err.message
          : 'Falló la llamada a inference.',
      retryable: true,
    };
  } finally {
    clearTimeout(timeout);
  }
}

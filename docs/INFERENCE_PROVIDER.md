# Proveedor de inferencia genérico (OpenAI-compatible)

El Dashboard ya no depende de Venice ni de OpenClaw para conversar. Cualquier API compatible
con OpenAI sirve como proveedor principal.

## Configuración (solo servidor)

| Variable | Ejemplo | Uso |
|---|---|---|
| `INFERENCE_BASE_URL` | `https://api.openai.com/v1` | Base; si no termina en `/chat/completions`, se añade. |
| `INFERENCE_API_KEY` | `sk-…` | Se envía como `Authorization: Bearer …`. |
| `INFERENCE_MODEL` | `gpt-4o-mini` | Model ID del proveedor. |
| `INFERENCE_TEMPERATURE` | `0.45` | Opcional. |
| `INFERENCE_TIMEOUT_MS` | `60000` | Opcional. |

Ejemplos de base URL:

- OpenAI: `https://api.openai.com/v1`
- NVIDIA NIM: `https://integrate.api.nvidia.com/v1`
- Venice (compatible): `https://api.venice.ai/api/v1`
- Cualquier gateway propio que exponga `POST /v1/chat/completions`.

## Selección de proveedor

`/api/chat/respond` resuelve el proveedor por el campo `model`:

| `model` | Proveedor |
|---|---|
| `auto` (default) / ausente | **Venice/DeepSeek primero**; si no está configurado, `INFERENCE_*`; si tampoco, bridge. |
| `openai` | Genérico (error claro si falta configuración). No cae a Venice. |
| `venice` | Venice (error claro si falta `VENICE_INFERENCE_KEY`/`VENICE_ADMIN_KEY`). No cae al genérico. |
| `codex` / `opus` | Bridge OpenClaw (opcional). |
| `mock` | Solo dev, solo modo agente, marcado como MOCK. |

La **misma** resolución (`resolveAutoInferenceConfig`) la usa la compactación de
I02: Venice/DeepSeek primero, genérico después. Así un despliegue DeepSeek/NIM no
necesita Venice para resumir memoria.

La respuesta incluye `provider` para saber qué se usó. Si falta configuración, el error es
`INFERENCE_CONFIG_MISSING` con los nombres de las variables faltantes; no se inventa respuesta.

## UI

En el chat del agente, el selector incluye **Auto**, **OpenAI-compatible**, Venice, Codex, Opus
y Mock (solo dev). Auto es el default.

Venice y OpenClaw siguen disponibles; ya no son requisito.

@'
# Swarmy S01 — Backend Integrador de Capacidades (`feat/s01-backend`)

Conecta herramientas externas (MCP, API, tools en sandbox y skills) al runtime y al chat del Agent Office reutilizando Convex, `runId` y `orchestratorEvents` de S00.

## 1. Endpoints expuestos

* `GET /api/orchestration/swarmy/extensions?agentKey=<agentKey>` — Lista las extensiones registradas en el workspace y su estado (`enabled`) para el agente.
* `POST /api/orchestration/swarmy/extensions` — Soporta:
  * `{"action":"seed_defaults"}`: registra las extensiones base W46 (`ext-ivan-fetch`, `ext-ivan-fs`, `ext-valeria-youcom`).
  * `{"action":"toggle","agentKey":"orchestrator","extensionId":"ext-valeria-youcom","enabled":true}`: habilita o deshabilita una extensión por agente.
* `POST /api/orchestration/swarmy/extensions/invoke` — Invoca una herramienta de una extensión habilitada y persiste el evento en `orchestratorEvents` bajo `runId`.

## 2. Contrato de registro, ejecución y delegación MCP

* **Cliente MCP compartido (`registerSharedMcpExecutor`):** `src/lib/swarmyExtensions.ts` expone este hook para delegar las llamadas `type: "MCP"` al cliente común (`mcpClient.ts`) sin duplicar comunicación.
* **Traducción You.com Free:** el catálogo interno conserva `you_search` y lo traduce a `you-search` al invocar `https://api.you.com/mcp/free` (`credentialRef: "NONE"`, `sandbox: true`).
* **Eventos en `orchestratorEvents`:**
  * Éxito: `tool.call.completed` (conserva los 9 campos de S00 + `harnessOrigin`, `codeUrl`, `agentKey` y `output`).
  * Bloqueo / Error: `error.reported` (`status: "BLOCKED"` para `EXTENSION_DISABLED` / `WORKSPACE_MISMATCH` / `APPROVAL_REQUIRED`, y `status: "FAILED"` para errores de ejecución), manteniendo siempre el `runId`.

## 3. Variables de entorno (solo servidor)

Configurar en `.env.local` del entorno aislado (nunca en Git ni en configuración pública):
* `SWARMY_CONVEX_URL` / `CONVEX_URL`
* `SWARMY_CONVEX_SERVER_SECRET` / `CONVEX_SERVER_SECRET`
* `SWARMY_TENANT_ID` y `SWARMY_WORKSPACE_ID`
* `SWARMY_FS_SANDBOX_ROOT` (opcional, por defecto `./docs`)
* `YOU_API_KEY` (opcional; no requerida para `https://api.you.com/mcp/free`)

## 4. Pasos de verificación

```powershell
npx convex dev --once --typecheck=disable
node --test script/swarmy-runs-check.mjs script/agent-tool-protocol-check.mjs
node script/s01-extensions-check.mjs

## Ensayo simulado aislado (Chat -> You.com MCP -> Respuesta -> Runs con isMock: true)

Ejecuta:
node script/demo/swarmy-s01-chat-youcom-dryrun.mjs

Verifica 0 llamadas externas a You.com, 0 escrituras en Convex staging, el ciclo completo de /api/chat/respond (turno 1 invoke_extension -> MCP simulado -> turno 2 respuesta final) y el evento en Runs con isMock: true (hasMock: true, hasReal: false).

## Ensayo simulado aislado (Chat -> You.com MCP -> Respuesta -> Runs con isMock: true)

Ejecuta:
node script/demo/swarmy-s01-chat-youcom-dryrun.mjs

Verifica 0 llamadas externas a You.com, 0 escrituras en Convex staging, el ciclo completo de /api/chat/respond (turno 1 invoke_extension -> MCP simulado -> turno 2 respuesta final) y el evento en Runs con isMock: true (hasMock: true, hasReal: false).

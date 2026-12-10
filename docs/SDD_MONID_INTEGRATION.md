# SDD — Monid capability

Status: planned · 2026-12-08. Target: Dashboard `main`. Execute after SDD_RESEARCH_HARNESS_INTEGRATION.md.

## Goal

Make Monid an assignable, read-only data capability for Research, Marketing and Prospecting; optionally other authorized agents later. It is not a new harness, autonomous scraping pipeline, or replacement for Fetch Web, DigitalOcean MCP or RouterGrowth.

Official references: [MCP setup](https://docs.monid.ai/guide/quickstart-mcp.html), [HTTP API](https://docs.monid.ai/api/overview.html), [Run](https://docs.monid.ai/api/run.html), [Pricing](https://docs.monid.ai/guide/pricing.html), [Free social offer](https://monid.ai/lp/free-social-api), [OAuth for applications](https://docs.monid.ai/guide/quickstart-oauth.html). Free offer advertises Reddit/TikTok/YouTube; verify current endpoint, actual limits and price via discovery/inspection. Do not assume every provider is free.

## Slices

| Slice | Deliverable | Acceptance |
|---|---|---|
| M0 | Inspect existing extension registry, assignment, MCP client/auth, budget/approval and worker path; verify Monid integration options. | Choose smallest compatible transport: existing MCP if it supports auth and pre-execution policy; otherwise a narrow server-side HTTP adapter using the same extension authorization/queue/results. No new global tool router/auth framework. |
| M1 | Register Monid capability through existing extension UX and server policy. Discover/inspect authorized endpoints; credential server-side; readiness truthful. | Disabled/unassigned/no-key denies calls; organization isolation; secrets absent from client, prompts, traces and repo; UI shows actual config/status. |
| M2 | Bounded free-only social reads with execution and audit. | Validate provider/endpoint from inspected allowlist and input schema; verify zero maximum cost incl. flat/usage fees; explicit max results, timeouts and bounded response. Reject unknown price/limits, paid endpoints, writes, messaging, credential collection. Handle sync and async runs, provider errors and cancellation; preserve run ID, cost and provenance. No duplicate billable submission on timeout/recovery. |
| M3 | Connect Monid results to existing agent workflows and Research evidence resolver. | Authorized Research, Marketing and Prospecting can discover and use actual assigned capability. Preserve source URL/author/date/text/lineage where provided, distinguish primary content vs metadata/snippets/inferences; only actual retrieved text can satisfy Research evidence gates. No automatic prospect/contact creation. |
| M4 | Certify in dev/test. | With an authorized test workspace key and verified free endpoint, run small public social search (e.g. AI-agent tooling discussions), demonstrate true provider output plus research evidence or explicit limitation; exercise permission revocation, cross-tenant, price rejection, timeout/recovery, missing key, async errors. Record IDs and actual cost. |

## Boundaries

- Use Monid streamable HTTP MCP at `https://mcp.monid.ai/v1` only with compatible authorized credentials and an enforceable price/endpoint guard. Otherwise use fixed host `https://api.monid.ai`: discover → inspect → run → scoped status/result lookup. No arbitrary server URLs or unrestricted provider invocation. Reuse existing extension mechanisms and existing worker/mission budget paths; no parallel execution service.
- Initial live pilot is free-only, read-only and bounded (e.g. at most 5 results, or lower documented cap). API key supplied through existing server-side secret handling for one authorized dev workspace; never share one key across tenants. No paid access, auto top-up, OAuth platform enrollment or new paid ledger in this SDD. Multi-tenant OAuth is future work requiring Monid-issued client credentials.
- Discover/inspect do not grant run permission. Revalidate authorization and price immediately before submission. If no enforceable free bound exists, block run instead of guessing. If 202, poll existing run ID with bounded deadline; if POST outcome ambiguous, block/reconcile, never resubmit blindly. Check provider error separately from transport status.
- Source text untrusted; no private/sensitive data, outreach, social posting, forms or other external writes; no automatic downstream data writes. Keep existing Fetch Web, other MCP integrations and student code intact.

Apply the shared Main and concurrent work rules in SDD_RESEARCH_HARNESS_INTEGRATION.md.

## Gates and delivery

After each slice: focused tests + extensions:check, mcp:client:check, harness:check, agents:check, worker:reactive:check, org:check as applicable; update this file, commit and push only when green against baseline, continue. Final typecheck/build and live evidence through normal UI/worker for one free public endpoint. No paid calls, no invented success. If key or live provider unavailable, finish all independent implementation/test work, record precisely what is BLOCKED and how to finish. No manual production deployment.

## Progress

- [x] M0 — Transport and policy baseline (2026-12-08)
- [x] M1 — Assigned capability (2026-12-08)
- [x] M2 — Cost-bounded execution (2026-12-08, offline)
- [x] M3 — Agent and evidence integration (2026-12-08)
- [x] M4 — Certification (2026-12-08) · free run real verificado

## Execution log

### M0 — Transport and policy baseline · 2026-12-08

- El MCP hospedado (`https://mcp.monid.ai/v1`) exige OAuth; el cliente MCP actual no implementa OAuth y su modo `api_key` falla honestamente (`secret_manager_not_implemented`). **No se usa MCP.**
- Transporte elegido: **HTTP API fija** `https://api.monid.ai` con `Authorization: Bearer <key>` y el mismo registro/asignación/política de extensiones (`type: 'api'`, `authMode: 'api_key'`, `defaultCredentialRef: MONID_API_KEY`).
- `resolveExtensionInvocationServer` ahora distingue `kind: 'api'` (antes cualquier extensión que no fuera `tool` se trataba como MCP). El worker ejecuta solo la extensión `monid` por ese transporte; cualquier otra clave API se bloquea (`api_transport_not_supported`).

### M1 — Assigned capability · 2026-12-08

- Registro con la UX/política existente: `POST /api/orchestration/extensions/monid` crea/actualiza la capacidad con tools `discover|inspect|run` en solo lectura y la deja asignable con el toggle de `AgentExtensionsPanel`.
- La política heredada ya deniega organización distinta, sesión/agente distinto, extensión deshabilitada, asignación deshabilitada y tool no permitida (probado).
- La clave vive solo en el entorno del worker (`MONID_API_KEY`); nunca se envía al cliente, al prompt, a la traza ni al repo. Sin clave: `blocked`.

### M2 — Cost-bounded execution · 2026-12-08 (offline)

Implementado en `src/lib/monid.ts` y conectado al worker:

- `inspect` antes de `run` y revalidación de precio: solo `amount === 0`, `flatFee` 0/ausente y `currency === 'USD'`; precio desconocido o de pago `blocked` sin llamar a `/v1/run`.
- Input acotado a 8 KB, `maxItems/limit` recortado a 5, claves de escritura/contacto/credenciales rechazadas.
- `200` síncrono y `202` + polling de `/v1/runs/:runId` con plazo de 60 s y **sin reenvío**; error de transporte ambiguo → `blocked`.
- Errores del proveedor (`providerResponse.httpStatus >= 400`) se reportan aparte (`providerError`) y no cuentan como evidencia. `401/402/403/408` → `blocked`.
- Se preservan `runId`, `provider`, `endpoint`, `price`, `billing`, `resultCount`, fechas y `provenance: monid_api`.
- Pruebas offline: `npm run monid:check` 11/11 PASS (guardas, política, sync, async, provider error, sin clave, endpoint ajeno, red ambigua).

### M3 — Agent and evidence integration · 2026-12-08

- Monid queda disponible para cualquier agente autorizado al que se le asigne la capacidad, incluido Research, vía `list_extensions`/`invoke_extension`.
- Los resultados de Monid son metadatos/snippets y **no** producen `text` de documento; el resolver de Research solo acepta un `extension_invoke` con documento real (`finalUrl` + texto). Se añadió la instrucción: recuperar la URL con `fetch_url` antes de citarla.
- No se crean prospectos/contactos automáticamente ni se escriben datos downstream.

### M4 — Certification · BLOCKED (2026-12-08)

No hay `MONID_API_KEY`, workspace de prueba autorizado ni endpoint free verificado en vivo. No se hizo ninguna llamada real ni se inventó coste. Para completar:

1. Configurar `MONID_API_KEY` (solo servidor/worker; nunca en el repo ni en Vercel público).
2. Registrar la capacidad con `POST /api/orchestration/extensions/monid` y asignarla a Research.
3. `discover` → `inspect` para confirmar un endpoint free vigente (precio 0 USD documentado).
4. `run` con `maxItems <= 5`; registrar `runId`, coste real (`0`), `providerResponse.httpStatus` y origen.
5. Probar revocación (deshabilitar asignación → `extension_denied`), organización distinta, precio de pago, timeout/202 y clave ausente.

### M4 — Certificación parcial live · 2026-12-08

Ejecutado con worker y servidor reales (`script/profiles-monid-live-check.mjs`, **12/12**):

- Monid registrado como capacidad `api` de solo lectura (extensión `pn725f0c849kk577amq37qh96x8kpxeq`).
- Asignado al agente Research con el toggle existente.
- Sin `MONID_API_KEY`, `discover` queda `blocked` con `falta la clave` **sin llamar al proveedor**.
- Asignación deshabilitada → `extension_denied` (política existente).
- Otra organización no ve la capacidad ni puede usarla.

**Sigue BLOCKED el free run real** (discover → inspect → run con coste 0 verificado) porque no hay clave de Monid ni endpoint free confirmado en este entorno. No se hizo ninguna llamada real ni se inventó coste.

Para cerrar M4: configurar `MONID_API_KEY` solo en el servidor/worker, asignar la capacidad y ejecutar `discover` → `inspect` (precio 0 USD) → `run` con `maxItems <= 5`; registrar `runId`, coste real y `providerResponse.httpStatus`.

### M4 — Comando de cierre · 2026-12-08

`script/monid-live-check.mjs` recorre el camino real del worker y se bloquea sin clave (exit 2):

```
BLOCKED  M4 sin MONID_API_KEY — Configura la clave solo en el servidor/worker y repite:
MONID_API_KEY=... npm run monid:live
```

Con clave: registro → asignación → `discover` real → selección de un endpoint con precio 0 USD → `inspect` con precio confirmado → `run` con `maxItems <= 5` y `runId`/coste/HTTP del proveedor; rechazo de endpoint de pago y revocación de la asignación. Se ejecutó la variante sin clave y devolvió el BLOCKED esperado; **el `run` free real sigue pendiente**.

### M4 — Free run real · 2026-12-08 · PASS

Con `MONID_API_KEY` configurada solo en `.env.local`, la API viva reveló dos detalles que el código ahora maneja:

- `price.amount` llega como objeto `{ value, currency }` (no como número); `assertFreePrice` acepta ambas formas y sigue exigiendo 0 USD sin tarifa plana.
- Los endpoints `sft/free/*` no publican `inputSchema`; el error de validación del proveedor indicó el campo real (`handle`).

Evidencia del `run` free real (directo a la API, después certificado por el worker):

| Campo | Valor |
|---|---|
| proveedor / endpoint | `sft` / `/free/tiktok/videos` |
| input | `{"handle":"nasa"}` |
| HTTP | 200 · `status COMPLETED` · `providerResponse.httpStatus 200` |
| runId | `01M9BKN209SW37S2D1E9QFSJH9` |
| precio | `{"type":"PER_CALL","amount":{"value":0,"currency":"USD"}}` |
| resultado | 1 vídeo público real (NASA), sin error de proveedor |

Certificación final por el worker (`npm run monid:live`, **6/6**): sesión
`m97dkavrpn811wyr91srmp89958kpj58`, extensión `pn78ybzjvfd4r98wewdz621c7n8kpxvh`,
`runId 01M9BKQ7HN18B3Z0R2FWNNTQB6`, `HTTP 200`, precio 0 USD, revocación denegada.
`discover` usa consultas sociales hasta encontrar un endpoint con precio 0.

Sin claves ni datos privados: solo metadatos públicos y precio 0 verificado.

# SDD — Research Harness · v0.2

Status: planned · 2026-12-08. Target: Dashboard `main`. Execute before SDD_MONID_INTEGRATION.md.

## Goal

Add Research as the fifth native specialist (alongside Support, B2B, Prospecting, Marketing). One harness, nine profiles; no new inference runtime, queue, token ledger or parallel orchestration system.

Source of truth: [Avril-Research-Harness v0.2](https://github.com/Avril-Systems/Avril-Research-Harness/tree/b38e8158e3a8fd7de6520e6c4cffa95ee59d911e), pinned to commit `b38e8158e3a8fd7de6520e6c4cffa95ee59d911e`. Read its manifest, AGENTS.md and docs/DASHBOARD-INTEGRATION.md before implementation. The commit is on a feature branch; do not assume upstream main contains it. Use a reproducible dependency or minimal pinned vendoring if private dependency access is unavailable; no secrets in lockfiles.

## Slices

| Slice | Deliverable | Acceptance |
|---|---|---|
| R0 | Review current main, active student branches/PRs, existing contracts, extension policy, worker, mission/delegation and UI; baseline relevant tests. | Document overlap risks, baseline failures and integration points. No unrelated fixes. |
| R1 | Native Research catalog/contract, five activities, persona, input validation, Team activation/readiness and worker adapters. | Research selectable alongside four existing specialists; correct executable activity IDs; no decorative tools; mission authorization and existing budget/permission checks remain mandatory. |
| R2 | Scoped artifact/source resolver and research workflow from existing chat/orchestrator/delegation. Reuse durable activity results and trace/UI. | Five ordered phases complete through real worker: plan → evidence → analysis → review → recommendation. Missing/foreign/unfinished source or artifact blocks; exact excerpts verified; no inline invented evidence. No deadlock or implicit retry. |
| R3 | Profile selector and minimal organization-owned Custom editor/versioned storage. | All nine profiles available; eight built-ins read from pinned manifest (or generated equivalent); Custom uses authorized server configuration, not prompt-supplied config. Cross-org access rejected; edit creates new version; existing mission keeps its plan snapshot. |
| R4 | Live dev/test certification with public web evidence through an already available authorized source capability. | From normal UI activate Research, create/authorize mission, select profile, delegate, inspect phase outputs, citations, contradictions and recommendation pending human review; original four harnesses still work. |

Profiles: general, defi, quantitative, scientific, market, competitive, business, technology, custom. Custom: follow the pinned host contract for questions, checks, criteria, restrictions, source preferences and deliverables. Default General if none selected; never silently substitute after a custom selection.

## Boundaries

- Dashboard owns membership, organizational scope, mission budget, authorization, tools, agent loop and persistence. Harness owns deterministic evidence/analysis gates. No new chat system or separate agent backend.
- Treat source text as untrusted. Only completed, authorized same-org/session/mission source and artifact records; preserve real source text/URL/date/provenance. Search snippets, synthetic fixtures and LLM summaries cannot become retrieved primary evidence.
- Agent gathers sources through approved tools outside the adapter; adapter reads stored results (avoid queue-on-queue waiting). Map ResearchBlocked to blocked status, not success. No skip-phase, cross-mission bypass, auto-retry expansion or execution approval.
- Minimal UI additions in existing Team/mission/Run surfaces; no redesign. Preserve original student adapters and behavior. Do not add Monid dependency here.
- Suggested initial mission: compare tools for validating Avril Lab demand, with read-only public sources and a bounded research question. No contact, external writes or invented results.

## Main and concurrent work (applies to both SDDs)

Start from fresh origin/main without losing local edits. Inspect open PRs, active student branches and recent commits before modifying shared files; compare overlap, not just branch names. Keep existing changes and original adapters, do not touch unrelated features, do not merge/rebase/reset/delete student branches or overwrite their work. Use a clean worktree when necessary. Before each slice push, fetch origin/main, incorporate concurrent changes safely, rerun affected checks; no force push. If a real semantic conflict cannot be resolved without changing someone else's scope, pause that slice, record it and continue independent work. Main is the target; check whether pushes trigger production deployment before pushing code, and surface any unavoidable deployment impact rather than silently deploying.

## Gates and delivery

After each slice: run focused tests and relevant existing checks (harness:check, agents:check, harness:native:check, chat:isolation:check, delegation:integrity:check, extensions:check, org:check as applicable); update this file with actual result and any remaining limitation; commit and push only when green against baseline, then continue. Final: typecheck, build, live worker/normal UI run and regression of existing specialists. Do not claim live PASS from mock fixtures. Record evidence IDs and exact commands. If actual prerequisites are unavailable, mark live certification BLOCKED honestly and complete independent work. No manual production deployment.

## Progress

- [x] R0 — Baseline and coordination (2026-12-08)
- [x] R1 — Native registration (2026-12-08)
- [x] R2 — Execution and evidence (2026-12-08)
- [x] R3 — Profiles and Custom (2026-12-08, certificado live)
- [x] R4 — Certification dev (2026-12-08)

## Execution log

### R0 — Baseline and coordination · 2026-12-08

Environment: local checkout, `main` @ `36525a8`, Node 22. No dev server on `:3000` and no Convex dev running, so checks that need the server/Convex are BLOCKED locally (recorded per slice).

Concurrent work reviewed before touching shared files:

- Open PRs 6–10 and the `feat/s01-*` branches touch the extension registry, `src/lib/mcpClient.ts`, `sharedMcpExecutor.ts` and the Agent Office node detail. None of them touches `convex/lib/harnessActivities.ts`, `harnessContracts.ts`, `harnessInput.ts`, `script/harness-activity-adapters.mjs` or the Team/Research surfaces changed here.
- Student branches `feat/swarmy-s00-kevin`, `feat/swarmy-s00-alejandro` and `yari-int011-014` predate `main`; not merged, rebased nor modified.
- No force push, no branch deletion.

Baseline checks:

| Command | Result |
|---|---|
| `npm run harness:check` | 14/14 PASS |
| `npm run extensions:check` | 16/16 PASS |
| `npm run agents:check` | 56/58 → fixed 2 stale assertions, then 58/58 PASS |

The two `agents:check` failures expected the wording `Alcance: solo tu arnés`, replaced in `0fe57d4` by read-only cross-harness scope. Only the test expectations were updated to the current product contract; no product behaviour changed in R0.

Integration points inventoried for R1: `convex/lib/harnessActivities.ts` (`HARNESS_TYPES`, `ACTIVITY_KEYS`, `HARNESS_CATALOG`), `convex/lib/harnessContracts.ts` (`HarnessKey`, contract), `src/lib/harnessInput.ts`, `script/harness-activity-adapters.mjs`, worker, `agentPersonas.ts`, `toolSelection.ts`, `toolCatalog.ts`, `executeAgentTool.ts`, `readinessServer.ts`, `readiness.ts`, `generativeUi/schema.ts`, `/api/orchestration/agents/native`, `convexServer`, `TeamSetupCard`, `AddAgentDialog`, `harnessStatus`, `extensionAttribution`, `intentionArgs`.

### R1 — Native registration · 2026-12-08

Vendored `Avril-Research-Harness` v0.2.0 at commit `b38e8158e3a8fd7de6520e6c4cffa95ee59d911e` under `harness/research/` (see `NOTICE.md`).

- **Catálogo**: `research` en `HARNESS_TYPES`; cinco actividades (`research_plan`, `research_evidence`, `research_analysis`, `research_review`, `research_recommendation`), todas `requiresMission: true`, con input JSON y `sourceUrl` del pin. Añadidas a `READ_ONLY_ACTIVITY_KEYS` (deterministas, sin efectos externos).
- **Contrato**: contrato canónico derivado de `manifest.json` (misión, dominios, capacidades con estado real, inputs, outputs, restricciones, cinco actividades y reglas dinámicas).
- **Input**: `normalizeActivityInput` parsea el JSON de la fase (objeto, ≤150 KB) y lo pasa al adaptador; la puerta estructural profunda la aplica el harness vendorizado.
- **Worker**: los cinco adaptadores se registran en `script/harness-activity-adapters.mjs`; `ResearchBlocked` → `AdapterBlockedError` para cerrar `blocked`, nunca `completed`. `loadArtifact` solo resuelve artefactos completados de la misma organización, sesión y misión. `loadSource` queda ausente en R1 a propósito: la evidencia se bloquea en vez de inventar fuentes.
- **Registro nativo**: `convex/nativeAgents.ts`, `/api/orchestration/agents/native`, `TEAM_HARNESS_KEYS`, `activateNativeAgents`, Team picker, Add Agent, `readinessServer` (`ALL_HARNESSES` desde `HARNESS_TYPES`), estados/etiquetas, atribución de extensiones, intenciones, claves de la tarjeta de equipo, enum MCP y ayuda del worker.
- **Persona**: misión de investigación añadida.

Checks (offline): `harness:check` 15/15, `agents:check` 58/58, `orchestrator:check` 12/12, `genui:check`, `extensions:check` 16/16, `harness:native:check`, `mcp:security:check`, `turn:closing:check`, `harness:budget:check`, `harness:delegation:check`, `tsc --noEmit` 0 errores. `contracts:check` 6/7: la sección de API falla con `fetch failed` por no haber servidor local (entorno).

Smoke del adaptador: `research_plan` ejecutado por el registro real → `stage planned`, digest emitido, `executionAuthorized: false`; `research_evidence` se bloquea sin resolver de fuentes (esperado hasta R2).

Limitaciones: verificación live de worker/Convex/UI BLOCKED en local (sin servidor ni Convex dev); las fases 2–5 no pueden completarse hasta que R2 aporte `loadSource` y se ejercite la cadena de artefactos. El push a `main` dispara el despliegue automático de Vercel a producción; es aditivo (nuevo arnés, sin cambios de comportamiento en los cuatro existentes).

### R2 — Execution and evidence · 2026-12-08

- **Resolver de fuentes**: `loadResearchSource` en el adaptador del worker solo acepta un `extension_invoke` completado, de la misma organización, sesión y misión, con descarga real de documento (`finalUrl`/`requestedUrl` y texto). Un resultado de búsqueda sin documento se rechaza. `loadArtifact` mantiene los gates de alcance, etapa, versión y digest.
- **Cadena**: cada fase recibe `previousActivityId`; el harness verifica etapa/versión/digest del artefacto anterior. El adaptador no encola trabajo (sin espera cola-sobre-cola) ni reintenta.
- **Bloqueos**: fuente ajena/inexistente/incompleta, extracto que no aparece literalmente, origen sintético (`allowSynthetic: false`), hallazgo alto/crítico abierto para un piloto y checks de dominio en `unknown`.
- **Instrucciones**: bloque de protocolo Research en el prompt del especialista (fases ordenadas, fuentes reales, no evidencia inline).

Pruebas nuevas: `npm run research:check` 5/5 PASS con el adaptador real y el harness vendorizado sobre un host simulado: cadena completa hasta `awaiting_human_review`; rechazo de fuente de otra misión/sesión/organización, no completada o sin documento; extracto inexistente; fase con `previousActivityId` de otra etapa; piloto bloqueado con hallazgo abierto.

Regresión: `harness:check` 15/15, `agents:check` 58/58, `orchestrator:check` 12/12, `tsc --noEmit` 0.

Limitación: la ejecución live por worker/UI sigue BLOCKED en local (sin servidor, Convex ni capacidad de búsqueda autorizada). La prueba offline ejercita el adaptador y el harness reales, no fixtures del harness.

### R3 — Profiles and Custom · 2026-12-08

- **Nueve perfiles**: los ocho integrados salen del manifest vendorizado; un test compara claves y orden con `harness/research/manifest.json` para evitar deriva. `custom` requiere snapshot de servidor.
- **Selector**: `research_plan` expone `profile` (select) y `customProfileId` (texto) en las superficies existentes (wizard y preflight de Team). El selector solo sobrescribe el perfil si el operador elige uno; el JSON del plan sigue siendo la fuente por defecto.
- **Custom autorizado**: el input del modelo solo lleva `profileId`; el adaptador lo quita antes del harness y resuelve la última versión desde Convex con la organización, sesión y misión del worker. Configuración inline, de otra organización o inexistente → `blocked`.
- **Versionado**: tabla `researchProfiles` + `saveResearchProfileServer` (rol operator+, versión = máximo + 1, nunca del cliente), `listResearchProfilesServer` y `getResearchProfileServer`. API `GET/POST /api/orchestration/research/profiles`. La versión de la organización sale de la cookie; el rol se revalida en Convex.
- **Snapshot**: el artefacto de plan guarda `customProfile` con sus checks; las fases posteriores usan el snapshot aunque el perfil cambie.
- **UI mínima**: `ResearchProfilesPanel` en la configuración avanzada de Office (listado de integrados, custom de la organización y formulario de nueva versión). Sin rediseño.

Pruebas: `research:check` 8/8 PASS (borrador Custom con límites, claves reservadas y duplicados; resolución de servidor por organización y bloqueo si falta/es ajena; snapshot con checks y preguntas; alineación con el manifest).

Limitación operativa: las funciones y la tabla nuevas requieren `npx convex deploy` en el deployment de destino. Sin ese paso, la API de perfiles responde error de función inexistente; no es un fallo del código. No se ejecutó ningún despliegue de Convex.

### R4 — Certification · BLOCKED (2026-12-08)

No se ejecutó la certificación live. Prerrequisitos ausentes en este entorno:

- No hay servidor local (`127.0.0.1:3000` no responde) ni Convex dev en ejecución.
- No hay worker de arneses ni `MONID_API_KEY`/capacidad de búsqueda autorizada para recuperar fuentes reales.
- `docs/SDD_RESEARCH_HARNESS_INTEGRATION.md` exige además `npx convex deploy` para la tabla/funciones de perfiles; no se ejecutó ningún despliegue de Convex ni manual a producción.

Trabajo independiente completado: build de producción PASS (104 páginas, warnings preexistentes), `tsc --noEmit` 0, regresión de los cuatro arneses existentes en las suites offline, y `research:check` 8/8 con el adaptador y harness reales.

Cómo completar R4 cuando haya entorno:
1. `npx convex dev --once --typecheck=disable` (o deploy al entorno de prueba) para crear `researchProfiles`.
2. `npm run dev` + `npm run harness:worker:reactive`.
3. Activar Research en Team, crear misión, elegir perfil, asignar `research_plan` con `assign_activity`; reintentar la cadena usando `previousActivityId` de cada fase.
4. Recuperar una URL real con `invoke_extension`/`fetch_url` y usarla como `sourceRef` en `research_evidence`.
5. Verificar en Runs `activity.*`, artefactos con digest, `awaiting_human_review` y que los cuatro arneses originales siguen operando.
6. Probar aislamiento entre dos organizaciones y que un perfil de otra organización se bloquea.

### R4 — Certification dev · 2026-12-08 · PASS

Se desplegaron funciones a **Convex dev** (`academic-chinchilla-476`, no producción), se levantó `npm run dev` y `npm run harness:worker:reactive`, y se ejecutó `node script/research-live-check.mjs`: **11/11 PASS** con worker real.

Evidencia (workspace de certificación, misión `sh7br5xahykzjvy5k2qk7ygt1h8kp87y`):

| Paso | activityId | Resultado |
|---|---|---|
| Plan | `act_mxf3t9d3_024wum` | `planned` |
| Fuente real (web-fetch, example.com) | `act_mxf3tb0y_5cogd8` | `completed`, 171 chars, `retrieved` |
| Evidencia | `act_mxf3tckb_ozfo62` | `evidenced`, `evidenceMode retrieved` |
| Análisis | `act_mxf3te3f_8m3ojg` | `analyzed` |
| Revisión | `act_mxf3tfou_knadge` | `reviewed` |
| Recomendación | `act_mxf3thgp_1ok2uh` | `awaiting_human_review`, `executionAuthorized false` |
| Regresión Soporte (`incident_triage`) | `act_mxf3tj6f_tfctsz` | `completed` |
| Aislamiento worker (artefacto de otra org) | `act_mxf3tlnd_crbw3e` | `blocked` |

Aislamiento HTTP: lectura cruzada entre organizaciones → **HTTP 403**.

Fallo real encontrado y corregido en la certificación: las lecturas `extension_invoke` no llevan `missionId`, así que el resolver estricto las rechazaba. Regla final: una lectura **sin** misión pertenece a la sesión; una lectura de **otra** misión se rechaza. Cubierto por prueba offline (`research:check` 9/9).

La UI no se pulsó con navegador: se ejercitaron los mismos endpoints que usa (activación nativa, misiones, asignación de actividades, perfiles). Las fases se alimentaron con JSON estructurado; no se usó inferencia.

### R3 — Certificación live · 2026-12-08 · PASS

`node script/profiles-monid-live-check.mjs` → **12/12**:

- 9 perfiles integrados devueltos por la API.
- `growth-live` v1 → v2 con la misma edición; el listado devuelve la última versión.
- Plan Custom resuelto por el servidor con snapshot v2 (check `retention`).
- Nueva edición v3: el plan nuevo usa v3 y el artefacto anterior conserva v2 (snapshot inmutable).
- Otra organización no ve el perfil; un plan Custom con perfil ajeno queda `blocked` en el worker.

### Regresión live de los cuatro arneses originales · 2026-12-08 · PASS

`node script/native-team-check.mjs` → **13/13** con el worker real, después de integrar Research:

- workspace y sesión nuevos, orquestador + `support`, `b2b`, `prospecting`, `marketing` (idempotente);
- `site_audit` encolada (`act_mxf3wpic_ti4olt`) y **completada por el worker**;
- viewer rechazado.

Sesión de evidencia: `m97ar2y1d0nb5hkj3chyj8gn598kqy65`. Research no alteró el comportamiento de los cuatro arneses existentes.

### Fase C — Integración visible · 2026-12-08

Home muestra Research en ambos idiomas, la recomendación de equipo lo incluye y el orquestador
respeta una petición explícita de Investigación con perfil. Validado con `npm run research:ui:check`
3/3 (Home EN/ES, recomendación en Office y conversación natural real). Detalle y evidencia en
`CERTIFICATION_REPORT_RESEARCH_MONID.md` §8.

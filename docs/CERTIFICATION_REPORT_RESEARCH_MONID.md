# Certificación — Research Harness + Monid (2026-12-08)

Reporte consolidado de la ejecución de:
[SDD_RESEARCH_HARNESS_INTEGRATION.md](SDD_RESEARCH_HARNESS_INTEGRATION.md) (R0–R4) y
[SDD_MONID_INTEGRATION.md](SDD_MONID_INTEGRATION.md) (M0–M4).

**Resultado:** R0–R4 completos y certificados en dev; M4 completo y certificado con `run` free real.

## 1. Commits

| Commit | Contenido |
|---|---|
| `ebd61c8` | R0 — baseline, solapamiento con PRs/ramas y puntos de integración |
| `269273b` | R1 — Research como quinto arnés: catálogo, contrato, persona, adaptadores, activación |
| `5dc53d4` | R2 — resolver de fuentes/artefactos y cadena de cinco fases |
| `f3d305b` | R3 — nueve perfiles, Custom versionado, API y panel |
| `8db9503` | R4 — bloqueo inicial documentado (luego desbloqueado en dev) |
| `3e2a5a4` | M0–M3 — capacidad Monid acotada por HTTP API |
| `03d71a4` | Certificación R3/R4 en dev + corrección del scope de fuentes |
| `596da40` | Regresión live de los cuatro arneses + comando de cierre de M4 |

Todo en `main`, sin force push y sin modificar ramas de alumnos.

## 2. Qué quedó implementado

### Research (R1–R3)

- `research` en `HARNESS_TYPES` con cinco actividades ordenadas y `requiresMission`:
  `research_plan` → `research_evidence` → `research_analysis` → `research_review` →
  `research_recommendation`.
- Harness v0.2.0 vendorizado en `harness/research/` (pin `b38e8158…`, ver `NOTICE.md`).
- Contrato canónico derivado del manifest, persona e instrucciones de protocolo.
- `normalizeActivityInput` valida JSON de fase (objeto, ≤150 KB) y el selector de perfil.
- Adaptadores de worker con `ResearchBlocked → blocked`; `loadArtifact` y `loadSource` acotados a
  organización y sesión; una lectura **sin** misión pertenece a la sesión, una de **otra** misión
  se rechaza.
- Perfiles: 8 integrados del manifest + `custom` con tabla `researchProfiles`, versión asignada
  por el servidor y snapshot inmutable en el artefacto de plan.

### Monid (M0–M3)

- Transporte HTTP fijo `https://api.monid.ai` (el MCP exige OAuth no soportado).
- Registro `POST /api/orchestration/extensions/monid` en solo lectura (`discover|inspect|run`),
  asignable con el toggle existente; clave solo en el worker.
- Guardas: precio 0 USD demostrable, input ≤8 KB y `maxItems ≤ 5`, sin claves de
  escritura/contacto/credenciales, 200/202 con polling acotado, sin reenvío ambiguo.
- Los resultados de Monid son metadatos/snippets y no satisfacen la evidencia de Research sin
  recuperar la URL con `fetch_url`.

## 3. Pruebas

| Suite | Resultado |
|---|---|
| `harness:check` | 15/15 |
| `agents:check` | 58/58 |
| `orchestrator:check` | 12/12 |
| `extensions:check` | 16/16 |
| `research:check` (offline) | 9/9 |
| `monid:check` (offline) | 11/11 |
| `harness:native`, `mcp:security`, `harness:budget`, `harness:delegation`, `turn:closing`, `genui` | PASS |
| `contracts:check` | 6/7 — la sección API requiere servidor |
| `native:team:check` (live dev) | 13/13 |
| `node script/research-live-check.mjs` (live dev) | 11/11 |
| `node script/profiles-monid-live-check.mjs` (live dev) | 12/12 |
| `npm run monid:live` (live dev) | 6/6 PASS con `run` free real |
| `tsc --noEmit` | 0 errores |
| `npm run build` | PASS, 105 páginas |

## 4. Evidencia live (dev, worker real)

- **R4**: sesión `m97549ybtdvt1dh7b33ajb7wyn8kptv3`, misión
  `sh7br5xahykzjvy5k2qk7ygt1h8kp87y`.
  Plan `act_mxf3t9d3_024wum` → fuente real `act_mxf3tb0y_5cogd8` → evidencia
  `act_mxf3tckb_ozfo62` → análisis `act_mxf3te3f_8m3ojg` → revisión `act_mxf3tfou_knadge` →
  recomendación `act_mxf3thgp_1ok2uh` (`awaiting_human_review`, `executionAuthorized false`).
  Regresión Soporte `act_mxf3tj6f_tfctsz`; artefacto ajeno `act_mxf3tlnd_crbw3e` (`blocked`);
  lectura HTTP entre organizaciones → 403.
- **R3**: perfil `growth-live` v1→v2→v3; plan con snapshot v2 y v3 sin alterar el anterior;
  perfil de otra organización `blocked`.
- **M4**: extensión `pn78ybzjvfd4r98wewdz621c7n8kpxvh`; `discover` real → `inspect` con precio 0
  → `run` `sft/free/tiktok/videos` con `runId 01M9BKQ7HN18B3Z0R2FWNNTQB6`, HTTP 200 y coste 0;
  sin clave → `blocked`; asignación deshabilitada → `extension_denied`; otra organización no la ve.
- **Regresión**: sesión `m97ar2y1d0nb5hkj3chyj8gn598kqy65`, `site_audit`
  `act_mxf3wpic_ti4olt` completada con los cuatro arneses originales.

## 5. Limitaciones

1. **M4 cerrado.** Con `MONID_API_KEY` solo en el entorno del worker, `npm run monid:live`
   completó discover → inspect (precio 0) → run free real, rechazo de pago y revocación.
   La API viva devuelve `price.amount` como `{ value, currency }`; el guard acepta ambas formas.
2. **UI no pulsada con navegador.** Se ejercitaron los mismos endpoints que usa (activación
   nativa, misiones, asignación de actividades y perfiles). Las fases se alimentaron con JSON
   estructurado; no se usó inferencia.
3. **`contracts:check` 6/7** en local sin servidor; con `npm run dev` activo pasa completa.
4. **Producción:** conciliada el 2026-12-08 (ver §7). Los pushes a `main` disparan el despliegue
   automático de Vercel; Convex producción y el worker se actualizaron manualmente en la ventana
   de conciliación, con backup previo.

## 6. Probar en local

```sh
npx convex dev --once --typecheck=disable   # crea researchProfiles y funciones
npm run dev
npm run harness:worker:reactive
npm run research:check && npm run monid:check
npm run research:live                      # certificación Research (worker real)
npm run profiles:monid:live                # perfiles + denegaciones Monid
npm run native:team:check                  # regresión de los cuatro arneses
```

Flujo Research en la UI: Office → Team → activar **Investigación** → crear misión →
`research_plan` con perfil → encadenar fases con el `activityId` anterior → recuperar una URL con
`fetch_url` y usarla como `sourceRef` en `research_evidence` → revisar la recomendación.

Flujo Monid: definir `MONID_API_KEY` en `.env.local` (solo servidor/worker), registrar la
capacidad con `POST /api/orchestration/extensions/monid`, asignarla a Research y ejecutar
`npm run monid:live`.

## 7. Conciliación de producción · 2026-12-08

Estado encontrado: Vercel servía `main`, Convex producción **no** tenía las funciones nuevas y el
worker del VPS estaba en `b82f73f` (sin Research ni Monid).

Ejecutado, en orden:

1. **Backup Convex producción**: snapshot `1796760826112933475`, export descargado en
   `/tmp/convex-prod-20261208_141344.zip` (232 KB) y disponible en
   `https://dashboard.convex.dev/d/outstanding-swordfish-684/settings/snapshot-export`.
2. **Convex producción**: `npx convex deploy --yes` contra `outstanding-swordfish-684`. Añadidos
   `researchProfiles.by_org` y `researchProfiles.by_org_profile_version`; ningún índice borrado.
3. **Worker VPS**: `git pull --ff-only` de `b82f73f` a `b4a10ff`; `MONID_API_KEY` ya en
   `/home/gerry/apps/Avril-Dashboard/.env.local` (permisos `600`, backup del archivo previo);
   `pm2 restart avril-harness-worker --update-env` y `pm2 save`. Node 22.23.0.

Verificación:

| Comprobación | Resultado |
|---|---|
| `researchProfiles:listResearchProfilesServer` en producción | `success`, `[]` |
| Worker recién arrancado | `arneses: support, b2b, prospecting, marketing, research` · tenant `AVRIL_PROD_TENANT` · online |
| `https://app.avril.life` | 200 |
| `/api/orchestration/research/profiles` (sin sesión) | 409 `ORGANIZATION_REQUIRED` (ruta nueva desplegada) |
| `/api/orchestration/extensions/monid` (sin sesión) | 401 `UNAUTHORIZED` (ruta nueva desplegada) |

Limitaciones de esta conciliación: no se creó ninguna actividad ni workspace de prueba en
producción para no ensuciar datos reales; la certificación funcional con worker real está hecha en
dev con el mismo código (`b4a10ff`). El `409 ORGANIZATION_REQUIRED` de metacognición del worker es
preexistente y no afecta al claim de actividades.

## 8. Fase C — Integración visible de Research · 2026-12-08

Dos omisiones detectadas en pruebas de usuario, corregidas:

1. **`lib/home-copy.ts`**: la biblioteca del workspace mostraba solo cuatro arneses. Añadido
   **Research** en inglés y **Investigación** en español, con descripción y capacidades del
   catálogo real (`research_plan`, …). El comentario del panel pasa de cuatro a cinco nativos.
2. **`src/modules/team/recommendation.ts`**: no contemplaba Research. Nueva regla que lo pone
   primero ante señales de investigación/evidencia/comparación/alternativas/due diligence/análisis.

Además, para que una petición explícita no se sustituya en silencio:

- Regla en el protocolo del orquestador: si el usuario pide un arnés, actividad o perfil, se
  respeta y no se sustituye por la recomendación base.
- El contrato de Research marca `research_profiles` como **implemented** y el dominio de perfiles
  como `full`; antes el modelo podía declarar el perfil `defi` como «pendiente de asignación».

### Validación desde interfaz real y conversación natural

`npm run research:ui:check` (Playwright + Chrome, servidor y worker reales, inferencia real):
**3/3 PASS**.

- Home: tarjeta **Research** en inglés y **Investigación** en español tras cambiar idioma, con
  `research_plan` visible. Captura: `.harness-runs/research-home-library.png`.
- Office: la tarjeta de equipo recomienda **Investigación** (badge «recomendado») con la intención
  de investigación.
- Chat del orquestador: mensaje natural pidiendo «arnés Investigación con perfil defi, no
  Marketing». La respuesta confirma textualmente Investigación + defi, excluye Marketing y no crea
  propuestas de `assign_activity` hacia marketing. Captura:
  `.harness-runs/research-chat-orchestrator.png`.

Pruebas: `orchestrator:check` 13/13, `agents:check` 58/58, `genui:check` 15/15, `harness:check`
15/15, `research:check` 9/9, `monid:check` 11/11, `extensions:check` 16/16, `contracts:check` 8/8,
`tsc --noEmit` 0.

Nota: dos frases que verifican suites existentes se conservaron al simplificar («Una pregunta
informativa del usuario NO autoriza cambios» y «Contratos de arnés»). El orquestador sigue
reportando capacidades de investigación (`source_search`, `research_artifacts`) como no asignadas;
eso limita la recuperación de fuentes reales en ese turno, no la elección del arnés ni del perfil.

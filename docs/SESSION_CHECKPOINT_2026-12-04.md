# Checkpoint de sesión — 2026-12-04

**Rama de desarrollo:** `feat/progressive-onboarding`
**Base:** `4225e65` (`docs: registrar la regresion de metacognicion`)
**Tag de checkpoint:** `checkpoint/2026-12-04`
**Entorno:** dev (`academic-chinchilla-476`) · **Producción:** no tocada.
**Alcance:** consolidación de los cinco frentes trabajados en la sesión. Sin
funcionalidades nuevas, sin merge a `main`, sin deploy a producción.

---

## 0. Resumen

| Frente | Estado | Documento |
|---|---|---|
| Onboarding progresivo | Implementado y verificado en local | [`PROGRESSIVE_ONBOARDING.md`](PROGRESSIVE_ONBOARDING.md) |
| Generative UI v1 | Implementado y verificado en local | [`GENERATIVE_UI.md`](GENERATIVE_UI.md) |
| Correcciones del chat | Implementado y verificado en local | este documento + [`GENERATIVE_UI.md`](GENERATIVE_UI.md) |
| Coherencia del orquestador | Implementado y verificado en local | [`ORCHESTRATOR_COHERENCE.md`](ORCHESTRATOR_COHERENCE.md) |
| Endurecimiento de memoria I02 | Implementado, desplegado en Convex dev y verificado live | [`I02_HARDENING.md`](I02_HARDENING.md) |
| Evaluación I02 + RootRouter | Diagnóstico y plan; **sin integrar** | [`I02_ROOTROUTER_EXPERIMENT.md`](I02_ROOTROUTER_EXPERIMENT.md) |

Verificación de esta pasada: **33/33 pruebas puras** (GenUI 14, orquestador 11,
memoria 8), **12/12 checks live de I02**, `next build` correcto y typecheck de
app + Convex sin errores.

---

## 1. Onboarding progresivo

**Objetivo:** que una sesión nueva llegue a operar sin un wizard rígido y sin
volver a preguntar la empresa.

Entregado:

- La sesión nace con el orquestador nativo (`swarm-strategy`), sin activar los
  cuatro arneses.
- Flujo visible: intención → Company Blueprint → equipo recomendado → estrategia
  → Office operativo. Las pestañas Chat, Team, Intentions, Tasks y Runs siguen
  accesibles.
- `Office` oculta el panel operativo hasta que hay intención, equipo y
  plan/tareas/actividad (`getOperatingSummaryServer`).
- Mensaje guía editable en el compositor; no se envía solo y se consume por
  sesión/agente en `localStorage`.
- Company Blueprint como tarjeta persistente + sidebar derecha colapsable; en
  Home se añade la pestaña **Blueprint** con perfiles del workspace.
- El orquestador recibe `web-fetch`/`fetch_url` de forma idempotente para
  investigar la URL inicial; las sesiones antiguas lo reciben al abrir el chat.
- Varios perfiles de Blueprint por workspace: `workspaceBlueprints` con nombre,
  `organizations.blueprintId` como default y `orchestrationSessions.blueprintId`
  para elegir perfil por sesión.

Archivos clave: [`convex/sessions.ts`](../convex/sessions.ts),
[`convex/tasks.ts`](../convex/tasks.ts),
[`convex/workspaceBlueprint.ts`](../convex/workspaceBlueprint.ts),
[`convex/lib/onboarding.ts`](../convex/lib/onboarding.ts),
[`src/components/office/CompanyBlueprintCard.tsx`](../src/components/office/CompanyBlueprintCard.tsx),
[`src/components/office/TeamSetupCard.tsx`](../src/components/office/TeamSetupCard.tsx),
[`src/components/office/BlueprintSidebar.tsx`](../src/components/office/BlueprintSidebar.tsx),
[`components/home/blueprint-home-panel.tsx`](../components/home/blueprint-home-panel.tsx),
[`app/(app)/agents/office/page.tsx`](../app/(app)/agents/office/page.tsx).

Verificación reportada: sesión nueva con orquestador por defecto; Blueprint
investigado con dos URLs; Office condicionado al estado real; prueba manual
MotusDAO con las ocho secciones del Blueprint completadas.

---

## 2. Generative UI v1

**Objetivo:** que el agente acompañe su texto con tarjetas renderizables sin
ejecutar código generado por el modelo.

Entregado:

- Fence ` ```ui ` con documento JSON validado con Zod en servidor **antes** de
  persistir y revalidado en cliente.
- Catálogo cerrado: `info_card`, `metric_grid`, `table`, `chart`, `steps` y
  `approval` (solo servidor).
- Límites: 6 bloques, 8 KB, 50 filas, 60 puntos por serie, strings de 2 000.
- El fence nunca llega al historial visible; los bloques inválidos se descartan.
- `approval` solo se inyecta desde una propuesta real (`agentToolProposals`) y
  confirmar/cancelar exige rol `operator` o superior.
- Mensajes antiguos devuelven `meta.genuiSummary`; los últimos 50, el documento
  completo.

Archivos clave: [`src/modules/generativeUi/`](../src/modules/generativeUi),
[`components/generative/`](../components/generative),
[`app/api/chat/respond/route.ts`](../app/api/chat/respond/route.ts),
[`src/modules/agents/buildAgentSystemPrompt.ts`](../src/modules/agents/buildAgentSystemPrompt.ts).

Verificación: `genui:check` 14/14 (esta pasada); `genui:ui:check` y
`chat:ui:check` reportados en local en la documentación del frente.

---

## 3. Correcciones del chat

- El modelo realmente usado se muestra en la UI (`DeepSeek V4.1 Flash 1017 ·
  Venice`) y viaja en la respuesta.
- Nunca se persiste una respuesta vacía si el turno ejecutó herramientas.
- El fence `ui` se elimina del texto persistido y las tarjetas se renderizan
  aparte, sin duplicar banners.
- Confirmar/cancelar propuestas reutiliza el claim atómico existente y aplica
  RBAC (`viewer` recibe 403 antes del claim).
- Errores de tools: se sanean, se muestran como observación y el loop se
  recupera como máximo dos veces; no se repite la misma llamada.
- Precedencia explícita: la intención vigente se re-inyecta al final y prevalece
  sobre el historial.
- Aislamiento por sesión/agente en lecturas, propuestas y trazas.
- Onboarding: el chat no vuelve a preguntar la empresa; la primera pregunta es
  la URL pública y el orquestador la investiga.

---

## 4. Coherencia del orquestador

Origen: en MotusDAO el orquestador intentó escribir intenciones para arneses
que no existían y el backend rechazó todo, incluida la intención general.

Entregado:

- Prompt con **equipo activo vs catálogo**: un arnés sin agente no es asignable.
- Contratos anotados con `active`/`agentStatus`; taxonomía entre infraestructura
  y capacidades de negocio.
- `set_strategy` filtra intenciones a arneses activos y devuelve
  `appliedHarnessIntentions`/`skippedHarnessIntentions`; guarda la general.
- Precondiciones para `set_harness_intention` y `assign_activity`; errores
  saneados y recuperación acotada.
- Honestidad operativa (`queued` ≠ iniciada; propuesta ≠ ejecutada).
- Recomendación de equipo compartida entre UI y orquestador
  (`src/modules/team/recommendation.ts`).

Verificación: `orchestrator:check` 11/11 (esta pasada) y simulación con modelo
real reportada en [`ORCHESTRATOR_COHERENCE.md`](ORCHESTRATOR_COHERENCE.md)
(sin escrituras, recomendando activar arneses).

---

## 5. Endurecimiento de memoria I02

Entregado y documentado en [`I02_HARDENING.md`](I02_HARDENING.md):

- `usage` real por inferencia/turno/agente/sesión en `inferenceUsage`.
- Presupuesto acumulado por turno (48k) y por inferencia (20k), configurable;
  primera llamada respetada; cierre con nota explícita.
- Deduplicación de observaciones, tope por observación y recorte con aviso.
- Artefactos completos en `_storage` de Convex con `ref` validada por
  chat/sesión/agente y tool `read_artifact` por slices.
- Resumen y observaciones como **datos** delimitados (rol `user`), nunca como
  `system`; saneo de fences y prefijos de rol.
- Resolución única de proveedor: Auto = Venice/DeepSeek, misma regla para
  compactación.

**Desplegado en Convex dev** (`dev:academic-chinchilla-476`) con
`npx convex dev --once`: tabla `inferenceUsage`, índices y campos de artefacto.
**Producción no se tocó.**

Verificación live (12/12): chat real, usage persistido (11 263 tok), loop de
tools (2 inferencias, 22 672 tok), artefacto de 27 861 bytes reconstruido en 5
slices, aislamiento por agente/sesión/chat y cierre real por presupuesto
(4 inferencias, 47 107 tok, `stop=turn_budget`).

---

## 6. Estado de Git

- Rama: `feat/progressive-onboarding`.
- Base: `4225e65`.
- Checkpoint: commit de este documento + tag `checkpoint/2026-12-04`.
- Backup: push de la rama y del tag a `origin`.
- `tsconfig.tsbuildinfo` (artefacto incremental) no forma parte del commit.
- `.env.local` está ignorado; no se versionan secretos.
- No hay merge a `main` ni deploy a producción.

Verificación de la pasada:

```sh
npm run genui:check          # 14/14
npm run orchestrator:check   # 11/11
npm run memory:hardening:check # 8/8
npx tsc --noEmit             # app
npx tsc -p convex/tsconfig.json --noEmit
npm run build                # Next
```

---

## 7. Pendientes reales

1. **Push de Convex a producción/otros entornos**: el esquema y las funciones
   de I02 solo están aplicados en dev.
2. **RootRouter**: no integrado. Queda el plan de [`I02_ROOTROUTER_EXPERIMENT.md`](I02_ROOTROUTER_EXPERIMENT.md)
   y el modo shadow; el benchmark de 540 turnos no se ejecutó.
3. **Suites completas**: en esta pasada solo corrieron las suites puras
   focalizadas y los checks live de I02. No se re-ejecutaron `memory:check`
   (16/16), `chat:ui:check`, `genui:ui:check`, `native:team:check` ni el resto
   de la batería.
4. **Datos de prueba en dev**: la verificación live dejó organizaciones,
   sesiones, chats y artefactos aislados en dev. No se borraron conversaciones.
5. **Deploy/preview**: no se desplegó la app (ni Vercel ni VPS).
6. **Revisión de producto** de los perfiles de Blueprint y del onboarding en
   una sesión real distinta a la de verificación.

## 8. No incluido

Sin funcionalidades nuevas, sin streaming de GenUI, sin edición persistente de
tarjetas, sin memoria organizacional/RAG, sin comunicación entre agentes nueva,
sin integración RootRouter, sin merge a `main`, sin deploy a producción.

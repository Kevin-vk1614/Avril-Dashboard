# C0 — Baseline UX de chat operativo

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **HEAD al iniciar:** `2d8ce42` (SDD UX agregado sobre `91ced3c`)
- **Complementa:** `docs/SDD_CHAT_OPERATIVE_UX.md`

## 1. Reproducción desde sesión nueva

Se creó una organización y una sesión nuevas (solo orquestador) y se envió el
objetivo natural del SDD. No se precrearon agentes, colección ni misión.

### Con Blueprint vacío

El orquestador respondió pidiendo la URL pública antes de cualquier otra cosa
(regla de onboarding existente). No emitió `team_picker`, no propuso misión y no
activó Prospección. Es un comportamiento esperado del onboarding, no el caso de
prueba del SDD (que asume contexto Avril Lab).

### Con Blueprint de Avril Lab (contexto, sin equipo/misión/colección)

El orquestador sí emitió una tarjeta **`team_picker`** con Prospección
recomendada y un plan con pasos bloqueados:

```text
- Arnés prospecting: Sin agente activo en esta sesión (no asignable)
- Misión / presupuesto: Ninguna misión activa, sin saldo
- Plan: activar agente, definir misión, habilitar colección, run, guardar
```

El `team_picker` es el mecanismo existente: la tarjeta usa
`/api/orchestration/agents/native` (mismo endpoint de Team) y el usuario
confirma; no muta nada por texto. **C1 ya tiene la capacidad de UI**, falta
verificarla de punta a punta desde navegador.

## 2. Faltantes diagnosticados

| Hallazgo | Evidencia |
|---|---|
| No hay tools de misión en el catálogo | `src/modules/agents/toolCatalog.ts` no contiene `get_mission_state` ni `propose_mission` |
| El orquestador infiere “sin plan ⇒ sin misión” | `get_operating_state` devuelve plan/objetivos/tareas, no misiones (`executeAgentTool.ts`) |
| No hay forma de crear/proponer misión desde chat | solo `/api/orchestration/missions` y el panel manual, sin tool |
| La aprobación no reanuda el turno | `confirmProposalId` ejecuta, persiste resultado y retorna; no corre otro turno del orquestador |
| La tarjeta de aprobación no permite editar presupuesto | `approvalPropsSchema` solo tiene `proposalId/tool/title/summary/expiresAt/destructive` |
| Copiar no incluye tarjetas generativas | `OfficeAgentChat` copia `message.content`; el GenUI vive en `message.meta.genui` |
| `load_tools` puede quedar truncado por `maxTools=14` | `selectAgentTools` ordena por catálogo y recorta; no reserva cupo para tools cargadas |
| Especialista sin capacidad de lectura web | `createSessionFromScratch` asigna `web-fetch` solo al orquestador |

## 3. Decisiones de alcance

- No se reabre la arquitectura: se reutilizan `agentToolProposals`,
  `agentMissions`, `agentMissionUsage`, `executeConfirmedAgentTool`, la API de
  misiones y el endpoint de activación de Team.
- La activación de equipo sigue siendo la tarjeta `team_picker` existente.
- La creación de misión será una **propuesta** (`propose_mission`) que requiere
  confirmación humana; el modelo nunca crea ni amplía presupuesto por sí solo.
- La continuación tras aprobar se hará en servidor, reutilizando el mismo
  endpoint de chat, sin pedir “continúa” al usuario.
- La verificación final será desde navegador (C4), no por POST de misión.

## 4. Test de regresión

`script/chat-ux-catalog-check.mjs` (nuevo, puro) fija los contratos que hoy
faltan: tools de misión en el catálogo, selección bajo `maxTools`, título de
aprobación de misión y presupuesto editable. En el baseline debe fallar; se
pone en verde en C2.

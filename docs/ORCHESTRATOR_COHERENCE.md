# Coherencia del orquestador (equipo, contratos y tools)

**Estado:** implementado y verificado en local el 2026-12-05. Sin deploy.
**Origen:** en la sesión de MotusDAO el orquestador intentó `set_strategy` con
intenciones para `prospecting`, `b2b` y `marketing` cuando solo existía
`swarm-strategy`. El backend rechazó todo (incluida la intención general) y el
turno terminó con el error crudo de Convex.

## Qué cambia

1. **Equipo activo vs catálogo.** El prompt del orquestador recibe los agentes
   registrados en la sesión y muestra:
   - equipo activo (`agentKey`, rol, estado);
   - arneses del catálogo sin agente activo;
   - etapa de onboarding (intención, Blueprint, equipo, arneses).
   Un arnés sin agente no es asignable: se recomienda activarlo en Team.
2. **Contratos con activación.** `assessHarnessContractsForSession` anota cada
   arnés con `active` y `agentStatus`. El resumen marca `[SIN AGENTE ACTIVO —
   no asignable]` y separa capacidades implementadas, conectables y no
   conectadas/no desarrolladas.
3. **Taxonomía de capacidades.** El prompt distingue infraestructura (Convex,
   worker, MCP, web-fetch) de capacidades de negocio. Tener Convex no implica
   tener un CRM funcional.
4. **Escrituras interpretadas, no literales.** El orquestador puede actualizar
   la intención cuando el usuario toma una decisión o aporta información
   estratégica; una pregunta informativa no autoriza cambios.
5. **Cambios parciales explícitos.** `set_strategy` filtra las intenciones a
   arneses activos, guarda la general y las aplicables, y devuelve
   `appliedHarnessIntentions` / `skippedHarnessIntentions`. El resumen dice
   exactamente qué se guardó y qué se omitió. La validación estricta de Convex
   se conserva.
6. **Precondiciones y recuperación.** `set_harness_intention` y
   `assign_activity` exigen arnés activo. Los fallos de escritura directa se
   convierten en observación saneada y el loop continúa (máximo 2 errores); no
   se repite la misma llamada (`seenCalls`). El error crudo solo queda en
   `agentToolCalls`.
7. **Honestidad operativa.** `queued` = en cola (no iniciada), `running` = en
   curso, `completed` = completada; una propuesta no está ejecutada. Aplica a
   todos los agentes nativos.
8. **Recomendación compartida.** La heurística de `TeamSetupCard` vive en
   `src/modules/team/recommendation.ts` y también alimenta al orquestador.

## Archivos

| Archivo | Rol |
|---|---|
| `src/modules/agents/activeTeam.ts` | Equipo activo, arneses activos/inactivos, partición de intenciones |
| `src/modules/agents/toolErrors.ts` | Saneamiento de errores y vocabulario de estados |
| `src/modules/agents/intentionResults.ts` | Resumen exacto de intención general/particulares |
| `src/modules/agents/harnessContractSummary.ts` | Formato del contrato con activación y taxonomía |
| `src/modules/agents/buildAgentSystemPrompt.ts` | Equipo, etapa, capacidades y políticas |
| `src/modules/agents/toolCatalog.ts` | Descripciones y precondiciones |
| `src/modules/agents/executeAgentTool.ts` | Filtrado, precondiciones, guardas y summaries |
| `src/modules/harness/readinessServer.ts` | Anotación `active`/`agentStatus` |
| `app/api/chat/respond/route.ts` | Equipo en el prompt, recuperación acotada y guardas |
| `src/components/office/TeamSetupCard.tsx` | Reutiliza la recomendación compartida |

## Verificación

```sh
npm run orchestrator:check          # 11 pruebas puras (caso MotusDAO, saneamiento, prompt)
node --test script/agent-tool-protocol-check.mjs
npm run genui:check
npm run typecheck
```

Además, con la sesión real de MotusDAO (solo `swarm-strategy`):

- `/api/orchestration/harness-contracts` devuelve los 4 arneses con
  `active: false` y `CRM: not_connected`;
- el prompt real incluye el equipo activo, los 4 arneses inactivos, la
  taxonomía de capacidades y las reglas de escritura;
- una simulación con el modelo real del mismo mensaje respondió recomendando
  `prospecting`, `marketing` y `b2b`, explicó que no hay CRM y **no emitió
  ninguna escritura**; la traza fue `list_agents → get_harness_contract →
  get_company_blueprint → list_extensions`.

## Límites

No hay auto-creación de agentes ni auto-activación de equipo. `propose_plan`
deja sin responsable las tareas cuyo `assigneeAgentKey` no está activo y lo
reporta. Las escrituras externas sensibles siguen requiriendo aprobación.

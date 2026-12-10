# I03 — Company Blueprint como memoria empresarial del workspace

**Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** implementado y ampliado a varios perfiles por workspace (2026-12-04). Verificación focalizada; sin suite completa en esta pasada.
**Alcance:** Blueprint empresarial. Sin RAG, embeddings, Kanban ni contratos especializados de arneses.

---

## 1. Qué se reutilizó de Vibe Founding

| Pieza | Uso |
|---|---|
| `companyBlueprints` (tabla existente) | **Patrón** de versionado (`version`, raw output, vínculo a deploy). **No se reutilizó la tabla**: exige `ideaId`/`routeId` y modela estructura de agentes/workflows/KPIs, no el perfil del workspace. |
| `founderIdeas` + `founderBriefs` | **Import manual opcional**: título, idea, problema, cliente, oferta, ingresos, canales, restricciones y recursos. Se guardan como `hypothesis` pendientes de revisión. |
| `BusinessBlueprintSchema` / prompts | Patrón de validación estructurada y versionado de prompt; el esquema nuevo es distinto. |
| `blueprint-preview.tsx` | Patrón visual de secciones; la página nueva usa los tokens del Office. |
| I01 | Capabilities (`web-fetch`) para investigar y la escritura directa sin doble confirmación. |
| I02 | Presupuesto de tokens: el Blueprint se inyecta dentro del `systemPrompt` y descuenta del mismo presupuesto. |

La importación es **manual y opcional**; nunca se ejecuta sola.

---

## 2. Varios perfiles por workspace

- Tabla `workspaceBlueprints`: varios perfiles por workspace.
- `organizations.blueprintId` apunta al perfil **default**; se crea solo si no existe.
- `orchestrationSessions.blueprintId` permite que una sesión elija otro perfil. Si está vacío, hereda el default.
- El nombre del perfil es editable (Home, `/blueprint` y pestaña Blueprint de Office) y se persiste; todas las vistas y sesiones que usan ese perfil leen el nombre actualizado.
- Los agentes leen el Blueprint de su sesión, no siempre el default.
- Cada escritura incrementa `version` y guarda una revisión en `workspaceBlueprintRevisions` (acción, actor, snapshot, fecha).

---

## 3. Modelo de conocimiento

Cada una de las 8 secciones tiene:

```ts
{
  key,                 // identity | website | products_services | value_proposition |
                       // ideal_customer | business_model | channels | resources_constraints
  values: string[],
  status,              // confirmed | researched | hypothesis | unknown
  sources: [{
    kind,              // user | url | tool | activity | inference
    label,
    url?, tool?, activityId?, runId?,
    at
  }],
  notes?,
  updatedAt, updatedBy
}
```

Reglas:

- **`confirmed`**: solo lo escribe el usuario (rol `operator+`). El agente nunca puede marcarlo ni sobrescribirlo.
- **`researched`**: el agente lo verificó con una fuente real (URL, tool o actividad).
- **`hypothesis`**: inferencia razonada, también pendiente de revisión.
- **`unknown`**: estado explícito, sin valores. No se rellena por deducción.
- Toda sección de agente exige al menos una fuente; el servidor rechaza valores vacíos.
- El usuario puede corregir, confirmar, marcar desconocido o añadir una fuente.
- El agente **mezcla** valores/fuentes en secciones no confirmadas; nunca borra lo existente.

---

## 4. Flujo del orquestador

```text
Usuario: “Mi empresa es https://avril.systems; investiga y completa el Blueprint”
  → el orquestador ve el Blueprint actual + huecos en su prompt (I02)
  → usa sus capacidades I01 (web-fetch, site_audit…) para leer el sitio
  → llama save_company_blueprint con secciones researched/hypothesis + fuentes
      · escritura DIRECTA: se aplica en el turno, sin doble confirmación
      · nunca confirmed; nunca pisa una sección confirmada
      · devuelve aplicadas, omitidas y gaps
  → responde qué guardó y qué necesita preguntar
Usuario abre /blueprint y revisa/confirma/corrige
```

Si no tiene una capacidad de lectura asignada, debe decirlo y pedirla; no inventa la investigación. Los seats externos no reciben este bloque: conservan su propia memoria.

---

## 5. Contexto de agentes y presupuesto I02

`buildAgentSystemPrompt` incluye un bloque `Company Blueprint del workspace` con:

- secciones no desconocidas, su estado y una fuente corta;
- huecos explícitos (`unknown`) y pendientes de revisión;
- reglas: no inventar, no confirmar, no contradecir lo confirmado.

Tope: `MEMORY_BLUEPRINT_MAX_TOKENS` (default `700`). Como el bloque vive dentro del
`systemPrompt`, `estimateTokens(systemPrompt)` ya lo descuenta del historial de I02.
No hay una segunda memoria ni una consulta por sección.

Todos los agentes nativos autorizados (orquestador y 4 arneses) reciben el bloque y
la tool de lectura `get_company_blueprint`. El orquestador además tiene
`save_company_blueprint`.

---

## 6. API, UI y permisos

| Ruta | Uso |
|---|---|
| `GET /api/orchestration/blueprint` | Blueprint + huecos + rol. `viewer+` lectura. |
| `POST /api/orchestration/blueprint` | `save`, `mark_unknown`, `import`. `operator+`. |

La organización sale siempre de la cookie firmada; el body no la elige.

UI: [/blueprint](<app/(app)/blueprint/page.tsx>) (perfiles por workspace), enlazada desde el
sidebar y desde la cabecera de Office.

- Progreso confirmado / pendiente / desconocido.
- Tarjeta por sección con estado, valores, fuentes, notas y fecha.
- Editar, **Confirmar**, **Marcar desconocido**, guardar con URL de fuente.
- **Importar desde Vibe Founding** (manual, solo rellena secciones `unknown`).
- CTA para investigar con el orquestador en Office.

El servidor revalida el rol en Convex (`requireOrgRole`): la UI no es la autoridad.

---

## 7. Archivos

| Archivo | Rol |
|---|---|
| `convex/lib/blueprint.ts` | Catálogo, estados, validación, merge y gaps puros. |
| `convex/workspaceBlueprint.ts` | Upsert transaccional, lectura, guardado usuario/agente, import y revisiones. |
| `convex/schema.ts` | `workspaceBlueprints`, `workspaceBlueprintRevisions`, `organizations.blueprintId`. |
| `src/lib/blueprintServer.ts` | Wrappers server-only. |
| `src/modules/blueprint/context.ts` | Render priorizado por tokens para el prompt. |
| `src/modules/agents/toolCatalog.ts` | `get_company_blueprint`, `save_company_blueprint` (directa). |
| `src/modules/agents/executeAgentTool.ts` | Lectura y escritura del agente. |
| `src/modules/agents/buildAgentSystemPrompt.ts` | Inyección del Blueprint en el prompt. |
| `app/api/chat/respond/route.ts` | Carga el Blueprint por turno; el bloque entra en el presupuesto I02. |
| `app/api/orchestration/blueprint/route.ts` | API de lectura/edición. |
| `app/(app)/blueprint/page.tsx` + `src/components/blueprint/BlueprintWorkspace.tsx` | UI. |
| `script/blueprint-check.mjs` | Verificación específica (`npm run blueprint:check`). |

---

## 8. Verificación (`npm run blueprint:check`)

15/15 en verde:

1. 8 secciones `unknown` al inicio.
2. El agente no puede confirmar; sí investigar con fuente.
3. El prompt distingue estados, fuentes y huecos.
4. API: guardar, confirmar y marcar desconocido.
5. El agente guarda `researched` y **no pisa** una sección confirmada.
6. Una hipótesis se acumula sin degradar lo investigado.
7. Import sin datos de Vibe Founding no inventa (`no_founder_data`).
8. Revisiones conservadas (acciones `user_save`, `agent_research`).
9. Un actor ajeno no puede escribir.
10. Crear un perfil no altera el Blueprint default ni las sesiones que no lo eligen.
11. Flujo real: el orquestador guarda su investigación vía `/api/chat/respond`.
12. Import manual desde Vibe Founding mapea intake y no reimporta sobre lo ya rellenado.

---

## 9. Límites conocidos

- **Sin RAG ni embeddings**: el Blueprint es texto estructurado; no hay búsqueda semántica.
- **Estado por sección**: una sección confirmada no admite enriquecimiento del agente; el usuario debe editarla.
- **Investigación dependiente de capacidades**: si el workspace no tiene `web-fetch` (u otra capacidad de lectura) asignada, el orquestador debe pedirla.
- **Import de Vibe Founding**: solo rellena secciones `unknown` y las marca como hipótesis; no sustituye la revisión humana.
- **Referencias de actividad**: se conservan `activityId`/`runId` aportados por el agente; no se valida cada ID contra la cola.
- **Versiones**: se guardan snapshots en `workspaceBlueprintRevisions`; la UI muestra la versión actual, no un historial navegable.

# Generative UI en el Office Chat (v1)

**Estado:** implementado y verificado en local el 2026-12-04.
**Alcance:** chat 1:1 de los agentes nativos (orquestador, arneses y genéricos).

## Qué hace

El agente puede acompañar su texto con un bloque ` ```ui ` que contiene un
documento JSON. El servidor lo valida con Zod **antes** de persistir y el
cliente lo renderiza con un catálogo cerrado de componentes React.

No se ejecuta HTML, JavaScript, CSS ni código generado por el modelo. El modelo
solo elige un `type` permitido y rellena props con forma conocida.

````markdown
Aquí tienes el estado.

```ui
{"v":1,"blocks":[
  {"id":"waitlist","type":"metric_grid","props":{"title":"Waitlist","items":[
    {"label":"Altas","value":62,"delta":"+18","tone":"success"},
    {"label":"Objetivo","value":100}
  ]}},
  {"id":"siguiente","type":"steps","props":{"items":[
    {"label":"Auditar la landing","status":"active"}
  ]}}
]}
```

El siguiente paso es auditar la landing.
````

## Catálogo v1

| `type` | Props | Uso |
|---|---|---|
| `info_card` | `title`, `subtitle?`, `fields[{label,value,status?}]`, `footer?` | Ficha de empresa/producto |
| `metric_grid` | `title?`, `columns?: 2\|3\|4`, `items[{label,value,unit?,delta?,tone?,hint?}]` | Métricas |
| `table` | `title?`, `columns[{key,label,align?,format?}]`, `rows[]`, `caption?` | Tablas (máx. 8×50) |
| `chart` | `line`/`bars` (`labels`, `series`) o `progress` (`value 0–100`) | Gráficas SVG |
| `steps` | `title?`, `items[{label,detail?,status?}]` | Estrategia/secuencia |
| `team_picker` | `title`, `subtitle?`, `options[{key,name,reason?,recommended?}]` | Selección de arneses desde el chat; el usuario confirma y se usa el endpoint de Team |
| `approval` | **solo servidor**: `proposalId`, `tool`, `title`, `summary`, `expiresAt?`, `destructive?` | Aprobación de una propuesta real |

Límites: 6 bloques, 8 KB, 60 puntos por serie, strings de 2 000 caracteres.
Los bloques inválidos se descartan y el fence nunca llega al historial visible.

## Flujo en servidor

1. `src/modules/agents/buildAgentSystemPrompt.ts` añade
   `buildGenerativeUiInstructions()` para todos los agentes nativos.
2. `app/api/chat/respond/route.ts` extrae el fence después del loop de tools,
   valida, inyecta la aprobación si hay una propuesta real y persiste
   `messages.meta.genui`.
3. `GET /api/orchestration/agent-chat` devuelve el documento completo solo para
   los últimos 50 mensajes; los antiguos llevan `meta.genuiSummary`.
4. `components/generative/generated-blocks.tsx` revalida con Zod y renderiza.

## Aprobaciones y permisos

- El modelo **no** puede emitir `approval`: su catálogo lo excluye y el parser lo
  rechaza.
- Cuando el turno crea una propuesta en `agentToolProposals`, el servidor añade
  la tarjeta con el `proposalId` real.
- Confirmar/cancelar reutiliza `POST /api/chat/respond` con
  `confirmProposalId`/`cancelProposalId` y el claim atómico existente.
- **RBAC:** confirmar o cancelar exige `operator` o superior (`owner`, `admin`,
  `operator`). Un `viewer` recibe `403 FORBIDDEN` antes del claim.

## Verificación local

```sh
npm run genui:check      # 14 pruebas puras (protocolo, límites, prompts, RBAC)
npm run genui:ui:check   # Chrome headless: render + aprobación real
npm run chat:ui:check    # regresión del chat (17 checks)
npm run typecheck
```

`genui:ui:check` intercepta las APIs, renderiza los seis componentes, comprueba
que el texto y las tarjetas conviven, que el banner antiguo no se duplica y que
"Confirmar" envía el `proposalId` real.

## No incluye (v1)

Streaming, estado editable persistente, tablas nuevas, ejecución desde
componentes, integraciones externas, seats Enterprise ni el chat legacy `/chats`.
El Company Blueprint sigue siendo la única fuente de verdad empresarial: los
componentes solo muestran datos, no los duplican.

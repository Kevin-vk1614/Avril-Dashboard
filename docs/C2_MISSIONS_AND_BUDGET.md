# C2 — Misiones operables y presupuesto autorizado

- **Fecha:** 2026-12-05
- **Rama:** `feat/progressive-onboarding`
- **Slice:** C2 de `docs/SDD_CHAT_OPERATIVE_UX.md`
- **Estado:** verificado en dev; sin merge a main ni deploy.

## 1. Capacidades nuevas (sin segundo sistema)

Se añadieron dos tools reales al catálogo existente:

| Tool | Tipo | Semántica |
|---|---|---|
| `get_mission_state` | lectura | Lee la misión activa y las recientes con presupuesto autorizado/consumido/reservado/disponible, criterios, autorizaciones y restricciones. |
| `propose_mission` | escritura con propuesta | Persiste una propuesta (`agentToolProposals`) para crear una misión; **no la crea** hasta que el operador confirma. |

La creación real reutiliza `createAgentMission` / `agentMissions`. No hay tabla,
ledger ni sistema de presupuesto paralelo. La misión no exige plan: `planId` y
`objectiveId` siguen siendo opcionales.

## 2. Aprobación con presupuesto editable

La tarjeta de aprobación (`approval`) ahora puede mostrar:

- objetivo y criterios de la misión;
- un input numérico con el **tope de tokens a autorizar**;
- el resumen de autorizaciones/restricciones.

El cliente envía `proposalBudgetTokens` al confirmar. El servidor lo valida
(4.000–4.000.000) y lo usa como `authorizedBudgetTokens` de la misión. El modelo
nunca crea ni amplía el presupuesto: la aprobación humana fija el tope exacto.

## 3. Team

El panel **Misiones** de Team incorpora una forma manual mínima (**Nueva
misión**): título, objetivo, criterios y tope. Usa el mismo
`POST /api/orchestration/missions` y las mismas reglas admin/owner.

Se conservan los controles existentes de pausa, reanudación, ampliación,
cancelación, consumo, reservado y disponible.

## 4. Read model y prompts

- `get_operating_state` devuelve ahora `mission` y `missions` además de
  plan/objetivos/tareas. El resumen dice explícitamente “sin misión activa”
  cuando no hay ninguna, en vez de inferirlo de “sin plan”.
- El prompt del orquestador incluye un bloque de misión (si existe) y un bloque
  “NO hay misión activa” (si no), con la regla de que plan/objetivos no
  autorizan gasto.
- `propose_mission` se añadió a las tools esenciales del orquestador.

## 5. Descubrimiento y límite de tools

`selectAgentTools` reserva cupo para:

1. las tools esenciales del rol;
2. las tools que el modelo pidió con `load_tools`.

Las opcionales se recortan primero. `load_tools` incorpora como máximo 6 tools y
reporta `denied`, `unknown` y `notSelected` por separado. Así una tool permitida
solicitada no desaparece silenciosamente por el `maxTools=14`.

### 5.1 Normalización de colecciones

`data_create_collection` normaliza tipos comunes del modelo (`string`, `integer`,
`bool`, etc.) a los tipos reales de Avril Data y descarta claves extra. Sin esto,
un `type:"string"` del modelo hacía fallar la creación de la colección y detenía
la secuencia de aprobaciones (detectado en C3).

## 6. Evidencia

`npm run chat:mission:check` → **C2 OK**:

```text
PASS  El chat propone misión sin crearla
PASS  Aprobación crea una misión con el tope exacto y sin plan
PASS  Team muestra la misión y su presupuesto
PASS  Doble confirmación no duplica
PASS  Creación manual equivalente desde Team
```

`npm run chat:ux:cat:check` → **4/4 PASS** (catálogo, selección bajo límite,
`load_tools` sin descarte, aprobación con presupuesto).

## 7. Límites

- Crear/ampliar misión exige rol admin/owner; un operator recibe rechazo del
  servidor (RBAC existente).
- La propuesta tiene TTL y se consume una sola vez (claim atómico heredado).
- La continuación automática posterior a la aprobación se certifica en C3.

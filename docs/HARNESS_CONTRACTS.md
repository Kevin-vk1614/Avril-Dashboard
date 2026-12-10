# I04 — Harness Contracts y preparación de arneses

**Rama:** `feat/dashboard-consolidation` · **Entorno:** dev (`academic-chinchilla-476`)
**Estado:** implementado y verificado el 2026-12-04 (8/8).
**Alcance:** contratos, motor de preparación, tool del orquestador y vista en Team. Sin planificación autónoma, comunicación entre agentes ni Kanban.

---

## 1. Qué representa un contrato

Cada uno de los cuatro arneses nativos (`marketing`, `prospecting`, `b2b`, `support`) tiene un contrato **canónico y versionado** en `convex/lib/harnessContracts.ts` que describe su **responsabilidad completa**, no solo las actividades ya implementadas:

- misión y especialización;
- dominios de responsabilidad (`full` / `partial` / `none`);
- lo que **no** es su responsabilidad;
- conocimiento empresarial permanente;
- capacidades: **implementadas**, **conectables** y **no conectadas** (futuras);
- entradas, resultados y restricciones;
- actividades actuales con sus requisitos;
- reglas dinámicas que se activan por la intención.

Las capacidades `not_connected` son **oportunidades de ampliación**: se muestran, pero no se ejecutan ni se simulan.

---

## 2. Permanente vs dinámico

| Permanente | Dinámico |
|---|---|
| Responsabilidad, especialización y límites. | Reglas activadas por la intención general y la intención particular del arnés. |
| Conocimiento base (identidad, propuesta de valor, ICP, etc.). | Conocimiento extra que exige el trabajo actual (p. ej. landing, canales, producto). |
| Capacidades base e implementadas. | Capacidades/inputs que añade el contexto. |
| Entradas y resultados esperados. | Actividades concretas que se activan. |

Las reglas deterministas usan señales de la intención (`whenAny`) como **punto de partida**. El orquestador puede aportar `additionalRequirements` por razonamiento contextual; el motor determinista **verifica su disponibilidad real** y no las asume disponibles. Por defecto son `advisory`; solo bloquean si el orquestador marca `required: true`.

No hay requisitos generados por un LLM que el motor acepte sin verificar.

---

## 3. Conocimiento y confianza

El motor lee el Company Blueprint (I03) y distingue:

- `confirmed`: confirmado por el usuario;
- `researched`: investigado, pendiente de confirmación;
- `hypothesis`: hipótesis, **no** es conocimiento confirmado;
- `unknown`: hueco explícito.

Reglas:

- Una `hypothesis` produce una actividad `startable_with_caveats` y **no** cuenta como resultado real (`countsAsReal: false`).
- `researched` es real pero provisional; se muestra como `provisional`.
- `unknown` es `researchable` si hay una capacidad de lectura disponible (`web-fetch`); si no, `needs_human`.
- Los defaults sintéticos no producen resultados empresariales reales: la actividad queda `demo_only` con `countsAsReal: false`.

---

## 4. Estados de preparación

### Requisito

`available`, `provisional`, `hypothesis`, `researchable`, `needs_human`, `not_connected`.

### Actividad

| Estado | Significado |
|---|---|
| `startable` | Todo disponible con datos reales. |
| `startable_with_caveats` | Se puede empezar, pero hay hipótesis/provisional o requisitos advisory. |
| `demo_only` | Solo con defaults sintéticos; no cuenta como resultado real. |
| `needs_research` | Falta información investigable con las capacidades actuales. |
| `needs_human` | Falta un dato, capacidad, configuración o autorización. |
| `not_triggered` | La intención actual no activa esa actividad. |

### Arnés

`ready`, `partial`, `blocked`, `not_triggered`.

**La preparación orienta, no bloquea el arnés completo.** Un arnés `partial` puede tener actividades `startable`; solo se bloquean las actividades que dependen del hueco concreto. El resultado incluye:

- **qué tenemos** (`have`);
- **qué falta** (`missing`, `needsHuman`, `notConnected`);
- **qué podemos investigar** (`researchable`);
- **qué necesita el humano** (acciones concretas);
- **qué trabajo podemos comenzar** (`startable`, con `countsAsReal` y caveats).

---

## 5. Tool del orquestador

`get_harness_contract` (lectura):

```json
{
  "harnessType": "marketing",
  "activity": "site_audit",
  "additionalRequirements": [
    { "kind": "knowledge", "key": "ideal_customer", "reason": "..." },
    { "kind": "capability", "key": "email_platform", "reason": "...", "required": false }
  ]
}
```

- Sin `harnessType` evalúa los cuatro.
- Un arnés solo puede consultar su propio contrato.
- El motor verifica Blueprint, capacidades asignadas, intenciones y configuración real.
- Los extras desconocidos se marcan `not_connected` o `needs_human`; nunca se dan por disponibles.
- El resumen que ve el modelo incluye estado, actividades startable, faltantes, necesidades humanas, hipótesis y capacidades futuras.

---

## 6. API y Team

`GET /api/orchestration/harness-contracts?sessionId=` devuelve los cuatro arneses con su preparación. Requiere sesión y valida que la sesión pertenezca al workspace.

En **Team**, el panel `AgentExtensionsPanel` tiene una pestaña **Contrato**:

- resumen de los cuatro arneses con estado;
- responsabilidad, dominios cubiertos y no cubiertos;
- conocimiento base y capacidades (disponibles, conectables, futuras);
- requisitos dinámicos activos y la intención que los activó;
- actividades con estado, si cuentan como resultado real y sus bloqueos;
- qué falta, qué se puede investigar, qué necesita el humano;
- oportunidades de ampliación.

No hay una vista de Kanban ni planificación autónoma.

---

## 7. Los cuatro contratos (resumen)

| | Marketing | Prospecting | B2B | Support |
|---|---|---|---|---|
| Responsabilidad | Posicionamiento, contenido, campañas, conversión | Descubrir, verificar y priorizar perfiles | Calificar cuentas y clasificar solicitudes | Triar tickets/incidentes y preparar handoff/FAQ |
| Conocimiento base | Identidad, propuesta de valor, ICP | ICP, propuesta de valor | ICP, propuesta de valor, modelo | Identidad, productos, políticas |
| Actividades actuales | `site_audit`, `marketing_campaign` | `github_discovery`, `github_discovery_original` | `account_qualification`, `b2b_intake_original` | `incident_triage`, `support_ticket_triage` |
| Capacidades futuras | redes, email, ads, analytics | LinkedIn, email, comunidades | email, agenda, propuestas, contactos | helpdesk, comms, status page, billing |
| Restricción clave | No publica; `NVIDIA_API_KEY` para campaña | No contacta | No envía ni cobra | No envía ni modifica producto |

CRM interno y waitlist pasan a capacidades implementadas vía **Avril Data** (P1): `data_create_collection`/`data_upsert_record` y la colección `waitlist_signups`.

El detalle completo vive en `convex/lib/harnessContracts.ts`.

---

## 8. Archivos

| Archivo | Rol |
|---|---|
| `convex/lib/harnessContracts.ts` | Los cuatro contratos canónicos y sus reglas. |
| `src/modules/harness/readiness.ts` | Motor determinista de preparación. |
| `src/modules/harness/readinessServer.ts` | Composición con Blueprint, capacidades e intenciones. |
| `src/modules/agents/toolCatalog.ts` | `get_harness_contract` (lectura). |
| `src/modules/agents/executeAgentTool.ts` | Ejecución y resumen del contrato. |
| `app/api/orchestration/harness-contracts/route.ts` | API para Team. |
| `src/components/office/AgentExtensionsPanel.tsx` | Pestaña Contrato y preparación. |
| `script/harness-contracts-check.mjs` | Verificación específica (`npm run contracts:check`). |

---

## 9. Verificación (`npm run contracts:check`)

8/8 en verde:

1. integridad de los cuatro contratos (actividades, capacidades, inputs y reglas);
2. waitlist: marketing `partial`, hipótesis marcada, huecos investigables;
3. solo se bloquea la actividad que depende del hueco;
4. defaults sintéticos = `demo_only`; falta de `NVIDIA_API_KEY` = `needs_human`;
5. extras advisory vs `required` y oportunidades futuras;
6. API de Team con los cuatro arneses;
7. el orquestador consulta el contrato desde el chat;
8. la sesión de prueba es independiente.

---

## 10. Límites

- Los contratos son **código versionado**, no editables desde UI en I04.
- El motor es determinista y no planifica trabajo ni elige actividades por sí mismo.
- Las capacidades `not_connected` solo se listan; no hay integraciones nuevas.
- La preparación depende de la calidad del Blueprint y de la intención; una intención vacía deja los arneses `not_triggered`.
- `hypothesis` y `researched` no equivalen a `confirmed`.
- No hay comunicación entre agentes, Kanban ni planificación autónoma.

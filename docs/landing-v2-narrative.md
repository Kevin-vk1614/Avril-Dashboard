# Landing v2.2 — Agentic Business OS · Deck de narrativa

**Rama:** `feat/ux-redesign` (base `main`; sin merge ni despliegue)
**Última actualización:** 2026-12-01
**Alcance:** solo narrativa de la landing. No se tocan flujos internos, rutas de producto ni backend.
**Fuente única de copy:** [`lib/landing-copy.ts`](../lib/landing-copy.ts) (en / es).

---

## 0. Decisión de producto

| | Antes | Ahora |
|---|---|---|
| Categoría | Vibe Founding OS | **Agentic Business OS** |
| Trabajo central | Crear una empresa desde cero | **Dirigir el negocio y coordinar un equipo de agentes** |
| Recorrido | Opportunity Engine → Blueprint → Managed Deploy | **Organize → Direct → Operate** |
| Audiencia | Founders sin empresa | **Empresas nuevas y empresas existentes** |
| Opportunity Engine / Blueprint | El producto | **Capítulo de origen** en `/opportunity-engine` |

---

## 1. Estructura de la landing (`/`)

```
MarketingNavbar
MarketingHero          → dirección del negocio, objetivos, coordinación
MarketingThreePillars  → Organize / Direct / Operate
MarketingLayers        → Dashboard / Harnesses / Lab
MarketingDoors         → empresa nueva / empresa existente
MarketingFooterCTA
MarketingFooter
```

`Optional Starting Points` y `Built While Building Companies` viven en `/opportunity-engine`.
`MarketingPricing` no se renderiza (componente y copy conservados).

**Sin etiquetas de estado:** las pills "Disponible / En desarrollo", la leyenda y el campo `status` del copy se retiraron a petición. Las capacidades se listan sin calificativo.

---

## 2. Hero

**Eyebrow:** `Agentic Business OS` (igual en ES)

**Título** (sin cambios)
- EN: `Every agent in your company. One office.`
- ES: `Todos los agentes de tu empresa. Una oficina.`

**Descripción**
- EN: `Organize your agents into a team, direct what they work on, and keep every decision under human control. For companies you’re starting and companies already running.`
- ES: `Organiza a tus agentes en un equipo, dirige en qué trabajan y mantén cada decisión bajo control humano. Para empresas que empiezas y empresas que ya operan.`

> Se probó una versión orientada a “dirección del negocio / objetivos colectivos / coordinación” y se revirtió a esta por preferencia del usuario. Los pilares siguen cubriendo estrategia, departamentos, colaboración, memoria y evaluación.

**CTAs:** `Open Avril` → `/home` · `How Avril works` → `#pillars`

**Badges:** `Human.tech — Identity` · `ERC-8004 — Agent registry`
> Se retiró `MCP — Interop`: el MCP público solo existe en la rama enterprise sin mergear (`mcp/`, `router/` no están en `main`). No se anuncia como disponible.

---

## 3. Pilares — el sistema

**Label:** `The system` / `El sistema`
**Título:** `Organize. Direct. Operate.` / `Organiza. Dirige. Opera.`

### Organize
- EN: `One office per company: the functions you staff, the agents that fill them, and who reports to whom.`
- ES: `Una oficina por empresa: las funciones que cubres, los agentes que las ocupan y quién reporta a quién.`
- Features: One office per company · Roles and reporting lines · Four functions ready to staff · Department teams and hierarchy

### Direct
- EN: `Set the strategic intention, turn it into objectives per function, and keep the team aligned — with approvals and guardrails on every sensitive move.`
- ES: `Define la intención estratégica, conviértela en objetivos por función y mantén al equipo alineado — con aprobaciones y guardarraíles en cada movimiento sensible.`
- Features: Strategic intention · Objectives per function · Approvals and guardrails · Department-level delegation

### Operate
- EN: `Follow every run end to end, read what each agent produced, and review how the team is doing.`
- ES: `Sigue cada ejecución de principio a fin, lee lo que produjo cada agente y revisa cómo va el equipo.`
- Features: Runs, handoffs and traces · Agent self-review · Organizational memory · Team evaluation

---

## 4. Tres capas

**Label:** `Three layers` / `Tres capas`
**Título:** `Organizational intelligence, individual intelligence, infrastructure.` / `Inteligencia organizacional, inteligencia individual, infraestructura.`

| Capa | Rol | Qué hace |
|---|---|---|
| **Dashboard** | Inteligencia organizacional | La oficina desde la que diriges: equipo, objetivos, ejecuciones, decisiones pendientes de una persona. |
| **Harnesses** | Inteligencia individual | Cada agente es un arnés con su misión, herramientas y lecciones, y declara cómo sabe lo que sabe. |
| **Lab** | Infraestructura | Donde se aprovisionan y corren los agentes: entornos, runtime y despliegue. |

---

## 5. Dos puertas

**Label:** `Who it's for` / `Para quién es`
**Título:** `A new company or an existing one. Same office.` / `Una empresa nueva o una que ya existe. La misma oficina.`

- **Starting something new** → `Start from an idea` → `/start/idea`
- **Already running** → `Open Avril` → `/home`

---

## 6. Footer CTA y footer

**Título:** `Open your office.` / `Abre tu oficina.`
**CTAs:** `Open Avril` → `/home` · `Start from an idea` → `/start/idea`

**Tagline:** `Avril is an Agentic Business OS: one office to organize, direct, and operate teams of agents.`
**Producto:** Agent Office · Orchestration · Runs · Lab · Opportunity Engine

---

## 7. `/opportunity-engine` (capítulo de origen)

- **Header:** `Opportunity Engine` · `Where Avril started.` / `Donde empezó Avril.`
- **Optional starting points:** Opportunity Engine → `/get-started` · Business Blueprint → `/start/idea`
- **Built while building companies:** la historia del generador de empresas, sin CTA a sí misma
- **Cierre:** `The full origin story is still being organized. Back soon.` / `La historia completa todavía se está organizando. Vuelve próximamente.`

---

## 8. Qué respalda cada afirmación (uso interno)

Aunque la landing ya no muestra etiquetas, esta tabla evita futuras promesas sin base:

| Afirmación | Respaldo en `main` |
|---|---|
| Una oficina por empresa | `orchestrationSessions.companyName`; Agent Office |
| Roles y líneas de reporte | `orchestrationAgents.role` + `parentAgentKey` |
| Cuatro funciones listas | Arneses `support`, `b2b`, `prospecting`, `marketing` (`src/modules/agents`) |
| Intención estratégica | Tabla `intentions` (`scope: 'strategic'`), `docs/S05_INTENT.md` |
| Objetivos por función | `intentions` con `scope: 'harness'` |
| Aprobaciones y guardarraíles | Flujo propuesta + confirmación; `orchestrationSwarmGuardrails` |
| Runs, handoffs y trazas | `/agents/swarmy`, `src/lib/handoffChain.ts`, `orchestrationEvents` |
| Auto-revisión del agente | Metacognición v0.1 (`docs/S06_METACOGNITION.md`) |
| Dashboard / Harnesses | `app/(app)/agents/office`, `src/modules/agents` |
| **Departamentos, memoria organizacional, evaluación de equipo, Lab** | **No implementados** — se listan sin etiqueta, no como capacidad entregada |

**No se anuncia:** agentes externos vía MCP, `mcp.app.avril.life`, delegación F2/F3, pricing.

---

## 9. Pendiente para la siguiente etapa

1. **Home y onboarding:** `/home` redirige a `/start/idea`; el CTA «Abrir Avril» aterriza en el flujo viejo.
2. **Navegación de producto:** `Mis organizaciones` y `Crear organización` no tienen ruta todavía.
3. **Pricing:** reactivar cuando exista el nuevo modelo comercial.
4. **`/opportunity-engine`:** reemplazar la nota de cierre por la historia completa.
5. **Lab:** convertirlo en superficie de producto antes de presentarlo como capa operativa.

# Home privado (`/home`)

Panel de trabajo con tres secciones: **Organizations**, **Connected Agents** y **Harness Library**.
Implementado en `feat/ux-redesign`, local, sin deploy.

## Navegación

Pestañas con `role="tablist"` (flechas, Home/End, `#organizations` / `#agents` / `#harnesses` en la URL).
Los paneles se mantienen montados con `hidden`, así no se pierde el filtrado al cambiar de pestaña.

## 1. Organizations (datos reales)

- **Mis organizaciones** — nombre, estado, agentes y última actualización.
- **Buscador** por nombre, insensible a mayúsculas y acentos.
- **Filtros**: Todas / Activas (`active`) / Pendientes (`queued` + `spawning`) / Fallidas (`failed`).
  `completed` solo aparece bajo «Todas».
- **Orden**: última actualización (desc) o nombre (`Intl.Collator`).
- **Recuento** (`N organizaciones` / `N de M`) y estado de «sin coincidencias».
- Estados de **carga**, **vacío** y **error** (con reintento).
- **Abrir organización** → `/agents/office?sessionId=<id>`.
- **Crear organización** → `/start` (flujo de fundador).

Datos: `GET /api/orchestration/sessions?limit=50` con `x-dashboard-token`. Misma consulta que Agent Office.
El filtrado y el orden son locales, sobre la lista ya cargada (`lib/home-organizations.ts`).

## 2. Connected Agents (solo interfaz)

Dos niveles separados:

- **Tipos de runtime** — OpenClaw, Hermes y DeepSeek Harness, con una línea de descripción cada uno.
- **Instancias de agentes** — tarjetas de agentes conectados: nombre, runtime, estado y organización
  asignada, más las acciones **Configurar**, **Asignar** y **Desconectar**.

Botón **Connect agent** en el encabezado. Mientras no haya backend, la lista de instancias está vacía y
se muestra una tarjeta de **vista previa** (borde discontinuo, valores `—`) junto al estado vacío; las
acciones van deshabilitadas y el motivo aparece como tooltip y en la nota de la sección.

**Bloqueo:** no existe registro de agentes externos en `main` (el conector Hermes, el router y el MCP
siguen en `feat/agent-connect-enterprise`, sin mergear). Hace falta `connectedAgents:list` /
`connect` / `configure` / `assign` / `disconnect` en Convex, más el conector por runtime.

## 3. Harness Library (catálogo real + arneses propios)

- **Proporcionados por Avril** — Marketing, Prospecting, B2B y Support. Las capacidades se leen de
  `HARNESS_CATALOG` (`convex/lib/harnessActivities.ts`), la misma fuente que valida la asignación de
  actividades, así que el catálogo no se desincroniza de lo que realmente se ejecuta.
- **Tus arneses** — grupo propio (vacío) para arneses personalizados, con **Add harness**.
- Acciones por arnés: **Configurar**, **Asignar a organización** y **Asignar a agente externo**
  (deshabilitadas, pendientes de backend).
- Cada tarjeta declara las dos vías —**Avril runtime** y **External agents**— y la sección aclara cuál
  está activa.

**Bloqueo:** añadir arneses propios requiere persistencia y validación propias
(`harnesses:create` / `list` / `assign`), y reutilizarlos desde agentes externos exige exponer el
catálogo por MCP (también en la rama enterprise sin mergear). Hoy solo corre el runtime nativo.

## Fuera de alcance (respetado)

Sin cambios en Convex, Agent Office, MCP, Swarmy S01 ni componentes de los estudiantes.

## Verificación

- `npx tsc --noEmit` limpio; `npm run lint` sin errores.
- Los tres paneles renderizan en SSR (pestaña activa + 2 paneles ocultos), con las capacidades reales
  del catálogo (`github_discovery`, `support_ticket_triage`, `marketing_campaign`, `account_qualification`).
- Lógica de búsqueda/filtros/orden verificada con 14 casos en un script temporal de Node.
- Sin revisión visual: el Shell exige sesión WaaP y el Chromium headless de este entorno no renderiza.

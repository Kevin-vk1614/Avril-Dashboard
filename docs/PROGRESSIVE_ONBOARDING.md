# Onboarding progresivo de sesión

**Estado:** implementado en local (`feat/progressive-onboarding`). No desplegado a producción.
**Base:** I01–I07.

## Flujo

```text
1. Intención estratégica (por sesión)
2. Company Blueprint del workspace (tarjeta persistente y editable)
3. Equipo recomendado por el orquestador (selección del usuario)
4. Estrategia y Kanban (I06)
5. Office operativo
```

No es un wizard rígido: las pestañas **Chat, Team, Intentions, Tasks y Runs** siguen accesibles. Office solo oculta el panel operativo hasta que exista intención, equipo y trabajo.

Al abrir el chat por primera vez, el compositor muestra un **mensaje guía editable** según el estado real. No se envía solo: el usuario puede editarlo o pulsar enviar. Después del primer envío se marca como consumido en `localStorage` por sesión/agente y no vuelve a aparecer; sí siguen apareciendo los prompts contextuales de acciones como «Construir estrategia» o «Investigar huecos».

## Decisiones

- La intención sigue siendo **por sesión**. No hay `workspaceObjectives` ni se extendió `intentions` al workspace.
- El Company Blueprint es la única tarjeta empresarial persistente; usa **`workspaceBlueprints` de I03**.
- La tarjeta empresarial no bloquea: se puede continuar con huecos explícitos.
- El orquestador nativo se crea al crear la sesión. Es idempotente y no activa los cuatro arneses.
- El orquestador recibe `web-fetch`/`fetch_url` para investigar la URL inicial. Las sesiones anteriores reciben la capacidad de forma idempotente al abrir su chat.
- Los especialistas se recomiendan según la intención y el usuario selecciona cuáles activar.
- Office muestra métricas, mapa, supervisión y actividad solo cuando hay intención, equipo y plan/tareas/actividad.
- Se conservan sesiones, equipos, intenciones y datos existentes.

## Company Blueprint

El Blueprint vive en una **sidebar derecha** de Office (`BlueprintSidebar`), con North Star arriba y la tarjeta de empresa debajo, sobre fondo teal/aqua. Permanece visible y editable como fuente de verdad del workspace.

La sidebar se puede contraer a un riel de 52 px, igual que la sidebar izquierda de sesiones. El estado se guarda en `localStorage` (`avril-dashboard:office-blueprint-collapsed`).

Blueprint también aparece como pestaña en Office y en `/home`. En Home, la pestaña muestra una sidebar izquierda con los perfiles de Blueprint del workspace y la acción **Añadir blueprint**. Puedes crear uno vacío o copiar el actual; cada sesión elige su perfil en la barra derecha de Office.

`src/components/office/CompanyBlueprintCard.tsx`:

- lee el Blueprint del workspace;
- si está vacío, el chat pide primero la URL pública y el orquestador la investiga con `web-fetch`;
- el prompt y la instrucción de servidor fuerzan esa primera pregunta, sin cuestionario de empresa;
- muestra datos conocidos, estados y huecos;
- permite editar identidad, sitio, propuesta de valor y cliente ideal;
- guarda con el API existente;
- ofrece **Investigar huecos con el orquestador**, que envía un prompt al chat para usar las capacidades existentes;
- enlaza al Blueprint completo.

No se vuelve a preguntar la empresa en el chat.

## Equipo

`src/components/office/TeamSetupCard.tsx`:

- muestra el orquestador como activo por defecto;
- recomienda Marketing/Prospección/B2B/Soporte según la intención;
- no preselecciona: el usuario marca y activa;
- crea solo los seleccionados mediante `/api/orchestration/agents/native`;
- no aprovisiona infraestructura.

## Office progresivo

- `getOperatingSummaryServer` cuenta planes, tareas y objetivos de la sesión.
- `showOperational = intención && equipo && (plan/tareas/actividad)`.
- Antes de ese estado, Office muestra Intención → Blueprint → Equipo → Estrategia.
- Las tarjetas de constitución se ocultan al entrar en operación; las vistas siguen disponibles.

## Modelo

- Modelo por defecto: **`deepseek-v4-1-flash-1017`**.
- Verificado en el catálogo de Venice y con una completion real (HTTP 200).
- `Auto` resuelve a Venice; ya no usa el proveedor genérico.
- Consultas internas y compactación usan el mismo modelo.
- No hay fallback silencioso a otro modelo; si Venice falla, se devuelve el error.
- El chat muestra el modelo realmente utilizado en la última respuesta.
- Configuración: `VENICE_MODEL`, `VENICE_INFERENCE_KEY`, `VENICE_INFERENCE_URL`.

## Archivos

| Archivo | Cambio |
|---|---|
| `convex/sessions.ts` | Crea el orquestador nativo al crear la sesión. |
| `convex/tasks.ts` | `getOperatingSummaryServer` para el gate progresivo. |
| `src/components/office/CompanyBlueprintCard.tsx` | Tarjeta empresarial. |
| `src/components/office/TeamSetupCard.tsx` | Recomendación y selección de equipo. |
| `app/(app)/agents/office/page.tsx` | Flujo progresivo y Office condicionado. |
| `src/lib/veniceModel.ts` | Modelo por defecto y etiqueta. |
| `app/api/chat/respond/route.ts` | Auto/Venice, modelo real en la respuesta. |
| `src/modules/communication/consult.ts` | Consultas internas con DeepSeek. |
| `src/modules/memory/compactChat.ts` | Compactación con DeepSeek. |
| `app/api/orchestration/tasks/summary/route.ts` | Resumen del gate. |

## Prueba local

1. Crear una sesión nueva.
2. Verificar que nace con orquestador y sin los cuatro arneses.
3. Definir intención.
4. Revisar/editar la tarjeta del Blueprint.
5. Seleccionar y activar especialistas.
6. Construir estrategia con el orquestador.
7. Verificar que Office muestra el panel operativo solo después.

Ejecución: `invoke_extension` espera hasta 20 s al worker; el loop permite 6 lecturas y, si una capacidad sigue en cola, el agente consulta `get_activity_result`. Nunca se persiste un mensaje vacío.

Verificado en local:

- sesión nueva: `swarm-strategy` por defecto;
- Auto: `DeepSeek V4.1 Flash 1017 · Venice`;
- chat: modelo visible;
- Office sin plan/tareas: oculta métricas, mapa y supervisión;
- Office con intención + equipo + plan/tarea: muestra el panel.
- MotusDAO: dos URLs → dos `invoke_extension` + `save_company_blueprint`; las ocho secciones quedaron con información.

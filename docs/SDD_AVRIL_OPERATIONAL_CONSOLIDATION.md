# SDD — Avril · Consolidación operativa de Office y Team

**Fecha:** 2026-12-07  
**Estado:** listo para implementación por etapas; no implementado por este documento. Validación integral sujeta a revisión humana del flujo.  
**Repositorio:** Avril-Systems/Avril-Dashboard  
**Rama existente:** feat/operational-simplification  
**Baseline:** f009006d9884078c8cd91c39c82d98f950412a82  
**Respaldo previo:** 67a5910350b77497fea2603a99a6304ba59f12b9; tag checkpoint/pre-avril-workflows-2026-12-07.

## 1. Objetivo y alcance

Avril permite configurar una sesión, conversar con sus agentes y ejecutar actividades reales. La siguiente iteración debe convertir Team en un centro operativo limpio, con estados, atribución, resultados y presupuesto confiables. El resultado es una base verificable para construir el primer workflow real de producción de contenido de Brahma.

**Alcance de esta entrega:** consolidación de interfaz e integridad operativa. No implementar todavía un motor de workflows, editor DAG, publicación en redes, nuevas integraciones, ni un arnés nuevo. No cambiar proveedor de inferencia, scripts originales de los alumnos ni los contratos de actividades salvo cambios mínimos de compatibilidad imprescindibles y documentados. No agregar pantallas o abstracciones innecesarias.

## 2. Protocolo de ejecución

- Continuar en la rama existente. No crear rama, resetear, hacer stash destructivo, merge, force push ni deploy.
- Antes de editar: git status, git branch --show-current, git rev-parse HEAD. Si HEAD difiere del baseline, revisar el delta; no sobrescribir cambios del usuario. Preservar docs/P2_AVRIL_WORKFLOWS.md sin incluirlo en commits salvo autorización.
- Leer los documentos de arquitectura relevantes ya existentes y los archivos indicados. Las referencias de línea de este SDD corresponden al baseline; verificar contra el código actual.
- Usar el backend, worker, catálogo, formularios, permisos, persistencia y componentes existentes. No simular estados, resultados ni delegaciones.
- Ejecutar los slices en orden, con checks focalizados y reporte de cambios al terminar cada uno según §5. No ejecutar builds ni suites completas entre slices. No ocultar fallos ni relajar tests para ponerlos en verde. Si hay un bloqueo real, documentarlo y continuar únicamente con trabajo independiente.
- Realizar commits locales pequeños por slice con checks focalizados satisfactorios (sin declarar aceptación integral); no hacer push, deploy, migraciones en producción ni ejecuciones con gasto real sin autorización. Si el usuario ya dio instrucciones más específicas de Git, respetarlas.
- Mantener este SDD y un registro breve de progreso en el repo (por ejemplo docs/SDD_AVRIL_OPERATIONAL_CONSOLIDATION.md y docs/AVRIL_OPERATIONAL_PROGRESS.md). Tras cada slice actualizar: estado, archivos, tests, hallazgos, SHA y próximo paso. No convertir el registro en una transcripción del chat. Si hay que compactar el contexto, recuperar desde esos documentos, no repetir trabajo.

## 3. Modelo mental y navegación

| Vista | Propósito | Qué contiene |
|---|---|---|
| Office | Configurar la sesión | Wizard de 4 pasos existente; tras completarlo, tarjetas editables; Blueprint, intención, equipo, preparación inicial; presupuesto y coordinación en avanzado |
| Team | Operar y conversar | Organigrama, detalle del agente seleccionado, chat lateral |
| Tasks | Administrar trabajo | Kanban existente, filtros por responsable y alcance, planes |
| Data | Consultar información persistida | Colecciones y activos ya existentes |
| Runs | Auditar ejecuciones | Resultados, estados y detalles técnicos por ejecución |

Semántica: tarea = objetivo humano; actividad = capacidad ejecutable; run = ejecución identificable; resultado = output real; workflow = secuencia coordinada persistente, aún no implementada; delegación = transferencia registrada, no una inferencia visual. No confundir estos conceptos.

### Composición de Team

- Encabezado compacto y organigrama como una sola superficie.
- Seleccionar agente actualiza su espacio y chat. Mantener selección coherente con la sesión. Un agente genérico no debe presentarse como orquestador o arnés si no lo es.
- Mostrar nombre, estado comprensible y trabajo actual o, etiquetado por separado, último resultado. Ocultar texto redundante de jerarquía cuando ya esté dibujada; representar transferencias solamente si existe evidencia persistida, distinguirlas de la jerarquía.
- Tres pestañas del agente: Trabajo, Workflow, Resultados. En Trabajo, estado actual, acciones relevantes y actividades disponibles. En Resultados, outputs reales con títulos comprensibles. No duplicar todas las ejecuciones en Trabajo; referencias breves al resultado. Workflow permanece como vista de estado vacío honesta hasta que existan definiciones.
- Chat lateral derecho contraíble y ampliable de forma real, preservando hilo, borradores y contexto de revisión. Evitar duplicar nombre/estado/modelo y esconder trazas bajo detalles. No eliminar slash commands ni propuestas/aprobaciones existentes. Mantener el layout utilizable con pantalla estrecha y accesibilidad por teclado.
- Capacidades, contratos y permisos: inspector/configuración por agente. Delegaciones: acceso desde trazabilidad/Runs. Cambio de coordinador: Office avanzado. Diagnóstico legacy HarnessPanel: consola técnica o Runs avanzado. No borrar funcionalidades ni datos. Ocultar no significa deshabilitar.
- Recuperar Tasks independiente, reutilizando TasksBoard; preservar creación, edición, filtros, planes, métricas, columnas y colaboración. No duplicar Kanban dentro de Team. Una tarea no se convierte en run automáticamente.

## 4. Slices de implementación y aceptación

### S1 — Estado de sesión, consultas y atribución (fundamento)

**Hallazgos de la revisión estática:**
- convex/serverOrchestration.ts (listHarnessActivities, aprox. L1527–1574): aplica take antes de filtrar por organización/sesión. Una sesión con actividades puede parecer vacía si otra llena la ventana reciente del tenant.
- La API publicActivity ya devuelve agentKey opcional, harnessType, executionHarnessType y createdBy; HarnessActivityItem no representa todos estos campos. Las actividades manuales pueden no tener agentKey. createdBy no equivale al ejecutor.
- TeamAgentOperations.tsx L88–100: para un agente sin arnés se consultan todas las actividades, sin separar Avril, agentes genéricos y trabajo de otros especialistas. OfficeVisualTeam.tsx L96–111 agrupa por arnés y elige última actividad sin distinguir estado.
- page.tsx selecciona Avril por clave/metadata y elimina completed/error del listado visual; verificar semántica de membresía vs ejecución y el coordinador explícito de la sesión.

**Implementación requerida:**
1. Corregir la consulta para aplicar scope tenant/organización/sesión y filtros antes del límite; usar índices adecuados, paginación acotada y orden estable. No hacer scans globales sin límite. Revisar compatibilidad de consola S00 y rutas sin sessionId que tienen alcance autorizado distinto.
2. Definir una sola regla de atribución compartida por Team y Runs: identidad persistida de ejecutor primero, fallback por arnés solamente cuando sea inequívoco y marcado como tal. creator y execution lane son campos independientes. No inventar una identidad para registros legacy ambiguos. Para nuevas asignaciones que tienen un agente seleccionado, persistir su identidad mediante las APIs/mutaciones existentes o extensión mínima, validando que pertenezca a sesión/organización y sea compatible con capacidad; preservar compatibilidad con asignación manual por arnés. Validar permisos y membresía en servidor, no solo en UI.
3. El estado del agente/membresía y el de la ejecución se presentan por separado. Usar queued/running para trabajo actual; completed/failed/blocked para últimas ejecuciones/consecuencias según corresponda. No hacer que un fallo histórico deje al agente permanentemente trabajando/bloqueado; no ocultar un agente registrado por haber completado una actividad. Si el backend no confirma conectividad, no asumirla. Usar el coordinador configurado por sesión; Avril nativo es el default cuando corresponda.
4. Evitar datos viejos al cambiar de agente o sesión: limpiar/segmentar estado y descartar respuestas pendientes de consultas de scopes anteriores. Compartir consultas de lectura entre organigrama y detalle en vez de pedir todo varias veces. No solicitar resultados completos hasta que se abra detalle si pueden consultarse individualmente con autorización y scope correcto.

**Aceptación S1**
- Dos sesiones con actividades intercaladas y un tenant con volumen mayor al límite: cada sesión muestra sus propias actividades, incluso si las más recientes del tenant son ajenas; sin fugas cross-org.
- Dos agentes del mismo tipo: una ejecución con agentKey explícito aparece solo como su trabajo; legacy ambiguo no se asigna arbitrariamente. Un registro creado por Avril y ejecutado por Marketing no se presenta como trabajo ejecutado por Avril.
- Una actividad completed no aparece como actual; una en cola o ejecución sí. Cambio de sesión/agente durante fetch lento no mezcla resultados.
- Conserva acceso a S00 y contratos de API existentes. Índices nuevos, si necesarios, se validan en dev/test autorizado, no producción.

### S2 — Team limpio y operación directa

**Archivos:** app/(app)/agents/office/page.tsx, OfficeVisualTeam, OfficeWorld2D, TeamAgentOperations, OfficeAgentChat, TasksBoard, HarnessActivityPanel, OfficeActivitySelector, AgentExtensionsPanel y componentes relacionados.

1. Mantener Office wizard funcional y sus cuatro pasos. No rediseñarlo. Configuración finalizada ≠ trabajo iniciado. Si se permite finalizar sin actividad, especificar esto en UI; no presentar ejecución ficticia. No cambiar persistencia del wizard en este slice salvo bug necesario.
2. Restaurar Tasks como pestaña superior: Office / Team / Tasks / Data / Runs. Reubicar avanzado conforme a §3; mantener acceso claro y permisos intactos.
3. El botón Iniciar en una actividad específica de Team debe abrir el formulario/preflight existente para esa actividad y ese agente, dentro de Team (panel o diálogo, sin navegar a Office). No iniciar al seleccionar un nodo o al abrir el diálogo. Confirmación explícita con parámetros reales, mostrar requisitos faltantes concretos, validar en servidor. Si necesita misión/presupuesto o datos faltantes, guiar sin crearlos automáticamente. Reutilizar el POST y flujo real existente; distinguir queued de running y completed. Si se cancela el formulario, no crear actividad.
4. Mostrar resultados con nombre humano y datos pertinentes (ej. lectura de URL, auditoría, prospectos), no una lista repetida de nombres internos como invoke_extension/fetch_url. Detalles técnicos siguen consultables. Mantener identidad Avril y clave interna swarm-strategy.
5. Chat por agente integrado, ancho normal y modo ampliado, no abrir otra página ni destruir conversación. Validar que respuesta/propuesta/revisión en vuelo de agente A no se aplique al hilo B; preservar borradores por sesión y agente. Si una revisión se prepara para Avril, su activityId/contexto debe permanecer asociado a destinatario y sesión correctos; no trasladarlo a otro agente al cambiar selección.
6. No activar workflows desde una pestaña vacía. Mostrar de forma breve que el agente aún no tiene workflows configurados.

**Aceptación S2**
- En Team seleccionar Marketing > iniciar site_audit > preflight con URL editables/precargada del Blueprint > asignación explícita > confirmación de cola (test con mocks/fixture o ambiente dev autorizado). El usuario permanece en Team y ve el run real cuando corresponda; no crear duplicados ante doble clic.
- Contrato bloqueado: muestra el requisito verdadero y no ejecuta. No cargar arneses inactivos ni permitir bypass de permisos.
- Tras recargar, Office mantiene su comportamiento actual y Team abre el interlocutor correcto de la sesión. Seleccionar dos agentes conserva sus borradores/historiales independientes; contraer/ampliar chat no altera hilo ni dispara un turno.
- Tasks se puede usar con el tablero y filtros completos; no aparece debajo del mapa. Configuración técnica recuperable sin llenar la vista principal.
- Prueba de UI en escritorio y tamaño estrecho; no recortes del composer, scroll horizontal innecesario ni caída del layout. Comprobación visual integral en la revisión de flujo y validación final de §5.

### S3 — Runs y trazabilidad real

**Hallazgos:** RunsOverview.tsx L45–85 prioriza createdBy para el responsable y resume arbitrariamente tres campos del JSON. El detalle usa eventos de la sesión (orchestrationEvents) pero el worker registra activity.* en orchestratorEvents (convex/serverOrchestration.ts L1058+, L1264+), dos fuentes distintas. El timeline no garantiza contener todos los eventos de un run.

1. Mantener Runs como historial de lectura sencillo. Mostrar actividad, agente/harness ejecutor verificable, estado, fecha, resultado humano. Diferenciar autor/ejecutor/runId/worker en detalles. Usar la regla de S1.
2. Recuperar eventos de ejecución por runId bajo scope autorizado; verificar relación entre run, actividad, sesión y organización antes de retornar eventos. Incorporar eventos auténticos worker y sesión cuando correspondan, sin duplicarlos ni mezclarlos. No mapear eventos solo por coincidencia textual.
3. Cargar JSON completo/resultados a demanda y diferenciar truncamiento/ausencia de datos. Preservar enlaces a consola y logs; no introducir una segunda fuente de verdad. Evitar traer full result de 50 actividades cada cinco segundos.
4. Distinguir estado vacío de error de lectura. Añadir paginación o acceso a historial anterior para no limitar retrospectiva a la ventana inicial sin aviso.

**Aceptación S3:** una actividad con assigned/claimed/completed o failed muestra su trayectoria real y solo los eventos de su run; los eventos de otro run no aparecen. La consola y los detalles existentes continúan accesibles. Fallo de fetch no se interpreta como cero actividades. Probar también datos legacy y sin eventos.

### S4 — Misiones, presupuesto y artefactos (bloqueante para autonomía)

**Hallazgos:** chat/respond/route.ts L1486–1502 busca misión activa por defecto; convex/agentMissions.ts L116–125 solo devuelve active. Una misión exhausted puede quedar invisible y un turno operativo relacionado puede caer al presupuesto general. El fix de checkpoint artifactRef ya guarda agentToolCallId para lecturas/escrituras secuenciales; no revertir. renderCheckpointBlock prioriza agentToolCallId aun sin artefacto y el camino de lecturas agrupadas merece verificación.

1. Definir y conservar el scope de operación: turnos y actividades financiados por misión deben conservar missionId, incluyendo continuaciones, reanudaciones, propuestas/delegaciones y asignaciones directas cuando corresponda. Si la misión vinculada está exhausted/paused/cancelled o no es válida para ejecutar, bloquear antes del proveedor/worker según reglas actuales y mostrar la acción necesaria; no fallback silencioso a general. No bloquear conversaciones de revisión ni trabajos explícitamente independientes permitidos por el sistema; preservar modo conversation y su accounting separado.
2. Validar misión, permisos, pertenencia y saldo en servidor para cada entrada operativa relevante. Conservar ledger, reservas, settlement idempotente y límites existentes. Revisar carreras entre operaciones concurrentes, sin duplicar reservas ni permitir ampliar presupuesto por argumentos del modelo/cliente. Si aparece un defecto de enforcement que demanda un cambio de arquitectura, documentarlo y corregir acotadamente o trazar un bloqueo, no simular garantía.
3. Verificar que el texto de bloqueo indique Office (donde quedó Misiones) y no Team. No auto-crear ni ampliar misiones.
4. Probar read_artifact con referencias válidas a agentToolCalls, checkpoints antiguos, referencias de storage erróneas y referencias sin artefacto o de otra sesión. No eliminar controles de scope. Verificar que el guard de tool duplicada no reejecuta y conserva el error pertinente; no mostrar datos internos innecesarios. No expandir el alcance a reescribir el loop.

**Aceptación S4**
- Misión con 0 saldo o agotada: continuación operativa vinculada rechazada, cero llamadas al proveedor/worker y cero reservas nuevas. Misión válida: ejecución dentro de límite con ledger. Dos turnos concurrentes no superan autorización reservada conforme al modelo de presupuesto existente; probar incertidumbre/calibración del proveedor, no afirmar límites absolutos sin evidencia.
- Revisión conversacional funciona aunque la misión esté agotada; no usa tools operativas, no crea colecciones ni delegaciones ni consume la misión. Operación independiente autorizada mantiene comportamiento previo.
- Artefacto válido accesible; id incorrecto produce error tratable sin loop; aislamiento de sesión/agente probado. Typecheck global pendiente para la validación final de §5.

## 5. Validación y reporte

Baseline reportado por el desarrollador (no verificado por ejecución independiente en esta revisión):
- npm run typecheck: OK; git diff --check: OK.
- npm run chat:ui:check 17/17; npm run turn:closing:check 4/4; npm run tasks:check 10/10; npm run office:intention:check 8/8; npm run swarmy:check 65/65; npm run harness:checkpoint:check OK.
- npm run agents:check 57/58: expectativa preexistente de toolsForAgent omite get_mission_state. Verificar línea base. Si se corrige la expectativa, demostrar que el contrato real ya lo contemplaba y no ocultar regresiones.

### 5.1. Checks mínimos entre slices (obligatorios y acotados)

- Ejecutar `git diff --check` sobre el cambio del slice (incluido el diff staged si procede), revisar el diff y hacer parse/syntax check de los archivos tocados con herramientas existentes cuando sea práctico.
- Ejecutar o añadir únicamente regresiones focalizadas de la lógica modificada, usando fixtures locales/mocks y scripts existentes cuando estén disponibles. No instalar nuevos frameworks de testing para este propósito. Si un script comprueba solo el módulo afectado, puede usarse; no recorrer todas las suites.
- No ejecutar `npm run build`, builds de producción, suites completas, E2E globales, Playwright exhaustivo ni typecheck global repetitivo entre slices. El typecheck global se difiere hasta la validación final; solo se justifica excepcionalmente antes si un cambio de interfaces compartidas o schema impide resolver un bloqueo concreto. Explicar la excepción en el reporte.
- Una inspección visual breve puede hacerse con el servidor de desarrollo ya disponible, sin levantar un build ni lanzar actividades reales. La validación visual integral se reserva para la revisión del flujo.
- No diferir checks críticos de aislamiento, permisos, presupuesto o idempotencia: comprobar mediante pruebas focalizadas con mocks/fixtures que los caminos bloqueados no llegan al proveedor ni al worker. Si falta infraestructura para verificar un criterio, marcarlo como pendiente o bloqueado, nunca como PASS.

| Slice | Pruebas focalizadas mínimas |
|---|---|
| S1 | Scope organización/sesión antes del límite; atribución por agente; estados de ejecución y descarte de respuestas antiguas. Fixtures que incluyan dos sesiones y agentes del mismo tipo. |
| S2 | Selección correcta de agente/actividad, preflight y cancelación, bloqueo por requisito faltante, doble clic, separación de borradores y contexto de chat. Mocks o pruebas de componentes/helpers; comprobar navegación, Tasks y layout en la revisión visual posterior. |
| S3 | Asociación de eventos por runId y aislamiento; estados vacío/error; atribución legacy y carga de resultados a demanda, con fixtures. |
| S4 | Misión agotada sin llamadas ni reservas, reservas concurrentes conforme al contrato, conversación separada, referencias de artefactos y aislamiento, guard de duplicados. Mocks del proveedor/worker; sin inferencia real. |

### 5.2. Puerta de revisión humana y validación integral

1. Completar S1–S4 con los checks focalizados anteriores, al menos para todos los invariantes críticos de cada slice. Registrar SHA, archivos, pruebas ejecutadas/resultados reales, pendientes y riesgos en el documento de progreso. Si falla un check bloqueante, corregirlo o documentar el bloqueo; no declarar el slice listo.
2. Al terminar los cuatro slices, detenerse antes de la validación integral. Entregar un resumen de implementación, instrucciones para recorrer el flujo en localhost y cualquier requisito pendiente. Estado: **Implementado / checks focalizados realizados / validación integral pendiente de revisión humana**, con fallos o bloqueos explícitos. No iniciar el siguiente SDD ni la fase workflows.
3. El operador revisa el flujo Office → Team → Tasks → Data → Runs, selección de agente, chat, inicio de actividad y resultados. Ajustar la experiencia según su feedback con los mismos checks focalizados.
4. **Solo después de la aprobación explícita del operador**, ejecutar una vez la validación integral: typecheck global, suites del baseline anterior más regresiones nuevas, build de producción local y pruebas E2E/visual en escritorio y pantalla estrecha según infraestructura disponible. Corregir regresiones y repetir únicamente las comprobaciones afectadas hasta demostrar aceptación. Registrar lo omitido o no verificable; no afirmar que pasó una prueba no ejecutada.
5. La aprobación de interfaz no autoriza por sí misma deploy, push, migraciones de producción, inferencias con gasto ni acciones externas. Esas acciones requieren autorización separada. Distinguir pruebas unitarias, UI con respuestas interceptadas, dev real y pruebas no ejecutadas. No usar credenciales reales, publicación externa, envío de mensajes, gasto real ni datos de producción como fixture.

En todo momento: no modificar tests solamente para ocultar problemas. Mantener una sola rama y no incluir cambios ajenos. No repetir checks ya satisfactorios si no cambió el código del que dependen; el checkpoint y el registro de progreso son suficientes para retomar tras compactaciones de contexto.

## 6. Siguiente entrega (diseño orientador, fuera de alcance)

Una vez aceptados S1–S4, preparar otro SDD para el primer workflow real: producción de contenido de Brahma.

Entrada de fuente verificable → extracción de ideas → generación de borradores de texto para X, LinkedIn e Instagram → revisión humana (aprobar/editar/regenerar) → persistencia verificable de entregables. No publicar automáticamente.

Reusar worker, harnessActivities, llamadas programáticas LLM, presupuesto, aprobaciones, Avril Data y la especificación pendiente docs/P2_AVRIL_WORKFLOWS.md. Elegir las primitivas mínimas de workflow a partir del caso real. No desarrollar editor n8n completo, generación audiovisual ni numerosos arneses antes de validar la primera entrega textual. Separar definición de workflow de su ejecución, estados, resultados, inputs/outputs y dependencias reales; concretar diseño en el próximo SDD tras revisar la base consolidada.

## 7. Referencias de auditoría

- app/(app)/agents/office/page.tsx: wizard y navegación (316–362, 531–594, 765–1159).
- src/components/office/OfficeVisualTeam.tsx: agrupación por arnés (96–111), delegaciones (130–179).
- src/components/office/TeamAgentOperations.tsx: consulta (81–138), Iniciar genérico (193–209), Workflow vacío (278–289).
- src/components/office/RunsOverview.tsx: atribución, resumen y eventos (45–85), consulta y render (100–212).
- convex/serverOrchestration.ts: publicActivity (879–942), assign (946–1082), cierre y eventos (1243–1287), listado (1521–1574), eventos de sesión (330–347).
- app/api/orchestration/harness/activities/route.ts: GET/POST con scope y normalización; revisar validación de membresía para nueva operación desde Team.
- app/api/chat/respond/route.ts: contexto y presupuesto (1486–1528, 1780–1818), duplicate guard (3004–3073), checkpoint artifactRef (3294–3304, 3480–3490).
- convex/agentMissions.ts: getActiveAgentMissionServer (116–125).
- convex/artifacts.ts: validación de referencia y scope (77–107).
- script/chat-ui-check.mjs: pruebas UI interceptan respuestas de chat; no certifican ejecución real.
- docs/P2_AVRIL_WORKFLOWS.md: documento de propuesta pendiente, no incluido en baseline remoto.

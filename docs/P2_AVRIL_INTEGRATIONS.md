# P2 — Avril Integrations

**Estado:** fases 0–1 implementadas en dev. **Sin producción. Sin contratar servicios.**
**Fecha:** 2026-12-05 · **Entorno:** dev local + Convex dev (`academic-chinchilla-476`)
**Objetivo:** que cualquier organización conecte un MCP, descubra sus tools, las asigne a sus agentes y las use sin escribir un adaptador por servicio.

---

## 0. Implementación fase 0–1 (corte vertical)

Implementado el 2026-12-05 en dev, sin nuevas librerías, sin OAuth, sin gestor completo de secretos, sin DigitalOcean/Composio y sin deploy a producción.

### Seguridad MCP

- [mcpSecurity.ts](src/lib/mcpSecurity.ts):
  - exige HTTPS, sin userinfo/query/hash;
  - resuelve DNS una vez y valida **todas** las IPs;
  - rechaza IPv4/IPv6 privadas, loopback, link-local, CGNAT, documentación, multicast y rangos reservados;
  - conecta a la IP validada con `lookup` pinneado y `servername`/Host del hostname;
  - no sigue redirects; límite de 2 MB y timeout.
- [mcpClient.ts](src/lib/mcpClient.ts) usa ese transporte para `initialize`, `tools/list` y `tools/call`.
- La política [extensionPolicy.ts](convex/lib/extensionPolicy.ts) ya no limita a You.com: exige sintaxis HTTPS y deja la validación de red al conectar. You.com sigue funcionando.
- La caché de `tools/list` ahora es `(organizationId, extensionId, endpoint)`; no se comparte entre organizaciones.

### Descubrimiento y registro

- Nueva ruta `POST /api/orchestration/extensions/discover`:
  - verifica sesión con organización;
  - conecta con la protección SSRF;
  - `tools/list`;
  - infiere `read`/`write` desde `readOnlyHint`/`destructiveHint`;
  - registra la extensión; no asigna tools automáticamente.
- Los agentes siguen usando `list_extension_tools` (schemas exactos, máx. 6, compactos) e `invoke_extension`; no se cargan los 40 schemas ni todos los schemas MCP en el contexto.
- `authMode` (`none|api_key`) y `authHeaderName` quedan persistidos; el worker rechaza `api_key` con `auth_required:secret_manager_not_implemented` hasta que exista el gestor por organización.

### Resultados MCP

- `mcpClient` ya no recorta el texto a 300 chars: conserva texto sanitizado, content blocks, citaciones, bytes y `structuredContent` si existe.
- El worker usa `results.web` de You.com si está; si no, parsea pares `Title:/URL:` de texto (Exa) y conserva el texto completo en la actividad.
- Los resultados grandes siguen pasando por observación/artefacto; el prompt recibe preview.

### Exa keyless

- Extensión registrada: `exa`, endpoint `https://mcp.exa.ai/mcp`, `authMode:none`.
- Extension ID: `pn79tkn88c5y9drbkrvfvdz8bx8khrhw`.
- Asignada a `swarm-strategy` y `prospecting` en la sesión MotusDAO.
- Tools registradas: `web_search_exa`, `web_fetch_exa`; ambas read-only.
- Búsqueda real del orquestador: `act_mxa8gybz_sgxaud`; registro en `research_sources`: `s17e0gtmwnvn72ywxthmak45z58khk4b`.
- Búsqueda real de prospecting: `act_mxa8hnzf_3ogwhp`; registro en `research_sources`: `s175b1c9vb01c03eq1khbhvwrs8kgqe7`.
- Los registros incluyen `url`, `query`, `agent_key`, `activity_id` y `captured_at`; verificados con `queryRecords`.
- La búsqueda con resultado grande quedó con artefacto (`resultStorageId`), no solo en el prompt.

### Verificación

- `mcp:security:check` 5/5.
- `mcp:client:check` 16/16.
- `extensions:check` 16/16.
- `agents:check` 58/58.
- `tools:check` 9/9 (You.com search puede devolver `rate_limited`; handshake/list siguen OK).
- `extensions:e2e` 12/12 (incluye rate limit honesto de You.com).
- `mcp:client:live` handshake/list de You.com OK; la búsqueda devolvió `rate_limited` por cuota gratuita, sin fingir resultado.
- `exa:mcp:check` real keyless: 2 tools, texto de 4.707 chars, 3 citas.
- `npx tsc --noEmit` OK; build pendiente de la verificación final.

### Pendiente deliberado

- Gestor de secretos por organización y OAuth.
- API key real de Exa por organización.
- DigitalOcean Action Gateway y Composio.
- UI de administración (la API de descubrimiento ya existe).
- `web_search_advanced_exa`, `agent_run` y `agent_run_status`.


---

## 1. Decisión ejecutiva

1. **Exa MCP entra primero, por el camino MCP genérico existente**, en modo keyless y solo lectura:
   - endpoint `https://mcp.exa.ai/mcp`;
   - tools `web_search_exa` y `web_fetch_exa`;
   - sin `agent_run`/`agent_run_status` en V1 (requieren auth y son billables).
2. **No hace falta un adaptador de Exa.** Hace falta completar el MCP genérico: auth, secretos por organización, descubrimiento administrado, normalización de resultados y aislamiento de caché.
3. **DigitalOcean Action Gateway no es MVP.** Es un gateway MCP gobernado y valioso para empresas, pero exige cuenta/equipo de DigitalOcean, endpoints versionados, actor IDs, conexiones y OAuth/PAT; su modelo de tenancy no es “un URL por organización” sin una capa de control-plane.
4. **Composio tampoco es MVP.** Resuelve OAuth de long-tail y sesiones por usuario, pero añade un proveedor, un `userID` por organización y coste por llamada; conviene evaluarlo cuando el problema sea OAuth, no Exa.
5. **No se añaden librerías ahora.** El cliente MCP actual (fetch + Streamable HTTP) alcanza para Exa; DO/Composio se evalúan después con sus APIs/SDKs.

---

## 2. Lo que ya tenemos

### 2.1 Registro de extensiones

`convex/schema.ts` ya tiene:

```text
extensions
  organizationId, key, name, type: mcp|api|tool|skill
  endpointUrl, config
  tools: [{ name, permission: read|write, requiresHumanApproval }]
  defaultCredentialRef
  enabled

agentExtensionAssignments
  organizationId, sessionId, agentKey, extensionId
  enabled, allowedTools, credentialRef
```

`convex/extensions.ts` ya resuelve:

- alta/edición de una capacidad;
- asignación a un agente de una sesión;
- habilitar/deshabilitar;
- autorización en cola y en ejecución;
- aislamiento por `(organizationId, sessionId, agentKey)`;
- tools `write` con aprobación humana.

### 2.2 Política actual

`convex/lib/extensionPolicy.ts`:

- `ALLOWED_MCP_ENDPOINTS = ['https://api.you.com/mcp/free']`;
- `ALLOWED_MCP_TOOLS = ['you-search', 'you-extract', 'you-discover']`;
- `normalizeEndpoint` exige HTTPS, sin userinfo, query ni hash;
- toda tool `write` exige `requiresHumanApproval=true`;
- `decideExtensionInvocation` devuelve códigos de aislamiento/estado/tool;
- el worker revalida antes de llamar al MCP.

Esto fue correcto para S01, pero **bloquea cualquier MCP de organización**.

### 2.3 Cliente MCP

`src/lib/mcpClient.ts`:

- Streamable HTTP;
- `initialize` + `notifications/initialized`;
- `tools/list` y `tools/call`;
- JSON y SSE;
- clasificación de `auth`, `rate_limited`, `timeout`, `validation`, `protocol`, `tool_error`;
- validación local mínima de `inputSchema`;
- **sin headers de autenticación**;
- `sanitizeMessage` trunca el texto a **300 caracteres**;
- `compactSearchResults` solo entiende la forma de You.com (`results.web`).

### 2.4 Worker y ejecución

`script/harness-activity-adapters.mjs`:

- `extension_invoke` revalida `resolveExtensionInvocationServer`;
- ejecuta capacidad nativa (`web-fetch`) o MCP;
- para MCP: `connectMcp(plan.endpointUrl)`, `tools/list`, `tools/call`;
- devuelve `summary`, `items` y `text` (máximo 1.000 chars);
- no recibe ni resuelve credenciales.

### 2.5 Agent Harness

Ya implementado:

- `invoke_extension` y `list_extension_tools` en el catálogo;
- `load_tools` para el catálogo nativo;
- descubrimiento MCP en vivo con caché de 5 min;
- cola durable `harnessActivities`, idempotencia y atribución por agente;
- `agentToolCalls`, `inferenceUsage`, artefactos y checkpoints.

**No hay un “MCP tool nativo”**: el agente usa `invoke_extension`; es el camino correcto para preservar permisos, cola y aprobaciones. No hay que convertir cada tool MCP en una tool nativa del proveedor.

---

## 3. Exa MCP: compatibilidad real

### 3.1 Prueba realizada

Se hizo un handshake y `tools/list` keyless contra `https://mcp.exa.ai/mcp`:

```text
protocolo: 2025-03-26
sesión: stateful
tools: 2
```

| Tool | Requeridos | Notas |
|---|---|---|
| `web_search_exa` | `query`, `objective` | `readOnlyHint: true`; opcional `numResults` |
| `web_fetch_exa` | `urls` | `readOnlyHint: true`; opcional `maxCharacters` |

También se ejecutó **una** búsqueda gratuita de prueba:

- devolvió texto real con título, URL y highlights;
- **no devolvió `structuredContent`**;
- el cliente actual habría recortado ese texto a 300 caracteres;
- `compactSearchResults` habría devuelto `items: []` porque no existe `results.web`.

Esto confirma dos cosas:

1. **Exa es compatible con nuestro transporte** sin SDK ni adaptador.
2. **Nuestro pipeline de resultados no está listo**: está acoplado a You.com y a `structuredContent`.

### 3.2 Autenticación de Exa

| Modo | Uso | Implicación |
|---|---|---|
| Keyless | Probar search/fetch con rate limit gratuito | Sin API key; no hay tools Agent |
| OAuth (`?login`) | Clientes interactivos/producción | Requiere flujo OAuth MCP; no disponible en worker desatendido |
| API key (`x-api-key`) | Cliente sin OAuth | Ideal para una conexión por organización o plataforma |

Notas críticas:

- Keyless puede devolver **403 desde IPv6 o redes proxied**; requiere IPv4 directa. Nuestro worker debe verificarlo en el entorno real.
- `agent_run` y `agent_run_status` **no** funcionan keyless y son billables. No deben aparecer en el catálogo inicial.
- `web_search_advanced_exa` es opt-in; no lo necesitamos en V1.

### 3.3 Costes de Exa

- Starter: **$10 de crédito** al registrarse; el saldo gratuito se repone a **$10 el día 1 de cada mes**; hasta ~2.500 búsquedas Lite.
- Search: desde **$4 / 1.000 requests** (hasta 10 resultados).
- Contents: **$1 / 1.000 páginas** por tipo de contenido.
- Agent: **$0.012–$1.00** por run fijo, o metered.
- Keyless: rate limit gratuito, sin coste directo ni atribución por organización.

Para V1 keyless: coste directo **$0**, pero **sin cuota por organización** y con un rate limit compartido. Hay que poner un límite interno por org/agente y tratar `429` como estado honesto.

---

## 4. DigitalOcean Action Gateway

### 4.1 Qué es

Un gateway MCP gestionado:

- endpoint MCP por usuario/equipo, versionado;
- `action_search`, `action_invoke`, `action_code`;
- catálogo de tools de SaaS y de DigitalOcean;
- credenciales de proveedor en **DigitalOcean Secrets Manager**, resueltas en ejecución;
- conexiones OAuth, API key o sin auth;
- actor ID y ownership por endpoint/conexión;
- políticas por tool (`allow`/`ask`/`deny`), preloading, output views, caché de resultados e Insights;
- **public preview** (no GA).

### 4.2 Autenticación y aislamiento

- El cliente MCP externo se autentica **como usuario de DigitalOcean** (OAuth/sign-in) en el mismo equipo.
- El data plane acepta `Authorization: Bearer $DIGITALOCEAN_TOKEN` + `X-Endpoint-Id` / `X-Actor-Id` para llamadas server-side.
- Cada endpoint pertenece a un usuario/equipo; las conexiones deben compartir owner, team y actor.
- Para una app multi-tenant: el backend crea un endpoint y una conexión por organización/actor; el usuario final autoriza su proveedor; el backend ejecuta con su token.
- No basta con conocer la URL: el endpoint no autoriza a otro usuario/equipo.
- Las credenciales de terceros no entran al contexto del modelo, pero **sí** hay que gestionar el ciclo de vida de endpoints/conexiones y el OAuth de DigitalOcean.

### 4.3 Descubrimiento y permisos

- `action_search` descubre tools del catálogo;
- `action_invoke` ejecuta;
- la selección del endpoint y la política limitan el catálogo;
- preloading añade definiciones al prompt (coste de tokens);
- output views recortan resultados;
- cada llamada queda trazada en Insights.

Esto encaja conceptualmente con nuestro Context Engine (`load_tools`/descubrimiento bajo demanda), pero **es otro gateway**, no un MCP directo de Exa.

### 4.4 Costes

- **$0.10 / 1.000 tool invocations** estándar.
- `action_search`: incluido.
- Exa web search a través del gateway: **$10.10 / 1.000** ($10.00 Exa + $0.10 gateway).
- Exa web fetch: **$3.10 / 1.000**.
- `action_code`: compute/memoria aparte.
- Algunas tools, incluidas Exa search/fetch, requieren **saldo prepago positivo**.
- No hay spend limit por endpoint; un agente en loop puede consumir el saldo.
- Public preview: riesgo de cambios.

### 4.5 Fit

**No para V1.** Es atractivo si Avril quiere:

- credenciales de terceros fuera de nuestro almacén;
- catálogo largo y políticas centralizadas;
- clientes enterprise con DO.

Pero añade:

- cuenta/equipo DO y OAuth/PAT;
- endpoints y conexiones por organización;
- dependencia de un proveedor en public preview;
- dos capas de descubrimiento y coste;
- una URL que no es “pegar y usar” para cada organización.

---

## 5. Composio

### 5.1 Qué es

Plataforma de integraciones y auth gestionada:

- sesiones por `userID`;
- connected accounts OAuth/API key;
- MCP URL por sesión, con headers (`x-api-key`, y `x-org-id`/`x-project-id` cuando aplica);
- meta tools de búsqueda/gestión de conexiones;
- toolkits/tools restringibles;
- direct-tools preset para exponer solo un conjunto fijo;
- aprobaciones por tool/toolkit.

### 5.2 Autenticación y aislamiento

- Cada usuario conecta sus cuentas; las credenciales quedan cifradas en Composio.
- Nuestro backend manda `userID` y argumentos; nunca ve tokens.
- Un proyecto API key puede crear/gestionar sesiones y ejecutar tools.
- Para Avril: mapear `organizationId` (cuenta compartida de la org) o `organizationId:memberId` (cuenta personal) a `userID`; una sesión MCP por org/agente/tarea; connected accounts por org.
- El aislamiento real depende de que **nunca** se reutilice un `userID` entre organizaciones y de que la sesión MCP se guarde como secreto.
- El SDK exporta headers; si se usa MCP, el cliente va directo a Composio y se pierden hooks/modificadores del SDK.

### 5.3 Descubrimiento y permisos

- Por defecto, meta tools + catálogo discoverable; se puede restringir por toolkit/tool.
- `direct-tools` expone exactamente las tools listadas.
- Aprobaciones por tool/toolkit, con fallback si el cliente MCP no soporta elicitation.
- Nuestro registro puede guardar `allowedTools` y asignarlos por agente, pero el catálogo real vive en Composio.

### 5.4 Costes

- Hobby: **$0**; 100.000 tool calls/mes; hasta 20.000 con apps gestionadas; 3 team members; 50.000 triggers.
- Pro: **$29/mes**; 100.000 incluidas, luego **$0.0003/llamada**; team ilimitado; rate limit mayor.
- Connected accounts: gratis/ilimitadas (proyecto propio).
- Instant tools y apps gestionadas tienen cargos aparte.
- El costo es de **plataforma**, no por organización; Avril necesitaría metering interno por org/agente para repercutir.

### 5.5 Fit

**No para V1 de Exa.** Es la opción natural cuando el problema sea OAuth long-tail (Gmail, Slack, HubSpot, etc.) y no queramos construir OAuth por proveedor. Añade dependencia, `userID` mapping, sesiones y coste por llamada. Es una fase posterior, no el primer MCP.

---

## 6. Qué falta en nuestra arquitectura

| Falta | Impacto | Reutilizable |
|---|---|---|
| Allowlist fija de endpoints/tools | Ninguna organización puede conectar su MCP | `extensions`, `decideExtensionInvocation` |
| Sin auth headers en `mcpClient` | Exa con API key, Composio, DO no funcionan | `connectMcp`, `callTool` |
| `defaultCredentialRef` solo env var global | No hay secretos por organización | `extensions.defaultCredentialRef` como base |
| Sin OAuth MCP/DCR/refresh | Proveedores OAuth no conectables | Se puede delegar a DO/Composio después |
| Sin alta/descubrimiento/administración self-serve | El admin no puede conectar ni aprobar tools | `extensions` + UI de assignment |
| `extensions.tools` estático | No refleja `tools/list` ni cambios de esquema | `list_extension_tools` en vivo |
| Caché de tools por endpoint | Fuga entre organizaciones con el mismo endpoint | Cambiar clave a org+extension+auth scope |
| Resultado MCP You.com-específico | Exa devuelve texto, no `results.web` | `callTool`, artefactos |
| Texto recortado a 300 chars | Pérdida de resultados de Exa | `sanitizeMessage` + observación/artefacto |
| Sin cuotas/medición por org | Free tier compartido y costes opacos | `inferenceUsage` como precedente |
| Sin política SSRF para endpoints arbitrarios | Riesgo de red interna | `normalizeEndpoint` + egress guard |
| Sin health/revocación/versionado | Tools rotas o permisos obsoletos | Assignment enabled + worker revalidation |

---

## 7. Arquitectura mínima propuesta

```text
Admin de la organización
  → POST /api/integrations/mcp (nombre, URL, auth)
  → test/initialize + tools/list
  → revisión de tools (read/write, schema, annotations)
  → aprobar tools y asignarlas a agentes
        │
        ▼
extensions + agentExtensionAssignments (Convex, org-scoped)
        │
        ▼
Agente: list_extension_tools → invoke_extension
        │
        ▼
extension_invoke (harnessActivities, idempotencia, worker)
        │
        ├── resuelve endpoint + credencial de la organización
        ├── connectMcp(endpoint, headers) + tools/call
        ├── normaliza content/structuredContent/text
        └── guarda resultado completo como artefacto; devuelve preview
```

No se crea un adaptador por servicio. Se crean **capacidades genéricas**:

- `mcp` + `auth: none`;
- `mcp` + `auth: api_key` (header configurable);
- más adelante `mcp` + `auth: oauth` (o vía DO/Composio);
- `type: gateway` solo si se adopta DO/Composio como proveedor.

### 7.1 Modelo de datos mínimo

Reutilizar `extensions` y `agentExtensionAssignments`; añadir lo imprescindible:

```text
extensions (extender)
  authMode: none | api_key | oauth
  authHeaderName?: string       // x-api-key, Authorization, etc.
  credentialRef?: string        // referencia al secreto, nunca el valor
  discoveredTools?: [{ name, description, inputSchema, annotations, approved, permission }]
  lastDiscoveredAt?: string
  health?: 'unknown' | 'ok' | 'auth_required' | 'rate_limited' | 'error'

organizationIntegrationSecrets (nueva)
  organizationId, extensionId
  ciphertext, iv, keyVersion
  createdAt, updatedAt
```

- El secreto se cifra en servidor (AES-GCM con clave maestra en env) o se guarda en un secret manager; **nunca** en `config`, `endpointUrl`, mensajes, prompts ni `harnessActivities.input`.
- El worker recibe `extensionId`; resuelve el secreto en una query server-only y lo usa solo en memoria.
- Si el secreto no está disponible: `auth_required`, no se llama al MCP.

### 7.2 Auth V1

V1 solo `none` y `api_key`:

- Exa keyless → `none`;
- Exa API key → `api_key` con `x-api-key`;
- You.com free → `none` (legacy);
- DO/Composio → fase posterior.

No implementar OAuth genérico en V1: es un flujo completo (DCR, PKCE, callback, refresh, revocación) y es donde DO/Composio aportan valor.

### 7.3 Descubrimiento y aprobación

1. El admin introduce URL + auth.
2. El servidor hace `initialize` + `tools/list` con timeout.
3. Guarda un snapshot con nombre, descripción, `inputSchema`, `annotations` y permiso inferido:
   - `readOnlyHint: true` → `read`, salvo que el admin lo cambie;
   - `destructiveHint: true` o sin hint → `write` + aprobación;
4. El admin revisa y aprueba tools; **ninguna tool se habilita automáticamente**.
5. La asignación por agente solo puede elegir tools aprobadas.
6. `list_extension_tools` devuelve el snapshot aprobado (o el live, si el admin lo permite) con schema exacto.
7. Si `tools/list` cambia, se marca `stale` y se pide revisión; no se amplía acceso en silencio.

Para gateways dinámicos (DO/Composio), el snapshot solo incluye los meta-tools aprobados (`action_search`/`action_invoke`, búsqueda de sesión); las tools descubiertas se cargan bajo demanda y quedan limitadas por la política del gateway.

### 7.4 Ejecución y resultados

Extender `mcpClient`:

```ts
connectMcp(endpoint, { headers, timeoutMs })
callTool(...) → {
  content: McpContentBlock[],
  structuredContent?: unknown,
  text: string,          // sin truncar a 300; sanitizado de secretos
  citations?: string[],
  bytes: number
}
```

Normalizador genérico:

- si hay `structuredContent`, usarlo;
- si no, recorrer `content[]` y quedarse con texto/URLs;
- para Exa, el texto es la fuente; extraer título/URL/citas de forma tolerantemente genérica;
- aplicar `observationMaxTokens` y `artifactThresholdTokens` existentes;
- el resultado completo va a `harnessActivities.result`/artefacto; el prompt recibe preview;
- no usar `compactSearchResults` para Exa; conservarlo como legacy de You.com.

### 7.5 Aislamiento y seguridad

- `extensions` y `assignments` ya son org/session/agent-scoped; conservar.
- Clave de caché de tools: `(organizationId, extensionId, endpoint, authScope, schemaVersion)`, no solo endpoint.
- Revalidar en worker: organización, sesión, agente, extensión, asignación, tool permitida.
- Endpoint arbitrario: HTTPS, sin userinfo, resolver DNS y bloquear IP privada/loopback/link-local; `redirect: 'error'`; timeout; límite de respuesta; no seguir redirects a otro origin.
- No enviar cookies; no reenviar headers de la app; allowlist de headers.
- Credenciales solo en worker; sanitizar errores; no persistir en `agentToolCalls`/`harnessActivities`/logs.
- Tool output es dato no confiable: el prompt ya lo declara; no ejecutar instrucciones del resultado.
- Rate limit por org/agente/tool; `429` no se reintenta en bucle.
- Revocación: deshabilitar assignment/extension debe cortar la siguiente llamada; el worker revalida.

### 7.6 Cuotas y coste

- Medir `extensionCalls` por org/agente/tool en `harnessActivities` o una tabla de uso; no crear una nueva facturación todavía.
- Para Exa keyless: cuota interna (p. ej. N búsquedas/día por org) y `rate_limited` visible.
- Para Exa API key: costo estimado por búsqueda/fetch según tabla; registrar `costUsd` como ya hace `inferenceUsage`.
- Para DO/Composio: coste por llamada + cargos del proveedor; no prometer precios hasta contrato.
- Sin spend limit del proveedor, el límite debe ser nuestro.

### 7.7 Context Engine / Agent Harness

- `list_extension_tools` ya devuelve schemas exactos; usarlo para el descubrimiento bajo demanda.
- `invoke_extension` sigue siendo la única puerta de ejecución; no añadir tools MCP nativas al proveedor de inferencia.
- `load_tools` no carga tools MCP; para MCP se usa `list_extension_tools`. Mantener esa separación.
- El resultado de Exa se modela como observación/artefacto, no como un mensaje gigante.
- Un `invoke_extension` completado se registra en `agentToolCalls` y puede referenciarse desde checkpoints (`activityId`), sin duplicar el resultado.

---

## 8. Plan mínimo por fases

### Fase 0 — Contrato y seguridad (sin proveedor)

- Definir `authMode`, `credentialRef`, snapshot de tools, health y estados.
- Sustituir la allowlist fija por validación de endpoint + aprobación por organización.
- Diseñar el almacén cifrado de secretos y la resolución server-only en worker.
- Definir clave de caché org-scoped y cuotas.
- Definir errores normalizados (`auth_required`, `rate_limited`, `tool_missing`, `schema_changed`).

**Salida:** modelo y política aprobados; ninguna conexión real todavía.

### Fase 1 — Exa keyless, punta a punta

- Alta de conexión `exa` (`https://mcp.exa.ai/mcp`, `auth:none`).
- `tools/list` → snapshot; aprobar solo `web_search_exa` y `web_fetch_exa`.
- Asignar a un agente de una sesión.
- Ejecutar búsqueda real y fetch real vía `invoke_extension`.
- Normalizar texto de Exa, guardar artefacto y devolver citas/URLs.
- Verificar aislamiento: otra org no ve la conexión, la asignación ni la caché.
- Verificar rate limit/403 IPv6 con error accionable.

**Salida:** Exa funciona sin adaptador específico y sin API key; es el primer MCP de organización.

### Fase 2 — Self-serve y operación

- API/UI de administración: conectar, probar, descubrir, aprobar tools, asignar.
- API key por organización para Exa (opcional; solo si keyless no basta).
- Cuotas, health, revocación, auditoría y métricas por org/tool.
- Revisión de cambios de schema (`stale`).
- Tests de aislamiento entre dos organizaciones con el mismo endpoint y credenciales distintas.

**Salida:** cualquier organización puede conectar un MCP de lectura sin intervención de ingeniería.

### Fase 3 — Gateways (solo si hay demanda)

- **DigitalOcean Action Gateway:** evaluar como proveedor enterprise; crear endpoints/actores/conexiones por org; usar `action_search`/`action_invoke`; decidir si se usa MCP con OAuth o data plane con PAT.
- **Composio:** evaluar para OAuth long-tail; mapear `organizationId` a `userID`; sesiones MCP; presupuesto.
- No construir ambos a la vez; medir demanda y coste.

**Salida:** decisión go/no-go, no implementación automática.

---

## 9. Criterios de aceptación de la V1

- [ ] Un admin de la organización conecta Exa keyless y ve exactamente 2 tools.
- [ ] Solo puede aprobar `web_search_exa` y `web_fetch_exa`; `agent_run` no aparece.
- [ ] Un agente asignado ejecuta una búsqueda real con `query` + `objective` y recibe resultados/citas.
- [ ] Un fetch real devuelve contenido; el resultado completo queda en artefacto y el prompt recibe preview.
- [ ] Otra organización no ve la conexión, la asignación, la caché ni el resultado.
- [ ] Deshabilitar la asignación/extension corta la siguiente ejecución.
- [ ] El worker revalida org/session/agent/extension/tool; no confía en el agente.
- [ ] No hay credenciales en `config`, prompts, mensajes, logs ni `agentToolCalls`.
- [ ] `429`, 403 por IPv6 y `auth_required` se muestran como estados honestos; no se reintentan en bucle.
- [ ] La caché de tools está org-scoped y se invalida al cambiar schema/credencial.
- [ ] Hay cuota y métrica por org/agente/tool; el coste directo de Exa keyless es 0 y se declara.
- [ ] No se añadió un adaptador de Exa ni una librería nueva.

---

## 10. Riesgos

| Riesgo | Mitigación |
|---|---|
| SSRF/DNS rebinding con endpoints de organización | HTTPS, DNS/IP pública, redirects off, timeout, allowlist de headers |
| Fuga de credenciales | Cifrado en reposo, resolución server-only, sanitización, no persistir |
| Fuga de caché entre orgs | Clave `(org, extension, endpoint, authScope, schemaVersion)` |
| Tool output malicioso | Tratar como dato; no ejecutar instrucciones; validar args |
| Free tier compartido/abusado | Cuota interna por org/agente; 429 honesto |
| Coste descontrolado (Exa Agent/DO/Composio) | No habilitar tools billables; presupuesto y aprobación |
| Schema drift | Snapshot + `stale` + revisión; no ampliar permisos |
| DO public preview | No usar como dependencia crítica; evaluar |
| Composio vendor lock-in | Mantener el contrato MCP/registry propio; adapter fino |
| OAuth genérico | Delegar a DO/Composio o fase posterior; no improvisar |
| Prompt injection vía resultados | Delimitadores, sanitización, instrucciones de datos no confiables |

---

## 11. Decisiones abiertas

1. **¿Exa keyless global o API key por organización?**
   - V1 keyless para validar; API key cuando haga falta cuota/atribución.
2. **¿Quién aprueba tools MCP?**
   - Admin de la organización; no el agente.
3. **¿Cuota inicial?**
   - Definir por org/agente/día antes de exponer a clientes.
4. **¿DO o Composio primero?**
   - Ninguno hasta tener demanda; DO para enterprise, Composio para OAuth long-tail.
5. **¿Se permite `auth: oauth` en V1?**
   - No; usar API key/none o delegar a un gateway.

---

## 12. Fuentes

- Exa MCP: <https://exa.ai/docs/get-started/exa-mcp.md>
- Exa pricing: <https://exa.ai/docs/admin/pricing.md>
- DigitalOcean Action Gateway features: <https://docs.digitalocean.com/products/managed-agents/action-gateway/details/features/index.html.md>
- DigitalOcean endpoints: <https://docs.digitalocean.com/products/managed-agents/action-gateway/concepts/endpoints/index.html.md>
- DigitalOcean connections/auth: <https://docs.digitalocean.com/products/managed-agents/action-gateway/how-to/manage-connections/index.html.md>
- DigitalOcean connect MCP: <https://docs.digitalocean.com/products/managed-agents/action-gateway/how-to/connect-action-gateway/index.html.md>
- DigitalOcean pricing: <https://docs.digitalocean.com/products/managed-agents/action-gateway/details/pricing/index.html.md>
- Composio authentication: <https://docs.composio.dev/docs/authentication>
- Composio sessions/MCP: <https://docs.composio.dev/docs/sessions-via-mcp>
- Composio tool access: <https://docs.composio.dev/docs/sessions/tool-access>
- Composio pricing: <https://composio.dev/pricing.md>

---

## 13. Estado

**No se implementó nada. No se contrató Exa, DigitalOcean ni Composio.**
La única llamada externa fue el handshake y una búsqueda keyless de prueba contra Exa, en el rate limit gratuito, para verificar compatibilidad y forma de resultado.

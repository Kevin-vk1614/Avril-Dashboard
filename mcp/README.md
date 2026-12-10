# Avril MCP — solo lectura

Servidor MCP (JSON-RPC 2.0 sobre HTTP) que expone el plano de control de Avril a
**cualquier agente externo** que hable MCP. No contiene lógica de Hermes,
OpenClaw ni DSH: sólo Convex.

## Contrato

```text
POST /mcp     Authorization: Bearer <token>    JSON-RPC (initialize, tools/list, tools/call)
GET  /mcp                                      405 (sin stream servidor→cliente)
GET  /health                                   { ok, version, tools }
```

Herramientas (v1, todas de lectura):

| Tool | Devuelve |
|---|---|
| `get_session_context` | empresa, agentes, intenciones, últimas actividades con resumen |
| `list_agents` | agentes con rol, arnés, orquestador y si son externos |
| `get_intentions` | intención estratégica + particulares por arnés |
| `get_my_intention` | tu intención (agentKey/arnés) + estratégica |
| `list_activities` | actividades **vinculadas a tu sesión** (estado, arnés, resumen) |
| `get_activity_result` | resultado completo de una actividad de tu sesión |

## Aislamiento

- El token resuelve **(sessionId, agentKey)**; no existe parámetro `sessionId`.
- Actividades/resultados: sólo las vinculadas por `agentToolCalls.activityId`
  (la misma traza que usa el Dashboard). Si pedís un `activityId` de otra sesión,
  la tool falla y no devuelve nada.
- Fichero de tokens: `MCP_TOKENS_FILE` (0600), con **hash sha256** del token.

## Configuración

`/home/gerry/avril-mcp/mcp.env` (0600):

```sh
CONVEX_URL=https://academic-chinchilla-476.convex.cloud
CONVEX_SERVER_SECRET=<dev>
SWARMY_TENANT_ID=AVRIL_STAGING_TENANT
MCP_HOST=127.0.0.1
MCP_PORT=4020
MCP_TOKENS_FILE=/home/gerry/avril-mcp/tokens.json
CONVEX_REPO_JSON=/home/gerry/apps/Avril-Dashboard/package.json
```

`tokens.json`:

```json
{
  "<sha256(token)>": { "sessionId": "…", "agentKey": "marketing", "label": "Hermes seat" }
}
```

Generar un token (en el host, sin imprimirlo):

```sh
umask 077
tok=$(openssl rand -hex 32)
node -e 'const fs=require("fs"),c=require("crypto");const [f,s,a,t]=process.argv.slice(1);const j=JSON.parse(fs.readFileSync(f,"utf8"));j[c.createHash("sha256").update(t).digest("hex")]={sessionId:s,agentKey:a};fs.writeFileSync(f,JSON.stringify(j,null,2))' \
  /home/gerry/avril-mcp/tokens.json <sessionId> <agentKey> "$tok"
printf 'MCP_AVRIL_API_KEY=%s\n' "$tok" >> <ruta-al-.env-del-seat>
```

## Exposición

Loopback `127.0.0.1:4020` + Caddy con TLS:

```
mcp.enterprise.avril.life {
    reverse_proxy 127.0.0.1:4020
}
```

`mcp.app.avril.life` requiere un registro A en el DNS de `app.avril.life`
(Vercel) apuntando a la IP del host; cuando exista, se agrega el bloque Caddy.

## Límites

- Sólo lectura. Delegación/escrituras son F2/F3.
- Actividades asignadas por UI (sin traza `agentToolCalls`) no aparecen: se
  prefirió no exponer nada antes que arriesgar cruce entre sesiones.
- Sin streaming; respuestas JSON o SSE de una sola respuesta.

## Estado F1 (dev, validado 2026-11-30)

- Servicio: `avril-mcp` en `127.0.0.1:4020` (systemd, enabled/active); TLS vía Caddy
  en `https://mcp.enterprise.avril.life/mcp`.
- Convex: **dev** `academic-chinchilla-476`, tenant `AVRIL_STAGING_TENANT`.
- Token scoped: sesión `m97277rgqhezjj37a16w7rr6gd8k1m0c`, agente `marketing`.
- Seat Hermes `hermes_test_01` conectado con `hermes mcp test avril` → 6 tools.
- Validado desde el agente Hermes (el mismo que usa su UI):
  - `mcp__avril__get_session_context` devolvió empresa, 5 agentes, intención
    estratégica y la actividad real `act_mx3jkzjj_l8kpc0` (completed).
  - `mcp__avril__get_activity_result` con una actividad de otra sesión
    (`act_mwyqe2yv_bkkduc`, Harneses QA) fue rechazada con el mensaje de aislamiento.
- Actividades asignadas por UI sin traza `agentToolCalls` no aparecen (decisión de
  seguridad hasta que `harnessActivities` tenga `sessionId`).

## Pendiente para `mcp.app.avril.life`

El hostname solicitado no resuelve. Hace falta un registro DNS en la zona de
`app.avril.life` (Vercel DNS):

```
A  mcp.app.avril.life  →  13.140.138.74
```

Cuando exista, agregar el bloque Caddy equivalente a
`mcp.enterprise.avril.life` y actualizar `mcp_servers.avril.url` en el seat.

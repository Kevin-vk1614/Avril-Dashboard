# Agent Router

Servicio mínimo que conecta el Dashboard con agentes externos (seats) sin que el
Dashboard conozca el runtime. Primer adaptador: **Hermes**.

## Contrato

```text
POST /run          Authorization: Bearer <ROUTER_TOKEN>
  { seatRef, runtimeSessionKey, message, systemPrompt?, timeoutMs? }
  → { ok: true, reply, seatRef, runtimeSessionKey, durationMs }

GET /health        → { ok: true, version, seats: [seatRef...] }
```

- `seatRef` = `"<runtime>:<plano>:<companyId>"`, p. ej. `hermes:enterprise:hermes_test_01`.
- `runtimeSessionKey` = `"avril:<sessionId>:<agentKey>"` → continuidad de sesión en el runtime
  (Hermes: `X-Hermes-Session-Id`).
- El router es **loopback** (`127.0.0.1:4010`). No se publica; si algún día hace falta acceso
  remoto, va detrás de Caddy con TLS y el mismo Bearer.
- Credenciales sólo en `SEATS_FILE` (0600); nunca se devuelven ni se escriben en logs.

## Configuración

`/home/gerry/agent-router/router.env` (0600):

```sh
ROUTER_HOST=127.0.0.1
ROUTER_PORT=4010
ROUTER_TOKEN=<secreto>
SEATS_FILE=/home/gerry/agent-router/seats.json
```

`/home/gerry/agent-router/seats.json` (0600):

```json
{
  "hermes:enterprise:hermes_test_01": {
    "runtime": "hermes",
    "baseUrl": "http://127.0.0.1:28642",
    "apiKey": "<API_SERVER_KEY del seat>",
    "model": "hermes-agent"
  }
}
```

La URL y la llave se obtienen del launcher del plano enterprise:
`GET http://127.0.0.1:3100/api/companies/<companyId>` con `Authorization: Bearer <LAUNCHER_TOKEN>`.

## Instalación (vps-avril0t)

```sh
sudo install -d -m 750 -o gerry -g gerry /home/gerry/agent-router
# copiar agent-router.mjs, router.env, seats.json
sudo install -m 644 router/agent-router.service /etc/systemd/system/agent-router.service
sudo systemctl daemon-reload && sudo systemctl enable --now agent-router
curl -s http://127.0.0.1:4010/health
```

## Variables del Dashboard

```sh
AGENT_ROUTER_URL=http://127.0.0.1:4010   # loopback o túnel SSH
AGENT_ROUTER_TOKEN=<mismo ROUTER_TOKEN>
```

## Límites (a propósito)

- Sin delegación, sin cola, sin tools: sólo conversación.
- Un adaptador (Hermes). OpenClaw y DSH quedan para después.
- Sin reintentos automáticos: un fallo se devuelve tal cual al Dashboard.

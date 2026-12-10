# Prueba local del Dashboard (rama `feat/dashboard-consolidation`)

Guía para probar a mano lo existente y lo nuevo, sin desplegar nada.

---

## 1. Estado del entorno

| Pieza | Valor |
|---|---|
| Rama | `feat/dashboard-consolidation` |
| Último commit | `f4356ae` (P5: capacidades y ejecuciones en Agent Office) |
| App | `http://localhost:3000` (`next dev`) |
| Convex | dev `academic-chinchilla-476` (tenant `AVRIL_STAGING_TENANT`) |
| Worker | local, `WORKER_MODE=reactive`, 4 arneses |
| Túneles SSH | `127.0.0.1:3101` → Enterprise connector · `127.0.0.1:4010` → Agent Router |

Los túneles son los que permiten probar Hermes desde local. Si se caen, el Add Agent
devuelve 503.

### Variables de `.env.local` que importan

| Variable | Estado | Para qué |
|---|---|---|
| `NEXT_PUBLIC_CONVEX_URL`, `CONVEX_SERVER_SECRET` | ✅ | Backend |
| `DASHBOARD_SESSION_SECRET` | ✅ | Cookie de wallet firmada (identidad) |
| `NEXT_PUBLIC_DASHBOARD_APP_TOKEN` / `DASHBOARD_APP_TOKEN` | ✅ | Token de operador que ya usa la UI |
| `SWARMY_TENANT_ID`, `SWARMY_WORKSPACE_ID` | ✅ | Cola y eventos |
| `ENTERPRISE_CONNECTOR_URL/TOKEN`, `AGENT_ROUTER_URL/TOKEN` | ✅ | Hermes / agentes externos |
| `SWARMY_OPERATOR_WALLETS` | vacío | Solo si quieres operar sin el token de la UI |

---

## 2. Arranque

```bash
# 1. App
npm run dev            # http://localhost:3000

# 2. Worker (necesario para que se ejecuten actividades y capacidades)
npm run harness:worker:reactive
#   alternativa puntual, procesa lo pendiente y sale:
npm run harness:worker:once

# 3. Tu wallet necesita membresía en la organización por defecto
npm run dev:grant -- 0xTU_WALLET admin
```

Roles: `viewer` (solo lectura) · `operator` (ver y ejecutar) · `admin` (además,
habilitar/deshabilitar capacidades) · `owner` (igual que admin).

> En dev ya existen dos membresías de prueba: `0xeeae…5296` = **admin** y
> `0xe2e0…00e2` = **viewer** (útil para comprobar que administrar devuelve 403).

---

## 3. Entrar

1. Abre `http://localhost:3000`.
2. Conecta tu wallet (firma el mensaje; la cookie dura 12 h).
3. Ve a **Agent Office** (`/agents/office`).
4. Elige la sesión **“Avril · Swarmy”** en el selector superior.

Esa sesión ya trae: orquestador `swarm-strategy`, los 4 arneses y el agente externo
`ent:hermes_test_01`.

---

## 3-bis. Login SIWE (F1)

El login ya no firma un texto libre: el servidor emite un mensaje **EIP-4361** y la wallet lo firma.

```
GET  /api/auth/nonce?address=0x…   → mensaje EIP-4361 (dominio, uri, chainId, nonce, issuedAt)
cliente                            → personal_sign del mensaje
POST /api/auth/session             → verifica dominio + firma + nonce de un solo uso
                                     y emite cookie v2 con { address, authProvider }
```

- **Hay que volver a iniciar sesión**: las cookies anteriores (v1) quedan invalidadas a propósito.
- El nonce vive en Convex (`authNonces`), caduca en 5 minutos y se consume al verificar.
- El dominio sale de `NEXT_PUBLIC_APP_URL` + `SIWE_ALLOWED_DOMAINS`; en dev se acepta el host real.
- El proveedor es un metadato (`authProvider`): hoy `waap` o `injected`. La capa es agnóstica —
  migrar a `@celomx/wallet-embed` solo añade adaptadores.

Pruebas:

```bash
npm run siwe:domain:check   # allowlist de dominios, chain, statement
npm run siwe:check          # E2E: challenge, login, replay, firma ajena, dominio ajeno, mensaje viejo
```

---

## 3-ter. Organizaciones, aislamiento e invitaciones (F4)

Cada wallet puede pertenecer a varias organizaciones. La **activa** vive en la cookie de sesión
y todas las rutas de proyectos la leen de ahí (nunca del body ni de un "default").

- **Selector** en el Topbar: lista tus organizaciones, crea una nueva y cambia la activa.
- **Invitar**: botón en el selector (solo `admin`/`owner`) → genera un link `/join/<token>`
  válido 7 días con rol `operator`. El colega entra con su wallet y acepta.
- **Proyectos existentes**: viven en la organización `Default`. Para verlos con tu wallet:

```bash
npm run dev:grant -- 0xTU_WALLET admin   # te agrega a Default
```

- Si una wallet no tiene organización, las rutas de proyectos responden
  `409 ORGANIZATION_REQUIRED` y el selector invita a crear una.

Verificación:

```bash
npm run org:check   # A y B con organizaciones distintas; invitación; aislamiento
```

---

## 4. Probar lo que ya existía

### Orquestador y chat
1. Selecciona el orquestador en el mapa → se abre el chat del agente.
2. Pregunta: *“¿Cómo está la sesión y qué actividades hay?”* → debe llamar
   `run_overview` / `list_activities` con datos reales.
3. Pide: *“Asigna una actividad de site_audit al arnés marketing”* → devuelve una
   **propuesta**, no la ejecuta.

### Aprobaciones humanas
1. Con la propuesta en pantalla, confírmala.
2. Verifica que aparece en **Runs** como `activity.assigned` → `activity.started` →
   `activity.completed` cuando el worker la procesa.

### Intenciones
1. En el chat: *“Fija la intención estratégica: priorizar clientes enterprise.”*
2. Recarga y comprueba que `get_intentions` la devuelve.

### Metacognición
- En la consola del worker verás `[metacognition] <agente>: 200 skipped (not_due)`;
  es el ciclo periódico. Fuerza uno desde `/founder/control-plane` si lo necesitas.

### Arneses y salud
- Panel de arneses en Agent Office: 4 conectados, último latido.
- Pausa / Kill desde el detalle del agente (requiere token de operador o wallet en
  `SWARMY_OPERATOR_WALLETS`).

---

## 5. Probar las capacidades nuevas

Capacidades ya registradas en la organización:

| key | tipo | tools | notas |
|---|---|---|---|
| `you-free` | MCP | `you-search`, `you-extract`, `you-discover` | You.com Free, solo lectura |
| `you-free-write` | MCP | `you-search` marcada como `write` | sirve para verificar que **la escritura se rechaza** |
| `web-fetch` | nativa (`tool`) | `fetch_url` | fetch web con anti-SSRF |

`you-free` y `web-fetch` están asignadas al agente `swarm-strategy`.

### 5.1 Ver y administrar capacidades
1. En Agent Office, selecciona `swarm-strategy`.
2. Baja al panel **Capacidades / Ejecuciones**.
3. Verás cada capacidad con su estado y sus tools.
4. Pulsa **Deshabilitar** en `you-free` y recarga: queda deshabilitada.
5. Pulsa **Habilitar** para devolverla.
6. Entra con la wallet **viewer** y repite: debe responder
   *“Rol insuficiente…”* (403).

### 5.2 Ejecutar You.com desde el chat
En el chat del orquestador:

```
Lista mis capacidades y ejecuta you-search con la consulta "Model Context Protocol".
```

1. El modelo llama `list_extensions` y luego `invoke_extension`.
2. Devuelve un `activityId` (la ejecución va a la cola, no es síncrona).
3. Pregunta: *“¿Cuál fue el resultado de la actividad act_…?”* → `get_activity_result`.
4. En la pestaña **Ejecuciones** del panel verás la fila real con estado, latencia y
   HTTP status.

### 5.3 Ejecutar Fetch
```
Invoca la capacidad web-fetch con la tool fetch_url para https://example.com
```

- Debe completar y devolver el texto de “Example Domain”.
- Prueba luego con `http://127.0.0.1/`: la actividad debe **fallar** con
  `fetch_blocked:url_blocked` (protección anti-SSRF). Es el comportamiento correcto.

### 5.4 Comprobar que no hay polling
- La pestaña **Ejecuciones** solo carga al abrirla o al pulsar **Actualizar**.
- En DevTools → Network no debe haber peticiones periódicas a
  `/api/orchestration/extensions/runs`.

### 5.5 Escrituras bloqueadas
Intenta invocar `you-free-write` → debe rechazar con
`write_requires_proposal` (el bloque no habilita escrituras externas).

---

## 6. Probar la conexión de Hermes

Requisito: túneles `:3101` y `:4010` activos.

1. Agent Office → **Add Agent** (botón junto al selector de sesión).
2. El modal lista los seats del plano Enterprise:
   - `acme_demo` — libre
   - `hermes_test_01` — ligado a la sesión “Harneses QA”
3. Conecta un seat como **worker** u **orquestador**.
4. Si lo conectas como orquestador, el agente externo `ent:<companyId>` pasa a
   mandar la sesión y el chat externo se enruta por el Agent Router.
5. Verifica:
   ```bash
   curl -s http://127.0.0.1:4010/health        # router + seats
   curl -s -H "Authorization: Bearer $ENTERPRISE_CONNECTOR_TOKEN" \
        http://127.0.0.1:3101/api/enterprise/seats
   ```
6. Para desconectar: mismo modal → **Disconnect**.

**Advertencias reales** (documentadas en `HANDOFF.md`):
- El gateway de Hermes descubre MCP de forma perezosa; tras un reinicio el primer
  agente puede quedarse sin las tools `mcp__avril__*` aunque `hermes mcp test avril`
  las vea.
- El seat `hermes_test_01` quedó en estado inconsistente en QA; si el chat externo no
  responde, desconecta y vuelve a conectar para forzar un `runtimeEpoch` nuevo.
- `mcp.app.avril.life` sigue pendiente de DNS; se usa `mcp.enterprise.avril.life`.

---

## 7. Si algo se ve raro

```bash
# reinicio limpio (borra la caché de compilación)
pkill -f "next dev" ; rm -rf .next ; npm run dev

# detener el worker
pkill -f harness-worker

# volver a dejar la rama en su sitio
git status && git log --oneline -1
```

- **“No veo el diseño / falta CSS”** → caché de `.next` corrupta: reinicio limpio.
- **“La ejecución se queda en queued”** → el worker no está corriendo.
- **401 en el panel de capacidades** → falta la sesión de wallet (cookie expirada).
- **403 al habilitar** → tu wallet no es `admin`/`owner` en esa organización.
- **503 al abrir Add Agent** → túneles SSH caídos.

---

## 8. Cuota

El worker reactivo consume ~2–3 mil function calls/día en reposo. Para pruebas
puntuales, usa `npm run harness:worker:once` y no lo dejes corriendo.

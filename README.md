# WhatsApp API

API para enviar mensajes de WhatsApp (texto y adjuntos) con panel web para vincular la
cuenta (QR), ver el estado y enviar. Por dentro delega la conexión con WhatsApp al motor
**WAHA** (engine NOWEB, sin Chromium); nuestra capa Node expone las rutas de siempre
(fachada) más una web UI en `/`.

> Este README es **bitácora viva del proyecto**. Cada iteración suma una sección al final
> con lo que se hizo, las decisiones tomadas, problemas encontrados y pendientes. Está
> pensado para que cualquiera (incluyendo Claude en sesiones futuras) pueda recuperar
> contexto rápido.

## Arquitectura general

```
  Sistemas / navegador
        │  (mismas rutas HTTP de siempre + web UI en /)
        ▼
  whatsapp-api  (Node/Express — fachada legacy + web UI)   ← nuestro código
        │  HTTP interno (red docker), header X-Api-Key
        ▼
  waha  (devlikeapro/waha, engine NOWEB)                   ← motor mantenido por la comunidad
        │  sesión persistida en volumen ./waha-sessions
        ▼
  WhatsApp
```

## Stack técnico

- **Node 18+ / Express** — capa propia (`server.js` + `wahaClient.js`).
- **WAHA (`devlikeapro/waha`, engine NOWEB)** — motor WhatsApp, sin Chromium.
- **Docker Compose** — dos servicios (`waha` + `whatsapp-api`), un solo despliegue.

## URLs y endpoints (contrato de la fachada)

Todas las rutas aceptan un parámetro **opcional** `session` (body o query) para elegir
el número; si se omite, operan sobre la sesión por defecto (`WAHA_SESSION`, `default`).
Si `FACADE_API_KEY` está definida, todas exigen el header `X-Api-Key` (la web UI en `/`
sigue pública y lo adjunta desde el navegador).

| Ruta | Método | Descripción |
|---|---|---|
| `/` | GET | Web UI (sesiones, QR, estado, envío, historial). Pública. |
| `/sessions` | GET | `{ sessions: [{ name, status }] }` — lista las sesiones (números) con su estado. |
| `/sessions` | POST | `{ name }` → crea/arranca una sesión. `{ ok: true, name }`. |
| `/sessions/:name` | DELETE | Elimina la sesión por completo (config + auth en WAHA): desaparece del listado; volver a usarla exige crearla y re-escanear QR. `{ ok: true, name }`. |
| `/sessions/:name` | PATCH | `{ newName }` → renombra (recrea con el nombre nuevo y borra el viejo; **no** preserva la vinculación). `{ ok: true, oldName, newName }`. `422` si `newName` ya existe. |
| `/status` | GET | `{ ready: true|false }` (`ready` = sesión `WORKING`). `?session=`. |
| `/qr` | GET | `{ qr: <dataURL PNG> }`; `404` si ya está conectado o sin QR. `?session=`. |
| `/connect` | POST | Crea/arranca la sesión. `{ ok: true }`. `?session=`. |
| `/disconnect` | POST | Detiene la sesión (conserva autenticación). `{ ok: true }`. `?session=`. |
| `/logout` | POST | Cierra sesión de verdad (borra auth, fuerza nuevo QR). `?session=`. |
| `/send-message` | POST | `multipart/form-data`: `number`, `message` (opc.), `file` (opc.), `session` (opc.). |
| `/send-message-get` | GET | query: `number`, `message`, `file` (base64), `fileName`, `fileType`, `session`. |

Envío — ejemplos `curl`:

```bash
# Texto
curl -X POST http://localhost/send-message \
  -F 'number=573001234567' -F 'message=Hola desde la API'

# Con archivo
curl -X POST http://localhost/send-message \
  -F 'number=573001234567' -F 'message=Adjunto' -F 'file=@/ruta/archivo.jpg'
```

## Despliegue

```bash
cp .env.example .env         # y poné un valor propio en WAHA_API_KEY
docker compose up -d --build # primera vez (o cuando cambie el código)
```

1. Abrí `http://<host>/`, aparece el QR, escanealo **una vez** desde WhatsApp →
   Dispositivos vinculados.
2. En adelante, cada `docker compose up -d` **reconecta solo, sin QR** (la sesión queda
   en el volumen `./waha-sessions`). Solo se vuelve a pedir QR si cerrás sesión a
   propósito o WhatsApp te desvincula desde el teléfono.

## Tests

```bash
node test/smoke.js   # smoke test de la fachada contra un WAHA simulado (sin WhatsApp real)
```

## Iteraciones planificadas

| # | Objetivo | Estado |
|---|---|---|
| 1.0 | Migrar de whatsapp-web.js roto a fachada sobre WAHA + web UI | 🔨 Lista para deploy |
| 1.1 | Multi-sesión (varios números) + auth de fachada opt-in | ✅ Desplegada (2026-11-03, chillones.lat) |
| 1.2 | Login de admin + token obligatorio en toda la API | ✅ Desplegada (constatado 2026-12-01: chillones.lat responde 401 `login_requerido` sin credencial) |
| 1.3 | Eliminar/renombrar sesiones + modals HTML + fix del QR (update WAHA) | 🚧 QR arreglado en prod (WAHA actualizado 2026-12-01); panel nuevo pendiente de commit/push de Juan + rebuild |
| 1.4 | "Botones" con link externo en los mensajes (links en texto) | 🔨 Lista para deploy — código completo y testeado; falta commit/push de Juan + checkout selectivo y rebuild en el server |

## Bitácora de iteraciones

### Iteración 1.0 — Fachada sobre WAHA (NOWEB) + web UI

| | |
|---|---|
| **Fecha** | 2026-09-16 |
| **Estado** | 🔨 Lista para deploy (pendiente re-escaneo de QR en el primer arranque) |
| **Objetivo** | La versión anterior (`whatsapp-web.js@1.19.1` + Chromium) se caía en producción con `Cannot read ... 'getChat'` y un loop `LOGOUT` + "Execution context was destroyed" que tumbaba el proceso. Se buscó una solución que no haya que re-desplegar cada vez que WhatsApp cambia, con interfaz gráfica y despliegue de una sola vez. Diseño en [docs/superpowers/specs/2026-09-16-whatsapp-waha-facade-design.md](docs/superpowers/specs/2026-09-16-whatsapp-waha-facade-design.md). |

#### Qué se hizo
- Se delegó la conexión con WhatsApp al motor **WAHA** (engine NOWEB, sin Chromium),
  como contenedor aparte en el `docker-compose.yml`. Esto elimina la clase de fallos de
  puppeteer del log (todos venían de la capa Chromium).
- [`wahaClient.js`](wahaClient.js) — cliente HTTP fino contra WAHA (único módulo que
  conoce su API): estado, arranque/parada/logout de sesión, QR y envío de texto/media.
- [`server.js`](server.js) reescrito como **fachada**: expone las mismas rutas legacy
  (`/qr`, `/status`, `/connect`, `/disconnect`, `/send-message`, `/send-message-get`) con
  el mismo contrato, traduciendo por dentro a WAHA; sirve la **web UI**; engancha la
  sesión al boot con reintentos; agrega handlers de `unhandledRejection`/`uncaughtException`.
- [`public/index.html`](public/index.html) — web UI (estado, QR, formulario de envío,
  historial, botones conectar/detener/cerrar sesión).
- `Dockerfile` simplificado (ya no instala Chromium); `docker-entrypoint.sh` eliminado
  (limpiaba locks de Chromium, ya no aplica); `package.json` sin `whatsapp-web.js` ni
  `qrcode`; `docker-compose.yml` con `waha` + `whatsapp-api` y volumen `./waha-sessions`.
- [`test/smoke.js`](test/smoke.js) — smoke test de la fachada contra un WAHA simulado.

#### Decisiones tomadas (con el usuario)
- **Enfoque:** plataforma mantenida en vez de seguir manteniendo `server.js` a mano
  (Juan lo eligió), para no re-desplegar ante cada cambio de WhatsApp.
- **Motor WAHA + engine NOWEB** (recomendación de Claude, aceptada): sin Chromium →
  ataca de raíz los crashes del log.
- **Conservar el contrato HTTP actual** (requisito explícito de Juan): los consumidores
  existentes no cambian nada; se suma la web UI encima.

#### ⏳ Diferido — NO perder
- ⏳ **Re-escaneo de QR una vez** — la sesión de `whatsapp-web.js` no es reutilizable por
  WAHA; en el primer deploy hay que escanear el QR. Después persiste en el volumen.
- ⏳ **Webhooks / recepción de mensajes** — la API es solo de envío; no se agregó
  recepción. Retomar si se necesita responder/registrar entrantes.
- ⏳ **Multi-número / multi-sesión** — v1 usa una sola sesión (`WAHA_SESSION=default`).
- ⏳ **Auth de la web UI** — v1 asume exposición controlada. Si queda pública en internet,
  agregar login antes de operar.
- ⏳ **Historial de envíos server-side** — hoy el historial vive solo en el navegador.
- ⏳ **TLS + puerto 80 en el EC2 (`chillones.lat`)** — el deploy usa certbot standalone,
  que compite por el puerto 80 con el contenedor (en `despliegue` se hacía `docker stop`
  antes de renovar). Definir esquema estable (reverse proxy / certbot webroot) para que
  la renovación no choque con la API. No bloqueante para levantar el stack.

#### Cambio de contrato a tener en cuenta
- El campo `id` de la respuesta de envío mantiene el **nombre**, pero su **valor cambia de
  forma** (lo genera WAHA/NOWEB, no `whatsapp-web.js`). Sigue siendo un id de mensaje.
- Mejora: si la sesión no está conectada, `/send-message[-get]` responde **`409`** (antes
  era un `500` con el error `getChat`).

#### Notas de despliegue
- Destino: **EC2 AWS** (`ubuntu@ec2-...us-east-2`, amd64) — la imagen `devlikeapro/waha`
  corre nativa; no aplica el tema ARM.

#### Tests
- Smoke test: **10 checks** de la fachada (status, qr, envío texto/imagen/archivo por POST
  y GET, guard 409, normalización de número) contra WAHA simulado. Todos en verde.
  Sin WhatsApp real (eso se verifica a mano tras el deploy).

---

### Iteración 1.1 — Multi-sesión (varios números) + auth de fachada opt-in

| | |
|---|---|
| **Fecha** | 2026-11-03 |
| **Estado** | ✅ Desplegada 2026-11-03 en chillones.lat (Oracle ARM): `/sessions` responde 200, sesión `default` sigue `WORKING`. Smoke 18/18. |
| **Objetivo** | Dar soporte a **varias sesiones de WhatsApp simultáneas** (un número por tienda) y **autenticación de la fachada**, como prerequisito de una APK de gestión de tienda (proyecto aparte) donde cada tienda elige de qué sesión salen sus notificaciones. Resuelve los diferidos "Multi-número / multi-sesión" y (parcialmente) "Auth de la web UI" de la iteración 1.0. Diseño en [docs/superpowers/specs/2026-11-03-whatsapp-multisesion-auth-design.md](docs/superpowers/specs/2026-11-03-whatsapp-multisesion-auth-design.md). |

#### Qué se hizo
- **[wahaClient.js](wahaClient.js):** cada función (`getStatus`, `isReady`, `ensureStarted`,
  `stop`, `logout`, `getQrDataUrl`, `sendText`, `sendMedia`) recibe ahora `session` como
  primer argumento; helper `sess()` resuelve el default y **valida** el nombre
  (`[A-Za-z0-9_-]+`, evita inyección de ruta). Nueva **`listSessions()`**. Se exporta
  `DEFAULT_SESSION` (antes `SESSION`).
- **[server.js](server.js):** `getSession(req)` (body o query); nuevos **`GET /sessions`**
  (lista con estado) y **`POST /sessions`** (crea/arranca); todas las rutas legacy propagan
  `session`. Middleware **`requireApiKey`** opt-in: si `FACADE_API_KEY` está definida, exige
  `X-Api-Key` (o `?apikey=`) en toda ruta de API; la UI estática en `/` queda pública. La key
  se lee **por request** (activar/rotar sin reiniciar). Es **distinta** de `WAHA_API_KEY`.
- **[public/index.html](public/index.html):** barra con **selector de sesión** + botón
  **Nueva** + campo **API key** (persistida en localStorage). Helper `api()` que agrega
  `?session=` y el header `X-Api-Key`. Estado/QR/conexión/envío operan sobre la sesión activa;
  el historial marca `[sesión]`.
- **[test/smoke.js](test/smoke.js):** mock de WAHA **multi-sesión** (match por regex de
  sesión); aserciones de `session` (default y explícita), de `/sessions`, y **caso de auth**
  (401 sin key, 200 con key correcta, 401 con key equivocada). **18 checks**, todos en verde.
- **[.env.example](.env.example) + [docker-compose.yml](docker-compose.yml):**
  `FACADE_API_KEY` opcional documentada (vacía = API abierta, legacy).

#### Decisiones tomadas (con el usuario)
- **Juan** (brainstorming 2026-11-03): la conexión de WhatsApp es **el mismo gateway (WAHA) en
  varias sesiones**, y la tienda elige la sesión. Pidió "procede con todos los proyectos, se
  muy meticuloso".
- **Retrocompatibilidad como requisito duro:** `/send-message` sin `session` → `default`; auth
  **opt-in** para no romper a chillones.lat ni a la web de TIENDA que hoy llaman sin auth.

#### ⏳ Diferido — NO perder
- ⏳ **Auth real de la web UI (login por usuario)** — la página sigue pública; la key vive en
  localStorage. Suficiente para exposición controlada; login por usuario sería otra iteración.
- ⏳ **Re-escaneo de QR por sesión** — cada número nuevo exige escanear su QR una vez (igual que
  la sesión única de la 1.0, ahora por sesión).
- ⏳ **Webhooks/recepción** y **persistencia server-side del historial** — siguen diferidos de la 1.0.

#### Notas de proceso
- ⚠️ **Deviación de política TI (una-carpeta-un-repo):** esta iteración se implementó desde una
  sesión de Claude Code anclada a la carpeta del proyecto **TIENDA**, no a la de `api_whatsapp`,
  por **decisión explícita de Juan** ("procede con todos los proyectos"). Queda la constancia
  acá como manda la política; la responsabilidad es de quien decide romperla.
- **Claude no ejecutó `git commit`:** el árbol queda listo; el commit lo hace Juan.

#### Tests
Suite final: **18 checks** del smoke test (baseline 10 de la 1.0 + 8 nuevos: sesión
default/explícita en envío POST y GET, `GET/POST /sessions`, 400 sin name, y 4 de auth).
Sin WhatsApp real (se verifica a mano tras el deploy). Sin migración de datos.

---

### Iteración 1.2 — Login admin + token al loguearse (DISEÑO acordado, sin código)

| | |
|---|---|
| **Fecha** | 2026-11-05 |
| **Estado** | 🚧 Diseño acordado en brainstorming (desde la sesión de TIENDA); **cero código tocado**. Spec pendiente. |
| **Objetivo** | Pedido de Juan: la API de envío exige token **siempre**; la gestión (crear sesiones, QR) queda detrás de un **login** de un solo admin. El token lo obtienen los sistemas al loguearse. Resuelve el diferido "Auth real de la web UI" de la 1.1. |

#### Diseño acordado (brainstorming 2026-11-05, en la sesión de TIENDA)
1. Credenciales (user/pass) y token en `./data/auth.json` (volumen persistido); `ADMIN_USER`/`ADMIN_PASS`
   (env) solo siembran el primer arranque.
2. `POST /login` `{ user, pass }` → `{ ok, token }` + cookie firmada para el panel.
3. `POST /change-password` `{ user, passActual, passNueva }` → valida la actual y cambia. Lo usa el
   panel y también TIENDA (que sincroniza su Configuración contra este endpoint).
4. **Toda** la API exige cookie de admin o `X-Api-Key` con el token vigente — se elimina el modo
   opt-in de `FACADE_API_KEY` (su valor pasa a sembrar el token inicial, para no romper consumidores).
5. Panel: pantalla de login, muestra el token y permite **rotarlo**. Token fijo (sin expiración ni
   JWT — decidido con Juan: un solo admin, consumidores máquina-a-máquina).
6. Descartado con Juan: límite de 3 sesiones nuevas/día (idea inicial; el login basta).

#### ⏳ Diferido — NO perder
- ⏳ **Implementación completa de este diseño** — escribir spec + plan y ejecutar DESDE ESTA carpeta
  (política una-carpeta-un-repo). Falta que Juan defina usuario/contraseña por defecto.
- ⏳ **Contraparte en TIENDA** — properties `WHATSAPP_USER`/`WHATSAPP_PASS` (defaults quemados,
  editables en Configuración), re-login automático ante 401 y cambio de contraseña sincronizado.
  Detalle completo en la bitácora de TIENDA (Iteración 2.4).

---

### Iteración 1.1b — Deploy de la 1.1 en el server Oracle (2026-11-09)

| | |
|---|---|
| **Fecha** | 2026-11-09 |
| **Estado** | ✅ Desplegada y verificada (desde la sesión de TIENDA, a pedido de Juan) |
| **Objetivo** | Bajar los cambios del repo al server y reconstruir el servicio. |

#### Qué se hizo
- Server actual: **Oracle Cloud `140.84.161.116`** (host `vnic-servidor`, ARM; llave
  `ssh-key-2026-02-03.key`). El EC2 viejo de `despliegue` ya no responde; `chillones.lat`
  pasa por Cloudflare (no sirve para SSH).
- El árbol del server tenía la 1.1 aplicada A MANO (idéntica al repo) + docs viejas: respaldo
  en `~/backup-pre-pull-20261109/`, `git reset --hard` + `pull` → `4b78b37`.
- Re-aplicado el pin ARM `devlikeapro/waha:noweb-arm` en docker-compose.yml y
  `docker compose up -d --build` (solo recrea `whatsapp-api`; `waha` ni se tocó).

#### Verificación end-to-end
- `https://chillones.lat/status` → `{"ready":true}`; `/sessions` → Camila, default y juan en WORKING
  (las sesiones sobrevivieron al rebuild, sin re-escanear QR).

#### ⏳ Diferido — NO perder
- ⏳ **Pin ARM del compose solo vive en el server** — `docker-compose.yml` del repo dice
  `devlikeapro/waha` a secas; en el server se re-aplica a mano `noweb-arm`. Contra la política
  "nada manual": hay que commitear el pin (o parametrizarlo por env) en el repo. Retomar en la 1.2.
- ⏳ **`levantar_mi_app.sh` (cron diario) solo vive en el server** — no está versionado; traerlo
  al repo. Retomar en la 1.2.

---

### Iteración 1.2 — Login de admin + token obligatorio (auth SIEMPRE encendida)

| | |
|---|---|
| **Fecha** | 2026-11-10 |
| **Estado** | 🔨 Lista para deploy — código completo y testeado; falta commit/push de Juan y `git pull` + rebuild en el server Oracle. |
| **Objetivo** | Pedido de Juan (diseño acordado el 2026-11-05 en la sesión de TIENDA, iteración 2.4 de esa bitácora): enviar mensajes debe exigir token, la gestión queda detrás de un login, y el token lo obtienen los sistemas al loguearse. Agregado del 2026-11-10: una petición sin credencial debe responder que **hay que actualizarse porque ahora se necesita iniciar sesión para enviar los mensajes**. |

#### Qué se hizo
- **[auth.js](auth.js) (nuevo):** credenciales y token persistidos en `./data/auth.json`
  (hash scrypt + salt; token plano). Siembra SOLO el primer arranque: `ADMIN_USER`/`ADMIN_PASS`
  (defaults del equipo) y token = `FACADE_API_KEY` si está definida (migración sin corte) o
  aleatorio. Sesiones de cookie en memoria (sid, TTL 12 h).
- **[server.js](server.js):** se eliminó el modo opt-in — la auth es **obligatoria** en toda
  ruta de API: cookie de admin o `X-Api-Key`/`?apikey` con el token vigente. Sin credencial →
  **401 `{ error: 'login_requerido' }`** con el mensaje: *"La API de WhatsApp ahora requiere
  iniciar sesión para enviar mensajes. Debe actualizar su aplicación o configurar usuario y
  contraseña para continuar."* Rutas nuevas: `POST /login` (token + cookie `wa_admin`),
  `POST /change-password`, `POST /logout-admin`, `GET /token`, `POST /rotate-token`.
  La web UI estática en `/` sigue pública.
- **[public/index.html](public/index.html):** overlay de login (usuario/contraseña, cookie
  `same-origin`); se eliminó el input manual de X-Api-Key (y su localStorage). La barra
  muestra el **token vigente** con botón **Rotar** y hay botón **Salir** del panel.
- **[docker-compose.yml](docker-compose.yml):** volumen `./data:/app/data` (persistencia de
  auth.json), envs de siembra `ADMIN_USER`/`ADMIN_PASS`/`FACADE_API_KEY`, y
  `image: ${WAHA_IMAGE:-devlikeapro/waha}` → cierra el diferido del **pin ARM**: en el server
  el `.env` lleva `WAHA_IMAGE=devlikeapro/waha:noweb-arm` (ya no se edita el compose a mano).
  [.env.example](.env.example) documenta las 4 variables. `data/` entró al `.gitignore` (secretos).
- Tests: **[test/auth.js](test/auth.js) (nuevo, 6 casos)** y [test/smoke.js](test/smoke.js)
  reescrito al contrato nuevo (24 casos: legacy+multisesión autenticados, 401 con mensaje de
  actualización, login/cookie, rotación, change-password, UI pública).

#### Decisiones tomadas (con el usuario)
- **Juan (2026-11-10):** aplicar ya el diseño de la 2.4 y publicarlo; el 401 debe decir
  explícitamente que hay que actualizarse porque ahora se necesita iniciar sesión.
- Mensaje y rutas según el diseño 2.4 (un solo admin, token fijo visible/rotable, sin JWT).
- **Constancia de política:** este trabajo se hizo desde la sesión de TIENDA (pedido de Juan
  del 2026-11-10), contra la regla "una carpeta por proyecto". Queda registrado aquí y en la
  bitácora de TIENDA (iteración 2.5).

#### ⏳ Diferido — NO perder
- ⏳ **`levantar_mi_app.sh` sigue sin versionar** — el acceso SSH al server desde la sesión
  automática fue denegado por permisos; traerlo al repo en el próximo acceso manual al server
  (`scp` desde `ubuntu@140.84.161.116`) y commitearlo en `despliegue/`.
- ⏳ **Deploy pendiente**: (1) Juan commitea y pushea este repo; (2) en el server:
  `cd ~/api_whatsapp && git pull`, agregar al `.env`: `WAHA_IMAGE=devlikeapro/waha:noweb-arm`
  y (si no está) `FACADE_API_KEY=<key que ya usan los consumidores>` para sembrar el token
  sin corte; (3) `docker compose up -d --build` (solo recrea `whatsapp-api`); (4) verificar:
  `/status` sin key → 401 con mensaje nuevo; con `X-Api-Key` vieja → 200; `/sessions`
  conserva Camila/default/juan; login en el panel con las credenciales default y cambiarlas.

#### Tests
Suite: **test/auth.js 6/6** + **test/smoke.js 24/24** (antes 18). Sin migración de datos
(auth.json se crea solo en el primer arranque).

---

### Iteración 1.3 — Eliminar sesiones + modals HTML propios en el panel

| | |
|---|---|
| **Fecha** | 2026-12-01 |
| **Estado** | 🔨 Lista para deploy — código completo (eliminar + modals + renombrar), tests **31/31 + 6/6**, verificación UI con Playwright. **WAHA ya actualizado en el server (QR operativo)**; falta commit/push de Juan + `git pull` y rebuild de `whatsapp-api` en el server para publicar el panel nuevo. |
| **Objetivo** | Novedad reportada por Juan en `https://chillones.lat/`: (1) no se puede eliminar una sesión; (2) al crear una sesión no aparece el QR; (3) reemplazar los diálogos nativos del navegador (`confirm`/`prompt`/`alert`) por modals HTML propios más bonitos. **Agregado el 2026-12-01 (mismo día):** (4) poder **renombrar** una sesión; (5) **actualizar WAHA en el server** (fix del QR); (6) **desplegar** todo a producción. |

#### Qué se hizo
- **Eliminar sesiones (la función NO existía):** el panel solo tenía Detener/Cerrar sesión y la
  fachada solo GET/POST `/sessions` — no había forma de sacar una sesión de la lista.
  - [wahaClient.js](wahaClient.js): `deleteSession()` → `DELETE /api/sessions/{name}` de WAHA
    (borra config + autenticación; 404 cuenta como éxito).
  - [server.js](server.js): ruta `DELETE /sessions/:name` → `{ ok, name }` (nombre validado por
    `sess()`; si se borra la default, `/connect` o el próximo boot la recrean).
  - [public/index.html](public/index.html): botón **“Eliminar sesión”** (danger) en las acciones
    de conexión, con modal de confirmación que avisa que la vinculación se pierde.
- **Renombrar sesiones:** WAHA no renombra nativamente (el nombre es el identificador y la auth se
  guarda bajo ese nombre), así que `renameSession()` en [wahaClient.js](wahaClient.js) lo hace
  **recreando**: crea la sesión con el nombre nuevo (POST, aborta con 422 si ya existe) y borra la
  vieja — **no** preserva la vinculación (una sesión logueada deberá re-escanear). Ruta
  `PATCH /sessions/:name` `{ newName }` en [server.js](server.js); botón **“Renombrar”** + modal
  (prellena el nombre actual, valida inline que no choque con otra sesión, avisa del re-escaneo).
- **Modals HTML propios** en [public/index.html](public/index.html): mini-sistema `modal.confirm` /
  `modal.prompt` / `modal.alert` (overlay con la estética del panel, animación con
  `prefers-reduced-motion`, Escape/click-afuera = cancelar, validación inline en el prompt).
  Reemplazan los 3 usos nativos: cerrar sesión, nueva sesión (antes `prompt`+`alert`) y rotar
  token. Además la creación de sesión ahora **muestra el error de la API** si falla (antes se
  ignoraba `r.ok` y quedaba en silencio).
- **Estado real visible (parte UI del bug del QR):** el combo de sesiones muestra el estado cuando
  no es WORKING (`Camila — FAILED`) y el panel distingue **FAILED** (“Falló la conexión… el motor
  WAHA del servidor necesita actualización”) de “Esperando vinculación”. Antes una sesión FAILED
  se veía como “QR no disponible por ahora” sin explicación. El poll de 3 s ahora refresca también
  la lista (solo re-dibuja el combo si algo cambió, para no cerrárselo al usuario al abrirlo).

#### Diagnóstico del QR que no aparece → RESUELTO (causa raíz en el SERVER, no en este código)
- Evidencia en producción (2026-12-01): `GET /sessions` → **8 sesiones, casi todas `FAILED`**
  (CAMILA, Camila, Camila2, camila2, TIENDA_JUAN_GUILLERMO, default) + `hola` en STARTING.
  Una sesión **nueva y limpia** (`qrdiag1`) se quedaba pegada en `STARTING` indefinidamente y
  nunca llegaba a `SCAN_QR_CODE` → `/qr` daba 404.
- **Causa raíz CONFIRMADA por los logs de WAHA** (ya no es hipótesis): el engine NOWEB
  (`@adiwajshing/baileys`, el paquete **viejo/deprecado**) entraba en loop
  `connected to WA → attempting registration... → connection errored: Error: Connection
  Failure → reconnecting` cada ~2 s. WhatsApp cortaba la conexión **en el paso de registro**
  (donde se emite el QR), así que la sesión nunca producía QR. Imagen en uso: `noweb-arm`
  bajada el **2026-09-01** (3 meses) → protocolo de WhatsApp ya la rechazaba.
- **Fix aplicado (2026-12-01, vía SSH con autorización de Juan):** `docker compose pull waha`
  (trajo la build del 2026-10-28) + `docker compose up -d` (recreó solo `waha`, las sesiones
  del volumen se conservan). El tag `noweb-arm` es **flotante** → el pull trae el Baileys al día.
- **Verificado tras el fix:** sesión nueva `qrtest2` hizo `STARTING → SCAN_QR_CODE` estable;
  `/qr` → 200 con PNG 292×292 que un lector de QR decodifica a
  `https://wa.me/settings/linked_devices#2@…` (QR de vinculación real de WhatsApp). Confirmado
  además en el panel de producción con Playwright (sesión `demo_qr`, QR visible y escaneable).
- **OJO impacto:** mientras todas las sesiones estuvieron FAILED, los envíos de TIENDA (web/APK)
  estuvieron caídos. El motor ya genera QR; **falta que Juan vincule (escanee) la sesión que usa
  TIENDA** para que los envíos vuelvan — ver Diferido.

#### Decisiones tomadas (con el usuario)
- **Juan (2026-12-01):** poder eliminar sesiones desde el panel y usar modals HTML propios en vez
  de los del navegador (pedido explícito).
- Eliminar usa `DELETE /sessions/:name` (REST, nombre validado) en lugar de sobrecargar
  `?session=`; se permite eliminar cualquier sesión, incluida `default` (se recrea sola).
- **Constancia de política:** trabajo hecho desde la sesión de TIENDA (Juan reportó ahí), contra
  la regla "una carpeta por proyecto" — mismo esquema que las iteraciones 1.1b/1.2. Registrado
  también en la bitácora de TIENDA (iteración 2.8).

#### ⏳ Diferido — NO perder
- ~~⏳ **Actualizar el motor WAHA en el server Oracle**~~ → **resuelto 2026-12-01** (ver
  Diagnóstico): `docker compose pull waha` + `up -d`. El QR real ya funciona en producción.
- ~~⏳ **Desplegar el panel nuevo (eliminar/renombrar/modals)**~~ → **resuelto 2026-12-01**:
  commit `377943b` de Juan → `git pull` + `docker compose up -d --build whatsapp-api` en el
  server; verificado con Playwright en `chillones.lat` (botones + modal propio renderizan).
- ⏳ **Fix de persistencia de `auth.json` — commit aparte, PENDIENTE DE DEPLOY** — ver Problemas.
  El volumen del compose se corrigió a `/usr/src/app/data` (local), falta commit/push de Juan +
  `git pull` y recreate de `whatsapp-api`. Al desplegarlo, **antes** de recrear copiar el
  auth.json vivo para no rotar el token: en el server
  `sudo docker cp whatsapp-api:/usr/src/app/data/auth.json ~/api_whatsapp/data/auth.json` y
  `sudo chown` si hace falta; luego `docker compose up -d`.
- ⏳ **Vincular la sesión que usa TIENDA y verificar envíos** — el motor ya da QR. Al reiniciar
  WAHA, **`Camila` y `demo_qr` quedaron en `WORKING`** (alguien escaneó): confirmar cuál usa
  TIENDA para enviar (`default` o nombre propio), vincularla si no lo está, y hacer una
  venta/cobro de prueba.
- ⏳ **Limpieza de sesiones basura en producción** (CAMILA/Camila2/camila2/hola/…) — ya se puede
  desde el panel (botón Eliminar ya desplegado). Las de diagnóstico (`qrdiag1`, `qrtest2`) se
  borraron directo en WAHA; `demo_qr` quedó WORKING (si alguien la escaneó, decidir si se usa o se borra).
- ⏳ **`levantar_mi_app.sh` sigue sin commitear** — ya está copiado en la raíz del repo (untracked);
  falta decidir ubicación (`despliegue/`) y commitearlo. Heredado de la 1.2.
- ⏳ **Rotar el token de producción** — quedó expuesto en esta sesión de diagnóstico (y las
  credenciales del panel siguen siendo las default del equipo). Tras el deploy, cambiar la
  contraseña desde Configuración de TIENDA y rotar el token desde el panel.

#### Verificación end-to-end
- Local (mock de WAHA + Playwright): login → crear sesión con el modal (valida nombre inline,
  muestra error de API) → QR real escaneable (QR de prueba generado con `qrcode`, decodificado
  con jsQR) → **renombrar** (`vieja-failed` → `camila_oficial`, verificado en la lista) →
  eliminar con confirmación → desaparece del listado. Capturas de los modals OK.
- Producción (`chillones.lat`, 2026-12-01): tras actualizar WAHA, sesión nueva llega a
  `SCAN_QR_CODE` y el panel muestra el **QR real de WhatsApp** (decodifica a
  `wa.me/settings/linked_devices`). Verificado con Playwright (sesión `demo_qr`).
- Producción — panel nuevo (2026-12-01, tras `git pull` + rebuild de `whatsapp-api`): el panel
  muestra los botones **Renombrar** y **Eliminar sesión** y abre el **modal HTML propio** (ya no
  el `prompt`/`confirm` del navegador); footer con `DELETE`/`PATCH /sessions/:name`. Verificado
  con Playwright (login + modal Renombrar). Rutas vivas por curl: `PATCH` sin `newName` → 400.

#### Problemas encontrados y solución
- **`auth.json` no persistía → token y contraseña se reseteaban en cada recreate del contenedor.**
  Síntoma: tras el rebuild de `whatsapp-api`, el token de API cambió (los consumidores con el
  token viejo → 401) y la contraseña volvió a la default. Causa raíz: **ruta del volumen mal
  mapeada** en [docker-compose.yml](docker-compose.yml). El `WORKDIR` del Dockerfile es
  `/usr/src/app`, así que `auth.js` escribe en `/usr/src/app/data/auth.json`
  (`AUTH_DIR = __dirname/data`), pero el compose montaba `./data:/app/data` → `auth.json` caía en
  la capa efímera del contenedor (`find` lo halló en `/usr/src/app/data`, fuera del volumen) y se
  perdía al recrear. Evidencia: host `./data` vacío; dentro del contenedor `/app/data` vacío y
  escribible (el proceso corre como root), auth.json real en `/usr/src/app/data`. **Fix:** volumen
  → `./data:/usr/src/app/data` (commit aparte; ver Diferido para el deploy sin rotar el token).
  No es bloqueante hoy (TIENDA re-loguea solo ante 401, iteración 2.5), pero toda restart/recreate
  rotaba el token hasta aplicarlo.

#### Tests
Suite: **test/smoke.js 31/31** (24 previos + 3 DELETE + 4 PATCH/rename) + **test/auth.js 6/6**.
Sin migración.

---

### Iteración 1.4 — "Botones" con link externo en los mensajes (links en texto)

| | |
|---|---|
| **Fecha** | 2026-12-04 |
| **Estado** | 🔨 Lista para deploy — código completo y testeado; falta commit/push de Juan + checkout selectivo y rebuild de `whatsapp-api` en el server. |
| **Objetivo** | Pedido de Juan: que los mensajes puedan llevar "botones" que al tocarlos vayan a un link externo, con la cantidad que se quiera (ej. Sí/No/Cancelar). Diseño en [docs/superpowers/specs/2026-12-04-botones-link-externo-whatsapp-design.md](docs/superpowers/specs/2026-12-04-botones-link-externo-whatsapp-design.md). |

#### Qué se hizo
- **[buttons.js](buttons.js) (nuevo):** módulo puro que emula botones como **links en el texto**
  (WhatsApp vuelve las URL tocables solas). `parseButtons` (acepta string JSON o array, descarta
  los de URL no http(s) o texto vacío, sin tope de cantidad), `composeMessage(message, buttons)`
  (anexa cada botón como `*etiqueta*` + URL debajo, separados por línea en blanco), `isValidUrl`.
- **[server.js](server.js):** `/send-message` y `/send-message-get` ganan el campo **opcional**
  `buttons`; si viene, se anexa el bloque al `message`/`caption` antes de `sendText`/`sendMedia`.
  **Retrocompatible:** sin `buttons`, el contrato es idéntico al anterior. No se tocó
  `wahaClient.js` ni WAHA.
- **Tests:** [test/buttons.js](test/buttons.js) nuevo (14/14) + 4 casos nuevos en
  [test/smoke.js](test/smoke.js).

#### Por qué links en texto y no botones nativos
- WhatsApp **eliminó los botones interactivos nativos para clientes NO oficiales**; Baileys
  (engine NOWEB) los deprecó el 2026-08-14. Por esa vía llegan rotos/como texto y suben el riesgo
  de baneo. Los links en texto son 100% confiables y cumplen "tocar → ir al link". Botones nativos
  garantizados solo con la API oficial de Meta (de pago) — fuera de alcance.

#### Decisiones tomadas (con el usuario)
- **Juan (2026-12-04):** solo la API (sin tocar TIENDA ni el panel por ahora); formato emoji +
  etiqueta en negrita + URL; URLs inválidas se descartan y se manda el resto; sin tope de botones.

#### ⏳ Diferido — NO perder
- ⏳ **Validación "que pega contra el back" (Sí/No rastreable)** — Juan pidió que al tocar Sí/No el
  link registre el tap en el back sin que el usuario lo note (redirección/página limpia). Requiere
  un endpoint nuevo tipo `GET /r` (registra el tap + redirige). Pendiente de confirmar 2 decisiones
  (qué ve el usuario; dónde/ cómo valida el back). NO se codeó todavía.
- ⏳ **Prueba real en el teléfono de Juan (+57 304 616 5127)** — bloqueada por: (1) deploy, (2) que
  haya una sesión de WhatsApp WORKING en prod (estaban FAILED en la 1.3/2.8).
- ⏳ **Integración en TIENDA** (pasar `buttons` desde los envíos reales: cobro, venta, recordatorio)
  — fuera de alcance de esta iteración por pedido de Juan.

#### Tests
Suite: **test/buttons.js 14/14** (nuevo) + **test/smoke.js** TODO OK (los previos + 4 nuevos de
buttons) + **test/auth.js 6/6**. Sintaxis OK en server.js/buttons.js/smoke.js. Sin migración.

#### Notas de deploy (IMPORTANTE)
- Desplegar **solo el código** con checkout selectivo (NO `git pull` ciego): en el server hay un
  cambio de volumen staged sin desplegar (`./data:/usr/src/app/data`, iteración 1.3) con el ⏳
  gotcha del token. El checkout selectivo de `server.js` + `buttons.js` evita arrastrarlo.
- Constancia de política: la feature pertenece a este repo pero se diseñó/codeó desde la sesión de
  TIENDA por pedido de Juan (misma excepción a "una carpeta por proyecto" que las iteraciones
  anteriores). ⏳ Pendiente: registro cruzado en la bitácora de TIENDA.

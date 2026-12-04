# Botones con link externo en los mensajes de WhatsApp — Diseño / README

> **Estado:** PROPUESTA de diseño (brainstorming, 2026-12-04). Sin código todavía.
> Pendiente de que Juan revise y confirme las **decisiones abiertas** del final antes de
> pasar al plan de implementación.
> **Autor:** Juan Guillermo Nieto Martinez — Dpto. de Tecnología, AYNN - OROEXPRESS.

## 1. Qué se pidió

En los mensajes que envía la API de WhatsApp, poder **adjuntar uno o más "botones"** y que,
**al tocarlos, el usuario vaya a un link externo** (una página web, un link de pago, un
catálogo, un formulario). Poder poner **tantos como se quiera**. Ejemplos de etiquetas:
`Sí`, `No`, `Cancelar`.

**Alcance confirmado con Juan (2026-12-04):** SOLO el caso **tocar → ir a un link externo**.
NO se incluye "que el usuario responda Sí/No y el sistema reaccione a esa respuesta" (eso
exigiría leer mensajes entrantes, que hoy la API no hace — ver _Fuera de alcance_).

## 2. La realidad de WhatsApp (por qué NO son botones de verdad)

Tu motor es **WAHA con engine NOWEB**, que por dentro usa **Baileys** (librería **no oficial**
de WhatsApp Web). Y acá está la pared técnica:

- **WhatsApp eliminó los botones interactivos para clientes NO oficiales.** Baileys los
  **deprecó oficialmente el 14-ago-2024**; Meta los reservó para su **API oficial de pago**
  (WhatsApp Cloud API).
- En la práctica, al mandar botones por esta vía: **o no se entregan, o llegan como texto
  numerado plano** (no como botones tocables), **y suben el riesgo de baneo del número**.
- WAHA expone `/api/sendButtons`, pero **su propia documentación de NOWEB advierte que los
  botones están deprecados y "no funcionan por ahora"**.

**Conclusión:** botones-pastilla tocables de verdad **no se pueden garantizar** por el
servidor actual. No es un límite del código ni del Oracle: es WhatsApp el que cerró esa puerta
para las APIs no oficiales. La única forma 100% confiable de que WhatsApp los tenga como
botones nativos es migrar a la **API oficial de Meta** (otro producto, de pago, con
verificación de negocio y costo por conversación) — fuera de este alcance.

## 3. La solución confiable: links en el texto

WhatsApp **convierte automáticamente cualquier URL del texto en un enlace tocable**. Eso nos
da el mismo resultado funcional ("toco y voy al link") de forma **100% confiable, en cualquier
teléfono, sin riesgo extra de baneo y con la cantidad de links que se quiera**.

La API arma un bloque de "botones" al final del mensaje: cada botón = una línea con su etiqueta
y su URL. No es una pastilla, es una línea tocable — pero cumple exactamente lo pedido.

### Cómo se ve (comparativa)

**Lo que imaginabas (botón nativo) — NO confiable por esta vía:**

```
┌─────────────────────────────────────┐
│ Tu pedido #123 está listo.          │
│ ¿Querés confirmarlo?                │
├─────────────────────────────────────┤
│  [   Sí   ] [   No   ] [ Cancelar ] │  ← pastillas tocables
└─────────────────────────────────────┘
        (llega roto o como texto)
```

**Lo que entregamos (links en el texto) — 100% confiable:**

```
┌─────────────────────────────────────────────────┐
│ Tienda el Champión                              │
│                                                 │
│ Tu pedido #123 está listo. ¿Querés confirmarlo? │
│                                                 │
│ ✅ Sí, confirmar                                │
│    https://tienda.../confirmar/123   ← tocable  │
│                                                 │
│ ❌ No, rechazar                                 │
│    https://tienda.../rechazar/123    ← tocable  │
│                                                 │
│ 🚫 Cancelar                                     │
│    https://tienda.../cancelar/123    ← tocable  │
│                                        20:14 ✓✓ │
└─────────────────────────────────────────────────┘
```

Cada URL aparece subrayada y tocable en el teléfono; al tocarla, abre el link en el navegador.

## 4. Cómo se usa (contrato de la API)

**Idea clave:** se agrega un campo **opcional** `buttons` a los endpoints de envío que ya
existen. **Si no se manda, todo funciona igual que hoy** (retrocompatible — no rompe a los
consumidores actuales: web de TIENDA, APK, chillones.lat).

### Endpoint `POST /send-message` (el que ya usás)

Campos actuales: `number`, `message` (opc.), `file` (opc.), `session` (opc.).
Campo nuevo **opcional**:

| Campo | Tipo | Descripción |
|---|---|---|
| `buttons` | string JSON | Array `[{ "text": "...", "url": "https://..." }, …]`. Sin límite de cantidad. |

Si `buttons` viene con contenido, la API **anexa el bloque de links al final de `message`**
(o al pie del `caption` si además va un `file`) y lo manda por el `sendText`/`sendMedia` de
siempre. Validación: `url` debe empezar con `http://` o `https://`; `text` obligatorio; los
inválidos se descartan (o se rechaza la petición — ver _Decisión abierta B_).

**Ejemplo (curl):**

```bash
curl -X POST https://chillones.lat/send-message \
  -H "X-Api-Key: <token>" \
  -F "number=573135682616" \
  -F "message=Tu pedido #123 está listo. ¿Querés confirmarlo?" \
  -F 'buttons=[
        {"text":"✅ Sí, confirmar","url":"https://tienda.../confirmar/123"},
        {"text":"❌ No, rechazar","url":"https://tienda.../rechazar/123"},
        {"text":"🚫 Cancelar","url":"https://tienda.../cancelar/123"}
      ]'
```

### Endpoint `GET /send-message-get`

Mismo campo `buttons` como query param (JSON URL-encoded), para los consumidores que usan GET.

### Cómo lo usaría TIENDA (Apps Script)

Donde hoy arma el texto del mensaje (p. ej. el cobro en `dashboard.html` o la venta en
`Ventas.js`), se agrega el array `buttons` al `payload` del `UrlFetchApp.fetch`:

```js
var payload = {
  number: telefonoCliente,
  message: 'Hola ' + nombre + ', tu cuenta quedó en $' + saldo + '.',
  buttons: JSON.stringify([
    { text: '💳 Pagar ahora', url: linkPago },
    { text: '📄 Ver mi estado', url: linkEstado }
  ])
};
```

El resto del envío (token, sesión, `X-Api-Key`) no cambia.

## 5. Qué cambia en el repo (adelanto, no es el plan todavía)

- `server.js`: en `/send-message` y `/send-message-get`, parsear `buttons`, componer el bloque
  de texto y pasarlo al envío. Retrocompat total si `buttons` está ausente.
- `wahaClient.js`: **sin cambios** (se reusa `sendText`/`sendMedia`). No se toca WAHA.
- Una función pura `formatButtons(message, buttons)` → string final, **testeable sola**
  (harness Node estilo `test/smoke.js`), sin red.
- Panel web `public/index.html` (opcional, _Decisión abierta C_): un mini-editor de botones
  para probar envíos con links desde la UI.
- Bitácora `README.md` del repo + constancia cruzada en la bitácora de TIENDA (el trabajo es
  del repo `api_whatsapp` pero se diseñó desde la sesión de TIENDA — misma política que las
  iteraciones 2.5 y 2.8).

## 6. Fuera de alcance (YAGNI / diferido)

- ⏳ **Botones de respuesta que el sistema procesa** (tocar "Sí" y que la API detecte la
  respuesta y dispare una acción): requiere **leer mensajes entrantes** (webhook/polling de
  WAHA), lógica de estado y manejo de conversación. Es un proyecto aparte. Hoy la API solo
  **envía**.
- ⏳ **Botones nativos (pastillas) vía `/api/sendButtons`**: descartado como camino principal
  por no confiable y riesgo de baneo (sección 2). Se podría dejar como flag experimental apagado
  más adelante, pero NO en v1.
- ⏳ **Migrar a la WhatsApp Cloud API oficial** (única vía de botones nativos garantizados):
  decisión de negocio/costos, fuera de este diseño.

## 7. Decisiones abiertas — para que Juan confirme

- **A — Formato del bloque de botones.** Propongo: emoji + etiqueta en negrita + URL debajo
  (como el mockup de la sección 3). Alternativa: numerado (`1️⃣ Sí → url`). ¿Cuál preferís?
- **B — Botones inválidos** (URL sin `http`, o `text` vacío): ¿descartarlos silenciosamente y
  mandar el resto, o rechazar toda la petición con error claro? Propongo **descartar y seguir**.
- **C — Editor de botones en el panel web** (`chillones.lat/`): ¿lo querés para probar, o lo
  dejamos solo por API en v1? Propongo dejarlo para v1 **sí** (es barato y sirve para probar).
- **D — ¿Dónde lo usa TIENDA primero?** ¿En qué mensaje concreto querés estrenar los links
  (cobro masivo, recibo de venta, recordatorio de deuda…)? Esto define la primera prueba real.
```
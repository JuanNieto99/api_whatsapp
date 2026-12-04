/**
 * buttons.js — "botones" de WhatsApp emulados como links en el texto.
 *
 * Por qué: WhatsApp eliminó los botones interactivos nativos para clientes NO
 * oficiales (Baileys/NOWEB los deprecó el 2024-08-14). Mandarlos por esa vía es
 * poco confiable (llegan rotos o como texto) y sube el riesgo de baneo. La forma
 * confiable de "tocar y que me lleve a un link" es poner la URL en el texto:
 * WhatsApp la vuelve tocable sola. Este módulo arma ese bloque.
 *
 * Uso típico (desde server.js):
 *   const { composeMessage } = require('./buttons');
 *   const text = composeMessage(message, req.body.buttons); // buttons = JSON string o array
 *   await waha.sendText(session, chatId, text);
 *
 * Contrato de cada botón: { text: '<etiqueta>', url: 'http(s)://...' }. Se admite
 * cantidad ilimitada; los botones con URL no http(s) o texto vacío se descartan
 * (no rompen el envío). Formato: etiqueta en *negrita* y la URL en la línea de
 * abajo; botones separados por una línea en blanco.
 */

'use strict';

/** true si u es una URL http/https (lo único que WhatsApp vuelve tocable con garantía). */
function isValidUrl(u) {
  return typeof u === 'string' && /^https?:\/\/\S/i.test(u.trim());
}

/**
 * Normaliza la entrada de botones a un array de { text, url } válidos.
 * Acepta undefined/'' (→ []), un string JSON, o un array ya parseado.
 * Descarta silenciosamente los inválidos (URL no http(s) o texto vacío).
 */
function parseButtons(raw) {
  if (!raw) return [];
  let arr = raw;
  if (typeof raw === 'string') {
    try { arr = JSON.parse(raw); } catch { return []; }
  }
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((b) => b && typeof b.text === 'string' && b.text.trim() && isValidUrl(b.url))
    .map((b) => ({ text: b.text.trim(), url: b.url.trim() }));
}

/** Arma el bloque de botones (sin el mensaje base). '' si no hay botones válidos. */
function formatButtons(buttons) {
  return buttons.map((b) => `*${b.text}*\n${b.url}`).join('\n\n');
}

/**
 * Compone el texto final: mensaje base + bloque de botones.
 * - Sin botones válidos → devuelve el mensaje tal cual.
 * - Mensaje vacío + botones → devuelve solo el bloque.
 */
function composeMessage(message, raw) {
  const buttons = parseButtons(raw);
  const base = (message || '').trim();
  if (buttons.length === 0) return base;
  const block = formatButtons(buttons);
  return base ? `${base}\n\n${block}` : block;
}

module.exports = { isValidUrl, parseButtons, formatButtons, composeMessage };

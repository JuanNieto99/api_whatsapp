/**
 * test/buttons.js — pruebas unitarias del formateador de "botones" (links en texto).
 *
 * Como WhatsApp (vía NOWEB/Baileys) ya no soporta botones nativos tocables, la
 * fachada los emula poniendo cada botón como una línea con su etiqueta en negrita
 * y su URL debajo (WhatsApp vuelve la URL tocable sola). Este harness verifica el
 * módulo puro buttons.js, sin red ni servidor.
 *
 * Uso: node test/buttons.js   (sin dependencias; Node 18+). Exit 0 ok / 1 falla.
 */

'use strict';
const assert = require('assert');
const { parseButtons, composeMessage, isValidUrl } = require('../buttons');

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log('  ✓', name); }
  catch (e) { failures++; console.error('  ✗', name, '\n    ', e.message); }
};

// --- isValidUrl ------------------------------------------------------------
check('isValidUrl acepta http y https', () => {
  assert.ok(isValidUrl('https://tienda.lat/x'));
  assert.ok(isValidUrl('http://tienda.lat/x'));
});
check('isValidUrl rechaza lo que no es http(s)', () => {
  assert.ok(!isValidUrl('tienda.lat/x'));
  assert.ok(!isValidUrl('ftp://x'));
  assert.ok(!isValidUrl(''));
  assert.ok(!isValidUrl(undefined));
});

// --- parseButtons ----------------------------------------------------------
check('parseButtons: sin entrada -> []', () => {
  assert.deepStrictEqual(parseButtons(undefined), []);
  assert.deepStrictEqual(parseButtons(''), []);
});
check('parseButtons: acepta string JSON', () => {
  const r = parseButtons('[{"text":"Sí","url":"https://a"}]');
  assert.deepStrictEqual(r, [{ text: 'Sí', url: 'https://a' }]);
});
check('parseButtons: acepta array ya parseado', () => {
  const r = parseButtons([{ text: 'No', url: 'https://b' }]);
  assert.deepStrictEqual(r, [{ text: 'No', url: 'https://b' }]);
});
check('parseButtons: JSON inválido -> [] (no explota)', () => {
  assert.deepStrictEqual(parseButtons('{no es json'), []);
});
check('parseButtons: descarta botones con URL inválida y conserva el resto', () => {
  const r = parseButtons([
    { text: 'Bueno', url: 'https://ok' },
    { text: 'Malo', url: 'noesurl' },
    { text: 'Otro', url: 'https://ok2' },
  ]);
  assert.deepStrictEqual(r, [
    { text: 'Bueno', url: 'https://ok' },
    { text: 'Otro', url: 'https://ok2' },
  ]);
});
check('parseButtons: descarta botones con texto vacío', () => {
  const r = parseButtons([{ text: '   ', url: 'https://ok' }]);
  assert.deepStrictEqual(r, []);
});
check('parseButtons: recorta espacios de text y url', () => {
  const r = parseButtons([{ text: '  Sí  ', url: '  https://a  ' }]);
  assert.deepStrictEqual(r, [{ text: 'Sí', url: 'https://a' }]);
});

// --- composeMessage --------------------------------------------------------
check('composeMessage: sin botones devuelve el mensaje tal cual', () => {
  assert.strictEqual(composeMessage('hola', undefined), 'hola');
  assert.strictEqual(composeMessage('hola', ''), 'hola');
});
check('composeMessage: anexa el bloque (negrita + URL debajo, separados por línea en blanco)', () => {
  const out = composeMessage('¿Confirmás tu pedido?', [
    { text: '✅ Sí', url: 'https://a' },
    { text: '❌ No', url: 'https://b' },
  ]);
  assert.strictEqual(out, '¿Confirmás tu pedido?\n\n*✅ Sí*\nhttps://a\n\n*❌ No*\nhttps://b');
});
check('composeMessage: mensaje vacío + botones -> solo el bloque', () => {
  const out = composeMessage('', [{ text: 'Sí', url: 'https://a' }]);
  assert.strictEqual(out, '*Sí*\nhttps://a');
});
check('composeMessage: soporta muchos botones (sin tope)', () => {
  const btns = Array.from({ length: 6 }, (_, i) => ({ text: 'B' + i, url: 'https://x/' + i }));
  const out = composeMessage('menú', btns);
  assert.strictEqual((out.match(/https:\/\/x\//g) || []).length, 6);
});
check('composeMessage: si todos los botones son inválidos, queda solo el mensaje', () => {
  const out = composeMessage('hola', [{ text: 'x', url: 'no-url' }]);
  assert.strictEqual(out, 'hola');
});

console.log(failures === 0 ? '\nTODO OK ✅' : `\nFALLARON ${failures} test(s) ❌`);
process.exit(failures === 0 ? 0 : 1);

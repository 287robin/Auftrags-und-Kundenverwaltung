// Wunsch-Chat: Tastenhinweis unter dem Eingabefeld und das Verhalten,
// das er beschreibt.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { TASTEN_HINWEIS, tasteSendet } from '../src/wunschTasten.ts';

const wurzel = join(import.meta.dirname, '..');
const chat = readFileSync(join(wurzel, 'src/components/WunschChat.tsx'), 'utf8');
const stile = readFileSync(join(wurzel, 'src/styles.css'), 'utf8');

test('Wunsch-Chat: Enter sendet, Umschalt+Enter nicht', () => {
  assert.equal(tasteSendet({ key: 'Enter', shiftKey: false, isComposing: false }), true);
  assert.equal(tasteSendet({ key: 'Enter', shiftKey: true, isComposing: false }), false);
  // Während einer Eingabehilfe bestätigt Enter nur die Eingabe
  assert.equal(tasteSendet({ key: 'Enter', shiftKey: false, isComposing: true }), false);
  assert.equal(tasteSendet({ key: 'a', shiftKey: false, isComposing: false }), false);
});

test('Wunsch-Chat: Hinweistext steht unter dem Eingabefeld', () => {
  assert.equal(TASTEN_HINWEIS, 'Enter sendet, Umschalt+Enter macht eine neue Zeile.');
  const eingabe = chat.indexOf('className="wunschchat-eingabe"');
  const hinweis = chat.indexOf('<p className="wunschchat-tasten">{TASTEN_HINWEIS}</p>');
  assert.ok(eingabe > 0, 'Eingabefeld fehlt');
  assert.ok(hinweis > eingabe, 'Hinweis steht nicht unter dem Eingabefeld');
  assert.match(chat, /tasteSendet\(/);
});

test('Wunsch-Chat: Hinweis ist dezent und in allen Farbschemata gefärbt', () => {
  const regel = /\.wunschchat-tasten \{([^}]*)\}/.exec(stile);
  assert.ok(regel, 'Stil für den Hinweis fehlt');
  assert.match(regel[1], /color: var\(--text-3\)/);
  // Feste Pixelgröße: wächst mit dem Zoom des Fensters (Strg+Mausrad) mit
  assert.match(regel[1], /font-size: 11px/);
  for (const schema of ['hell', 'dunkel', 'glas', 'buero', 'buero-dunkel']) {
    const block = new RegExp(`\\[data-theme='${schema}'\\] \\{([^}]*)\\}`).exec(stile);
    assert.ok(block, `Farbschema ${schema} fehlt`);
    assert.match(block[1], /--text-3: #[0-9a-f]{6}/, `--text-3 fehlt in ${schema}`);
  }
});

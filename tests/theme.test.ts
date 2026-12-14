// Farbschemata: Jedes wählbare Schema hat alle Farben, wird beim Start
// erkannt und kommt beim Wechseln der Reihe nach dran.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { THEMES, naechstesTheme } from '../src/theme.ts';

const wurzel = join(import.meta.dirname, '..');
const stile = readFileSync(join(wurzel, 'src/styles.css'), 'utf8');
const start = readFileSync(join(wurzel, 'index.html'), 'utf8');

function variablen(schema: string): Set<string> {
  const block = new RegExp(`\\[data-theme='${schema}'\\] \\{([^}]*)\\}`).exec(stile);
  assert.ok(block, `Farbschema ${schema} fehlt in styles.css`);
  return new Set([...block[1].matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]));
}

test('Farbschemata: jedes Schema legt alle Farben fest', () => {
  const vorbild = variablen('hell');
  assert.ok(vorbild.size > 30);
  for (const { wert } of THEMES) {
    const eigene = variablen(wert);
    const fehlen = [...vorbild].filter((v) => !eigene.has(v));
    assert.deepEqual(fehlen, [], `In ${wert} fehlen Farben`);
  }
});

test('Farbschemata: der Start erkennt jedes Schema', () => {
  for (const { wert } of THEMES) assert.ok(start.includes(`theme !== '${wert}'`), `${wert} fehlt in index.html`);
});

test('Farbschemata: Wechseln geht reihum durch alle', () => {
  const gesehen = [THEMES[0].wert];
  for (let i = 1; i < THEMES.length; i++) gesehen.push(naechstesTheme(gesehen[i - 1]));
  assert.deepEqual(gesehen, THEMES.map((t) => t.wert));
  assert.equal(naechstesTheme(THEMES[THEMES.length - 1].wert), THEMES[0].wert);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FREIE_ZEILEN, ersteEntwuerfe, nachAngelegt } from '../src/freieZeilen.ts';

test('Unter den Aufträgen stehen 9 freie Zeilen', () => {
  assert.equal(FREIE_ZEILEN, 9);
  const zeilen = ersteEntwuerfe();
  assert.equal(zeilen.length, 9);
  // Jede Zeile ist leer und hat eine eigene, negative Nummer
  assert.equal(new Set(zeilen.map((z) => z.id)).size, 9);
  assert.ok(zeilen.every((z) => z.id < 0 && z.kunde === '' && Object.keys(z.werte).length === 0 && !z.speichert));
});

test('Eintragen in eine freie Zeile: daraus wird ein Auftrag, unten kommt eine neue freie Zeile hinzu', () => {
  const zeilen = ersteEntwuerfe();
  const dritte = zeilen[2];
  const danach = nachAngelegt(zeilen, dritte.id);
  assert.equal(danach.length, 9);
  assert.ok(!danach.some((z) => z.id === dritte.id));
  // Die übrigen Zeilen behalten Reihenfolge und Eingaben, die neue steht am Ende
  assert.deepEqual(
    danach.slice(0, 8).map((z) => z.id),
    zeilen.filter((z) => z.id !== dritte.id).map((z) => z.id),
  );
  assert.ok(!zeilen.some((z) => z.id === danach[8].id));
});

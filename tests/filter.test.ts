import { test } from 'node:test';
import assert from 'node:assert/strict';
import { berechne } from '../shared/calc.ts';
import type { Auftrag } from '../shared/types.ts';
import { LEERER_FILTER, bestellWerte, filtere, passtZurSpalte, sortiere, summiere } from '../src/filter.ts';
import { leseZahl } from '../src/format.ts';
import { SPALTEN } from '../src/spalten.ts';
import type { Zeile } from '../src/spalten.ts';

let laufendeNummer = 0;

function zeile(kunde: string, teil: Partial<Auftrag>): Zeile {
  laufendeNummer += 1;
  const a: Auftrag = {
    id: laufendeNummer,
    kundeId: 1,
    position: laufendeNummer,
    datum: '2026-01-01',
    stk: 4,
    artikel: 'Winterreifen 205/55 R16',
    artikelLink: null,
    ekNetto: 50,
    vkNetto: 100,
    vkBrutto: 120,
    vkGesamtManuell: null,
    bez: 'x',
    tel: '',
    bestellung: '',
    tel2: '',
    lager: '',
    notiz: '',
    ...teil,
  };
  return { a, kunde, b: berechne(a) };
}

const ZEILEN: Zeile[] = [
  zeile('Muster Max', { datum: '2024-03-10', bestellung: 'Lager', vkNetto: 50, vkBrutto: 60 }),
  zeile('Beispiel Erika', { datum: '2025-11-02', bez: '0b', bestellung: 'lager', artikel: 'Sommerreifen 195/65 R15' }),
  zeile('Huber Bau', { datum: '2026-06-30', stk: 2, bestellung: 'Großhandel', ekNetto: null }),
  zeile('Muster Max', { datum: null, bez: '', vkNetto: null, vkBrutto: null }),
];

const spalte = (id: string) => SPALTEN.find((s) => s.id === id)!;
const namen = (zeilen: Zeile[]) => zeilen.map((z) => `${z.kunde}#${z.a.id}`);

test('leseZahl versteht deutsche und Punkt-Schreibweise', () => {
  assert.equal(leseZahl('1.234,56'), 1234.56);
  assert.equal(leseZahl('12,5'), 12.5);
  assert.equal(leseZahl('12.5'), 12.5);
  assert.equal(leseZahl('€ 80'), 80);
  assert.equal(leseZahl(''), null);
  assert.equal(leseZahl('abc'), undefined);
});

test('Suche: alle Wörter müssen vorkommen, Großschreibung egal', () => {
  const treffer = filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, suche: 'sommer ERIKA' });
  assert.deepEqual(namen(treffer), ['Beispiel Erika#2']);
});

test('Zeitraum schließt Aufträge ohne Datum aus', () => {
  const treffer = filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, von: '2025-01-01', bis: '2026-12-31' });
  assert.deepEqual(namen(treffer), ['Beispiel Erika#2', 'Huber Bau#3']);
});

test('bez.-Filter: alles außer x gilt als offen', () => {
  assert.equal(filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: 'offen' }).length, 2);
  assert.equal(filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: 'bezahlt' }).length, 2);
});

test('Bestellung wird ohne Beachtung der Großschreibung verglichen', () => {
  assert.equal(filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bestellung: 'LAGER' }).length, 2);
  assert.deepEqual(bestellWerte(ZEILEN), [
    { wert: 'Lager', anzahl: 2 },
    { wert: 'Großhandel', anzahl: 1 },
  ]);
});

test('Filterzeile: Vergleiche, Bereiche, "leer" und Textsuche', () => {
  const vk = spalte('vkNetto');
  assert.equal(passtZurSpalte(vk, ZEILEN[0], '<100'), true);
  assert.equal(passtZurSpalte(vk, ZEILEN[1], '<100'), false);
  assert.equal(passtZurSpalte(vk, ZEILEN[1], '>=100'), true);
  assert.equal(passtZurSpalte(vk, ZEILEN[0], '40-60'), true);
  assert.equal(passtZurSpalte(vk, ZEILEN[1], '=100'), true);
  assert.equal(passtZurSpalte(vk, ZEILEN[3], 'leer'), true);
  assert.equal(passtZurSpalte(vk, ZEILEN[3], '>0'), false);
  // Ohne Vergleichszeichen wird im angezeigten Wert gesucht.
  assert.equal(passtZurSpalte(vk, ZEILEN[1], '100,00'), true);
  assert.equal(passtZurSpalte(spalte('datum'), ZEILEN[1], '.11.2025'), true);
  assert.equal(passtZurSpalte(spalte('kunde'), ZEILEN[2], 'bau'), true);
});

test('Mehrere Filter werden kombiniert', () => {
  const treffer = filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: 'bezahlt', spalten: { stk: '=2' } });
  assert.deepEqual(namen(treffer), ['Huber Bau#3']);
});

test('Standard-Sortierung zeigt die neuesten Aufträge zuerst', () => {
  const sortiert = sortiere(ZEILEN, SPALTEN, { spalte: 'position', absteigend: true });
  assert.deepEqual(sortiert.map((z) => z.a.id), [4, 3, 2, 1]);
});

test('Sortierung: leere Zellen am Ende, Gleichstand in Erfassungsreihenfolge', () => {
  const aufsteigend = sortiere(ZEILEN, SPALTEN, { spalte: 'datum', absteigend: false });
  assert.deepEqual(aufsteigend.map((z) => z.a.id), [1, 2, 3, 4]);
  const absteigend = sortiere(ZEILEN, SPALTEN, { spalte: 'datum', absteigend: true });
  assert.deepEqual(absteigend.map((z) => z.a.id), [3, 2, 1, 4]);
  const nachName = sortiere(ZEILEN, SPALTEN, { spalte: 'kunde', absteigend: false });
  assert.deepEqual(nachName.map((z) => z.a.id), [2, 3, 1, 4]);
});

test('Summen der gefilterten Zeilen', () => {
  const s = summiere(ZEILEN);
  assert.equal(s.anzahl, 4);
  assert.equal(s.stk, 14);
  assert.equal(s.vkGesamt, 240 + 480 + 240);
  assert.equal(s.ekGesamt, 200 + 200 + 200);
  assert.equal(s.offenAnzahl, 2);
  assert.equal(s.offen, 480);
});

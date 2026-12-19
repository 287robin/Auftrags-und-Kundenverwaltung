import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_BEZAHLSTUFEN, findeStufe } from '../shared/bezahlung.ts';
import { berechne } from '../shared/calc.ts';
import type { Auftrag } from '../shared/types.ts';
import { leseDatum } from '../src/format.ts';
import {
  alsZellEingabe,
  KEINE_AUSWAHL,
  alsTabText,
  auswahlSummen,
  bereich,
  mitBereich,
  ohneBereich,
  summeText,
  zellText,
} from '../src/auswahl.ts';
import { SPALTEN } from '../src/spalten.ts';
import type { Zeile } from '../src/spalten.ts';

function zeile(id: number, kunde: string, teil: Partial<Auftrag> = {}): Zeile {
  const a: Auftrag = {
    id,
    kundeId: 1,
    eigene: {},
    position: id,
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
  return { a, kunde, b: berechne(a), stufe: findeStufe(STANDARD_BEZAHLSTUFEN, a.bez) };
}

// Angezeigte Reihenfolge, nicht nach Nummer sortiert – wie nach einem Sortieren
const ZEILEN = [zeile(7, 'Muster Max'), zeile(3, 'Beispiel Erika', { stk: 2 }), zeile(9, 'Huber Bau', { ekNetto: null }), zeile(1, 'Test Tom')];
const spalte = (id: string) => SPALTEN.find((s) => s.id === id)!;

test('Bereich folgt der angezeigten Reihenfolge, egal in welche Richtung gezogen wird', () => {
  assert.deepEqual(bereich(ZEILEN, 3, 1), [3, 9, 1]);
  assert.deepEqual(bereich(ZEILEN, 1, 3), [3, 9, 1]);
  assert.deepEqual(bereich(ZEILEN, 7, 7), [7]);
  // Anfang herausgefiltert: nur die angeklickte Zeile
  assert.deepEqual(bereich(ZEILEN, 42, 9), [9]);
  assert.deepEqual(bereich(ZEILEN, 7, 42), []);
});

test('Haken setzen und entfernen, auch für einen ganzen Bereich', () => {
  let a = mitBereich(KEINE_AUSWAHL, ZEILEN, 7, 7);
  a = mitBereich(a, ZEILEN, 1, 1);
  assert.deepEqual([...a].sort(), [1, 7]);
  a = ohneBereich(a, ZEILEN, 7, 7);
  assert.deepEqual([...a], [1]);
  a = mitBereich(a, ZEILEN, 7, 3);
  assert.deepEqual([...a].sort(), [1, 3, 7]);
  // Gezogen über 3, 9 und 1: alle drei heraus, 7 bleibt
  a = ohneBereich(a, ZEILEN, 3, 1);
  assert.deepEqual([...a], [7]);
  assert.equal(KEINE_AUSWAHL.size, 0);
});

test('Summen je Zahlenspalte nur über ausgewählte und sichtbare Zeilen', () => {
  const { zeilen, summen } = auswahlSummen(ZEILEN, SPALTEN, new Set([7, 3, 9, 99]));
  assert.deepEqual(
    zeilen.map((z) => z.a.id),
    [7, 3, 9],
  );
  assert.deepEqual(summen.get('stk'), { summe: 10, werte: 3 });
  // Leerer Netto EK zählt nicht mit, auch nicht für den Mittelwert
  assert.deepEqual(summen.get('ekNetto'), { summe: 100, werte: 2 });
  assert.equal(summen.get('vkGesamt')?.summe, 1200);
  assert.equal(summen.has('artikel'), false);
  assert.equal(summeText(spalte('stk'), 10), '10');
  assert.equal(summeText(spalte('vkGesamt'), 1200), '€ 1.200,00');
  assert.equal(auswahlSummen(ZEILEN, SPALTEN, KEINE_AUSWAHL).zeilen.length, 0);
});

test('Kopieren liefert Text mit Tabulatoren wie Excel, bez. als Kürzel', () => {
  const spalten = ['kunde', 'stk', 'bez', 'notiz'].map(spalte);
  const text = alsTabText([zeile(5, 'Muster Max', { notiz: 'Zeile 1\nZeile 2' }), zeile(6, 'Test Tom', { bez: '0b' })], spalten);
  assert.equal(text, 'Muster Max\t4\tx\tZeile 1 Zeile 2\r\nTest Tom\t4\t0b\t');
});

test('Zelltext: genau der Artikeltext, auch leer, mit Sonderzeichen und Zeilenumbruch', () => {
  assert.equal(zellText(zeile(1, 'Muster'), SPALTEN, 'artikel'), 'Winterreifen 205/55 R16');
  assert.equal(zellText(zeile(1, 'Muster', { artikel: '' }), SPALTEN, 'artikel'), '');
  const wirr = 'Rohr "DN50" & Co.\tzwei\nZeilen <b>';
  assert.equal(zellText(zeile(1, 'Muster', { artikel: wirr }), SPALTEN, 'artikel'), wirr);
});

test('Zelltext: in jeder Spalte genau der angezeigte Wert dieser einen Zelle', () => {
  const z = zeile(1, 'Muster', { stk: 4, datum: '2026-03-07', bez: 'x', vkBrutto: 120 });
  assert.equal(zellText(z, SPALTEN, 'kunde'), 'Muster');
  assert.equal(zellText(z, SPALTEN, 'stk'), '4');
  assert.equal(zellText(z, SPALTEN, 'datum'), '07.03.2026');
  assert.equal(zellText(z, SPALTEN, 'bez'), 'x');
  assert.equal(
    zellText(z, SPALTEN, 'vkBrutto'),
    SPALTEN.find((s) => s.id === 'vkBrutto')!.text(z),
  );
  assert.ok(!zellText(z, SPALTEN, 'stk').includes('\t'), 'kein Text anderer Spalten');
});

test('Zelltext: Umbenennen und Verschieben ändern nichts, fehlende Spalte ergibt leer', () => {
  const z = zeile(1, 'Muster');
  const umbenannt = SPALTEN.map((s) => (s.id === 'artikel' ? { ...s, name: 'Ware' } : s)).reverse();
  assert.equal(zellText(z, umbenannt, 'artikel'), 'Winterreifen 205/55 R16');
  assert.equal(zellText(z, SPALTEN.filter((s) => s.id !== 'artikel'), 'artikel'), '');
  // Kopieren ganzer Zeilen bleibt unverändert
  assert.ok(alsTabText([z], SPALTEN).includes('Winterreifen 205/55 R16'));
});

test('Einfügen in eine Zelle: kopierte Werte kommen so an, wie man sie eintippen würde', () => {
  assert.equal(alsZellEingabe(spalte('artikel'), 'Viaroll Snow 3 225/45 R17 94 W'), 'Viaroll Snow 3 225/45 R17 94 W');
  assert.equal(alsZellEingabe(spalte('artikel'), '  Felgen \r\n'), 'Felgen', 'Zeilenumbruch am Ende zählt nicht');
  assert.equal(alsZellEingabe(spalte('stk'), '4'), '4');
  assert.equal(alsZellEingabe(spalte('vkBrutto'), '€ 1.234,50'), '€ 1.234,50');
  assert.equal(alsZellEingabe(spalte('datum'), '05.12.2026'), '2026-12-05');
  assert.equal(alsZellEingabe(spalte('datum'), '2026-12-05'), '2026-12-05');
  assert.equal(alsZellEingabe(spalte('bez'), 'x', STANDARD_BEZAHLSTUFEN), 'x');
});

test('Einfügen in eine Zelle: was nicht passt, wird nicht eingefügt', () => {
  assert.equal(alsZellEingabe(spalte('artikel'), ''), undefined, 'nichts kopiert');
  assert.equal(alsZellEingabe(spalte('artikel'), 'Muster\t4\r\nAnders\t2'), undefined, 'ganze Zeilen');
  assert.equal(alsZellEingabe(spalte('stk'), 'vier'), undefined);
  assert.equal(alsZellEingabe(spalte('vkBrutto'), 'Nordwind Ice Trac'), undefined, 'Text in ein Geldfeld');
  assert.equal(alsZellEingabe(spalte('datum'), '31.02.2026'), undefined, 'kein Kalendertag');
  assert.equal(alsZellEingabe(spalte('datum'), 'morgen'), undefined);
  assert.equal(alsZellEingabe(spalte('bez'), 'gibt es nicht', STANDARD_BEZAHLSTUFEN), undefined, 'unbekannte Stufe');
});

test('Datum lesen: Tabelle und Datumsfeld, nur echte Kalendertage', () => {
  assert.equal(leseDatum('5.1.2026'), '2026-01-05');
  assert.equal(leseDatum('29.02.2028'), '2028-02-29');
  assert.equal(leseDatum('29.02.2026'), undefined);
  assert.equal(leseDatum(''), null);
  assert.equal(leseDatum('2026-13-01'), undefined);
});

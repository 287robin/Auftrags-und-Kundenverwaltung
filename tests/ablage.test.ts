// Ablage für kopierte Aufträge: was gemerkt wird, wann Strg+V sie einfügt und
// welche Daten ein eingefügter Auftrag bekommt.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ablageJetzt, alsNeuerAuftrag, beobachteAblage, leereAblage, merkeKopie, passtZurAblage } from '../src/ablage.ts';
import type { Auftrag } from '../shared/types.ts';

const auftrag = (id: number, artikel: string): Auftrag => ({
  id,
  kundeId: 7,
  position: id * 10,
  datum: '2026-11-12',
  stk: 4,
  artikel,
  artikelLink: 'https://example.com/reifen',
  ekNetto: 66.22,
  vkNetto: 112.5,
  vkBrutto: 135,
  vkGesamtManuell: 520,
  bez: 'x',
  tel: '0660 000 1061',
  bestellung: 'Großhandel A',
  tel2: '',
  lager: 'Regal 3',
  notiz: 'Montage am Freitag',
  eigene: { 'eigen-abc': 'W-12345' },
});

test('Ablage: merkt die Aufträge, wie sie beim Kopieren waren', () => {
  const original = auftrag(1, 'Viaroll Snow 3');
  merkeKopie([original], 'Zeile 1');
  original.artikel = 'später geändert';
  original.eigene['eigen-abc'] = 'später';
  assert.equal(ablageJetzt()[0].artikel, 'Viaroll Snow 3');
  assert.equal(ablageJetzt()[0].eigene['eigen-abc'], 'W-12345');
  leereAblage();
  assert.equal(ablageJetzt().length, 0);
});

test('Ablage: meldet jede Änderung', () => {
  let meldungen = 0;
  const abmelden = beobachteAblage(() => meldungen++);
  merkeKopie([auftrag(1, 'A')], 'A');
  leereAblage();
  abmelden();
  merkeKopie([auftrag(2, 'B')], 'B');
  assert.equal(meldungen, 2);
  leereAblage();
});

test('Strg+V fügt nur ein, solange der kopierte Text in der Zwischenablage liegt', () => {
  assert.equal(passtZurAblage(''), false, 'nichts kopiert');
  merkeKopie([auftrag(1, 'A'), auftrag(2, 'B')], 'Kunde A\t4\r\nKunde B\t2');
  assert.equal(passtZurAblage('Kunde A\t4\r\nKunde B\t2'), true);
  // Windows ändert Zeilenumbrüche oder hängt einen an
  assert.equal(passtZurAblage('Kunde A\t4\nKunde B\t2\r\n'), true);
  assert.equal(passtZurAblage('Kunde A\t4'), false, 'etwas anderes kopiert');
  assert.equal(passtZurAblage('irgendein Text'), false);
  leereAblage();
  assert.equal(passtZurAblage('Kunde A\t4\r\nKunde B\t2'), false, 'Ablage leer');
});

test('Eingefügter Auftrag: alles wie im Original, ohne Nummer und Platz', () => {
  const original = auftrag(3, 'Bergpass Ice Trac');
  const neu = alsNeuerAuftrag(original);
  const { id: _id, position: _position, ...erwartet } = original;
  assert.deepEqual(neu, erwartet);
  assert.equal('id' in neu, false);
  assert.equal('position' in neu, false);
  // Eigene Spalten sind eine Kopie, kein geteiltes Objekt
  neu.eigene['eigen-abc'] = 'anders';
  assert.equal(original.eigene['eigen-abc'], 'W-12345');
});

test('Eingefügter Auftrag in der Kundenansicht gehört dem Kunden dieser Tabelle', () => {
  const neu = alsNeuerAuftrag(auftrag(3, 'Bergpass Ice Trac'), 42);
  assert.equal(neu.kundeId, 42);
  assert.equal(neu.vkBrutto, 135);
  assert.equal(neu.bez, 'x');
});

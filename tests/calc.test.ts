import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  berechne,
  bezahlstatus,
  bruttoAusNetto,
  istBezahlt,
  namensSchluessel,
  nettoAusBrutto,
  runde2,
  verknuepfePreise,
} from '../shared/calc.ts';

test('Brutto aus Netto wie Spalte J (H * 1,2, auf 2 Stellen)', () => {
  assert.equal(bruttoAusNetto(45.83), 55);
  assert.equal(bruttoAusNetto(58.33), 70);
  assert.equal(bruttoAusNetto(145), 174);
  assert.equal(bruttoAusNetto(null), null);
});

test('Netto aus Brutto wie im Makro (J / 1,2, auf 2 Stellen)', () => {
  assert.equal(nettoAusBrutto(195), 162.5);
  assert.equal(nettoAusBrutto(170), 141.67);
  assert.equal(nettoAusBrutto(130), 108.33);
  assert.equal(nettoAusBrutto(null), null);
});

test('Makro: Änderung an einem Preis zieht den anderen nach', () => {
  assert.deepEqual(verknuepfePreise('vkNetto', 100), { vkNetto: 100, vkBrutto: 120 });
  assert.deepEqual(verknuepfePreise('vkBrutto', 120), { vkNetto: 100, vkBrutto: 120 });
  assert.deepEqual(verknuepfePreise('vkNetto', null), { vkNetto: null, vkBrutto: null });
  assert.deepEqual(verknuepfePreise('vkBrutto', null), { vkNetto: null, vkBrutto: null });
});

test('Formeln der Spalten G, K, M, N, O', () => {
  // 5 Stk., EK 40,40, VK netto 45,83
  const b = berechne({ stk: 5, ekNetto: 40.4, vkNetto: 45.83, vkBrutto: 55, vkGesamtManuell: null });
  assert.ok(Math.abs(b.inklEk! - 48.48) < 1e-9);
  assert.equal(b.vkGesamt, 275);
  assert.ok(Math.abs(b.ekGesamt! - 202) < 1e-9);
  assert.ok(Math.abs(b.vkGesamtNetto! - 229.15) < 1e-9);
  assert.ok(Math.abs(b.db! - 27.15) < 1e-9);
});

test('Leere Felder ergeben leere Ergebnisse statt 0', () => {
  const b = berechne({ stk: 4, ekNetto: null, vkNetto: null, vkBrutto: null, vkGesamtManuell: null });
  assert.deepEqual(b, { inklEk: null, vkGesamt: null, ekGesamt: null, vkGesamtNetto: null, db: null });
});

test('Von Hand eingetragener Gesamtpreis hat Vorrang', () => {
  const b = berechne({ stk: 4, ekNetto: 100, vkNetto: 120, vkBrutto: 144, vkGesamtManuell: 580 });
  assert.equal(b.vkGesamt, 580);
});

test('DB ist immer positiv', () => {
  const b = berechne({ stk: 2, ekNetto: 100, vkNetto: 80, vkBrutto: 96, vkGesamtManuell: null });
  assert.equal(b.db, 40);
});

test('Kundennamen werden unabhängig von Schreibweise erkannt', () => {
  assert.equal(namensSchluessel('  Muster   Max '), namensSchluessel('muster max'));
  assert.equal(namensSchluessel('MÜLLER'), namensSchluessel('müller'));
  assert.notEqual(namensSchluessel('Huber'), namensSchluessel('Huber Bau'));
});

test('bez.: nur x gilt als bezahlt', () => {
  assert.equal(istBezahlt('x'), true);
  assert.equal(istBezahlt('X'), true);
  assert.equal(istBezahlt('0b'), false);
  assert.equal(istBezahlt(''), false);
});

test('bez.: Stufen werden am Kürzel erkannt, unbekannte Einträge bleiben offen', () => {
  assert.equal(bezahlstatus('0b'), 'offen');
  assert.equal(bezahlstatus(' 0BG '), 'bekommen');
  assert.equal(bezahlstatus('0b g b'), 'bekommenBezahlt');
  assert.equal(bezahlstatus('X'), 'bezahlt');
  assert.equal(bezahlstatus('später'), null);
  // Nur "x" zählt als bezahlt – auch "bekommen und bezahlt" ist für den Kunden noch offen.
  assert.equal(istBezahlt('0bgb'), false);
});

test('Makro rundet wie VBA Round: genau ,5 geht zur geraden Zahl', () => {
  assert.equal(runde2(0.125), 0.12);
  assert.equal(runde2(0.135), 0.14);
  assert.equal(runde2(2.5), 2.5);
  assert.equal(runde2(-0.125), -0.12);
  assert.equal(runde2(0.1251), 0.13);
  // J → H: 0,03 / 1,2 = 0,025 wird 0,02 (kaufmännisch wären es 0,03)
  assert.equal(nettoAusBrutto(0.03), 0.02);
  assert.equal(nettoAusBrutto(150.03), 125.02);
});

test('Neuer Auftrag rechnet die Spalten G, K, M, N, O wie die Excel-Formeln', () => {
  // E = 74,41 · J = 150,03 eingegeben → H vom Makro, Stk. (C) = 4
  const h = nettoAusBrutto(150.03);
  const b = berechne({ stk: 4, ekNetto: 74.41, vkNetto: h, vkBrutto: 150.03, vkGesamtManuell: null });
  assert.equal(h, 125.02);
  assert.equal(b.inklEk, 74.41 * 1.2, 'G = E * F, ungerundet');
  assert.equal(b.vkGesamt, 4 * 150.03, 'K = C * J');
  assert.equal(b.ekGesamt, 4 * 74.41, 'M = C * E');
  assert.equal(b.vkGesamtNetto, 4 * 125.02, 'N = C * H');
  assert.equal(b.db, Math.abs(4 * 74.41 - 4 * 125.02), 'O = ABS(M - N)');
});

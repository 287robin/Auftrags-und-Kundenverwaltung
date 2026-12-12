import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SPALTENNAME,
  STANDARD_SPALTENANSICHT,
  leseSpaltenAnsicht,
  mitName,
  mitReihenfolge,
  mitSichtbarkeit,
  mitVerschiebung,
  ordne,
  verschiebe,
  wendeAn,
} from '../src/spaltenAnsicht.ts';
import { KUNDEN_SPALTEN, SPALTEN } from '../src/spalten.ts';

test('Spalten umbenennen: Name wird bereinigt, leer oder Original stellt zurück', () => {
  let a = mitName(STANDARD_SPALTENANSICHT, 'kunde', '  Kunde   Name ');
  assert.deepEqual(a.namen, { kunde: 'Kunde Name' });
  a = mitName(a, 'bez', 'x'.repeat(80));
  assert.equal(a.namen.bez.length, MAX_SPALTENNAME);
  assert.deepEqual(mitName(a, 'kunde', 'Privat').namen.kunde, undefined);
  assert.deepEqual(mitName(a, 'kunde', '   ').namen.kunde, undefined);
  assert.equal(mitName(a, 'gibtsnicht', 'X'), a);
});

test('Umbenannte Spalte behält den ursprünglichen Titel im Hinweis', () => {
  const a = mitName(STANDARD_SPALTENANSICHT, 'kunde', 'Kunde');
  const kunde = wendeAn(SPALTEN, a, 'auftraege').sichtbar[0];
  assert.equal(kunde.titel, 'Kunde');
  assert.equal(kunde.urTitel, 'Privat');
  assert.match(kunde.hinweis ?? '', /ursprünglich „Privat“/);
});

test('Spalten ausblenden: je Tabelle getrennt, Kundenspalte bleibt immer sichtbar', () => {
  let a = mitSichtbarkeit(STANDARD_SPALTENANSICHT, 'auftraege', 'tel2', false);
  a = mitSichtbarkeit(a, 'auftraege', 'kunde', false);
  a = mitSichtbarkeit(a, 'kunde', 'notiz', false);
  const auftraege = wendeAn(SPALTEN, a, 'auftraege');
  assert.deepEqual(
    auftraege.ausgeblendet.map((s) => s.id),
    ['tel2'],
  );
  assert.equal(auftraege.sichtbar.length, SPALTEN.length - 1);
  assert.equal(auftraege.sichtbar[0].id, 'kunde');
  assert.deepEqual(
    wendeAn(KUNDEN_SPALTEN, a, 'kunde').ausgeblendet.map((s) => s.id),
    ['notiz'],
  );
  // Wieder einblenden
  assert.deepEqual(mitSichtbarkeit(a, 'auftraege', 'tel2', true).ausgeblendet.auftraege, []);
});

test('Gespeicherte Spaltenansicht: Beschädigtes und Unbekanntes wird verworfen', () => {
  assert.equal(leseSpaltenAnsicht(null), STANDARD_SPALTENANSICHT);
  assert.equal(leseSpaltenAnsicht('{kaputt'), STANDARD_SPALTENANSICHT);
  const a = leseSpaltenAnsicht(
    JSON.stringify({
      namen: { kunde: 'Kunde', foo: 'bar', bez: 3 },
      ausgeblendet: { auftraege: ['tel2', 'kunde', 'foo', 7], kunde: 'falsch' },
    }),
  );
  assert.deepEqual(a, {
    namen: { kunde: 'Kunde' },
    ausgeblendet: { auftraege: ['tel2'], kunde: [] },
    reihenfolge: { auftraege: [], kunde: [] },
  });
});

test('Spalte verschieben: vor eine andere Spalte oder ans Ende', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(verschiebe(ids, 'd', 'b'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(verschiebe(ids, 'a', 'c'), ['b', 'a', 'c', 'd']);
  assert.deepEqual(verschiebe(ids, 'b', null), ['a', 'c', 'd', 'b']);
  assert.deepEqual(verschiebe(ids, 'b', 'b'), ids);
  assert.deepEqual(verschiebe(ids, 'x', 'a'), ids);
});

test('Reihenfolge: Kundenspalte bleibt vorn, ausgeblendete behalten ihren Platz', () => {
  // Artikel vor das Datum, Telefon wird ausgeblendet
  let a = mitVerschiebung(STANDARD_SPALTENANSICHT, 'auftraege', SPALTEN, 'artikel', 'datum');
  a = mitSichtbarkeit(a, 'auftraege', 'tel', false);
  const { sichtbar, ausgeblendet } = wendeAn(SPALTEN, a, 'auftraege');
  assert.deepEqual(
    sichtbar.slice(0, 3).map((s) => s.id),
    ['kunde', 'artikel', 'datum'],
  );
  assert.deepEqual(
    ausgeblendet.map((s) => s.id),
    ['tel'],
  );
  // Wieder eingeblendet steht Telefon an seinem alten Platz (Artikel stand schon vorher davor).
  const wieder = wendeAn(SPALTEN, mitSichtbarkeit(a, 'auftraege', 'tel', true), 'auftraege').sichtbar.map((s) => s.id);
  assert.equal(
    wieder.indexOf('tel'),
    SPALTEN.findIndex((s) => s.id === 'tel'),
  );

  // Die Kundenspalte lässt sich nicht verschieben, und nichts kommt vor sie.
  assert.equal(mitVerschiebung(a, 'auftraege', SPALTEN, 'kunde', null), a);
  const davor = mitVerschiebung(a, 'auftraege', SPALTEN, 'datum', 'kunde');
  assert.equal(wendeAn(SPALTEN, davor, 'auftraege').sichtbar[0].id, 'kunde');

  // Die Kundentabelle bleibt davon unberührt; zurück an den alten Platz heißt ursprüngliche Reihenfolge.
  assert.deepEqual(a.reihenfolge.kunde, []);
  const zurueck = mitVerschiebung(a, 'auftraege', SPALTEN, 'artikel', 'ekNetto');
  assert.deepEqual(zurueck.reihenfolge.auftraege, []);
});

test('Reihenfolge: neue Spalten bleiben hinter ihrem Nachbarn, Gespeichertes wird geprüft', () => {
  const spalten = ['a', 'b', 'neu', 'c'].map((id) => ({ id }));
  assert.deepEqual(
    ordne(spalten, ['c', 'b', 'a']).map((s) => s.id),
    ['c', 'b', 'neu', 'a'],
  );
  const gelesen = leseSpaltenAnsicht(
    JSON.stringify({ reihenfolge: { auftraege: ['artikel', 'kunde', 'artikel', 'gibtsnicht', 7], kunde: 'x' } }),
  );
  assert.deepEqual(gelesen.reihenfolge, { auftraege: ['artikel'], kunde: [] });
  assert.deepEqual(mitReihenfolge(gelesen, 'auftraege', null).reihenfolge.auftraege, []);
});

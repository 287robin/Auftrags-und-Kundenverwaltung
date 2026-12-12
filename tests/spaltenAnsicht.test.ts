import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SPALTENNAME,
  STANDARD_SPALTENANSICHT,
  leseSpaltenAnsicht,
  mitName,
  mitSichtbarkeit,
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
  assert.deepEqual(a, { namen: { kunde: 'Kunde' }, ausgeblendet: { auftraege: ['tel2'], kunde: [] } });
});

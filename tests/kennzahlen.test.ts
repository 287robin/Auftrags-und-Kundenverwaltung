import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLE_SICHTBAR, leseAusgeblendet, mitSichtbarkeit } from '../src/kennzahlen.ts';

test('ohne gespeicherte Auswahl sind alle Kennzahlen sichtbar', () => {
  assert.deepEqual(leseAusgeblendet(null), ALLE_SICHTBAR);
  assert.deepEqual(leseAusgeblendet(''), ALLE_SICHTBAR);
});

test('beschädigter Speicherinhalt führt nicht zu einem Fehler', () => {
  assert.deepEqual(leseAusgeblendet('{kaputt'), ALLE_SICHTBAR);
  assert.deepEqual(leseAusgeblendet('42'), ALLE_SICHTBAR);
  assert.deepEqual(leseAusgeblendet('{"auftraege":"ek"}'), ALLE_SICHTBAR);
});

test('unbekannte und doppelte Kennzahlen werden beim Lesen verworfen', () => {
  const gelesen = leseAusgeblendet('{"auftraege":["ek","ek","gibtsnicht",3],"kunde":["letzter","vk"]}');
  assert.deepEqual(gelesen, { auftraege: ['ek'], kunde: ['letzter'] });
});

test('Ein- und Ausblenden betrifft nur den gewählten Bereich', () => {
  const aus = mitSichtbarkeit(ALLE_SICHTBAR, 'auftraege', 'db', false);
  assert.deepEqual(aus, { auftraege: ['db'], kunde: [] });
  assert.deepEqual(mitSichtbarkeit(aus, 'auftraege', 'db', false), aus, 'doppeltes Ausblenden bleibt ein Eintrag');
  assert.deepEqual(mitSichtbarkeit(aus, 'auftraege', 'db', true), ALLE_SICHTBAR);
});

// Bildschirmfoto für Telegram: der Auftrag aus .wunsch-bild.json wird geprüft,
// bevor ein Browser startet.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pruefeAuftrag } from '../tools/bildschirmfoto.ts';

test('Bildschirmfoto: gültiger Auftrag bleibt erhalten', () => {
  const auftrag = {
    schritte: [{ klick: '.chatknopf' }, { warteAuf: '.wunschchat' }, { tippe: 'Hallo' }, { taste: 'Enter' }, { warte: 300 }],
    bereich: '.wunschchat',
    thema: 'hell',
  };
  assert.deepEqual(pruefeAuftrag(auftrag), auftrag);
});

test('Bildschirmfoto: ohne Auftrag die Startseite', () => {
  assert.deepEqual(pruefeAuftrag({}), { schritte: [] });
  assert.deepEqual(pruefeAuftrag(null), { schritte: [] });
});

test('Bildschirmfoto: Unbrauchbares wird mit Grund abgelehnt', () => {
  assert.throws(() => pruefeAuftrag({ schritte: [{ springe: 'x' }] }), /Schritt 1: erwartet/);
  assert.throws(() => pruefeAuftrag({ schritte: [{ taste: 'F13' }] }), /Taste F13 unbekannt/);
  assert.throws(() => pruefeAuftrag({ schritte: [{ warte: 60_000 }] }), /höchstens 5000/);
  assert.throws(() => pruefeAuftrag({ schritte: [{ klick: '' }] }), /Text fehlt/);
  assert.throws(() => pruefeAuftrag({ schritte: Array(31).fill({ warte: 1 }) }), /höchstens 30/);
  assert.throws(() => pruefeAuftrag({ thema: 'pink' }), /"thema"/);
});

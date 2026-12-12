import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Radzaehler, ZOOM_MAX, ZOOM_MIN, leseZoom, naechsterZoom } from '../src/tabellenZoom.ts';

test('Tabellenzoom: Mausrad nach oben vergrößert, eine Rasterstufe ist ein Schritt', () => {
  const rad = new Radzaehler();
  assert.equal(rad.schritt(-100, false), 1);
  assert.equal(rad.schritt(100, false), -1);
  assert.equal(rad.schritt(-120, false), 1);
  // Firefox zählt in Zeilen
  assert.equal(rad.schritt(3, true), -1);
});

test('Tabellenzoom: kleine Touchpad-Ereignisse werden gesammelt', () => {
  const rad = new Radzaehler();
  assert.equal(rad.schritt(-15, false), 0);
  assert.equal(rad.schritt(-15, false), 0);
  assert.equal(rad.schritt(-15, false), 1);
  assert.equal(rad.schritt(-15, false), 0);
});

test('Tabellenzoom: Stufen zu 10 %, begrenzt auf 50 bis 200 %', () => {
  assert.equal(naechsterZoom(1, 1), 1.1);
  assert.equal(naechsterZoom(1, -1), 0.9);
  // Kein Rechenrest nach vielen Schritten
  let z = 1;
  for (let i = 0; i < 7; i++) z = naechsterZoom(z, 1);
  assert.equal(z, 1.7);
  assert.equal(naechsterZoom(ZOOM_MAX, 1), ZOOM_MAX);
  assert.equal(naechsterZoom(ZOOM_MIN, -1), ZOOM_MIN);
});

test('Tabellenzoom: gespeicherter Wert wird geprüft', () => {
  assert.equal(leseZoom('1.3'), 1.3);
  assert.equal(leseZoom(null), 1);
  assert.equal(leseZoom(''), 1);
  assert.equal(leseZoom('abc'), 1);
  assert.equal(leseZoom('5'), 1);
  assert.equal(leseZoom('0.1'), 1);
});

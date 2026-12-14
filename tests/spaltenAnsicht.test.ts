import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SPALTENNAME,
  STANDARD_SPALTENANSICHT,
  gleicheAusblendung,
  leseSpaltenAnsicht,
  mitEntfernten,
  mitAusrichtung,
  mitBreite,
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
    breiten: { auftraege: {}, kunde: {} },
    ausrichtung: {},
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

test('Spaltenbreite: je Tabelle, begrenzt, ursprüngliche Breite bleibt bekannt', () => {
  let a = mitBreite(STANDARD_SPALTENANSICHT, 'auftraege', 'artikel', 412.6);
  a = mitBreite(a, 'auftraege', 'notiz', 5);
  a = mitBreite(a, 'auftraege', 'gibtsnicht', 200);
  assert.deepEqual(a.breiten, { auftraege: { artikel: 413, notiz: 40 }, kunde: {} });
  const artikel = wendeAn(SPALTEN, a, 'auftraege').sichtbar.find((s) => s.id === 'artikel')!;
  assert.equal(artikel.breite, 413);
  assert.equal(artikel.urBreite, SPALTEN.find((s) => s.id === 'artikel')!.breite);
  // Die Kundentabelle behält ihre eigene Breite.
  assert.equal(wendeAn(KUNDEN_SPALTEN, a, 'kunde').sichtbar.find((s) => s.id === 'artikel')!.breite, 300);
  assert.deepEqual(mitBreite(a, 'auftraege', 'artikel', null).breiten.auftraege, { notiz: 40 });
  assert.deepEqual(
    leseSpaltenAnsicht(JSON.stringify({ breiten: { auftraege: { stk: 90, tel: 'breit' }, kunde: [] } })).breiten,
    { auftraege: { stk: 90 }, kunde: {} },
  );
});

test('Ausrichtung: gilt in beiden Tabellen, die übliche wird nicht extra gesetzt', () => {
  let a = mitAusrichtung(STANDARD_SPALTENANSICHT, 'artikel', 'mitte');
  a = mitAusrichtung(a, 'stk', 'rechts');
  a = mitAusrichtung(a, 'gibtsnicht', 'links');
  const finde = (bereich: 'auftraege' | 'kunde', id: string) =>
    wendeAn(bereich === 'kunde' ? KUNDEN_SPALTEN : SPALTEN, a, bereich).sichtbar.find((s) => s.id === id)!;
  assert.equal(finde('auftraege', 'artikel').ausrichtung, 'mitte');
  assert.equal(finde('kunde', 'artikel').ausrichtung, 'mitte');
  // Zahlen stehen ohnehin rechts.
  assert.equal(finde('auftraege', 'stk').ausrichtung, undefined);
  assert.deepEqual(mitAusrichtung(a, 'artikel', null).ausrichtung, { stk: 'rechts' });
  assert.deepEqual(
    leseSpaltenAnsicht(JSON.stringify({ ausrichtung: { artikel: 'mitte', notiz: 'oben', tel: 3 } })).ausrichtung,
    { artikel: 'mitte' },
  );
});

test('Eigene Spalten: Breite, Ausrichtung, Sichtbarkeit und Reihenfolge werden gemerkt', () => {
  let a = mitBreite(STANDARD_SPALTENANSICHT, 'auftraege', 'eigen-abc', 200);
  a = mitAusrichtung(a, 'eigen-abc', 'mitte');
  a = mitSichtbarkeit(a, 'kunde', 'eigen-abc', false);
  a = mitReihenfolge(a, 'auftraege', ['artikel', 'eigen-abc', 'datum']);
  assert.deepEqual(a.breiten.auftraege, { 'eigen-abc': 200 });
  assert.deepEqual(a.ausrichtung, { 'eigen-abc': 'mitte' });
  assert.deepEqual(a.ausgeblendet.kunde, ['eigen-abc']);
  assert.deepEqual(a.reihenfolge.auftraege, ['artikel', 'eigen-abc', 'datum']);
  // Erfundene ids ohne den Vorsatz bleiben weiter draußen.
  assert.deepEqual(mitBreite(a, 'auftraege', 'eigenabc', 90).breiten.auftraege, { 'eigen-abc': 200 });
});

test('Entfernte Spalten aller Geräte übernehmen: nur die Ausblendung ändert sich', () => {
  let a = mitAusrichtung(STANDARD_SPALTENANSICHT, 'stk', 'mitte');
  a = mitBreite(a, 'auftraege', 'artikel', 300);
  a = mitName(a, 'bez', 'Bezahlt');
  a = mitReihenfolge(a, 'auftraege', ['artikel', 'datum']);
  a = mitSichtbarkeit(a, 'auftraege', 'notiz', false);
  const neu = mitEntfernten(a, { auftraege: ['tel2', 'kunde', 'gibtsnicht'], kunde: ['lager'] });
  // Kundenspalte und Unbekanntes fallen weg
  assert.deepEqual(neu.ausgeblendet, { auftraege: ['tel2'], kunde: ['lager'] });
  assert.deepEqual(neu.ausrichtung, a.ausrichtung);
  assert.deepEqual(neu.breiten, a.breiten);
  assert.deepEqual(neu.namen, a.namen);
  assert.deepEqual(neu.reihenfolge, a.reihenfolge);
  // Schon gleich: dieselbe Ansicht, auch bei anderer Reihenfolge
  const zwei = mitEntfernten(neu, { auftraege: ['tel2'], kunde: ['lager'] });
  assert.equal(zwei, neu);
  assert.ok(gleicheAusblendung({ auftraege: ['a', 'b'], kunde: [] }, { auftraege: ['b', 'a'], kunde: [] }));
  assert.ok(!gleicheAusblendung({ auftraege: ['a'], kunde: [] }, { auftraege: [], kunde: ['a'] }));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARD_BEZAHLSTUFEN, findeStufe } from '../shared/bezahlung.ts';
import { berechne } from '../shared/calc.ts';
import type { Auftrag } from '../shared/types.ts';
import {
  LEERER_FILTER,
  STANDARD_SORTIERUNG,
  artikelWerte,
  bestellWerte,
  filtere,
  istStandardSortierung,
  leseGemerkteAnsicht,
  offenAufteilung,
  passendeArtikel,
  passtZurSpalte,
  sortiere,
  schalteStufe,
  summiere,
  tabellenVorschlaege,
} from '../src/filter.ts';
import { leseZahl } from '../src/format.ts';
import { SPALTEN } from '../src/spalten.ts';
import type { Zeile } from '../src/spalten.ts';

let laufendeNummer = 0;

function zeile(kunde: string, teil: Partial<Auftrag>): Zeile {
  laufendeNummer += 1;
  const a: Auftrag = {
    id: laufendeNummer,
    kundeId: 1,
    eigene: {},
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
  return { a, kunde, b: berechne(a), stufe: findeStufe(STANDARD_BEZAHLSTUFEN, a.bez) };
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

test('bez.-Filter auf eine Bezahlstufe', () => {
  const treffer = filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: ['0b'] });
  assert.deepEqual(
    treffer.map((z) => z.kunde),
    ZEILEN.filter((z) => z.a.bez === '0b').map((z) => z.kunde),
  );
  assert.ok(treffer.length > 0);
  // Leere oder unbekannte Einträge gehören zu keiner Stufe.
  assert.equal(filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: ['gibtsnicht'] }).length, 0);
});

test('bez.-Filter auf mehrere Bezahlstufen zugleich', () => {
  assert.deepEqual(namen(filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: ['0b', 'x'] })), [
    'Muster Max#1',
    'Beispiel Erika#2',
    'Huber Bau#3',
  ]);
  // Ohne gewählte Stufe zählt alles, auch Aufträge ohne Stufe.
  assert.equal(filtere(ZEILEN, SPALTEN, LEERER_FILTER).length, ZEILEN.length);
});

test('Stufen dazu- und abwählen, in der Reihenfolge der Stufen', () => {
  let bez = schalteStufe([], 'x', STANDARD_BEZAHLSTUFEN);
  bez = schalteStufe(bez, '0b', STANDARD_BEZAHLSTUFEN);
  assert.deepEqual(bez, ['0b', 'x']);
  bez = schalteStufe(bez, 'x', STANDARD_BEZAHLSTUFEN);
  assert.deepEqual(bez, ['0b']);
  assert.deepEqual(schalteStufe(bez, '0b', STANDARD_BEZAHLSTUFEN), []);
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
  const treffer = filtere(ZEILEN, SPALTEN, { ...LEERER_FILTER, bez: ['x'], spalten: { stk: '=2' } });
  assert.deepEqual(namen(treffer), ['Huber Bau#3']);
});

test('Standard-Sortierung wie in Excel: nach Datum, die neuesten unten', () => {
  const sortiert = sortiere(ZEILEN, SPALTEN, STANDARD_SORTIERUNG);
  // 1: 2024, 2: 2025, 3: 2026, 4: ohne Datum (leere Zellen stehen am Ende)
  assert.deepEqual(sortiert.map((z) => z.a.id), [1, 2, 3, 4]);
  assert.ok(istStandardSortierung({ spalte: 'datum', absteigend: false }));
  assert.ok(!istStandardSortierung({ spalte: 'datum', absteigend: true }));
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

test('Artikelvorschläge: Schreibweisen zusammengefasst, alle Wörter müssen passen', () => {
  const liste = artikelWerte([
    zeile('A', { artikel: 'Nordwind Snow 205/55 R16', datum: '2026-01-05' }),
    zeile('B', { artikel: 'nordwind  snow 205/55 R16', datum: '2026-03-01' }),
    zeile('C', { artikel: 'Nordwind Snow 205/55 R16', datum: '2025-12-24' }),
    zeile('D', { artikel: 'Alpina Grip 205/55 R16', datum: '2026-02-10' }),
    zeile('E', { artikel: 'Stahlfelge 6x15', datum: null }),
    zeile('F', { artikel: '   ' }),
  ]);
  assert.equal(liste.length, 3);
  const nordwind = liste.find((a) => a.wert === 'Nordwind Snow 205/55 R16');
  assert.deepEqual(nordwind, { wert: 'Nordwind Snow 205/55 R16', anzahl: 3, zuletzt: '2026-03-01' });

  assert.deepEqual(
    passendeArtikel(liste, '205 r16').map((a) => a.wert),
    ['Nordwind Snow 205/55 R16', 'Alpina Grip 205/55 R16'],
    'häufigster zuerst',
  );
  assert.deepEqual(
    passendeArtikel(liste, 'alp').map((a) => a.wert),
    ['Alpina Grip 205/55 R16'],
  );
  assert.deepEqual(passendeArtikel(liste, 'stahlfelge 6x15'), [], 'exakter Treffer braucht keinen Vorschlag');
  assert.deepEqual(passendeArtikel(liste, '  '), []);
});

test('Bezahlstufen: zählen als offen und sind in der Filterzeile auffindbar', () => {
  const zeilen = [
    zeile('A', { bez: '0' }),
    zeile('B', { bez: '0b' }),
    zeile('C', { bez: '0bg' }),
    zeile('D', { bez: '0bb' }),
    zeile('E', { bez: 'x' }),
  ];
  const s = summiere(zeilen);
  assert.equal(s.offenAnzahl, 4);
  assert.deepEqual(s.offenJeStufe, [
    ['offen', 1],
    ['bekommen', 1],
    ['bek. + gel.', 1],
    ['bek. + bez.', 1],
  ]);
  assert.equal(offenAufteilung(s), '1 offen · 1 bekommen · 1 bek. + gel. · 1 bek. + bez.');
  const bez = spalte('bez');
  assert.deepEqual(
    zeilen.filter((z) => passtZurSpalte(bez, z, 'bekommen')).map((z) => z.kunde),
    ['B', 'C', 'D'],
  );
  assert.deepEqual(
    zeilen.filter((z) => passtZurSpalte(bez, z, 'geliefert')).map((z) => z.kunde),
    ['C'],
  );
});

test('Eigene Bezahlstufen: was als bezahlt markiert ist, zählt nicht als offen', () => {
  const stufen = [
    ...STANDARD_BEZAHLSTUFEN,
    { kuerzel: 'ü', titel: 'überwiesen', kurz: 'überwiesen', farbe: '#9dc3e6', bezahlt: true },
  ];
  const zeilen = [zeile('A', { bez: 'ü' }), zeile('B', { bez: '0' }), zeile('C', { bez: 'später' })].map((z) => ({
    ...z,
    stufe: findeStufe(stufen, z.a.bez),
  }));
  const s = summiere(zeilen);
  assert.equal(s.offenAnzahl, 2);
  // Unbekannte Einträge bleiben wie in Excel offen und erscheinen mit ihrem Text.
  assert.equal(offenAufteilung(s), '1 offen · 1 später');
});

test('Vorschläge in der Tabelle: häufigste Werte je Spalte, Bezahlstufen mit Bezeichnung, keine Preise', () => {
  const v = tabellenVorschlaege(
    [
      zeile('A', { stk: 4, lager: 'Halle 2', notiz: 'eilt' }),
      zeile('B', { stk: 2, lager: 'halle 2', notiz: '' }),
      zeile('C', { stk: 4, lager: 'Halle 2', notiz: 'Montage vereinbart' }),
      zeile('D', { stk: 1.5, lager: 'Keller' }),
    ],
    STANDARD_BEZAHLSTUFEN,
  );
  assert.deepEqual(
    v.stk?.map((x) => x.wert),
    ['4', '1,5', '2'],
  );
  // Gleiche Werte in anderer Schreibweise sind ein Vorschlag, in der häufigsten Schreibweise.
  assert.deepEqual(
    v.lager?.map((x) => x.wert),
    ['Halle 2', 'Keller'],
  );
  assert.deepEqual(
    v.notiz?.map((x) => x.wert),
    ['eilt', 'Montage vereinbart'],
  );
  assert.deepEqual(v.bez?.[0], { wert: '0', info: 'offen' });
  assert.equal(v.bez?.length, STANDARD_BEZAHLSTUFEN.length);
  for (const preis of ['ekNetto', 'vkNetto', 'vkBrutto', 'vkGesamt', 'datum']) assert.equal(v[preis], undefined, preis);
});

test('Gemerkte Filter: lesen, was brauchbar ist, sonst Ausgangsstand', () => {
  const gemerkt = {
    filter: { suche: 'nexen', von: '2025-01-01', bis: 'gestern', bez: ['0b', 'x', 7], bestellung: 'Lager', spalten: { stk: '>2', vkNetto: 5 } },
    sortierung: { spalte: 'artikel', absteigend: true },
  };
  assert.deepEqual(leseGemerkteAnsicht(JSON.stringify(gemerkt)), {
    filter: { suche: 'nexen', von: '2025-01-01', bis: '', bez: ['0b', 'x'], bestellung: 'Lager', spalten: { stk: '>2' } },
    sortierung: { spalte: 'artikel', absteigend: true },
  });
  const leer = { filter: LEERER_FILTER, sortierung: STANDARD_SORTIERUNG };
  assert.deepEqual(leseGemerkteAnsicht(null), leer);
  assert.deepEqual(leseGemerkteAnsicht('kein json'), leer);
  assert.deepEqual(leseGemerkteAnsicht(JSON.stringify({ filter: { bez: 'irgendwas' }, sortierung: { spalte: 3 } })), leer);
  // Frühere Fassungen: eine Stufe als "stufe:<Kürzel>"; "offen" und "bezahlt" gibt es nicht mehr.
  assert.deepEqual(leseGemerkteAnsicht(JSON.stringify({ filter: { bez: 'stufe:0b' } })).filter.bez, ['0b']);
  for (const alt of ['alle', 'offen', 'bezahlt']) {
    assert.deepEqual(leseGemerkteAnsicht(JSON.stringify({ filter: { bez: alt } })).filter.bez, []);
  }
});

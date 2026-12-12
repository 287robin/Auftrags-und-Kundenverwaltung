import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pruefeEigeneWerte } from '../shared/eigeneSpalten.ts';
import type { EigeneSpalte } from '../shared/eigeneSpalten.ts';
import { oeffneDb } from '../server/db.ts';
import { excelPuffer, leseExcel, uebernimmExcel } from '../server/excel.ts';
import {
  EingabeFehler,
  aendereAuftrag,
  benenneEigeneSpalteUm,
  ladeDaten,
  legeAuftragAn,
  legeEigeneSpalteAn,
  legeKundeAn,
  loescheEigeneSpalte,
  zaehleEintraegeInSpalte,
} from '../server/repo.ts';
import { LEERER_FILTER, filtere } from '../src/filter.ts';
import { LEERER_AUFTRAG, eigeneSpalte, vereine } from '../src/spalten.ts';

const SPALTEN: EigeneSpalte[] = [
  { id: 'eigen-a', titel: 'Reifendruck', art: 'zahl' },
  { id: 'eigen-b', titel: 'Abholung', art: 'datum' },
  { id: 'eigen-c', titel: 'Fahrzeug', art: 'text' },
];

test('Werte eigener Spalten: umgewandelt, Leeres und Unbekanntes fällt weg', () => {
  assert.deepEqual(
    pruefeEigeneWerte(SPALTEN, { 'eigen-a': '2,4', 'eigen-b': '2026-05-01', 'eigen-c': '  VW Golf ', fremd: 'x' }),
    { 'eigen-a': 2.4, 'eigen-b': '2026-05-01', 'eigen-c': 'VW Golf' },
  );
  assert.deepEqual(pruefeEigeneWerte(SPALTEN, { 'eigen-a': '', 'eigen-c': '   ' }), {});
  assert.deepEqual(pruefeEigeneWerte(SPALTEN, 'kein Objekt'), {});
  assert.throws(() => pruefeEigeneWerte(SPALTEN, { 'eigen-a': 'viel' }), /Reifendruck: „viel“ ist keine Zahl/);
  assert.throws(() => pruefeEigeneWerte(SPALTEN, { 'eigen-b': '1.5.2026' }), /Abholung: Datum/);
});

function dbMitSpalten() {
  const db = oeffneDb(':memory:');
  const kunde = legeKundeAn(db, { name: 'Muster Max' });
  const druck = legeEigeneSpalteAn(db, { titel: ' Reifen  druck ', art: 'zahl' }).spalte;
  const abholung = legeEigeneSpalteAn(db, { titel: 'Abholung', art: 'datum' }).spalte;
  return { db, kunde, druck, abholung };
}

test('Eigene Spalten anlegen, Werte eintragen, umbenennen und samt Inhalt löschen', () => {
  const { db, kunde, druck, abholung } = dbMitSpalten();
  assert.equal(druck.titel, 'Reifen druck');
  assert.notEqual(druck.id, abholung.id);
  assert.deepEqual(
    ladeDaten(db).eigeneSpalten.map((s) => [s.titel, s.art]),
    [
      ['Reifen druck', 'zahl'],
      ['Abholung', 'datum'],
    ],
  );

  const a = legeAuftragAn(db, { ...LEERER_AUFTRAG, kundeId: kunde.id, eigene: { [druck.id]: '2,5', [abholung.id]: '2026-04-01' } });
  const b = legeAuftragAn(db, { ...LEERER_AUFTRAG, kundeId: kunde.id, eigene: { [abholung.id]: '2026-04-02' } });
  assert.deepEqual(a.eigene, { [druck.id]: 2.5, [abholung.id]: '2026-04-01' });

  // Ohne Angabe der eigenen Werte (ältere Oberfläche) bleiben sie erhalten.
  const { eigene: _weg, ...ohne } = a;
  assert.deepEqual(aendereAuftrag(db, a.id, { ...ohne, artikel: 'Sommerreifen' }).eigene, a.eigene);
  // "" leert eine Zelle.
  assert.deepEqual(aendereAuftrag(db, a.id, { ...a, eigene: { ...a.eigene, [druck.id]: '' } }).eigene, {
    [abholung.id]: '2026-04-01',
  });
  assert.throws(
    () => aendereAuftrag(db, a.id, { ...a, eigene: { [druck.id]: 'zwei' } }),
    (f) => f instanceof EingabeFehler && f.status === 400,
  );

  assert.equal(benenneEigeneSpalteUm(db, abholung.id, 'Abholtermin').eigeneSpalten[1].titel, 'Abholtermin');
  assert.throws(() => benenneEigeneSpalteUm(db, abholung.id, '  '), /Namen/);

  assert.equal(zaehleEintraegeInSpalte(db, abholung.id), 2);
  assert.deepEqual(loescheEigeneSpalte(db, abholung.id), {
    eigeneSpalten: ladeDaten(db).eigeneSpalten.filter((s) => s.id !== abholung.id),
    geleert: 2,
  });
  const danach = ladeDaten(db);
  assert.deepEqual(
    danach.eigeneSpalten.map((s) => s.id),
    [druck.id],
  );
  assert.deepEqual(
    danach.auftraege.map((x) => x.eigene),
    [{}, {}],
  );
  assert.equal(b.id, danach.auftraege[1].id);
  assert.throws(
    () => loescheEigeneSpalte(db, abholung.id),
    (f) => f instanceof EingabeFehler && f.status === 404,
  );
  assert.throws(() => legeEigeneSpalteAn(db, { titel: 'Falsch', art: 'bild' }), /Text, Zahlen oder ein Datum/);
});

test('Datenbank einer früheren Version bekommt die Spalte für eigene Werte dazu', () => {
  const ordner = mkdtempSync(join(tmpdir(), 'auftragsverwaltung-alt-'));
  try {
    const pfad = join(ordner, 'auftraege.db');
    const alt = new DatabaseSync(pfad);
    alt.exec(`
      CREATE TABLE kunden (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_schluessel TEXT NOT NULL UNIQUE,
        telefon TEXT NOT NULL DEFAULT '', notiz TEXT NOT NULL DEFAULT '', erstellt_am TEXT NOT NULL DEFAULT '');
      CREATE TABLE auftraege (id INTEGER PRIMARY KEY, kunde_id INTEGER NOT NULL, position INTEGER NOT NULL,
        datum TEXT, stk REAL, artikel TEXT NOT NULL DEFAULT '', artikel_link TEXT, ek_netto REAL, vk_netto REAL,
        vk_brutto REAL, vk_gesamt_manuell REAL, bez TEXT NOT NULL DEFAULT '', tel TEXT NOT NULL DEFAULT '',
        bestellung TEXT NOT NULL DEFAULT '', tel2 TEXT NOT NULL DEFAULT '', lager TEXT NOT NULL DEFAULT '',
        notiz TEXT NOT NULL DEFAULT '', erstellt_am TEXT NOT NULL DEFAULT '', geaendert_am TEXT NOT NULL DEFAULT '');
      INSERT INTO kunden (id, name, name_schluessel) VALUES (1, 'Alt', 'alt');
      INSERT INTO auftraege (kunde_id, position, artikel) VALUES (1, 1, 'Bestand');
    `);
    alt.close();
    const db = oeffneDb(pfad);
    assert.deepEqual(
      ladeDaten(db).auftraege.map((a) => [a.artikel, a.eigene]),
      [['Bestand', {}]],
    );
    db.close();
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
});

test('Eigene Spalten reisen in der gespeicherten Excel-Datei mit', async () => {
  const { db, kunde, druck, abholung } = dbMitSpalten();
  legeAuftragAn(db, { ...LEERER_AUFTRAG, kundeId: kunde.id, eigene: { [druck.id]: 2.4, [abholung.id]: '2026-04-01' } });
  legeAuftragAn(db, { ...LEERER_AUFTRAG, kundeId: kunde.id, artikel: 'ohne eigene Werte' });

  const inhalt = await leseExcel(await excelPuffer(ladeDaten(db)));
  assert.deepEqual(
    inhalt.eigeneSpalten?.map((s) => [s.titel, s.art]),
    [
      ['Reifen druck', 'zahl'],
      ['Abholung', 'datum'],
    ],
  );
  const ziel = oeffneDb(':memory:');
  uebernimmExcel(ziel, inhalt);
  const nachher = ladeDaten(ziel);
  const [neuDruck, neuAbholung] = nachher.eigeneSpalten;
  assert.deepEqual(
    nachher.auftraege.map((a) => a.eigene),
    [{ [neuDruck.id]: 2.4, [neuAbholung.id]: '2026-04-01' }, {}],
  );
});

test('Tabelle: eigene Spalte zeigt, sortiert und filtert ihre Werte; Änderungen werden vereint', () => {
  const spalte = eigeneSpalte(SPALTEN[0]);
  const zeile = (eigene: Record<string, string | number>) => ({
    a: { ...LEERER_AUFTRAG, id: 1, kundeId: 1, position: 1, eigene },
    kunde: 'Muster',
    b: {} as never,
    stufe: null,
  });
  const mit = zeile({ 'eigen-a': 2.5, 'eigen-c': 'VW Golf' });
  const ohne = zeile({});
  assert.equal(spalte.text(mit), '2,50');
  assert.equal(spalte.wert(mit), 2.5);
  assert.equal(spalte.wert(ohne), null);
  assert.equal(eigeneSpalte(SPALTEN[1]).text(zeile({ 'eigen-b': '2026-04-01' })), '01.04.2026');
  assert.equal(filtere([mit, ohne], [spalte], { ...LEERER_FILTER, spalten: { 'eigen-a': '>2' } }).length, 1);
  // Die Suche findet auch Text aus eigenen Spalten.
  assert.equal(filtere([mit, ohne], [spalte], { ...LEERER_FILTER, suche: 'golf' }).length, 1);

  assert.deepEqual(vereine({ artikel: 'A', eigene: { 'eigen-a': 1, 'eigen-c': 'x' } }, { eigene: { 'eigen-a': '' } }), {
    artikel: 'A',
    eigene: { 'eigen-a': '', 'eigen-c': 'x' },
  });
  assert.deepEqual(vereine({ artikel: 'A', eigene: { 'eigen-a': 1 } }, { artikel: 'B' }), {
    artikel: 'B',
    eigene: { 'eigen-a': 1 },
  });
});

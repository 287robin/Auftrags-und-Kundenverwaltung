import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { STANDARD_BEZAHLSTUFEN } from '../shared/bezahlung.ts';
import { oeffneDb } from '../server/db.ts';
import { excelPuffer, leseExcel, uebernimmExcel } from '../server/excel.ts';
import { ladeDaten, legeAuftragAn, legeKundeAn, speichereBezahlstufen } from '../server/repo.ts';
import { leseKonfig, STANDARD_AUTOSAVE } from '../server/ordner.ts';

/** Erfundene Daten mit allen Sonderfällen: Link, manueller Brutto- und Gesamtpreis, leere Felder */
function beispielDb() {
  const db = oeffneDb(':memory:');
  const max = legeKundeAn(db, { name: 'Muster Max', telefon: '0660 1234567', notiz: 'Stammkunde' });
  const erika = legeKundeAn(db, { name: 'Beispiel Erika', telefon: '', notiz: '' });
  legeKundeAn(db, { name: 'Ohne Auftrag', telefon: '01 234', notiz: 'noch nichts bestellt' });
  const leer = {
    datum: null, stk: null, artikel: '', artikelLink: null, ekNetto: null, vkNetto: null, vkBrutto: null,
    vkGesamtManuell: null, bez: '', tel: '', bestellung: '', tel2: '', lager: '', notiz: '',
  };
  legeAuftragAn(db, {
    ...leer, kundeId: max.id, datum: '2026-03-05', stk: 4, artikel: 'Winterreifen 205/55 R16',
    artikelLink: 'https://example.com/reifen', ekNetto: 50.5, vkNetto: 100, vkBrutto: 120, bez: '0b',
    tel: '0660 1234567', bestellung: 'Großhandel', notiz: 'mit Montage',
  });
  // Brutto von Hand anders als Netto × 1,2, Gesamtpreis überschrieben
  legeAuftragAn(db, { ...leer, kundeId: erika.id, datum: '2025-12-31', stk: 2, vkNetto: 80, vkBrutto: 99.9, vkGesamtManuell: 150, bez: 'x' });
  legeAuftragAn(db, { ...leer, kundeId: max.id, artikel: 'nur Artikel', bez: '0bg', lager: 'Regal 3' });
  return db;
}

const ohneIds = (d: ReturnType<typeof ladeDaten>) => ({
  kunden: d.kunden.map(({ id: _id, erstelltAm: _e, ...k }) => k),
  auftraege: d.auftraege.map(({ id: _id, kundeId, position, ...a }) => ({
    ...a,
    kunde: d.kunden.find((k) => k.id === kundeId)!.name,
    position,
  })),
  bezahlstufen: d.bezahlstufen,
});

test('Gespeicherte Excel-Datei lässt sich ohne Verlust wieder importieren', async () => {
  const quelle = beispielDb();
  const vorher = ladeDaten(quelle);
  const inhalt = await leseExcel(await excelPuffer(vorher));
  assert.equal(inhalt.ausProgramm, true);
  assert.deepEqual(inhalt.abweichungen, []);

  const ziel = oeffneDb(':memory:');
  assert.deepEqual(uebernimmExcel(ziel, inhalt), { auftraege: 3, kunden: 3 });
  const nachher = ladeDaten(ziel);
  assert.deepEqual(ohneIds(nachher), ohneIds(vorher));
  // Kürzel bleiben die des Programms (keine Übersetzung wie bei der alten Excel-Tabelle)
  assert.deepEqual(
    nachher.auftraege.map((a) => a.bez),
    ['0b', 'x', '0bg'],
  );
});

test('Datei einer früheren Version wird am Kennblatt erkannt, auch unter anderem Blattnamen', async () => {
  const mappe = new ExcelJS.Workbook();
  const puffer = await excelPuffer(ladeDaten(beispielDb()));
  await mappe.xlsx.load(puffer.buffer.slice(puffer.byteOffset, puffer.byteOffset + puffer.byteLength) as ArrayBuffer);
  const kennblatt = mappe.worksheets.find((b) => b.state !== 'visible');
  assert.ok(kennblatt);
  kennblatt.name = 'Alter Name';
  const inhalt = await leseExcel(Buffer.from(await mappe.xlsx.writeBuffer()));
  assert.equal(inhalt.ausProgramm, true);
  assert.deepEqual(
    inhalt.zeilen.map((z) => z.bez),
    ['0b', 'x', '0bg'],
  );
});

test('Eigene Bezahlstufen reisen in der gespeicherten Datei mit', async () => {
  const quelle = beispielDb();
  const stufen = STANDARD_BEZAHLSTUFEN.map((s) => ({ ...s, vorher: s.kuerzel }));
  stufen[0] = { ...stufen[0], titel: 'noch offen', farbe: '#ff0000' };
  speichereBezahlstufen(quelle, stufen);
  const ziel = oeffneDb(':memory:');
  uebernimmExcel(ziel, await leseExcel(await excelPuffer(ladeDaten(quelle))));
  assert.equal(ladeDaten(ziel).bezahlstufen[0].titel, 'noch offen');
});

test('Alte Excel-Tabelle: Kürzel bleiben, Formeln neu berechnet, Leerzeilen übersprungen', async () => {
  const mappe = new ExcelJS.Workbook();
  const blatt = mappe.addWorksheet('FIRMA');
  blatt.addRow(['Privat', 'Datum', 'Stk.', 'Artikel', 'Netto EK', '', 'inkl.EK', 'VK stk.netto Kunde', '', 'VK Stk.Kunde inkl', 'VK gesammt Kunde inkl.', 'bez.']);
  blatt.addRow(['Muster  Max', new Date(Date.UTC(2024, 2, 10)), 4, 'Reifen', 50, 1.2, { formula: 'E2*F2', result: 60 }, 100, 1.2,
    { formula: 'ROUND(H2*1.2,2)', result: 120 }, { formula: 'C2*J2', result: 480 }, '0bg', null, null, null, 6601234567]);
  blatt.addRow([null, null, null, null, null, 1.2, { formula: 'E3*F3', result: '' }]);
  blatt.addRow(['muster max', '18.06.20202', '2', 'Felge', '30,5', 1.2, null, null, 1.2, null, 99, '0b']);
  const inhalt = await leseExcel(Buffer.from(await mappe.xlsx.writeBuffer()));
  assert.equal(inhalt.ausProgramm, false);
  assert.equal(inhalt.zeilen.length, 2);
  const [a, b] = inhalt.zeilen;
  assert.deepEqual([a.kunde, a.datum, a.vkBrutto, a.vkGesamtManuell, a.bez, a.tel], ['Muster Max', '2024-03-10', 120, null, '0bg', '06601234567']);
  assert.deepEqual([b.datum, b.stk, b.ekNetto, b.vkGesamtManuell, b.bez], ['2020-06-18', 2, 30.5, 99, '0b']);
  // Gleicher Kunde trotz anderer Schreibweise; Telefonnummer aus der Tabelle
  assert.equal(inhalt.kunden.size, 1);
  assert.deepEqual([...inhalt.kunden.values()][0], { name: 'Muster Max', telefon: '06601234567', notiz: '', erstelltAm: null });
});

test('Keine Excel-Datei: verständlicher Fehler', async () => {
  await assert.rejects(leseExcel(Buffer.from('kein excel')), /keine lesbare Excel-Datei/);
});

test('Programmeinstellungen: Unbrauchbares fällt auf die Vorgabe zurück', () => {
  assert.deepEqual(leseKonfig(null), { datenordner: undefined, autosaveMinuten: STANDARD_AUTOSAVE });
  assert.deepEqual(leseKonfig('{kaputt'), { datenordner: undefined, autosaveMinuten: STANDARD_AUTOSAVE });
  assert.deepEqual(leseKonfig(JSON.stringify({ datenordner: 'relativ', autosaveMinuten: 7 })), {
    datenordner: undefined,
    autosaveMinuten: STANDARD_AUTOSAVE,
  });
  // Absolut je nach System: unter Windows mit Laufwerk, sonst ab /
  const absolut = process.platform === 'win32' ? 'D:\\Daten' : '/daten';
  assert.deepEqual(leseKonfig(JSON.stringify({ datenordner: absolut, autosaveMinuten: 0 })), {
    datenordner: absolut,
    autosaveMinuten: 0,
  });
});

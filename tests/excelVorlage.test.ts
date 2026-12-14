import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { STANDARD_BEZAHLSTUFEN } from '../shared/bezahlung.ts';
import { oeffneDb } from '../server/db.ts';
import { leseExcel, uebernimmExcel } from '../server/excel.ts';
import { excelAusVorlage, leseProgrammdaten, pruefeVorlage } from '../server/excelVorlage.ts';
import {
  ladeDaten,
  legeAuftragAn,
  legeEigeneSpalteAn,
  legeKundeAn,
  speichereBezahlstufen,
} from '../server/repo.ts';
import { baueVorlage, LEERE_ZEILEN_BIS, VBA_INHALT } from './hilfen/excelVorlage.ts';

/** Erfundene Daten: Link, manueller Brutto- und Gesamtpreis, alle Stufen, eigene Spalte, Kunde ohne Auftrag */
function beispielDb() {
  const db = oeffneDb(':memory:');
  const max = legeKundeAn(db, { name: 'Muster Max', telefon: '0660 1234567', notiz: 'Stammkunde' });
  const erika = legeKundeAn(db, { name: 'Beispiel Erika', telefon: '', notiz: '' });
  legeKundeAn(db, { name: 'Ohne Auftrag', telefon: '01 234', notiz: 'noch nichts bestellt' });
  const { spalte } = legeEigeneSpalteAn(db, { titel: 'Abholung', art: 'datum' });
  const leer = {
    datum: null, stk: null, artikel: '', artikelLink: null, ekNetto: null, vkNetto: null, vkBrutto: null,
    vkGesamtManuell: null, bez: '', tel: '', bestellung: '', tel2: '', lager: '', notiz: '',
  };
  legeAuftragAn(db, {
    ...leer, kundeId: max.id, datum: '2026-03-05', stk: 4, artikel: 'Winterreifen 205/55 R16',
    artikelLink: 'https://example.com/reifen?a=1&b=2', ekNetto: 50.5, vkNetto: 100, vkBrutto: 120, bez: '0',
    tel: '0660 1234567', bestellung: 'Großhandel', notiz: 'mit <Montage> & "Wuchten"',
    eigene: { [spalte.id]: '2026-03-07' },
  });
  // Link ohne Artikeltext, Brutto und Gesamt von Hand
  legeAuftragAn(db, {
    ...leer, kundeId: erika.id, datum: '2025-12-31', stk: 2, artikelLink: 'https://example.com/ohne-text',
    vkNetto: 80, vkBrutto: 99.9, vkGesamtManuell: 150, bez: 'x',
  });
  for (const bez of ['0b', '0bg', '0bb']) {
    legeAuftragAn(db, { ...leer, kundeId: erika.id, artikel: `Stufe ${bez}`, stk: 1, ekNetto: 10.1, vkNetto: 20.2, bez });
  }
  return db;
}

const ohneIds = (d: ReturnType<typeof ladeDaten>) => ({
  kunden: d.kunden.map(({ id: _id, ...k }) => k),
  auftraege: d.auftraege.map(({ id: _id, kundeId, eigene, ...a }) => ({
    ...a,
    kunde: d.kunden.find((k) => k.id === kundeId)!.name,
    eigene: Object.values(eigene),
  })),
  bezahlstufen: d.bezahlstufen,
  eigeneSpalten: d.eigeneSpalten.map(({ titel, art }) => ({ titel, art })),
});

async function teile(datei: Buffer) {
  const zip = await JSZip.loadAsync(datei);
  const text = async (pfad: string) => (await zip.file(pfad)?.async('string')) ?? null;
  return { zip, text, blatt: (await text('xl/worksheets/sheet1.xml'))! };
}

test('Excel-Kopie nach Vorlage: Makros und Aufbau bleiben, alle Aufträge stehen drin', async () => {
  const vorlage = await baueVorlage();
  assert.deepEqual(await pruefeVorlage(vorlage), { makros: true, zeilen: 3 });
  const datei = await excelAusVorlage(ladeDaten(beispielDb()), vorlage);
  const alt = await teile(vorlage);
  const neu = await teile(datei);

  // Makros, Inhaltstyp, Codenamen und das zweite Blatt unverändert
  assert.deepEqual(await neu.zip.file('xl/vbaProject.bin')!.async('nodebuffer'), VBA_INHALT);
  assert.match((await neu.text('[Content_Types].xml'))!, /macroEnabled\.main\+xml/);
  assert.match((await neu.text('xl/workbook.xml'))!, /codeName="DieseArbeitsmappe"/);
  assert.match(neu.blatt, /<sheetPr codeName="Tabelle1"\/>/);
  assert.equal(await neu.text('xl/worksheets/sheet2.xml'), await alt.text('xl/worksheets/sheet2.xml'));
  assert.equal(await neu.text('xl/styles.xml'), await alt.text('xl/styles.xml'));
  // Bedingte Formatierung, Fixierung und Spaltenbreiten wie in der Vorlage
  const abschnitt = (xml: string, name: string) => xml.match(new RegExp(`<${name}\\b[\\s\\S]*?</${name}>`, 'g'));
  assert.deepEqual(abschnitt(neu.blatt, 'conditionalFormatting'), abschnitt(alt.blatt, 'conditionalFormatting'));
  assert.match(neu.blatt, /state="frozen"/);

  // Rechenkette entfernt (Excel baut sie neu), beim Öffnen wird neu gerechnet
  assert.equal(neu.zip.file('xl/calcChain.xml'), null);
  assert.doesNotMatch((await neu.text('[Content_Types].xml'))!, /calcChain/);
  assert.doesNotMatch((await neu.text('xl/_rels/workbook.xml.rels'))!, /calcChain/);
  assert.match((await neu.text('xl/workbook.xml'))!, /fullCalcOnLoad="1"/);
  // Keine neuen Ordner-Einträge im Archiv (Excel legt keine an)
  const ordner = (zip: JSZip) => Object.keys(zip.files).filter((p) => p.endsWith('/'));
  assert.deepEqual(ordner(neu.zip), ordner(alt.zip));

  // Fünf Aufträge in Zeile 2–6, danach vorbereitete Leerzeilen mit Formeln bis weit nach unten
  assert.match(neu.blatt, /<c r="A6"[^>]*t="s"/);
  assert.doesNotMatch(neu.blatt, /<c r="A7"/);
  assert.match(neu.blatt, /<c r="K7"[^>]*><f>IF\(OR\(C7="",J7=""\),"",C7\*J7\)<\/f>/);
  const letzte = Math.max(...[...neu.blatt.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1])));
  assert.ok(letzte >= 6 + 1000, `letzte Zeile ${letzte}`);
  assert.match(neu.blatt, new RegExp(`<autoFilter ref="A1:O${letzte}"/>`));
  assert.match((await neu.text('xl/workbook.xml'))!, new RegExp(`FIRMA!\\$A\\$1:\\$O\\$${letzte}<`));
  assert.ok(LEERE_ZEILEN_BIS < letzte);

  // Formeln mit gespeichertem Ergebnis; J und K von Hand bleiben Werte
  assert.match(neu.blatt, /<c r="K2"[^>]*><f>IF\(OR\(C2="",J2=""\),"",C2\*J2\)<\/f><v>480<\/v><\/c>/);
  assert.match(neu.blatt, /<c r="G3"[^>]*t="str"><f>[^<]*<\/f><v><\/v><\/c>/);
  assert.match(neu.blatt, /<c r="J3"[^>]*><v>99\.9<\/v><\/c>/);
  assert.match(neu.blatt, /<c r="K3"[^>]*><v>150<\/v><\/c>/);
  // Datum als Excel-Zahl, Link auf den Artikel
  assert.match(neu.blatt, /<c r="B2"[^>]*><v>46086<\/v><\/c>/);
  assert.match(neu.blatt, /<hyperlinks><hyperlink ref="D2" r:id="rId\d+"\/><hyperlink ref="D3" r:id="rId\d+"\/><\/hyperlinks>/);
  assert.match(neu.blatt, /<c r="D3" s="\d+"\/>/);
  assert.match(
    (await neu.text('xl/worksheets/_rels/sheet1.xml.rels'))!,
    /Target="https:\/\/example\.com\/reifen\?a=1&amp;b=2" TargetMode="External"/,
  );
});

test('Excel-Kopie nach Vorlage lässt sich ohne Verlust wieder importieren', async () => {
  const quelle = beispielDb();
  const stufen = STANDARD_BEZAHLSTUFEN.map((s) => ({ ...s, vorher: s.kuerzel }));
  stufen[0] = { ...stufen[0], titel: 'noch offen', farbe: '#ff0000' };
  speichereBezahlstufen(quelle, stufen);
  const vorher = ladeDaten(quelle);
  const datei = await excelAusVorlage(vorher, await baueVorlage());

  const inhalt = await leseExcel(datei);
  assert.equal(inhalt.ausProgramm, true);
  assert.deepEqual(inhalt.abweichungen, []);
  assert.deepEqual(inhalt.hinweise, []);
  const ziel = oeffneDb(':memory:');
  assert.deepEqual(uebernimmExcel(ziel, inhalt), { auftraege: 5, kunden: 3 });
  assert.deepEqual(ohneIds(ladeDaten(ziel)), ohneIds(vorher));
});

/** Trägt in "bez." der Zeilen 2, 3, … die Texte ein, wie von Hand in Excel */
function setzeBez(blatt: string, werte: string[]): string {
  return werte.reduce((xml, wert, i) => {
    const neu = xml.replace(
      new RegExp(`<c r="L${i + 2}"([^>]*?) t="s"><v>\\d+</v></c>`),
      `<c r="L${i + 2}"$1 t="inlineStr"><is><t>${wert}</t></is></c>`,
    );
    assert.notEqual(neu, xml, `L${i + 2}`);
    return neu;
  }, blatt);
}

test('Kürzel in "bez." stehen in Excel gleich wie im Programm, auch in Excel geänderte', async () => {
  const datei = await excelAusVorlage(ladeDaten(beispielDb()), await baueVorlage());
  const inhalt = await leseExcel(datei);
  const { zip, blatt } = await teile(datei);
  const texte = (await zip.file('xl/sharedStrings.xml')!.async('string')).match(/<si>.*?<\/si>/g)!;
  const bez = [2, 3, 4, 5, 6].map((r) => {
    const nr = new RegExp(`<c r="L${r}"[^>]*t="s"><v>(\\d+)</v>`).exec(blatt)![1];
    return /<t[^>]*>([^<]*)<\/t>/.exec(texte[Number(nr)])![1];
  });
  assert.deepEqual(bez, ['0', 'x', '0b', '0bg', '0bb']);
  assert.deepEqual(inhalt.zeilen.map((z) => z.bez), ['0', 'x', '0b', '0bg', '0bb']);

  // In Excel in Zeile 3 "x" durch "0bg" ersetzt: gilt als "bek. + gel." im Programm
  zip.file('xl/worksheets/sheet1.xml', setzeBez(blatt, ['0', '0bg']));
  const nachher = await leseExcel(await zip.generateAsync({ type: 'nodebuffer' }));
  assert.deepEqual(nachher.zeilen.map((z) => z.bez), ['0', '0bg', '0b', '0bg', '0bb']);
});

test('Datei der Versionen 1.0.8 bis 1.0.14 mit umgerechneten Kürzeln wird richtig eingelesen', async () => {
  const datei = await excelAusVorlage(ladeDaten(beispielDb()), await baueVorlage());
  const { zip, blatt } = await teile(datei);
  // So schrieben diese Versionen: Kürzel verschoben, Programmdaten ohne Kennzeichen
  const teil = Object.keys(zip.files).find((p) => /^customXml\/item\d+\.xml$/.test(p))!;
  const daten = await zip.file(teil)!.async('string');
  const alt = daten.replace(/,(&quot;|")bezWieImProgramm\1:true/, '');
  assert.notEqual(alt, daten);
  zip.file(teil, alt);
  zip.file('xl/worksheets/sheet1.xml', setzeBez(blatt, ['0b', 'x', '0bg', '0bgg', '0bgb']));
  const alteDatei = await zip.generateAsync({ type: 'nodebuffer' });
  assert.equal((await leseProgrammdaten(alteDatei))?.bezWieImProgramm, false);
  assert.deepEqual((await leseExcel(alteDatei)).zeilen.map((z) => z.bez), ['0', 'x', '0b', '0bg', '0bb']);

  // Von Hand geändert: "0b" und "0bg" gelten, wie sie heißen; "0bgg" bleibt bek. + gel.
  zip.file('xl/worksheets/sheet1.xml', setzeBez(blatt, ['0bg', '0b', '0bg', '0bgg', '0bgb']));
  const geaendert = await leseExcel(await zip.generateAsync({ type: 'nodebuffer' }));
  assert.deepEqual(geaendert.zeilen.map((z) => z.bez), ['0bg', '0b', '0b', '0bg', '0bb']);
});

test('Zeilen mit demselben Kunden wie in der Vorlage behalten ihr Format von dort', async () => {
  const vorlage = await baueVorlage();
  const { blatt: alt } = await teile(vorlage);
  const { blatt: neu } = await teile(await excelAusVorlage(ladeDaten(beispielDb()), vorlage));
  const stil = (xml: string, ref: string) => new RegExp(`<c r="${ref}"[^>]*?(?: s="(\\d+)")?[ />]`).exec(xml)?.[1] ?? '0';
  // Zeile 2: in der Vorlage auch "Muster Max", dort fett – das Format bleibt
  assert.notEqual(stil(alt, 'A2'), stil(alt, 'A3'));
  assert.equal(stil(neu, 'A2'), stil(alt, 'A2'));
  // Zeile 3: anderer Kunde als in der Vorlage – das übliche Format der Spalte
  assert.equal(stil(neu, 'A3'), stil(alt, 'A3'));
  assert.equal(stil(neu, 'B6'), stil(alt, 'B2'));
});

test('Programmdaten bleiben erhalten, wenn die Vorlage schon eine Kopie des Programms war', async () => {
  const erste = await excelAusVorlage(ladeDaten(beispielDb()), await baueVorlage());
  const db = oeffneDb(':memory:');
  legeKundeAn(db, { name: 'Nur Einer', telefon: '', notiz: 'neu' });
  const zweite = await excelAusVorlage(ladeDaten(db), erste);
  const zip = await JSZip.loadAsync(zweite);
  assert.deepEqual(
    Object.keys(zip.files).filter((p) => /^customXml\/item\d+\.xml$/.test(p)),
    ['customXml/item1.xml'],
  );
  assert.deepEqual((await leseProgrammdaten(zweite))?.kunden.map((k) => k.name), ['Nur Einer']);
  const inhalt = await leseExcel(zweite);
  assert.equal(inhalt.zeilen.length, 0);
});

test('Vorlage ohne Makros wird als .xlsx geschrieben', async () => {
  const vorlage = await baueVorlage({ makros: false });
  assert.equal((await pruefeVorlage(vorlage)).makros, false);
  const neu = await teile(await excelAusVorlage(ladeDaten(beispielDb()), vorlage));
  assert.match((await neu.text('[Content_Types].xml'))!, /spreadsheetml\.sheet\.main\+xml/);
});

test('Ungeeignete Vorlage: verständlicher Fehler', async () => {
  await assert.rejects(pruefeVorlage(Buffer.from('kein excel')), /keine Excel-Datei/);
  await assert.rejects(pruefeVorlage(await baueVorlage({ artikelTitel: 'Etwas anderes' })), /nicht wie die Auftragstabelle/);
});

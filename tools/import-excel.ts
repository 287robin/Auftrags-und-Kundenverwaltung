// Übernimmt die Auftragstabelle aus der Excel-Datei in die lokale Datenbank.
//
//   npm run import -- "C:\Pfad\zur\Tabelle.xlsm"            (nur in eine leere Datenbank)
//   npm run import -- "C:\Pfad\zur\Tabelle.xlsm" --ersetzen (vorher Sicherung, dann alles neu)
//
// Erwarteter Aufbau des ersten Tabellenblatts (Zeile 1 = Überschriften):
//   A Kunde · B Datum · C Stk. · D Artikel · E Netto EK · H VK netto · J VK inkl.
//   K VK gesamt inkl. · L bez. · P Tel. · Q Bestellung · R Tel: · S Lager · T Notiz
// Die Spalten G, M, N, O sind Formeln und werden im Programm neu berechnet.

import ExcelJS from 'exceljs';
import { kuerzelAusExcel } from '../shared/bezahlung.ts';
import { berechne, bruttoAusNetto, namensSchluessel } from '../shared/calc.ts';
import { oeffneDb, sichereDb } from '../server/db.ts';

interface ImportZeile {
  excelZeile: number;
  kunde: string;
  datum: string | null;
  stk: number | null;
  artikel: string;
  artikelLink: string | null;
  ekNetto: number | null;
  vkNetto: number | null;
  vkBrutto: number | null;
  vkGesamtManuell: number | null;
  bez: string;
  tel: string;
  bestellung: string;
  tel2: string;
  lager: string;
  notiz: string;
}

const hinweise: string[] = [];

/** Reiner Zellwert: Formeln liefern ihr gespeichertes Ergebnis, Rich-Text den Text. */
function wert(zelle: ExcelJS.Cell): unknown {
  const v = zelle.value as unknown;
  if (v == null || typeof v !== 'object' || v instanceof Date) return v;
  const o = v as Record<string, unknown>;
  if ('formula' in o || 'sharedFormula' in o) {
    const ergebnis = o.result;
    return ergebnis != null && typeof ergebnis === 'object' && !(ergebnis instanceof Date) ? null : (ergebnis ?? null);
  }
  if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
  if ('hyperlink' in o) {
    const t = o.text as unknown;
    if (t && typeof t === 'object' && Array.isArray((t as { richText?: unknown }).richText)) {
      return (t as { richText: { text: string }[] }).richText.map((r) => r.text).join('');
    }
    return t ?? null;
  }
  return null; // Fehlerwerte wie #WERT!
}

function istFormel(zelle: ExcelJS.Cell): boolean {
  const v = zelle.value as unknown;
  return v != null && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v);
}

function alsZahl(zelle: ExcelJS.Cell): number | null {
  const v = wert(zelle);
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v;
  // Als Text eingetragene Zahlen ("30.36" oder "30,36") trotzdem übernehmen.
  const n = Number(String(v).trim().replace(',', '.'));
  if (Number.isFinite(n)) return n;
  hinweise.push(`${zelle.address}: „${String(v)}“ ist keine Zahl und wurde leer übernommen.`);
  return null;
}

/**
 * Text einer Zelle. Telefonnummern wurden in Excel oft als Zahl gespeichert und
 * haben dadurch die führende 0 verloren – sie wird hier wieder ergänzt.
 */
function alsText(zelle: ExcelJS.Cell): string {
  const v = wert(zelle);
  if (v == null) return '';
  if (typeof v === 'number') {
    const s = String(v);
    return Number.isInteger(v) && s.length >= 7 ? `0${s}` : s;
  }
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\u00a0/g, ' ').trim();
}

function alsDatum(zelle: ExcelJS.Cell): string | null {
  const v = wert(zelle);
  if (v == null || v === '') return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  // Vertippte Texteingaben wie "18.06.20202" retten.
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(String(v).trim());
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    hinweise.push(`${zelle.address}: Datum „${String(v)}“ als ${iso} übernommen.`);
    return iso;
  }
  hinweise.push(`${zelle.address}: Datum „${String(v)}“ nicht lesbar, leer übernommen.`);
  return null;
}

function sichererLink(zelle: ExcelJS.Cell): string | null {
  const ziel = zelle.hyperlink;
  return typeof ziel === 'string' && /^https?:\/\//i.test(ziel) ? ziel : null;
}

function istTelefonnummer(s: string): boolean {
  return /^[\d\s/+()-]{7,}$/.test(s) && s.replace(/\D/g, '').length >= 7;
}

interface Gelesen {
  zeilen: ImportZeile[];
  /** Zellen, in denen Excel und Programm unterschiedliche Zahlen liefern. */
  abweichungen: string[];
  /** Zellen, die in Excel leer oder #WERT! waren und jetzt berechnet werden. */
  nurImProgramm: string[];
}

function leseZeilen(blatt: ExcelJS.Worksheet): Gelesen {
  const zeilen: ImportZeile[] = [];
  const abweichungen: string[] = [];
  const nurImProgramm: string[] = [];

  for (let nr = 2; nr <= blatt.rowCount; nr++) {
    const z = blatt.getRow(nr);
    const c = (spalte: string) => z.getCell(spalte);

    const kunde = alsText(c('A')).replace(/\s+/g, ' ');
    const artikel = alsText(c('D'));
    // Vorbereitete Leerzeilen enthalten nur Formeln und den Faktor 1,2.
    if (!kunde && !artikel && wert(c('B')) == null && wert(c('C')) == null && wert(c('E')) == null) continue;

    const vkNetto = alsZahl(c('H'));
    const zeile: ImportZeile = {
      excelZeile: nr,
      kunde: kunde || '(ohne Namen)',
      datum: alsDatum(c('B')),
      stk: alsZahl(c('C')),
      artikel,
      artikelLink: sichererLink(c('D')),
      ekNetto: alsZahl(c('E')),
      vkNetto,
      // Steht in J noch die Formel, wird der Wert aus H berechnet; sonst gilt der eingetragene Wert.
      vkBrutto: istFormel(c('J')) ? bruttoAusNetto(vkNetto) : alsZahl(c('J')),
      vkGesamtManuell: istFormel(c('K')) ? null : alsZahl(c('K')),
      // Kürzel der Excel-Tabelle in die Bezahlstufen des Programms übersetzen.
      bez: kuerzelAusExcel(alsText(c('L'))),
      tel: alsText(c('P')),
      bestellung: alsText(c('Q')),
      tel2: alsText(c('R')),
      lager: alsText(c('S')),
      notiz: alsText(c('T')),
    };
    zeilen.push(zeile);

    // Kontrolle: Unsere Rechnung muss dieselben Ergebnisse liefern wie die Excel-Formeln.
    const b = berechne(zeile);
    const vergleiche: [string, number | null][] = [
      ['G', b.inklEk],
      ['J', zeile.vkBrutto],
      ['K', b.vkGesamt],
      ['M', b.ekGesamt],
      ['N', b.vkGesamtNetto],
      ['O', b.db],
    ];
    for (const [spalte, unser] of vergleiche) {
      const excel = wert(c(spalte));
      const excelZahl = typeof excel === 'number' ? excel : null;
      if (excelZahl == null) {
        // exceljs liefert für das Formelergebnis 0 keinen Wert, daher zählt 0 hier als gleich.
        if (unser != null && unser !== 0) nurImProgramm.push(`${spalte}${nr}`);
      } else if (unser == null || Math.abs(unser - excelZahl) >= 0.005) {
        abweichungen.push(`${spalte}${nr}: Excel ${excelZahl} · Programm ${unser ?? 'leer'}`);
      }
    }
  }
  return { zeilen, abweichungen, nurImProgramm };
}

interface KundeSammlung {
  schreibweisen: Map<string, number>;
  telefon: string;
}

function sammleKunden(zeilen: ImportZeile[]): Map<string, KundeSammlung> {
  const kunden = new Map<string, KundeSammlung>();
  for (const z of zeilen) {
    const schluessel = namensSchluessel(z.kunde);
    let k = kunden.get(schluessel);
    if (!k) kunden.set(schluessel, (k = { schreibweisen: new Map(), telefon: '' }));
    k.schreibweisen.set(z.kunde, (k.schreibweisen.get(z.kunde) ?? 0) + 1);
    // Die zuletzt eingetragene Telefonnummer gewinnt.
    for (const kandidat of [z.tel, z.tel2]) if (istTelefonnummer(kandidat)) k.telefon = kandidat;
  }
  return kunden;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const ersetzen = args.includes('--ersetzen');
  const datei = args.find((a) => !a.startsWith('--'));
  if (!datei) {
    console.error('Aufruf: npm run import -- "<Pfad zur Excel-Datei>" [--ersetzen]');
    process.exit(1);
  }

  console.log(`Lese ${datei} …`);
  const mappe = new ExcelJS.Workbook();
  await mappe.xlsx.readFile(datei);
  const blatt = mappe.worksheets[0];
  if (!blatt) throw new Error('Die Datei enthält kein Tabellenblatt.');

  const { zeilen, abweichungen, nurImProgramm } = leseZeilen(blatt);
  const kunden = sammleKunden(zeilen);

  const db = oeffneDb();
  const vorhanden = (db.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number }).n;
  if (vorhanden > 0 && !ersetzen) {
    console.error(
      `Die Datenbank enthält bereits ${vorhanden} Aufträge. Zum Überschreiben mit --ersetzen aufrufen ` +
        '(vorher wird automatisch eine Sicherung angelegt).',
    );
    process.exit(1);
  }
  if (vorhanden > 0) {
    const stempel = new Date().toISOString().replace(/[:.]/g, '-');
    console.log(`Sicherung des alten Stands: ${sichereDb(db, `vor-import-${stempel}`)}`);
  }

  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM auftraege; DELETE FROM kunden;');
    const neuerKunde = db.prepare('INSERT INTO kunden (name, name_schluessel, telefon) VALUES (?, ?, ?)');
    const kundenIds = new Map<string, number>();
    for (const [schluessel, k] of kunden) {
      // Häufigste Schreibweise des Namens verwenden.
      const name = [...k.schreibweisen].sort((a, b) => b[1] - a[1])[0][0];
      kundenIds.set(schluessel, Number(neuerKunde.run(name, schluessel, k.telefon).lastInsertRowid));
    }

    const neuerAuftrag = db.prepare(
      `INSERT INTO auftraege (kunde_id, position, datum, stk, artikel, artikel_link, ek_netto, vk_netto,
         vk_brutto, vk_gesamt_manuell, bez, tel, bestellung, tel2, lager, notiz)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    zeilen.forEach((z, i) => {
      neuerAuftrag.run(
        kundenIds.get(namensSchluessel(z.kunde))!,
        i + 1,
        z.datum,
        z.stk,
        z.artikel,
        z.artikelLink,
        z.ekNetto,
        z.vkNetto,
        z.vkBrutto,
        z.vkGesamtManuell,
        z.bez,
        z.tel,
        z.bestellung,
        z.tel2,
        z.lager,
        z.notiz,
      );
    });
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  db.close();

  console.log(`\n${zeilen.length} Aufträge und ${kunden.size} Kunden übernommen.`);
  if (hinweise.length) {
    console.log(`\n${hinweise.length} Hinweise:`);
    for (const h of hinweise) console.log(`  - ${h}`);
  }
  if (nurImProgramm.length) {
    console.log(
      `\n${nurImProgramm.length} Zellen waren in Excel leer oder fehlerhaft (z. B. Zahl als Text) ` +
        `und werden jetzt berechnet: ${nurImProgramm.join(', ')}`,
    );
  }
  if (abweichungen.length) {
    console.log(`\n${abweichungen.length} Zellen weichen von den Excel-Ergebnissen ab:`);
    for (const a of abweichungen.slice(0, 30)) console.log(`  - ${a}`);
    if (abweichungen.length > 30) console.log(`  … und ${abweichungen.length - 30} weitere`);
  } else {
    console.log('Kontrolle bestanden: Alle berechneten Werte stimmen mit den Excel-Formeln überein.');
  }
}

main().catch((fehler: unknown) => {
  console.error(fehler);
  process.exit(1);
});

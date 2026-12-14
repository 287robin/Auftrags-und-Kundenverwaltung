// Excel-Dateien lesen und schreiben.
//
// Import: Übernimmt die Auftragstabelle aus der bisherigen Excel-Datei (oder
// einer vom Programm gespeicherten Kopie). Erwarteter Aufbau des ersten Blatts
// (Zeile 1 = Überschriften):
//   A Kunde · B Datum · C Stk. · D Artikel · E Netto EK · H VK netto · J VK inkl.
//   K VK gesamt inkl. · L bez. · P Tel. · Q Bestellung · R Tel: · S Lager · T Notiz
// Die Spalten G, M, N, O sind Formeln und werden im Programm neu berechnet.
//
// Export: Schreibt alle Aufträge im selben Aufbau samt Formeln, eigene Spalten
// ab U dahinter, dazu Blätter mit den Kunden, den Bezahlstufen und den eigenen
// Spalten. So lässt sich die Datei ohne das Programm in Excel öffnen und wieder
// vollständig importieren. Mit der bisherigen Excel-Tabelle als Vorlage schreibt
// stattdessen excelVorlage.ts die Aufträge in eine Kopie davon.

import ExcelJS from 'exceljs';
import type { DatabaseSync } from 'node:sqlite';
import { renameSync, rmSync, writeFileSync } from 'node:fs';
import {
  findeStufe,
  frueheresExcelKuerzel,
  kuerzelAusFruehererExcel,
  pruefeBezahlstufen,
  WEISS,
} from '../shared/bezahlung.ts';
import type { Bezahlstufe } from '../shared/bezahlung.ts';
import { berechne, bruttoAusNetto, namensSchluessel, UST_FAKTOR } from '../shared/calc.ts';
import { EIGENE_SPALTEN_ARTEN, neueEigeneSpaltenId, pruefeEigeneSpalten } from '../shared/eigeneSpalten.ts';
import type { EigeneSpalte, EigeneWerte } from '../shared/eigeneSpalten.ts';
import type { Daten } from '../shared/types.ts';
import { excelAusVorlage, FORMELN, leseProgrammdaten } from './excelVorlage.ts';
import { PROGRAMMNAME } from './marke.ts';
import { speichereBezahlstufenDirekt, speichereEigeneSpaltenDirekt } from './repo.ts';

/**
 * Ausgeblendetes Blatt, an dem eine vom Programm geschriebene Datei zu erkennen
 * ist. Erkannt wird am Text in A1, nicht am Blattnamen – der hing früher am
 * Programmnamen.
 */
const KENNBLATT = 'Kennung';
const KENNTEXT = 'Gespeichert von ';
const KUNDENBLATT = 'Kunden';
const STUFENBLATT = 'Bezahlstufen';
const EIGENES_BLATT = 'Eigene Spalten';
/** Spalte T (Notiz) ist die letzte der Excel-Tabelle; eigene Spalten folgen ab U. */
const ERSTE_EIGENE = 21;

export interface ImportZeile {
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
  eigene: EigeneWerte;
}

interface ImportKunde {
  name: string;
  telefon: string;
  notiz: string;
  erstelltAm: string | null;
}

export interface ExcelInhalt {
  zeilen: ImportZeile[];
  /** Kunden je Namensschlüssel */
  kunden: Map<string, ImportKunde>;
  /** Nur in einer vom Programm geschriebenen Datei */
  bezahlstufen: Bezahlstufe[] | null;
  /** Nur in einer vom Programm geschriebenen Datei mit eigenen Spalten */
  eigeneSpalten: EigeneSpalte[] | null;
  /** Vom Programm geschrieben (mit eigenen Blättern oder nach der Vorlage) */
  ausProgramm: boolean;
  hinweise: string[];
  /** Zellen, in denen Excel und Programm unterschiedliche Zahlen liefern */
  abweichungen: string[];
  /** Zellen, die in Excel leer oder #WERT! waren und jetzt berechnet werden */
  nurImProgramm: string[];
}

// ---------- Lesen ----------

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

function istTelefonnummer(s: string): boolean {
  return /^[\d\s/+()-]{7,}$/.test(s) && s.replace(/\D/g, '').length >= 7;
}

function sichererLink(zelle: ExcelJS.Cell): string | null {
  const ziel = zelle.hyperlink;
  return typeof ziel === 'string' && /^https?:\/\//i.test(ziel) ? ziel : null;
}

/** Liest die Excel-Datei (xlsx oder xlsm) aus dem Speicher. */
export async function leseExcel(daten: Buffer | ArrayBuffer): Promise<ExcelInhalt> {
  const mappe = new ExcelJS.Workbook();
  try {
    await mappe.xlsx.load(daten as ArrayBuffer);
  } catch {
    throw new Error('Die Datei ist keine lesbare Excel-Datei (.xlsx oder .xlsm).');
  }
  const blatt = mappe.worksheets[0];
  if (!blatt) throw new Error('Die Datei enthält kein Tabellenblatt.');
  // Vom Programm mit eigenen Blättern geschrieben: Kürzel in "bez." sind schon die des Programms.
  const mitKennblatt = mappe.worksheets.some(
    (b) => b.state !== 'visible' && String(b.getCell('A1').value ?? '').startsWith(KENNTEXT),
  );
  // Nach der Vorlage geschrieben: Kunden, Stufen und Kürzel stehen unsichtbar in der Datei.
  const zusatz = mitKennblatt ? null : await leseProgrammdaten(daten);
  const ausProgramm = mitKennblatt || zusatz != null;
  const hinweise: string[] = [];

  /**
   * Kürzel im Programm für den Eintrag in "bez.": In Excel heißen die Stufen
   * gleich wie im Programm. Steht dort noch, was das Programm geschrieben hat,
   * gilt sein Kürzel genau so (auch mit Leerzeichen). Die Versionen 1.0.8 bis
   * 1.0.14 schrieben umgerechnete Kürzel; die werden zurückübersetzt.
   */
  function kuerzel(bez: string, zeile: number): string {
    if (mitKennblatt || !zusatz) return bez;
    const frueher = !zusatz.bezWieImProgramm;
    const vomProgramm = zusatz.bez[zeile];
    if (vomProgramm != null) {
      const geschrieben = frueher ? frueheresExcelKuerzel(vomProgramm) : vomProgramm;
      if (geschrieben.trim() === bez) return vomProgramm;
    }
    return frueher ? kuerzelAusFruehererExcel(bez) : bez;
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
    return String(v).replace(/ /g, ' ').trim();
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

  // Eigene Spalten stehen in einer vom Programm geschriebenen Datei ab U, ihre
  // Namen und Arten im Blatt "Eigene Spalten". Die ids werden neu vergeben.
  let eigeneSpalten: EigeneSpalte[] | null = null;
  const eigenesBlatt = mitKennblatt ? mappe.getWorksheet(EIGENES_BLATT) : undefined;
  if (zusatz && zusatz.eigeneSpalten.length > 0) {
    const roh: EigeneSpalte[] = [];
    for (const s of zusatz.eigeneSpalten) {
      const art = EIGENE_SPALTEN_ARTEN.find((a) => a.wert === s.art)?.wert ?? 'text';
      roh.push({ id: neueEigeneSpaltenId(roh), titel: String(s.titel ?? ''), art });
    }
    try {
      eigeneSpalten = pruefeEigeneSpalten(roh);
    } catch (fehler) {
      hinweise.push(`Eigene Spalten nicht übernommen: ${fehler instanceof Error ? fehler.message : ''}`);
    }
  } else if (eigenesBlatt) {
    const roh: EigeneSpalte[] = [];
    for (let nr = 2; nr <= eigenesBlatt.rowCount; nr++) {
      const z = eigenesBlatt.getRow(nr);
      const titel = alsText(z.getCell(1));
      if (!titel) continue;
      const artText = alsText(z.getCell(2)).toLowerCase();
      const art = EIGENE_SPALTEN_ARTEN.find((a) => a.titel.toLowerCase() === artText)?.wert ?? 'text';
      roh.push({ id: neueEigeneSpaltenId(roh), titel, art });
    }
    try {
      eigeneSpalten = pruefeEigeneSpalten(roh);
    } catch (fehler) {
      hinweise.push(`Blatt „${EIGENES_BLATT}“ nicht übernommen: ${fehler instanceof Error ? fehler.message : ''}`);
    }
  }

  function eigeneWerte(z: ExcelJS.Row): EigeneWerte {
    const werte: EigeneWerte = {};
    eigeneSpalten?.forEach((s, i) => {
      const zelle = z.getCell(ERSTE_EIGENE + i);
      const wert = s.art === 'zahl' ? alsZahl(zelle) : s.art === 'datum' ? alsDatum(zelle) : alsText(zelle);
      if (wert != null && wert !== '') werte[s.id] = wert;
    });
    return werte;
  }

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
    const bez = alsText(c('L'));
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
      bez: kuerzel(bez, zeilen.length),
      tel: alsText(c('P')),
      bestellung: alsText(c('Q')),
      tel2: alsText(c('R')),
      lager: alsText(c('S')),
      notiz: alsText(c('T')),
      eigene: eigeneWerte(z),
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

  // Kunden aus der Auftragstabelle: häufigste Schreibweise, zuletzt eingetragene Telefonnummer.
  const schreibweisen = new Map<string, Map<string, number>>();
  const kunden = new Map<string, ImportKunde>();
  for (const z of zeilen) {
    const schluessel = namensSchluessel(z.kunde);
    const namen = schreibweisen.get(schluessel) ?? new Map<string, number>();
    schreibweisen.set(schluessel, namen.set(z.kunde, (namen.get(z.kunde) ?? 0) + 1));
    const k = kunden.get(schluessel) ?? { name: z.kunde, telefon: '', notiz: '', erstelltAm: null };
    for (const kandidat of [z.tel, z.tel2]) if (istTelefonnummer(kandidat)) k.telefon = kandidat;
    kunden.set(schluessel, k);
  }
  for (const [schluessel, namen] of schreibweisen) {
    kunden.get(schluessel)!.name = [...namen].sort((a, b) => b[1] - a[1])[0][0];
  }

  // Vom Programm geschrieben: Kundenblatt mit Telefon, Notiz und Kunden ohne Aufträge.
  const kundenblatt = mitKennblatt ? mappe.getWorksheet(KUNDENBLATT) : undefined;
  for (const k of zusatz?.kunden ?? []) {
    const name = String(k.name ?? '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    const angelegt = String(k.erstelltAm ?? '');
    kunden.set(namensSchluessel(name), {
      name,
      telefon: String(k.telefon ?? ''),
      notiz: String(k.notiz ?? ''),
      erstelltAm: /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(angelegt) ? angelegt : null,
    });
  }
  if (kundenblatt) {
    for (let nr = 2; nr <= kundenblatt.rowCount; nr++) {
      const z = kundenblatt.getRow(nr);
      const name = alsText(z.getCell(1)).replace(/\s+/g, ' ');
      if (!name) continue;
      const angelegt = alsText(z.getCell(4));
      kunden.set(namensSchluessel(name), {
        name,
        telefon: alsText(z.getCell(2)),
        notiz: alsText(z.getCell(3)),
        erstelltAm: /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2}:\d{2})?$/.test(angelegt) ? angelegt : null,
      });
    }
  }

  let bezahlstufen: Bezahlstufe[] | null = null;
  const stufenblatt = mitKennblatt ? mappe.getWorksheet(STUFENBLATT) : undefined;
  if (zusatz && zusatz.bezahlstufen.length > 0) {
    try {
      bezahlstufen = pruefeBezahlstufen(zusatz.bezahlstufen);
    } catch (fehler) {
      hinweise.push(`Bezahlstufen nicht übernommen: ${fehler instanceof Error ? fehler.message : ''}`);
    }
  } else if (stufenblatt) {
    const roh = [];
    for (let nr = 2; nr <= stufenblatt.rowCount; nr++) {
      const z = stufenblatt.getRow(nr);
      if (!alsText(z.getCell(1))) continue;
      roh.push({
        kuerzel: alsText(z.getCell(1)),
        titel: alsText(z.getCell(2)),
        kurz: alsText(z.getCell(3)),
        farbe: alsText(z.getCell(4)),
        bezahlt: alsText(z.getCell(5)).toLowerCase() === 'ja',
      });
    }
    try {
      bezahlstufen = pruefeBezahlstufen(roh);
    } catch (fehler) {
      hinweise.push(`Blatt „${STUFENBLATT}“ nicht übernommen: ${fehler instanceof Error ? fehler.message : ''}`);
    }
  }

  return { zeilen, kunden, bezahlstufen, eigeneSpalten, ausProgramm, hinweise, abweichungen, nurImProgramm };
}

/**
 * Ersetzt alle Kunden und Aufträge durch den Inhalt der Excel-Datei. Die
 * Bezahlstufen und eigenen Spalten bleiben, wie sie sind – außer die Datei
 * bringt welche mit.
 */
export function uebernimmExcel(db: DatabaseSync, inhalt: ExcelInhalt): { auftraege: number; kunden: number } {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM auftraege; DELETE FROM kunden;');
    const neuerKunde = db.prepare(
      `INSERT INTO kunden (name, name_schluessel, telefon, notiz, erstellt_am)
       VALUES (?, ?, ?, ?, coalesce(?, datetime('now', 'localtime')))`,
    );
    const kundenIds = new Map<string, number>();
    for (const [schluessel, k] of inhalt.kunden) {
      kundenIds.set(schluessel, Number(neuerKunde.run(k.name, schluessel, k.telefon, k.notiz, k.erstelltAm).lastInsertRowid));
    }

    const neuerAuftrag = db.prepare(
      `INSERT INTO auftraege (kunde_id, position, datum, stk, artikel, artikel_link, ek_netto, vk_netto,
         vk_brutto, vk_gesamt_manuell, bez, tel, bestellung, tel2, lager, notiz, eigene)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    inhalt.zeilen.forEach((z, i) => {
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
        JSON.stringify(z.eigene),
      );
    });
    if (inhalt.bezahlstufen) speichereBezahlstufenDirekt(db, inhalt.bezahlstufen);
    if (inhalt.eigeneSpalten) speichereEigeneSpaltenDirekt(db, inhalt.eigeneSpalten);
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  return { auftraege: inhalt.zeilen.length, kunden: inhalt.kunden.size };
}

// ---------- Schreiben ----------

const GELD = '"€" #,##0.00';
const DEZIMAL = '#,##0.00';
/** Hellblau der Spalte K wie in der Excel-Tabelle */
const K_FARBE = 'FFC6D9F0';

/** Spalten A–T wie in der Excel-Tabelle; F und I enthalten nur den Faktor 1,2 und sind schmal. */
const SPALTEN: { titel: string; breite: number; format?: string }[] = [
  { titel: 'Privat', breite: 22 },
  { titel: 'Datum', breite: 12, format: 'dd.mm.yyyy' },
  { titel: 'Stk.', breite: 7 },
  { titel: 'Artikel', breite: 42 },
  { titel: 'Netto EK', breite: 12, format: GELD },
  { titel: '', breite: 0.3 },
  { titel: 'inkl.EK', breite: 13, format: GELD },
  { titel: 'VK stk.netto Kunde', breite: 18, format: DEZIMAL },
  { titel: '', breite: 0.3 },
  { titel: 'VK Stk.Kunde inkl', breite: 18, format: DEZIMAL },
  { titel: 'VK gesammt Kunde inkl.', breite: 22, format: GELD },
  { titel: 'bez.', breite: 7 },
  { titel: 'inkl EK gesammt', breite: 16, format: GELD },
  { titel: 'inkl.VK gesammt', breite: 15, format: GELD },
  { titel: 'DB', breite: 13, format: GELD },
  { titel: 'Tel.', breite: 14 },
  { titel: 'Bestellung', breite: 18 },
  { titel: 'Tel:', breite: 18 },
  { titel: 'Lager', breite: 15 },
  { titel: 'Notiz', breite: 30 },
];

const formel = (formula: string, result: number | null) => ({ formula, result: result ?? '' });


/** "2026-03-05" als Excel-Datum (ohne Zeitzonenverschiebung) */
function alsDatum(iso: string | null): Date | null {
  if (!iso) return null;
  const [j, m, t] = iso.split('-').map(Number);
  return new Date(Date.UTC(j, m - 1, t));
}

function argb(farbe: string): string {
  return `FF${farbe.slice(1).toUpperCase()}`;
}

/** Baut die Excel-Datei mit allen Aufträgen, Kunden und Bezahlstufen. */
export async function excelPuffer(daten: Daten): Promise<Buffer> {
  const mappe = new ExcelJS.Workbook();
  mappe.creator = PROGRAMMNAME;
  mappe.created = new Date();

  const blatt = mappe.addWorksheet('Aufträge', { views: [{ state: 'frozen', ySplit: 1 }] });
  const eigene = daten.eigeneSpalten ?? [];
  blatt.columns = [
    ...SPALTEN,
    ...eigene.map((s) => ({
      titel: s.titel,
      breite: s.art === 'text' ? 24 : 13,
      format: s.art === 'datum' ? 'dd.mm.yyyy' : s.art === 'zahl' ? DEZIMAL : undefined,
    })),
  ].map((s) => ({ header: s.titel, width: s.breite, style: s.format ? { numFmt: s.format } : {} }));
  const kopf = blatt.getRow(1);
  kopf.font = { bold: true };
  kopf.getCell('K').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: K_FARBE } };

  const namen = new Map(daten.kunden.map((k) => [k.id, k.name]));
  daten.auftraege.forEach((a, i) => {
    const nr = i + 2;
    const b = berechne(a);
    // J und K als Formel wie in Excel, solange sie nicht von Hand anders eingetragen sind.
    const jAlsFormel = a.vkBrutto === bruttoAusNetto(a.vkNetto);
    const zeile = blatt.addRow([
      namen.get(a.kundeId) ?? '',
      alsDatum(a.datum),
      a.stk,
      a.artikelLink ? { text: a.artikel, hyperlink: a.artikelLink } : a.artikel,
      a.ekNetto,
      UST_FAKTOR,
      formel(FORMELN.G(nr), b.inklEk),
      a.vkNetto,
      UST_FAKTOR,
      jAlsFormel ? formel(FORMELN.J(nr), a.vkBrutto) : a.vkBrutto,
      a.vkGesamtManuell == null ? formel(FORMELN.K(nr), b.vkGesamt) : a.vkGesamtManuell,
      a.bez,
      formel(FORMELN.M(nr), b.ekGesamt),
      formel(FORMELN.N(nr), b.vkGesamtNetto),
      formel(FORMELN.O(nr), b.db),
      a.tel,
      a.bestellung,
      a.tel2,
      a.lager,
      a.notiz,
      ...eigene.map((s) => {
        const wert = a.eigene?.[s.id];
        if (wert == null) return null;
        return s.art === 'datum' ? alsDatum(String(wert)) : wert;
      }),
    ]);
    zeile.getCell('K').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: K_FARBE } };
    // bez. in der Farbe der Stufe, wie die Markierung im Programm
    const stufe = findeStufe(daten.bezahlstufen, a.bez);
    if (stufe && stufe.farbe !== WEISS) {
      zeile.getCell('L').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(stufe.farbe) } };
    }
    if (a.artikelLink) zeile.getCell('D').font = { color: { argb: 'FF0563C1' }, underline: true };
  });
  const letzte = blatt.getColumn(SPALTEN.length + eigene.length).letter;
  blatt.autoFilter = { from: 'A1', to: `${letzte}${Math.max(1, daten.auftraege.length + 1)}` };

  const kunden = mappe.addWorksheet(KUNDENBLATT, { views: [{ state: 'frozen', ySplit: 1 }] });
  kunden.columns = [
    { header: 'Name', width: 28 },
    { header: 'Telefon', width: 18 },
    { header: 'Notiz', width: 40 },
    { header: 'Angelegt am', width: 20 },
  ];
  kunden.getRow(1).font = { bold: true };
  for (const k of daten.kunden) kunden.addRow([k.name, k.telefon, k.notiz, k.erstelltAm]);

  const stufen = mappe.addWorksheet(STUFENBLATT);
  stufen.columns = [
    { header: 'Kürzel', width: 10 },
    { header: 'Bezeichnung', width: 34 },
    { header: 'Kurz', width: 14 },
    { header: 'Farbe', width: 10 },
    { header: 'Bezahlt', width: 9 },
  ];
  stufen.getRow(1).font = { bold: true };
  for (const s of daten.bezahlstufen) {
    const zeile = stufen.addRow([s.kuerzel, s.titel, s.kurz, s.farbe, s.bezahlt ? 'ja' : 'nein']);
    zeile.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(s.farbe) } };
  }

  if (eigene.length > 0) {
    const eigenesBlatt = mappe.addWorksheet(EIGENES_BLATT);
    eigenesBlatt.columns = [
      { header: 'Name', width: 28 },
      { header: 'Inhalt', width: 10 },
      { header: 'Spalte im Blatt Aufträge', width: 24 },
    ];
    eigenesBlatt.getRow(1).font = { bold: true };
    eigene.forEach((s, i) => {
      const art = EIGENE_SPALTEN_ARTEN.find((a) => a.wert === s.art)?.titel ?? s.art;
      eigenesBlatt.addRow([s.titel, art, blatt.getColumn(ERSTE_EIGENE + i).letter]);
    });
  }

  // Kennzeichen für den Import: Kürzel in "bez." sind die des Programms.
  const kennung = mappe.addWorksheet(KENNBLATT, { state: 'hidden' });
  kennung.addRow([`${KENNTEXT}${PROGRAMMNAME}. Dieses Blatt nicht löschen, damit der Import alles erkennt.`]);

  return Buffer.from(await mappe.xlsx.writeBuffer());
}

/**
 * Schreibt die Excel-Datei, mit Vorlage als Kopie der bisherigen Excel-Tabelle.
 * Erst in eine Zwischendatei, dann umbenennen: Ist die Datei gerade in Excel
 * geöffnet, schlägt nur das Umbenennen fehl und die bisherige Datei bleibt
 * unbeschädigt.
 */
export async function schreibeExcel(daten: Daten, ziel: string, vorlage?: Buffer): Promise<void> {
  const inhalt = vorlage ? await excelAusVorlage(daten, vorlage) : await excelPuffer(daten);
  const zwischen = `${ziel}.speichern`;
  writeFileSync(zwischen, inhalt);
  try {
    renameSync(zwischen, ziel);
  } catch (fehler) {
    rmSync(zwischen, { force: true });
    throw fehler;
  }
}

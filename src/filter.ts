// Filtern, Sortieren und Summieren der Auftragstabelle. Bewusst ohne React,
// damit die Logik für sich getestet werden kann.

import type { Bezahlstufe } from '../shared/bezahlung.ts';
import { fuerEingabe, leseZahl } from './format.ts';
import type { Spalte, Vorschlaege, Zeile } from './spalten.ts';

/** Ohne gewählte Stufe zählen alle Aufträge, sonst die in einer der Stufen. */
function passtZurBezahlung(z: Zeile, bez: string[]): boolean {
  if (bez.length === 0) return true;
  return z.stufe != null && bez.includes(z.stufe.kuerzel);
}

/** Wählt eine Bezahlstufe dazu oder wieder ab; die Reihenfolge folgt den Stufen. */
export function schalteStufe(bez: string[], kuerzel: string, stufen: Bezahlstufe[]): string[] {
  const neu = bez.includes(kuerzel) ? bez.filter((k) => k !== kuerzel) : [...bez, kuerzel];
  return stufen.map((s) => s.kuerzel).filter((k) => neu.includes(k));
}

export interface Filter {
  /** Volltextsuche über alle Textspalten. */
  suche: string;
  von: string;
  bis: string;
  /** Kürzel der gewählten Bezahlstufen; leer heißt alle */
  bez: string[];
  /** Exakter Wert der Spalte "Bestellung" (ohne Beachtung der Großschreibung). */
  bestellung: string;
  /** Eingaben der Filterzeile, je Spalten-ID. */
  spalten: Record<string, string>;
}

export const LEERER_FILTER: Filter = { suche: '', von: '', bis: '', bez: [], bestellung: '', spalten: {} };

export interface Sortierung {
  /** Spalten-ID oder "position" für die Reihenfolge der Erfassung. */
  spalte: string;
  absteigend: boolean;
}

/** Wie in der Excel-Tabelle: nach Datum, die neuesten Aufträge stehen unten. */
export const STANDARD_SORTIERUNG: Sortierung = { spalte: 'datum', absteigend: false };

/** Filter und Sortierung, wie sie beim Schließen eingestellt waren */
export interface GemerkteAnsicht {
  filter: Filter;
  sortierung: Sortierung;
}

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Liest gespeicherte Filter und Sortierung. Unbrauchbare Teile (etwa aus
 * einer älteren Version) fallen auf den Ausgangsstand zurück, statt die
 * Tabelle leer zu filtern.
 */
export function leseGemerkteAnsicht(text: string | null): GemerkteAnsicht {
  const ergebnis: GemerkteAnsicht = { filter: { ...LEERER_FILTER, spalten: {} }, sortierung: STANDARD_SORTIERUNG };
  if (!text) return ergebnis;
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    return ergebnis;
  }
  if (typeof roh !== 'object' || roh === null) return ergebnis;
  const { filter, sortierung } = roh as Record<string, unknown>;
  if (typeof filter === 'object' && filter !== null) {
    const f = filter as Record<string, unknown>;
    const ziel = ergebnis.filter;
    if (typeof f.suche === 'string') ziel.suche = f.suche;
    if (typeof f.bestellung === 'string') ziel.bestellung = f.bestellung;
    if (typeof f.von === 'string' && ISO_DATUM.test(f.von)) ziel.von = f.von;
    if (typeof f.bis === 'string' && ISO_DATUM.test(f.bis)) ziel.bis = f.bis;
    if (Array.isArray(f.bez)) ziel.bez = f.bez.filter((k): k is string => typeof k === 'string');
    // Frühere Fassungen merkten sich eine einzige Stufe als "stufe:<Kürzel>". Gemerktes
    // "offen" oder "bezahlt" gibt es nicht mehr: dann wieder alle zeigen.
    else if (typeof f.bez === 'string' && f.bez.startsWith('stufe:')) ziel.bez = [f.bez.slice('stufe:'.length)];
    if (typeof f.spalten === 'object' && f.spalten !== null) {
      for (const [id, eingabe] of Object.entries(f.spalten)) if (typeof eingabe === 'string') ziel.spalten[id] = eingabe;
    }
  }
  if (typeof sortierung === 'object' && sortierung !== null) {
    const { spalte, absteigend } = sortierung as Record<string, unknown>;
    if (typeof spalte === 'string' && typeof absteigend === 'boolean') ergebnis.sortierung = { spalte, absteigend };
  }
  return ergebnis;
}

export function istStandardSortierung(s: Sortierung): boolean {
  return s.spalte === STANDARD_SORTIERUNG.spalte && s.absteigend === STANDARD_SORTIERUNG.absteigend;
}

export function istFilterAktiv(f: Filter): boolean {
  return (
    f.suche.trim() !== '' ||
    f.von !== '' ||
    f.bis !== '' ||
    f.bez.length > 0 ||
    f.bestellung !== '' ||
    Object.values(f.spalten).some((s) => s.trim() !== '')
  );
}

const klein = (s: string) => s.toLocaleLowerCase('de-AT');

/**
 * Prüft eine Zelle gegen die Eingabe der Filterzeile.
 *   "leer"            → nur leere Zellen
 *   ">100", "<=50"    → Zahlenvergleich (nur Zahlenspalten), auch "=120"
 *   "100-200"         → Zahlenbereich
 *   sonst             → Text ist enthalten (bei Zahlen im angezeigten Wert)
 */
export function passtZurSpalte(spalte: Spalte, zeile: Zeile, eingabe: string): boolean {
  const e = eingabe.trim();
  if (e === '') return true;
  const roh = spalte.wert(zeile);
  if (klein(e) === 'leer') return roh == null || roh === '';

  if (spalte.art === 'zahl') {
    const vergleich = /^(<=|>=|<|>|=)\s*(.+)$/.exec(e);
    if (vergleich) {
      const grenze = leseZahl(vergleich[2]);
      if (grenze == null || typeof roh !== 'number') return false;
      switch (vergleich[1]) {
        case '<':
          return roh < grenze;
        case '<=':
          return roh <= grenze;
        case '>':
          return roh > grenze;
        case '>=':
          return roh >= grenze;
        default:
          return Math.abs(roh - grenze) < 0.005;
      }
    }
    const bereich = /^(-?[\d.,]+)\s*-\s*(-?[\d.,]+)$/.exec(e);
    if (bereich) {
      const [von, bis] = [leseZahl(bereich[1]), leseZahl(bereich[2])];
      if (von != null && bis != null) return typeof roh === 'number' && roh >= von && roh <= bis;
    }
  }
  return klein(spalte.text(zeile)).includes(klein(e));
}

function suchtext(z: Zeile): string {
  const a = z.a;
  const eigene = Object.values(a.eigene ?? {}).filter((v) => typeof v === 'string');
  return klein([z.kunde, a.artikel, a.bez, a.tel, a.bestellung, a.tel2, a.lager, a.notiz, ...eigene].join('\n'));
}

export function filtere(zeilen: Zeile[], spalten: Spalte[], f: Filter): Zeile[] {
  // Mehrere Suchwörter müssen alle vorkommen ("nexen 205" findet "NEXEN ... 205/55").
  const woerter = klein(f.suche).split(/\s+/).filter(Boolean);
  const bestellung = klein(f.bestellung.trim());
  const spaltenFilter = spalten
    .map((s) => [s, f.spalten[s.id] ?? ''] as const)
    .filter(([, eingabe]) => eingabe.trim() !== '');

  return zeilen.filter((z) => {
    if (f.von && (!z.a.datum || z.a.datum < f.von)) return false;
    if (f.bis && (!z.a.datum || z.a.datum > f.bis)) return false;
    if (!passtZurBezahlung(z, f.bez)) return false;
    if (bestellung && klein(z.a.bestellung.trim()) !== bestellung) return false;
    for (const [spalte, eingabe] of spaltenFilter) if (!passtZurSpalte(spalte, z, eingabe)) return false;
    if (woerter.length) {
      const text = suchtext(z);
      for (const wort of woerter) if (!text.includes(wort)) return false;
    }
    return true;
  });
}

const SPRACHVERGLEICH = new Intl.Collator('de-AT', { numeric: true, sensitivity: 'base' });

export function sortiere(zeilen: Zeile[], spalten: Spalte[], s: Sortierung): Zeile[] {
  const richtung = s.absteigend ? -1 : 1;
  const spalte = spalten.find((sp) => sp.id === s.spalte);
  const kopie = [...zeilen];
  if (!spalte) return kopie.sort((x, y) => (x.a.position - y.a.position) * richtung);

  return kopie.sort((x, y) => {
    const a = spalte.wert(x);
    const b = spalte.wert(y);
    // Leere Zellen stehen unabhängig von der Richtung immer am Ende.
    const aLeer = a == null || a === '';
    const bLeer = b == null || b === '';
    if (aLeer || bLeer) return aLeer === bLeer ? x.a.position - y.a.position : aLeer ? 1 : -1;
    const vergleich =
      typeof a === 'number' && typeof b === 'number' ? a - b : SPRACHVERGLEICH.compare(String(a), String(b));
    // Bei Gleichstand bleibt die Reihenfolge der Erfassung erhalten.
    return vergleich !== 0 ? vergleich * richtung : x.a.position - y.a.position;
  });
}

export interface Summen {
  anzahl: number;
  stk: number;
  vkGesamt: number;
  ekGesamt: number;
  vkGesamtNetto: number;
  db: number;
  /** Summe "VK gesamt inkl." der noch nicht bezahlten Aufträge. */
  offen: number;
  offenAnzahl: number;
  /** Offene Aufträge je Stufe (Kurztext der Stufe → Anzahl), häufigste zuerst */
  offenJeStufe: [string, number][];
}

export function summiere(zeilen: Zeile[]): Summen {
  const s: Summen = {
    anzahl: zeilen.length,
    stk: 0,
    vkGesamt: 0,
    ekGesamt: 0,
    vkGesamtNetto: 0,
    db: 0,
    offen: 0,
    offenAnzahl: 0,
    offenJeStufe: [],
  };
  const jeStufe = new Map<string, number>();
  for (const z of zeilen) {
    s.stk += z.a.stk ?? 0;
    s.vkGesamt += z.b.vkGesamt ?? 0;
    s.ekGesamt += z.b.ekGesamt ?? 0;
    s.vkGesamtNetto += z.b.vkGesamtNetto ?? 0;
    s.db += z.b.db ?? 0;
    // Wie in Excel: Was nicht als bezahlt markiert ist, gilt als offen.
    if (!z.stufe?.bezahlt) {
      s.offen += z.b.vkGesamt ?? 0;
      s.offenAnzahl += 1;
      const name = z.stufe?.kurz ?? (z.a.bez.trim() || 'ohne Eintrag');
      jeStufe.set(name, (jeStufe.get(name) ?? 0) + 1);
    }
  }
  s.offenJeStufe = [...jeStufe].sort((x, y) => y[1] - x[1]);
  return s;
}

/** Aufteilung der offenen Aufträge als Text, z. B. "5 bekommen · 2 offen". */
export function offenAufteilung(s: Summen): string {
  return s.offenJeStufe.map(([name, n]) => `${n} ${name}`).join(' · ');
}

export interface Artikelwert {
  wert: string;
  anzahl: number;
  /** Datum des letzten Auftrags mit diesem Artikel (JJJJ-MM-TT) */
  zuletzt: string | null;
}

/** Bereits verwendete Artikel in ihrer häufigsten Schreibweise, als Vorschläge beim Tippen. */
export function artikelWerte(zeilen: Zeile[]): Artikelwert[] {
  const gezaehlt = new Map<string, { schreibweisen: Map<string, number>; zuletzt: string | null }>();
  for (const z of zeilen) {
    const wert = z.a.artikel.trim().replace(/\s+/g, ' ');
    if (!wert) continue;
    let eintrag = gezaehlt.get(klein(wert));
    if (!eintrag) gezaehlt.set(klein(wert), (eintrag = { schreibweisen: new Map(), zuletzt: null }));
    eintrag.schreibweisen.set(wert, (eintrag.schreibweisen.get(wert) ?? 0) + 1);
    if (z.a.datum && (!eintrag.zuletzt || z.a.datum > eintrag.zuletzt)) eintrag.zuletzt = z.a.datum;
  }
  return [...gezaehlt.values()].map(({ schreibweisen, zuletzt }) => ({
    wert: [...schreibweisen].sort((a, b) => b[1] - a[1])[0][0],
    anzahl: [...schreibweisen.values()].reduce((summe, n) => summe + n, 0),
    zuletzt,
  }));
}

/**
 * Artikel, die zur Eingabe passen: Alle Wörter müssen vorkommen ("alpina 205"
 * findet "Alpina Grip Snow 3 205/55 R16"). Treffer am Wortanfang zuerst, dann häufige,
 * dann zuletzt verwendete.
 */
export function passendeArtikel(liste: Artikelwert[], eingabe: string, hoechstens = 8): Artikelwert[] {
  const woerter = klein(eingabe).split(/\s+/).filter(Boolean);
  if (!woerter.length) return [];
  const beginntMit = klein(eingabe.trim());
  return liste
    .filter((a) => {
      const text = klein(a.wert);
      return woerter.every((w) => text.includes(w)) && text !== beginntMit;
    })
    .sort(
      (a, b) =>
        Number(klein(b.wert).startsWith(beginntMit)) - Number(klein(a.wert).startsWith(beginntMit)) ||
        b.anzahl - a.anzahl ||
        (b.zuletzt ?? '').localeCompare(a.zuletzt ?? ''),
    )
    .slice(0, hoechstens);
}

/** Vorkommende Werte einer Spalte in ihrer häufigsten Schreibweise, häufigste zuerst. */
export function haeufigeWerte(zeilen: Zeile[], wertVon: (z: Zeile) => string): { wert: string; anzahl: number }[] {
  // Je Wert die Schreibweisen zählen, damit "Lager" und "lager" ein Eintrag werden.
  const gezaehlt = new Map<string, Map<string, number>>();
  for (const z of zeilen) {
    const wert = wertVon(z).trim();
    if (!wert) continue;
    let schreibweisen = gezaehlt.get(klein(wert));
    if (!schreibweisen) gezaehlt.set(klein(wert), (schreibweisen = new Map()));
    schreibweisen.set(wert, (schreibweisen.get(wert) ?? 0) + 1);
  }
  return [...gezaehlt.values()]
    .map((schreibweisen) => {
      const haeufigste = [...schreibweisen].sort((a, b) => b[1] - a[1])[0][0];
      const anzahl = [...schreibweisen.values()].reduce((summe, n) => summe + n, 0);
      return { wert: haeufigste, anzahl };
    })
    .sort((a, b) => b.anzahl - a.anzahl || SPRACHVERGLEICH.compare(a.wert, b.wert));
}

/** Vorkommende Werte der Spalte "Bestellung" in ihrer häufigsten Schreibweise, häufigste zuerst. */
export function bestellWerte(zeilen: Zeile[]): { wert: string; anzahl: number }[] {
  return haeufigeWerte(zeilen, (z) => z.a.bestellung);
}

/** Höchstens so viele Vorschläge je Spalte, damit die Liste beim Tippen schnell bleibt. */
const MAX_VORSCHLAEGE = 300;
const TEXTFELDER_MIT_VORSCHLAG = ['artikel', 'tel', 'bestellung', 'tel2', 'lager', 'notiz'] as const;

/**
 * Vorschläge beim Eintippen in der Tabelle für alle bearbeitbaren Spalten außer
 * Datum (dafür gibt es den Kalender) und den Preisen: die bisher eingetragenen
 * Werte, häufigste zuerst; bei "bez." die eingestellten Bezahlstufen.
 */
export function tabellenVorschlaege(zeilen: Zeile[], bezahlstufen: Bezahlstufe[]): Vorschlaege {
  const haeufigste = (wertVon: (z: Zeile) => string) =>
    haeufigeWerte(zeilen, wertVon)
      .slice(0, MAX_VORSCHLAEGE)
      .map(({ wert }) => ({ wert }));
  const vorschlaege: Vorschlaege = {
    stk: haeufigste((z) => fuerEingabe(z.a.stk)),
    bez: bezahlstufen.map((s) => ({ wert: s.kuerzel, info: s.titel })),
  };
  for (const feld of TEXTFELDER_MIT_VORSCHLAG) vorschlaege[feld] = haeufigste((z) => z.a[feld]);
  return vorschlaege;
}

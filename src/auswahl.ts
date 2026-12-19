// Zeilen auswählen über die Haken links: Klick setzt oder entfernt einen Haken,
// Umschalt+Klick oder Ziehen über die Haken erfasst einen ganzen Bereich. Für
// die Auswahl werden je Spalte Summen gebildet, wie Excel sie unten in der
// Statusleiste zeigt.

import { findeStufe } from '../shared/bezahlung.ts';
import type { Bezahlstufe } from '../shared/bezahlung.ts';
import { anzahl, dezimal, geld, leseDatum, leseZahl } from './format.ts';
import type { Spalte, Zeile } from './spalten.ts';

export type Auswahl = ReadonlySet<number>;

export const KEINE_AUSWAHL: Auswahl = new Set();

/** Nummern aller Aufträge zwischen von und bis (beide eingeschlossen) in der angezeigten Reihenfolge. */
export function bereich(zeilen: readonly Zeile[], von: number, bis: number): number[] {
  const ende = zeilen.findIndex((z) => z.a.id === bis);
  if (ende < 0) return [];
  const anfang = zeilen.findIndex((z) => z.a.id === von);
  // Ist der Anfang nicht mehr zu sehen (Filter), zählt nur die angeklickte Zeile.
  if (anfang < 0) return [bis];
  const [unten, oben] = anfang <= ende ? [anfang, ende] : [ende, anfang];
  return zeilen.slice(unten, oben + 1).map((z) => z.a.id);
}

/** basis plus der Bereich von–bis */
export function mitBereich(basis: Auswahl, zeilen: readonly Zeile[], von: number, bis: number): Auswahl {
  const neu = new Set(basis);
  for (const id of bereich(zeilen, von, bis)) neu.add(id);
  return neu;
}

/** basis ohne den Bereich von–bis (Ziehen über gesetzte Haken nimmt sie heraus) */
export function ohneBereich(basis: Auswahl, zeilen: readonly Zeile[], von: number, bis: number): Auswahl {
  const neu = new Set(basis);
  for (const id of bereich(zeilen, von, bis)) neu.delete(id);
  return neu;
}

export interface SpaltenSumme {
  summe: number;
  /** Zahl der Zellen mit einem Wert, für den Mittelwert */
  werte: number;
}

export interface AuswahlSummen {
  /** Ausgewählte Zeilen, die gerade zu sehen sind, in angezeigter Reihenfolge */
  zeilen: Zeile[];
  /** Summe je Zahlenspalte; Spalten ohne einen einzigen Wert fehlen. */
  summen: Map<string, SpaltenSumme>;
}

/**
 * Summen der ausgewählten Zeilen je Zahlenspalte. Wie in Excel zählen nur
 * Zeilen, die gerade zu sehen sind – herausgefilterte bleiben außen vor.
 */
export function auswahlSummen(zeilen: readonly Zeile[], spalten: readonly Spalte[], auswahl: Auswahl): AuswahlSummen {
  const summen = new Map<string, SpaltenSumme>();
  if (auswahl.size === 0) return { zeilen: [], summen };
  const gewaehlt = zeilen.filter((z) => auswahl.has(z.a.id));
  for (const s of spalten) {
    if (s.art !== 'zahl') continue;
    let summe = 0;
    let werte = 0;
    for (const z of gewaehlt) {
      const wert = s.wert(z);
      if (typeof wert === 'number' && Number.isFinite(wert)) {
        summe += wert;
        werte += 1;
      }
    }
    // Auf Cent runden, damit sich keine Rundungsreste aus vielen Beträgen zeigen.
    if (werte > 0) summen.set(s.id, { summe: Math.round(summe * 100) / 100, werte });
  }
  return { zeilen: gewaehlt, summen };
}

/** Eine Summe so geschrieben wie die Werte ihrer Spalte */
export function summeText(spalte: Spalte, wert: number): string {
  if (spalte.eigen) return dezimal(wert);
  return spalte.id === 'stk' ? anzahl(wert) : geld(wert);
}

/** Wert einer Zelle zum Kopieren; bei der Bezahlung nur das Kürzel, wie es eingetragen wird. */
const kopierText = (s: Spalte, z: Zeile) => (s.id === 'bez' ? z.a.bez : s.text(z));

/** Text genau einer Zelle, gefunden über die Kennung der Spalte; leer, wenn es die Spalte nicht gibt. */
export function zellText(zeile: Zeile, spalten: readonly Spalte[], spaltenId: string): string {
  const spalte = spalten.find((s) => s.id === spaltenId);
  return spalte ? kopierText(spalte, zeile) : '';
}

/**
 * Kopierter Text als Eingabe für eine Zelle, so wie man ihn dort eintippen
 * würde; undefined, wenn er nicht hineinpasst. Ein Datum wie "05.12.2026"
 * wird zu "2026-12-05", bei der Bezahlung zählt nur ein bekanntes Kürzel.
 * Leerer und mehrzeiliger Text (etwa ganze kopierte Zeilen) passt in keine Zelle.
 */
export function alsZellEingabe(
  spalte: Spalte,
  text: string,
  stufen: readonly Bezahlstufe[] = [],
): string | undefined {
  const t = text.replace(/(\r?\n)+$/, '').trim();
  if (t === '' || /[\t\r\n]/.test(t)) return undefined;
  if (spalte.art === 'datum') return leseDatum(t) ?? undefined;
  if (spalte.id === 'bez') return findeStufe([...stufen], t)?.kuerzel;
  if (spalte.art === 'zahl') return leseZahl(t) == null ? undefined : t;
  return t;
}

/**
 * Die Zeilen als Text mit Tabulatoren, wie Excel ihn beim Kopieren liefert –
 * so lassen sie sich in Excel oder eine E-Mail einfügen.
 */
export function alsTabText(zeilen: readonly Zeile[], spalten: readonly Spalte[]): string {
  const zelle = (s: Spalte, z: Zeile) => kopierText(s, z).replace(/[\t\r\n]+/g, ' ');
  return zeilen.map((z) => spalten.map((s) => zelle(s, z)).join('\t')).join('\r\n');
}

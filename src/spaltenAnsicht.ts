// Eigene Spaltennamen und ausgeblendete Spalten der Tabellen, einstellbar per
// Rechtsklick auf die Überschrift. Es geht nur um die Ansicht; gespeichert wird
// daher wie bei den Kennzahl-Karten im Browser.

import { SPALTEN } from './spalten.ts';
import type { Spalte } from './spalten.ts';
import { ladeEintrag, speichereEintrag } from './speicher.ts';

/** Die beiden Tabellen: Aufträge-Übersicht und Aufträge eines Kunden */
export type Tabellenbereich = 'auftraege' | 'kunde';

export interface SpaltenAnsicht {
  /** Eigene Namen je Spalten-id; sie gelten in beiden Tabellen. */
  namen: Record<string, string>;
  /** Ausgeblendete Spalten, je Tabelle getrennt */
  ausgeblendet: Record<Tabellenbereich, string[]>;
}

export const STANDARD_SPALTENANSICHT: SpaltenAnsicht = { namen: {}, ausgeblendet: { auftraege: [], kunde: [] } };

export const MAX_SPALTENNAME = 40;

/** Ohne die Kundenspalte ließe sich in den freien Zeilen kein Kunde eintragen. */
export const IMMER_SICHTBAR = new Set(['kunde']);

const SPEICHER_NAME = 'spalten';
const BEREICHE: Tabellenbereich[] = ['auftraege', 'kunde'];
const URSPRUNG = new Map(SPALTEN.map((s) => [s.id, s.titel]));

export function bereinigeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, MAX_SPALTENNAME).trim();
}

/** Liest den gespeicherten Text. Unbekannte oder beschädigte Einträge werden ignoriert. */
export function leseSpaltenAnsicht(text: string | null): SpaltenAnsicht {
  if (!text) return STANDARD_SPALTENANSICHT;
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    return STANDARD_SPALTENANSICHT;
  }
  if (typeof roh !== 'object' || roh === null) return STANDARD_SPALTENANSICHT;
  const { namen, ausgeblendet } = roh as { namen?: unknown; ausgeblendet?: unknown };

  let ergebnis = STANDARD_SPALTENANSICHT;
  if (typeof namen === 'object' && namen !== null) {
    for (const [id, name] of Object.entries(namen)) {
      if (typeof name === 'string') ergebnis = mitName(ergebnis, id, name);
    }
  }
  if (typeof ausgeblendet === 'object' && ausgeblendet !== null) {
    for (const bereich of BEREICHE) {
      const liste: unknown = (ausgeblendet as Record<string, unknown>)[bereich];
      if (!Array.isArray(liste)) continue;
      for (const id of liste) if (typeof id === 'string') ergebnis = mitSichtbarkeit(ergebnis, bereich, id, false);
    }
  }
  return ergebnis;
}

/** Neuer Name einer Spalte; leer oder gleich dem ursprünglichen Titel stellt diesen wieder her. */
export function mitName(a: SpaltenAnsicht, id: string, name: string | null): SpaltenAnsicht {
  const ursprung = URSPRUNG.get(id);
  if (ursprung === undefined) return a;
  const { [id]: _bisher, ...namen } = a.namen;
  const neu = bereinigeName(name ?? '');
  if (neu && neu !== ursprung) namen[id] = neu;
  return { ...a, namen };
}

export function mitSichtbarkeit(a: SpaltenAnsicht, bereich: Tabellenbereich, id: string, sichtbar: boolean): SpaltenAnsicht {
  if (!URSPRUNG.has(id) || (!sichtbar && IMMER_SICHTBAR.has(id))) return a;
  const ohne = a.ausgeblendet[bereich].filter((x) => x !== id);
  return { ...a, ausgeblendet: { ...a.ausgeblendet, [bereich]: sichtbar ? ohne : [...ohne, id] } };
}

/**
 * Wendet Namen und Ausblendungen auf die Spalten einer Tabelle an. Umbenannte
 * Spalten behalten ihren ursprünglichen Titel in urTitel und im Hinweis.
 */
export function wendeAn(
  spalten: Spalte[],
  a: SpaltenAnsicht,
  bereich: Tabellenbereich,
): { sichtbar: Spalte[]; ausgeblendet: Spalte[] } {
  const benannt = spalten.map((s): Spalte => {
    const name = a.namen[s.id];
    if (!name) return s;
    const hinweis = `ursprünglich „${s.titel}“${s.hinweis ? ` – ${s.hinweis}` : ''}`;
    return { ...s, titel: name, urTitel: s.titel, hinweis };
  });
  const aus = new Set(a.ausgeblendet[bereich]);
  return { sichtbar: benannt.filter((s) => !aus.has(s.id)), ausgeblendet: benannt.filter((s) => aus.has(s.id)) };
}

export function ladeSpaltenAnsicht(): SpaltenAnsicht {
  try {
    return leseSpaltenAnsicht(ladeEintrag(SPEICHER_NAME));
  } catch {
    return STANDARD_SPALTENANSICHT;
  }
}

export function speichereSpaltenAnsicht(a: SpaltenAnsicht): void {
  try {
    speichereEintrag(SPEICHER_NAME, JSON.stringify(a));
  } catch {
    // Ohne Speicherzugriff gilt die Einstellung nur bis zum Neuladen.
  }
}

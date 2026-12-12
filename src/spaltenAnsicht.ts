// Eigene Spaltennamen, entfernte (ausgeblendete) Spalten und die Reihenfolge der
// Spalten, einstellbar per Rechtsklick auf die Überschrift und durch Ziehen. Es
// geht nur um die Ansicht; gespeichert wird daher wie bei den Kennzahl-Karten
// im Browser.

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
  /** Eigene Reihenfolge der Spalten je Tabelle; leer heißt ursprüngliche Reihenfolge. */
  reihenfolge: Record<Tabellenbereich, string[]>;
}

export const STANDARD_SPALTENANSICHT: SpaltenAnsicht = {
  namen: {},
  ausgeblendet: { auftraege: [], kunde: [] },
  reihenfolge: { auftraege: [], kunde: [] },
};

export const MAX_SPALTENNAME = 40;

/** Ohne die Kundenspalte ließe sich in den freien Zeilen kein Kunde eintragen. */
export const IMMER_SICHTBAR = new Set(['kunde']);

/** Die Kundenspalte steht fest am linken Rand (beim Scrollen sichtbar) und bleibt vorn. */
export const IMMER_VORN = new Set(['kunde']);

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
  const { namen, ausgeblendet, reihenfolge } = roh as { namen?: unknown; ausgeblendet?: unknown; reihenfolge?: unknown };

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
  if (typeof reihenfolge === 'object' && reihenfolge !== null) {
    for (const bereich of BEREICHE) {
      const liste: unknown = (reihenfolge as Record<string, unknown>)[bereich];
      if (Array.isArray(liste)) {
        ergebnis = mitReihenfolge(
          ergebnis,
          bereich,
          liste.filter((id): id is string => typeof id === 'string'),
        );
      }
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

/** Neue Reihenfolge einer Tabelle; null stellt die ursprüngliche wieder her. */
export function mitReihenfolge(a: SpaltenAnsicht, bereich: Tabellenbereich, ids: string[] | null): SpaltenAnsicht {
  const liste = (ids ?? []).filter((id, i, alle) => URSPRUNG.has(id) && !IMMER_VORN.has(id) && alle.indexOf(id) === i);
  return { ...a, reihenfolge: { ...a.reihenfolge, [bereich]: liste } };
}

/**
 * Bringt Spalten in die gespeicherte Reihenfolge. Die Kundenspalte bleibt vorn.
 * Eine Spalte, die in der Liste fehlt (etwa neu dazugekommen), bleibt hinter
 * ihrem bisherigen linken Nachbarn.
 */
export function ordne<T extends { id: string }>(spalten: readonly T[], reihenfolge: readonly string[]): T[] {
  const vorn = spalten.filter((s) => IMMER_VORN.has(s.id));
  const rest = spalten.filter((s) => !IMMER_VORN.has(s.id));
  if (reihenfolge.length > 0) {
    const platz = new Map(reihenfolge.map((id, i) => [id, i]));
    const schluessel = new Map<string, number>();
    let zuletzt = -1;
    for (const s of rest) {
      zuletzt = platz.get(s.id) ?? zuletzt + 0.001;
      schluessel.set(s.id, zuletzt);
    }
    rest.sort((x, y) => schluessel.get(x.id)! - schluessel.get(y.id)!);
  }
  return [...vorn, ...rest];
}

/** Schiebt id vor die Spalte vor; null heißt ans Ende. */
export function verschiebe(ids: readonly string[], id: string, vor: string | null): string[] {
  if (id === vor || !ids.includes(id)) return [...ids];
  const ohne = ids.filter((x) => x !== id);
  const ziel = vor == null ? ohne.length : ohne.indexOf(vor);
  if (ziel < 0) return [...ids];
  return [...ohne.slice(0, ziel), id, ...ohne.slice(ziel)];
}

/**
 * Verschiebt eine Spalte in der ganzen Reihenfolge einer Tabelle, also auch
 * über ausgeblendete Spalten hinweg; die behalten so ihren Platz. Ergibt sich
 * wieder die ursprüngliche Reihenfolge, wird keine eigene mehr gespeichert.
 */
export function mitVerschiebung(
  a: SpaltenAnsicht,
  bereich: Tabellenbereich,
  spalten: readonly { id: string }[],
  id: string,
  vor: string | null,
): SpaltenAnsicht {
  if (IMMER_VORN.has(id)) return a;
  const neu = verschiebe(
    ordne(spalten, a.reihenfolge[bereich]).map((s) => s.id),
    id,
    vor,
  );
  const wieUrspruenglich = neu.every((x, i) => x === spalten[i].id);
  return mitReihenfolge(a, bereich, wieUrspruenglich ? null : neu);
}

/**
 * Wendet Namen, Reihenfolge und Ausblendungen auf die Spalten einer Tabelle an. Umbenannte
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
  const geordnet = ordne(benannt, a.reihenfolge[bereich]);
  const aus = new Set(a.ausgeblendet[bereich]);
  return { sichtbar: geordnet.filter((s) => !aus.has(s.id)), ausgeblendet: geordnet.filter((s) => aus.has(s.id)) };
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

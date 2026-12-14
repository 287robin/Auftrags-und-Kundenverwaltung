// Eigene Spaltennamen, entfernte (ausgeblendete) Spalten, Reihenfolge und Breite
// der Spalten, einstellbar per Rechtsklick auf die Überschrift und durch Ziehen. Es
// geht nur um die Ansicht; gespeichert wird daher wie bei den Kennzahl-Karten
// im Browser, also je Gerät. Nur die entfernten Spalten gelten zusätzlich auf
// allen Geräten: Sie stehen auch in der Datenbank und gehen über den
// Online-Abgleich (shared/entfernteSpalten.ts, siehe mitEntfernten).

import { istEigeneSpaltenId } from '../shared/eigeneSpalten.ts';
import type { EntfernteSpalten } from '../shared/entfernteSpalten.ts';
import { SPALTEN } from './spalten.ts';
import type { Spalte } from './spalten.ts';
import { ladeEintrag, speichereEintrag } from './speicher.ts';

/** Wie der Inhalt in den Zellen einer Spalte steht */
export type Ausrichtung = 'links' | 'mitte' | 'rechts';
const AUSRICHTUNGEN: readonly string[] = ['links', 'mitte', 'rechts'];

/** Die beiden Tabellen: Aufträge-Übersicht und Aufträge eines Kunden */
export type Tabellenbereich = 'auftraege' | 'kunde';

export interface SpaltenAnsicht {
  /** Eigene Namen je Spalten-id; sie gelten in beiden Tabellen. */
  namen: Record<string, string>;
  /** Ausgeblendete Spalten, je Tabelle getrennt */
  ausgeblendet: Record<Tabellenbereich, string[]>;
  /** Eigene Reihenfolge der Spalten je Tabelle; leer heißt ursprüngliche Reihenfolge. */
  reihenfolge: Record<Tabellenbereich, string[]>;
  /** Von Hand gezogene Breiten in Pixeln je Tabelle; fehlt eine, gilt die ursprüngliche. */
  breiten: Record<Tabellenbereich, Record<string, number>>;
  /** Eigene Ausrichtung je Spalte, in beiden Tabellen; sonst Zahlen rechts, Text links. */
  ausrichtung: Record<string, Ausrichtung>;
}

export const STANDARD_SPALTENANSICHT: SpaltenAnsicht = {
  namen: {},
  ausgeblendet: { auftraege: [], kunde: [] },
  reihenfolge: { auftraege: [], kunde: [] },
  breiten: { auftraege: {}, kunde: {} },
  ausrichtung: {},
};

export const MAX_SPALTENNAME = 40;
export const BREITE_MIN = 40;
export const BREITE_MAX = 800;

/** Ohne die Kundenspalte ließe sich in den freien Zeilen kein Kunde eintragen. */
export const IMMER_SICHTBAR = new Set(['kunde']);

/** Die Kundenspalte steht fest am linken Rand (beim Scrollen sichtbar) und bleibt vorn. */
export const IMMER_VORN = new Set(['kunde']);

const SPEICHER_NAME = 'spalten';
const BEREICHE: Tabellenbereich[] = ['auftraege', 'kunde'];
const URSPRUNG = new Map(SPALTEN.map((s) => [s.id, s.titel]));
/** Spalte der Excel-Tabelle oder selbst angelegte Spalte */
const bekannt = (id: string) => URSPRUNG.has(id) || istEigeneSpaltenId(id);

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
  const { namen, ausgeblendet, reihenfolge, breiten, ausrichtung } = roh as Record<string, unknown>;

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
  if (typeof breiten === 'object' && breiten !== null) {
    for (const bereich of BEREICHE) {
      const je: unknown = (breiten as Record<string, unknown>)[bereich];
      if (typeof je !== 'object' || je === null) continue;
      for (const [id, breite] of Object.entries(je)) {
        if (typeof breite === 'number') ergebnis = mitBreite(ergebnis, bereich, id, breite);
      }
    }
  }
  if (typeof ausrichtung === 'object' && ausrichtung !== null) {
    for (const [id, wert] of Object.entries(ausrichtung)) {
      if (typeof wert === 'string' && AUSRICHTUNGEN.includes(wert)) {
        ergebnis = mitAusrichtung(ergebnis, id, wert as Ausrichtung);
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
  if (!bekannt(id) || (!sichtbar && IMMER_SICHTBAR.has(id))) return a;
  const ohne = a.ausgeblendet[bereich].filter((x) => x !== id);
  return { ...a, ausgeblendet: { ...a.ausgeblendet, [bereich]: sichtbar ? ohne : [...ohne, id] } };
}

/**
 * Übernimmt die auf allen Geräten entfernten Spalten (aus der Datenbank).
 * Unbekannte ids und die Kundenspalte fallen weg; sind die entfernten Spalten
 * schon so, bleibt a unverändert.
 */
export function mitEntfernten(a: SpaltenAnsicht, entfernt: EntfernteSpalten): SpaltenAnsicht {
  let neu: SpaltenAnsicht = { ...a, ausgeblendet: { auftraege: [], kunde: [] } };
  for (const bereich of BEREICHE) {
    for (const id of entfernt[bereich]) neu = mitSichtbarkeit(neu, bereich, id, false);
  }
  return gleicheAusblendung(a.ausgeblendet, neu.ausgeblendet) ? a : neu;
}

/** Ob in beiden Tabellen dieselben Spalten entfernt sind (Reihenfolge egal) */
export function gleicheAusblendung(x: EntfernteSpalten, y: EntfernteSpalten): boolean {
  return BEREICHE.every((b) => x[b].length === y[b].length && x[b].every((id) => y[b].includes(id)));
}

/** Neue Breite einer Spalte in einer Tabelle; null stellt die ursprüngliche wieder her. */
export function mitBreite(a: SpaltenAnsicht, bereich: Tabellenbereich, id: string, breite: number | null): SpaltenAnsicht {
  if (!bekannt(id)) return a;
  const { [id]: _bisher, ...je } = a.breiten[bereich];
  if (breite != null && Number.isFinite(breite)) je[id] = Math.round(Math.min(BREITE_MAX, Math.max(BREITE_MIN, breite)));
  return { ...a, breiten: { ...a.breiten, [bereich]: je } };
}

/** Ausrichtung der Spalte; null stellt die übliche wieder her (Zahlen rechts, Text links). */
export function mitAusrichtung(a: SpaltenAnsicht, id: string, ausrichtung: Ausrichtung | null): SpaltenAnsicht {
  if (!bekannt(id)) return a;
  const { [id]: _bisher, ...je } = a.ausrichtung;
  if (ausrichtung) je[id] = ausrichtung;
  return { ...a, ausrichtung: je };
}

/** Die übliche Ausrichtung einer Spalte, wenn keine eigene eingestellt ist */
export const standardAusrichtung = (s: Pick<Spalte, 'art'>): Ausrichtung => (s.art === 'zahl' ? 'rechts' : 'links');

/** Neue Reihenfolge einer Tabelle; null stellt die ursprüngliche wieder her. */
export function mitReihenfolge(a: SpaltenAnsicht, bereich: Tabellenbereich, ids: string[] | null): SpaltenAnsicht {
  const liste = (ids ?? []).filter((id, i, alle) => bekannt(id) && !IMMER_VORN.has(id) && alle.indexOf(id) === i);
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
 * Wendet Namen, Breiten, Reihenfolge und Ausblendungen auf die Spalten einer
 * Tabelle an. Umbenannte Spalten behalten ihren ursprünglichen Titel in urTitel
 * und im Hinweis, verbreiterte ihre ursprüngliche Breite in urBreite.
 */
export function wendeAn(
  spalten: Spalte[],
  a: SpaltenAnsicht,
  bereich: Tabellenbereich,
): { sichtbar: Spalte[]; ausgeblendet: Spalte[] } {
  const benannt = spalten.map((s): Spalte => {
    let neu = s;
    const name = a.namen[s.id];
    if (name) {
      const hinweis = `ursprünglich „${s.titel}“${s.hinweis ? ` – ${s.hinweis}` : ''}`;
      neu = { ...neu, titel: name, urTitel: s.titel, hinweis };
    }
    const breite = a.breiten[bereich][s.id];
    if (breite != null && breite !== s.breite) neu = { ...neu, breite, urBreite: s.breite };
    const ausrichtung = a.ausrichtung[s.id];
    if (ausrichtung && ausrichtung !== standardAusrichtung(s)) neu = { ...neu, ausrichtung };
    return neu;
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

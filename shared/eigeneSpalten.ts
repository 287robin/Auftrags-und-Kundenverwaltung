// Eigene Spalten: Spalten, die man zusätzlich zu denen der Excel-Tabelle in der
// Auftragstabelle anlegt – für Text, Zahlen oder ein Datum. Die Spalten gelten
// für alle; ihre Werte stehen in jedem Auftrag unter der id der Spalte.

export type EigeneSpaltenArt = 'text' | 'zahl' | 'datum';

export interface EigeneSpalte {
  /** "eigen-…"; wird nie wiederverwendet, auch nicht nach dem Löschen. */
  id: string;
  titel: string;
  art: EigeneSpaltenArt;
}

/** Werte der eigenen Spalten in einem Auftrag. Leere Zellen fehlen; "" beim Ändern leert eine Zelle. */
export type EigeneWerte = Record<string, string | number>;

export const EIGENE_SPALTEN_ARTEN: { wert: EigeneSpaltenArt; titel: string }[] = [
  { wert: 'text', titel: 'Text' },
  { wert: 'zahl', titel: 'Zahl' },
  { wert: 'datum', titel: 'Datum' },
];

export const MAX_EIGENE_SPALTEN = 30;
export const MAX_EIGENER_TITEL = 40;
const MAX_TEXT = 2000;
const ID = /^eigen-[0-9a-z]{1,16}$/;
const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

export const istEigeneSpaltenId = (id: string): boolean => ID.test(id);

/**
 * Neue, noch nicht vergebene id aus Uhrzeit und Zufall: Gelöschte ids kommen
 * nicht wieder, und zwei Geräte, die gleichzeitig eine Spalte anlegen,
 * vergeben nicht dieselbe.
 */
export function neueEigeneSpaltenId(vorhanden: readonly EigeneSpalte[], jetzt = Date.now()): string {
  for (;;) {
    const zufall = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => (b % 36).toString(36)).join('');
    const id = `eigen-${jetzt.toString(36)}${zufall}`;
    if (!vorhanden.some((s) => s.id === id)) return id;
  }
}

export function pruefeEigenenTitel(titel: unknown): string {
  const t = String(titel ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, MAX_EIGENER_TITEL)
    .trim();
  if (!t) throw new Error('Bitte einen Namen für die Spalte eingeben.');
  return t;
}

export function pruefeEigeneArt(art: unknown): EigeneSpaltenArt {
  if (art === 'text' || art === 'zahl' || art === 'datum') return art;
  throw new Error('Bitte wählen, ob die Spalte Text, Zahlen oder ein Datum enthält.');
}

/** Prüft die gespeicherte Liste der eigenen Spalten. Wirft bei Unbrauchbarem. */
export function pruefeEigeneSpalten(wert: unknown): EigeneSpalte[] {
  if (!Array.isArray(wert)) throw new Error('Die eigenen Spalten sind keine Liste.');
  if (wert.length > MAX_EIGENE_SPALTEN) throw new Error(`Höchstens ${MAX_EIGENE_SPALTEN} eigene Spalten sind möglich.`);
  const ids = new Set<string>();
  return wert.map((eintrag) => {
    const e = (eintrag ?? {}) as Record<string, unknown>;
    const id = String(e.id ?? '');
    if (!istEigeneSpaltenId(id) || ids.has(id)) throw new Error(`Ungültige oder doppelte Spalte „${id}“.`);
    ids.add(id);
    return { id, titel: pruefeEigenenTitel(e.titel), art: pruefeEigeneArt(e.art) };
  });
}

/**
 * Prüft die Werte eines Auftrags gegen die eigenen Spalten. Werte unbekannter
 * Spalten und leere Zellen fallen weg; was keine Zahl oder kein Datum ist, wird
 * mit einer verständlichen Meldung abgelehnt.
 */
export function pruefeEigeneWerte(spalten: readonly EigeneSpalte[], wert: unknown): EigeneWerte {
  const roh = typeof wert === 'object' && wert !== null && !Array.isArray(wert) ? (wert as Record<string, unknown>) : {};
  const ergebnis: EigeneWerte = {};
  for (const s of spalten) {
    const v = roh[s.id];
    if (v == null || v === '') continue;
    if (s.art === 'text') {
      const t = String(v).trim().slice(0, MAX_TEXT);
      if (t) ergebnis[s.id] = t;
    } else if (s.art === 'zahl') {
      const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
      if (!Number.isFinite(n)) throw new Error(`${s.titel}: „${String(v)}“ ist keine Zahl.`);
      ergebnis[s.id] = n;
    } else {
      const d = String(v);
      if (!ISO_DATUM.test(d) || Number.isNaN(Date.parse(d))) throw new Error(`${s.titel}: Datum „${d}“ ist ungültig.`);
      ergebnis[s.id] = d;
    }
  }
  return ergebnis;
}

/** Werte aus der Datenbank; Beschädigtes gilt als leer. */
export function leseEigeneWerte(text: unknown): EigeneWerte {
  try {
    const v: unknown = JSON.parse(String(text ?? '{}'));
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as EigeneWerte) : {};
  } catch {
    return {};
  }
}

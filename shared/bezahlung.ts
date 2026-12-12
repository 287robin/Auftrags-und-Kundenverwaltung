// Stufen der Spalte "bez." (Bezahlung). Im Auftrag gespeichert wird wie in der
// Excel-Tabelle nur das Kürzel; Text, Farbe und ob die Stufe als bezahlt zählt,
// sind einstellbar und liegen in der Datenbank.

export interface Bezahlstufe {
  /** Wird im Auftrag gespeichert, z. B. "0b" oder "x" */
  kuerzel: string;
  /** Bezeichnung im Auftragsdialog, z. B. "offen – bekommen" */
  titel: string;
  /** Kurzer Text der Markierung in der Tabelle */
  kurz: string;
  /** Hintergrundfarbe der Markierung als #rrggbb */
  farbe: string;
  /** Zählt als bezahlt; alle anderen Stufen gelten bei Summen und Filter als offen. */
  bezahlt: boolean;
}

/** Stufe beim Speichern: dazu das Kürzel, unter dem sie bisher gespeichert war (null bei neuen Stufen). */
export interface StufeMitVorher extends Bezahlstufe {
  vorher: string | null;
}

export const WEISS = '#ffffff';
/** Grün der Markierung in der Excel-Tabelle */
export const EXCEL_GRUEN = '#92d050';
export const ROT = '#f8696b';

/**
 * Ausgangsstand, solange nichts geändert wurde. Die Buchstaben stehen für
 * offen (0), bekommen (b), geliefert (g) und bezahlt (b). Wie in Excel zählt nur
 * "x" (abgeschlossen) als bezahlt.
 */
export const STANDARD_BEZAHLSTUFEN: Bezahlstufe[] = [
  { kuerzel: '0', titel: 'offen', kurz: 'offen', farbe: ROT, bezahlt: false },
  { kuerzel: '0b', titel: 'offen – bekommen', kurz: 'bekommen', farbe: EXCEL_GRUEN, bezahlt: false },
  { kuerzel: '0bg', titel: 'offen – bekommen und geliefert', kurz: 'bek. + gel.', farbe: WEISS, bezahlt: false },
  { kuerzel: 'x', titel: 'abgeschlossen', kurz: 'x', farbe: WEISS, bezahlt: true },
  { kuerzel: '0bb', titel: 'offen - bekommen und bezahlt', kurz: 'bek. + bez.', farbe: WEISS, bezahlt: false },
];

/**
 * Kürzel der Excel-Tabelle und ihre Stufe im Programm: In Excel hieß "0b" offen,
 * "0bg" bekommen und "0bgb" bekommen und bezahlt; "x" bedeutet dasselbe wie
 * hier. "Bekommen und geliefert" gab es in Excel nicht; nach demselben Muster
 * heißt es dort "0bgg".
 */
const AUS_EXCEL: Record<string, string> = { '0b': '0', '0bg': '0b', '0bgb': '0bb', '0bgg': '0bg' };
const IN_EXCEL: Record<string, string> = Object.fromEntries(Object.entries(AUS_EXCEL).map(([e, p]) => [p, e]));

/** Übersetzt einen Eintrag der Excel-Spalte "bez."; andere Einträge bleiben, wie sie sind. */
export function kuerzelAusExcel(bez: string): string {
  return AUS_EXCEL[kuerzelSchluessel(bez)] ?? bez;
}

/** Umkehrung von kuerzelAusExcel: das Kürzel, unter dem die Stufe in der Excel-Tabelle steht */
export function kuerzelFuerExcel(bez: string): string {
  return IN_EXCEL[kuerzelSchluessel(bez)] ?? bez;
}

export const MAX_STUFEN = 12;
const MAX_KUERZEL = 10;

/** Vergleichsschlüssel: Groß- und Kleinschreibung sowie Leerzeichen spielen keine Rolle. */
export function kuerzelSchluessel(bez: string): string {
  return bez.replace(/\s+/g, '').toLowerCase();
}

export function findeStufe(stufen: Bezahlstufe[], bez: string): Bezahlstufe | null {
  const schluessel = kuerzelSchluessel(bez);
  return schluessel ? (stufen.find((s) => kuerzelSchluessel(s.kuerzel) === schluessel) ?? null) : null;
}

/** Unbekannte oder leere Einträge gelten wie in Excel als offen. */
export function istBezahlt(stufen: Bezahlstufe[], bez: string): boolean {
  return findeStufe(stufen, bez)?.bezahlt ?? false;
}

/** Gut lesbare Schriftfarbe (dunkel oder weiß) für eine Hintergrundfarbe. */
export function schriftAuf(farbe: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(farbe.slice(i, i + 2), 16) / 255);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const helligkeit = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  // Schwelle, ab der dunkle Schrift mehr Kontrast hat als weiße
  return helligkeit > 0.179 ? '#1d1d1b' : '#ffffff';
}

/**
 * Prüft eine Liste von Stufen (vom Einstellungsdialog oder aus der Datenbank)
 * und gibt sie bereinigt zurück. Wirft einen Fehler mit verständlicher Meldung.
 */
export function pruefeBezahlstufen(wert: unknown): Bezahlstufe[] {
  if (!Array.isArray(wert) || wert.length === 0) throw new Error('Es muss mindestens eine Stufe geben.');
  if (wert.length > MAX_STUFEN) throw new Error(`Höchstens ${MAX_STUFEN} Stufen sind möglich.`);
  const gesehen = new Set<string>();
  return wert.map((eintrag, i) => {
    const e = (eintrag ?? {}) as Partial<Record<keyof Bezahlstufe, unknown>>;
    const nr = `Stufe ${i + 1}`;
    const kuerzel = String(e.kuerzel ?? '').trim();
    const titel = String(e.titel ?? '').trim().replace(/\s+/g, ' ');
    const kurz = String(e.kurz ?? '').trim().replace(/\s+/g, ' ') || titel;
    const farbe = String(e.farbe ?? WEISS).toLowerCase();
    if (!kuerzel) throw new Error(`${nr}: Bitte ein Kürzel eintragen.`);
    if (kuerzel.length > MAX_KUERZEL) throw new Error(`${nr}: Das Kürzel darf höchstens ${MAX_KUERZEL} Zeichen haben.`);
    const schluessel = kuerzelSchluessel(kuerzel);
    if (gesehen.has(schluessel)) throw new Error(`Das Kürzel „${kuerzel}“ ist doppelt vergeben.`);
    gesehen.add(schluessel);
    if (!titel) throw new Error(`${nr} („${kuerzel}“): Bitte eine Bezeichnung eintragen.`);
    if (!/^#[0-9a-f]{6}$/.test(farbe)) throw new Error(`${nr} („${kuerzel}“): Ungültige Farbe.`);
    return { kuerzel, titel: titel.slice(0, 60), kurz: kurz.slice(0, 20), farbe, bezahlt: e.bezahlt === true };
  });
}

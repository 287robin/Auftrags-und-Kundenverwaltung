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

// In der Excel-Spalte "bez." stehen dieselben Kürzel wie im Programm: "0b"
// bekommen (grün markiert), "0bg" bekommen und geliefert, "x" abgeschlossen.
//
// Die Versionen 1.0.8 bis 1.0.14 nahmen fälschlich an, "0b" heiße in Excel
// offen, und schrieben beim Speichern nach Vorlage verschobene Kürzel. Solche
// Dateien lassen sich weiter richtig einlesen (siehe server/excel.ts).

/** Kürzel, die die Versionen 1.0.8 bis 1.0.14 für eine Stufe in die Excel-Datei geschrieben haben */
const FRUEHER_IN_EXCEL: Record<string, string> = { '0': '0b', '0b': '0bg', '0bg': '0bgg', '0bb': '0bgb' };
/**
 * Rückweg nur für die Kürzel, die es allein in solchen Dateien gab ("0bgg",
 * "0bgb"). "0b" und "0bg" sind auch Kürzel des Programms: Wer sie in Excel
 * eingetippt hat, meint die Stufe dieses Namens.
 */
const FRUEHER_AUS_EXCEL: Record<string, string> = Object.fromEntries(
  Object.entries(FRUEHER_IN_EXCEL)
    .filter(([, excel]) => !(excel in FRUEHER_IN_EXCEL))
    .map(([programm, excel]) => [excel, programm]),
);

/** Was die Versionen 1.0.8 bis 1.0.14 für dieses Kürzel in "bez." geschrieben haben */
export function frueheresExcelKuerzel(bez: string): string {
  return FRUEHER_IN_EXCEL[kuerzelSchluessel(bez)] ?? bez;
}

/** Eintrag aus einer Datei dieser Versionen, der nicht mehr vom Programm stammt; andere bleiben, wie sie sind. */
export function kuerzelAusFruehererExcel(bez: string): string {
  return FRUEHER_AUS_EXCEL[kuerzelSchluessel(bez)] ?? bez;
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

/**
 * Stufen zur Auswahl beim Eintragen in "bez.": bei leerem Feld alle, sonst
 * die, deren Kürzel so beginnt oder deren Bezeichnung das Getippte enthält.
 */
export function passendeStufen(stufen: Bezahlstufe[], eingabe: string): Bezahlstufe[] {
  const schluessel = kuerzelSchluessel(eingabe);
  if (!schluessel) return stufen;
  const wort = eingabe.trim().replace(/\s+/g, ' ').toLowerCase();
  return stufen.filter(
    (s) =>
      kuerzelSchluessel(s.kuerzel).startsWith(schluessel) ||
      s.titel.toLowerCase().includes(wort) ||
      s.kurz.toLowerCase().includes(wort),
  );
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

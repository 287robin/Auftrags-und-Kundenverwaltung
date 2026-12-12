// Rechenregeln der Excel-Tabelle (Formeln der Spalten G, J, K, M, N, O und das
// Makro, das Netto- und Bruttopreis gegenseitig nachzieht).
//
//   E Netto EK                eingegeben
//   G inkl.EK                 =WENN(ODER(E="";F="");"";E*F)       F = 1,2 (ausgeblendet)
//   H VK stk.netto Kunde      eingegeben oder vom Makro aus J
//   J VK Stk.Kunde inkl       =WENN(H="";"";RUNDEN(H*1,2;2)) bzw. vom Makro aus H
//   K VK gesammt Kunde inkl.  =WENN(ODER(C="";J="");"";C*J), kann überschrieben werden
//   M inkl EK gesammt         =WENN(ODER(C="";E="");"";C*E)
//   N inkl.VK gesammt         =WENN(ODER(C="";H="");"";C*H)
//   O DB                      =WENNFEHLER(WENN(ODER(M="";N="");"";ABS(M-N));"")
//
// G, M, N und O werden wie in Excel nicht gerundet, nur mit zwei Stellen angezeigt.

import type { Auftrag } from './types.ts';

/** 20 % Umsatzsteuer – in Excel der feste Faktor 1,2 in den Spalten F und I. */
export const UST_FAKTOR = 1.2;

/**
 * Rundet wie die VBA-Funktion Round(wert, 2) im Makro: Der Wert wird mit 100
 * malgenommen, ein Rest von genau 0,5 geht zur geraden Zahl ("Banker's
 * Rounding"), alles andere wie üblich. Beispiel: 0,03 / 1,2 = 0,025 ergibt 0,02.
 */
export function runde2(wert: number): number {
  const skaliert = wert * 100;
  const ganz = skaliert < 0 ? Math.ceil(skaliert) : Math.floor(skaliert);
  const rest = skaliert - ganz;
  let ergebnis: number;
  if (rest > 0.5) ergebnis = ganz + 1;
  else if (rest === 0.5) ergebnis = ganz + (ganz % 2);
  else if (rest >= 0) ergebnis = ganz;
  else if (rest === -0.5) ergebnis = ganz - (ganz % 2);
  else if (rest > -0.5) ergebnis = ganz;
  else ergebnis = ganz - 1;
  return ergebnis / 100 + 0; // + 0 macht aus -0 eine 0
}

/** Makro, Spalte H geändert: J = Round(H * 1,2; 2) */
export function bruttoAusNetto(netto: number | null): number | null {
  return netto == null ? null : runde2(netto * UST_FAKTOR);
}

/** Makro, Spalte J geändert: H = Round(J / 1,2; 2) */
export function nettoAusBrutto(brutto: number | null): number | null {
  return brutto == null ? null : runde2(brutto / UST_FAKTOR);
}

type Preisfelder = Pick<Auftrag, 'stk' | 'ekNetto' | 'vkNetto' | 'vkBrutto' | 'vkGesamtManuell'>;

export interface Berechnet {
  /** G "inkl.EK" = E * 1,2 */
  inklEk: number | null;
  /** K "VK gesammt Kunde inkl." = C * J (oder der von Hand eingetragene Wert) */
  vkGesamt: number | null;
  /** M "inkl EK gesammt" = C * E */
  ekGesamt: number | null;
  /** N "inkl.VK gesammt" = C * H */
  vkGesamtNetto: number | null;
  /** O "DB" = |M - N| */
  db: number | null;
}

function mal(a: number | null, b: number | null): number | null {
  return a == null || b == null ? null : a * b;
}

export function berechne(a: Preisfelder): Berechnet {
  const ekGesamt = mal(a.stk, a.ekNetto);
  const vkGesamtNetto = mal(a.stk, a.vkNetto);
  return {
    inklEk: mal(a.ekNetto, UST_FAKTOR),
    vkGesamt: a.vkGesamtManuell ?? mal(a.stk, a.vkBrutto),
    ekGesamt,
    vkGesamtNetto,
    db: ekGesamt == null || vkGesamtNetto == null ? null : Math.abs(ekGesamt - vkGesamtNetto),
  };
}

/**
 * Makro "Worksheet_Change": Ändert man den Nettopreis (H), wird der
 * Bruttopreis (J) neu gesetzt – und umgekehrt. Ein geleertes Feld leert das andere.
 */
export function verknuepfePreise(
  geaendert: 'vkNetto' | 'vkBrutto',
  wert: number | null,
): { vkNetto: number | null; vkBrutto: number | null } {
  return geaendert === 'vkNetto'
    ? { vkNetto: wert, vkBrutto: bruttoAusNetto(wert) }
    : { vkNetto: nettoAusBrutto(wert), vkBrutto: wert };
}

/** Schlüssel, über den Kunden mit gleichem Namen erkannt werden. */
export function namensSchluessel(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');
}

/** "x" bedeutet bezahlt; alles andere (z. B. "0b") gilt als offen. */
export function istBezahlt(bez: string): boolean {
  return bez.trim().toLowerCase() === 'x';
}

export type Bezahlstatus = 'offen' | 'bekommen' | 'bekommenBezahlt' | 'bezahlt';

/**
 * Stufen der Spalte "bez.". Gespeichert wird weiter das Kürzel, wie bisher in
 * Excel: "0b" offen, "x" bezahlt. "0bg" kam in der Tabelle schon vor.
 * Alle Stufen außer "x" zählen als offen.
 */
export const BEZAHLSTUFEN: { status: Bezahlstatus; kuerzel: string; titel: string; kurz: string }[] = [
  { status: 'offen', kuerzel: '0b', titel: 'offen', kurz: 'offen' },
  { status: 'bekommen', kuerzel: '0bg', titel: 'offen – bekommen', kurz: 'bekommen' },
  { status: 'bekommenBezahlt', kuerzel: '0bgb', titel: 'offen – bekommen und bezahlt', kurz: 'bek. + bez.' },
  { status: 'bezahlt', kuerzel: 'x', titel: 'bezahlt', kurz: 'bezahlt' },
];

/** Erkennt die Stufe am Kürzel, unabhängig von Groß- und Leerschreibung. Unbekannte Werte: null. */
export function bezahlstatus(bez: string): Bezahlstatus | null {
  const kuerzel = bez.replace(/\s+/g, '').toLowerCase();
  return BEZAHLSTUFEN.find((s) => s.kuerzel === kuerzel)?.status ?? null;
}

export function bezahlstufe(bez: string) {
  const status = bezahlstatus(bez);
  return status ? BEZAHLSTUFEN.find((s) => s.status === status)! : null;
}

/** Heutiges Datum als JJJJ-MM-TT in lokaler Zeit. */
export function heute(): string {
  const d = new Date();
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

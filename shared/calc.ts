// Rechenregeln der Excel-Tabelle (Formeln der Spalten G, J, K, M, N, O und das
// Makro, das Netto- und Bruttopreis gegenseitig nachzieht).

import type { Auftrag } from './types.ts';

/** 20 % Umsatzsteuer – in Excel der feste Faktor 1,2 in den Spalten F und I. */
export const UST_FAKTOR = 1.2;

export function runde2(wert: number): number {
  return Math.round((wert + Number.EPSILON) * 100) / 100;
}

/** Spalte J: =WENN(H="";"";RUNDEN(H*1,2;2)) */
export function bruttoAusNetto(netto: number | null): number | null {
  return netto == null ? null : runde2(netto * UST_FAKTOR);
}

/** Makro: wird der Bruttopreis eingegeben, ergibt sich der Nettopreis daraus. */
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

/** Heutiges Datum als JJJJ-MM-TT in lokaler Zeit. */
export function heute(): string {
  const d = new Date();
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

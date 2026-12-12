// Welche Kennzahl-Karten über den Tabellen erscheinen, einstellbar über das Zahnrad.
// Gespeichert werden die ausgeblendeten Karten: kommt später eine neue Karte dazu,
// ist sie ohne weiteres Zutun sichtbar.

import { ladeEintrag, speichereEintrag } from './speicher.ts';

export type Bereich = 'auftraege' | 'kunde';

export const KENNZAHLEN = {
  auftraege: [
    { id: 'anzahl', titel: 'Aufträge' },
    { id: 'vk', titel: 'VK gesamt inkl.' },
    { id: 'ek', titel: 'EK gesamt' },
    { id: 'db', titel: 'DB' },
    { id: 'offen', titel: 'Offen' },
  ],
  kunde: [
    { id: 'anzahl', titel: 'Aufträge' },
    { id: 'umsatz', titel: 'Umsatz inkl.' },
    { id: 'db', titel: 'DB' },
    { id: 'offen', titel: 'Offen' },
    { id: 'letzter', titel: 'Letzter Auftrag' },
  ],
} as const satisfies Record<Bereich, readonly { id: string; titel: string }[]>;

export const BEREICHE: { wert: Bereich; titel: string }[] = [
  { wert: 'auftraege', titel: 'Aufträge-Übersicht' },
  { wert: 'kunde', titel: 'Kundenansicht' },
];

export type KennzahlId<B extends Bereich> = (typeof KENNZAHLEN)[B][number]['id'];

export type Ausgeblendet = Record<Bereich, readonly string[]>;

export const ALLE_SICHTBAR: Ausgeblendet = { auftraege: [], kunde: [] };

const SPEICHER_NAME = 'kennzahlen';

/** Liest den gespeicherten Text. Unbekannte oder beschädigte Einträge werden ignoriert. */
export function leseAusgeblendet(text: string | null): Ausgeblendet {
  if (!text) return ALLE_SICHTBAR;
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    return ALLE_SICHTBAR;
  }
  if (typeof roh !== 'object' || roh === null) return ALLE_SICHTBAR;
  const ergebnis = { ...ALLE_SICHTBAR };
  for (const { wert } of BEREICHE) {
    const liste: unknown = (roh as Record<string, unknown>)[wert];
    if (!Array.isArray(liste)) continue;
    const bekannt = new Set<string>(KENNZAHLEN[wert].map((k) => k.id));
    ergebnis[wert] = [...new Set(liste.filter((id): id is string => typeof id === 'string' && bekannt.has(id)))];
  }
  return ergebnis;
}

/** Gibt eine neue Auswahl zurück, in der die Karte ein- oder ausgeblendet ist. */
export function mitSichtbarkeit(a: Ausgeblendet, bereich: Bereich, id: string, sichtbar: boolean): Ausgeblendet {
  const ohne = a[bereich].filter((x) => x !== id);
  return { ...a, [bereich]: sichtbar ? ohne : [...ohne, id] };
}

export function ladeAusgeblendet(): Ausgeblendet {
  try {
    return leseAusgeblendet(ladeEintrag(SPEICHER_NAME));
  } catch {
    return ALLE_SICHTBAR;
  }
}

export function speichereAusgeblendet(a: Ausgeblendet): void {
  try {
    speichereEintrag(SPEICHER_NAME, JSON.stringify(a));
  } catch {
    // Ohne Speicherzugriff gilt die Auswahl nur bis zum Neuladen.
  }
}

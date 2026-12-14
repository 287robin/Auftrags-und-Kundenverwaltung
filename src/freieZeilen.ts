// Freie Zeilen am Ende der Auftragstabelle: noch nicht angelegte Aufträge, in
// die man direkt etwas eintragen kann. Es stehen immer gleich viele da.

import type { AuftragEingabe } from '../shared/types.ts';

/** So viele freie Zeilen stehen immer unter den Aufträgen. */
export const FREIE_ZEILEN = 9;

/** Noch nicht angelegter Auftrag in einer freien Zeile */
export interface Entwurf {
  /** Negativ, damit er sich nie mit der Nummer eines Auftrags überschneidet */
  id: number;
  werte: Partial<AuftragEingabe>;
  kunde: string;
  speichert: boolean;
}

let naechsteEntwurfId = -1;
export const neuerEntwurf = (): Entwurf => ({ id: naechsteEntwurfId--, werte: {}, kunde: '', speichert: false });

/** Die freien Zeilen beim Öffnen der Tabelle */
export const ersteEntwuerfe = (): Entwurf[] => Array.from({ length: FREIE_ZEILEN }, neuerEntwurf);

/**
 * Aus der freien Zeile id ist ein Auftrag geworden; unten kommt eine neue
 * hinzu, damit immer gleich viele freie Zeilen da sind.
 */
export const nachAngelegt = (alle: readonly Entwurf[], id: number): Entwurf[] => [
  ...alle.filter((x) => x.id !== id),
  neuerEntwurf(),
];

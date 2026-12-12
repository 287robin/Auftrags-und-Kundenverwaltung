// Gemeinsame Datentypen für Server und Oberfläche.

import type { Bezahlstufe } from './bezahlung.ts';

export interface Kunde {
  id: number;
  name: string;
  telefon: string;
  notiz: string;
  erstelltAm: string;
}

/**
 * Eine Zeile der Auftragstabelle. Die Felder entsprechen den Spalten der
 * ursprünglichen Excel-Tabelle (Buchstabe jeweils im Kommentar).
 */
export interface Auftrag {
  id: number;
  kundeId: number; // A  "Privat"
  /** Reihenfolge wie in der Excel-Tabelle; neue Aufträge kommen ans Ende. */
  position: number;
  datum: string | null; // B  ISO-Datum JJJJ-MM-TT
  stk: number | null; // C
  artikel: string; // D
  artikelLink: string | null; // D  Hyperlink auf den Artikel
  ekNetto: number | null; // E
  vkNetto: number | null; // H
  vkBrutto: number | null; // J
  /** K, nur gesetzt wenn der Gesamtpreis von Hand überschrieben wurde. */
  vkGesamtManuell: number | null;
  bez: string; // L
  tel: string; // P
  bestellung: string; // Q
  tel2: string; // R
  lager: string; // S
  notiz: string; // T
}

/** Felder, die beim Anlegen oder Ändern eines Auftrags gesendet werden. */
export type AuftragEingabe = Omit<Auftrag, 'id' | 'position'>;

export interface KundeEingabe {
  name: string;
  telefon: string;
  notiz: string;
}

export interface Daten {
  kunden: Kunde[];
  auftraege: Auftrag[];
  /** Einstellbare Stufen der Spalte "bez." */
  bezahlstufen: Bezahlstufe[];
}

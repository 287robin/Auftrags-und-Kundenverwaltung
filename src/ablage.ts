// Ablage für kopierte Aufträge: Strg+C, der Knopf unter der Tabelle oder
// „Kopieren“ im Rechtsklick-Menü merken die ganzen Aufträge, Einfügen legt sie
// als neue Aufträge an. In die Zwischenablage von Windows kommt zusätzlich
// derselbe Text wie bisher (für Excel); an ihm erkennt die Tabelle beim
// Einfügen mit Strg+V, ob dort noch die kopierten Aufträge liegen.

import type { Auftrag, AuftragEingabe } from '../shared/types.ts';

interface Ablage {
  auftraege: readonly Auftrag[];
  /** Text, der dabei in die Zwischenablage kam */
  text: string;
}

const LEER: Ablage = { auftraege: [], text: '' };

let ablage: Ablage = LEER;
const beobachter = new Set<() => void>();

/** Merkt sich die Aufträge, so wie sie beim Kopieren waren. */
export function merkeKopie(auftraege: readonly Auftrag[], text: string): void {
  ablage = { auftraege: auftraege.map((a) => structuredClone(a)), text };
  for (const melde of beobachter) melde();
}

export function leereAblage(): void {
  ablage = LEER;
  for (const melde of beobachter) melde();
}

/** Für useSyncExternalStore */
export function beobachteAblage(melde: () => void): () => void {
  beobachter.add(melde);
  return () => beobachter.delete(melde);
}

export const ablageJetzt = (): readonly Auftrag[] => ablage.auftraege;

/** Windows macht aus Zeilenumbrüchen gern \r\n und hängt einen an; das zählt nicht als anderer Text. */
const normal = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '');

/** Liegt in der Zwischenablage noch der Text der kopierten Aufträge? */
export function passtZurAblage(text: string): boolean {
  return ablage.auftraege.length > 0 && normal(text) === normal(ablage.text);
}

/**
 * Daten für einen neuen Auftrag aus einer Kopie: alles wie im Original, nur
 * ohne Nummer und Platz in der Reihenfolge. Mit kundeId (Kundenansicht) gehört
 * er dem Kunden, in dessen Tabelle eingefügt wird.
 */
export function alsNeuerAuftrag(kopie: Auftrag, kundeId?: number): AuftragEingabe {
  const { id: _id, position: _position, ...werte } = structuredClone(kopie);
  return kundeId === undefined ? werte : { ...werte, kundeId };
}

let zellKopie = '';

/** Merkt sich den zuletzt aus einer einzelnen Zelle kopierten Wert. */
export function merkeZellKopie(text: string): void {
  zellKopie = text;
}

/**
 * Text der Zwischenablage zum Einfügen in eine Zelle. Darf die Seite die
 * Zwischenablage nicht lesen (etwa im Browser ohne Erlaubnis), gilt der
 * zuletzt aus einer Zelle kopierte Wert.
 */
export async function leseZwischenablage(): Promise<string> {
  try {
    return await navigator.clipboard.readText();
  } catch {
    return zellKopie;
  }
}

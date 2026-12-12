// Spalten der Auftragstabelle. Reihenfolge und Überschriften entsprechen der
// ursprünglichen Excel-Tabelle, damit sich niemand umgewöhnen muss.

import type { Bezahlstufe } from '../shared/bezahlung.ts';
import type { Berechnet } from '../shared/calc.ts';
import type { Auftrag, AuftragEingabe } from '../shared/types.ts';
import { anzahl, datumDe, dezimal, geld } from './format.ts';

/** Ein Auftrag mit Kundenname und allen berechneten Werten – eine Tabellenzeile. */
export interface Zeile {
  a: Auftrag;
  kunde: string;
  b: Berechnet;
  /** Bezahlstufe zum Eintrag in "bez."; null, wenn das Kürzel keiner Stufe entspricht. */
  stufe: Bezahlstufe | null;
}

/** Ein Auftrag ohne Eintragungen – Ausgangspunkt für freie Zeilen und neue Aufträge. */
export const LEERER_AUFTRAG: Omit<AuftragEingabe, 'kundeId'> = {
  datum: null,
  stk: null,
  artikel: '',
  artikelLink: null,
  ekNetto: null,
  vkNetto: null,
  vkBrutto: null,
  vkGesamtManuell: null,
  bez: '',
  tel: '',
  bestellung: '',
  tel2: '',
  lager: '',
  notiz: '',
};

export type SpaltenArt = 'text' | 'datum' | 'zahl';

/** Felder, die direkt in der Tabelle bearbeitet werden können. */
export type EditierbaresFeld =
  | 'datum'
  | 'stk'
  | 'artikel'
  | 'ekNetto'
  | 'vkNetto'
  | 'vkBrutto'
  | 'vkGesamtManuell'
  | 'bez'
  | 'tel'
  | 'bestellung'
  | 'tel2'
  | 'lager'
  | 'notiz';

export interface Spalte {
  id: string;
  /** Überschrift wie in Excel. */
  titel: string;
  /** Ausgeschriebene Erklärung für den Tooltip. */
  hinweis?: string;
  breite: number;
  art: SpaltenArt;
  /** Rohwert für Sortierung und Zahlenfilter. */
  wert: (z: Zeile) => string | number | null;
  /** Angezeigter Text. */
  text: (z: Zeile) => string;
  feld?: EditierbaresFeld;
  /** Ergebnis einer Formel – wird nicht eingegeben, sondern berechnet. */
  berechnet?: boolean;
  /** Ursprünglicher Titel, wenn die Spalte umbenannt wurde */
  urTitel?: string;
  hervorgehoben?: boolean;
}

/** Vorschlag beim Eintippen in eine Zelle; info steht daneben, z. B. die Bezeichnung einer Bezahlstufe. */
export interface Vorschlag {
  wert: string;
  info?: string;
}

/** Vorschläge beim Eintippen je Spalten-id, z. B. { bestellung: [{ wert: 'Lager' }, …] } */
export type Vorschlaege = Partial<Record<string, Vorschlag[]>>;

function textSpalte(id: EditierbaresFeld & keyof Auftrag, titel: string, breite: number, hinweis?: string): Spalte {
  return {
    id,
    titel,
    hinweis,
    breite,
    art: 'text',
    wert: (z) => z.a[id] as string,
    text: (z) => z.a[id] as string,
    feld: id,
  };
}

export const SPALTEN: Spalte[] = [
  { id: 'kunde', titel: 'Privat', hinweis: 'Kunde', breite: 220, art: 'text', wert: (z) => z.kunde, text: (z) => z.kunde },
  {
    id: 'datum',
    titel: 'Datum',
    breite: 104,
    art: 'datum',
    wert: (z) => z.a.datum,
    text: (z) => datumDe(z.a.datum),
    feld: 'datum',
  },
  {
    id: 'stk',
    titel: 'Stk.',
    hinweis: 'Stückzahl',
    breite: 62,
    art: 'zahl',
    wert: (z) => z.a.stk,
    text: (z) => anzahl(z.a.stk),
    feld: 'stk',
  },
  textSpalte('artikel', 'Artikel', 340),
  {
    id: 'ekNetto',
    titel: 'Netto EK',
    hinweis: 'Einkaufspreis pro Stück ohne USt',
    breite: 104,
    art: 'zahl',
    wert: (z) => z.a.ekNetto,
    text: (z) => geld(z.a.ekNetto),
    feld: 'ekNetto',
  },
  {
    id: 'inklEk',
    titel: 'inkl.EK',
    hinweis: 'Einkaufspreis pro Stück inkl. 20 % USt (Netto EK × 1,2)',
    breite: 104,
    art: 'zahl',
    wert: (z) => z.b.inklEk,
    text: (z) => geld(z.b.inklEk),
    berechnet: true,
  },
  {
    id: 'vkNetto',
    titel: 'VK stk.netto Kunde',
    hinweis: 'Verkaufspreis pro Stück ohne USt – ändert automatisch den Preis inkl.',
    breite: 150,
    art: 'zahl',
    wert: (z) => z.a.vkNetto,
    text: (z) => geld(z.a.vkNetto),
    feld: 'vkNetto',
  },
  {
    id: 'vkBrutto',
    titel: 'VK Stk.Kunde inkl',
    hinweis: 'Verkaufspreis pro Stück inkl. USt – ändert automatisch den Nettopreis',
    breite: 142,
    art: 'zahl',
    wert: (z) => z.a.vkBrutto,
    text: (z) => dezimal(z.a.vkBrutto),
    feld: 'vkBrutto',
  },
  {
    id: 'vkGesamt',
    titel: 'VK gesammt Kunde inkl.',
    hinweis: 'Stk. × VK inkl. – kann von Hand überschrieben werden',
    breite: 176,
    art: 'zahl',
    wert: (z) => z.b.vkGesamt,
    text: (z) => geld(z.b.vkGesamt),
    feld: 'vkGesamtManuell',
    hervorgehoben: true,
  },
  {
    ...textSpalte('bez', 'bez.', 112, 'Bezahlung – die Stufen lassen sich im Auftragsdialog einstellen'),
    // Kürzel und Bezeichnung, damit die Filterzeile sowohl "0b" als auch "bekommen" findet.
    text: (z) => (z.stufe ? `${z.stufe.kuerzel} ${z.stufe.titel}` : z.a.bez),
  },
  {
    id: 'ekGesamt',
    titel: 'inkl EK gesammt',
    hinweis: 'Stk. × Netto EK',
    breite: 128,
    art: 'zahl',
    wert: (z) => z.b.ekGesamt,
    text: (z) => geld(z.b.ekGesamt),
    berechnet: true,
  },
  {
    id: 'vkGesamtNetto',
    titel: 'inkl.VK gesammt',
    hinweis: 'Stk. × VK netto',
    breite: 128,
    art: 'zahl',
    wert: (z) => z.b.vkGesamtNetto,
    text: (z) => geld(z.b.vkGesamtNetto),
    berechnet: true,
  },
  {
    id: 'db',
    titel: 'DB',
    hinweis: 'Deckungsbeitrag: Unterschied zwischen EK gesamt und VK gesamt (netto)',
    breite: 104,
    art: 'zahl',
    wert: (z) => z.b.db,
    text: (z) => geld(z.b.db),
    berechnet: true,
  },
  textSpalte('tel', 'Tel.', 130),
  textSpalte('bestellung', 'Bestellung', 130, 'Wo bestellt wurde'),
  textSpalte('tel2', 'Tel:', 150),
  textSpalte('lager', 'Lager', 130),
  textSpalte('notiz', 'Notiz', 180),
];

/** Schmale Auswahl für die Auftragsliste in der Kundenansicht. */
export const KUNDEN_SPALTEN: Spalte[] = ['datum', 'stk', 'artikel', 'vkBrutto', 'vkGesamt', 'bez', 'bestellung', 'notiz']
  .map((id) => SPALTEN.find((s) => s.id === id)!)
  .map((s) => (s.id === 'artikel' ? { ...s, breite: 300 } : s));

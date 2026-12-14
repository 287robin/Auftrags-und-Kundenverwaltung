// Gemeinsame Datentypen für Server und Oberfläche.

import type { Bezahlstufe } from './bezahlung.ts';
import type { EigeneSpalte, EigeneWerte } from './eigeneSpalten.ts';
import type { EntfernteSpalten } from './entfernteSpalten.ts';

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
  /** Werte der eigenen Spalten, je id der Spalte */
  eigene: EigeneWerte;
}

/** Felder, die beim Anlegen oder Ändern eines Auftrags gesendet werden. */
export type AuftragEingabe = Omit<Auftrag, 'id' | 'position'>;

export interface KundeEingabe {
  name: string;
  telefon: string;
  notiz: string;
}

/** Warum die Excel-Datei beim Speichern nicht geschrieben wurde */
export interface ExcelHinweis {
  /** geoeffnet: z. B. in Excel offen und dadurch gesperrt; vorlage: mit der gewählten Vorlage nicht möglich */
  grund: 'geoeffnet' | 'vorlage';
  text: string;
}

/** Wo die Daten liegen und wie gespeichert wird */
export interface Speicherort {
  ordner: string;
  /** Vollständiger Pfad der Datenbank im Ordner */
  datenbank: string;
  /** Name der Excel-Kopie, die beim Speichern im Ordner entsteht */
  excelDatei: string;
  /** Gewählte Vorlage für die Excel-Kopie (Dateiname im Ordner), sonst null */
  excelVorlage: string | null;
  /** Ordner beim Start fest vorgegeben (Demo), im Programm nicht änderbar */
  fest: boolean;
  /** 0 = aus */
  autosaveMinuten: number;
  autosaveStufen: number[];
  /** ISO-Zeitpunkt des letzten Speicherns in diesem Programmlauf */
  zuletztGespeichert: string | null;
  /** Änderungen seit dem letzten Speichern (sie stehen trotzdem schon in der Datenbank) */
  ungespeichert: boolean;
  /** Beim letzten Speichern fehlte die Excel-Datei; null, wenn sie geschrieben wurde */
  excelHinweis: ExcelHinweis | null;
  /** Ordnerauswahl über das Fenster von Windows möglich */
  kannOrdnerWaehlen: boolean;
  /** Hinweis, z. B. wenn der gewählte Ordner beim Start fehlte */
  warnung: string | null;
}

export interface Speicherergebnis extends Speicherort {
  /** Pfad der geschriebenen Excel-Datei; null, wenn sie nicht geschrieben werden konnte */
  excel: string | null;
  /** Pfad der Sicherungskopie; null bei leerer Datenbank */
  sicherung: string | null;
  hinweis: string | null;
}

export interface Ordnerpruefung {
  ordner: string;
  /** Im Ordner liegt schon eine Datenbank */
  vorhanden: boolean;
  auftraege: number | null;
  /** Das ist der Ordner, mit dem gerade gearbeitet wird */
  aktuell: boolean;
}

export interface Importergebnis {
  auftraege: number;
  kunden: number;
  sicherung: string | null;
  /** Die Datei brachte eigene Bezahlstufen mit (vom Programm gespeichert) */
  bezahlstufen: boolean;
  hinweise: string[];
  hinweiseAnzahl: number;
  abweichungen: number;
}

/** Stand der Updates; nur das Programmfenster sucht und installiert sie. */
export interface Updatestand {
  zustand: 'bereit' | 'sucht' | 'aktuell' | 'verfuegbar' | 'laedt' | 'geladen' | 'fehler';
  /** Version, die zum Herunterladen bereitsteht */
  neueVersion: string | null;
  /** Was neu ist (Text zur Version) */
  notiz: string | null;
  /** Fortschritt beim Herunterladen, 0–100 */
  prozent: number | null;
  fehler: string | null;
  /** ISO-Zeitpunkt der letzten Suche */
  geprueft: string | null;
}

export interface Programminfo {
  /** Läuft als eigenes Programmfenster (sonst im Browser) */
  fenster: boolean;
  version: string;
  /** null: für diese Ausgabe sind keine Updates eingerichtet */
  update: Updatestand | null;
}

export interface Daten {
  kunden: Kunde[];
  auftraege: Auftrag[];
  /** Einstellbare Stufen der Spalte "bez." */
  bezahlstufen: Bezahlstufe[];
  /** Zusätzlich angelegte Spalten der Auftragstabelle */
  eigeneSpalten: EigeneSpalte[];
  /** Auf allen Geräten entfernte Spalten; null, solange noch kein Gerät sie gespeichert hat */
  entfernteSpalten: EntfernteSpalten | null;
}

/** Wunsch-Chat (server/wunsch.ts) */
export interface WunschStatus {
  /** Chat ist eingerichtet (oder Demo) */
  verfuegbar: boolean;
  /** Spracheingabe über das Diktat von Windows möglich */
  diktat: boolean;
  demo: boolean;
}

export interface WunschEintrag {
  rolle: 'kunde' | 'ki';
  text: string;
}

export interface WunschAntwort {
  antwort: string;
  /** Der Wunsch ist eingereicht, der Chat damit abgeschlossen */
  eingereicht: boolean;
}

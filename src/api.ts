// Zugriff auf den lokalen Server.

import { STANDARD_BEZAHLSTUFEN } from '../shared/bezahlung.ts';
import type { Bezahlstufe, StufeMitVorher } from '../shared/bezahlung.ts';
import type { EigeneSpalte, EigeneSpaltenArt } from '../shared/eigeneSpalten.ts';
import type {
  Auftrag,
  AuftragEingabe,
  Daten,
  Importergebnis,
  Kunde,
  KundeEingabe,
  Ordnerpruefung,
  Programminfo,
  Speicherergebnis,
  Speicherort,
} from '../shared/types.ts';

/** Ereignis am window, sobald eine Änderung an den Daten gespeichert wurde */
export const GEAENDERT = 'auftragsverwaltung:geaendert';

/** Laufende Änderungen; Speichern wartet, bis sie durch sind. */
const offen = new Set<Promise<unknown>>();

interface Optionen {
  /** Ändert Kunden, Aufträge oder Einstellungen (zählt für "ungespeichert") */
  aendert?: boolean;
  kopf?: Record<string, string>;
  /** Unverändert senden statt als JSON, z. B. eine Datei */
  roh?: Blob;
}

async function anfrage<T>(pfad: string, methode = 'GET', inhalt?: unknown, optionen: Optionen = {}): Promise<T> {
  const ablauf = (async () => {
    let antwort: Response;
    try {
      antwort = await fetch(`/api/${pfad}`, {
        method: methode,
        headers: {
          ...(inhalt === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...optionen.kopf,
        },
        body: optionen.roh ?? (inhalt === undefined ? undefined : JSON.stringify(inhalt)),
      });
    } catch {
      throw new Error('Keine Verbindung zum Programm. Läuft das Programmfenster noch?');
    }
    const daten: unknown = await antwort.json().catch(() => null);
    if (!antwort.ok) {
      const meldung = (daten as { fehler?: string } | null)?.fehler;
      throw new Error(meldung ?? `Fehler ${antwort.status}`);
    }
    if (optionen.aendert) window.dispatchEvent(new Event(GEAENDERT));
    return daten as T;
  })();
  if (optionen.aendert) {
    offen.add(ablauf);
    void ablauf.catch(() => null).finally(() => offen.delete(ablauf));
  }
  return ablauf;
}

const aendernd: Optionen = { aendert: true };
/** Für Anfragen, die am Rechner etwas auslösen (Fenster öffnen, Datei einlesen) */
const vomProgramm = { 'x-auftragsverwaltung': '1' };

export const api = {
  daten: async (): Promise<Daten> => {
    const daten = await anfrage<Daten>('daten');
    // Ein Serverfenster, das noch aus einer älteren Version läuft, kennt keine
    // Bezahlstufen und keine eigenen Spalten.
    return {
      ...daten,
      auftraege: daten.auftraege.map((a) => (a.eigene ? a : { ...a, eigene: {} })),
      bezahlstufen: daten.bezahlstufen ?? STANDARD_BEZAHLSTUFEN,
      eigeneSpalten: daten.eigeneSpalten ?? [],
    };
  },
  kundeAnlegen: (k: KundeEingabe) => anfrage<Kunde>('kunden', 'POST', k, aendernd),
  kundeAendern: (id: number, k: KundeEingabe) => anfrage<Kunde>(`kunden/${id}`, 'PUT', k, aendernd),
  /** auftraege: Zahl der mitgelöschten Aufträge */
  kundeLoeschen: (id: number) => anfrage<{ auftraege: number }>(`kunden/${id}`, 'DELETE', undefined, aendernd),
  auftragAnlegen: (a: AuftragEingabe) => anfrage<Auftrag>('auftraege', 'POST', a, aendernd),
  auftragAendern: (id: number, a: AuftragEingabe) => anfrage<Auftrag>(`auftraege/${id}`, 'PUT', a, aendernd),
  auftragLoeschen: (id: number) => anfrage<{ ok: true }>(`auftraege/${id}`, 'DELETE', undefined, aendernd),
  /** Löscht mehrere Aufträge auf einmal; das lässt sich mit auftraegeWiederherstellen zurücknehmen. */
  auftraegeLoeschen: (ids: number[]) => anfrage<{ anzahl: number }>('auftraege/loeschen', 'POST', { ids }, aendernd),
  auftraegeWiederherstellen: () =>
    anfrage<{ auftraege: Auftrag[] }>('auftraege/wiederherstellen', 'POST', undefined, aendernd),
  /** umbenannt: Zahl der Aufträge, die wegen eines geänderten Kürzels angepasst wurden */
  spalteAnlegen: (titel: string, art: EigeneSpaltenArt) =>
    anfrage<{ spalte: EigeneSpalte; eigeneSpalten: EigeneSpalte[] }>('spalten', 'POST', { titel, art }, aendernd),
  spalteUmbenennen: (id: string, titel: string) =>
    anfrage<{ eigeneSpalten: EigeneSpalte[] }>(`spalten/${encodeURIComponent(id)}`, 'PUT', { titel }, aendernd),
  spalteLoeschen: (id: string) =>
    anfrage<{ eigeneSpalten: EigeneSpalte[]; geleert: number }>(
      `spalten/${encodeURIComponent(id)}`,
      'DELETE',
      undefined,
      aendernd,
    ),
  bezahlstufenSpeichern: (stufen: StufeMitVorher[]) =>
    anfrage<{ stufen: Bezahlstufe[]; umbenannt: number }>('bezahlstufen', 'PUT', { stufen }, aendernd),

  /** Name des Betriebs und ob er ein eigenes Logo hat (sonst gilt das Demo-Logo) */
  marke: () => anfrage<{ name: string; logo: boolean }>('marke'),
  /** Version und Stand der Updates (Updates gibt es nur im Programmfenster) */
  programm: () => anfrage<Programminfo>('programm'),
  update: (schritt: 'suchen' | 'laden' | 'installieren') =>
    anfrage<Programminfo>(`programm/update/${schritt}`, 'POST', undefined, { kopf: vomProgramm }),
  speicherort: () => anfrage<Speicherort>('speicherort'),
  /** Wartet auf laufende Änderungen und schreibt dann Sicherung und Excel-Datei. */
  speichern: async () => {
    await Promise.allSettled([...offen]);
    return anfrage<Speicherergebnis>('speichern', 'POST');
  },
  /** Auswahlfenster von Windows; null, wenn abgebrochen */
  ordnerAuswaehlen: () => anfrage<{ ordner: string | null }>('speicherort/dialog', 'POST', undefined, { kopf: vomProgramm }),
  ordnerPruefen: (ordner: string) => anfrage<Ordnerpruefung>('speicherort/pruefen', 'POST', { ordner }),
  ordnerWechseln: (ordner: string) => anfrage<Speicherort>('speicherort', 'PUT', { ordner }),
  ordnerAnzeigen: () => anfrage<{ ok: true }>('speicherort/explorer', 'POST', undefined, { kopf: vomProgramm }),
  autosave: (minuten: number) => anfrage<Speicherort>('autosave', 'PUT', { minuten }),
  /** Ersetzt alle Kunden und Aufträge durch den Inhalt der Excel-Datei. */
  importieren: (datei: File, ersetzen: boolean) =>
    anfrage<Importergebnis>('import', 'POST', undefined, {
      aendert: true,
      roh: datei,
      kopf: { ...vomProgramm, 'Content-Type': 'application/octet-stream', ...(ersetzen ? { 'x-ersetzen': '1' } : {}) },
    }),
};

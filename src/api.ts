// Zugriff auf den lokalen Server.

import { STANDARD_BEZAHLSTUFEN } from '../shared/bezahlung.ts';
import type { Bezahlstufe, StufeMitVorher } from '../shared/bezahlung.ts';
import type { Auftrag, AuftragEingabe, Daten, Kunde, KundeEingabe } from '../shared/types.ts';

async function anfrage<T>(pfad: string, methode = 'GET', inhalt?: unknown): Promise<T> {
  let antwort: Response;
  try {
    antwort = await fetch(`/api/${pfad}`, {
      method: methode,
      headers: inhalt === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: inhalt === undefined ? undefined : JSON.stringify(inhalt),
    });
  } catch {
    throw new Error('Keine Verbindung zum Programm. Läuft das Serverfenster noch?');
  }
  const daten: unknown = await antwort.json().catch(() => null);
  if (!antwort.ok) {
    const meldung = (daten as { fehler?: string } | null)?.fehler;
    throw new Error(meldung ?? `Fehler ${antwort.status}`);
  }
  return daten as T;
}

export const api = {
  daten: async (): Promise<Daten> => {
    const daten = await anfrage<Daten>('daten');
    // Ein Serverfenster, das noch aus einer älteren Version läuft, kennt keine Bezahlstufen.
    return { ...daten, bezahlstufen: daten.bezahlstufen ?? STANDARD_BEZAHLSTUFEN };
  },
  kundeAnlegen: (k: KundeEingabe) => anfrage<Kunde>('kunden', 'POST', k),
  kundeAendern: (id: number, k: KundeEingabe) => anfrage<Kunde>(`kunden/${id}`, 'PUT', k),
  /** auftraege: Zahl der mitgelöschten Aufträge */
  kundeLoeschen: (id: number) => anfrage<{ auftraege: number }>(`kunden/${id}`, 'DELETE'),
  auftragAnlegen: (a: AuftragEingabe) => anfrage<Auftrag>('auftraege', 'POST', a),
  auftragAendern: (id: number, a: AuftragEingabe) => anfrage<Auftrag>(`auftraege/${id}`, 'PUT', a),
  auftragLoeschen: (id: number) => anfrage<{ ok: true }>(`auftraege/${id}`, 'DELETE'),
  /** umbenannt: Zahl der Aufträge, die wegen eines geänderten Kürzels angepasst wurden */
  bezahlstufenSpeichern: (stufen: StufeMitVorher[]) =>
    anfrage<{ stufen: Bezahlstufe[]; umbenannt: number }>('bezahlstufen', 'PUT', { stufen }),
};

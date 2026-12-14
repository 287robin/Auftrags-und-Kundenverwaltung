// Entfernte (ausgeblendete) Spalten der beiden Tabellen. Sie gelten auf allen
// Geräten und gehen daher wie Bezahlstufen und eigene Spalten über den
// Online-Abgleich. Ausrichtung, Breite, Reihenfolge und eigene Spaltennamen
// bleiben dagegen je Gerät (src/spaltenAnsicht.ts).

/** Spalten-ids je Tabelle: Aufträge-Übersicht und Aufträge eines Kunden */
export interface EntfernteSpalten {
  auftraege: string[];
  kunde: string[];
}

export const ENTFERNT_BEREICHE = ['auftraege', 'kunde'] as const;

export const KEINE_ENTFERNTEN_SPALTEN: EntfernteSpalten = { auftraege: [], kunde: [] };

const MAX_JE_TABELLE = 200;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Prüft die gespeicherten entfernten Spalten. Wirft bei Unbrauchbarem. */
export function pruefeEntfernteSpalten(wert: unknown): EntfernteSpalten {
  if (typeof wert !== 'object' || wert === null || Array.isArray(wert)) {
    throw new Error('Die entfernten Spalten sind kein Objekt.');
  }
  const roh = wert as Record<string, unknown>;
  const ergebnis: EntfernteSpalten = { auftraege: [], kunde: [] };
  for (const bereich of ENTFERNT_BEREICHE) {
    const liste = roh[bereich] ?? [];
    if (!Array.isArray(liste) || liste.length > MAX_JE_TABELLE) {
      throw new Error('Die entfernten Spalten sind keine gültige Liste.');
    }
    for (const id of liste) {
      if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Ungültige Spalte „${String(id)}“.`);
      if (!ergebnis[bereich].includes(id)) ergebnis[bereich].push(id);
    }
  }
  return ergebnis;
}

/**
 * Übernimmt in den aktuellen Stand nur, was sich von vorher zu neu geändert
 * hat: Spalten, die dazukamen, und solche, die wieder eingeblendet wurden. So
 * macht ein Fenster, das noch einen älteren Stand zeigt, keine Änderung eines
 * anderen Geräts rückgängig.
 */
export function wendeEntfernteAn(
  aktuell: EntfernteSpalten,
  vorher: EntfernteSpalten,
  neu: EntfernteSpalten,
): EntfernteSpalten {
  const ergebnis: EntfernteSpalten = { auftraege: [], kunde: [] };
  for (const bereich of ENTFERNT_BEREICHE) {
    const v = new Set(vorher[bereich]);
    const n = new Set(neu[bereich]);
    const liste = aktuell[bereich].filter((id) => !(v.has(id) && !n.has(id)));
    for (const id of neu[bereich]) if (!v.has(id) && !liste.includes(id)) liste.push(id);
    ergebnis[bereich] = liste;
  }
  return ergebnis;
}

/**
 * Führt zwei Stände zusammen (Online-Abgleich): Entfernt bleibt, was eine Seite
 * seit dem gemeinsamen Stand entfernt hat, sofern die andere es nicht wieder
 * eingeblendet hat. Ohne gemeinsamen Stand gilt, was eine der Seiten entfernt
 * hat. Ein Konflikt entsteht dabei nie.
 */
export function fuehreEntfernteZusammen(basis: unknown, lokal: unknown, cloud: unknown): EntfernteSpalten {
  const lies = (w: unknown): EntfernteSpalten => {
    try {
      return pruefeEntfernteSpalten(w);
    } catch {
      return KEINE_ENTFERNTEN_SPALTEN;
    }
  };
  const c = lies(cloud);
  const l = lies(lokal);
  if (basis === undefined || basis === null) {
    return {
      auftraege: [...new Set([...c.auftraege, ...l.auftraege])],
      kunde: [...new Set([...c.kunde, ...l.kunde])],
    };
  }
  // Die Änderungen hier auf den Stand der Cloud anwenden
  return wendeEntfernteAn(c, lies(basis), l);
}

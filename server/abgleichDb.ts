// Lokale Tabellen des Online-Abgleichs.
//
// Trigger vermerken jede Änderung an Kunden, Aufträgen und den gemeinsamen
// Einstellungen in der Tabelle "abgleich" – egal, welcher Programmteil sie
// schreibt (Tabelle, Dialog, Import, Bezahlstufen umbenennen …). So kann keine
// Änderung am Abgleich vorbeigehen. Übernimmt der Abgleich selbst Daten aus der
// Cloud, steht ein Eintrag in "abgleich_still", und die Trigger schweigen.
//
// Alles kommt nur hinzu: Ältere Versionen des Programms können die Datenbank
// weiter öffnen (ihre Änderungen vermerken die Trigger ebenfalls).

import type { DatabaseSync } from 'node:sqlite';

/** Einstellungen, die alle Geräte teilen; alles andere bleibt je Gerät */
export const GETEILTE_EINSTELLUNGEN = ['bezahlstufen', 'eigene_spalten', 'entfernte_spalten'] as const;

const NEUE_UID = 'lower(hex(randomblob(16)))';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS abgleich (
  art             TEXT NOT NULL,              -- kunde | auftrag | einstellung
  -- Nummer des Kunden/Auftrags bzw. Schlüssel der Einstellung;
  -- nach dem Löschen "geloescht:<uid>", damit die Nummer wieder frei ist
  schluessel      TEXT NOT NULL,
  uid             TEXT NOT NULL UNIQUE,       -- Kennung in der Cloud, auf allen Geräten gleich
  version         INTEGER NOT NULL DEFAULT 0, -- Version in der Cloud, auf der der Stand hier beruht (0 = nie hochgeladen)
  basis           TEXT,                       -- Dokument, wie es zuletzt mit der Cloud übereinstimmte
  offen           INTEGER NOT NULL DEFAULT 1, -- hier geändert, noch nicht hochgeladen
  geloescht       INTEGER NOT NULL DEFAULT 0, -- hier gelöscht, noch nicht hochgeladen
  stand           INTEGER NOT NULL DEFAULT 1, -- zählt jede Änderung hier
  aenderung       TEXT,                       -- Kennung der ausstehenden Änderung (gegen doppeltes Buchen)
  aenderung_stand INTEGER,
  PRIMARY KEY (art, schluessel)
);
CREATE INDEX IF NOT EXISTS abgleich_offen ON abgleich (offen);

-- Datensätze, die hier und auf einem anderen Gerät verschieden geändert wurden.
-- Bis zur Entscheidung wird an ihnen nichts überschrieben.
CREATE TABLE IF NOT EXISTS abgleich_konflikte (
  uid             TEXT PRIMARY KEY,
  art             TEXT NOT NULL,
  typ             TEXT NOT NULL,              -- felder | geloescht_dort | geloescht_hier
  lokal           TEXT,
  cloud           TEXT,
  basis           TEXT,
  cloud_version   INTEGER NOT NULL,
  cloud_geloescht INTEGER NOT NULL DEFAULT 0,
  felder          TEXT NOT NULL DEFAULT '[]',
  erstellt        TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Verknüpfung mit der Cloud: Betrieb, zuletzt gesehene Folgenummer, Modus …
CREATE TABLE IF NOT EXISTS abgleich_info (
  schluessel TEXT PRIMARY KEY,
  wert       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS abgleich_still (x INTEGER);
`;

/** Trigger für eine Tabelle mit Zahl als id */
function trigger(tabelle: string, art: string): string {
  const wann = 'WHEN NOT EXISTS (SELECT 1 FROM abgleich_still)';
  const vermerke = (zeile: 'NEW') => `
    INSERT INTO abgleich (art, schluessel, uid) VALUES ('${art}', CAST(${zeile}.id AS TEXT), ${NEUE_UID})
    ON CONFLICT (art, schluessel) DO UPDATE SET offen = 1, stand = stand + 1;`;
  return `
CREATE TRIGGER IF NOT EXISTS abgleich_${art}_neu AFTER INSERT ON ${tabelle} ${wann}
BEGIN ${vermerke('NEW')} END;
CREATE TRIGGER IF NOT EXISTS abgleich_${art}_geaendert AFTER UPDATE ON ${tabelle} ${wann}
BEGIN ${vermerke('NEW')} END;
CREATE TRIGGER IF NOT EXISTS abgleich_${art}_weg AFTER DELETE ON ${tabelle} ${wann}
BEGIN
  DELETE FROM abgleich WHERE art = '${art}' AND schluessel = CAST(OLD.id AS TEXT) AND version = 0;
  UPDATE abgleich SET geloescht = 1, offen = 1, stand = stand + 1, schluessel = 'geloescht:' || uid
    WHERE art = '${art}' AND schluessel = CAST(OLD.id AS TEXT);
END;`;
}

const GETEILT_SQL = GETEILTE_EINSTELLUNGEN.map((s) => `'${s}'`).join(', ');

const TRIGGER = `
${trigger('kunden', 'kunde')}
${trigger('auftraege', 'auftrag')}
CREATE TRIGGER IF NOT EXISTS abgleich_einstellung_neu AFTER INSERT ON einstellungen
WHEN NEW.schluessel IN (${GETEILT_SQL}) AND NOT EXISTS (SELECT 1 FROM abgleich_still)
BEGIN
  INSERT INTO abgleich (art, schluessel, uid) VALUES ('einstellung', NEW.schluessel, 'einstellung-' || NEW.schluessel)
  ON CONFLICT (art, schluessel) DO UPDATE SET offen = 1, stand = stand + 1;
END;
CREATE TRIGGER IF NOT EXISTS abgleich_einstellung_geaendert AFTER UPDATE ON einstellungen
WHEN NEW.schluessel IN (${GETEILT_SQL}) AND NOT EXISTS (SELECT 1 FROM abgleich_still)
BEGIN
  INSERT INTO abgleich (art, schluessel, uid) VALUES ('einstellung', NEW.schluessel, 'einstellung-' || NEW.schluessel)
  ON CONFLICT (art, schluessel) DO UPDATE SET offen = 1, stand = stand + 1;
END;
`;

export function richteAbgleichEin(db: DatabaseSync): void {
  db.exec(SCHEMA);
  // Die Trigger der Einstellungen nennen die geteilten Schlüssel; kommt einer
  // hinzu, müssen sie neu angelegt werden.
  db.exec('DROP TRIGGER IF EXISTS abgleich_einstellung_neu; DROP TRIGGER IF EXISTS abgleich_einstellung_geaendert;');
  db.exec(TRIGGER);
  // Bricht das Programm mitten im Übernehmen ab, macht SQLite die Transaktion
  // rückgängig; sicherheitshalber trotzdem leeren.
  db.exec('DELETE FROM abgleich_still');
}

/**
 * Nimmt alle Datensätze auf, die noch keinen Eintrag haben (etwa aus der Zeit
 * vor dem Abgleich). Sie gelten als hier geändert und werden hochgeladen.
 */
export function erfasseBestand(db: DatabaseSync): void {
  db.exec(`
    INSERT OR IGNORE INTO abgleich (art, schluessel, uid)
      SELECT 'kunde', CAST(id AS TEXT), ${NEUE_UID} FROM kunden;
    INSERT OR IGNORE INTO abgleich (art, schluessel, uid)
      SELECT 'auftrag', CAST(id AS TEXT), ${NEUE_UID} FROM auftraege;
    INSERT OR IGNORE INTO abgleich (art, schluessel, uid)
      SELECT 'einstellung', schluessel, 'einstellung-' || schluessel FROM einstellungen WHERE schluessel IN (${GETEILT_SQL});
  `);
}

/**
 * Führt f in einer Transaktion aus, in der die Trigger schweigen: für Daten,
 * die aus der Cloud kommen und dort schon stehen.
 */
export function still<T>(db: DatabaseSync, f: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('INSERT INTO abgleich_still (x) VALUES (1)');
    const ergebnis = f();
    db.exec('DELETE FROM abgleich_still');
    db.exec('COMMIT');
    return ergebnis;
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
}

export function leseInfo(db: DatabaseSync, schluessel: string): string | null {
  const z = db.prepare('SELECT wert FROM abgleich_info WHERE schluessel = ?').get(schluessel) as { wert: string } | undefined;
  return z?.wert ?? null;
}

export function setzeInfo(db: DatabaseSync, schluessel: string, wert: string | null): void {
  if (wert == null) db.prepare('DELETE FROM abgleich_info WHERE schluessel = ?').run(schluessel);
  else
    db.prepare(
      'INSERT INTO abgleich_info (schluessel, wert) VALUES (?, ?) ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert',
    ).run(schluessel, wert);
}

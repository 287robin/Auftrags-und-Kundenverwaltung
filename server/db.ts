// SQLite-Datenbank im Datenordner. Nutzt das in Node eingebaute node:sqlite,
// damit keine nativen Zusatzpakete installiert werden müssen.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { richteAbgleichEin } from './abgleichDb.ts';

/** Name der Datenbank im Datenordner */
export const DB_DATEI = 'auftraege.db';
/** Unterordner des Datenordners für Sicherungskopien */
export const SICHERUNGS_ORDNER = 'Sicherungen';

/** Wie viele Kopien je Art aufgehoben werden */
const BEHALTEN = { tag: 30, gespeichert: 20, abgleich: 48 } as const;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kunden (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL,
  -- Name in Kleinbuchstaben ohne doppelte Leerzeichen; verhindert doppelte Kunden.
  name_schluessel TEXT NOT NULL UNIQUE,
  telefon         TEXT NOT NULL DEFAULT '',
  notiz           TEXT NOT NULL DEFAULT '',
  erstellt_am     TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS auftraege (
  id                 INTEGER PRIMARY KEY,
  kunde_id           INTEGER NOT NULL REFERENCES kunden (id),
  position           INTEGER NOT NULL,
  datum              TEXT,
  stk                REAL,
  artikel            TEXT NOT NULL DEFAULT '',
  artikel_link       TEXT,
  ek_netto           REAL,
  vk_netto           REAL,
  vk_brutto          REAL,
  vk_gesamt_manuell  REAL,
  bez                TEXT NOT NULL DEFAULT '',
  tel                TEXT NOT NULL DEFAULT '',
  bestellung         TEXT NOT NULL DEFAULT '',
  tel2               TEXT NOT NULL DEFAULT '',
  lager              TEXT NOT NULL DEFAULT '',
  notiz              TEXT NOT NULL DEFAULT '',
  erstellt_am        TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  geaendert_am       TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  -- Werte der eigenen Spalten als JSON-Objekt { "eigen-…": Wert }
  eigene             TEXT NOT NULL DEFAULT '{}'
);

-- Einstellungen, die für alle gelten (z. B. die Bezahlstufen), als JSON.
CREATE TABLE IF NOT EXISTS einstellungen (
  schluessel TEXT PRIMARY KEY,
  wert       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS auftraege_kunde ON auftraege (kunde_id);
CREATE INDEX IF NOT EXISTS auftraege_position ON auftraege (position);
`;

/** Enthält die Datei eine Datenbank dieses Programms? */
function istAuftragsDb(pfad: string): boolean {
  let probe: DatabaseSync | null = null;
  try {
    probe = new DatabaseSync(pfad, { readOnly: true });
    return probe.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'auftraege'").get() != null;
  } catch {
    return false;
  } finally {
    probe?.close();
  }
}

/**
 * Pfad der Datenbank in einem Datenordner: DB_DATEI oder – angelegt von einer
 * früheren Version unter anderem Namen – die einzige Auftragsdatenbank dort.
 * So bleiben bestehende Daten nach einem Update ohne Umbenennen erhalten.
 */
export function dbDatei(ordner: string): string {
  const standard = join(ordner, DB_DATEI);
  if (existsSync(standard)) return standard;
  let kandidaten: string[] = [];
  try {
    kandidaten = readdirSync(ordner)
      .filter((f) => f.toLowerCase().endsWith('.db'))
      .map((f) => join(ordner, f))
      .filter(istAuftragsDb);
  } catch {
    // Ordner gibt es (noch) nicht
  }
  return kandidaten.length === 1 ? kandidaten[0] : standard;
}

/** Öffnet die Datenbank (legt sie samt Ordner an, wenn es sie noch nicht gibt). */
export function oeffneDb(pfad: string): DatabaseSync {
  if (pfad !== ':memory:') mkdirSync(dirname(pfad), { recursive: true });
  const db = new DatabaseSync(pfad);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  ergaenzeSpalten(db);
  richteAbgleichEin(db);
  return db;
}

/**
 * Bringt eine Datenbank einer früheren Version auf den heutigen Stand. Es kommen
 * nur Spalten mit Vorgabewert dazu, ältere Versionen können sie also weiter öffnen.
 */
function ergaenzeSpalten(db: DatabaseSync): void {
  const vorhanden = new Set(
    (db.prepare('PRAGMA table_info(auftraege)').all() as { name: string }[]).map((s) => s.name),
  );
  if (!vorhanden.has('eigene')) db.exec("ALTER TABLE auftraege ADD COLUMN eigene TEXT NOT NULL DEFAULT '{}'");
}

export function zaehleAuftraege(db: DatabaseSync): number {
  return (db.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number }).n;
}

/**
 * Schreibt einen vollständigen, in sich stimmigen Stand der Datenbank in eine
 * neue Datei. VACUUM INTO erfasst auch Änderungen, die noch im WAL-Journal liegen.
 */
export function kopiereDb(db: DatabaseSync, ziel: string): void {
  mkdirSync(dirname(ziel), { recursive: true });
  db.exec(`VACUUM INTO '${ziel.replaceAll("'", "''")}'`);
}

/** Datum und Uhrzeit für Dateinamen, in Ortszeit: 2026-12-12_14-30-05 */
export function zeitstempel(zeit = new Date()): string {
  const z = (n: number) => String(n).padStart(2, '0');
  return (
    `${zeit.getFullYear()}-${z(zeit.getMonth() + 1)}-${z(zeit.getDate())}_` +
    `${z(zeit.getHours())}-${z(zeit.getMinutes())}-${z(zeit.getSeconds())}`
  );
}

/**
 * Legt eine Sicherungskopie im Unterordner "Sicherungen" an.
 * - "tag": höchstens eine je Tag (beim Start), die letzten 30 bleiben
 * - "gespeichert": bei jedem Speichern, die letzten 20 bleiben
 * - "abgleich": vor dem Übernehmen von Änderungen anderer Geräte, höchstens
 *   eine je Stunde, die letzten 48 bleiben
 * - sonst ein Anlass wie "vor-import": wird nie automatisch gelöscht
 * Eine leere Datenbank wird nicht gesichert.
 */
export function sichereDb(
  db: DatabaseSync,
  datenordner: string,
  art: 'tag' | 'gespeichert' | 'abgleich' | string,
): string | null {
  if (zaehleAuftraege(db) === 0) return null;
  const ordner = join(datenordner, SICHERUNGS_ORDNER);
  const stempel =
    art === 'tag' ? zeitstempel().slice(0, 10) : art === 'abgleich' ? `abgleich-${zeitstempel().slice(0, 13)}` : `${art}-${zeitstempel()}`;
  const ziel = join(ordner, `auftraege-${stempel}.db`);
  if (existsSync(ziel)) return null;
  kopiereDb(db, ziel);

  const muster =
    art === 'tag'
      ? /^auftraege-\d{4}-\d{2}-\d{2}\.db$/
      : art === 'gespeichert' || art === 'abgleich'
        ? new RegExp(`^auftraege-${art}-.+\\.db$`)
        : null;
  if (muster) {
    const alle = readdirSync(ordner)
      .filter((f) => muster.test(f))
      .sort();
    const behalten = BEHALTEN[art as keyof typeof BEHALTEN];
    for (const alt of alle.slice(0, Math.max(0, alle.length - behalten))) unlinkSync(join(ordner, alt));
  }
  return ziel;
}

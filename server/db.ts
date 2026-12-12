// SQLite-Datenbank im lokalen Datenordner. Nutzt das in Node eingebaute
// node:sqlite, damit keine nativen Zusatzpakete installiert werden müssen.

import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJEKT_ORDNER = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Ordner für Datenbank und Sicherungen; liegt außerhalb der Versionsverwaltung.
 * Mit --demo arbeitet das Programm auf erfundenen Beispieldaten in demo-daten/,
 * die echten Daten in data/ bleiben unberührt.
 */
export const DATEN_ORDNER = process.env.AUFTRAGSVERWALTUNG_DATEN
  ? resolve(process.env.AUFTRAGSVERWALTUNG_DATEN)
  : join(PROJEKT_ORDNER, process.argv.includes('--demo') ? 'demo-daten' : 'data');

export const DB_PFAD = join(DATEN_ORDNER, 'auftragsverwaltung.db');

const SICHERUNGEN_BEHALTEN = 30;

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
  geaendert_am       TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- Einstellungen, die für alle gelten (z. B. die Bezahlstufen), als JSON.
CREATE TABLE IF NOT EXISTS einstellungen (
  schluessel TEXT PRIMARY KEY,
  wert       TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS auftraege_kunde ON auftraege (kunde_id);
CREATE INDEX IF NOT EXISTS auftraege_position ON auftraege (position);
`;

export function oeffneDb(pfad: string = DB_PFAD): DatabaseSync {
  if (pfad !== ':memory:') mkdirSync(dirname(pfad), { recursive: true });
  const db = new DatabaseSync(pfad);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

/**
 * Legt höchstens einmal pro Tag eine vollständige Kopie der Datenbank an und
 * räumt alte Kopien weg. VACUUM INTO schreibt einen konsistenten Stand, auch
 * wenn noch Änderungen im WAL-Journal liegen.
 */
export function sichereDb(db: DatabaseSync, kennung?: string): string | null {
  const anzahl = db.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number };
  if (anzahl.n === 0) return null;

  const ordner = join(DATEN_ORDNER, 'backups');
  mkdirSync(ordner, { recursive: true });
  const tag = new Date().toISOString().slice(0, 10);
  const ziel = join(ordner, `auftragsverwaltung-${kennung ?? tag}.db`);
  if (existsSync(ziel)) return null;

  db.exec(`VACUUM INTO '${ziel.replaceAll("'", "''")}'`);

  const alle = readdirSync(ordner)
    .filter((f) => /^auftragsverwaltung-\d{4}-\d{2}-\d{2}\.db$/.test(f))
    .sort();
  for (const alt of alle.slice(0, Math.max(0, alle.length - SICHERUNGEN_BEHALTEN))) {
    unlinkSync(join(ordner, alt));
  }
  return ziel;
}

// Wo die Daten liegen und welche Einstellungen das Programm selbst hat.
//
// Das Programm läuft auf zwei Arten: aus dem Projektordner (npm start, start.bat)
// oder als installiertes Programm. Installiert liegen die Daten standardmäßig
// unter Dokumente\<Programmname>, die Einstellungen unter %APPDATA%\<Programmname>
// (Name aus server/marke.ts). Aus dem Projektordner bleibt es bei data\.
// Der Datenordner lässt sich im Programm ändern.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROGRAMMNAME } from './marke.ts';

export { PROGRAMMNAME };

/**
 * Läuft das Programm installiert? Das ist ein gepacktes Electron-Programm;
 * beim Ausprobieren mit "electron <ordner>" setzt Electron process.defaultApp.
 */
export const INSTALLIERT =
  process.versions.electron != null && !(process as { defaultApp?: boolean }).defaultApp;

/**
 * Projektordner beim Start aus dem Quellcode. Im installierten Programm ist es
 * das Programmpaket selbst (dort liegen dist/ und marke/), beschrieben wird es nie.
 */
export const PROJEKT_ORDNER = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Auto-Save-Abstände in Minuten, die zur Wahl stehen; 0 = aus */
export const AUTOSAVE_STUFEN = [0, 5, 10, 15, 30, 60] as const;
export const STANDARD_AUTOSAVE = 10;

export interface Konfig {
  /** Gewählter Datenordner; fehlt er, gilt der Standardordner. */
  datenordner?: string;
  autosaveMinuten: number;
  /** Projekt für den Online-Abgleich (Adresse und öffentlicher Schlüssel) */
  cloud?: { url: string; schluessel: string };
  /** Zufällige Kennung dieser Installation, für den Wunsch-Chat (server/wunsch.ts) */
  installation?: string;
}

/**
 * Fest vorgegebener Datenordner, der sich im Programm nicht ändern lässt:
 * über AUFTRAGSVERWALTUNG_DATEN (z. B. für Tests) oder --demo für die Beispieldaten.
 */
export const FESTER_ORDNER: string | null = process.env.AUFTRAGSVERWALTUNG_DATEN
  ? resolve(process.env.AUFTRAGSVERWALTUNG_DATEN)
  : process.argv.includes('--demo')
    ? join(PROJEKT_ORDNER, 'demo-daten')
    : null;

export const KONFIG_PFAD = process.env.AUFTRAGSVERWALTUNG_KONFIG
  ? resolve(process.env.AUFTRAGSVERWALTUNG_KONFIG)
  : INSTALLIERT
    ? join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), PROGRAMMNAME, 'einstellungen.json')
    : join(PROJEKT_ORDNER, 'data', 'einstellungen.json');

/** Prüft gelesene Einstellungen; Unbrauchbares fällt auf die Vorgabe zurück. */
export function leseKonfig(text: string | null): Konfig {
  let roh: unknown = null;
  try {
    roh = text ? JSON.parse(text) : null;
  } catch {
    // beschädigte Datei: Vorgaben verwenden
  }
  const o = roh && typeof roh === 'object' ? (roh as Record<string, unknown>) : {};
  const minuten = Number(o.autosaveMinuten);
  const cloud = o.cloud as { url?: unknown; schluessel?: unknown } | undefined;
  return {
    datenordner: typeof o.datenordner === 'string' && isAbsolute(o.datenordner) ? o.datenordner : undefined,
    autosaveMinuten: (AUTOSAVE_STUFEN as readonly number[]).includes(minuten) ? minuten : STANDARD_AUTOSAVE,
    ...(cloud && typeof cloud.url === 'string' && typeof cloud.schluessel === 'string'
      ? { cloud: { url: cloud.url, schluessel: cloud.schluessel } }
      : {}),
    ...(typeof o.installation === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(o.installation) ? { installation: o.installation } : {}),
  };
}

export function ladeKonfig(pfad = KONFIG_PFAD): Konfig {
  return leseKonfig(existsSync(pfad) ? readFileSync(pfad, 'utf8') : null);
}

export function speichereKonfig(konfig: Konfig, pfad = KONFIG_PFAD): void {
  mkdirSync(dirname(pfad), { recursive: true });
  // Erst vollständig schreiben, dann umbenennen: so bleibt nie eine halbe Datei zurück.
  writeFileSync(`${pfad}.neu`, `${JSON.stringify(konfig, null, 2)}\n`);
  renameSync(`${pfad}.neu`, pfad);
}

/** Der Ordner "Dokumente" – auch wenn Windows ihn z. B. nach OneDrive verlegt hat. */
function dokumenteOrdner(): string {
  if (process.platform === 'win32') {
    const antwort = spawnSync(
      'powershell',
      ['-NoProfile', '-Command', "[Environment]::GetFolderPath('MyDocuments')"],
      { encoding: 'utf8', windowsHide: true, timeout: 10_000 },
    );
    const ordner = antwort.stdout?.trim();
    if (antwort.status === 0 && ordner && isAbsolute(ordner)) return ordner;
  }
  return join(homedir(), 'Documents');
}

/** @param dokumente Ordner "Dokumente", falls schon bekannt (das Programmfenster kennt ihn) */
export function standardOrdner(dokumente?: string): string {
  return INSTALLIERT ? join(dokumente ?? dokumenteOrdner(), PROGRAMMNAME) : join(PROJEKT_ORDNER, 'data');
}

/** Datenordner, mit dem das Programm startet */
export function startOrdner(konfig: Konfig, dokumente?: string): string {
  return FESTER_ORDNER ?? konfig.datenordner ?? standardOrdner(dokumente);
}

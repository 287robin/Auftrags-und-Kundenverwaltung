// Name und Logo des Betriebs.
//
// Das Repository enthält nur einen neutralen Namen und ein Demo-Logo. Ein
// Betrieb legt seine eigenen in den Ordner marke/ (von Git ausgeschlossen):
//   marke/marke.json   {"name": "Name des Betriebs"}
//   marke/logo.svg     oder logo.png / logo.webp / logo.jpg, etwa 640 × 187
//   marke/symbol.png   Programmsymbol, quadratisch, mindestens 256 × 256 (optional)
//   marke/cloud.json   {"url": "https://….supabase.co", "schluessel": "sb_publishable_…"}
//                      Vorgabe für den Online-Abgleich (optional, siehe supabase/)
//   marke/wunsch.json  wie cloud.json: Projekt für den Wunsch-Chat (optional, legt
//                      tools/wunsch-einrichten.ts an); ohne Datei kein Chat
// Der Name erscheint im Fenstertitel, im Namen des Installers und in den
// Ordnern, die das Programm anlegt. Das Programm bekommt beides beim Bauen mit
// (tools/baue-programm.ts). Im Demo-Modus gelten immer Demo-Name und Demo-Logo.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STANDARD_NAME = 'Auftragsverwaltung';
export const MARKEN_ORDNER = 'marke';
export const LOGO_ENDUNGEN = ['.svg', '.png', '.webp', '.jpg'] as const;

export interface Marke {
  name: string;
  /** null: das Demo-Logo der Oberfläche */
  logo: { inhalt: Buffer; endung: string } | null;
  /** Vorgabe für den Online-Abgleich; in den Einstellungen änderbar */
  cloud: { url: string; schluessel: string } | null;
  /** Projekt für den Wunsch-Chat; null: Chat aus */
  wunsch: { url: string; schluessel: string } | null;
}

/**
 * Prüft marke.json. Der Name wird auch Datei- und Ordnername, daher sind
 * Zeichen, die Windows dort nicht erlaubt, ausgeschlossen.
 */
export function leseMarkenName(text: string | null): string | null {
  let roh: unknown = null;
  try {
    roh = text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
  const name = (roh as { name?: unknown } | null)?.name;
  if (typeof name !== 'string') return null;
  const sauber = name.trim();
  if (!sauber || sauber.length > 60 || /[<>:"/\\|?*\u0000-\u001f]/.test(sauber) || /[. ]$/.test(sauber)) return null;
  return sauber;
}

function leseCloudVorgabe(text: string | null): Marke['cloud'] {
  try {
    const roh = text ? (JSON.parse(text) as { url?: unknown; schluessel?: unknown }) : null;
    return roh && typeof roh.url === 'string' && typeof roh.schluessel === 'string'
      ? { url: roh.url, schluessel: roh.schluessel }
      : null;
  } catch {
    return null;
  }
}

/** Liest marke/ aus dem Projektordner bzw. aus dem Paket des installierten Programms. */
function ladeMarke(): Marke {
  if (process.argv.includes('--demo')) return { name: STANDARD_NAME, logo: null, cloud: null, wunsch: null };

  const ordner = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), MARKEN_ORDNER);
  const lies = (datei: string) => (existsSync(join(ordner, datei)) ? readFileSync(join(ordner, datei)) : null);

  const name = leseMarkenName(lies('marke.json')?.toString('utf8') ?? null) ?? STANDARD_NAME;
  const cloud = leseCloudVorgabe(lies('cloud.json')?.toString('utf8') ?? null);
  // Erst nach der Einrichtung, sonst zeigte das Programm einen Chat ohne Gegenstelle
  const wunsch = leseCloudVorgabe(lies('wunsch.json')?.toString('utf8') ?? null);
  for (const endung of LOGO_ENDUNGEN) {
    const inhalt = lies(`logo${endung}`);
    if (inhalt) return { name, logo: { inhalt, endung }, cloud, wunsch };
  }
  return { name, logo: null, cloud, wunsch };
}

export const MARKE = ladeMarke();
export const PROGRAMMNAME = MARKE.name;

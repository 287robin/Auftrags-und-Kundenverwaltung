// Server der Auftragsverwaltung: liefert die Oberfläche aus und stellt die Daten
// unter /api bereit. Er lauscht nur auf 127.0.0.1, die Daten sind also nicht im
// Netzwerk erreichbar.
//
// Gestartet wird er auf zwei Arten: aus der Kommandozeile (server/index.ts, die
// Oberfläche öffnet sich im Browser) oder vom Programmfenster (programm/main.ts),
// das Ordnerauswahl und Updates beisteuert.
//
// Jede Änderung steht sofort in der Datenbank im Datenordner. "Speichern" (Knopf
// oder Auto-Save) legt zusätzlich eine Sicherungskopie und die Excel-Datei
// "Aufträge.xlsx" im Datenordner ab.

import { spawn } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseSync as Datenbank } from 'node:sqlite';
import type { ExcelHinweis, Programminfo, Speicherergebnis, Speicherort, Updatestand } from '../shared/types.ts';
import type { GeloeschteAuftraege } from './repo.ts';
import { DienstFehler, starteAbgleichDienst } from './abgleichDienst.ts';
import { dateiTresor, pruefeZugang } from './cloud.ts';
import type { CloudZugang, Tresor } from './cloud.ts';
import { dbDatei, kopiereDb, oeffneDb, sichereDb, zaehleAuftraege } from './db.ts';
import { leseExcel, schreibeExcel, uebernimmExcel } from './excel.ts';
import { excelAusVorlage, pruefeVorlage, VorlagenFehler } from './excelVorlage.ts';
import { MARKE } from './marke.ts';
import { erstelleWunschChat, starteDiktat } from './wunsch.ts';
import {
  AUTOSAVE_STUFEN,
  FESTER_ORDNER,
  KONFIG_PFAD,
  PROGRAMMNAME,
  PROJEKT_ORDNER,
  ladeKonfig,
  speichereKonfig,
  standardOrdner,
  startOrdner,
} from './ordner.ts';
import {
  EingabeFehler,
  aendereAuftrag,
  aendereKunde,
  benenneEigeneSpalteUm,
  ladeDaten,
  legeEigeneSpalteAn,
  loescheEigeneSpalte,
  zaehleEintraegeInSpalte,
  legeAuftragAn,
  legeKundeAn,
  loescheAuftrag,
  loescheAuftraege,
  stelleAuftraegeWiederHer,
  loescheKunde,
  speichereBezahlstufen,
  speichereEntfernteSpalten,
  zaehleAuftraegeVonKunde,
} from './repo.ts';

export const HOST = '127.0.0.1';
const WEB_ORDNER = join(PROJEKT_ORDNER, 'dist');
const MAX_ANFRAGE_BYTES = 1_000_000;
const MAX_IMPORT_BYTES = 100_000_000;
/** Excel-Kopie, die beim Speichern im Datenordner entsteht: mit Makro-Vorlage .xlsm, sonst .xlsx */
const EXCEL_NAME = 'Aufträge';
/** Die bisherige Excel-Tabelle als Vorlage der Excel-Kopie, im Datenordner */
const VORLAGE_NAME = 'Excel-Vorlage';
const EXCEL_ENDUNGEN = ['.xlsm', '.xlsx'] as const;

/** Vorlage im Ordner, falls eine gewählt wurde */
function vorlageIn(ordner: string): string | null {
  for (const endung of EXCEL_ENDUNGEN) {
    const datei = join(ordner, `${VORLAGE_NAME}${endung}`);
    if (existsSync(datei)) return datei;
  }
  return null;
}

/** Name der Excel-Kopie im Ordner */
function excelName(ordner: string): string {
  return `${EXCEL_NAME}${vorlageIn(ordner)?.endsWith('.xlsm') ? '.xlsm' : '.xlsx'}`;
}

/** Lässt sich die Datei gerade überschreiben? Excel sperrt eine geöffnete Mappe gegen Schreiben. */
function istBeschreibbar(datei: string): boolean {
  try {
    closeSync(openSync(datei, 'r+'));
    return true;
  } catch (fehler) {
    return (fehler as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** Datei über eine Zwischendatei schreiben, damit nie eine halbe Datei liegen bleibt */
function schreibeSicher(ziel: string, inhalt: Buffer): void {
  const zwischen = `${ziel}.speichern`;
  writeFileSync(zwischen, inhalt);
  renameSync(zwischen, ziel);
}

/**
 * Kennung des Programmstands: ändert sich, sobald sich Server oder Rechenregeln
 * ändern. Daran erkennt ein neuer Start aus der Kommandozeile, ob der laufende
 * Server veraltet ist. Ein gebündelter Server bekommt sie beim Bauen mit.
 */
export const VERSION =
  (globalThis as { AUFTRAGSVERWALTUNG_VERSION?: string }).AUFTRAGSVERWALTUNG_VERSION ??
  (() => {
    const hash = createHash('sha256');
    for (const ordner of ['server', 'shared']) {
      for (const datei of readdirSync(join(PROJEKT_ORDNER, ordner)).filter((f) => f.endsWith('.ts')).sort()) {
        hash.update(`${ordner}/${datei}\0`).update(readFileSync(join(PROJEKT_ORDNER, ordner, datei)));
      }
    }
    return hash.digest('hex').slice(0, 12);
  })();

/**
 * Eigener Kopf für Anfragen, die etwas am Rechner tun (Programm beenden,
 * Ordner öffnen). Browser müssen dafür erst eine CORS-Vorabfrage stellen, die
 * dieser Server nicht beantwortet – eine fremde Webseite kann das also nicht.
 */
export const NEUSTART_KOPF = 'x-auftragsverwaltung-neustart';
const EIGENER_KOPF = 'x-auftragsverwaltung';
/** Zugangsschlüssel, den das Programmfenster jeder Anfrage beilegt */
export const ZUGANG_KOPF = 'x-zugang';

/** Updates, wie das Programmfenster sie anbietet */
export interface Updates {
  stand(): Updatestand;
  /** Sucht nach einer neuen Version; Fehler landen im Stand. */
  suche(): void;
  /** Lädt die gefundene Version herunter; Fehler landen im Stand. */
  lade(): void;
  /** Beendet das Programm, installiert die geladene Version und startet sie. */
  installiere(): void;
}

export interface ServerOptionen {
  /** 0: einen freien Port wählen */
  port: number;
  /** Ordner "Dokumente", falls schon bekannt (spart die Rückfrage bei Windows) */
  dokumente?: string;
  /**
   * Muss jeder Anfrage als Kopf x-zugang beiliegen. Das Programmfenster legt ihn
   * selbst bei, andere Programme auf dem Rechner kennen ihn nicht.
   */
  zugang?: string;
  /** Auswahlfenster für den Datenordner; ohne: das von Windows über PowerShell */
  waehleOrdner?: (start: string) => Promise<string | null>;
  /** Läuft im Programmfenster: Version und, falls eingerichtet, Updates */
  programm?: { version: string; updates: Updates | null };
  /** Ein neuerer Stand bittet über /api/beenden, Platz zu machen (nur Kommandozeile) */
  onBeenden?: () => void;
  /** Ablage für die Anmeldung beim Online-Abgleich; ohne: Datei neben den Einstellungen */
  tresor?: Tresor;
  /** Vorgegebene Projekt-Adresse und Schlüssel; ohne: aus marke/cloud.json */
  cloudVorgabe?: CloudZugang | null;
  /** Projekt für den Wunsch-Chat; ohne: aus marke/wunsch.json bzw. marke/cloud.json */
  wunschZiel?: CloudZugang | null;
  /** Abstand, in dem Auto-Save prüft, ob es etwas zu tun gibt, in ms (für Tests); ohne: 20 Sekunden */
  autosaveTakt?: number;
}

export interface LaufenderServer {
  port: number;
  /** Aktueller Datenordner */
  ordner(): string;
  /** Änderungen seit dem letzten Speichern */
  ungespeichert(): boolean;
  speichere(): Promise<Speicherergebnis>;
  schliesse(): Promise<void>;
}

const INHALTSTYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function sendeJson(res: ServerResponse, status: number, inhalt: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(inhalt));
}

async function leseRoh(req: IncomingMessage, grenze: number): Promise<Buffer> {
  const teile: Buffer[] = [];
  let groesse = 0;
  for await (const teil of req) {
    groesse += (teil as Buffer).length;
    if (groesse > grenze) throw new EingabeFehler('Anfrage zu groß.', 413);
    teile.push(teil as Buffer);
  }
  return Buffer.concat(teile);
}

async function leseJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  try {
    const inhalt: unknown = JSON.parse((await leseRoh(req, MAX_ANFRAGE_BYTES)).toString('utf8') || '{}');
    if (inhalt && typeof inhalt === 'object' && !Array.isArray(inhalt)) return inhalt as Record<string, unknown>;
  } catch (fehler) {
    if (fehler instanceof EingabeFehler) throw fehler;
  }
  throw new EingabeFehler('Ungültige Anfrage.');
}

/** Anfragen, die am Rechner etwas auslösen, brauchen den eigenen Kopf (siehe oben). */
function nurVomProgramm(req: IncomingMessage): void {
  if (req.headers[EIGENER_KOPF] !== '1') throw new EingabeFehler('Nicht erlaubt.', 403);
}

function zugangStimmt(req: IncomingMessage, zugang: string): boolean {
  const kopf = req.headers[ZUGANG_KOPF];
  if (typeof kopf !== 'string' || kopf.length !== zugang.length) return false;
  return timingSafeEqual(Buffer.from(kopf), Buffer.from(zugang));
}

function ordnerAusEingabe(wert: unknown): string {
  const text = String(wert ?? '')
    .trim()
    .replace(/^"(.*)"$/, '$1');
  if (!text || !isAbsolute(text)) throw new EingabeFehler('Bitte einen vollständigen Ordnerpfad angeben, z. B. D:\\Daten\\Aufträge.');
  return resolve(text);
}

const gleicherOrdner = (a: string, b: string) =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/** Öffnet das Auswahlfenster von Windows über PowerShell; null, wenn abgebrochen wurde. */
function ordnerDialogWindows(start: string): Promise<string | null> {
  if (process.platform !== 'win32') throw new EingabeFehler('Das Auswahlfenster gibt es nur unter Windows.', 409);
  // Ein unsichtbares Fenster im Vordergrund als Besitzer, damit der Dialog nicht hinter dem Browser landet.
  const skript = `
Add-Type -AssemblyName System.Windows.Forms
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$besitzer = New-Object System.Windows.Forms.Form
$besitzer.TopMost = $true
$besitzer.ShowInTaskbar = $false
$besitzer.Opacity = 0
$besitzer.StartPosition = 'CenterScreen'
$besitzer.Show()
$besitzer.Activate()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = $env:AUFTRAGSVERWALTUNG_TITEL
$dialog.ShowNewFolderButton = $true
if ($env:AUFTRAGSVERWALTUNG_START -and (Test-Path -LiteralPath $env:AUFTRAGSVERWALTUNG_START)) { $dialog.SelectedPath = $env:AUFTRAGSVERWALTUNG_START }
$ergebnis = $dialog.ShowDialog($besitzer)
$besitzer.Close()
if ($ergebnis -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
`;
  return new Promise<string | null>((fertig, fehlschlag) => {
    const prozess = spawn(
      'powershell',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(skript, 'utf16le').toString('base64')],
      {
        env: {
          ...process.env,
          AUFTRAGSVERWALTUNG_START: start,
          AUFTRAGSVERWALTUNG_TITEL: `Ordner für die Daten von ${PROGRAMMNAME} wählen`,
        },
        windowsHide: true,
      },
    );
    let ausgabe = '';
    prozess.stdout.setEncoding('utf8').on('data', (t: string) => (ausgabe += t));
    prozess.on('error', fehlschlag);
    prozess.on('close', (code) => {
      if (code === 0) fertig(ausgabe.trim() || null);
      else fehlschlag(new Error(`Auswahlfenster beendet mit Code ${code}`));
    });
  });
}

/** Dateien der Oberfläche aus dist/ */
function webDatei(pfad: string): { inhalt: Buffer; endung: string; dauerhaft: boolean } | null {
  if (!existsSync(WEB_ORDNER)) return null;
  const relativ = decodeURIComponent(pfad).replace(/^\/+/, '') || 'index.html';
  // Pfade außerhalb von dist/ ablehnen (z. B. /../data/auftraege.db).
  let datei = normalize(join(WEB_ORDNER, relativ));
  if (datei !== WEB_ORDNER && !datei.startsWith(WEB_ORDNER + sep)) throw new Error('außerhalb');
  if (!existsSync(datei) || statSync(datei).isDirectory()) datei = join(WEB_ORDNER, 'index.html');
  return { inhalt: readFileSync(datei), endung: extname(datei), dauerhaft: datei.includes(`${sep}assets${sep}`) };
}

function sendeDatei(res: ServerResponse, pfad: string): void {
  const datei = webDatei(pfad);
  if (!datei) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Die Oberfläche wurde noch nicht gebaut. Bitte zuerst "npm run build" ausführen.');
    return;
  }
  res.writeHead(200, {
    'Content-Type': INHALTSTYPEN[datei.endung] ?? 'application/octet-stream',
    // Dateien unter assets/ tragen einen Hash im Namen und dürfen lange gecacht werden.
    'Cache-Control': datei.dauerhaft ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(datei.inhalt);
}

/**
 * Öffnet die Datenbank im Datenordner und startet den Server. Wirft, wenn die
 * Datenbank sich nicht öffnen lässt oder der Port belegt ist (code EADDRINUSE).
 */
export async function starteServer(o: ServerOptionen): Promise<LaufenderServer> {
  // ---------- Datenordner und Datenbank ----------

  const konfig = ladeKonfig();
  let ordner = startOrdner(konfig, o.dokumente);
  /** Meldung für die Oberfläche, wenn der gewählte Ordner beim Start nicht erreichbar war */
  let startWarnung: string | null = null;

  let db: Datenbank;
  try {
    db = oeffneDb(dbDatei(ordner));
  } catch (fehler) {
    if (FESTER_ORDNER || !konfig.datenordner) {
      throw new Error(`Die Datenbank in ${ordner} lässt sich nicht öffnen: ${String(fehler)}`, { cause: fehler });
    }
    // Gewählter Ordner nicht erreichbar (z. B. USB-Stick abgezogen): vorerst im Standardordner arbeiten.
    startWarnung =
      `Der gewählte Datenordner „${ordner}“ war beim Start nicht erreichbar. ` +
      'Bis er wieder da ist, arbeitet das Programm im Standardordner.';
    console.error(startWarnung);
    ordner = standardOrdner(o.dokumente);
    db = oeffneDb(dbDatei(ordner));
  }

  const tagessicherung = sichereDb(db, ordner, 'tag');
  if (tagessicherung) console.log(`Tagessicherung angelegt: ${tagessicherung}`);

  // Hilfsdateien eines abgebrochenen Speicherns aufräumen
  for (const name of [EXCEL_NAME, VORLAGE_NAME].flatMap((n) => EXCEL_ENDUNGEN.map((e) => `${n}${e}.speichern`))) {
    const reste = join(ordner, name);
    if (!existsSync(reste)) continue;
    try {
      unlinkSync(reste);
    } catch {
      // bleibt liegen, schadet nicht
    }
  }

  // ---------- Wunsch-Chat (server/wunsch.ts) ----------

  const wunsch = erstelleWunschChat({
    ziel: o.wunschZiel === undefined ? MARKE.wunsch : o.wunschZiel,
    demo: process.argv.includes('--demo'),
    installation: () => {
      if (!konfig.installation) {
        konfig.installation = randomUUID();
        speichereKonfig(konfig);
      }
      return konfig.installation;
    },
    betrieb: MARKE.name,
    version: o.programm?.version ?? VERSION,
  });

  // ---------- Online-Abgleich ----------

  /** Projekt für den Abgleich: aus den Einstellungen, sonst die Vorgabe aus marke/cloud.json */
  function cloudZugang(): CloudZugang | null {
    for (const kandidat of [konfig.cloud, o.cloudVorgabe === undefined ? MARKE.cloud : o.cloudVorgabe]) {
      if (!kandidat) continue;
      try {
        return pruefeZugang(kandidat.url, kandidat.schluessel);
      } catch {
        // unbrauchbar: nächste Quelle
      }
    }
    return null;
  }

  const abgleich = starteAbgleichDienst({
    db: () => db,
    zugang: cloudZugang(),
    // Beispieldaten dürfen nie in die Cloud des Betriebs gelangen.
    gesperrt: process.argv.includes('--demo') ? 'Im Demo-Modus gibt es keinen Online-Abgleich.' : undefined,
    speichereZugang: (zugang) => {
      konfig.cloud = zugang ?? undefined;
      speichereKonfig(konfig);
    },
    tresor: o.tresor ?? dateiTresor(join(dirname(KONFIG_PFAD), 'cloud-sitzung.json')),
    sichere: (anlass) => {
      const datei = sichereDb(db, ordner, anlass);
      if (datei) console.log(`Sicherung vor dem Abgleich: ${datei}`);
    },
    geaendert: () => vermerke(),
  });

  // ---------- Speichern und Auto-Save ----------

  /** Zählt Änderungen; ungespeichert, solange der Zähler weiter ist als beim letzten Speichern */
  let aenderungen = 0;
  let gespeichertBei = 0;
  /**
   * Stand und Pfad der letzten Sicherung beim Speichern. Ohne neue Änderungen
   * braucht es keine weitere, etwa wenn nur die Excel-Datei nachgeholt wird.
   */
  let gesichertBei = -1;
  let letzteSicherung: string | null = null;
  /** Warum die Excel-Datei beim letzten Speichern nicht geschrieben wurde; null, wenn das geklappt hat */
  let excelHinweis: ExcelHinweis | null = null;
  let ungespeichertSeit: number | null = null;
  let zuletztGespeichert: string | null = null;
  let speichertGerade: Promise<Speicherergebnis> | null = null;
  /**
   * Zuletzt aus der Tabelle gelöschte Aufträge, zum Zurücknehmen. Nach einem
   * Ordnerwechsel, Import oder gelöschten Kunden passen sie nicht mehr sicher
   * zu den Daten und verfallen.
   */
  let zuletztGeloescht: GeloeschteAuftraege | null = null;

  /** Daten haben sich geändert: Sicherung und Excel-Datei sind nicht mehr aktuell. */
  function vermerke(): void {
    aenderungen += 1;
    ungespeichertSeit ??= Date.now();
  }

  /** Hier wurde etwas geändert: vermerken und bald in die Cloud hochladen */
  function aenderungVermerken(): void {
    vermerke();
    abgleich.geaendert();
  }

  function speicherort(): Speicherort {
    return {
      ordner,
      datenbank: dbDatei(ordner),
      excelDatei: excelName(ordner),
      excelVorlage: vorlageIn(ordner) ? basename(vorlageIn(ordner)!) : null,
      fest: FESTER_ORDNER != null,
      autosaveMinuten: konfig.autosaveMinuten,
      autosaveStufen: [...AUTOSAVE_STUFEN],
      zuletztGespeichert,
      ungespeichert: aenderungen !== gespeichertBei,
      excelHinweis,
      kannOrdnerWaehlen: o.waehleOrdner != null || process.platform === 'win32',
      warnung: startWarnung,
    };
  }

  /** Sicherungskopie der Datenbank und Excel-Datei in den Datenordner schreiben */
  function speichere(): Promise<Speicherergebnis> {
    speichertGerade ??= (async (): Promise<Speicherergebnis> => {
      const stand = aenderungen;
      if (stand !== gesichertBei) {
        letzteSicherung = sichereDb(db, ordner, 'gespeichert');
        // Ohne Datei (leere Datenbank, gleiche Sekunde) beim nächsten Mal wieder versuchen
        if (letzteSicherung) gesichertBei = stand;
      }
      const sicherung = letzteSicherung;
      const name = excelName(ordner);
      const excel = join(ordner, name);
      const vorlage = vorlageIn(ordner);
      try {
        await schreibeExcel(ladeDaten(db), excel, vorlage ? readFileSync(vorlage) : undefined);
        excelHinweis = null;
      } catch (fehler) {
        if (fehler instanceof VorlagenFehler) {
          excelHinweis = {
            grund: 'vorlage',
            text: `„${name}“ wurde nicht geschrieben: ${fehler.message} Unter Einstellungen → Daten eine andere Excel-Vorlage wählen.`,
          };
        } else {
          const code = (fehler as NodeJS.ErrnoException).code;
          if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw fehler;
          excelHinweis = {
            grund: 'geoeffnet',
            text:
              `„${name}“ ist gerade geöffnet (z. B. in Excel) und konnte nicht überschrieben werden. ` +
              `Die Datei schließen, dann wird sie beim nächsten Speichern geschrieben${
                konfig.autosaveMinuten ? ', mit Auto-Save gleich von selbst' : ''
              }.`,
          };
        }
      }
      zuletztGespeichert = new Date().toISOString();
      if (!excelHinweis) {
        gespeichertBei = stand;
        if (aenderungen === stand) ungespeichertSeit = null;
      } else if (ungespeichertSeit != null) {
        // Die Sicherung liegt. Mit neuer Sicherung versucht Auto-Save es erst nach
        // der nächsten Frist wieder, nicht bei jedem Takt.
        ungespeichertSeit = Date.now();
      }
      return { ...speicherort(), excel: excelHinweis ? null : excel, sicherung, hinweis: excelHinweis?.text ?? null };
    })().finally(() => {
      speichertGerade = null;
    });
    return speichertGerade;
  }

  const autosaveUhr = setInterval(() => {
    const minuten = konfig.autosaveMinuten;
    if (!minuten || ungespeichertSeit == null || speichertGerade) return;
    const faellig = Date.now() - ungespeichertSeit >= minuten * 60_000;
    // War die Excel-Datei geöffnet, sie gleich nach dem Schließen schreiben. Eine
    // neue Sicherung entsteht dabei nur, wenn sich seither etwas geändert hat.
    const nachholen = excelHinweis?.grund === 'geoeffnet' && istBeschreibbar(join(ordner, excelName(ordner)));
    if (!faellig && !nachholen) return;
    speichere().then(
      (e) =>
        console.log(e.hinweis ? `Auto-Save: Sicherung angelegt, Excel-Datei nicht geschrieben. ${e.hinweis}` : 'Automatisch gespeichert.'),
      (fehler: unknown) => console.error('Auto-Save fehlgeschlagen:', fehler),
    );
  }, o.autosaveTakt ?? 20_000);
  autosaveUhr.unref();

  // ---------- Datenordner wechseln ----------

  /** Was beim Wechsel passieren würde: liegen im Ordner schon Daten? */
  function pruefeOrdner(ziel: string): { ordner: string; vorhanden: boolean; auftraege: number | null; aktuell: boolean } {
    const datei = dbDatei(ziel);
    if (!existsSync(datei)) return { ordner: ziel, vorhanden: false, auftraege: null, aktuell: gleicherOrdner(ziel, ordner) };
    let fremde: DatabaseSync | null = null;
    try {
      fremde = new DatabaseSync(datei, { readOnly: true });
      const auftraege = (fremde.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number }).n;
      return { ordner: ziel, vorhanden: true, auftraege, aktuell: gleicherOrdner(ziel, ordner) };
    } catch {
      throw new EingabeFehler(`Im Ordner liegt eine Datei „${basename(datei)}“, die sich nicht als Datenbank öffnen lässt.`);
    } finally {
      fremde?.close();
    }
  }

  /**
   * Wechselt den Datenordner. Liegen dort schon Daten, arbeitet das Programm mit
   * diesen weiter; sonst werden die aktuellen Daten dorthin kopiert. Der alte
   * Ordner bleibt unverändert. Gibt zurück, ob sich der Ordner geändert hat.
   */
  function wechsleOrdner(ziel: string): boolean {
    if (FESTER_ORDNER) throw new EingabeFehler('Der Datenordner ist für diesen Start fest vorgegeben.', 409);
    if (gleicherOrdner(ziel, ordner)) return false;
    const { vorhanden } = pruefeOrdner(ziel);
    const datei = dbDatei(ziel);
    const vorlage = vorlageIn(ordner);
    try {
      if (!vorhanden) kopiereDb(db, datei);
      // Die gewählte Excel-Vorlage zieht mit, außer der Ordner hat schon eine eigene.
      if (vorlage && !vorlageIn(ziel)) copyFileSync(vorlage, join(ziel, basename(vorlage)));
    } catch (fehler) {
      throw new EingabeFehler(`In „${ziel}“ kann nicht geschrieben werden (${(fehler as Error).message}).`);
    }
    const neu = oeffneDb(datei);
    db.close();
    db = neu;
    zuletztGeloescht = null;
    excelHinweis = null;
    ordner = ziel;
    startWarnung = null;
    konfig.datenordner = ziel;
    speichereKonfig(konfig);
    // Im neuen Ordner gibt es noch keine Excel-Kopie dieses Stands.
    aenderungVermerken();
    console.log(`Datenordner jetzt: ${ordner}`);
    return true;
  }

  let dialogOffen = false;
  async function ordnerDialog(): Promise<string | null> {
    if (dialogOffen) throw new EingabeFehler('Das Auswahlfenster ist schon offen.', 409);
    dialogOffen = true;
    try {
      return await (o.waehleOrdner ?? ordnerDialogWindows)(ordner);
    } finally {
      dialogOffen = false;
    }
  }

  /**
   * Bisherige Excel-Tabelle als Vorlage übernehmen: Beim Speichern entsteht dann
   * eine Kopie davon mit allen Aufträgen, samt Makros und Formaten. Vorher wird
   * geprüft, ob sich die Excel-Kopie damit bauen lässt.
   */
  async function setzeVorlage(req: IncomingMessage): Promise<Speicherergebnis> {
    nurVomProgramm(req);
    const datei = await leseRoh(req, MAX_IMPORT_BYTES);
    let makros: boolean;
    try {
      ({ makros } = await pruefeVorlage(datei));
      await excelAusVorlage(ladeDaten(db), datei);
    } catch (fehler) {
      if (fehler instanceof VorlagenFehler) throw new EingabeFehler(fehler.message);
      throw new EingabeFehler('Die Datei lässt sich nicht als Excel-Vorlage verwenden.');
    }
    const ziel = join(ordner, `${VORLAGE_NAME}${makros ? '.xlsm' : '.xlsx'}`);
    schreibeSicher(ziel, datei);
    for (const endung of EXCEL_ENDUNGEN) {
      const andere = join(ordner, `${VORLAGE_NAME}${endung}`);
      if (andere !== ziel) rmSync(andere, { force: true });
    }
    console.log(`Excel-Vorlage gewählt: ${basename(ziel)}`);
    // Gleich speichern, damit die neue Excel-Datei sofort im Ordner liegt.
    vermerke();
    return speichere();
  }

  /** Ohne Vorlage speichert das Programm wieder seine eigene Excel-Datei (.xlsx). */
  function entferneVorlage(req: IncomingMessage): Speicherort {
    nurVomProgramm(req);
    for (const endung of EXCEL_ENDUNGEN) rmSync(join(ordner, `${VORLAGE_NAME}${endung}`), { force: true });
    // Der Hinweis galt der bisherigen Datei.
    excelHinweis = null;
    vermerke();
    return speicherort();
  }

  /** Excel-Datei übernehmen. Vorhandene Daten werden nur auf ausdrücklichen Wunsch ersetzt. */
  async function importiere(req: IncomingMessage) {
    nurVomProgramm(req);
    const vorhanden = zaehleAuftraege(db);
    if (vorhanden > 0 && req.headers['x-ersetzen'] !== '1') {
      throw new EingabeFehler(`Es sind schon ${vorhanden} Aufträge vorhanden. Beim Import werden sie ersetzt.`, 409);
    }
    const datei = await leseRoh(req, MAX_IMPORT_BYTES);
    let inhalt;
    try {
      inhalt = await leseExcel(datei);
    } catch (fehler) {
      throw new EingabeFehler(fehler instanceof Error ? fehler.message : 'Die Datei lässt sich nicht lesen.');
    }
    if (inhalt.zeilen.length === 0) throw new EingabeFehler('In der Datei wurden keine Aufträge gefunden.');
    const { sicherung, ergebnis } = await abgleich.exklusiv(() => ({
      sicherung: vorhanden > 0 ? sichereDb(db, ordner, 'vor-import') : null,
      ergebnis: uebernimmExcel(db, inhalt),
    }));
    zuletztGeloescht = null;
    console.log(`Excel-Import: ${ergebnis.auftraege} Aufträge, ${ergebnis.kunden} Kunden.`);
    return {
      ...ergebnis,
      sicherung,
      bezahlstufen: inhalt.bezahlstufen != null,
      hinweise: inhalt.hinweise.slice(0, 50),
      hinweiseAnzahl: inhalt.hinweise.length,
      abweichungen: inhalt.abweichungen.length,
    };
  }

  function programminfo(): Programminfo {
    return {
      fenster: o.programm != null,
      version: o.programm?.version ?? VERSION,
      update: o.programm?.updates?.stand() ?? null,
    };
  }

  // ---------- HTTP ----------

  async function behandleApi(req: IncomingMessage, res: ServerResponse, pfad: string): Promise<void> {
    const methode = req.method ?? 'GET';

    // Name und Logo des Betriebs (siehe server/marke.ts)
    if (pfad === '/api/marke' && methode === 'GET') {
      return sendeJson(res, 200, { name: MARKE.name, logo: MARKE.logo != null });
    }
    if (pfad === '/api/marke/logo' && methode === 'GET') {
      if (!MARKE.logo) throw new EingabeFehler('Kein eigenes Logo hinterlegt.', 404);
      res.writeHead(200, {
        'Content-Type': INHALTSTYPEN[MARKE.logo.endung] ?? 'application/octet-stream',
        // Ein SVG-Logo darf keine Skripte ausführen.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'no-cache',
      });
      res.end(MARKE.logo.inhalt);
      return;
    }

    // Programmversion und Updates
    if (pfad === '/api/programm' && methode === 'GET') return sendeJson(res, 200, programminfo());
    if (pfad.startsWith('/api/programm/update/') && methode === 'POST') {
      nurVomProgramm(req);
      const updates = o.programm?.updates;
      if (!updates) throw new EingabeFehler('Für diese Ausgabe des Programms sind keine Updates eingerichtet.', 409);
      const schritt = pfad.slice('/api/programm/update/'.length);
      if (schritt === 'suchen') updates.suche();
      else if (schritt === 'laden') updates.lade();
      else if (schritt === 'installieren') {
        if (updates.stand().zustand !== 'geladen') throw new EingabeFehler('Das Update ist noch nicht heruntergeladen.', 409);
        res.once('finish', () => updates.installiere());
      } else throw new EingabeFehler('Nicht gefunden.', 404);
      return sendeJson(res, 200, programminfo());
    }

    // Wunsch-Chat: sendet Text ins Internet und kostet, daher nur aus der Oberfläche
    if (pfad === '/api/wunsch' && methode === 'GET') return sendeJson(res, 200, wunsch.status());
    if (pfad === '/api/wunsch' && methode === 'POST') {
      nurVomProgramm(req);
      return sendeJson(res, 200, await wunsch.sende((await leseJson(req)).verlauf));
    }
    if (pfad === '/api/wunsch/diktat' && methode === 'POST') {
      nurVomProgramm(req);
      starteDiktat();
      return sendeJson(res, 200, { ok: true });
    }

    // Online-Abgleich
    if (pfad === '/api/abgleich' && methode === 'GET') return sendeJson(res, 200, abgleich.status());
    if (pfad === '/api/abgleich/zugang' && methode === 'PUT') {
      const e = await leseJson(req);
      return sendeJson(res, 200, abgleich.setzeZugang(e.url, e.schluessel));
    }
    if (pfad === '/api/abgleich/anmelden' && methode === 'POST') {
      const e = await leseJson(req);
      return sendeJson(res, 200, await abgleich.anmelden(e.email, e.passwort));
    }
    if (pfad === '/api/abgleich/abmelden' && methode === 'POST') return sendeJson(res, 200, await abgleich.abmelden());
    if (pfad === '/api/abgleich/modus' && methode === 'PUT') {
      return sendeJson(res, 200, await abgleich.setzeModus((await leseJson(req)).modus));
    }
    if (pfad === '/api/abgleich/jetzt' && methode === 'POST') return sendeJson(res, 200, await abgleich.jetzt());
    if (pfad === '/api/abgleich/pruefen' && methode === 'POST') return sendeJson(res, 200, await abgleich.pruefeVollstaendig());
    if (pfad === '/api/abgleich/uebernehmen' && methode === 'POST') {
      // Ersetzt die Daten hier; nur aus der Oberfläche heraus nach Rückfrage.
      nurVomProgramm(req);
      zuletztGeloescht = null;
      return sendeJson(res, 200, await abgleich.uebernehmeCloud());
    }
    if (pfad === '/api/abgleich/konflikte' && methode === 'GET') return sendeJson(res, 200, abgleich.konflikte());
    if (pfad === '/api/abgleich/konflikte' && methode === 'POST') {
      const e = await leseJson(req);
      const status = await abgleich.loese(e.uid, e.wahl);
      zuletztGeloescht = null;
      return sendeJson(res, 200, { status, konflikte: abgleich.konflikte() });
    }

    // Speicherort, Speichern und Import
    if (pfad === '/api/speicherort' && methode === 'GET') return sendeJson(res, 200, speicherort());
    if (pfad === '/api/speicherort' && methode === 'PUT') {
      const ziel = ordnerAusEingabe((await leseJson(req)).ordner);
      // Gleich speichern: Danach liegen Datenbank und Excel-Datei sichtbar im neuen Ordner.
      if (await abgleich.exklusiv(() => wechsleOrdner(ziel))) return sendeJson(res, 200, await speichere());
      return sendeJson(res, 200, speicherort());
    }
    if (pfad === '/api/speicherort/pruefen' && methode === 'POST') {
      return sendeJson(res, 200, pruefeOrdner(ordnerAusEingabe((await leseJson(req)).ordner)));
    }
    if (pfad === '/api/speicherort/dialog' && methode === 'POST') {
      nurVomProgramm(req);
      return sendeJson(res, 200, { ordner: await ordnerDialog() });
    }
    if (pfad === '/api/speicherort/explorer' && methode === 'POST') {
      nurVomProgramm(req);
      if (process.platform === 'win32') spawn('explorer.exe', [ordner], { detached: true, stdio: 'ignore' }).unref();
      return sendeJson(res, 200, { ok: true });
    }
    if (pfad === '/api/autosave' && methode === 'PUT') {
      const minuten = Number((await leseJson(req)).minuten);
      if (!(AUTOSAVE_STUFEN as readonly number[]).includes(minuten)) throw new EingabeFehler('Ungültige Auswahl.');
      konfig.autosaveMinuten = minuten;
      speichereKonfig(konfig);
      return sendeJson(res, 200, speicherort());
    }
    if (pfad === '/api/speichern' && methode === 'POST') return sendeJson(res, 200, await speichere());
    if (pfad === '/api/excel-vorlage' && methode === 'POST') return sendeJson(res, 200, await setzeVorlage(req));
    if (pfad === '/api/excel-vorlage' && methode === 'DELETE') return sendeJson(res, 200, entferneVorlage(req));
    if (pfad === '/api/import' && methode === 'POST') {
      const ergebnis = await importiere(req);
      aenderungVermerken();
      return sendeJson(res, 200, ergebnis);
    }

    // Mehrere Aufträge auf einmal löschen (Auswahl in der Tabelle). Das zuletzt
    // Gelöschte bleibt bis zum nächsten Löschen hier, damit es sich zurücknehmen lässt.
    if (pfad === '/api/auftraege/loeschen' && methode === 'POST') {
      zuletztGeloescht = loescheAuftraege(db, (await leseJson(req)).ids);
      aenderungVermerken();
      return sendeJson(res, 200, { anzahl: zuletztGeloescht.length });
    }
    if (pfad === '/api/auftraege/wiederherstellen' && methode === 'POST') {
      if (!zuletztGeloescht) throw new EingabeFehler('Es gibt nichts zum Wiederherstellen.', 409);
      const auftraege = stelleAuftraegeWiederHer(db, zuletztGeloescht);
      zuletztGeloescht = null;
      aenderungVermerken();
      return sendeJson(res, 200, { auftraege });
    }

    // Eigene Spalten: Die id ist keine Zahl ("eigen-…"), daher vor der Zerlegung unten.
    const eigene = /^\/api\/spalten(?:\/([^/]+))?$/.exec(pfad);
    if (eigene) {
      const spalteId = eigene[1];
      let ergebnis: unknown = null;
      if (methode === 'POST' && !spalteId) ergebnis = legeEigeneSpalteAn(db, await leseJson(req));
      if (methode === 'PUT' && spalteId) ergebnis = benenneEigeneSpalteUm(db, spalteId, (await leseJson(req)).titel);
      if (methode === 'DELETE' && spalteId) {
        // Mit Einträgen darin vorher den ganzen Stand sichern, wie beim Löschen eines Kunden.
        if (zaehleEintraegeInSpalte(db, spalteId) > 0) sichereDb(db, ordner, 'vor-spalte-loeschen');
        zuletztGeloescht = null;
        ergebnis = loescheEigeneSpalte(db, spalteId);
      }
      if (ergebnis == null) throw new EingabeFehler('Nicht gefunden.', 404);
      aenderungVermerken();
      return sendeJson(res, methode === 'POST' ? 201 : 200, ergebnis);
    }

    const [, , bereich, idText] = pfad.split('/'); // "", "api", bereich, id
    const id = idText === undefined ? undefined : Number(idText);
    if (id !== undefined && !Number.isInteger(id)) throw new EingabeFehler('Nicht gefunden.', 404);

    if (bereich === 'daten' && methode === 'GET') return sendeJson(res, 200, ladeDaten(db));

    if (bereich === 'version' && methode === 'GET') return sendeJson(res, 200, { version: VERSION });
    if (bereich === 'beenden' && methode === 'POST' && o.onBeenden && req.headers[NEUSTART_KOPF] === '1') {
      console.log('Ein neuerer Stand des Programms übernimmt. Dieses Fenster schließt sich.');
      res.once('finish', o.onBeenden);
      return sendeJson(res, 200, { ok: true });
    }

    // Ab hier ändert jede erfolgreiche Anfrage die Daten.
    const aendernd = methode !== 'GET';
    const antworte = (status: number, inhalt: unknown) => {
      if (aendernd) aenderungVermerken();
      sendeJson(res, status, inhalt);
    };

    if (bereich === 'bezahlstufen' && methode === 'PUT' && id === undefined) {
      return antworte(200, speichereBezahlstufen(db, (await leseJson(req)).stufen));
    }

    if (bereich === 'entfernte-spalten' && methode === 'PUT' && id === undefined) {
      return antworte(200, speichereEntfernteSpalten(db, await leseJson(req)));
    }

    if (bereich === 'kunden') {
      if (methode === 'POST' && id === undefined) return antworte(201, legeKundeAn(db, await leseJson(req)));
      if (methode === 'PUT' && id !== undefined) {
        const { vorher, ...eingabe } = await leseJson(req);
        return antworte(200, aendereKunde(db, id, eingabe, vorher));
      }
      if (methode === 'DELETE' && id !== undefined) {
        // Hängen Aufträge am Kunden, gehen sie mit; vorher den ganzen Stand sichern.
        if (zaehleAuftraegeVonKunde(db, id) > 0) sichereDb(db, ordner, 'vor-kunde-loeschen');
        zuletztGeloescht = null;
        return antworte(200, loescheKunde(db, id));
      }
    }

    if (bereich === 'auftraege') {
      if (methode === 'POST' && id === undefined) return antworte(201, legeAuftragAn(db, await leseJson(req)));
      if (methode === 'PUT' && id !== undefined) {
        const { vorher, ...eingabe } = await leseJson(req);
        return antworte(200, aendereAuftrag(db, id, eingabe, vorher));
      }
      if (methode === 'DELETE' && id !== undefined) {
        loescheAuftrag(db, id);
        return antworte(200, { ok: true });
      }
    }

    throw new EingabeFehler('Nicht gefunden.', 404);
  }

  const server = createServer((req, res) => {
    if (o.zugang && !zugangStimmt(req, o.zugang)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Nicht erlaubt.');
      return;
    }
    const pfad = new URL(req.url ?? '/', `http://${HOST}`).pathname;
    if (!pfad.startsWith('/api/')) {
      try {
        sendeDatei(res, pfad);
      } catch {
        res.writeHead(400).end();
      }
      return;
    }
    behandleApi(req, res, pfad).catch((fehler: unknown) => {
      if (fehler instanceof EingabeFehler || fehler instanceof DienstFehler) {
        return sendeJson(res, fehler.status, { fehler: fehler.message });
      }
      console.error(fehler);
      sendeJson(res, 500, { fehler: 'Interner Fehler. Details stehen im Protokoll des Programms.' });
    });
  });

  try {
    await new Promise<void>((fertig, fehlschlag) => {
      server.once('error', fehlschlag);
      server.listen(o.port, HOST, () => {
        server.off('error', fehlschlag);
        fertig();
      });
    });
  } catch (fehler) {
    clearInterval(autosaveUhr);
    await abgleich.schliesse();
    db.close();
    throw fehler;
  }

  const port = (server.address() as AddressInfo).port;
  console.log(`${PROGRAMMNAME} läuft auf Port ${port}, Datenordner: ${ordner}`);

  let geschlossen: Promise<void> | null = null;
  return {
    port,
    ordner: () => ordner,
    ungespeichert: () => aenderungen !== gespeichertBei,
    speichere,
    schliesse: () =>
      (geschlossen ??= (async () => {
        clearInterval(autosaveUhr);
        server.closeAllConnections();
        await new Promise((fertig) => server.close(fertig));
        // Ein laufendes Speichern und einen laufenden Abgleich erst zu Ende bringen.
        await speichertGerade?.catch(() => null);
        await abgleich.schliesse();
        db.close();
      })()),
  };
}

// Lokaler Server: liefert die Oberfläche aus und stellt die Daten unter /api bereit.
// Er lauscht nur auf 127.0.0.1, die Daten sind also nicht im Netzwerk erreichbar.
//
// Jede Änderung steht sofort in der Datenbank im Datenordner. "Speichern" (Knopf
// oder Auto-Save) legt zusätzlich eine Sicherungskopie und die Excel-Datei
// "Aufträge.xlsx" im Datenordner ab.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { getAsset, getAssetKeys } from 'node:sea';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseSync as Datenbank } from 'node:sqlite';
import type { Speicherergebnis, Speicherort } from '../shared/types.ts';
import { DB_DATEI, kopiereDb, oeffneDb, sichereDb, zaehleAuftraege } from './db.ts';
import { leseExcel, schreibeExcel, uebernimmExcel } from './excel.ts';
import {
  ALS_EXE,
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
  ladeDaten,
  legeAuftragAn,
  legeKundeAn,
  loescheAuftrag,
  loescheKunde,
  speichereBezahlstufen,
  zaehleAuftraegeVonKunde,
} from './repo.ts';

const PORT = Number(process.env.PORT ?? 5180);
const HOST = '127.0.0.1';
const WEB_ORDNER = join(PROJEKT_ORDNER, 'dist');
const MAX_ANFRAGE_BYTES = 1_000_000;
const MAX_IMPORT_BYTES = 100_000_000;
const ADRESSE = `http://localhost:${PORT}`;
/** Excel-Kopie, die beim Speichern im Datenordner entsteht */
const EXCEL_DATEI = 'Aufträge.xlsx';
/**
 * Als Exe und mit --oeffnen (so startet start.bat) öffnet sich die Oberfläche gleich im Browser;
 * --ohne-browser verhindert das, etwa beim Start im Hintergrund.
 */
const BROWSER_OEFFNEN =
  (ALS_EXE || process.argv.includes('--oeffnen')) && !process.argv.includes('--ohne-browser');

if (ALS_EXE) process.title = PROGRAMMNAME;

/**
 * Kennung des Programmstands: ändert sich, sobald sich Server oder Rechenregeln
 * ändern. Daran erkennt ein neuer Start, ob der laufende Server veraltet ist.
 * Die Exe bekommt sie beim Bauen mit.
 */
const VERSION =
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
const NEUSTART_KOPF = 'x-auftragsverwaltung-neustart';
const EIGENER_KOPF = 'x-auftragsverwaltung';

function oeffneBrowser(): void {
  if (process.platform !== 'win32') return;
  spawn('cmd', ['/c', 'start', '', ADRESSE], { detached: true, stdio: 'ignore' }).unref();
}

/** Bricht mit einer Meldung ab. Als Exe bleibt das Fenster offen, damit man sie lesen kann. */
function abbrechen(meldung: string): never {
  console.error(`\n${meldung}`);
  if (ALS_EXE) {
    console.error('\nDieses Fenster kann jetzt geschlossen werden.');
    try {
      readFileSync(0);
    } catch {
      // keine Eingabe möglich
    }
  }
  process.exit(1);
}

// ---------- Datenordner und Datenbank ----------

const konfig = ladeKonfig();
let ordner = startOrdner(konfig);
/** Meldung für die Oberfläche, wenn der gewählte Ordner beim Start nicht erreichbar war */
let startWarnung: string | null = null;

function oeffneImOrdner(o: string): Datenbank {
  return oeffneDb(join(o, DB_DATEI));
}

let db: Datenbank;
try {
  db = oeffneImOrdner(ordner);
} catch (fehler) {
  if (FESTER_ORDNER || !konfig.datenordner) {
    abbrechen(`Die Datenbank in ${ordner} lässt sich nicht öffnen: ${String(fehler)}`);
  }
  // Gewählter Ordner nicht erreichbar (z. B. USB-Stick abgezogen): vorerst im Standardordner arbeiten.
  startWarnung =
    `Der gewählte Datenordner „${ordner}“ war beim Start nicht erreichbar. ` +
    'Bis er wieder da ist, arbeitet das Programm im Standardordner.';
  console.error(startWarnung);
  ordner = standardOrdner();
  db = oeffneImOrdner(ordner);
}

const tagessicherung = sichereDb(db, ordner, 'tag');
if (tagessicherung) console.log(`Tagessicherung angelegt: ${tagessicherung}`);

// ---------- Speichern und Auto-Save ----------

/** Zählt Änderungen; ungespeichert, solange der Zähler weiter ist als beim letzten Speichern */
let aenderungen = 0;
let gespeichertBei = 0;
let ungespeichertSeit: number | null = null;
let zuletztGespeichert: string | null = null;
let speichertGerade: Promise<Speicherergebnis> | null = null;

function aenderungVermerken(): void {
  aenderungen += 1;
  ungespeichertSeit ??= Date.now();
}

function speicherort(): Speicherort {
  return {
    ordner,
    datenbank: join(ordner, DB_DATEI),
    excelDatei: EXCEL_DATEI,
    fest: FESTER_ORDNER != null,
    autosaveMinuten: konfig.autosaveMinuten,
    autosaveStufen: [...AUTOSAVE_STUFEN],
    zuletztGespeichert,
    ungespeichert: aenderungen !== gespeichertBei,
    kannOrdnerWaehlen: process.platform === 'win32',
    warnung: startWarnung,
  };
}

/** Sicherungskopie der Datenbank und Excel-Datei in den Datenordner schreiben */
function speichere(): Promise<Speicherergebnis> {
  speichertGerade ??= (async (): Promise<Speicherergebnis> => {
    const stand = aenderungen;
    const sicherung = sichereDb(db, ordner, 'gespeichert');
    const excel = join(ordner, EXCEL_DATEI);
    let warnung: string | null = null;
    try {
      await schreibeExcel(ladeDaten(db), excel);
    } catch (fehler) {
      const code = (fehler as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw fehler;
      warnung = `„${EXCEL_DATEI}“ ist gerade geöffnet (z. B. in Excel) und wurde nicht überschrieben. Die Datei schließen und noch einmal speichern.`;
    }
    zuletztGespeichert = new Date().toISOString();
    if (!warnung) {
      gespeichertBei = stand;
      if (aenderungen === stand) ungespeichertSeit = null;
    }
    return { ...speicherort(), excel: warnung ? null : excel, sicherung, hinweis: warnung };
  })().finally(() => {
    speichertGerade = null;
  });
  return speichertGerade;
}

setInterval(() => {
  const minuten = konfig.autosaveMinuten;
  if (!minuten || ungespeichertSeit == null || Date.now() - ungespeichertSeit < minuten * 60_000) return;
  speichere().then(
    (e) => console.log(`Automatisch gespeichert${e.hinweis ? ` (${e.hinweis})` : ''}.`),
    (fehler: unknown) => console.error('Auto-Save fehlgeschlagen:', fehler),
  );
}, 20_000).unref();

// ---------- Datenordner wechseln ----------

function ordnerAusEingabe(wert: unknown): string {
  const text = String(wert ?? '')
    .trim()
    .replace(/^"(.*)"$/, '$1');
  if (!text || !isAbsolute(text)) throw new EingabeFehler('Bitte einen vollständigen Ordnerpfad angeben, z. B. D:\\Auftragsverwaltung.');
  return resolve(text);
}

const gleicherOrdner = (a: string, b: string) =>
  process.platform === 'win32' ? resolve(a).toLowerCase() === resolve(b).toLowerCase() : resolve(a) === resolve(b);

/** Was beim Wechsel passieren würde: liegen im Ordner schon Daten? */
function pruefeOrdner(ziel: string): { ordner: string; vorhanden: boolean; auftraege: number | null; aktuell: boolean } {
  const datei = join(ziel, DB_DATEI);
  if (!existsSync(datei)) return { ordner: ziel, vorhanden: false, auftraege: null, aktuell: gleicherOrdner(ziel, ordner) };
  let fremde: DatabaseSync | null = null;
  try {
    fremde = new DatabaseSync(datei, { readOnly: true });
    const auftraege = (fremde.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number }).n;
    return { ordner: ziel, vorhanden: true, auftraege, aktuell: gleicherOrdner(ziel, ordner) };
  } catch {
    throw new EingabeFehler(`Im Ordner liegt eine Datei „${DB_DATEI}“, die sich nicht als Datenbank öffnen lässt.`);
  } finally {
    fremde?.close();
  }
}

/**
 * Wechselt den Datenordner. Liegen dort schon Daten, arbeitet das Programm mit
 * diesen weiter; sonst werden die aktuellen Daten dorthin kopiert. Der alte
 * Ordner bleibt unverändert.
 */
function wechsleOrdner(ziel: string): void {
  if (FESTER_ORDNER) throw new EingabeFehler('Der Datenordner ist für diesen Start fest vorgegeben.', 409);
  if (gleicherOrdner(ziel, ordner)) return;
  const { vorhanden } = pruefeOrdner(ziel);
  const datei = join(ziel, DB_DATEI);
  try {
    if (!vorhanden) kopiereDb(db, datei);
  } catch (fehler) {
    throw new EingabeFehler(`In „${ziel}“ kann nicht geschrieben werden (${(fehler as Error).message}).`);
  }
  const neu = oeffneDb(datei);
  db.close();
  db = neu;
  ordner = ziel;
  startWarnung = null;
  konfig.datenordner = ziel;
  speichereKonfig(konfig);
  // Im neuen Ordner gibt es noch keine Excel-Kopie dieses Stands.
  aenderungVermerken();
  console.log(`Datenordner jetzt: ${ordner}`);
}

/** Öffnet das Auswahlfenster von Windows für einen Ordner; null, wenn abgebrochen wurde. */
let dialogOffen = false;
function ordnerDialog(start: string): Promise<string | null> {
  if (process.platform !== 'win32') throw new EingabeFehler('Das Auswahlfenster gibt es nur unter Windows.', 409);
  if (dialogOffen) throw new EingabeFehler('Das Auswahlfenster ist schon offen.', 409);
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
$dialog.Description = 'Ordner für die Daten von Auftragsverwaltung wählen'
$dialog.ShowNewFolderButton = $true
if ($env:AUFTRAGSVERWALTUNG_START -and (Test-Path -LiteralPath $env:AUFTRAGSVERWALTUNG_START)) { $dialog.SelectedPath = $env:AUFTRAGSVERWALTUNG_START }
$ergebnis = $dialog.ShowDialog($besitzer)
$besitzer.Close()
if ($ergebnis -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
`;
  dialogOffen = true;
  return new Promise<string | null>((fertig, fehlschlag) => {
    const prozess = spawn(
      'powershell',
      ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(skript, 'utf16le').toString('base64')],
      { env: { ...process.env, AUFTRAGSVERWALTUNG_START: start }, windowsHide: true },
    );
    let ausgabe = '';
    prozess.stdout.setEncoding('utf8').on('data', (t: string) => (ausgabe += t));
    prozess.on('error', fehlschlag);
    prozess.on('close', (code) => {
      if (code === 0) fertig(ausgabe.trim() || null);
      else fehlschlag(new Error(`Auswahlfenster beendet mit Code ${code}`));
    });
  }).finally(() => {
    dialogOffen = false;
  });
}

// ---------- HTTP ----------

const INHALTSTYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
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
  const sicherung = vorhanden > 0 ? sichereDb(db, ordner, 'vor-import') : null;
  const ergebnis = uebernimmExcel(db, inhalt);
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

async function behandleApi(req: IncomingMessage, res: ServerResponse, pfad: string): Promise<void> {
  const methode = req.method ?? 'GET';

  // Speicherort, Speichern und Import
  if (pfad === '/api/speicherort' && methode === 'GET') return sendeJson(res, 200, speicherort());
  if (pfad === '/api/speicherort' && methode === 'PUT') {
    wechsleOrdner(ordnerAusEingabe((await leseJson(req)).ordner));
    return sendeJson(res, 200, speicherort());
  }
  if (pfad === '/api/speicherort/pruefen' && methode === 'POST') {
    return sendeJson(res, 200, pruefeOrdner(ordnerAusEingabe((await leseJson(req)).ordner)));
  }
  if (pfad === '/api/speicherort/dialog' && methode === 'POST') {
    nurVomProgramm(req);
    return sendeJson(res, 200, { ordner: await ordnerDialog(ordner) });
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
  if (pfad === '/api/import' && methode === 'POST') {
    const ergebnis = await importiere(req);
    aenderungVermerken();
    return sendeJson(res, 200, ergebnis);
  }

  const [, , bereich, idText] = pfad.split('/'); // "", "api", bereich, id
  const id = idText === undefined ? undefined : Number(idText);
  if (id !== undefined && !Number.isInteger(id)) throw new EingabeFehler('Nicht gefunden.', 404);

  if (bereich === 'daten' && methode === 'GET') return sendeJson(res, 200, ladeDaten(db));

  if (bereich === 'version' && methode === 'GET') return sendeJson(res, 200, { version: VERSION });
  if (bereich === 'beenden' && methode === 'POST' && req.headers[NEUSTART_KOPF] === '1') {
    console.log('Ein neuerer Stand des Programms übernimmt. Dieses Fenster schließt sich.');
    res.once('finish', beende);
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

  if (bereich === 'kunden') {
    if (methode === 'POST' && id === undefined) return antworte(201, legeKundeAn(db, await leseJson(req)));
    if (methode === 'PUT' && id !== undefined) return antworte(200, aendereKunde(db, id, await leseJson(req)));
    if (methode === 'DELETE' && id !== undefined) {
      // Hängen Aufträge am Kunden, gehen sie mit; vorher den ganzen Stand sichern.
      if (zaehleAuftraegeVonKunde(db, id) > 0) sichereDb(db, ordner, 'vor-kunde-loeschen');
      return antworte(200, loescheKunde(db, id));
    }
  }

  if (bereich === 'auftraege') {
    if (methode === 'POST' && id === undefined) return antworte(201, legeAuftragAn(db, await leseJson(req)));
    if (methode === 'PUT' && id !== undefined) return antworte(200, aendereAuftrag(db, id, await leseJson(req)));
    if (methode === 'DELETE' && id !== undefined) {
      loescheAuftrag(db, id);
      return antworte(200, { ok: true });
    }
  }

  throw new EingabeFehler('Nicht gefunden.', 404);
}

/** Dateien der Oberfläche: aus dist/ oder, als Exe, aus der Exe selbst */
const EXE_DATEIEN = ALS_EXE ? new Set(getAssetKeys()) : null;

function webDatei(pfad: string): { inhalt: Buffer; endung: string; dauerhaft: boolean } | null {
  const relativ = decodeURIComponent(pfad).replace(/^\/+/, '') || 'index.html';
  if (EXE_DATEIEN) {
    const schluessel = EXE_DATEIEN.has(`web/${relativ}`) ? `web/${relativ}` : 'web/index.html';
    return {
      inhalt: Buffer.from(getAsset(schluessel)),
      endung: extname(schluessel),
      dauerhaft: schluessel.startsWith('web/assets/'),
    };
  }
  if (!existsSync(WEB_ORDNER)) return null;
  // Pfade außerhalb von dist/ ablehnen (z. B. /../data/auftragsverwaltung.db).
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

const server = createServer((req, res) => {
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
    if (fehler instanceof EingabeFehler) return sendeJson(res, fehler.status, { fehler: fehler.message });
    console.error(fehler);
    sendeJson(res, 500, { fehler: 'Interner Fehler. Details stehen im Programmfenster.' });
  });
});

async function laufendeVersion(): Promise<string | null> {
  try {
    const antwort = await fetch(`http://${HOST}:${PORT}/api/version`);
    return antwort.ok ? ((await antwort.json()) as { version: string }).version : null;
  } catch {
    return null;
  }
}

async function portFrei(): Promise<boolean> {
  return fetch(`http://${HOST}:${PORT}/api/version`).then(
    () => false,
    () => true,
  );
}

/**
 * Der Port ist belegt. Läuft dort derselbe Programmstand, wird nur das Fenster
 * geöffnet (zweiter Start per Doppelklick). Läuft ein älterer Stand, wird er
 * abgelöst, damit nach einem Update nicht unbemerkt der alte Server antwortet.
 */
let abgeloest = false;
async function portBelegt(): Promise<void> {
  const version = await laufendeVersion();
  if (version === VERSION) {
    console.log(`Das Programm läuft bereits auf ${ADRESSE}.`);
    if (BROWSER_OEFFNEN) oeffneBrowser();
    db.close();
    process.exit(0);
  }
  if (version === null || abgeloest) {
    db.close();
    abbrechen(
      `Auf ${ADRESSE} läuft schon ein Programm, das sich nicht ablösen lässt ` +
        '(z. B. ein älteres Auftragsverwaltung-Fenster). Bitte dieses schließen und neu starten.',
    );
  }
  console.log('Ein älterer Stand des Programms läuft noch und wird abgelöst ...');
  await fetch(`http://${HOST}:${PORT}/api/beenden`, { method: 'POST', headers: { [NEUSTART_KOPF]: '1' } }).catch(
    () => null,
  );
  for (let versuch = 0; versuch < 50 && !(await portFrei()); versuch++) {
    await new Promise((weiter) => setTimeout(weiter, 100));
  }
  abgeloest = true;
  server.listen(PORT, HOST);
}

server.on('error', (fehler: NodeJS.ErrnoException) => {
  if (fehler.code !== 'EADDRINUSE') throw fehler;
  void portBelegt();
});

server.on('listening', () => {
  console.log(`${PROGRAMMNAME} läuft auf ${ADRESSE}`);
  console.log(`Datenordner: ${ordner}`);
  if (ALS_EXE) console.log(`Einstellungen: ${KONFIG_PFAD}`);
  console.log('Dieses Fenster offen lassen, solange das Programm benutzt wird.');
  if (BROWSER_OEFFNEN) oeffneBrowser();
});

server.listen(PORT, HOST);

function beende(): void {
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', beende);
process.on('SIGTERM', beende);

// Nicht mehr gebrauchte Hilfsdateien eines abgebrochenen Speicherns aufräumen
const reste = join(ordner, `${EXCEL_DATEI}.speichern`);
if (existsSync(reste)) {
  try {
    unlinkSync(reste);
  } catch {
    // bleibt liegen, schadet nicht
  }
}

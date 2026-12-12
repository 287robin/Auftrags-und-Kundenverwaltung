// Lokaler Server: liefert die Oberfläche aus und stellt die Daten unter /api bereit.
// Er lauscht nur auf 127.0.0.1, die Daten sind also nicht im Netzwerk erreichbar.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { DB_PFAD, PROJEKT_ORDNER, oeffneDb, sichereDb } from './db.ts';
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
const ADRESSE = `http://localhost:${PORT}`;
/** Mit --oeffnen (so startet start.bat) wird die Oberfläche gleich im Browser geöffnet. */
const BROWSER_OEFFNEN = process.argv.includes('--oeffnen');

/**
 * Kennung des Programmstands: ändert sich, sobald sich Server oder Rechenregeln
 * ändern. Daran erkennt ein neuer Start, ob der laufende Server veraltet ist.
 */
const VERSION = (() => {
  const hash = createHash('sha256');
  for (const ordner of ['server', 'shared']) {
    for (const datei of readdirSync(join(PROJEKT_ORDNER, ordner)).filter((f) => f.endsWith('.ts')).sort()) {
      hash.update(`${ordner}/${datei}\0`).update(readFileSync(join(PROJEKT_ORDNER, ordner, datei)));
    }
  }
  return hash.digest('hex').slice(0, 12);
})();

/**
 * Eigener Kopf für die Bitte, Platz zu machen. Browser müssen dafür erst eine
 * CORS-Vorabfrage stellen, die dieser Server nicht beantwortet – eine fremde
 * Webseite kann das Programm also nicht beenden.
 */
const NEUSTART_KOPF = 'x-auftragsverwaltung-neustart';

function oeffneBrowser(): void {
  if (process.platform !== 'win32') return;
  spawn('cmd', ['/c', 'start', '', ADRESSE], { detached: true, stdio: 'ignore' }).unref();
}

const db = oeffneDb();
const sicherung = sichereDb(db);
if (sicherung) console.log(`Tagessicherung angelegt: ${sicherung}`);

const INHALTSTYPEN: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function sendeJson(res: ServerResponse, status: number, inhalt: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(inhalt));
}

async function leseJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const teile: Buffer[] = [];
  let groesse = 0;
  for await (const teil of req) {
    groesse += (teil as Buffer).length;
    if (groesse > MAX_ANFRAGE_BYTES) throw new EingabeFehler('Anfrage zu groß.', 413);
    teile.push(teil as Buffer);
  }
  try {
    const inhalt: unknown = JSON.parse(Buffer.concat(teile).toString('utf8') || '{}');
    if (inhalt && typeof inhalt === 'object' && !Array.isArray(inhalt)) return inhalt as Record<string, unknown>;
  } catch {
    // fällt unten in die Fehlermeldung
  }
  throw new EingabeFehler('Ungültige Anfrage.');
}

async function behandleApi(req: IncomingMessage, res: ServerResponse, pfad: string): Promise<void> {
  const methode = req.method ?? 'GET';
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

  if (bereich === 'bezahlstufen' && methode === 'PUT' && id === undefined) {
    return sendeJson(res, 200, speichereBezahlstufen(db, (await leseJson(req)).stufen));
  }

  if (bereich === 'kunden') {
    if (methode === 'POST' && id === undefined) return sendeJson(res, 201, legeKundeAn(db, await leseJson(req)));
    if (methode === 'PUT' && id !== undefined) return sendeJson(res, 200, aendereKunde(db, id, await leseJson(req)));
    if (methode === 'DELETE' && id !== undefined) {
      // Hängen Aufträge am Kunden, gehen sie mit; vorher den ganzen Stand sichern.
      if (zaehleAuftraegeVonKunde(db, id) > 0) {
        sichereDb(db, `vor-kunde-loeschen-${new Date().toISOString().replace(/[:.]/g, '-')}`);
      }
      return sendeJson(res, 200, loescheKunde(db, id));
    }
  }

  if (bereich === 'auftraege') {
    if (methode === 'POST' && id === undefined) return sendeJson(res, 201, legeAuftragAn(db, await leseJson(req)));
    if (methode === 'PUT' && id !== undefined) return sendeJson(res, 200, aendereAuftrag(db, id, await leseJson(req)));
    if (methode === 'DELETE' && id !== undefined) {
      loescheAuftrag(db, id);
      return sendeJson(res, 200, { ok: true });
    }
  }

  throw new EingabeFehler('Nicht gefunden.', 404);
}

function sendeDatei(res: ServerResponse, pfad: string): void {
  if (!existsSync(WEB_ORDNER)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Die Oberfläche wurde noch nicht gebaut. Bitte zuerst "npm run build" ausführen.');
    return;
  }
  // Pfade außerhalb von dist/ ablehnen (z. B. /../data/auftragsverwaltung.db).
  let datei = normalize(join(WEB_ORDNER, decodeURIComponent(pfad)));
  if (datei !== WEB_ORDNER && !datei.startsWith(WEB_ORDNER + sep)) {
    res.writeHead(403).end();
    return;
  }
  if (!existsSync(datei) || statSync(datei).isDirectory()) datei = join(WEB_ORDNER, 'index.html');

  const endung = extname(datei);
  res.writeHead(200, {
    'Content-Type': INHALTSTYPEN[endung] ?? 'application/octet-stream',
    // Dateien unter assets/ tragen einen Hash im Namen und dürfen lange gecacht werden.
    'Cache-Control': datei.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(readFileSync(datei));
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
    sendeJson(res, 500, { fehler: 'Interner Fehler. Details stehen im Serverfenster.' });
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
    console.error(
      `Auf ${ADRESSE} läuft schon ein Programm, das sich nicht ablösen lässt ` +
        '(z. B. ein älteres Auftragsverwaltung-Fenster). Bitte dieses schließen und neu starten.',
    );
    db.close();
    process.exit(1);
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
  console.log(`Auftragsverwaltung läuft auf ${ADRESSE}`);
  console.log(`Datenbank: ${DB_PFAD}`);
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

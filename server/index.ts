// Lokaler Server: liefert die Oberfläche aus und stellt die Daten unter /api bereit.
// Er lauscht nur auf 127.0.0.1, die Daten sind also nicht im Netzwerk erreichbar.

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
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
} from './repo.ts';

const PORT = Number(process.env.PORT ?? 5180);
const HOST = '127.0.0.1';
const WEB_ORDNER = join(PROJEKT_ORDNER, 'dist');
const MAX_ANFRAGE_BYTES = 1_000_000;
const ADRESSE = `http://localhost:${PORT}`;
/** Mit --oeffnen (so startet start.bat) wird die Oberfläche gleich im Browser geöffnet. */
const BROWSER_OEFFNEN = process.argv.includes('--oeffnen');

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

  if (bereich === 'kunden') {
    if (methode === 'POST' && id === undefined) return sendeJson(res, 201, legeKundeAn(db, await leseJson(req)));
    if (methode === 'PUT' && id !== undefined) return sendeJson(res, 200, aendereKunde(db, id, await leseJson(req)));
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

server.on('error', (fehler: NodeJS.ErrnoException) => {
  if (fehler.code !== 'EADDRINUSE') throw fehler;
  // Zweiter Start per Doppelklick: Das Programm läuft schon, also nur das Fenster öffnen.
  console.log(`Das Programm läuft bereits auf ${ADRESSE}.`);
  if (BROWSER_OEFFNEN) oeffneBrowser();
  db.close();
  process.exit(0);
});

server.listen(PORT, HOST, () => {
  console.log(`Auftragsverwaltung läuft auf ${ADRESSE}`);
  console.log(`Datenbank: ${DB_PFAD}`);
  console.log('Dieses Fenster offen lassen, solange das Programm benutzt wird.');
  if (BROWSER_OEFFNEN) oeffneBrowser();
});

function beende(): void {
  server.close();
  db.close();
  process.exit(0);
}
process.on('SIGINT', beende);
process.on('SIGTERM', beende);

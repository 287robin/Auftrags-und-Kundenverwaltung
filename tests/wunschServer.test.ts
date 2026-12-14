// Wunsch-Chat im Programm: Der Server leitet an die Edge Function weiter. Hier
// läuft die echte Logik der Edge Function (chatFunktion) hinter einem kleinen
// HTTP-Server, nur Claude, Telegram und die Datenbank sind Attrappen.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chatFunktion } from '../supabase/functions/_shared/wunsch.ts';
import type { ClaudeAntwort } from '../supabase/functions/_shared/wunsch.ts';

const ordner = mkdtempSync(join(tmpdir(), 'auftragsverwaltung-wunsch-'));
process.env.AUFTRAGSVERWALTUNG_DATEN = join(ordner, 'daten');
process.env.AUFTRAGSVERWALTUNG_KONFIG = join(ordner, 'einstellungen.json');

const { ZUGANG_KOPF, starteServer } = await import('../server/server.ts');
const { erstelleWunschChat } = await import('../server/wunsch.ts');

const ZUGANG = 'geheim-0123456789';
const OEFFENTLICH = 'sb_publishable_test';

// ---------- Nachbau der Edge Function ----------

let naechsteAntwort: ClaudeAntwort = { art: 'text', text: 'Wo genau?' };
let grenzeErreicht = false;
const angefragt: Array<{ installation: string; verlauf: unknown; pfad: string }> = [];

const funktion = chatFunktion({
  oeffentlicheSchluessel: [OEFFENTLICH],
  rpc: async (name, argumente) => {
    if (name === 'wunsch_anfrage') return !grenzeErreicht;
    if (name === 'wunsch_einreichen') {
      angefragt.at(-1)!.installation = String(argumente.p_installation);
      return '11111111-2222-3333-4444-555555555555';
    }
    return null;
  },
  claude: async (a) => {
    angefragt.at(-1)!.verlauf = a.messages;
    return naechsteAntwort;
  },
  telegram: { sende: async () => 1, sendeBild: async () => {}, knoepfeAendern: async () => {}, beantworte: async () => {} },
  protokoll: () => {},
});

const edge = createServer(async (req, res) => {
  const teile: Buffer[] = [];
  for await (const teil of req) teile.push(teil as Buffer);
  const inhalt = Buffer.concat(teile);
  angefragt.push({ installation: JSON.parse(inhalt.toString('utf8')).installation, verlauf: null, pfad: req.url ?? '' });
  const r = await funktion(
    new Request(`http://localhost${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: inhalt,
    }),
  );
  res.writeHead(r.status, { 'Content-Type': 'application/json' });
  res.end(await r.text());
});

let server: Awaited<ReturnType<typeof starteServer>>;
const adresse = (pfad: string) => `http://127.0.0.1:${server.port}${pfad}`;

before(async () => {
  await new Promise<void>((fertig) => edge.listen(0, '127.0.0.1', fertig));
  const url = `http://127.0.0.1:${(edge.address() as AddressInfo).port}`;
  server = await starteServer({ port: 0, zugang: ZUGANG, wunschZiel: { url, schluessel: OEFFENTLICH } });
});

after(async () => {
  await server.schliesse();
  edge.closeAllConnections();
  await new Promise((fertig) => edge.close(fertig));
  rmSync(ordner, { recursive: true, force: true });
});

function sende(verlauf: unknown, vomProgramm = true) {
  return fetch(adresse('/api/wunsch'), {
    method: 'POST',
    headers: {
      [ZUGANG_KOPF]: ZUGANG,
      'Content-Type': 'application/json',
      ...(vomProgramm ? { 'x-auftragsverwaltung': '1' } : {}),
    },
    body: JSON.stringify({ verlauf }),
  });
}

test('meldet den Chat als verfügbar', async () => {
  const r = await fetch(adresse('/api/wunsch'), { headers: { [ZUGANG_KOPF]: ZUGANG } });
  const s = (await r.json()) as { verfuegbar: boolean; demo: boolean; diktat: boolean };
  assert.equal(s.verfuegbar, true);
  assert.equal(s.demo, false);
  assert.equal(s.diktat, process.platform === 'win32');
});

test('nur aus der Oberfläche: ohne eigenen Kopf geht nichts hinaus', async () => {
  const vorher = angefragt.length;
  assert.equal((await sende([{ rolle: 'kunde', text: 'Hallo' }], false)).status, 403);
  assert.equal((await fetch(adresse('/api/wunsch/diktat'), { method: 'POST', headers: { [ZUGANG_KOPF]: ZUGANG } })).status, 403);
  assert.equal(angefragt.length, vorher);
});

test('leitet den Verlauf weiter und gibt die Antwort zurück', async () => {
  naechsteAntwort = { art: 'text', text: 'Wo soll die Spalte stehen?' };
  const r = await sende([{ rolle: 'kunde', text: 'Ich hätte gern eine Spalte' }]);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { antwort: 'Wo soll die Spalte stehen?', eingereicht: false });
  const a = angefragt.at(-1)!;
  assert.equal(a.pfad, '/functions/v1/wunsch-chat');
  assert.deepEqual(a.verlauf, [{ role: 'user', content: 'Ich hätte gern eine Spalte' }]);
});

test('die Installation behält ihre Kennung', async () => {
  naechsteAntwort = { art: 'text', text: 'ok' };
  await sende([{ rolle: 'kunde', text: 'eins' }]);
  const erste = angefragt.at(-1)!.installation;
  await sende([{ rolle: 'kunde', text: 'zwei' }]);
  assert.equal(angefragt.at(-1)!.installation, erste);
  assert.match(erste, /^[0-9a-f-]{36}$/);
  const konfig = JSON.parse(readFileSync(process.env.AUFTRAGSVERWALTUNG_KONFIG!, 'utf8')) as { installation: string };
  assert.equal(konfig.installation, erste);
});

test('Einreichung kommt durch', async () => {
  naechsteAntwort = {
    art: 'einreichen',
    text: '',
    einreichung: {
      titel: 'Spalte',
      zusammenfassung: 'Eine Spalte mehr.',
      plan: ['Spalte ergänzen'],
      risiko: 'gering',
      risiko_grund: 'Nur Anzeige.',
      antwort: 'Eingereicht, danke!',
    },
  };
  const r = await sende([
    { rolle: 'kunde', text: 'Spalte' },
    { rolle: 'ki', text: 'Einreichen?' },
    { rolle: 'kunde', text: 'Ja' },
  ]);
  assert.deepEqual(await r.json(), { antwort: 'Eingereicht, danke!', eingereicht: true });
});

test('Fehler der Edge Function kommen als verständliche Meldung an', async () => {
  grenzeErreicht = true;
  const r = await sende([{ rolle: 'kunde', text: 'Hallo' }]);
  grenzeErreicht = false;
  assert.equal(r.status, 429);
  assert.match(((await r.json()) as { fehler: string }).fehler, /morgen/);
});

test('ungültiger Verlauf wird gar nicht erst gesendet', async () => {
  const vorher = angefragt.length;
  const r = await sende([{ rolle: 'ki', text: 'Ich fange an' }]);
  assert.equal(r.status, 400);
  assert.equal(angefragt.length, vorher);
});

test('ohne Verbindung oder ohne Einrichtung: klare Meldung', async () => {
  const ohneNetz = erstelleWunschChat({
    ziel: { url: 'http://127.0.0.1:9', schluessel: OEFFENTLICH },
    demo: false,
    installation: () => 'geraet-0001',
    betrieb: 'Test',
    version: '1.0.0',
    abruf: async () => {
      throw new TypeError('fetch failed');
    },
  });
  await assert.rejects(ohneNetz.sende([{ rolle: 'kunde', text: 'Hallo' }]), /Keine Verbindung/);

  const ohneZiel = erstelleWunschChat({ ziel: null, demo: false, installation: () => 'geraet-0001', betrieb: '', version: '' });
  assert.equal(ohneZiel.status().verfuegbar, false);
  await assert.rejects(ohneZiel.sende([{ rolle: 'kunde', text: 'Hallo' }]), /nicht eingerichtet/);
});

test('Demo-Modus antwortet ohne Netz und ohne Kennung anzulegen', async () => {
  let kennungAngefragt = false;
  const demo = erstelleWunschChat({
    ziel: null,
    demo: true,
    installation: () => {
      kennungAngefragt = true;
      return 'geraet-0001';
    },
    betrieb: '',
    version: '',
    abruf: async () => {
      throw new Error('darf nicht senden');
    },
  });
  assert.equal(demo.status().verfuegbar, true);
  assert.equal((await demo.sende([{ rolle: 'kunde', text: 'Hallo' }])).eingereicht, false);
  const zweite = await demo.sende([
    { rolle: 'kunde', text: 'Hallo' },
    { rolle: 'ki', text: 'Einreichen?' },
    { rolle: 'kunde', text: 'Ja' },
  ]);
  assert.equal(zweite.eingereicht, true);
  assert.equal(kennungAngefragt, false);
});

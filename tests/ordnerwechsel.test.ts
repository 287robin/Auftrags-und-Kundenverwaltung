// Datenordner wechseln wie über die Einstellungen: Die Daten ziehen mit um, und
// die Excel-Datei liegt gleich danach im neuen Ordner.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const ordner = mkdtempSync(join(tmpdir(), 'auftragsverwaltung-ordner-'));
const start = join(ordner, 'start');
const ziel = join(ordner, 'ziel');
const konfig = join(ordner, 'einstellungen.json');
writeFileSync(konfig, JSON.stringify({ datenordner: start }));
delete process.env.AUFTRAGSVERWALTUNG_DATEN;
process.env.AUFTRAGSVERWALTUNG_KONFIG = konfig;

const { ZUGANG_KOPF, starteServer } = await import('../server/server.ts');
type Server = Awaited<ReturnType<typeof starteServer>>;

const ZUGANG = 'geheim-0123456789';
let server: Server;
const adresse = (pfad: string) => `http://127.0.0.1:${server.port}${pfad}`;
const json = { [ZUGANG_KOPF]: ZUGANG, 'Content-Type': 'application/json' };

before(async () => {
  server = await starteServer({ port: 0, zugang: ZUGANG });
});

after(async () => {
  await server.schliesse();
  rmSync(ordner, { recursive: true, force: true });
});

test('neuer Datenordner: Daten ziehen mit, Excel-Datei liegt sofort dort', async () => {
  assert.equal(server.ordner(), start);
  await fetch(adresse('/api/kunden'), { method: 'POST', headers: json, body: JSON.stringify({ name: 'Muster GmbH' }) });

  const antwort = await fetch(adresse('/api/speicherort'), {
    method: 'PUT',
    headers: json,
    body: JSON.stringify({ ordner: ziel }),
  });
  assert.equal(antwort.status, 200);
  const ergebnis = (await antwort.json()) as { ordner: string; excel: string | null; ungespeichert: boolean };
  assert.equal(ergebnis.ordner, ziel);
  assert.equal(ergebnis.excel, join(ziel, 'Aufträge.xlsx'));
  assert.equal(ergebnis.ungespeichert, false);
  assert.ok(existsSync(join(ziel, 'Aufträge.xlsx')));
  assert.equal(JSON.parse(readFileSync(konfig, 'utf8')).datenordner, ziel);

  const daten = (await (await fetch(adresse('/api/daten'), { headers: json })).json()) as { kunden: { name: string }[] };
  assert.deepEqual(
    daten.kunden.map((k) => k.name),
    ['Muster GmbH'],
  );
});

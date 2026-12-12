// Startet den Server wie das Programmfenster: freier Port, Zugangsschlüssel,
// Daten in einem leeren Ordner auf Zeit.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const ordner = mkdtempSync(join(tmpdir(), 'auftragsverwaltung-test-'));
process.env.AUFTRAGSVERWALTUNG_DATEN = join(ordner, 'daten');
process.env.AUFTRAGSVERWALTUNG_KONFIG = join(ordner, 'einstellungen.json');

const { ZUGANG_KOPF, starteServer } = await import('../server/server.ts');
type Server = Awaited<ReturnType<typeof starteServer>>;

const ZUGANG = 'geheim-0123456789';
let server: Server;
const adresse = (pfad: string) => `http://127.0.0.1:${server.port}${pfad}`;
const mitZugang = { [ZUGANG_KOPF]: ZUGANG };

before(async () => {
  server = await starteServer({ port: 0, zugang: ZUGANG });
});

after(async () => {
  await server.schliesse();
  rmSync(ordner, { recursive: true, force: true });
});

test('ohne Zugangsschlüssel gibt es keine Daten', async () => {
  assert.equal((await fetch(adresse('/api/daten'))).status, 403);
  assert.equal((await fetch(adresse('/api/daten'), { headers: { [ZUGANG_KOPF]: 'falsch' } })).status, 403);
  assert.equal((await fetch(adresse('/'))).status, 403);
});

test('mit Zugangsschlüssel: leere Daten im neuen Ordner', async () => {
  const antwort = await fetch(adresse('/api/daten'), { headers: mitZugang });
  assert.equal(antwort.status, 200);
  const daten = (await antwort.json()) as { kunden: unknown[]; auftraege: unknown[] };
  assert.deepEqual([daten.kunden.length, daten.auftraege.length], [0, 0]);
  assert.equal(server.ordner(), process.env.AUFTRAGSVERWALTUNG_DATEN);
});

test('Änderungen gelten bis zum Speichern als ungespeichert', async () => {
  assert.equal(server.ungespeichert(), false);
  const antwort = await fetch(adresse('/api/kunden'), {
    method: 'POST',
    headers: { ...mitZugang, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Muster GmbH' }),
  });
  assert.equal(antwort.status, 201);
  assert.equal(server.ungespeichert(), true);
  const ergebnis = await server.speichere();
  assert.ok(ergebnis.excel?.endsWith('Aufträge.xlsx'));
  assert.equal(server.ungespeichert(), false);
});

test('ohne Programmfenster keine Updates', async () => {
  const info = (await (await fetch(adresse('/api/programm'), { headers: mitZugang })).json()) as Record<string, unknown>;
  assert.equal(info.fenster, false);
  assert.equal(info.update, null);
  const suchen = await fetch(adresse('/api/programm/update/suchen'), {
    method: 'POST',
    headers: { ...mitZugang, 'x-auftragsverwaltung': '1' },
  });
  assert.equal(suchen.status, 409);
});

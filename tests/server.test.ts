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

test('Aufträge aus der Tabelle löschen und mit Rückgängig zurückholen', async () => {
  const json = { ...mitZugang, 'Content-Type': 'application/json' };
  const post = (pfad: string, inhalt?: unknown) =>
    fetch(adresse(pfad), { method: 'POST', headers: json, body: inhalt === undefined ? undefined : JSON.stringify(inhalt) });
  const kunde = (await (await post('/api/kunden', { name: 'Löschtest GmbH' })).json()) as { id: number };
  const ids: number[] = [];
  for (const artikel of ['Felgen', 'Ventile']) {
    ids.push(((await (await post('/api/auftraege', { kundeId: kunde.id, artikel })).json()) as { id: number }).id);
  }
  const anzahl = async () =>
    ((await (await fetch(adresse('/api/daten'), { headers: mitZugang })).json()) as { auftraege: unknown[] }).auftraege
      .length;
  const vorher = await anzahl();

  const geloescht = await post('/api/auftraege/loeschen', { ids });
  assert.equal(geloescht.status, 200);
  assert.deepEqual(await geloescht.json(), { anzahl: 2 });
  assert.equal(await anzahl(), vorher - 2);

  const zurueck = await post('/api/auftraege/wiederherstellen');
  assert.equal(zurueck.status, 200);
  const { auftraege } = (await zurueck.json()) as { auftraege: { id: number }[] };
  assert.deepEqual(
    auftraege.map((a) => a.id),
    ids,
  );
  assert.equal(await anzahl(), vorher);

  // Nur einmal: Danach gibt es nichts mehr zurückzunehmen.
  assert.equal((await post('/api/auftraege/wiederherstellen')).status, 409);
});

test('Eigene Spalten über die Schnittstelle anlegen, umbenennen und löschen', async () => {
  const json = { ...mitZugang, 'Content-Type': 'application/json' };
  const anfrage = (methode: string, pfad: string, inhalt?: unknown) =>
    fetch(adresse(pfad), { method: methode, headers: json, body: inhalt === undefined ? undefined : JSON.stringify(inhalt) });

  const angelegt = await anfrage('POST', '/api/spalten', { titel: 'Kennzeichen', art: 'text' });
  assert.equal(angelegt.status, 201);
  const { spalte } = (await angelegt.json()) as { spalte: { id: string } };
  assert.match(spalte.id, /^eigen-[0-9a-z]+$/);

  const kunde = (await (await anfrage('POST', '/api/kunden', { name: 'Spaltentest GmbH' })).json()) as { id: number };
  const auftrag = (await (
    await anfrage('POST', '/api/auftraege', { kundeId: kunde.id, eigene: { [spalte.id]: 'W-12345' } })
  ).json()) as { eigene: Record<string, string> };
  assert.deepEqual(auftrag.eigene, { [spalte.id]: 'W-12345' });

  const umbenannt = await anfrage('PUT', `/api/spalten/${spalte.id}`, { titel: 'Kfz-Kennzeichen' });
  assert.equal(umbenannt.status, 200);
  assert.equal(((await umbenannt.json()) as { eigeneSpalten: { titel: string }[] }).eigeneSpalten[0].titel, 'Kfz-Kennzeichen');

  const geloescht = await anfrage('DELETE', `/api/spalten/${spalte.id}`);
  assert.deepEqual(await geloescht.json(), { eigeneSpalten: [], geleert: 1 });
  assert.equal((await anfrage('DELETE', `/api/spalten/${spalte.id}`)).status, 404);
  assert.equal((await anfrage('PATCH', '/api/spalten')).status, 404);
});

// Startet den Server wie das Programmfenster: freier Port, Zugangsschlüssel,
// Daten in einem leeren Ordner auf Zeit.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { baueVorlage } from './hilfen/excelVorlage.ts';
import type { Auftrag } from '../shared/types.ts';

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

test('Kopierter Auftrag wird als neuer Auftrag mit denselben Werten angelegt', async () => {
  const { alsNeuerAuftrag } = await import('../src/ablage.ts');
  const json = { ...mitZugang, 'Content-Type': 'application/json' };
  const anfrage = (methode: string, pfad: string, inhalt?: unknown) =>
    fetch(adresse(pfad), { method: methode, headers: json, body: inhalt === undefined ? undefined : JSON.stringify(inhalt) });

  const { spalte } = (await (await anfrage('POST', '/api/spalten', { titel: 'Kennzeichen', art: 'text' })).json()) as {
    spalte: { id: string };
  };
  const kunde = (await (await anfrage('POST', '/api/kunden', { name: 'Kopietest GmbH' })).json()) as { id: number };
  const anderer = (await (await anfrage('POST', '/api/kunden', { name: 'Zweiter Kunde' })).json()) as { id: number };
  const original = (await (
    await anfrage('POST', '/api/auftraege', {
      kundeId: kunde.id,
      datum: '2026-11-12',
      stk: 2,
      artikel: 'Viaroll Snow 3 225/45 R17 94 W',
      artikelLink: 'https://example.com/reifen',
      ekNetto: 66.22,
      vkNetto: 112.5,
      vkBrutto: 135,
      vkGesamtManuell: 260,
      bez: 'x',
      tel: '0660 000 1061',
      bestellung: 'Großhandel A',
      tel2: '01 234',
      lager: 'Regal 3',
      notiz: 'Montage am Freitag',
      eigene: { [spalte.id]: 'W-12345' },
    })
  ).json()) as Auftrag;

  const kopie = (await (await anfrage('POST', '/api/auftraege', alsNeuerAuftrag(original))).json()) as Auftrag;
  assert.notEqual(kopie.id, original.id);
  assert.ok(kopie.position > original.position, 'kommt ans Ende');
  const ohneNummer = ({ id: _id, position: _position, ...rest }: Auftrag) => rest;
  assert.deepEqual(ohneNummer(kopie), ohneNummer(original));

  // In der Kundenansicht eingefügt: gleicher Auftrag, anderer Kunde
  const fuerAnderen = (await (
    await anfrage('POST', '/api/auftraege', alsNeuerAuftrag(original, anderer.id))
  ).json()) as Auftrag;
  assert.deepEqual(ohneNummer(fuerAnderen), { ...ohneNummer(original), kundeId: anderer.id });

  await anfrage('DELETE', `/api/spalten/${spalte.id}`);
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

test('Entfernte Spalten über die Schnittstelle speichern', async () => {
  const json = { ...mitZugang, 'Content-Type': 'application/json' };
  const anfrage = (inhalt: unknown) =>
    fetch(adresse('/api/entfernte-spalten'), { method: 'PUT', headers: json, body: JSON.stringify(inhalt) });
  const daten = async () =>
    ((await (await fetch(adresse('/api/daten'), { headers: mitZugang })).json()) as { entfernteSpalten: unknown })
      .entfernteSpalten;

  assert.equal(await daten(), null);
  const leer = { auftraege: [], kunde: [] };
  const antwort = await anfrage({ neu: { auftraege: ['tel2'], kunde: [] }, vorher: leer });
  assert.equal(antwort.status, 200);
  assert.deepEqual(await daten(), { auftraege: ['tel2'], kunde: [] });
  assert.equal((await anfrage({ neu: 'kaputt' })).status, 400);
  await anfrage({ neu: leer, vorher: { auftraege: ['tel2'], kunde: [] } });
  assert.deepEqual(await daten(), leer);
});

test('Excel-Vorlage wählen: gespeichert wird danach als Kopie davon (.xlsm), entfernen geht zurück', async () => {
  const daten = server.ordner();
  const vorlage = (inhalt: Buffer, kopf: Record<string, string> = { 'x-auftragsverwaltung': '1' }) =>
    fetch(adresse('/api/excel-vorlage'), {
      method: 'POST',
      headers: { ...mitZugang, ...kopf, 'Content-Type': 'application/octet-stream' },
      body: new Uint8Array(inhalt),
    });
  const datei = await baueVorlage();

  assert.equal((await vorlage(datei, {})).status, 403);
  const falsch = await vorlage(await baueVorlage({ artikelTitel: 'Sonstiges' }));
  assert.equal(falsch.status, 400);
  assert.match(((await falsch.json()) as { fehler: string }).fehler, /Auftragstabelle/);
  assert.equal(existsSync(join(daten, 'Excel-Vorlage.xlsm')), false);

  const gewaehlt = await vorlage(datei);
  assert.equal(gewaehlt.status, 200);
  const ergebnis = (await gewaehlt.json()) as { excelDatei: string; excelVorlage: string; excel: string; hinweis: null };
  assert.deepEqual([ergebnis.excelDatei, ergebnis.excelVorlage, ergebnis.hinweis], ['Aufträge.xlsm', 'Excel-Vorlage.xlsm', null]);
  assert.equal(ergebnis.excel, join(daten, 'Aufträge.xlsm'));
  assert.ok(existsSync(join(daten, 'Excel-Vorlage.xlsm')));
  assert.ok(existsSync(join(daten, 'Aufträge.xlsm')));
  assert.ok((await server.speichere()).excel?.endsWith('Aufträge.xlsm'));

  const entfernt = await fetch(adresse('/api/excel-vorlage'), {
    method: 'DELETE',
    headers: { ...mitZugang, 'x-auftragsverwaltung': '1' },
  });
  assert.deepEqual(
    ((await entfernt.json()) as { excelDatei: string; excelVorlage: null }).excelVorlage,
    null,
  );
  assert.equal(existsSync(join(daten, 'Excel-Vorlage.xlsm')), false);
  assert.ok((await server.speichere()).excel?.endsWith('Aufträge.xlsx'));
});

// Online-Abgleich über die Schnittstelle des Servers, so wie die Oberfläche ihn
// bedient: einrichten, anmelden, abgleichen, Konflikt lösen. Ein zweites Gerät
// gleicht direkt über die Abgleich-Logik ab.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { AbgleichStatus, KonfliktAnzeige } from '../shared/abgleich.ts';
import type { Auftrag, Daten } from '../shared/types.ts';
import type { CloudAttrappe } from './hilfen/cloudAttrappe.ts';
import { speicherTresor, starteCloudAttrappe } from './hilfen/cloudAttrappe.ts';

const ordner = mkdtempSync(join(tmpdir(), 'abgleich-server-'));
process.env.AUFTRAGSVERWALTUNG_DATEN = join(ordner, 'daten');
process.env.AUFTRAGSVERWALTUNG_KONFIG = join(ordner, 'einstellungen.json');

const { ZUGANG_KOPF, starteServer } = await import('../server/server.ts');
const { gleicheAb, setzeModus } = await import('../server/abgleich.ts');
const { CloudVerbindung } = await import('../server/cloud.ts');
const { oeffneDb } = await import('../server/db.ts');
const repo = await import('../server/repo.ts');

const ZUGANG = 'geheim-abgleich-0123';
let cloud: CloudAttrappe;
let server: Awaited<ReturnType<typeof starteServer>>;

async function api<T>(pfad: string, methode = 'GET', inhalt?: unknown, kopf: Record<string, string> = {}): Promise<{ status: number; daten: T }> {
  const antwort = await fetch(`http://127.0.0.1:${server.port}/api/${pfad}`, {
    method: methode,
    headers: { [ZUGANG_KOPF]: ZUGANG, 'Content-Type': 'application/json', ...kopf },
    body: inhalt === undefined ? undefined : JSON.stringify(inhalt),
  });
  return { status: antwort.status, daten: (await antwort.json()) as T };
}

/** Zweites Gerät, das direkt abgleicht */
async function zweitesGeraet() {
  const db = oeffneDb(join(mkdtempSync(join(tmpdir(), 'abgleich-b-')), 'auftraege.db'));
  const verbindung = new CloudVerbindung({ url: cloud.url, schluessel: cloud.schluessel }, speicherTresor());
  await verbindung.anmelden('chef@beispiel.test', 'sicheres-passwort');
  setzeModus(db, 'voll');
  return { db, lauf: () => gleicheAb(db, verbindung, { geraet: 'B', sichere: () => {} }) };
}

before(async () => {
  cloud = await starteCloudAttrappe();
  await cloud.konto('chef@beispiel.test', 'sicheres-passwort');
  // Ohne Vorgabe aus marke/cloud.json, damit der Test auf jedem Rechner gleich läuft.
  server = await starteServer({ port: 0, zugang: ZUGANG, cloudVorgabe: null });
});

after(async () => {
  await server?.schliesse();
  await cloud?.schliesse();
  rmSync(ordner, { recursive: true, force: true });
});

test('Einrichten: Adresse prüfen, anmelden, Passwort wird nirgends gespeichert', async () => {
  let s = (await api<AbgleichStatus>('abgleich')).daten;
  assert.equal(s.eingerichtet, false);
  assert.equal(s.modus, 'aus');

  const falsch = await api<{ fehler: string }>('abgleich/zugang', 'PUT', { url: 'http://beispiel.test', schluessel: 'x' });
  assert.equal(falsch.status, 400);
  // Die Attrappe läuft auf http://127.0.0.1 – das ist nur für den eigenen Rechner erlaubt.
  s = (await api<AbgleichStatus>('abgleich/zugang', 'PUT', { url: cloud.url, schluessel: cloud.schluessel })).daten;
  assert.equal(s.eingerichtet, true);

  const ohne = await api<{ fehler: string }>('abgleich/anmelden', 'POST', { email: 'chef@beispiel.test', passwort: 'falsch' });
  assert.equal(ohne.status, 400);
  assert.match(ohne.daten.fehler, /Passwort/);
  s = (await api<AbgleichStatus>('abgleich/anmelden', 'POST', { email: 'chef@beispiel.test', passwort: 'sicheres-passwort' })).daten;
  assert.equal(s.angemeldet, 'chef@beispiel.test');

  const konfig = readFileSync(process.env.AUFTRAGSVERWALTUNG_KONFIG!, 'utf8');
  assert.match(konfig, /"url"/);
  for (const datei of readdirSync(ordner, { recursive: true }) as string[]) {
    if (/\.(json|db|bin)$/.test(datei)) {
      assert.doesNotMatch(readFileSync(join(ordner, datei)).toString('latin1'), /sicheres-passwort/, datei);
    }
  }
  // Während der Abgleich läuft, bleibt die Adresse, wie sie ist.
  await api('abgleich/modus', 'PUT', { modus: 'probelauf' });
  assert.equal((await api('abgleich/zugang', 'PUT', { url: cloud.url, schluessel: cloud.schluessel })).status, 409);
  await api('abgleich/modus', 'PUT', { modus: 'aus' });
});

test('Voller Abgleich über den Server: hochladen, holen, Konflikt lösen', async () => {
  const kunde = (await api<{ id: number }>('kunden', 'POST', { name: 'Muster Max' })).daten;
  const auftrag = (
    await api<Auftrag>('auftraege', 'POST', { kundeId: kunde.id, artikel: 'Reifen', stk: 4, ekNetto: 95.106, vkBrutto: 150 })
  ).daten;
  let s = (await api<AbgleichStatus>('abgleich/modus', 'PUT', { modus: 'voll' })).daten;
  assert.equal(s.modus, 'voll');
  s = (await api<AbgleichStatus>('abgleich/jetzt', 'POST')).daten;
  assert.equal(s.fehler, null);
  assert.equal(s.offen, 0);
  assert.equal(s.verbunden, true);
  assert.ok(s.pruefung?.sauber, s.pruefung?.text);

  // Ein zweites Gerät holt alles und ändert den Preis
  const b = await zweitesGeraet();
  await b.lauf();
  const amB = repo.ladeDaten(b.db).auftraege[0];
  assert.equal(amB.ekNetto, 95.106);
  repo.aendereAuftrag(b.db, amB.id, { ...amB, vkBrutto: 160 });
  await b.lauf();

  const standVorher = s.datenStand;
  s = (await api<AbgleichStatus>('abgleich/jetzt', 'POST')).daten;
  assert.ok(s.datenStand > standVorher, 'die Oberfläche erfährt, dass sie neu laden muss');
  const daten = (await api<Daten>('daten')).daten;
  assert.equal(daten.auftraege[0].vkBrutto, 160);

  // Ein Fenster, das noch 150 zeigt, ändert die Stückzahl: der neue Preis bleibt.
  const { id: _id, position: _p, ...vorher } = auftrag;
  const r = await api<Auftrag>(`auftraege/${auftrag.id}`, 'PUT', { ...vorher, stk: 2, vorher });
  assert.equal(r.status, 200);
  assert.deepEqual([r.daten.stk, r.daten.vkBrutto], [2, 160]);
  // Dasselbe Fenster will den Preis ändern: abgelehnt, nichts gespeichert.
  const doppelt = await api<{ fehler: string }>(`auftraege/${auftrag.id}`, 'PUT', { ...vorher, vkBrutto: 155, vorher });
  assert.equal(doppelt.status, 409);
  assert.match(doppelt.daten.fehler, /VK inkl\./);

  // Konflikt: beide ändern die Notiz verschieden
  await api('abgleich/jetzt', 'POST');
  await b.lauf();
  const nochmalB = repo.ladeDaten(b.db).auftraege[0];
  repo.aendereAuftrag(b.db, nochmalB.id, { ...nochmalB, notiz: 'von B' });
  await b.lauf();
  const hier = (await api<Daten>('daten')).daten.auftraege[0];
  await api(`auftraege/${hier.id}`, 'PUT', { ...hier, notiz: 'von hier' });
  s = (await api<AbgleichStatus>('abgleich/jetzt', 'POST')).daten;
  assert.equal(s.konflikte, 1);
  const konflikte = (await api<KonfliktAnzeige[]>('abgleich/konflikte')).daten;
  assert.deepEqual(konflikte[0].felder, [{ feld: 'notiz', titel: 'Notiz', lokal: 'von hier', cloud: 'von B' }]);
  const geloest = await api<{ status: AbgleichStatus; konflikte: KonfliktAnzeige[] }>('abgleich/konflikte', 'POST', {
    uid: konflikte[0].uid,
    wahl: { notiz: 'cloud' },
  });
  assert.equal(geloest.status, 200);
  assert.deepEqual(geloest.daten.konflikte, []);
  s = (await api<AbgleichStatus>('abgleich/jetzt', 'POST')).daten;
  assert.equal(s.konflikte, 0);
  assert.ok(s.pruefung?.sauber, s.pruefung?.text);
  assert.equal((await api<Daten>('daten')).daten.auftraege[0].notiz, 'von B');

  const pruefung = (await api<{ sauber: boolean; text: string }>('abgleich/pruefen', 'POST')).daten;
  assert.ok(pruefung.sauber, pruefung.text);
  // Daten aus der Cloud übernehmen ersetzt alles hier: nur mit dem Kopf der Oberfläche
  assert.equal((await api('abgleich/uebernehmen', 'POST')).status, 403);
});

test('Abmelden: der Abgleich ruht, die Daten hier bleiben', async () => {
  const vorher = (await api<Daten>('daten')).daten;
  const s = (await api<AbgleichStatus>('abgleich/abmelden', 'POST')).daten;
  assert.equal(s.angemeldet, null);
  assert.equal((await api('abgleich/jetzt', 'POST')).status, 409);
  assert.deepEqual((await api<Daten>('daten')).daten, vorher);
});

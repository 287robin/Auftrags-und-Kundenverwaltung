// Online-Abgleich: zwei (oder drei) Geräte gegen einen nachgebauten Supabase-
// Server mit echtem Postgres. Geprüft wird vor allem, dass nie etwas still
// verloren geht oder sich verändert – besonders keine Zahl.

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { dezimalSumme, fuehreZusammen, gleicherBetrag } from '../shared/abgleich.ts';
import { STANDARD_BEZAHLSTUFEN } from '../shared/bezahlung.ts';
import type { AuftragEingabe } from '../shared/types.ts';
import {
  AbgleichFehler,
  gleicheAb,
  konfliktListe,
  loeseKonflikt,
  pruefeVollstaendig,
  setzeModus,
  uebernimmCloud,
} from '../server/abgleich.ts';
import { leseInfo, setzeInfo } from '../server/abgleichDb.ts';
import { CloudVerbindung, pruefeZugang } from '../server/cloud.ts';
import { oeffneDb } from '../server/db.ts';
import { excelPuffer, leseExcel, uebernimmExcel } from '../server/excel.ts';
import {
  EingabeFehler,
  aendereAuftrag,
  aendereKunde,
  ladeDaten,
  legeAuftragAn,
  legeEigeneSpalteAn,
  legeKundeAn,
  loescheAuftraege,
  loescheKunde,
  speichereBezahlstufen,
  speichereEntfernteSpalten,
} from '../server/repo.ts';
import { STANDARD_SPALTENANSICHT, mitAusrichtung, mitEntfernten, mitSichtbarkeit, wendeAn } from '../src/spaltenAnsicht.ts';
import { SPALTEN } from '../src/spalten.ts';
import type { CloudAttrappe } from './hilfen/cloudAttrappe.ts';
import { speicherTresor, starteCloudAttrappe } from './hilfen/cloudAttrappe.ts';

let cloud: CloudAttrappe;
before(async () => {
  cloud = await starteCloudAttrappe();
});
after(async () => {
  await cloud?.schliesse();
});

let kontoNummer = 0;
async function neuesKonto(): Promise<{ email: string; passwort: string; id: string }> {
  kontoNummer += 1;
  const email = `test${kontoNummer}@beispiel.test`;
  const passwort = `geheim-${kontoNummer}`;
  return { email, passwort, id: await cloud.konto(email, passwort) };
}

interface Geraet {
  db: DatabaseSync;
  verbindung: CloudVerbindung;
  sicherungen: string[];
  lauf(): ReturnType<typeof gleicheAb>;
  betrieb(): string;
}

async function geraet(name: string, konto: { email: string; passwort: string }, modus: 'probelauf' | 'voll'): Promise<Geraet> {
  const ordner = mkdtempSync(join(tmpdir(), `abgleich-${name}-`));
  const db = oeffneDb(join(ordner, 'auftraege.db'));
  const verbindung = new CloudVerbindung({ url: cloud.url, schluessel: cloud.schluessel }, speicherTresor());
  await verbindung.anmelden(konto.email, konto.passwort);
  setzeModus(db, modus);
  const sicherungen: string[] = [];
  return {
    db,
    verbindung,
    sicherungen,
    lauf: () => gleicheAb(db, verbindung, { geraet: name, sichere: (anlass) => sicherungen.push(anlass) }),
    betrieb: () => leseInfo(db, 'betrieb')!,
  };
}

function grunddaten(db: DatabaseSync) {
  const max = legeKundeAn(db, { name: 'Muster Max', telefon: '0660 000 0001', notiz: '' });
  const erika = legeKundeAn(db, { name: 'Beispiel Erika', telefon: '', notiz: 'Stammkundin' });
  const a1 = legeAuftragAn(db, {
    kundeId: max.id,
    datum: '2026-03-01',
    stk: 4,
    artikel: 'Winterreifen 205/55 R16',
    ekNetto: 95.106,
    vkNetto: 125,
    vkBrutto: 150,
    bez: 'x',
    bestellung: 'Lager',
  });
  const a2 = legeAuftragAn(db, {
    kundeId: max.id,
    datum: '2026-03-02',
    stk: 2,
    artikel: 'Felge 6x15',
    ekNetto: 162.49999999999997,
    vkNetto: 0.1 + 0.2,
    vkBrutto: 0.36,
    bez: '0',
  });
  const a3 = legeAuftragAn(db, { kundeId: erika.id, datum: null, stk: 1, artikel: 'Montage', vkBrutto: 1234.5, bez: '0b' });
  return { max, erika, a1, a2, a3 };
}

/** Inhalt ohne die Nummern, die je Gerät verschieden sein dürfen */
function inhalt(db: DatabaseSync) {
  const kunden = db.prepare('SELECT * FROM kunden').all() as Record<string, unknown>[];
  const name = new Map(kunden.map((k) => [k.id, k.name]));
  return {
    kunden: kunden.map(({ id: _id, ...k }) => ({ ...k })).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    // JSON-Spalten als Werte vergleichen: Die Cloud speichert JSON ohne feste Reihenfolge der Schlüssel.
    auftraege: (db.prepare('SELECT * FROM auftraege').all() as Record<string, unknown>[])
      .map(({ id: _id, kunde_id, ...a }): Record<string, unknown> => ({
        ...a,
        eigene: JSON.parse(String(a.eigene)),
        kunde: name.get(kunde_id),
      }))
      .sort(
        (a, b) =>
          Number(a.position) - Number(b.position) ||
          String(a.artikel).localeCompare(String(b.artikel)) ||
          JSON.stringify(a).localeCompare(JSON.stringify(b)),
      ),
    einstellungen: (
      db
        .prepare("SELECT * FROM einstellungen WHERE schluessel IN ('bezahlstufen', 'eigene_spalten') ORDER BY schluessel")
        .all() as Record<string, unknown>[]
    ).map((e) => ({ schluessel: e.schluessel, wert: JSON.parse(String(e.wert)) })),
  };
}

function auftragNach(db: DatabaseSync, artikel: string) {
  const a = ladeDaten(db).auftraege.find((x) => x.artikel === artikel);
  assert.ok(a, `Auftrag ${artikel} fehlt`);
  return a;
}

function aendere(db: DatabaseSync, artikel: string, felder: Partial<AuftragEingabe>) {
  const a = auftragNach(db, artikel);
  return aendereAuftrag(db, a.id, { ...a, ...felder });
}

test('Probelauf: lädt alles exakt hoch und ändert hier nichts', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'probelauf');
  grunddaten(a.db);
  const vorher = inhalt(a.db);

  const e = await a.lauf();
  assert.ok(e);
  assert.equal(e.hoch.hochgeladen, 5);
  assert.ok(e.pruefung?.sauber, e.pruefung?.abweichungen.join('\n'));
  assert.deepEqual(inhalt(a.db), vorher);

  // In der Cloud stehen die Zahlen genau so, wie sie hier sind.
  const r = await cloud.pg.query<{ ek: string | null; vk: string | null }>(
    `select daten ->> 'ekNetto' as ek, daten ->> 'vkNetto' as vk from public.datensaetze
     where betrieb_id = $1 and art = 'auftrag' order by (daten ->> 'position')::int`,
    [a.betrieb()],
  );
  assert.deepEqual(
    r.rows.map((x) => [x.ek, x.vk]),
    [
      ['95.106', '125'],
      ['162.49999999999997', '0.30000000000000004'],
      [null, null],
    ],
  );
  const stand = (await cloud.rpc(konto.id, 'abgleich_stand', { p_betrieb: a.betrieb() })) as {
    summen: Record<string, string>;
  };
  assert.ok(gleicherBetrag(stand.summen.ekNetto, dezimalSumme([95.106, 162.49999999999997])));
  assert.equal(dezimalSumme([95.106, 162.49999999999997]), '257.60599999999997');

  // Zweiter Lauf: nichts mehr zu tun
  const e2 = await a.lauf();
  assert.equal(e2?.hoch.hochgeladen, 0);
  const voll = await pruefeVollstaendig(a.db, a.verbindung, a.betrieb());
  assert.ok(voll.sauber, voll.abweichungen.join('\n'));
  assert.deepEqual(a.sicherungen, [], 'im Probelauf wird nichts übernommen, also auch nicht gesichert');
});

test('Probelauf übernimmt nie etwas, auch wenn ein anderes Gerät ändert', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'probelauf');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();
  aendere(b.db, 'Felge 6x15', { vkBrutto: 99 });
  await b.lauf();

  aendere(a.db, 'Felge 6x15', { notiz: 'nur hier' });
  const vorher = inhalt(a.db);
  const e = await a.lauf();
  assert.equal(e?.hoch.wartend, 1);
  assert.match(e?.hoch.hinweise.join(' ') ?? '', /Probelauf/);
  assert.deepEqual(inhalt(a.db), vorher, 'hier bleibt alles, wie es war');
});

test('Zweites Gerät holt alles; Änderungen an verschiedenen Feldern kommen auf beiden an', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  legeEigeneSpalteAn(a.db, { titel: 'Kennzeichen', art: 'text' });
  await a.lauf();

  const b = await geraet('B', konto, 'voll');
  const eb = await b.lauf();
  assert.equal(eb?.holen?.neu, 6);
  assert.deepEqual(inhalt(b.db), inhalt(a.db));

  aendere(a.db, 'Winterreifen 205/55 R16', { artikel: 'Winterreifen 205/55 R16 91H' });
  aendere(b.db, 'Winterreifen 205/55 R16', { vkBrutto: 160, ekNetto: 99.995 });
  await a.lauf();
  const zweiter = await b.lauf();
  assert.equal(zweiter?.holen?.zusammengefuehrt, 1);
  await a.lauf();

  assert.deepEqual(inhalt(a.db), inhalt(b.db));
  const x = auftragNach(a.db, 'Winterreifen 205/55 R16 91H');
  assert.equal(x.vkBrutto, 160);
  assert.equal(x.ekNetto, 99.995);
  assert.ok(b.sicherungen.includes('abgleich'), 'vor dem Übernehmen wird gesichert');
  const pa = await pruefeVollstaendig(a.db, a.verbindung, a.betrieb());
  const pb = await pruefeVollstaendig(b.db, b.verbindung, b.betrieb());
  assert.ok(pa.sauber && pb.sauber, [...pa.abweichungen, ...pb.abweichungen].join('\n'));
});

test('Konflikt: dasselbe Feld verschieden geändert – nichts wird still überschrieben', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  aendere(a.db, 'Felge 6x15', { vkBrutto: 100 });
  aendere(b.db, 'Felge 6x15', { vkBrutto: 120, notiz: 'von B' });
  await a.lauf();
  const e = await b.lauf();
  assert.equal(e?.holen?.konflikte, 1);
  // B behält seinen Stand, bis entschieden ist
  assert.equal(auftragNach(b.db, 'Felge 6x15').vkBrutto, 120);
  assert.equal(auftragNach(a.db, 'Felge 6x15').vkBrutto, 100);

  const [k] = konfliktListe(b.db);
  assert.equal(k.typ, 'felder');
  assert.match(k.titel, /Auftrag 02\.03\.2026 · Muster Max · Felge 6x15/);
  assert.deepEqual(k.felder, [{ feld: 'vkBrutto', titel: 'VK inkl.', lokal: '120', cloud: '100' }]);

  // Unvollständige Wahl wird abgelehnt
  assert.throws(() => loeseKonflikt(b.db, k.uid, {}), AbgleichFehler);
  loeseKonflikt(b.db, k.uid, { vkBrutto: 'lokal' });
  await b.lauf();
  await a.lauf();
  const felge = auftragNach(a.db, 'Felge 6x15');
  assert.equal(felge.vkBrutto, 120);
  assert.equal(felge.notiz, 'von B');
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
  assert.deepEqual(konfliktListe(b.db), []);
});

test('Hier gelöscht, dort geändert: Entscheidung "behalten" stellt wieder her', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  loescheAuftraege(a.db, [auftragNach(a.db, 'Montage').id]);
  aendere(b.db, 'Montage', { notiz: 'doch noch' });
  await a.lauf();
  await b.lauf();
  const [k] = konfliktListe(b.db);
  assert.equal(k.typ, 'geloescht_dort');
  assert.ok(auftragNach(b.db, 'Montage'), 'B hat den Auftrag noch');

  loeseKonflikt(b.db, k.uid, 'behalten');
  await b.lauf();
  await a.lauf();
  assert.equal(auftragNach(a.db, 'Montage').notiz, 'doch noch');
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
});

test('Dort gelöscht, hier geändert, und umgekehrt: "löschen" löscht überall', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  // A ändert, B löscht; A lädt zuerst hoch
  aendere(a.db, 'Montage', { stk: 2 });
  loescheAuftraege(b.db, [auftragNach(b.db, 'Montage').id]);
  await a.lauf();
  await b.lauf();
  const [k] = konfliktListe(b.db);
  assert.equal(k.typ, 'geloescht_hier');
  assert.equal(ladeDaten(b.db).auftraege.some((x) => x.artikel === 'Montage'), false);
  loeseKonflikt(b.db, k.uid, 'loeschen');
  await b.lauf();
  await a.lauf();
  assert.equal(ladeDaten(a.db).auftraege.some((x) => x.artikel === 'Montage'), false);
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
});

test('Kunde gelöscht, während er anderswo einen Auftrag bekam: nichts geht verloren', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  const { erika } = grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  const erikaB = ladeDaten(b.db).kunden.find((k) => k.name === 'Beispiel Erika')!;
  legeAuftragAn(b.db, { kundeId: erikaB.id, datum: '2026-04-01', stk: 4, artikel: 'Sommerreifen', vkBrutto: 480 });
  await b.lauf();

  loescheKunde(a.db, erika.id);
  const e = await a.lauf();
  assert.match(e?.hoch.hinweise.join(' ') ?? '', /Beispiel Erika/);
  await b.lauf();
  await a.lauf();

  const erikaA = ladeDaten(a.db).kunden.find((k) => k.name === 'Beispiel Erika');
  assert.ok(erikaA, 'Kunde ist wieder da');
  assert.ok(auftragNach(a.db, 'Sommerreifen'));
  assert.equal(ladeDaten(a.db).auftraege.some((x) => x.artikel === 'Montage'), false, 'der alte Auftrag bleibt gelöscht');
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
});

test('Derselbe Kunde auf zwei Geräten neu angelegt: wird ein Kunde, Schreibweise wird erfragt', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  const na = legeKundeAn(a.db, { name: 'Neu Kunde', telefon: '0664 1', notiz: '' });
  legeAuftragAn(a.db, { kundeId: na.id, artikel: 'Auftrag von A', stk: 1 });
  const nb = legeKundeAn(b.db, { name: 'neu  kunde', telefon: '', notiz: 'kam per Mail' });
  legeAuftragAn(b.db, { kundeId: nb.id, artikel: 'Auftrag von B', stk: 1 });
  await a.lauf();
  await b.lauf();
  // Gleicher Kunde, aber anders geschrieben: Das entscheidet ein Mensch.
  const [k] = konfliktListe(b.db);
  assert.deepEqual(k.felder, [{ feld: 'name', titel: 'Name', lokal: 'neu kunde', cloud: 'Neu Kunde' }]);
  loeseKonflikt(b.db, k.uid, { name: 'cloud' });
  await b.lauf();
  await a.lauf();

  for (const g of [a, b]) {
    const neu = ladeDaten(g.db).kunden.filter((k) => k.name.toLowerCase().replace(/\s+/g, ' ') === 'neu kunde');
    assert.equal(neu.length, 1);
    assert.equal(neu[0].telefon, '0664 1');
    assert.equal(neu[0].notiz, 'kam per Mail');
    assert.equal(ladeDaten(g.db).auftraege.filter((x) => x.kundeId === neu[0].id).length, 2);
  }
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
});

test('Antwort geht unterwegs verloren: Änderung wird nicht doppelt gebucht', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();

  aendere(a.db, 'Felge 6x15', { vkBrutto: 77.7 });
  cloud.verliereNaechsteAntwort = true;
  await assert.rejects(a.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'verbindung');
  const e = await a.lauf();
  assert.equal(e?.hoch.hochgeladen, 1);
  assert.ok(e?.pruefung?.sauber);

  const r = await cloud.pg.query<{ n: number; version: number }>(
    `select count(*)::int as n, max(version)::int as version from public.protokoll p
     where p.betrieb_id = $1 and p.uid = (select uid from public.datensaetze d where d.betrieb_id = $1 and d.daten ->> 'artikel' = 'Felge 6x15')`,
    [a.betrieb()],
  );
  assert.deepEqual(r.rows[0], { n: 2, version: 2 }, 'angelegt und einmal geändert – nicht zweimal');
});

test('Ohne Verbindung arbeitet das Programm weiter und gleicht später ab', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  cloud.offline = true;
  try {
    await assert.rejects(a.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'verbindung');
  } finally {
    cloud.offline = false;
  }
  const vorher = inhalt(a.db);
  const e = await a.lauf();
  assert.equal(e?.hoch.hochgeladen, 5);
  assert.deepEqual(inhalt(a.db), vorher);
});

test('Anmeldung: abgelaufener Zugang wird erneuert, beendete Sitzung meldet sich ab', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  cloud.laufeAb();
  assert.ok((await a.lauf())?.pruefung?.sauber);
  assert.equal(a.verbindung.angemeldet(), konto.email);

  cloud.beendeSitzungen();
  await assert.rejects(a.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'abgemeldet');
  assert.equal(a.verbindung.angemeldet(), null);

  const falsch = new CloudVerbindung({ url: cloud.url, schluessel: cloud.schluessel }, speicherTresor());
  await assert.rejects(falsch.anmelden(konto.email, 'falsch'), /Passwort/);
});

test('Abmelden an einem Gerät lässt die anderen Geräte angemeldet', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  const b = await geraet('B', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  await b.lauf();

  await a.verbindung.abmelden();
  assert.equal(a.verbindung.angemeldet(), null);

  // Auch nach Ablauf des Zugangs erneuert B seine Sitzung und gleicht weiter ab.
  cloud.laufeAb();
  aendere(b.db, 'Montage', { notiz: 'nach Abmelden von A' });
  assert.ok((await b.lauf())?.pruefung?.sauber);
  assert.equal(b.verbindung.angemeldet(), konto.email);
});

test('Zugriff: fremde Konten und Unangemeldete kommen nicht an die Daten', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const fremd = await neuesKonto();

  await assert.rejects(cloud.rpc(fremd.id, 'abgleich_holen', { p_betrieb: a.betrieb(), p_ab: 0, p_anzahl: 10 }), /Kein Zugriff/);
  await assert.rejects(
    cloud.rpc(fremd.id, 'abgleich_hochladen', { p_betrieb: a.betrieb(), p_geraet: 'x', p_posten: [] }),
    /Kein Zugriff/,
  );
  await assert.rejects(cloud.rpc(null, 'abgleich_anmelden', {}), /permission denied/);
  await assert.rejects(cloud.rpc(null, 'abgleich_holen', { p_betrieb: a.betrieb(), p_ab: 0, p_anzahl: 10 }), /permission denied/);
  // Direkt an die Tabellen kommt auch ein angemeldetes Konto nicht.
  await assert.rejects(
    cloud.pg.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [konto.id]);
      await tx.query('set local role authenticated');
      await tx.query('select * from public.datensaetze');
    }),
    /permission denied/,
  );
  // Das eigene Konto bekommt seinen Betrieb, ein fremdes einen eigenen, leeren.
  const eigener = (await cloud.rpc(fremd.id, 'abgleich_anmelden', {})) as { betrieb: string; anzahl: number };
  assert.notEqual(eigener.betrieb, a.betrieb());
  assert.equal(eigener.anzahl, 0);
});

test('Cloud nimmt keine Zahl als Text an, und das Programm keine kaputten Daten', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  const kunde = (
    await cloud.pg.query<{ uid: string }>(
      "select uid from public.datensaetze where betrieb_id = $1 and art = 'kunde' limit 1",
      [a.betrieb()],
    )
  ).rows[0].uid;
  const posten = [
    {
      uid: 'abc123',
      art: 'auftrag',
      basis: 0,
      aenderung: crypto.randomUUID(),
      daten: { kunde, position: 9, stk: 1, ekNetto: '95,10', vkNetto: null, vkBrutto: null, vkGesamtManuell: null, eigene: {} },
    },
  ];
  await assert.rejects(
    cloud.rpc(konto.id, 'abgleich_hochladen', { p_betrieb: a.betrieb(), p_geraet: 'x', p_posten: posten }),
    /ekNetto ist keine Zahl/,
  );
  const ohneDaten = [{ uid: 'abc124', art: 'auftrag', basis: 0, aenderung: crypto.randomUUID() }];
  await assert.rejects(
    cloud.rpc(konto.id, 'abgleich_hochladen', { p_betrieb: a.betrieb(), p_geraet: 'x', p_posten: ohneDaten }),
    /Ungültige Änderung/,
  );

  // Jemand verändert die Cloud an den Funktionen vorbei: B übernimmt davon nichts.
  await cloud.pg.query(
    `update public.datensaetze set daten = jsonb_set(daten, '{vkBrutto}', '"150,00"'), version = version + 1,
       folge = nextval('public.abgleich_folge')
     where betrieb_id = $1 and daten ->> 'artikel' = 'Winterreifen 205/55 R16'`,
    [a.betrieb()],
  );
  const vorher = inhalt(b.db);
  const folgeVorher = leseInfo(b.db, 'folge');
  await assert.rejects(b.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'daten');
  assert.deepEqual(inhalt(b.db), vorher);
  assert.equal(leseInfo(b.db, 'folge'), folgeVorher);
});

test('Prüfung bemerkt, wenn sich in der Cloud etwas verändert hat', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'probelauf');
  grunddaten(a.db);
  await a.lauf();
  await cloud.pg.query(
    `update public.datensaetze set daten = jsonb_set(daten, '{vkBrutto}', '150.01')
     where betrieb_id = $1 and daten ->> 'artikel' = 'Winterreifen 205/55 R16'`,
    [a.betrieb()],
  );
  const voll = await pruefeVollstaendig(a.db, a.verbindung, a.betrieb());
  assert.equal(voll.sauber, false);
  assert.match(voll.abweichungen.join('\n'), /Winterreifen.*vkBrutto/);

  // Die schnelle Prüfung nach jedem Abgleich sieht es an der Summe.
  aendere(a.db, 'Montage', { notiz: 'x' });
  const e = await a.lauf();
  assert.equal(e?.pruefung?.sauber, false);
  assert.match(e?.pruefung?.abweichungen.join('\n') ?? '', /VK inkl\.: hier 1384\.86, Cloud 1384\.87/);
});

test('Bezahlstufe umbenennen und eigene Spalten auf zwei Geräten', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();

  // Kürzel "x" heißt jetzt "erl": betrifft Stufe und alle Aufträge damit
  speichereBezahlstufen(
    a.db,
    STANDARD_BEZAHLSTUFEN.map((s) => ({ ...s, vorher: s.kuerzel, kuerzel: s.kuerzel === 'x' ? 'erl' : s.kuerzel })),
  );
  legeEigeneSpalteAn(a.db, { titel: 'Kennzeichen', art: 'text' });
  legeEigeneSpalteAn(b.db, { titel: 'Abholung', art: 'datum' });
  await a.lauf();
  await b.lauf();
  await a.lauf();

  assert.deepEqual(inhalt(a.db), inhalt(b.db));
  assert.equal(auftragNach(b.db, 'Winterreifen 205/55 R16').bez, 'erl');
  assert.deepEqual(
    ladeDaten(b.db)
      .eigeneSpalten.map((s) => s.titel)
      .sort(),
    ['Abholung', 'Kennzeichen'],
  );
  const kennzeichen = ladeDaten(b.db).eigeneSpalten.find((s) => s.titel === 'Kennzeichen')!;
  aendere(b.db, 'Felge 6x15', { eigene: { [kennzeichen.id]: 'W-4711 B' } });
  await b.lauf();
  await a.lauf();
  assert.deepEqual(auftragNach(a.db, 'Felge 6x15').eigene, { [kennzeichen.id]: 'W-4711 B' });
});

test('Leeres Gerät zuerst: wartet auf Daten, statt die leere Cloud zu übernehmen', async () => {
  const konto = await neuesKonto();
  // Zweites Gerät ohne Daten meldet sich zuerst an, Probelauf und dann voll.
  const b = await geraet('B', konto, 'probelauf');
  await assert.rejects(b.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'wartet' && /noch keine Daten/.test(f.message));
  setzeModus(b.db, 'voll');
  await assert.rejects(b.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'wartet');
  assert.equal(leseInfo(b.db, 'betrieb'), null, 'ein leeres Gerät verknüpft sich nicht mit einer leeren Cloud');

  // Das Gerät mit den Daten ist danach trotzdem das erste und lädt alles hoch.
  const a = await geraet('A', konto, 'probelauf');
  grunddaten(a.db);
  const vorher = inhalt(a.db);
  assert.ok((await a.lauf())?.pruefung?.sauber);
  assert.deepEqual(inhalt(a.db), vorher);

  // B holt jetzt alles von selbst.
  assert.ok((await b.lauf())?.pruefung?.sauber);
  assert.deepEqual(inhalt(b.db), inhalt(a.db));
});

test('Leeres Gerät, schon mit der leeren Cloud verknüpft, holt die Daten, sobald sie da sind', async () => {
  const konto = await neuesKonto();
  const b = await geraet('B', konto, 'voll');
  // So steht ein Gerät da, das sich mit Version 1.0.5 als erstes angemeldet hat.
  setzeInfo(b.db, 'betrieb', (await b.verbindung.betrieb()).betrieb);
  setzeInfo(b.db, 'folge', '0');
  await assert.rejects(b.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'wartet');
  assert.equal(leseInfo(b.db, 'pruefung'), null, 'keine Erfolgsmeldung für leer gegen leer');

  const a = await geraet('A', konto, 'probelauf');
  grunddaten(a.db);
  assert.ok((await a.lauf())?.pruefung?.sauber);
  assert.ok((await b.lauf())?.pruefung?.sauber);
  assert.deepEqual(inhalt(b.db), inhalt(a.db));

  // Im Probelauf meldet ein leeres Gerät, dass es erst mit "Voll" etwas holt.
  const c = await geraet('C', konto, 'probelauf');
  await assert.rejects(c.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'wartet' && /Voll/.test(f.message));
  assert.equal(leseInfo(c.db, 'betrieb'), null);
});

test('Neues Gerät mit eigenen Daten: erst nach ausdrücklicher Übernahme, mit Sicherung', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();

  const c = await geraet('C', konto, 'voll');
  legeKundeAn(c.db, { name: 'Alter Bestand', telefon: '', notiz: '' });
  const vorher = inhalt(c.db);
  await assert.rejects(c.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'fremde_daten');
  assert.deepEqual(inhalt(c.db), vorher);

  await uebernimmCloud(c.db, c.verbindung, (anlass) => c.sicherungen.push(anlass));
  assert.deepEqual(c.sicherungen, ['vor-cloud-uebernahme']);
  assert.deepEqual(inhalt(c.db), inhalt(a.db));
  const e = await c.lauf();
  assert.equal(e?.hoch.hochgeladen, 0);
  assert.ok(e?.pruefung?.sauber);

  // Daten eines anderen Kontos passen nicht zu diesen
  const anderes = await neuesKonto();
  await c.verbindung.anmelden(anderes.email, anderes.passwort);
  await assert.rejects(c.lauf(), (f: unknown) => f instanceof AbgleichFehler && f.art === 'anderer_betrieb');
});

test('Kundenname geändert und Aufträge auf viele Geräte: alles gleich, Summen exakt', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  const { max } = grunddaten(a.db);
  for (let i = 0; i < 450; i += 1) {
    legeAuftragAn(a.db, { kundeId: max.id, artikel: `Posten ${i}`, stk: 1, ekNetto: i / 7, vkBrutto: i * 1.2 + 0.01 });
  }
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();
  aendereKunde(a.db, max.id, { name: 'Muster Maximilian', telefon: '0660 000 0001', notiz: '' });
  await a.lauf();
  const e = await b.lauf();
  assert.ok(e?.pruefung?.sauber, e?.pruefung?.abweichungen.join('\n'));
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
  assert.ok(ladeDaten(b.db).kunden.some((k) => k.name === 'Muster Maximilian'));
});

test('Excel-Datei übernommen, während der Abgleich läuft: Kunden bleiben dieselben, nichts geht verloren', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();
  aendere(b.db, 'Felge 6x15', { notiz: 'von B' });
  await b.lauf();

  // A übernimmt eine Excel-Datei mit seinem älteren Stand: Alles wird gelöscht und neu angelegt.
  uebernimmExcel(a.db, await leseExcel(await excelPuffer(ladeDaten(a.db))));
  await a.lauf();
  // Die Felge hat B inzwischen geändert; dass sie hier ersetzt wurde, entscheidet ein Mensch.
  const konflikte = konfliktListe(a.db);
  assert.equal(konflikte.length, 1);
  assert.equal(konflikte[0].typ, 'geloescht_hier');
  assert.match(konflikte[0].titel, /Felge 6x15/);
  loeseKonflikt(a.db, konflikte[0].uid, 'wiederherstellen');
  await a.lauf();
  await b.lauf();
  await a.lauf();

  assert.deepEqual(inhalt(a.db), inhalt(b.db));
  const felgen = ladeDaten(b.db).auftraege.filter((x) => x.artikel === 'Felge 6x15');
  assert.deepEqual(felgen.map((x) => x.notiz).sort(), ['', 'von B']);
  // Die Kunden in der Cloud sind dieselben geblieben, nicht gelöscht und neu angelegt.
  const r = await cloud.pg.query<{ n: number; geloescht: number }>(
    `select count(*)::int as n, count(*) filter (where geloescht)::int as geloescht
     from public.datensaetze where betrieb_id = $1 and art = 'kunde'`,
    [a.betrieb()],
  );
  assert.deepEqual(r.rows[0], { n: 2, geloescht: 0 });
  const pa = await pruefeVollstaendig(a.db, a.verbindung, a.betrieb());
  assert.ok(pa.sauber, pa.abweichungen.join('\n'));
});

test('Eingabefenster mit älterem Stand: nur Geändertes wird gespeichert, nichts still überschrieben', () => {
  const db = oeffneDb(join(mkdtempSync(join(tmpdir(), 'vorher-')), 'auftraege.db'));
  const { max } = grunddaten(db);
  const { id, position: _position, ...vorher } = auftragNach(db, 'Felge 6x15');
  const spalte = legeEigeneSpalteAn(db, { titel: 'Kennzeichen', art: 'text' }).spalte;

  // Inzwischen anderswo geändert (z. B. vom Abgleich übernommen)
  aendere(db, 'Felge 6x15', { vkBrutto: 99, eigene: { [spalte.id]: 'W-1' } });
  // Das Fenster mit dem älteren Stand ändert nur die Notiz
  const r = aendereAuftrag(db, id, { ...vorher, notiz: 'neu' }, vorher);
  assert.equal(r.vkBrutto, 99);
  assert.equal(r.notiz, 'neu');
  assert.deepEqual(r.eigene, { [spalte.id]: 'W-1' });

  // Dasselbe Feld anders geändert: nichts wird gespeichert
  const doppelt = (f: unknown) => f instanceof EingabeFehler && f.status === 409;
  assert.throws(() => aendereAuftrag(db, id, { ...vorher, vkBrutto: 50, stk: 9 }, vorher), (f: unknown) => doppelt(f) && /VK inkl\./.test((f as Error).message));
  assert.throws(() => aendereAuftrag(db, id, { ...vorher, eigene: { [spalte.id]: 'W-2' } }, vorher), (f: unknown) => doppelt(f) && /Kennzeichen/.test((f as Error).message));
  const jetzt = auftragNach(db, 'Felge 6x15');
  assert.equal(jetzt.vkBrutto, 99);
  assert.equal(jetzt.stk, 2);
  // Auf denselben Wert geändert ist kein Widerspruch
  assert.equal(aendereAuftrag(db, id, { ...vorher, vkBrutto: 99 }, vorher).vkBrutto, 99);

  // Kunde ebenso
  const kVorher = { name: max.name, telefon: max.telefon, notiz: max.notiz };
  aendereKunde(db, max.id, { ...kVorher, telefon: '0664 9' });
  const k = aendereKunde(db, max.id, { ...kVorher, notiz: 'Stammkunde' }, kVorher);
  assert.equal(k.telefon, '0664 9');
  assert.equal(k.notiz, 'Stammkunde');
  assert.throws(() => aendereKunde(db, max.id, { ...kVorher, telefon: '0664 1' }, kVorher), doppelt);
  // Ohne vorher (ältere Oberfläche) bleibt es beim Überschreiben wie bisher
  assert.equal(aendereKunde(db, max.id, { ...kVorher }).telefon, kVorher.telefon);
});

test('Zusammenführen: nur eine Seite geändert gilt, beide verschieden ist ein Konflikt', () => {
  const basis = { artikel: 'A', vkBrutto: 100, eigene: { x: 1 }, geaendertAm: '2026-01-01 10:00:00' };
  const lokal = { artikel: 'B', vkBrutto: 100, eigene: { x: 1, y: 'neu' }, geaendertAm: '2026-01-02 10:00:00' };
  const cloudSeite = { artikel: 'A', vkBrutto: 110, eigene: { x: 2 }, geaendertAm: '2026-01-03 10:00:00' };
  assert.deepEqual(fuehreZusammen('auftrag', basis, lokal, cloudSeite), {
    dokument: { artikel: 'B', vkBrutto: 110, eigene: { x: 2, y: 'neu' }, geaendertAm: '2026-01-03 10:00:00' },
    konflikte: [],
  });
  const r = fuehreZusammen('auftrag', basis, { ...lokal, vkBrutto: 105 }, cloudSeite);
  assert.deepEqual(r.konflikte, ['vkBrutto']);
  assert.equal(fuehreZusammen('auftrag', basis, { ...lokal, vkBrutto: 105 }, cloudSeite, { vkBrutto: 'lokal' }).dokument.vkBrutto, 105);
});

test('Exakte Summen ohne Rundung', () => {
  assert.equal(dezimalSumme([0.1, 0.2]), '0.3');
  assert.equal(dezimalSumme([95.106, 0.004, null, undefined]), '95.11');
  assert.equal(dezimalSumme([1e21, 1]), '1000000000000000000001');
  assert.equal(dezimalSumme([-5, 2.5]), '-2.5');
  assert.equal(dezimalSumme([]), '0');
  assert.ok(gleicherBetrag('1234.50', '1234.5'));
  assert.ok(!gleicherBetrag('1234.51', '1234.5'));
});

test('Projekt-Adresse und Schlüssel werden geprüft', () => {
  assert.deepEqual(pruefeZugang(' https://abcdefgh.supabase.co/ ', ' sb_publishable_x '), {
    url: 'https://abcdefgh.supabase.co',
    schluessel: 'sb_publishable_x',
  });
  assert.throws(() => pruefeZugang('http://abcdefgh.supabase.co', 'x'), /https/);
  assert.throws(() => pruefeZugang('https://abcdefgh.supabase.co/rest/v1', 'x'), /ohne Pfad/);
  assert.throws(() => pruefeZugang('https://abcdefgh.supabase.co', 'sb_secret_abc'), /geheimer Schlüssel/);
  assert.throws(() => pruefeZugang('kein link', 'x'), /keine gültige Adresse/);
});

test('Entfernte Spalten gelten auf allen Geräten, Ausrichtung bleibt je Gerät', async () => {
  const konto = await neuesKonto();
  const a = await geraet('A', konto, 'voll');
  grunddaten(a.db);
  await a.lauf();
  const b = await geraet('B', konto, 'voll');
  await b.lauf();
  assert.equal(ladeDaten(b.db).entfernteSpalten, null);

  // Gerät A entfernt eine Spalte und richtet eine andere mittig aus (nur hier)
  let ansichtA = mitAusrichtung(mitSichtbarkeit(STANDARD_SPALTENANSICHT, 'auftraege', 'tel2', false), 'stk', 'mitte');
  speichereEntfernteSpalten(a.db, { neu: ansichtA.ausgeblendet, vorher: STANDARD_SPALTENANSICHT.ausgeblendet });
  await a.lauf();
  await b.lauf();
  const beiB = ladeDaten(b.db).entfernteSpalten;
  assert.deepEqual(beiB, { auftraege: ['tel2'], kunde: [] });

  // Gerät B übernimmt das; seine eigene Ausrichtung bleibt, die von A kommt nicht an
  let ansichtB = mitAusrichtung(STANDARD_SPALTENANSICHT, 'stk', 'links');
  ansichtB = mitEntfernten(ansichtB, beiB!);
  assert.deepEqual(ansichtB.ausgeblendet.auftraege, ['tel2']);
  assert.deepEqual(ansichtB.ausrichtung, { stk: 'links' });
  assert.equal(
    wendeAn(SPALTEN, ansichtB, 'auftraege').sichtbar.some((s) => s.id === 'tel2'),
    false,
  );
  // A ändert die Ausrichtung noch einmal: Bei B ändert sich nach dem Abgleich nichts
  const vorB = JSON.stringify(ansichtB);
  ansichtA = mitAusrichtung(ansichtA, 'stk', 'rechts');
  assert.equal(ansichtA.ausrichtung.stk, 'rechts');
  await a.lauf();
  await b.lauf();
  assert.equal(JSON.stringify(mitEntfernten(ansichtB, ladeDaten(b.db).entfernteSpalten!)), vorB);

  // B blendet sie wieder ein: auch auf A wieder da
  speichereEntfernteSpalten(b.db, { neu: STANDARD_SPALTENANSICHT.ausgeblendet, vorher: ansichtB.ausgeblendet });
  await b.lauf();
  await a.lauf();
  assert.deepEqual(ladeDaten(a.db).entfernteSpalten, { auftraege: [], kunde: [] });
  assert.equal(konfliktListe(a.db).length, 0);

  // Gleichzeitig auf beiden Geräten je eine andere Spalte entfernt: beide bleiben entfernt, ohne Rückfrage
  const leer = { auftraege: [], kunde: [] };
  speichereEntfernteSpalten(a.db, { neu: { auftraege: ['lager'], kunde: [] }, vorher: leer });
  speichereEntfernteSpalten(b.db, { neu: { auftraege: [], kunde: ['notiz'] }, vorher: leer });
  await a.lauf();
  await b.lauf();
  await a.lauf();
  for (const g of [a, b]) {
    assert.deepEqual(ladeDaten(g.db).entfernteSpalten, { auftraege: ['lager'], kunde: ['notiz'] });
    assert.equal(konfliktListe(g.db).length, 0);
  }
  assert.deepEqual(inhalt(a.db), inhalt(b.db));
});

test('Erstes Speichern eines Geräts ergänzt die schon entfernten Spalten, statt sie zu ersetzen', () => {
  const db = oeffneDb(join(mkdtempSync(join(tmpdir(), 'entfernt-')), 'auftraege.db'));
  speichereEntfernteSpalten(db, { neu: { auftraege: ['tel2'], kunde: [] }, vorher: null });
  const { entfernteSpalten } = speichereEntfernteSpalten(db, { neu: { auftraege: ['lager'], kunde: ['bez'] }, vorher: null });
  assert.deepEqual(entfernteSpalten, { auftraege: ['tel2', 'lager'], kunde: ['bez'] });
  assert.throws(() => speichereEntfernteSpalten(db, { neu: { auftraege: [1] } }), EingabeFehler);
  assert.throws(() => speichereEntfernteSpalten(db, { neu: 'tel2' }), EingabeFehler);
});

test('Datenbank einer älteren Version: entfernte Spalten werden nach dem Update abgeglichen', () => {
  const datei = join(mkdtempSync(join(tmpdir(), 'entfernt-alt-')), 'auftraege.db');
  let db = oeffneDb(datei);
  // Trigger, wie die ältere Version sie anlegte (ohne die entfernten Spalten)
  for (const [name, wann] of [
    ['abgleich_einstellung_neu', 'INSERT'],
    ['abgleich_einstellung_geaendert', 'UPDATE'],
  ]) {
    db.exec(`DROP TRIGGER ${name}`);
    db.exec(`CREATE TRIGGER ${name} AFTER ${wann} ON einstellungen
      WHEN NEW.schluessel IN ('bezahlstufen', 'eigene_spalten') AND NOT EXISTS (SELECT 1 FROM abgleich_still)
      BEGIN
        INSERT INTO abgleich (art, schluessel, uid) VALUES ('einstellung', NEW.schluessel, 'einstellung-' || NEW.schluessel)
        ON CONFLICT (art, schluessel) DO UPDATE SET offen = 1, stand = stand + 1;
      END`);
  }
  db.close();
  db = oeffneDb(datei);
  speichereEntfernteSpalten(db, { neu: { auftraege: ['tel2'], kunde: [] }, vorher: null });
  const z = db.prepare("SELECT offen FROM abgleich WHERE art = 'einstellung' AND schluessel = 'entfernte_spalten'").get() as
    | { offen: number }
    | undefined;
  assert.equal(z?.offen, 1);
});

test('Zusammenführen entfernter Spalten: Spalte für Spalte, ohne Konflikt', () => {
  const dok = (auftraege: string[], kunde: string[] = []) => ({ schluessel: 'entfernte_spalten', wert: { auftraege, kunde } });
  // Hier wieder eingeblendet, dort eine andere entfernt
  assert.deepEqual(fuehreZusammen('einstellung', dok(['tel2']), dok([]), dok(['tel2', 'lager'])), {
    dokument: dok(['lager']),
    konflikte: [],
  });
  // Ohne gemeinsamen Stand (zwei Geräte bringen ihre bisherigen ein): alles bleibt entfernt
  assert.deepEqual(
    fuehreZusammen('einstellung', null, dok(['tel2'], ['bez']), dok(['lager'])).dokument,
    dok(['lager', 'tel2'], ['bez']),
  );
});

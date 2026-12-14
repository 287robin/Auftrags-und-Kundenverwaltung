// Wunsch-Chat: Datenbank (supabase/wunsch.sql in echtem Postgres über PGlite)
// und die Logik der beiden Edge Functions mit Attrappen für Claude, Telegram
// und GitHub.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import type { Transaction } from '@electric-sql/pglite';
import {
  anfrageFuerClaude,
  chatFunktion,
  GRENZEN,
  pruefeChatAnfrage,
  pruefeEinreichung,
  steuerungFunktion,
  werteAntwortAus,
  wunschText,
} from '../supabase/functions/_shared/wunsch.ts';
import type { ClaudeAntwort, Knopf, Rpc, Telegram } from '../supabase/functions/_shared/wunsch.ts';

const OEFFENTLICH = 'sb_publishable_test';
const TELEGRAM_GEHEIMNIS = 'telegram-geheimnis';
const RUECKMELDUNG = 'rueckmeldung-geheimnis';
const INHABER = 4711;
const INSTALLATION = 'installation-1';

let pg: PGlite;

/** Wie PostgREST mit dem geheimen Schlüssel: als service_role */
const rpc: Rpc = (name, argumente) =>
  pg.transaction(async (tx: Transaction) => {
    await tx.query('set local role service_role');
    const namen = Object.keys(argumente);
    const werte = namen.map((n) => {
      const w = argumente[n];
      if (w === null || w === undefined) return null;
      if (n === 'p_von') return `{${(w as string[]).join(',')}}`;
      return typeof w === 'object' ? JSON.stringify(w) : w;
    });
    const r = await tx.query<{ r: unknown }>(
      `select public.${name}(${namen.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`,
      werte,
    );
    return r.rows[0]!.r;
  });

before(async () => {
  pg = await PGlite.create();
  await pg.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    grant usage on schema public to anon, authenticated, service_role;
  `);
  await pg.exec(readFileSync(join(import.meta.dirname, '..', 'supabase', 'wunsch.sql'), 'utf8'));
  // Zweimal ausführen: darf nichts kaputt machen.
  await pg.exec(readFileSync(join(import.meta.dirname, '..', 'supabase', 'wunsch.sql'), 'utf8'));
});

after(async () => {
  await pg.close();
});

beforeEach(async () => {
  await pg.exec('truncate public.wuensche, public.wunsch_anfragen');
});

// ---------- Attrappen ----------

interface Gesendet {
  text: string;
  knoepfe: Knopf[];
}

function telegramAttrappe() {
  const gesendet: Gesendet[] = [];
  const bilder: Array<{ typ: string; groesse: number; beschriftung: string }> = [];
  const geaendert: Array<{ nachricht: number; knoepfe: Knopf[] }> = [];
  const antworten: string[] = [];
  let kaputt = false;
  const t: Telegram = {
    async sende(text, knoepfe) {
      if (kaputt) throw new Error('Telegram nicht erreichbar');
      gesendet.push({ text, knoepfe });
      return 100 + gesendet.length;
    },
    async sendeBild(bild, beschriftung) {
      if (kaputt) throw new Error('Telegram nicht erreichbar');
      bilder.push({ typ: bild.typ, groesse: bild.daten.length, beschriftung });
    },
    async knoepfeAendern(nachricht, knoepfe) {
      geaendert.push({ nachricht, knoepfe });
    },
    async beantworte(_rueckfrage, text) {
      antworten.push(text);
    },
  };
  return {
    t,
    gesendet,
    bilder,
    geaendert,
    antworten,
    kaputt(wert: boolean) {
      kaputt = wert;
    },
  };
}

function githubAttrappe() {
  const gestartet: Array<Record<string, string>> = [];
  let kaputt = false;
  return {
    g: {
      async starte(eingaben: Record<string, string>) {
        if (kaputt) throw new Error('GitHub 503');
        gestartet.push(eingaben);
      },
    },
    gestartet,
    kaputt(wert: boolean) {
      kaputt = wert;
    },
  };
}

const EINREICHUNG = {
  titel: 'Spalte für Lieferdatum',
  zusammenfassung: 'In der Auftragstabelle soll eine Spalte für das Lieferdatum stehen.',
  plan: ['Feld im Datenmodell ergänzen', 'Spalte in der Tabelle anzeigen', 'Tests ergänzen'],
  risiko: 'mittel',
  risiko_grund: 'Ändert das Datenmodell.',
  antwort: 'Danke, ich habe den Wunsch weitergegeben.',
};

function chatAnfrage(verlauf: Array<{ rolle: string; text: string }>, schluessel = OEFFENTLICH): Request {
  return new Request('http://localhost/wunsch-chat', {
    method: 'POST',
    headers: { apikey: schluessel, 'content-type': 'application/json' },
    body: JSON.stringify({ installation: INSTALLATION, betrieb: 'Testbetrieb', version: '1.2.3', verlauf }),
  });
}

function knopf(daten: string, von = INHABER): Request {
  return new Request('http://localhost/wunsch-steuerung', {
    method: 'POST',
    headers: { 'x-telegram-bot-api-secret-token': TELEGRAM_GEHEIMNIS, 'content-type': 'application/json' },
    body: JSON.stringify({
      update_id: 1,
      callback_query: { id: 'q1', from: { id: von }, data: daten, message: { message_id: 55, chat: { id: von } } },
    }),
  });
}

function rueckmeldung(inhalt: Record<string, unknown>, geheimnis = RUECKMELDUNG): Request {
  return new Request('http://localhost/wunsch-steuerung', {
    method: 'POST',
    headers: { 'x-wunsch-geheimnis': geheimnis, 'content-type': 'application/json' },
    body: JSON.stringify(inhalt),
  });
}

async function status(id: string): Promise<string> {
  const r = await pg.query<{ status: string }>('select status from public.wuensche where id = $1', [id]);
  return r.rows[0]!.status;
}

/** Legt einen Wunsch direkt an und gibt seine id zurück */
async function neuerWunsch(installation = INSTALLATION): Promise<string> {
  return (await rpc('wunsch_einreichen', {
    p_installation: installation,
    p_betrieb: 'Testbetrieb',
    p_programmversion: '1.2.3',
    p_titel: EINREICHUNG.titel,
    p_zusammenfassung: EINREICHUNG.zusammenfassung,
    p_plan: EINREICHUNG.plan,
    p_risiko: 'mittel',
    p_risiko_grund: EINREICHUNG.risiko_grund,
    p_verlauf: [{ rolle: 'kunde', text: 'Lieferdatum bitte' }],
    p_je_installation: 5,
    p_gesamt: 20,
  })) as string;
}

// ---------- Datenbank ----------

describe('wunsch.sql', () => {
  test('zählt Anfragen und hält die Grenzen je Installation und insgesamt ein', async () => {
    const zaehle = (installation: string) =>
      rpc('wunsch_anfrage', { p_installation: installation, p_je_installation: 2, p_gesamt: 3 });
    assert.equal(await zaehle('a-geraet-1'), true);
    assert.equal(await zaehle('a-geraet-1'), true);
    assert.equal(await zaehle('a-geraet-1'), false, 'Grenze je Installation');
    assert.equal(await zaehle('b-geraet-2'), true);
    assert.equal(await zaehle('c-geraet-3'), false, 'Grenze insgesamt');
    // Nach 24 Stunden zählt eine Anfrage nicht mehr.
    await pg.exec("update public.wunsch_anfragen set erstellt_am = now() - interval '25 hours'");
    assert.equal(await zaehle('a-geraet-1'), true);
  });

  test('nimmt nur so viele Wünsche an wie erlaubt', async () => {
    const reiche = () =>
      rpc('wunsch_einreichen', {
        p_installation: INSTALLATION,
        p_betrieb: '',
        p_programmversion: '',
        p_titel: 't',
        p_zusammenfassung: 'z',
        p_plan: ['p'],
        p_risiko: 'gering',
        p_risiko_grund: '',
        p_verlauf: [],
        p_je_installation: 2,
        p_gesamt: 5,
      });
    assert.match(String(await reiche()), /^[0-9a-f-]{36}$/);
    assert.match(String(await reiche()), /^[0-9a-f-]{36}$/);
    assert.equal(await reiche(), null);
  });

  test('wechselt den Status nur aus dem erwarteten Status', async () => {
    const id = await neuerWunsch();
    const w = (await rpc('wunsch_wechsel', { p_id: id, p_von: ['eingereicht'], p_nach: 'in_arbeit', p_daten: {} })) as Record<string, unknown>;
    assert.equal(w.status, 'in_arbeit');
    assert.deepEqual(w.plan, EINREICHUNG.plan);
    assert.equal('verlauf' in w, false, 'Chatverlauf bleibt in der Datenbank');
    // Zweiter Klick: nichts passiert.
    assert.equal(await rpc('wunsch_wechsel', { p_id: id, p_von: ['eingereicht'], p_nach: 'in_arbeit', p_daten: {} }), null);
    // Nur Daten merken, Status bleibt.
    const m = (await rpc('wunsch_wechsel', { p_id: id, p_von: null, p_nach: null, p_daten: { telegram_nachricht: 77, pr_nummer: 12 } })) as Record<string, unknown>;
    assert.equal(m.status, 'in_arbeit');
    assert.equal(m.telegram_nachricht, 77);
    assert.equal(m.pr_nummer, 12);
  });

  test('Programm und Browser kommen weder an Tabellen noch an Funktionen', async () => {
    for (const rolle of ['anon', 'authenticated']) {
      await assert.rejects(
        pg.transaction(async (tx: Transaction) => {
          await tx.query(`set local role ${rolle}`);
          await tx.query("select public.wunsch_anfrage('x-geraet-1', 10, 10)");
        }),
        /permission denied/,
      );
      await assert.rejects(
        pg.transaction(async (tx: Transaction) => {
          await tx.query(`set local role ${rolle}`);
          await tx.query('select * from public.wuensche');
        }),
        /permission denied/,
      );
    }
  });
});

// ---------- Prüfen und Claude ----------

describe('Prüfen der Eingaben', () => {
  test('nimmt einen gültigen Chatverlauf an', () => {
    const a = pruefeChatAnfrage({
      installation: INSTALLATION,
      betrieb: '  Testbetrieb ',
      version: '1.0.15',
      verlauf: [
        { rolle: 'kunde', text: ' Hallo ' },
        { rolle: 'ki', text: 'Wie kann ich helfen?' },
        { rolle: 'kunde', text: 'Eine Spalte mehr' },
      ],
    });
    assert.equal(a.betrieb, 'Testbetrieb');
    assert.equal(a.verlauf[0]!.text, 'Hallo');
  });

  test('lehnt kaputte oder zu lange Verläufe ab', () => {
    const basis = { installation: INSTALLATION, version: '1.0.0' };
    assert.throws(() => pruefeChatAnfrage({ ...basis, verlauf: [] }), /Keine Nachricht/);
    assert.throws(() => pruefeChatAnfrage({ ...basis, verlauf: [{ rolle: 'ki', text: 'x' }] }), /ungültig/);
    assert.throws(
      () => pruefeChatAnfrage({ ...basis, verlauf: [{ rolle: 'kunde', text: 'a' }, { rolle: 'ki', text: 'b' }] }),
      /ungültig/,
      'letzte Nachricht muss vom Benutzer sein',
    );
    assert.throws(() => pruefeChatAnfrage({ ...basis, verlauf: [{ rolle: 'kunde', text: '   ' }] }), /Leere/);
    assert.throws(
      () => pruefeChatAnfrage({ ...basis, verlauf: [{ rolle: 'kunde', text: 'x'.repeat(GRENZEN.eintragZeichen + 1) }] }),
      /höchstens/,
    );
    assert.throws(() => pruefeChatAnfrage({ installation: 'kurz', verlauf: [{ rolle: 'kunde', text: 'a' }] }), /Installation/);
  });

  test('Einreichung: unbekanntes Risiko zählt als hoch, Leeres wird abgelehnt', () => {
    assert.equal(pruefeEinreichung({ ...EINREICHUNG, risiko: 'egal' }).risiko, 'hoch');
    assert.throws(() => pruefeEinreichung({ ...EINREICHUNG, plan: [] }), /unvollständig/);
  });

  test('Anfrage an Claude: Opus 5.5, Ausweichmodelle, Verlauf als user/assistant', () => {
    const a = anfrageFuerClaude([
      { rolle: 'kunde', text: 'a' },
      { rolle: 'ki', text: 'b' },
      { rolle: 'kunde', text: 'c' },
    ]);
    assert.equal(a.model, 'claude-opus-5-5');
    assert.deepEqual(a.betas, ['server-side-fallback-2026-07-01']);
    assert.equal(a.fallbacks, 'default');
    assert.deepEqual(a.tool_choice, { type: 'auto' });
    assert.equal(a.tools[0]!.strict, true);
    assert.deepEqual(
      a.messages.map((m) => m.role),
      ['user', 'assistant', 'user'],
    );
  });

  test('wertet Antworten aus: Text, Einreichung, Ablehnung', () => {
    assert.deepEqual(
      werteAntwortAus({ stop_reason: 'end_turn', content: [{ type: 'thinking' }, { type: 'text', text: ' Gern. ' }] }),
      { art: 'text', text: 'Gern.' },
    );
    const e = werteAntwortAus({
      stop_reason: 'tool_use',
      content: [{ type: 'tool_use', name: 'wunsch_einreichen', input: EINREICHUNG }],
    });
    assert.equal(e.art, 'einreichen');
    assert.deepEqual(werteAntwortAus({ stop_reason: 'refusal', content: [] }), { art: 'abgelehnt' });
    assert.throws(() => werteAntwortAus({ stop_reason: 'end_turn', content: [] }), /keine Antwort/);
  });

  test('Telegram-Text maskiert HTML', () => {
    const t = wunschText({ ...pruefeEinreichung(EINREICHUNG), titel: '<b>Spalte</b> & mehr' }, 'Betrieb');
    assert.match(t, /&lt;b&gt;Spalte&lt;\/b&gt; &amp; mehr/);
    assert.doesNotMatch(t, /<b>Spalte/);
  });
});

// ---------- wunsch-chat ----------

describe('wunsch-chat', () => {
  function chat(claude: ClaudeAntwort | Error) {
    const telegram = telegramAttrappe();
    const anfragen: unknown[] = [];
    const funktion = chatFunktion({
      oeffentlicheSchluessel: [OEFFENTLICH],
      rpc,
      claude: async (a) => {
        anfragen.push(a);
        if (claude instanceof Error) throw claude;
        return claude;
      },
      telegram: telegram.t,
      protokoll: () => {},
    });
    return { funktion, telegram, anfragen };
  }

  test('ohne passenden Schlüssel geht nichts an Claude', async () => {
    const { funktion, anfragen } = chat({ art: 'text', text: 'x' });
    const r = await funktion(chatAnfrage([{ rolle: 'kunde', text: 'Hallo' }], 'falsch'));
    assert.equal(r.status, 401);
    assert.equal(anfragen.length, 0);
  });

  test('beantwortet eine Nachricht', async () => {
    const { funktion, telegram } = chat({ art: 'text', text: 'Wo genau soll die Spalte stehen?' });
    const r = await funktion(chatAnfrage([{ rolle: 'kunde', text: 'Ich hätte gern eine Spalte' }]));
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { antwort: 'Wo genau soll die Spalte stehen?', eingereicht: false });
    assert.equal(telegram.gesendet.length, 0);
  });

  test('reicht ein: speichert den Wunsch und schickt ihn mit Knöpfen an Telegram', async () => {
    const { funktion, telegram } = chat({ art: 'einreichen', text: '', einreichung: EINREICHUNG });
    const verlauf = [
      { rolle: 'kunde', text: 'Spalte für Lieferdatum' },
      { rolle: 'ki', text: 'Soll ich das so einreichen?' },
      { rolle: 'kunde', text: 'Ja' },
    ];
    const r = await funktion(chatAnfrage(verlauf));
    assert.deepEqual(await r.json(), { antwort: EINREICHUNG.antwort, eingereicht: true });

    const zeilen = await pg.query<{ id: string; status: string; verlauf: unknown; telegram_nachricht: number; betrieb: string }>(
      'select id, status, verlauf, telegram_nachricht, betrieb from public.wuensche',
    );
    assert.equal(zeilen.rows.length, 1);
    const w = zeilen.rows[0]!;
    assert.equal(w.status, 'eingereicht');
    assert.deepEqual(w.verlauf, verlauf);
    assert.equal(w.betrieb, 'Testbetrieb');
    assert.equal(w.telegram_nachricht, 101);

    assert.equal(telegram.gesendet.length, 1);
    assert.match(telegram.gesendet[0]!.text, /Spalte für Lieferdatum/);
    assert.match(telegram.gesendet[0]!.text, /1\. Feld im Datenmodell ergänzen/);
    assert.deepEqual(
      telegram.gesendet[0]!.knoepfe.map((k) => k.daten),
      [`u:${w.id}`, `a:${w.id}`],
    );
  });

  test('ist Telegram nicht erreichbar, bleibt der Wunsch trotzdem gespeichert', async () => {
    const { funktion, telegram } = chat({ art: 'einreichen', text: '', einreichung: EINREICHUNG });
    telegram.kaputt(true);
    const r = await funktion(chatAnfrage([{ rolle: 'kunde', text: 'Ja, bitte einreichen' }]));
    assert.equal((await r.json()).eingereicht, true);
    const n = await pg.query('select 1 from public.wuensche');
    assert.equal(n.rows.length, 1);
  });

  test('meldet höflich, wenn Claude nicht erreichbar ist oder ablehnt', async () => {
    const weg = await chat(new Error('overloaded')).funktion(chatAnfrage([{ rolle: 'kunde', text: 'Hallo' }]));
    assert.equal(weg.status, 502);
    assert.match((await weg.json()).fehler, /nicht erreichbar/);

    const nein = await chat({ art: 'abgelehnt' }).funktion(chatAnfrage([{ rolle: 'kunde', text: 'Hallo' }]));
    assert.equal(nein.status, 200);
    assert.match((await nein.json()).antwort, /nicht helfen/);
  });

  test('nach der Tagesgrenze antwortet Claude nicht mehr', async () => {
    const { funktion, anfragen } = chat({ art: 'text', text: 'ok' });
    await pg.query(
      `insert into public.wunsch_anfragen (installation) select $1 from generate_series(1, ${GRENZEN.anfragenJeInstallation})`,
      [INSTALLATION],
    );
    const r = await funktion(chatAnfrage([{ rolle: 'kunde', text: 'Hallo' }]));
    assert.equal(r.status, 429);
    assert.equal(anfragen.length, 0);
  });
});

// ---------- wunsch-steuerung ----------

describe('wunsch-steuerung', () => {
  function steuerung() {
    const telegram = telegramAttrappe();
    const github = githubAttrappe();
    const funktion = steuerungFunktion({
      telegramGeheimnis: TELEGRAM_GEHEIMNIS,
      rueckmeldungGeheimnis: RUECKMELDUNG,
      inhaber: INHABER,
      rpc,
      telegram: telegram.t,
      github: github.g,
      protokoll: () => {},
    });
    return { funktion, telegram, github };
  }

  test('ohne Geheimnis passiert nichts', async () => {
    const { funktion, github } = steuerung();
    const id = await neuerWunsch();
    const ohne = new Request('http://localhost/', { method: 'POST', body: JSON.stringify({ callback_query: {} }) });
    assert.equal((await funktion(ohne)).status, 401);
    const falsch = new Request('http://localhost/', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'falsch' },
      body: '{}',
    });
    assert.equal((await funktion(falsch)).status, 401);
    assert.equal((await funktion(rueckmeldung({ art: 'fertig', wunsch: id }, 'falsch'))).status, 401);
    assert.equal(github.gestartet.length, 0);
    assert.equal(await status(id), 'eingereicht');
  });

  test('Knöpfe gelten nur für den Inhaber', async () => {
    const { funktion, github, telegram } = steuerung();
    const id = await neuerWunsch();
    const r = await funktion(knopf(`u:${id}`, 1234));
    assert.equal(r.status, 200);
    assert.equal(github.gestartet.length, 0);
    assert.deepEqual(telegram.antworten, ['Nicht erlaubt.']);
    assert.equal(await status(id), 'eingereicht');
  });

  test('Umsetzen startet den Workflow genau einmal, mit dem freigegebenen Plan', async () => {
    const { funktion, github, telegram } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`u:${id}`));
    await funktion(knopf(`u:${id}`)); // doppelt gedrückt
    assert.equal(github.gestartet.length, 1);
    const e = github.gestartet[0]!;
    assert.equal(e.aktion, 'umsetzen');
    assert.equal(e.wunsch, id);
    assert.equal(e.titel, EINREICHUNG.titel);
    assert.match(e.auftrag!, /2\. Spalte in der Tabelle anzeigen/);
    assert.equal(await status(id), 'in_arbeit');
    assert.deepEqual(telegram.geaendert[0], { nachricht: 55, knoepfe: [{ text: '⏳ Wird umgesetzt …', daten: `i:${id}` }] });
    assert.match(telegram.antworten[1]!, /Schon erledigt/);
  });

  test('ist GitHub nicht erreichbar, lässt sich Umsetzen erneut drücken', async () => {
    const { funktion, github, telegram } = steuerung();
    const id = await neuerWunsch();
    github.kaputt(true);
    await funktion(knopf(`u:${id}`));
    assert.equal(await status(id), 'fehler');
    assert.match(telegram.antworten[0]!, /nicht erreichbar/);
    github.kaputt(false);
    await funktion(knopf(`u:${id}`));
    assert.equal(await status(id), 'in_arbeit');
    assert.equal(github.gestartet.length, 1);
  });

  test('Ablehnen', async () => {
    const { funktion, github } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`a:${id}`));
    assert.equal(await status(id), 'abgelehnt');
    await funktion(knopf(`u:${id}`));
    assert.equal(github.gestartet.length, 0, 'ein abgelehnter Wunsch wird nicht mehr umgesetzt');
  });

  test('ganzer Weg: umgesetzt, veröffentlichen, veröffentlicht', async () => {
    const { funktion, github, telegram } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`u:${id}`));

    // Veröffentlichen geht erst, wenn der Workflow fertig gemeldet hat.
    await funktion(knopf(`v:${id}`));
    assert.equal(github.gestartet.length, 1);

    const prUrl = 'https://github.com/besitzer/repo/pull/7';
    const r = await funktion(
      rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 7, pr_url: prUrl, zusammenfassung: 'Spalte ergänzt.', kosten: 1.234 }),
    );
    assert.equal(r.status, 200);
    assert.equal(await status(id), 'fertig');
    const fertig = telegram.gesendet.at(-1)!;
    assert.match(fertig.text, /Tests und Typprüfung bestanden/);
    assert.match(fertig.text, new RegExp(`href="${prUrl}"`));
    assert.match(fertig.text, /1\.23 \$/);
    assert.deepEqual(
      fertig.knoepfe.map((k) => k.daten),
      [`v:${id}`, `x:${id}`],
    );

    // Dieselbe Rückmeldung noch einmal: abgelehnt, keine zweite Nachricht.
    const nochmal = await funktion(rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 7, pr_url: prUrl }));
    assert.equal(nochmal.status, 409);
    assert.equal(telegram.gesendet.length, 1);

    await funktion(knopf(`v:${id}`));
    assert.equal(await status(id), 'veroeffentlichung');
    assert.deepEqual(github.gestartet.at(-1), { aktion: 'veroeffentlichen', wunsch: id, titel: EINREICHUNG.titel, pr: '7' });

    await funktion(rueckmeldung({ art: 'veroeffentlicht', wunsch: id, version: '1.2.4' }));
    assert.equal(await status(id), 'veroeffentlicht');
    assert.match(telegram.gesendet.at(-1)!.text, /Version 1\.2\.4 ist veröffentlicht/);
  });

  test('Bild der Änderung kommt vor der Nachricht, Unbrauchbares wird ignoriert', async () => {
    const { funktion, telegram } = steuerung();
    // Je Installation gilt die Grenze von fünf Wünschen am Tag
    let n = 0;
    const fertig = async (bild: unknown) => {
      const id = await neuerWunsch(`bildtest-${++n}`);
      await funktion(knopf(`u:${id}`));
      const r = await funktion(
        rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 5, pr_url: 'https://github.com/b/r/pull/5', bild }),
      );
      assert.equal(r.status, 200);
    };
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString('base64');

    await fertig(jpeg);
    assert.deepEqual(telegram.bilder.at(-1), { typ: 'image/jpeg', groesse: 7, beschriftung: `🖼 <b>So sieht es aus:</b> ${EINREICHUNG.titel}` });
    await fertig(png);
    assert.equal(telegram.bilder.at(-1)!.typ, 'image/png');
    assert.equal(telegram.bilder.length, 2);

    // Kein Bild, kein Base64, falsches Format, zu groß: nur die Nachricht
    for (const unbrauchbar of [undefined, 'kein base64!', Buffer.from('GIF89a').toString('base64'), 'A'.repeat(2_800_004)]) {
      await fertig(unbrauchbar);
    }
    assert.equal(telegram.bilder.length, 2);
    assert.match(telegram.gesendet.at(-1)!.text, /Umgesetzt/);

    // Klappt das Bild nicht, kommt die Nachricht trotzdem
    const id = await neuerWunsch(`bildtest-${++n}`);
    await funktion(knopf(`u:${id}`));
    telegram.t.sendeBild = async () => {
      throw new Error('Bild zu groß');
    };
    const vorher = telegram.gesendet.length;
    await funktion(rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 6, pr_url: 'https://github.com/b/r/pull/6', bild: jpeg }));
    assert.equal(telegram.gesendet.length, vorher + 1);
    assert.equal(await status(id), 'fertig');
  });

  test('fehlgeschlagene Umsetzung bietet Nochmal und Ablehnen an', async () => {
    const { funktion, telegram } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`u:${id}`));
    await funktion(
      rueckmeldung({ art: 'fehler', schritt: 'umsetzen', wunsch: id, hinweis: 'Tests fehlgeschlagen', link: 'https://github.com/b/r/actions/runs/1' }),
    );
    assert.equal(await status(id), 'fehler');
    const m = telegram.gesendet.at(-1)!;
    assert.match(m.text, /Tests fehlgeschlagen/);
    assert.match(m.text, /actions\/runs\/1/);
    assert.deepEqual(
      m.knoepfe.map((k) => k.daten),
      [`u:${id}`, `a:${id}`],
    );
  });

  test('fehlgeschlagenes Veröffentlichen lässt sich wiederholen', async () => {
    const { funktion, github } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`u:${id}`));
    await funktion(rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 3, pr_url: 'https://github.com/b/r/pull/3' }));
    await funktion(knopf(`v:${id}`));
    await funktion(rueckmeldung({ art: 'fehler', schritt: 'veroeffentlichen', wunsch: id, hinweis: 'Bauen fehlgeschlagen' }));
    assert.equal(await status(id), 'fertig');
    await funktion(knopf(`v:${id}`));
    assert.equal(github.gestartet.filter((e) => e.aktion === 'veroeffentlichen').length, 2);
  });

  test('Verwerfen schließt den Pull Request über den Workflow', async () => {
    const { funktion, github } = steuerung();
    const id = await neuerWunsch();
    await funktion(knopf(`u:${id}`));
    await funktion(rueckmeldung({ art: 'fertig', wunsch: id, pr_nummer: 9, pr_url: 'https://github.com/b/r/pull/9' }));
    await funktion(knopf(`x:${id}`));
    assert.equal(await status(id), 'verworfen');
    assert.deepEqual(github.gestartet.at(-1), { aktion: 'verwerfen', wunsch: id, titel: EINREICHUNG.titel, pr: '9' });
    await funktion(knopf(`v:${id}`));
    assert.equal(github.gestartet.filter((e) => e.aktion === 'veroeffentlichen').length, 0);
  });

  test('lehnt unbekannte Knöpfe und ungültige Rückmeldungen ab', async () => {
    const { funktion, telegram } = steuerung();
    await funktion(knopf('u:keine-uuid'));
    await funktion(knopf('z:00000000-0000-0000-0000-000000000000'));
    assert.deepEqual(telegram.antworten, ['Unbekannter Knopf.', 'Unbekannter Knopf.']);
    const id = await neuerWunsch();
    assert.equal((await funktion(rueckmeldung({ art: 'fertig', wunsch: id, pr_url: 'https://boese.example/pull/1', pr_nummer: 1 }))).status, 400);
    assert.equal((await funktion(rueckmeldung({ art: 'gibtsnicht', wunsch: id }))).status, 400);
  });
});

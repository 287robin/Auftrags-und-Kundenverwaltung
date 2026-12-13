// Auto-Save, während die Excel-Datei in Excel geöffnet ist: Excel sperrt eine
// offene Mappe gegen Schreiben. Das Programm meldet das sichtbar, legt dabei
// nicht bei jedem Versuch eine neue Sicherung an und schreibt die Datei, sobald
// sie wieder geschlossen ist.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Speicherort } from '../shared/types.ts';
import { baueVorlage } from './hilfen/excelVorlage.ts';

const ordner = mkdtempSync(join(tmpdir(), 'auftragsverwaltung-autosave-'));
const daten = join(ordner, 'daten');
process.env.AUFTRAGSVERWALTUNG_DATEN = daten;
process.env.AUFTRAGSVERWALTUNG_KONFIG = join(ordner, 'einstellungen.json');

const { ZUGANG_KOPF, starteServer } = await import('../server/server.ts');

const ZUGANG = 'geheim-autosave-0123';
const kopf = { [ZUGANG_KOPF]: ZUGANG, 'Content-Type': 'application/json' };
let server: Awaited<ReturnType<typeof starteServer>> | null = null;
let sperre: ChildProcess | null = null;

after(async () => {
  sperre?.kill();
  await server?.schliesse();
  rmSync(ordner, { recursive: true, force: true });
});

const warte = (ms: number) => new Promise((weiter) => setTimeout(weiter, ms));

async function bis(bedingung: () => boolean, ms = 10_000): Promise<void> {
  const ende = Date.now() + ms;
  while (!bedingung()) {
    if (Date.now() > ende) throw new Error('Zeit abgelaufen');
    await warte(25);
  }
}

function gesperrt(datei: string): boolean {
  try {
    closeSync(openSync(datei, 'r+'));
    return false;
  } catch (fehler) {
    return (fehler as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

const sicherungen = () => readdirSync(join(daten, 'Sicherungen')).filter((f) => f.includes('-gespeichert-')).length;

test(
  'Excel-Datei in Excel geöffnet: Hinweis, keine Sicherung je Versuch, geschrieben nach dem Schließen',
  { skip: process.platform !== 'win32' && 'Excel sperrt nur unter Windows' },
  async () => {
    server = await starteServer({ port: 0, zugang: ZUGANG, autosaveTakt: 25 });
    const adresse = (pfad: string) => `http://127.0.0.1:${server!.port}${pfad}`;
    const anfrage = async <T>(methode: string, pfad: string, inhalt?: unknown, extra: Record<string, string> = {}) =>
      (await (
        await fetch(adresse(pfad), {
          method: methode,
          headers: { ...kopf, ...extra },
          body: inhalt === undefined ? undefined : inhalt instanceof Buffer ? new Uint8Array(inhalt) : JSON.stringify(inhalt),
        })
      ).json()) as T;
    const stand = () => anfrage<Speicherort>('GET', '/api/speicherort');

    await anfrage('PUT', '/api/autosave', { minuten: 5 });
    const kunde = await anfrage<{ id: number }>('POST', '/api/kunden', { name: 'Autosave GmbH' });
    await anfrage('POST', '/api/auftraege', { kundeId: kunde.id, artikel: 'Reifen' });
    const gewaehlt = await anfrage<{ excel: string }>('POST', '/api/excel-vorlage', await baueVorlage(), {
      'x-auftragsverwaltung': '1',
      'Content-Type': 'application/octet-stream',
    });
    const excel = gewaehlt.excel;
    assert.ok(excel.endsWith('Aufträge.xlsm'));

    // Wie Excel: Datei zum Lesen offen, Schreiben gesperrt
    sperre = spawn('powershell', [
      '-NoProfile',
      '-Command',
      `$d = [IO.File]::Open('${excel.replaceAll("'", "''")}', 'Open', 'Read', 'Read'); Start-Sleep 60`,
    ]);
    await bis(() => gesperrt(excel));

    await anfrage('POST', '/api/auftraege', { kundeId: kunde.id, artikel: 'Felgen' });
    // Sicherungen tragen die Sekunde im Namen
    await warte(1100);
    const ergebnis = await server.speichere();
    assert.equal(ergebnis.excel, null);
    assert.ok(ergebnis.sicherung);
    assert.match(ergebnis.hinweis ?? '', /Aufträge\.xlsm“ ist gerade geöffnet.*mit Auto-Save gleich von selbst/);
    const offen = await stand();
    assert.equal(offen.ungespeichert, true);
    assert.equal(offen.excelHinweis?.grund, 'geoeffnet');

    // Solange die Datei offen ist: kein weiterer Versuch, keine weitere Sicherung
    const vorher = sicherungen();
    await warte(300);
    assert.equal(sicherungen(), vorher);
    assert.equal(server.ungespeichert(), true);

    // Geschlossen: Auto-Save schreibt die Datei gleich, ohne neue Sicherung
    sperre.kill();
    await bis(() => !server!.ungespeichert());
    assert.equal(sicherungen(), vorher);
    const danach = await stand();
    assert.equal(danach.excelHinweis, null);
    assert.equal(danach.ungespeichert, false);
  },
);

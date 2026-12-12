import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DB_DATEI, dbDatei, oeffneDb } from '../server/db.ts';
import { leseMarkenName } from '../server/marke.ts';

test('Markenname: gültige Namen werden übernommen, unbrauchbare verworfen', () => {
  assert.equal(leseMarkenName(JSON.stringify({ name: '  Reifenhaus Muster ' })), 'Reifenhaus Muster');
  assert.equal(leseMarkenName(null), null);
  assert.equal(leseMarkenName('{kaputt'), null);
  assert.equal(leseMarkenName(JSON.stringify({ name: '' })), null);
  // Der Name wird Datei- und Ordnername: keine Zeichen, die Windows dort verbietet
  assert.equal(leseMarkenName(JSON.stringify({ name: 'A/B' })), null);
  assert.equal(leseMarkenName(JSON.stringify({ name: 'Name.' })), null);
  assert.equal(leseMarkenName(JSON.stringify({ name: 'x'.repeat(61) })), null);
});

test('Datenbank im Ordner: auch eine frühere Datei mit anderem Namen wird gefunden', () => {
  const ordner = mkdtempSync(join(tmpdir(), 'auftraege-test-'));
  try {
    assert.equal(dbDatei(ordner), join(ordner, DB_DATEI));
    // Thumbs.db von Windows ist keine Auftragsdatenbank
    writeFileSync(join(ordner, 'Thumbs.db'), 'kein sqlite');
    assert.equal(dbDatei(ordner), join(ordner, DB_DATEI));

    const alt = join(ordner, 'frueher.db');
    oeffneDb(alt).close();
    assert.equal(dbDatei(ordner), alt);

    oeffneDb(join(ordner, DB_DATEI)).close();
    assert.equal(dbDatei(ordner), join(ordner, DB_DATEI));
  } finally {
    rmSync(ordner, { recursive: true, force: true });
  }
});

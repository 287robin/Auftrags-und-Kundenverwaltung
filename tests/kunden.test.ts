import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oeffneDb } from '../server/db.ts';
import { EingabeFehler, ladeDaten, legeAuftragAn, legeKundeAn, loescheKunde } from '../server/repo.ts';

test('Server: Kunde löschen nimmt seine Aufträge mit, andere bleiben', () => {
  const db = oeffneDb(':memory:');
  try {
    const weg = legeKundeAn(db, { name: 'Muster Max' });
    const bleibt = legeKundeAn(db, { name: 'Beispiel Erika' });
    legeAuftragAn(db, { kundeId: weg.id, artikel: 'Winterreifen' });
    legeAuftragAn(db, { kundeId: weg.id, artikel: 'Felgen' });
    legeAuftragAn(db, { kundeId: bleibt.id, artikel: 'Sommerreifen' });

    assert.deepEqual(loescheKunde(db, weg.id), { auftraege: 2 });
    const d = ladeDaten(db);
    assert.deepEqual(
      d.kunden.map((k) => k.name),
      ['Beispiel Erika'],
    );
    assert.deepEqual(
      d.auftraege.map((a) => a.artikel),
      ['Sommerreifen'],
    );

    // Ohne Aufträge geht es genauso; den Namen kann es danach wieder geben.
    const leer = legeKundeAn(db, { name: 'Muster Max' });
    assert.deepEqual(loescheKunde(db, leer.id), { auftraege: 0 });
    assert.throws(
      () => loescheKunde(db, leer.id),
      (f: unknown) => f instanceof EingabeFehler && f.status === 404,
    );
  } finally {
    db.close();
  }
});

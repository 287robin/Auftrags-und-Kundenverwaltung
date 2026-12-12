import { test } from 'node:test';
import assert from 'node:assert/strict';
import { oeffneDb } from '../server/db.ts';
import {
  EingabeFehler,
  ladeDaten,
  legeAuftragAn,
  legeKundeAn,
  loescheAuftraege,
  loescheKunde,
  stelleAuftraegeWiederHer,
} from '../server/repo.ts';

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

test('Server: mehrere Aufträge löschen und das Löschen zurücknehmen', () => {
  const db = oeffneDb(':memory:');
  try {
    const k = legeKundeAn(db, { name: 'Muster Max' });
    const [a, , c] = ['Winterreifen', 'Felgen', 'Sommerreifen'].map((artikel) =>
      legeAuftragAn(db, { kundeId: k.id, artikel, stk: 4 }),
    );

    // Fehlt einer, wird gar nichts gelöscht.
    assert.throws(
      () => loescheAuftraege(db, [a.id, 999]),
      (f: unknown) => f instanceof EingabeFehler && f.status === 404,
    );
    assert.throws(() => loescheAuftraege(db, []), EingabeFehler);
    assert.equal(ladeDaten(db).auftraege.length, 3);

    const geloescht = loescheAuftraege(db, [a.id, c.id, a.id]);
    assert.equal(geloescht.length, 2);
    assert.deepEqual(
      ladeDaten(db).auftraege.map((x) => x.artikel),
      ['Felgen'],
    );

    // Zurück mit Nummer und Platz, als wäre nichts gewesen.
    const wieder = stelleAuftraegeWiederHer(db, geloescht);
    assert.deepEqual(
      wieder.map((x) => [x.id, x.position, x.artikel]),
      [
        [a.id, a.position, 'Winterreifen'],
        [c.id, c.position, 'Sommerreifen'],
      ],
    );
    assert.deepEqual(
      ladeDaten(db).auftraege.map((x) => x.artikel),
      ['Winterreifen', 'Felgen', 'Sommerreifen'],
    );

    // Ist die Nummer inzwischen wieder vergeben, gibt es eine neue.
    const nochmal = loescheAuftraege(db, [c.id]);
    const neu = legeAuftragAn(db, { kundeId: k.id, artikel: 'Ventile' });
    assert.equal(neu.id, c.id);
    const [zurueck] = stelleAuftraegeWiederHer(db, nochmal);
    assert.notEqual(zurueck.id, c.id);
    assert.equal(zurueck.artikel, 'Sommerreifen');
  } finally {
    db.close();
  }
});

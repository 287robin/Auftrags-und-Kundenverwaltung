import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Bezahlstufe } from '../shared/bezahlung.ts';
import {
  STANDARD_BEZAHLSTUFEN,
  findeStufe,
  istBezahlt,
  pruefeBezahlstufen,
  schriftAuf,
} from '../shared/bezahlung.ts';
import { oeffneDb } from '../server/db.ts';
import { EingabeFehler, ladeBezahlstufen, legeAuftragAn, legeKundeAn, speichereBezahlstufen } from '../server/repo.ts';

const STANDARD = STANDARD_BEZAHLSTUFEN;

test('bez.: im Ausgangsstand gilt wie in Excel nur x als bezahlt', () => {
  assert.equal(istBezahlt(STANDARD, 'x'), true);
  assert.equal(istBezahlt(STANDARD, 'X'), true);
  assert.equal(istBezahlt(STANDARD, '0b'), false);
  assert.equal(istBezahlt(STANDARD, ''), false);
  // Auch "bekommen und bezahlt" ist für den Kunden noch offen.
  assert.equal(istBezahlt(STANDARD, '0bgb'), false);
});

test('bez.: Stufen werden am Kürzel erkannt, unbekannte Einträge bleiben offen', () => {
  assert.equal(findeStufe(STANDARD, '0b')?.titel, 'offen');
  assert.equal(findeStufe(STANDARD, ' 0BG ')?.kurz, 'bekommen');
  assert.equal(findeStufe(STANDARD, '0b g b')?.kuerzel, '0bgb');
  assert.equal(findeStufe(STANDARD, 'später'), null);
  assert.equal(findeStufe(STANDARD, ''), null);
  assert.equal(istBezahlt(STANDARD, 'später'), false);
});

test('Prüfung der Stufen: bereinigt Eingaben und lehnt Fehler verständlich ab', () => {
  const [s] = pruefeBezahlstufen([{ kuerzel: ' ü ', titel: ' überwiesen  heute ', kurz: '', farbe: '#9DC3E6' }]);
  assert.deepEqual(s, { kuerzel: 'ü', titel: 'überwiesen heute', kurz: 'überwiesen heute', farbe: '#9dc3e6', bezahlt: false });

  assert.throws(() => pruefeBezahlstufen([]), /mindestens eine/);
  assert.throws(() => pruefeBezahlstufen([{ kuerzel: '', titel: 'a' }]), /Kürzel/);
  assert.throws(() => pruefeBezahlstufen([{ kuerzel: 'a', titel: '' }]), /Bezeichnung/);
  assert.throws(() => pruefeBezahlstufen([{ kuerzel: 'a', titel: 'a', farbe: 'rot' }]), /Farbe/);
  assert.throws(
    () => pruefeBezahlstufen([{ kuerzel: '0b', titel: 'a' }, { kuerzel: '0B ', titel: 'b' }]),
    /doppelt/,
  );
});

test('Schrift auf der Markierung bleibt lesbar', () => {
  assert.equal(schriftAuf('#ffffff'), '#1d1d1b');
  assert.equal(schriftAuf('#92d050'), '#1d1d1b');
  assert.equal(schriftAuf('#1f3864'), '#ffffff');
});

test('Server: Stufen werden gespeichert, benutzte Stufen können nicht verschwinden', () => {
  const db = oeffneDb(':memory:');
  try {
    assert.deepEqual(ladeBezahlstufen(db), STANDARD);

    const kunde = legeKundeAn(db, { name: 'Muster Max' });
    legeAuftragAn(db, { kundeId: kunde.id, bez: '0bg' });

    // Umbenennen, umfärben und eine neue Stufe anhängen geht.
    const neu = STANDARD.map((s) => (s.kuerzel === '0bg' ? { ...s, titel: 'Ware da', farbe: '#ffeb84' } : s));
    neu.push({ kuerzel: 'ü', titel: 'überwiesen', kurz: 'überwiesen', farbe: '#9dc3e6', bezahlt: true });
    speichereBezahlstufen(db, neu);
    assert.equal(findeStufe(ladeBezahlstufen(db), '0bg')?.titel, 'Ware da');
    assert.equal(ladeBezahlstufen(db).length, 5);

    // Unbenutzte Stufen dürfen weg, benutzte nicht – auch nicht über ein geändertes Kürzel.
    speichereBezahlstufen(db, neu.filter((s) => s.kuerzel !== '0bgb'));
    assert.throws(
      () => speichereBezahlstufen(db, neu.filter((s) => s.kuerzel !== '0bg')),
      (f: unknown) => f instanceof EingabeFehler && /0bg.*1 Auftrag/.test(f.message),
    );
    assert.throws(
      () => speichereBezahlstufen(db, neu.map((s) => (s.kuerzel === '0bg' ? { ...s, kuerzel: '0bw' } : s))),
      EingabeFehler,
    );
    assert.throws(() => speichereBezahlstufen(db, [{ kuerzel: '', titel: 'x' }]), EingabeFehler);
  } finally {
    db.close();
  }
});

test('Server: geändertes Kürzel wird in alle Aufträge der Stufe übernommen', () => {
  const db = oeffneDb(':memory:');
  try {
    const kunde = legeKundeAn(db, { name: 'Muster Max' });
    for (const bez of ['0b', ' 0B ', '0bg', 'x', 'später']) legeAuftragAn(db, { kundeId: kunde.id, bez });
    const bezWerte = () => (db.prepare('SELECT bez FROM auftraege ORDER BY id').all() as { bez: string }[]).map((z) => z.bez);
    const mitVorher = (stufen: Bezahlstufe[]) => stufen.map((s) => ({ ...s, vorher: s.kuerzel }));

    // 0b heißt jetzt "o"; auch abweichende Schreibweisen werden umgestellt.
    const umbenannt = mitVorher(STANDARD).map((s) => (s.kuerzel === '0b' ? { ...s, kuerzel: 'o' } : s));
    assert.equal(speichereBezahlstufen(db, umbenannt).umbenannt, 2);
    assert.deepEqual(bezWerte(), ['o', 'o', '0bg', 'x', 'später']);
    assert.equal(findeStufe(ladeBezahlstufen(db), 'o')?.titel, 'offen');

    // Zwei Kürzel tauschen geht in einem Schritt.
    const getauscht = mitVorher(ladeBezahlstufen(db)).map((s) =>
      s.kuerzel === 'o' ? { ...s, kuerzel: '0bg' } : s.kuerzel === '0bg' ? { ...s, kuerzel: 'o' } : s,
    );
    assert.equal(speichereBezahlstufen(db, getauscht).umbenannt, 3);
    assert.deepEqual(bezWerte(), ['0bg', '0bg', 'o', 'x', 'später']);
    assert.equal(findeStufe(ladeBezahlstufen(db), '0bg')?.titel, 'offen');

    // Ohne Änderung am Kürzel bleiben die Aufträge unberührt.
    assert.equal(speichereBezahlstufen(db, mitVorher(ladeBezahlstufen(db))).umbenannt, 0);

    // Eine bisherige Stufe darf nicht zwei neuen zugeordnet werden.
    const doppelt = [...mitVorher(ladeBezahlstufen(db)), { ...STANDARD[0], kuerzel: 'n', vorher: 'x' }];
    assert.throws(() => speichereBezahlstufen(db, doppelt), EingabeFehler);
    assert.deepEqual(bezWerte(), ['0bg', '0bg', 'o', 'x', 'später']);
  } finally {
    db.close();
  }
});

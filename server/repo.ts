// Lesen und Schreiben von Kunden, Aufträgen und Einstellungen inklusive Eingabeprüfung.

import type { DatabaseSync } from 'node:sqlite';
import { STANDARD_BEZAHLSTUFEN, kuerzelSchluessel, pruefeBezahlstufen } from '../shared/bezahlung.ts';
import type { Bezahlstufe } from '../shared/bezahlung.ts';
import { namensSchluessel } from '../shared/calc.ts';
import {
  MAX_EIGENE_SPALTEN,
  leseEigeneWerte,
  neueEigeneSpaltenId,
  pruefeEigeneArt,
  pruefeEigeneSpalten,
  pruefeEigeneWerte,
  pruefeEigenenTitel,
} from '../shared/eigeneSpalten.ts';
import type { EigeneSpalte, EigeneWerte } from '../shared/eigeneSpalten.ts';
import type { Auftrag, AuftragEingabe, Daten, Kunde, KundeEingabe } from '../shared/types.ts';

/** Fehler, den der Benutzer durch eine andere Eingabe beheben kann. */
export class EingabeFehler extends Error {
  status: number;
  constructor(meldung: string, status = 400) {
    super(meldung);
    this.status = status;
  }
}

/** Führt eine Prüfung aus und macht aus ihrem Fehler einen EingabeFehler. */
function geprueft<T>(pruefung: () => T): T {
  try {
    return pruefung();
  } catch (fehler) {
    throw new EingabeFehler(fehler instanceof Error ? fehler.message : 'Ungültige Eingabe.');
  }
}

type Zeile = Record<string, unknown>;

function alsKunde(z: Zeile): Kunde {
  return {
    id: z.id as number,
    name: z.name as string,
    telefon: z.telefon as string,
    notiz: z.notiz as string,
    erstelltAm: z.erstellt_am as string,
  };
}

function alsAuftrag(z: Zeile): Auftrag {
  return {
    id: z.id as number,
    kundeId: z.kunde_id as number,
    position: z.position as number,
    datum: z.datum as string | null,
    stk: z.stk as number | null,
    artikel: z.artikel as string,
    artikelLink: z.artikel_link as string | null,
    ekNetto: z.ek_netto as number | null,
    vkNetto: z.vk_netto as number | null,
    vkBrutto: z.vk_brutto as number | null,
    vkGesamtManuell: z.vk_gesamt_manuell as number | null,
    bez: z.bez as string,
    tel: z.tel as string,
    bestellung: z.bestellung as string,
    tel2: z.tel2 as string,
    lager: z.lager as string,
    notiz: z.notiz as string,
    eigene: leseEigeneWerte(z.eigene),
  };
}

// ---------- Eingabeprüfung ----------

function text(wert: unknown, maxLaenge = 500): string {
  if (wert == null) return '';
  return String(wert).trim().slice(0, maxLaenge);
}

function zahl(wert: unknown, feld: string): number | null {
  if (wert == null || wert === '') return null;
  const n = typeof wert === 'number' ? wert : Number(String(wert).replace(',', '.'));
  if (!Number.isFinite(n)) throw new EingabeFehler(`${feld}: „${String(wert)}“ ist keine Zahl.`);
  return n;
}

function datum(wert: unknown): string | null {
  if (wert == null || wert === '') return null;
  const s = String(wert);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
    throw new EingabeFehler(`Datum „${s}“ ist ungültig.`);
  }
  return s;
}

function link(wert: unknown): string | null {
  const s = text(wert, 2000);
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) throw new EingabeFehler('Der Artikel-Link muss mit http:// oder https:// beginnen.');
  return s;
}

function pruefeKunde(eingabe: Partial<KundeEingabe>): KundeEingabe {
  const name = text(eingabe.name, 200).replace(/\s+/g, ' ');
  if (!name) throw new EingabeFehler('Bitte einen Namen eingeben.');
  return { name, telefon: text(eingabe.telefon, 100), notiz: text(eingabe.notiz, 2000) };
}

/**
 * Prüft einen Auftrag. Fehlen die Werte der eigenen Spalten ganz (etwa von einer
 * älteren Oberfläche), bleiben die bisherigen erhalten.
 */
function pruefeAuftrag(db: DatabaseSync, e: Partial<AuftragEingabe>, bisherEigene: EigeneWerte = {}): AuftragEingabe {
  const kundeId = zahl(e.kundeId, 'Kunde');
  if (kundeId == null || !db.prepare('SELECT 1 FROM kunden WHERE id = ?').get(kundeId)) {
    throw new EingabeFehler('Bitte einen Kunden auswählen.');
  }
  return {
    kundeId,
    datum: datum(e.datum),
    stk: zahl(e.stk, 'Stk.'),
    artikel: text(e.artikel, 1000),
    artikelLink: link(e.artikelLink),
    ekNetto: zahl(e.ekNetto, 'Netto EK'),
    vkNetto: zahl(e.vkNetto, 'VK netto'),
    vkBrutto: zahl(e.vkBrutto, 'VK inkl.'),
    vkGesamtManuell: zahl(e.vkGesamtManuell, 'VK gesamt'),
    bez: text(e.bez, 50),
    tel: text(e.tel, 200),
    bestellung: text(e.bestellung, 200),
    tel2: text(e.tel2, 200),
    lager: text(e.lager, 200),
    notiz: text(e.notiz, 2000),
    eigene:
      e.eigene === undefined ? bisherEigene : geprueft(() => pruefeEigeneWerte(ladeEigeneSpalten(db), e.eigene)),
  };
}

// ---------- Abfragen ----------

export function ladeDaten(db: DatabaseSync): Daten {
  return {
    kunden: (db.prepare('SELECT * FROM kunden ORDER BY name_schluessel').all() as Zeile[]).map(alsKunde),
    auftraege: (db.prepare('SELECT * FROM auftraege ORDER BY position').all() as Zeile[]).map(alsAuftrag),
    bezahlstufen: ladeBezahlstufen(db),
    eigeneSpalten: ladeEigeneSpalten(db),
  };
}

// ---------- Eigene Spalten ----------

const SCHLUESSEL_EIGENE_SPALTEN = 'eigene_spalten';

export function ladeEigeneSpalten(db: DatabaseSync): EigeneSpalte[] {
  const z = db.prepare('SELECT wert FROM einstellungen WHERE schluessel = ?').get(SCHLUESSEL_EIGENE_SPALTEN) as
    | { wert: string }
    | undefined;
  if (!z) return [];
  try {
    return pruefeEigeneSpalten(JSON.parse(z.wert));
  } catch {
    return [];
  }
}

/** Schreibt schon geprüfte Spalten (z. B. beim Import). */
export function speichereEigeneSpaltenDirekt(db: DatabaseSync, spalten: EigeneSpalte[]): void {
  db.prepare(
    'INSERT INTO einstellungen (schluessel, wert) VALUES (?, ?) ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert',
  ).run(SCHLUESSEL_EIGENE_SPALTEN, JSON.stringify(spalten));
}

export function legeEigeneSpalteAn(
  db: DatabaseSync,
  eingabe: { titel?: unknown; art?: unknown },
): { spalte: EigeneSpalte; eigeneSpalten: EigeneSpalte[] } {
  const bisher = ladeEigeneSpalten(db);
  if (bisher.length >= MAX_EIGENE_SPALTEN) {
    throw new EingabeFehler(`Höchstens ${MAX_EIGENE_SPALTEN} eigene Spalten sind möglich.`);
  }
  const spalte: EigeneSpalte = {
    id: neueEigeneSpaltenId(bisher),
    titel: geprueft(() => pruefeEigenenTitel(eingabe.titel)),
    art: geprueft(() => pruefeEigeneArt(eingabe.art)),
  };
  const eigeneSpalten = [...bisher, spalte];
  speichereEigeneSpaltenDirekt(db, eigeneSpalten);
  return { spalte, eigeneSpalten };
}

function findeEigeneSpalte(db: DatabaseSync, id: string): EigeneSpalte[] {
  const spalten = ladeEigeneSpalten(db);
  if (!spalten.some((s) => s.id === id)) throw new EingabeFehler('Diese Spalte gibt es nicht mehr.', 404);
  return spalten;
}

export function benenneEigeneSpalteUm(db: DatabaseSync, id: string, titel: unknown): { eigeneSpalten: EigeneSpalte[] } {
  const neuerTitel = geprueft(() => pruefeEigenenTitel(titel));
  const eigeneSpalten = findeEigeneSpalte(db, id).map((s) => (s.id === id ? { ...s, titel: neuerTitel } : s));
  speichereEigeneSpaltenDirekt(db, eigeneSpalten);
  return { eigeneSpalten };
}

/** Wie viele Aufträge in einer eigenen Spalte etwas eingetragen haben */
export function zaehleEintraegeInSpalte(db: DatabaseSync, id: string): number {
  return (
    db.prepare('SELECT count(*) AS n FROM auftraege WHERE json_extract(eigene, ?) IS NOT NULL').get(jsonPfad(id)) as {
      n: number;
    }
  ).n;
}

const jsonPfad = (id: string) => `$."${id}"`;

/** Löscht eine eigene Spalte samt allen Einträgen darin. */
export function loescheEigeneSpalte(
  db: DatabaseSync,
  id: string,
): { eigeneSpalten: EigeneSpalte[]; geleert: number } {
  const eigeneSpalten = findeEigeneSpalte(db, id).filter((s) => s.id !== id);
  db.exec('BEGIN');
  try {
    const { changes } = db
      .prepare('UPDATE auftraege SET eigene = json_remove(eigene, ?) WHERE json_extract(eigene, ?) IS NOT NULL')
      .run(jsonPfad(id), jsonPfad(id));
    speichereEigeneSpaltenDirekt(db, eigeneSpalten);
    db.exec('COMMIT');
    return { eigeneSpalten, geleert: Number(changes) };
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
}

// ---------- Bezahlstufen ----------

const SCHLUESSEL_BEZAHLSTUFEN = 'bezahlstufen';

export function ladeBezahlstufen(db: DatabaseSync): Bezahlstufe[] {
  const z = db.prepare('SELECT wert FROM einstellungen WHERE schluessel = ?').get(SCHLUESSEL_BEZAHLSTUFEN) as
    | { wert: string }
    | undefined;
  if (!z) return STANDARD_BEZAHLSTUFEN;
  try {
    return pruefeBezahlstufen(JSON.parse(z.wert));
  } catch {
    // Beschädigter Eintrag: lieber mit dem Ausgangsstand weiterarbeiten als gar nicht.
    return STANDARD_BEZAHLSTUFEN;
  }
}

/**
 * Speichert geänderte Stufen. Bekommt eine Stufe ein neues Kürzel (erkennbar
 * an "vorher"), erhalten alle Aufträge mit dem alten Kürzel das neue – in einem
 * Schritt, sodass auch zwei Kürzel getauscht werden können. Eine Stufe, die
 * noch in Aufträgen steht, darf dagegen nicht verschwinden, sonst wüssten diese
 * Aufträge nicht mehr, ob sie bezahlt sind.
 */
export function speichereBezahlstufen(
  db: DatabaseSync,
  eingabe: unknown,
): { stufen: Bezahlstufe[]; umbenannt: number } {
  let stufen: Bezahlstufe[];
  try {
    stufen = pruefeBezahlstufen(eingabe);
  } catch (fehler) {
    throw new EingabeFehler(fehler instanceof Error ? fehler.message : 'Ungültige Stufen.');
  }
  const bisher = ladeBezahlstufen(db);
  const bisherSchluessel = new Set(bisher.map((s) => kuerzelSchluessel(s.kuerzel)));

  // Schlüssel des bisherigen Kürzels → neues Kürzel
  const umbenennen = new Map<string, string>();
  const zugeordnet = new Set<string>();
  (eingabe as { vorher?: unknown }[]).forEach((e, i) => {
    const vorher = typeof e?.vorher === 'string' ? kuerzelSchluessel(e.vorher) : '';
    if (!vorher || !bisherSchluessel.has(vorher)) return;
    if (zugeordnet.has(vorher)) throw new EingabeFehler('Eine bisherige Stufe ist mehrfach zugeordnet.');
    zugeordnet.add(vorher);
    if (vorher !== kuerzelSchluessel(stufen[i].kuerzel)) umbenennen.set(vorher, stufen[i].kuerzel);
  });

  const neueSchluessel = new Set(stufen.map((s) => kuerzelSchluessel(s.kuerzel)));
  const verwendet = new Map<string, number>();
  for (const { bez, n } of db.prepare('SELECT bez, count(*) AS n FROM auftraege GROUP BY bez').all() as {
    bez: string;
    n: number;
  }[]) {
    const k = kuerzelSchluessel(bez);
    if (k) verwendet.set(k, (verwendet.get(k) ?? 0) + n);
  }
  for (const alt of bisher) {
    const k = kuerzelSchluessel(alt.kuerzel);
    const anzahl = verwendet.get(k) ?? 0;
    if (anzahl > 0 && !neueSchluessel.has(k) && !umbenennen.has(k)) {
      throw new EingabeFehler(
        `Die Stufe „${alt.kuerzel}“ steht noch in ${anzahl} ${anzahl === 1 ? 'Auftrag' : 'Aufträgen'} und kann nicht entfernt werden.`,
      );
    }
  }

  let umbenannt = 0;
  db.exec('BEGIN');
  try {
    if (umbenennen.size > 0) {
      const aendere = db.prepare('UPDATE auftraege SET bez = ? WHERE id = ?');
      for (const { id, bez } of db.prepare('SELECT id, bez FROM auftraege').all() as { id: number; bez: string }[]) {
        const neu = umbenennen.get(kuerzelSchluessel(bez));
        if (neu === undefined) continue;
        aendere.run(neu, id);
        umbenannt += 1;
      }
    }
    speichereBezahlstufenDirekt(db, stufen);
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  return { stufen, umbenannt };
}

/** Schreibt schon geprüfte Stufen ohne Abgleich mit den Aufträgen (z. B. beim Import). */
export function speichereBezahlstufenDirekt(db: DatabaseSync, stufen: Bezahlstufe[]): void {
  db.prepare(
    'INSERT INTO einstellungen (schluessel, wert) VALUES (?, ?) ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert',
  ).run(SCHLUESSEL_BEZAHLSTUFEN, JSON.stringify(stufen));
}

function ladeKunde(db: DatabaseSync, id: number): Kunde {
  const z = db.prepare('SELECT * FROM kunden WHERE id = ?').get(id) as Zeile | undefined;
  if (!z) throw new EingabeFehler('Kunde nicht gefunden.', 404);
  return alsKunde(z);
}

function ladeAuftrag(db: DatabaseSync, id: number): Auftrag {
  const z = db.prepare('SELECT * FROM auftraege WHERE id = ?').get(id) as Zeile | undefined;
  if (!z) throw new EingabeFehler('Auftrag nicht gefunden.', 404);
  return alsAuftrag(z);
}

function pruefeNameFrei(db: DatabaseSync, name: string, ausserId?: number): string {
  const schluessel = namensSchluessel(name);
  const vorhanden = db
    .prepare('SELECT id, name FROM kunden WHERE name_schluessel = ?')
    .get(schluessel) as { id: number; name: string } | undefined;
  if (vorhanden && vorhanden.id !== ausserId) {
    throw new EingabeFehler(`Den Kunden „${vorhanden.name}“ gibt es bereits.`, 409);
  }
  return schluessel;
}

export function legeKundeAn(db: DatabaseSync, eingabe: Partial<KundeEingabe>): Kunde {
  const k = pruefeKunde(eingabe);
  const schluessel = pruefeNameFrei(db, k.name);
  const { lastInsertRowid } = db
    .prepare('INSERT INTO kunden (name, name_schluessel, telefon, notiz) VALUES (?, ?, ?, ?)')
    .run(k.name, schluessel, k.telefon, k.notiz);
  return ladeKunde(db, Number(lastInsertRowid));
}

export function aendereKunde(db: DatabaseSync, id: number, eingabe: Partial<KundeEingabe>): Kunde {
  ladeKunde(db, id);
  const k = pruefeKunde(eingabe);
  const schluessel = pruefeNameFrei(db, k.name, id);
  db.prepare('UPDATE kunden SET name = ?, name_schluessel = ?, telefon = ?, notiz = ? WHERE id = ?').run(
    k.name,
    schluessel,
    k.telefon,
    k.notiz,
    id,
  );
  return ladeKunde(db, id);
}

export function zaehleAuftraegeVonKunde(db: DatabaseSync, kundeId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM auftraege WHERE kunde_id = ?').get(kundeId) as { n: number }).n;
}

/** Löscht einen Kunden; seine Aufträge gehen mit. Gibt zurück, wie viele es waren. */
export function loescheKunde(db: DatabaseSync, id: number): { auftraege: number } {
  ladeKunde(db, id);
  const auftraege = zaehleAuftraegeVonKunde(db, id);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM auftraege WHERE kunde_id = ?').run(id);
    db.prepare('DELETE FROM kunden WHERE id = ?').run(id);
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  return { auftraege };
}

const AUFTRAG_SPALTEN = [
  'kunde_id',
  'datum',
  'stk',
  'artikel',
  'artikel_link',
  'ek_netto',
  'vk_netto',
  'vk_brutto',
  'vk_gesamt_manuell',
  'bez',
  'tel',
  'bestellung',
  'tel2',
  'lager',
  'notiz',
  'eigene',
] as const;

function auftragWerte(a: AuftragEingabe): (string | number | null)[] {
  return [
    a.kundeId,
    a.datum,
    a.stk,
    a.artikel,
    a.artikelLink,
    a.ekNetto,
    a.vkNetto,
    a.vkBrutto,
    a.vkGesamtManuell,
    a.bez,
    a.tel,
    a.bestellung,
    a.tel2,
    a.lager,
    a.notiz,
    JSON.stringify(a.eigene),
  ];
}

export function legeAuftragAn(db: DatabaseSync, eingabe: Partial<AuftragEingabe>): Auftrag {
  const a = pruefeAuftrag(db, eingabe);
  const { naechste } = db.prepare('SELECT coalesce(max(position), 0) + 1 AS naechste FROM auftraege').get() as {
    naechste: number;
  };
  const platzhalter = AUFTRAG_SPALTEN.map(() => '?').join(', ');
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO auftraege (position, ${AUFTRAG_SPALTEN.join(', ')}) VALUES (?, ${platzhalter})`)
    .run(naechste, ...auftragWerte(a));
  return ladeAuftrag(db, Number(lastInsertRowid));
}

export function aendereAuftrag(db: DatabaseSync, id: number, eingabe: Partial<AuftragEingabe>): Auftrag {
  const bisher = ladeAuftrag(db, id);
  const a = pruefeAuftrag(db, eingabe, bisher.eigene);
  const zuweisungen = AUFTRAG_SPALTEN.map((s) => `${s} = ?`).join(', ');
  db.prepare(
    `UPDATE auftraege SET ${zuweisungen}, geaendert_am = datetime('now', 'localtime') WHERE id = ?`,
  ).run(...auftragWerte(a), id);
  return ladeAuftrag(db, id);
}

/** Gelöschte Aufträge, genau so, wie sie in der Datenbank standen */
export type GeloeschteAuftraege = readonly Zeile[];

/**
 * Löscht mehrere Aufträge auf einmal. Fehlt einer, bleibt alles, wie es war.
 * Zurück kommen die gelöschten Zeilen, damit sich das Löschen zurücknehmen lässt.
 */
export function loescheAuftraege(db: DatabaseSync, ids: unknown): GeloeschteAuftraege {
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isSafeInteger(id))) {
    throw new EingabeFehler('Keine Aufträge zum Löschen angegeben.');
  }
  const lies = db.prepare('SELECT * FROM auftraege WHERE id = ?');
  const loesche = db.prepare('DELETE FROM auftraege WHERE id = ?');
  const geloescht: Zeile[] = [];
  db.exec('BEGIN');
  try {
    for (const id of new Set(ids as number[])) {
      const z = lies.get(id) as Zeile | undefined;
      if (!z) throw new EingabeFehler('Auftrag nicht gefunden.', 404);
      loesche.run(id);
      geloescht.push(z);
    }
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  return geloescht;
}

/**
 * Nimmt ein Löschen zurück: Die Aufträge kommen mit ihrer Nummer und an ihren
 * alten Platz zurück. Ist die Nummer inzwischen vergeben, bekommen sie eine neue.
 * Aufträge eines inzwischen gelöschten Kunden bleiben weg.
 */
export function stelleAuftraegeWiederHer(db: DatabaseSync, zeilen: GeloeschteAuftraege): Auftrag[] {
  const kundeDa = db.prepare('SELECT 1 FROM kunden WHERE id = ?');
  const nummerFrei = db.prepare('SELECT 1 FROM auftraege WHERE id = ?');
  const ids: number[] = [];
  db.exec('BEGIN');
  try {
    for (const z of zeilen) {
      if (!kundeDa.get(z.kunde_id as number)) continue;
      const { id, ...rest } = z;
      const werte: Zeile = nummerFrei.get(id as number) ? rest : z;
      const spalten = Object.keys(werte);
      const { lastInsertRowid } = db
        .prepare(`INSERT INTO auftraege (${spalten.join(', ')}) VALUES (${spalten.map(() => '?').join(', ')})`)
        .run(...(Object.values(werte) as (string | number | null)[]));
      ids.push(Number(lastInsertRowid));
    }
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
  return ids.map((id) => ladeAuftrag(db, id));
}

export function loescheAuftrag(db: DatabaseSync, id: number): void {
  ladeAuftrag(db, id);
  db.prepare('DELETE FROM auftraege WHERE id = ?').run(id);
}

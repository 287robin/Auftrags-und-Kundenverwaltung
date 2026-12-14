// Online-Abgleich der lokalen Datenbank mit der Cloud.
//
// Die lokale Datenbank bleibt die Arbeitsgrundlage; die Cloud gleicht zwischen
// den Geräten ab. Ein Durchlauf:
//   1. Änderungen anderer Geräte holen (nur im vollen Abgleich). Was hier
//      unverändert ist, wird übernommen; was hier auch geändert wurde, wird Feld
//      für Feld zusammengeführt. Haben beide Seiten dasselbe Feld verschieden
//      geändert, entsteht ein Konflikt, und der Datensatz bleibt unangetastet,
//      bis jemand entscheidet.
//   2. Eigene Änderungen hochladen. Die Cloud speichert nur, wenn sie noch den
//      Stand hat, auf dem die Änderung beruht – sonst zurück zu 1.
//   3. Gegenprüfen: Anzahl und exakte Summen hier und in der Cloud.
// Alles, was hier geschrieben wird, geschieht in einer Transaktion: entweder
// ganz oder gar nicht. Vor dem Übernehmen fremder Änderungen gibt es eine
// Sicherungskopie.

import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  GEPRUEFTE_SUMMEN,
  dezimalSumme,
  fuehreZusammen,
  gleich,
  gleicherBetrag,
  unterschiede,
} from '../shared/abgleich.ts';
import type {
  AbgleichModus,
  DatensatzArt,
  Dokument,
  KonfliktAnzeige,
  KonfliktWahl,
  Pruefergebnis,
} from '../shared/abgleich.ts';
import { pruefeBezahlstufen } from '../shared/bezahlung.ts';
import { namensSchluessel } from '../shared/calc.ts';
import { leseEigeneWerte, pruefeEigeneSpalten } from '../shared/eigeneSpalten.ts';
import { pruefeEntfernteSpalten } from '../shared/entfernteSpalten.ts';
import { GETEILTE_EINSTELLUNGEN, erfasseBestand, leseInfo, setzeInfo, still } from './abgleichDb.ts';

// ---------- Schnittstelle zur Cloud ----------

export interface CloudSatz {
  uid: string;
  art: DatensatzArt;
  version: number;
  folge: number;
  daten: Dokument | null;
  geloescht: boolean;
}

export interface Posten {
  uid: string;
  art: DatensatzArt;
  basis: number;
  daten: Dokument | null;
  aenderung: string;
}

export type Ergebnis =
  | { uid: string; status: 'ok'; version: number }
  | { uid: string; status: 'konflikt'; version: number; daten: Dokument | null; geloescht: boolean }
  | { uid: string; status: 'kunde_fehlt' }
  | { uid: string; status: 'name_vergeben'; anderer: { uid: string; version: number; daten: Dokument } }
  | { uid: string; status: 'hat_auftraege'; version: number; daten: Dokument }
  | { uid: string; status: 'unbekannt' };

export interface CloudStand {
  folge: number;
  kunden: number;
  auftraege: number;
  summen: Record<string, string>;
}

/** Die Funktionen aus supabase/abgleich.sql */
export interface Cloud {
  /** Betrieb des angemeldeten Kontos (legt beim ersten Mal einen an) */
  betrieb(): Promise<{ betrieb: string; folge: number; anzahl: number }>;
  hochladen(betrieb: string, geraet: string, posten: Posten[]): Promise<{ ergebnisse: Ergebnis[] }>;
  holen(betrieb: string, ab: number, anzahl: number): Promise<CloudSatz[]>;
  stand(betrieb: string): Promise<CloudStand>;
}

export type FehlerArt = 'fremde_daten' | 'anderer_betrieb' | 'daten' | 'verbindung' | 'abgemeldet' | 'cloud' | 'wartet';

export class AbgleichFehler extends Error {
  art: FehlerArt;
  constructor(meldung: string, art: FehlerArt) {
    super(meldung);
    this.art = art;
  }
}

// ---------- Lokale Datensätze als Dokumente ----------

type Zeile = Record<string, unknown>;

interface AbgleichZeile {
  art: DatensatzArt;
  schluessel: string;
  uid: string;
  version: number;
  basis: string | null;
  offen: number;
  geloescht: number;
  stand: number;
  aenderung: string | null;
  aenderung_stand: number | null;
}

interface KonfliktZeile {
  uid: string;
  art: DatensatzArt;
  typ: KonfliktAnzeige['typ'];
  lokal: string | null;
  cloud: string | null;
  basis: string | null;
  cloud_version: number;
  cloud_geloescht: number;
  felder: string;
}

const zeileZuUid = (db: DatabaseSync, uid: string) =>
  db.prepare('SELECT * FROM abgleich WHERE uid = ?').get(uid) as AbgleichZeile | undefined;

const zeileZuSchluessel = (db: DatabaseSync, art: DatensatzArt, schluessel: string) =>
  db.prepare('SELECT * FROM abgleich WHERE art = ? AND schluessel = ?').get(art, schluessel) as AbgleichZeile | undefined;

const konfliktZu = (db: DatabaseSync, uid: string) =>
  db.prepare('SELECT * FROM abgleich_konflikte WHERE uid = ?').get(uid) as KonfliktZeile | undefined;

function uidVonKunde(db: DatabaseSync, kundeId: number): string {
  const z = zeileZuSchluessel(db, 'kunde', String(kundeId));
  if (!z) throw new AbgleichFehler(`Kunde ${kundeId} ist für den Abgleich nicht erfasst.`, 'daten');
  return z.uid;
}

/** Hinweise eines Durchlaufs, die der Benutzer sehen soll */
let hinweiseDesLaufs: string[] = [];

function kundeIdVonUid(db: DatabaseSync, uid: string): number {
  const z = zeileZuUid(db, uid);
  if (z && z.art === 'kunde' && z.geloescht && z.basis) {
    // Hier gelöscht, aber auf einem anderen Gerät hat der Kunde einen Auftrag
    // bekommen: Kunden wiederherstellen, statt den Auftrag zu verlieren.
    const basis = JSON.parse(z.basis) as Dokument;
    const schluessel = schreibeLokal(db, 'kunde', null, basis);
    db.prepare('UPDATE abgleich SET schluessel = ?, geloescht = 0, offen = 0 WHERE uid = ?').run(schluessel, uid);
    hinweiseDesLaufs.push(
      `Kunde „${String(basis.name)}“ wurde wiederhergestellt: Auf einem anderen Gerät hat er einen Auftrag bekommen.`,
    );
    return Number(schluessel);
  }
  if (!z || z.art !== 'kunde' || z.geloescht) {
    throw new AbgleichFehler('Ein Auftrag aus der Cloud verweist auf einen Kunden, den es hier nicht gibt.', 'daten');
  }
  return Number(z.schluessel);
}

function kundeDokument(z: Zeile): Dokument {
  return {
    name: z.name,
    nameSchluessel: z.name_schluessel,
    telefon: z.telefon,
    notiz: z.notiz,
    erstelltAm: z.erstellt_am,
  };
}

function auftragDokument(db: DatabaseSync, z: Zeile): Dokument {
  return {
    kunde: uidVonKunde(db, z.kunde_id as number),
    position: z.position,
    datum: z.datum,
    stk: z.stk,
    artikel: z.artikel,
    artikelLink: z.artikel_link,
    ekNetto: z.ek_netto,
    vkNetto: z.vk_netto,
    vkBrutto: z.vk_brutto,
    vkGesamtManuell: z.vk_gesamt_manuell,
    bez: z.bez,
    tel: z.tel,
    bestellung: z.bestellung,
    tel2: z.tel2,
    lager: z.lager,
    notiz: z.notiz,
    eigene: leseEigeneWerte(z.eigene),
    erstelltAm: z.erstellt_am,
    geaendertAm: z.geaendert_am,
  };
}

/** Der Datensatz hier als Dokument; null, wenn es ihn nicht (mehr) gibt */
export function lokalesDokument(db: DatabaseSync, art: DatensatzArt, schluessel: string): Dokument | null {
  if (art === 'kunde') {
    const z = db.prepare('SELECT * FROM kunden WHERE id = ?').get(Number(schluessel)) as Zeile | undefined;
    return z ? kundeDokument(z) : null;
  }
  if (art === 'auftrag') {
    const z = db.prepare('SELECT * FROM auftraege WHERE id = ?').get(Number(schluessel)) as Zeile | undefined;
    return z ? auftragDokument(db, z) : null;
  }
  const z = db.prepare('SELECT wert FROM einstellungen WHERE schluessel = ?').get(schluessel) as { wert: string } | undefined;
  return z ? { schluessel, wert: JSON.parse(z.wert) } : null;
}

// ---------- Dokumente aus der Cloud prüfen und hier schreiben ----------

function fehlerhaft(uid: string, was: string): never {
  throw new AbgleichFehler(`Datensatz ${uid} aus der Cloud ist unbrauchbar (${was}). Es wurde nichts übernommen.`, 'daten');
}

const istText = (w: unknown) => typeof w === 'string';
const istZahlOderLeer = (w: unknown) => w === null || (typeof w === 'number' && Number.isFinite(w));
const istTextOderLeer = (w: unknown) => w === null || typeof w === 'string';

/** Prüft ein Dokument aus der Cloud, bevor irgendetwas davon hier landet. */
export function pruefeDokument(art: DatensatzArt, uid: string, d: Dokument): void {
  if (!d || typeof d !== 'object' || Array.isArray(d)) fehlerhaft(uid, 'kein Objekt');
  if (art === 'kunde') {
    if (!istText(d.name) || !(d.name as string).trim()) fehlerhaft(uid, 'Name fehlt');
    for (const f of ['telefon', 'notiz', 'erstelltAm']) if (!istText(d[f])) fehlerhaft(uid, f);
  } else if (art === 'auftrag') {
    if (!istText(d.kunde)) fehlerhaft(uid, 'Kunde fehlt');
    if (typeof d.position !== 'number' || !Number.isFinite(d.position)) fehlerhaft(uid, 'position');
    for (const f of ['stk', 'ekNetto', 'vkNetto', 'vkBrutto', 'vkGesamtManuell']) {
      if (!istZahlOderLeer(d[f])) fehlerhaft(uid, `${f} ist keine Zahl`);
    }
    for (const f of ['artikel', 'bez', 'tel', 'bestellung', 'tel2', 'lager', 'notiz', 'erstelltAm', 'geaendertAm']) {
      if (!istText(d[f])) fehlerhaft(uid, f);
    }
    if (!istTextOderLeer(d.datum) || !istTextOderLeer(d.artikelLink)) fehlerhaft(uid, 'Datum oder Link');
    if (!d.eigene || typeof d.eigene !== 'object' || Array.isArray(d.eigene)) fehlerhaft(uid, 'eigene');
  } else {
    if (!(GETEILTE_EINSTELLUNGEN as readonly string[]).includes(d.schluessel as string)) fehlerhaft(uid, 'Einstellung');
    try {
      if (d.schluessel === 'bezahlstufen') pruefeBezahlstufen(d.wert);
      else if (d.schluessel === 'entfernte_spalten') pruefeEntfernteSpalten(d.wert);
      else pruefeEigeneSpalten(d.wert);
    } catch (fehler) {
      fehlerhaft(uid, fehler instanceof Error ? fehler.message : 'Einstellung');
    }
  }
}

/** Schreibt ein Dokument hier hinein; gibt den Schlüssel zurück (bei neuen die neue Nummer). */
function schreibeLokal(db: DatabaseSync, art: DatensatzArt, schluessel: string | null, d: Dokument): string {
  if (art === 'kunde') {
    const name = String(d.name).trim().replace(/\s+/g, ' ');
    const werte = [name, namensSchluessel(name), d.telefon as string, d.notiz as string, d.erstelltAm as string];
    if (schluessel == null) {
      const { lastInsertRowid } = db
        .prepare('INSERT INTO kunden (name, name_schluessel, telefon, notiz, erstellt_am) VALUES (?, ?, ?, ?, ?)')
        .run(...werte);
      return String(lastInsertRowid);
    }
    db.prepare('UPDATE kunden SET name = ?, name_schluessel = ?, telefon = ?, notiz = ?, erstellt_am = ? WHERE id = ?').run(
      ...werte,
      Number(schluessel),
    );
    return schluessel;
  }
  if (art === 'auftrag') {
    const werte = [
      kundeIdVonUid(db, d.kunde as string),
      d.position as number,
      d.datum as string | null,
      d.stk as number | null,
      d.artikel as string,
      d.artikelLink as string | null,
      d.ekNetto as number | null,
      d.vkNetto as number | null,
      d.vkBrutto as number | null,
      d.vkGesamtManuell as number | null,
      d.bez as string,
      d.tel as string,
      d.bestellung as string,
      d.tel2 as string,
      d.lager as string,
      d.notiz as string,
      JSON.stringify(d.eigene),
      d.erstelltAm as string,
      d.geaendertAm as string,
    ];
    const spalten =
      'kunde_id, position, datum, stk, artikel, artikel_link, ek_netto, vk_netto, vk_brutto, vk_gesamt_manuell, ' +
      'bez, tel, bestellung, tel2, lager, notiz, eigene, erstellt_am, geaendert_am';
    if (schluessel == null) {
      const { lastInsertRowid } = db
        .prepare(`INSERT INTO auftraege (${spalten}) VALUES (${werte.map(() => '?').join(', ')})`)
        .run(...werte);
      return String(lastInsertRowid);
    }
    const zuweisung = spalten
      .split(', ')
      .map((s) => `${s} = ?`)
      .join(', ');
    db.prepare(`UPDATE auftraege SET ${zuweisung} WHERE id = ?`).run(...werte, Number(schluessel));
    return schluessel;
  }
  db.prepare(
    'INSERT INTO einstellungen (schluessel, wert) VALUES (?, ?) ON CONFLICT (schluessel) DO UPDATE SET wert = excluded.wert',
  ).run(d.schluessel as string, JSON.stringify(d.wert));
  return d.schluessel as string;
}

const hatAuftraege = (db: DatabaseSync, kundeId: string) =>
  db.prepare('SELECT 1 FROM auftraege WHERE kunde_id = ? LIMIT 1').get(Number(kundeId)) != null;

function loescheLokal(db: DatabaseSync, art: DatensatzArt, schluessel: string): void {
  if (art === 'kunde') db.prepare('DELETE FROM kunden WHERE id = ?').run(Number(schluessel));
  else if (art === 'auftrag') db.prepare('DELETE FROM auftraege WHERE id = ?').run(Number(schluessel));
  else db.prepare('DELETE FROM einstellungen WHERE schluessel = ?').run(schluessel);
}

function merkeKonflikt(
  db: DatabaseSync,
  uid: string,
  art: DatensatzArt,
  typ: KonfliktZeile['typ'],
  werte: { lokal: Dokument | null; cloud: Dokument | null; basis: Dokument | null; version: number; felder?: string[] },
): void {
  db.prepare(
    `INSERT INTO abgleich_konflikte (uid, art, typ, lokal, cloud, basis, cloud_version, cloud_geloescht, felder)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (uid) DO UPDATE SET typ = excluded.typ, lokal = excluded.lokal, cloud = excluded.cloud,
       basis = excluded.basis, cloud_version = excluded.cloud_version, cloud_geloescht = excluded.cloud_geloescht,
       felder = excluded.felder`,
  ).run(
    uid,
    art,
    typ,
    werte.lokal ? JSON.stringify(werte.lokal) : null,
    werte.cloud ? JSON.stringify(werte.cloud) : null,
    werte.basis ? JSON.stringify(werte.basis) : null,
    werte.version,
    werte.cloud ? 0 : 1,
    JSON.stringify(werte.felder ?? []),
  );
}

// ---------- Änderungen aus der Cloud übernehmen ----------

export interface Zaehler {
  neu: number;
  geaendert: number;
  geloescht: number;
  zusammengefuehrt: number;
  konflikte: number;
}

const leererZaehler = (): Zaehler => ({ neu: 0, geaendert: 0, geloescht: 0, zusammengefuehrt: 0, konflikte: 0 });

/**
 * Verbindet einen hier neu angelegten, noch nie hochgeladenen Kunden mit dem
 * gleichnamigen aus der Cloud (beide Geräte haben ihn angelegt).
 */
function verbindeKunde(db: DatabaseSync, z: AbgleichZeile, cloud: { uid: string; version: number; daten: Dokument }, n: Zaehler): void {
  const lokal = lokalesDokument(db, 'kunde', z.schluessel);
  if (!lokal) throw new AbgleichFehler('Kunde fehlt hier.', 'daten');
  if (zeileZuUid(db, cloud.uid)) throw new AbgleichFehler('Kunde ist hier doppelt vorhanden.', 'daten');
  const basis = null;
  const { dokument, konflikte } = fuehreZusammen('kunde', basis, lokal, cloud.daten);
  db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(z.uid);
  db.prepare(
    'UPDATE abgleich SET uid = ?, version = ?, basis = ?, offen = 1, aenderung = NULL, aenderung_stand = NULL WHERE uid = ?',
  ).run(cloud.uid, cloud.version, JSON.stringify(cloud.daten), z.uid);
  if (konflikte.length > 0) {
    merkeKonflikt(db, cloud.uid, 'kunde', 'felder', { lokal, cloud: cloud.daten, basis, version: cloud.version, felder: konflikte });
    n.konflikte += 1;
    return;
  }
  schreibeLokal(db, 'kunde', z.schluessel, dokument);
  db.prepare('UPDATE abgleich SET offen = ? WHERE uid = ?').run(gleich(dokument, cloud.daten) ? 0 : 1, cloud.uid);
  n.zusammengefuehrt += 1;
}

/** Übernimmt einen Datensatz aus der Cloud. Läuft innerhalb von still(). */
function uebernimm(db: DatabaseSync, s: CloudSatz, n: Zaehler): void {
  const z = zeileZuUid(db, s.uid);
  if (z && s.version <= z.version) return; // schon bekannt (z. B. die eigene Änderung)
  // Ein offener Konflikt wird mit dem neuen Cloud-Stand neu bewertet.
  if (konfliktZu(db, s.uid)) db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(s.uid);

  if (!z) {
    if (s.geloescht || !s.daten) return;
    if (s.art === 'kunde') {
      const gleichnamig = db
        .prepare('SELECT id FROM kunden WHERE name_schluessel = ?')
        .get(namensSchluessel(String(s.daten.name))) as { id: number } | undefined;
      if (gleichnamig) {
        const r = zeileZuSchluessel(db, 'kunde', String(gleichnamig.id));
        if (r && r.version === 0 && !r.geloescht) {
          verbindeKunde(db, r, { uid: s.uid, version: s.version, daten: s.daten }, n);
          return;
        }
        throw new AbgleichFehler(
          `Den Kunden „${String(s.daten.name)}“ gibt es hier schon als anderen Kunden. Bitte einen der beiden umbenennen.`,
          'daten',
        );
      }
    }
    const schluessel = schreibeLokal(db, s.art, null, s.daten);
    db.prepare(
      `INSERT INTO abgleich (art, schluessel, uid, version, basis, offen) VALUES (?, ?, ?, ?, ?, 0)
       ON CONFLICT (art, schluessel) DO UPDATE SET uid = excluded.uid, version = excluded.version,
         basis = excluded.basis, offen = 0, geloescht = 0`,
    ).run(s.art, schluessel, s.uid, s.version, JSON.stringify(s.daten));
    n.neu += 1;
    return;
  }

  if (!z.offen) {
    // Hier unverändert: einfach übernehmen.
    if (s.geloescht || !s.daten) {
      if (z.art === 'kunde' && hatAuftraege(db, z.schluessel)) {
        // Hier hängen noch Aufträge daran, die die Cloud nicht kennt.
        merkeKonflikt(db, z.uid, z.art, 'geloescht_dort', {
          lokal: lokalesDokument(db, z.art, z.schluessel),
          cloud: null,
          basis: z.basis ? JSON.parse(z.basis) : null,
          version: s.version,
        });
        n.konflikte += 1;
        return;
      }
      loescheLokal(db, z.art, z.schluessel);
      db.prepare('DELETE FROM abgleich WHERE uid = ?').run(z.uid);
      n.geloescht += 1;
      return;
    }
    schreibeLokal(db, z.art, z.schluessel, s.daten);
    db.prepare('UPDATE abgleich SET version = ?, basis = ? WHERE uid = ?').run(s.version, JSON.stringify(s.daten), z.uid);
    n.geaendert += 1;
    return;
  }

  // Hier und dort geändert
  const basis = z.basis ? (JSON.parse(z.basis) as Dokument) : null;
  if (z.geloescht) {
    if (s.geloescht || !s.daten) {
      db.prepare('DELETE FROM abgleich WHERE uid = ?').run(z.uid);
      return;
    }
    merkeKonflikt(db, z.uid, z.art, 'geloescht_hier', { lokal: null, cloud: s.daten, basis, version: s.version });
    n.konflikte += 1;
    return;
  }
  const lokal = lokalesDokument(db, z.art, z.schluessel);
  if (!lokal) throw new AbgleichFehler(`Datensatz ${z.uid} fehlt hier.`, 'daten');
  if (s.geloescht || !s.daten) {
    merkeKonflikt(db, z.uid, z.art, 'geloescht_dort', { lokal, cloud: null, basis, version: s.version });
    n.konflikte += 1;
    return;
  }
  const { dokument, konflikte } = fuehreZusammen(z.art, basis, lokal, s.daten);
  if (konflikte.length > 0) {
    merkeKonflikt(db, z.uid, z.art, 'felder', { lokal, cloud: s.daten, basis, version: s.version, felder: konflikte });
    n.konflikte += 1;
    return;
  }
  if (!gleich(dokument, lokal)) schreibeLokal(db, z.art, z.schluessel, dokument);
  db.prepare(
    'UPDATE abgleich SET version = ?, basis = ?, offen = ?, aenderung = NULL, aenderung_stand = NULL WHERE uid = ?',
  ).run(s.version, JSON.stringify(s.daten), gleich(dokument, s.daten) ? 0 : 1, z.uid);
  n.zusammengefuehrt += 1;
}

/** Reihenfolge beim Übernehmen: erst Einstellungen und Kunden, zuletzt gelöschte Kunden */
function rang(s: { art: DatensatzArt; geloescht: boolean | number }): number {
  if (s.art === 'einstellung') return 0;
  if (s.art === 'kunde') return s.geloescht ? 3 : 1;
  return 2;
}

async function holeAlles(cloud: Cloud, betrieb: string, ab: number): Promise<CloudSatz[]> {
  const SEITE = 1000;
  const saetze: CloudSatz[] = [];
  let von = ab;
  for (;;) {
    const seite = await cloud.holen(betrieb, von, SEITE);
    saetze.push(...seite);
    if (seite.length < SEITE) return saetze;
    von = seite[seite.length - 1].folge;
  }
}

/** Schreibt Cloud-Sätze hier hinein (innerhalb von still()). */
function wendeAn(db: DatabaseSync, saetze: CloudSatz[], n: Zaehler): void {
  const sortiert = [...saetze].sort((a, b) => rang(a) - rang(b) || a.folge - b.folge);
  // Kunden, die gleich neue Daten bekommen, vorübergehend aus dem Weg: So
  // stören sich getauschte Namen nicht.
  for (const s of sortiert) {
    if (s.art !== 'kunde' || s.geloescht) continue;
    const z = zeileZuUid(db, s.uid);
    if (z && !z.offen && s.version > z.version && !konfliktZu(db, s.uid)) {
      db.prepare('UPDATE kunden SET name_schluessel = ? WHERE id = ?').run(`\u0000${s.uid}`, Number(z.schluessel));
    }
  }
  for (const s of sortiert) uebernimm(db, s, n);
}

/** Holt alles Neue aus der Cloud und übernimmt es. */
export async function holen(
  db: DatabaseSync,
  cloud: Cloud,
  betrieb: string,
  sichere: (anlass: string) => void,
): Promise<Zaehler> {
  const n = leererZaehler();
  const ab = Number(leseInfo(db, 'folge') ?? 0);
  const saetze = await holeAlles(cloud, betrieb, ab);
  if (saetze.length === 0) return n;
  for (const s of saetze) if (!s.geloescht && s.daten) pruefeDokument(s.art, s.uid, s.daten);
  const neu = saetze.filter((s) => {
    const z = zeileZuUid(db, s.uid);
    return !z || s.version > z.version;
  });
  if (neu.length > 0) sichere('abgleich');
  const folge = Math.max(ab, ...saetze.map((s) => s.folge));
  still(db, () => {
    wendeAn(db, neu, n);
    setzeInfo(db, 'folge', String(folge));
  });
  return n;
}

// ---------- Eigene Änderungen hochladen ----------

export interface Hochgeladen {
  hochgeladen: number;
  zusammengefuehrt: number;
  konflikte: number;
  wartend: number;
  hinweise: string[];
}

/**
 * Ein Kunde, der hier gelöscht und unter demselben Namen neu angelegt wurde
 * (etwa beim Übernehmen einer Excel-Datei), bleibt derselbe Kunde: Die
 * Neuanlage wird als Änderung des bisherigen hochgeladen statt als Löschen
 * und Neuanlegen. Ändert nur die Vermerke des Abgleichs, nie die Daten.
 */
function verbindeWiederAngelegte(db: DatabaseSync): void {
  const paare = db
    .prepare(
      `SELECT n.uid AS neu, a.uid AS alt, a.version, a.basis
       FROM abgleich n
       JOIN kunden k ON k.id = CAST(n.schluessel AS INTEGER)
       JOIN abgleich a ON a.art = 'kunde' AND a.geloescht = 1 AND a.basis IS NOT NULL
         AND json_extract(a.basis, '$.nameSchluessel') = k.name_schluessel
       WHERE n.art = 'kunde' AND n.version = 0 AND n.geloescht = 0`,
    )
    .all() as { neu: string; alt: string; version: number; basis: string }[];
  if (paare.length === 0) return;
  const vergeben = new Set<string>();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const p of paare) {
      // Jeder nur einmal; ein zweiter gelöschter mit demselben Namen bleibt gelöscht.
      if (vergeben.has(p.neu) || vergeben.has(p.alt)) continue;
      vergeben.add(p.neu).add(p.alt);
      db.prepare('DELETE FROM abgleich_konflikte WHERE uid IN (?, ?)').run(p.alt, p.neu);
      db.prepare('DELETE FROM abgleich WHERE uid = ?').run(p.alt);
      db.prepare(
        'UPDATE abgleich SET uid = ?, version = ?, basis = ?, offen = 1, aenderung = NULL, aenderung_stand = NULL WHERE uid = ?',
      ).run(p.alt, p.version, p.basis, p.neu);
    }
    db.exec('COMMIT');
  } catch (fehler) {
    db.exec('ROLLBACK');
    throw fehler;
  }
}

function rangZeile(z: AbgleichZeile): number {
  return rang({ art: z.art, geloescht: z.geloescht });
}

/**
 * Lädt alles hoch, was hier geändert wurde. Im Probelauf wird hier nie etwas
 * geändert außer den Vermerken, was schon oben ist.
 */
export async function hochladen(
  db: DatabaseSync,
  cloud: Cloud,
  betrieb: string,
  geraet: string,
  probelauf: boolean,
): Promise<Hochgeladen> {
  const e: Hochgeladen = { hochgeladen: 0, zusammengefuehrt: 0, konflikte: 0, wartend: 0, hinweise: [] };
  verbindeWiederAngelegte(db);
  const zeilen = (
    db
      .prepare(
        `SELECT a.* FROM abgleich a WHERE a.offen = 1
         AND NOT EXISTS (SELECT 1 FROM abgleich_konflikte k WHERE k.uid = a.uid)`,
      )
      .all() as unknown as AbgleichZeile[]
  ).sort((a, b) => rangZeile(a) - rangZeile(b));

  const liste: { z: AbgleichZeile; posten: Posten }[] = [];
  for (const z of zeilen) {
    if (z.geloescht && z.version === 0) {
      db.prepare('DELETE FROM abgleich WHERE uid = ? AND stand = ?').run(z.uid, z.stand);
      continue;
    }
    const daten = z.geloescht ? null : lokalesDokument(db, z.art, z.schluessel);
    if (!z.geloescht && !daten) {
      e.hinweise.push(`Datensatz ${z.uid} fehlt hier und wurde übersprungen.`);
      continue;
    }
    if (daten && z.version > 0 && z.basis && gleich(daten, JSON.parse(z.basis))) {
      // Gespeichert, aber nichts verändert
      db.prepare('UPDATE abgleich SET offen = 0 WHERE uid = ? AND stand = ?').run(z.uid, z.stand);
      continue;
    }
    let aenderung = z.aenderung;
    if (!aenderung || z.aenderung_stand !== z.stand) {
      aenderung = randomUUID();
      db.prepare('UPDATE abgleich SET aenderung = ?, aenderung_stand = ? WHERE uid = ?').run(aenderung, z.stand, z.uid);
    }
    liste.push({ z, posten: { uid: z.uid, art: z.art, basis: z.version, daten, aenderung } });
  }

  const PAKET = 200;
  for (let i = 0; i < liste.length; i += PAKET) {
    const paket = liste.slice(i, i + PAKET);
    const { ergebnisse } = await cloud.hochladen(
      betrieb,
      geraet,
      paket.map((p) => p.posten),
    );
    const nachUid = new Map(ergebnisse.map((r) => [r.uid, r]));
    const n = leererZaehler();
    const verarbeite = () => {
      for (const { z, posten } of paket) {
        const r = nachUid.get(z.uid);
        if (!r) throw new AbgleichFehler('Die Cloud hat nicht auf alle Änderungen geantwortet.', 'cloud');
        const jetzt = zeileZuUid(db, z.uid);
        if (r.status === 'ok') {
          e.hochgeladen += 1;
          if (!jetzt) continue;
          if (posten.daten === null) {
            db.prepare('DELETE FROM abgleich WHERE uid = ?').run(z.uid);
          } else {
            db.prepare('UPDATE abgleich SET version = ?, basis = ?, offen = CASE WHEN stand = ? THEN 0 ELSE 1 END WHERE uid = ?').run(
              r.version,
              JSON.stringify(posten.daten),
              z.stand,
              z.uid,
            );
          }
        } else if (r.status === 'konflikt') {
          if (probelauf) {
            e.wartend += 1;
            e.hinweise.push('Ein Datensatz wurde in der Cloud von einem anderen Gerät geändert. Im Probelauf wird hier nichts übernommen.');
          } else if (jetzt) {
            uebernimm(db, { uid: z.uid, art: z.art, version: r.version, folge: 0, daten: r.daten, geloescht: r.geloescht }, n);
          }
        } else if (r.status === 'kunde_fehlt') {
          e.wartend += 1;
          e.hinweise.push('Ein Auftrag wartet auf seinen Kunden in der Cloud und wird beim nächsten Abgleich hochgeladen.');
        } else if (r.status === 'name_vergeben') {
          const anderer = zeileZuUid(db, r.anderer.uid);
          if (!probelauf && jetzt && jetzt.version === 0 && !jetzt.geloescht && !anderer) {
            pruefeDokument('kunde', r.anderer.uid, r.anderer.daten);
            verbindeKunde(db, jetzt, r.anderer, n);
          } else {
            e.wartend += 1;
            e.hinweise.push(
              anderer
                ? // Der andere ist hier umbenannt oder gelöscht, das kommt gleich in der Cloud an.
                  'Ein Kunde wartet, bis sein Name in der Cloud frei ist, und wird beim nächsten Abgleich hochgeladen.'
                : `Den Kundennamen „${String(posten.daten?.name ?? '')}“ gibt es in der Cloud schon bei einem anderen Kunden. Bitte einen der beiden umbenennen.`,
            );
          }
        } else if (r.status === 'hat_auftraege') {
          if (probelauf || !jetzt) {
            e.wartend += 1;
            e.hinweise.push('Ein Kunde wurde nicht gelöscht, weil er in der Cloud noch Aufträge hat.');
          } else {
            // Auf einem anderen Gerät kamen Aufträge dazu: Kunde wiederherstellen statt sie mitzulöschen.
            pruefeDokument('kunde', z.uid, r.daten);
            const schluessel = schreibeLokal(db, 'kunde', null, r.daten);
            db.prepare(
              'UPDATE abgleich SET schluessel = ?, geloescht = 0, offen = 0, version = ?, basis = ? WHERE uid = ?',
            ).run(schluessel, r.version, JSON.stringify(r.daten), z.uid);
            e.hinweise.push(
              `Kunde „${String(r.daten.name)}“ wurde nicht gelöscht: Auf einem anderen Gerät sind inzwischen Aufträge dazugekommen.`,
            );
          }
        } else {
          throw new AbgleichFehler(
            'Ein Datensatz, der schon hochgeladen war, fehlt in der Cloud. Der Abgleich wurde angehalten; hier wurde nichts verändert.',
            'cloud',
          );
        }
      }
    };
    if (probelauf) {
      db.exec('BEGIN IMMEDIATE');
      try {
        verarbeite();
        db.exec('COMMIT');
      } catch (fehler) {
        db.exec('ROLLBACK');
        throw fehler;
      }
    } else {
      still(db, verarbeite);
    }
    e.zusammengefuehrt += n.zusammengefuehrt;
    e.konflikte += n.konflikte;
  }
  return e;
}

// ---------- Gegenprüfen ----------

export function zaehleOffen(db: DatabaseSync): { offen: number; konflikte: number } {
  return {
    offen: (db.prepare('SELECT count(*) AS n FROM abgleich WHERE offen = 1').get() as { n: number }).n,
    konflikte: (db.prepare('SELECT count(*) AS n FROM abgleich_konflikte').get() as { n: number }).n,
  };
}

const SPALTE_ZU_FELD: Record<keyof typeof GEPRUEFTE_SUMMEN, string> = {
  stk: 'stk',
  ekNetto: 'ek_netto',
  vkNetto: 'vk_netto',
  vkBrutto: 'vk_brutto',
  vkGesamtManuell: 'vk_gesamt_manuell',
};

/** Anzahl und exakte Summen hier, im Format der Cloud */
export function lokalerStand(db: DatabaseSync): Omit<CloudStand, 'folge'> {
  const zeilen = db.prepare('SELECT stk, ek_netto, vk_netto, vk_brutto, vk_gesamt_manuell FROM auftraege').all() as Record<
    string,
    number | null
  >[];
  const summen: Record<string, string> = {};
  for (const [feld, spalte] of Object.entries(SPALTE_ZU_FELD)) summen[feld] = dezimalSumme(zeilen.map((z) => z[spalte]));
  return {
    kunden: (db.prepare('SELECT count(*) AS n FROM kunden').get() as { n: number }).n,
    auftraege: zeilen.length,
    summen,
  };
}

const zahl = (n: number) => n.toLocaleString('de-AT');

/** Vergleicht Anzahl und Summen hier mit der Cloud. */
export function vergleicheStand(hier: Omit<CloudStand, 'folge'>, dort: CloudStand): Pruefergebnis {
  const abweichungen: string[] = [];
  if (hier.kunden !== dort.kunden) abweichungen.push(`Kunden: hier ${zahl(hier.kunden)}, Cloud ${zahl(dort.kunden)}`);
  if (hier.auftraege !== dort.auftraege) {
    abweichungen.push(`Aufträge: hier ${zahl(hier.auftraege)}, Cloud ${zahl(dort.auftraege)}`);
  }
  for (const [feld, titel] of Object.entries(GEPRUEFTE_SUMMEN)) {
    const a = hier.summen[feld];
    const b = dort.summen?.[feld] ?? 'fehlt';
    if (b === 'fehlt' || !gleicherBetrag(a, b)) abweichungen.push(`Summe ${titel}: hier ${a}, Cloud ${b}`);
  }
  return {
    zeit: new Date().toISOString(),
    art: 'summen',
    sauber: abweichungen.length === 0,
    text:
      abweichungen.length === 0
        ? `Gleich: ${zahl(hier.auftraege)} Aufträge, ${zahl(hier.kunden)} Kunden, alle Summen auf den Cent genau.`
        : `Abweichung zwischen hier und der Cloud (${abweichungen.length}).`,
    abweichungen,
  };
}

/**
 * Vergleicht jeden einzelnen Datensatz hier mit der Cloud, Feld für Feld.
 * Lädt dafür alles aus der Cloud (bei 3.500 Aufträgen etwa 1,5 MB).
 */
export async function pruefeVollstaendig(db: DatabaseSync, cloud: Cloud, betrieb: string): Promise<Pruefergebnis> {
  const saetze = await holeAlles(cloud, betrieb, 0);
  const dort = new Map(saetze.map((s) => [s.uid, s]));
  const folgeHier = Number(leseInfo(db, 'folge') ?? 0);
  const abweichungen: string[] = [];
  let gleiche = 0;
  let ausstehend = 0;

  const zeilen = db.prepare('SELECT * FROM abgleich').all() as unknown as AbgleichZeile[];
  const konflikte = new Set((db.prepare('SELECT uid FROM abgleich_konflikte').all() as { uid: string }[]).map((k) => k.uid));
  const hier = new Set<string>();
  for (const z of zeilen) {
    hier.add(z.uid);
    if (z.offen || konflikte.has(z.uid)) {
      ausstehend += 1;
      continue;
    }
    if (z.geloescht) continue;
    const dok = lokalesDokument(db, z.art, z.schluessel);
    const s = dort.get(z.uid);
    const name = beschreibe(db, z.art, dok);
    if (!dok) abweichungen.push(`${name}: fehlt hier`);
    else if (!s || s.geloescht || !s.daten) abweichungen.push(`${name}: fehlt in der Cloud`);
    else if (s.version !== z.version) {
      if (s.folge > folgeHier) ausstehend += 1;
      else abweichungen.push(`${name}: Version hier ${z.version}, Cloud ${s.version}`);
    } else if (!gleich(dok, s.daten)) {
      abweichungen.push(`${name}: verschieden in ${unterschiede(dok, s.daten).join(', ')}`);
    } else gleiche += 1;
  }
  for (const s of saetze) {
    if (s.geloescht || hier.has(s.uid)) continue;
    if (s.folge > folgeHier) ausstehend += 1;
    else abweichungen.push(`${beschreibe(db, s.art, s.daten)}: fehlt hier`);
  }
  // Datensätze, die der Abgleich gar nicht kennt, darf es nicht geben.
  const unerfasst = (
    db
      .prepare(
        `SELECT (SELECT count(*) FROM kunden WHERE CAST(id AS TEXT) NOT IN (SELECT schluessel FROM abgleich WHERE art = 'kunde'))
              + (SELECT count(*) FROM auftraege WHERE CAST(id AS TEXT) NOT IN (SELECT schluessel FROM abgleich WHERE art = 'auftrag')) AS n`,
      )
      .get() as { n: number }
  ).n;
  if (unerfasst > 0) abweichungen.push(`${unerfasst} Datensätze sind für den Abgleich nicht erfasst`);

  return {
    zeit: new Date().toISOString(),
    art: 'vollstaendig',
    sauber: abweichungen.length === 0,
    text:
      abweichungen.length === 0
        ? `Jeder Datensatz einzeln geprüft: ${zahl(gleiche)} gleich` +
          (ausstehend > 0 ? `, ${zahl(ausstehend)} noch im Abgleich.` : '.')
        : `${zahl(abweichungen.length)} Abweichungen, ${zahl(gleiche)} gleich.`,
    abweichungen: abweichungen.slice(0, 200),
  };
}

// ---------- Ein Durchlauf ----------

export function leseModus(db: DatabaseSync): AbgleichModus {
  const m = leseInfo(db, 'modus');
  return m === 'probelauf' || m === 'voll' ? m : 'aus';
}

export function setzeModus(db: DatabaseSync, modus: AbgleichModus): void {
  setzeInfo(db, 'modus', modus);
}

export interface Lauf {
  holen: Zaehler | null;
  hoch: Hochgeladen;
  pruefung: Pruefergebnis | null;
}

function ohneEigeneDaten(db: DatabaseSync): boolean {
  return (db.prepare('SELECT (SELECT count(*) FROM kunden) + (SELECT count(*) FROM auftraege) AS n').get() as { n: number }).n === 0;
}

/**
 * Ein Gerät ohne Kunden und Aufträge hat nichts abzugleichen, solange die Cloud
 * leer ist. Es wartet, statt sich als erstes Gerät mit der leeren Cloud zu
 * verbinden: Sonst hielte das Gerät mit den echten Daten diese danach für
 * fremd. Im Probelauf holt ein leeres Gerät ohnehin nichts.
 */
function pruefeLeeresGeraet(db: DatabaseSync, anmeldung: { anzahl: number }, modus: AbgleichModus): void {
  if (!ohneEigeneDaten(db)) return;
  if (anmeldung.anzahl === 0) {
    throw new AbgleichFehler(
      modus === 'voll'
        ? 'In der Cloud liegen noch keine Daten. Zuerst auf dem Gerät mit den Aufträgen anmelden und abgleichen; dieses Gerät holt sie danach von selbst.'
        : 'In der Cloud liegen noch keine Daten, und auf diesem Gerät auch nicht. Zuerst auf dem Gerät mit den Aufträgen anmelden und abgleichen; danach hier „Voll“ wählen, um sie zu holen.',
      'wartet',
    );
  }
  if (modus === 'probelauf') {
    throw new AbgleichFehler(
      'Auf diesem Gerät sind noch keine Daten. Der Probelauf prüft nur ein Gerät, das schon Daten hat. Um die Daten aus der Cloud zu holen, „Voll“ wählen.',
      'wartet',
    );
  }
}

/** Prüft, ob dieser Datenordner zum Betrieb in der Cloud passt, und verknüpft ihn beim ersten Mal. */
function verknuepfe(db: DatabaseSync, anmeldung: { betrieb: string; anzahl: number }, modus: AbgleichModus): void {
  const betrieb = leseInfo(db, 'betrieb');
  if (betrieb) {
    if (betrieb !== anmeldung.betrieb) {
      throw new AbgleichFehler(
        'Diese Daten gehören zu einem anderen Konto in der Cloud. Bitte mit dem richtigen Konto anmelden.',
        'anderer_betrieb',
      );
    }
    return;
  }
  const hierLeer = ohneEigeneDaten(db);
  if (anmeldung.anzahl === 0) {
    // Erstes Gerät: alles hochladen
    still(db, () => {
      setzeInfo(db, 'betrieb', anmeldung.betrieb);
      setzeInfo(db, 'folge', '0');
    });
    return;
  }
  if (hierLeer && modus === 'voll') {
    // Neues Gerät ohne eigene Daten: alles holen. Vorgaben dieses Geräts nicht hochladen.
    still(db, () => {
      db.exec('DELETE FROM abgleich; DELETE FROM abgleich_konflikte;');
      setzeInfo(db, 'betrieb', anmeldung.betrieb);
      setzeInfo(db, 'folge', '0');
    });
    return;
  }
  throw new AbgleichFehler(
    modus === 'probelauf'
      ? 'In der Cloud liegen schon Daten, und hier auch. Der Probelauf läuft nur auf dem Gerät, von dem die Daten stammen.'
      : 'In der Cloud liegen schon Daten, und hier auch. Bitte entscheiden, ob dieses Gerät die Daten aus der Cloud übernimmt.',
    'fremde_daten',
  );
}

/** Ein vollständiger Durchlauf: holen, hochladen, gegenprüfen */
export async function gleicheAb(
  db: DatabaseSync,
  cloud: Cloud,
  o: { geraet: string; sichere: (anlass: string) => void },
): Promise<Lauf | null> {
  const modus = leseModus(db);
  if (modus === 'aus') return null;
  hinweiseDesLaufs = [];
  erfasseBestand(db);
  const anmeldung = await cloud.betrieb();
  if (leseInfo(db, 'betrieb') === anmeldung.betrieb || !leseInfo(db, 'betrieb')) {
    try {
      pruefeLeeresGeraet(db, anmeldung, modus);
    } catch (f) {
      // Kein Prüfergebnis „gleich“ für leer gegen leer stehen lassen.
      setzeInfo(db, 'pruefung', null);
      throw f;
    }
  }
  verknuepfe(db, anmeldung, modus);
  const betrieb = anmeldung.betrieb;

  let geholt: Zaehler | null = null;
  if (modus === 'voll') geholt = await holen(db, cloud, betrieb, o.sichere);
  let hoch = await hochladen(db, cloud, betrieb, o.geraet, modus === 'probelauf');
  if (modus === 'voll' && hoch.zusammengefuehrt > 0) {
    // Zusammengeführtes gleich hochladen
    const noch = await hochladen(db, cloud, betrieb, o.geraet, false);
    hoch = {
      hochgeladen: hoch.hochgeladen + noch.hochgeladen,
      zusammengefuehrt: hoch.zusammengefuehrt + noch.zusammengefuehrt,
      konflikte: hoch.konflikte + noch.konflikte,
      wartend: noch.wartend,
      hinweise: [...hoch.hinweise, ...noch.hinweise],
    };
  }
  if (modus === 'voll' && hoch.hochgeladen > 0) {
    // Die eigenen Änderungen kommen als bekannt zurück; dazu, was inzwischen anderswo geschah.
    const nach = await holen(db, cloud, betrieb, o.sichere);
    geholt = geholt ? summiere(geholt, nach) : nach;
  }

  let pruefung: Pruefergebnis | null = null;
  const { offen, konflikte } = zaehleOffen(db);
  if (offen === 0 && konflikte === 0) {
    const dort = await cloud.stand(betrieb);
    const aktuell = modus === 'probelauf' || dort.folge <= Number(leseInfo(db, 'folge') ?? 0);
    if (aktuell) pruefung = vergleicheStand(lokalerStand(db), dort);
  }
  setzeInfo(db, 'zuletzt', new Date().toISOString());
  if (pruefung) setzeInfo(db, 'pruefung', JSON.stringify(pruefung));
  hoch.hinweise.push(...hinweiseDesLaufs);
  return { holen: geholt, hoch, pruefung };
}

function summiere(a: Zaehler, b: Zaehler): Zaehler {
  return {
    neu: a.neu + b.neu,
    geaendert: a.geaendert + b.geaendert,
    geloescht: a.geloescht + b.geloescht,
    zusammengefuehrt: a.zusammengefuehrt + b.zusammengefuehrt,
    konflikte: a.konflikte + b.konflikte,
  };
}

/**
 * Ersetzt die Daten hier durch die aus der Cloud (neues Gerät, das schon
 * eigene Daten hatte). Vorher wird alles gesichert; das Ersetzen geschieht
 * in einem Schritt, erst wenn alles aus der Cloud da ist.
 */
export async function uebernimmCloud(
  db: DatabaseSync,
  cloud: Cloud,
  sichere: (anlass: string) => void,
): Promise<Zaehler> {
  const anmeldung = await cloud.betrieb();
  const saetze = await holeAlles(cloud, anmeldung.betrieb, 0);
  for (const s of saetze) if (!s.geloescht && s.daten) pruefeDokument(s.art, s.uid, s.daten);
  sichere('vor-cloud-uebernahme');
  const n = leererZaehler();
  still(db, () => {
    db.exec('DELETE FROM auftraege; DELETE FROM kunden; DELETE FROM abgleich; DELETE FROM abgleich_konflikte;');
    db.prepare(`DELETE FROM einstellungen WHERE schluessel IN (${GETEILTE_EINSTELLUNGEN.map(() => '?').join(', ')})`).run(
      ...GETEILTE_EINSTELLUNGEN,
    );
    wendeAn(
      db,
      saetze.filter((s) => !s.geloescht),
      n,
    );
    setzeInfo(db, 'betrieb', anmeldung.betrieb);
    setzeInfo(db, 'folge', String(Math.max(0, ...saetze.map((s) => s.folge))));
  });
  return n;
}

// ---------- Konflikte ----------

const FELDTITEL: Record<string, string> = {
  name: 'Name',
  telefon: 'Telefon',
  notiz: 'Notiz',
  kunde: 'Kunde',
  datum: 'Datum',
  stk: 'Stk.',
  artikel: 'Artikel',
  artikelLink: 'Artikel-Link',
  ekNetto: 'Netto EK',
  vkNetto: 'VK netto',
  vkBrutto: 'VK inkl.',
  vkGesamtManuell: 'VK gesamt (von Hand)',
  bez: 'bez.',
  tel: 'Tel.',
  bestellung: 'Bestellung',
  tel2: 'Tel. 2',
  lager: 'Lager',
  position: 'Reihenfolge',
  erstelltAm: 'Angelegt am',
  wert: 'Einstellung',
};

const ZAHL = new Intl.NumberFormat('de-AT', { maximumFractionDigits: 10 });

function kundenName(db: DatabaseSync, uid: unknown): string {
  const z = typeof uid === 'string' ? zeileZuUid(db, uid) : undefined;
  if (z && !z.geloescht) {
    const k = db.prepare('SELECT name FROM kunden WHERE id = ?').get(Number(z.schluessel)) as { name: string } | undefined;
    if (k) return k.name;
  }
  return 'unbekannter Kunde';
}

function anzeige(db: DatabaseSync, feld: string, wert: unknown): string {
  if (wert === undefined || wert === null || wert === '') return '(leer)';
  if (feld === 'kunde') return kundenName(db, wert);
  if (typeof wert === 'number') return ZAHL.format(wert);
  if (feld === 'datum' && typeof wert === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(wert)) {
    return `${wert.slice(8, 10)}.${wert.slice(5, 7)}.${wert.slice(0, 4)}`;
  }
  if (typeof wert === 'string') return wert;
  if (Array.isArray(wert)) return wert.map((e) => (e as { titel?: string; kuerzel?: string }).titel ?? JSON.stringify(e)).join(', ');
  if (typeof wert === 'object' && 'titel' in (wert as object)) return String((wert as { titel: unknown }).titel);
  return JSON.stringify(wert);
}

function feldWert(d: Dokument | null, feld: string): unknown {
  if (!d) return undefined;
  if (feld.startsWith('eigene.')) return (d.eigene as Record<string, unknown> | undefined)?.[feld.slice(7)];
  if (feld.startsWith('spalte.')) return (d.wert as { id: string }[] | undefined)?.find((s) => s.id === feld.slice(7));
  return d[feld];
}

const EINSTELLUNG_TITEL: Record<string, string> = {
  bezahlstufen: 'Bezahlstufen',
  eigene_spalten: 'Eigene Spalten',
  entfernte_spalten: 'Entfernte Spalten',
};

function beschreibe(db: DatabaseSync, art: DatensatzArt, d: Dokument | null): string {
  if (!d) return art === 'kunde' ? 'Kunde' : art === 'auftrag' ? 'Auftrag' : 'Einstellung';
  if (art === 'kunde') return `Kunde ${String(d.name)}`;
  if (art === 'einstellung') return EINSTELLUNG_TITEL[String(d.schluessel)] ?? 'Einstellung';
  const teile = [anzeige(db, 'datum', d.datum), kundenName(db, d.kunde), String(d.artikel ?? '')].filter(
    (t) => t && t !== '(leer)',
  );
  return `Auftrag ${teile.join(' · ')}`;
}

export function konfliktListe(db: DatabaseSync): KonfliktAnzeige[] {
  const spalten = (() => {
    const z = db.prepare("SELECT wert FROM einstellungen WHERE schluessel = 'eigene_spalten'").get() as
      | { wert: string }
      | undefined;
    try {
      return new Map((JSON.parse(z?.wert ?? '[]') as { id: string; titel: string }[]).map((s) => [s.id, s.titel]));
    } catch {
      return new Map<string, string>();
    }
  })();
  const titel = (feld: string) =>
    feld.startsWith('eigene.')
      ? (spalten.get(feld.slice(7)) ?? 'Eigene Spalte')
      : feld.startsWith('spalte.')
        ? 'Eigene Spalte'
        : (FELDTITEL[feld] ?? feld);

  return (db.prepare('SELECT * FROM abgleich_konflikte ORDER BY erstellt').all() as unknown as KonfliktZeile[]).map((k) => {
    const lokal = k.lokal ? (JSON.parse(k.lokal) as Dokument) : null;
    const cloud = k.cloud ? (JSON.parse(k.cloud) as Dokument) : null;
    const felder = (JSON.parse(k.felder) as string[]).map((feld) => ({
      feld,
      titel: titel(feld),
      lokal: anzeige(db, feld.includes('.') ? '' : feld, feldWert(lokal, feld)),
      cloud: anzeige(db, feld.includes('.') ? '' : feld, feldWert(cloud, feld)),
    }));
    return { uid: k.uid, art: k.art, typ: k.typ, titel: beschreibe(db, k.art, lokal ?? cloud), felder };
  });
}

/**
 * Entscheidet einen Konflikt. Danach gilt der Datensatz als hier geändert und
 * wird beim nächsten Abgleich hochgeladen (außer es bleibt beim Cloud-Stand).
 */
export function loeseKonflikt(db: DatabaseSync, uid: string, wahl: KonfliktWahl): void {
  const k = konfliktZu(db, uid);
  if (!k) throw new AbgleichFehler('Diesen Konflikt gibt es nicht mehr.', 'daten');
  const z = zeileZuUid(db, uid);
  if (!z) throw new AbgleichFehler('Datensatz fehlt.', 'daten');
  const cloud = k.cloud ? (JSON.parse(k.cloud) as Dokument) : null;
  const basis = k.basis ? (JSON.parse(k.basis) as Dokument) : null;

  if (k.typ === 'felder') {
    if (typeof wahl !== 'object' || !cloud) throw new AbgleichFehler('Bitte für jedes Feld eine Seite wählen.', 'daten');
    const lokal = lokalesDokument(db, z.art, z.schluessel);
    if (!lokal) throw new AbgleichFehler('Datensatz fehlt hier.', 'daten');
    const { dokument, konflikte } = fuehreZusammen(z.art, basis, lokal, cloud, wahl);
    if (konflikte.length > 0) throw new AbgleichFehler('Bitte für jedes Feld eine Seite wählen.', 'daten');
    still(db, () => {
      schreibeLokal(db, z.art, z.schluessel, dokument);
      db.prepare(
        'UPDATE abgleich SET version = ?, basis = ?, offen = ?, aenderung = NULL, aenderung_stand = NULL WHERE uid = ?',
      ).run(k.cloud_version, k.cloud, gleich(dokument, cloud) ? 0 : 1, uid);
      db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(uid);
    });
    return;
  }

  if (k.typ === 'geloescht_dort') {
    if (wahl === 'behalten') {
      still(db, () => {
        // Hochladen auf den gelöschten Stand: stellt den Datensatz in der Cloud wieder her.
        db.prepare('UPDATE abgleich SET version = ?, basis = NULL, offen = 1, aenderung = NULL WHERE uid = ?').run(
          k.cloud_version,
          uid,
        );
        db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(uid);
      });
      return;
    }
    if (wahl !== 'loeschen') throw new AbgleichFehler('Behalten oder löschen?', 'daten');
    if (z.art === 'kunde') {
      // Seine Aufträge hier gehen mit; das wird ganz normal hochgeladen.
      db.prepare('DELETE FROM auftraege WHERE kunde_id = ?').run(Number(z.schluessel));
    }
    still(db, () => {
      loescheLokal(db, z.art, z.schluessel);
      db.prepare('DELETE FROM abgleich WHERE uid = ?').run(uid);
      db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(uid);
    });
    return;
  }

  // geloescht_hier
  if (wahl === 'wiederherstellen') {
    if (!cloud) throw new AbgleichFehler('In der Cloud gibt es ihn auch nicht mehr.', 'daten');
    still(db, () => {
      const schluessel = schreibeLokal(db, z.art, null, cloud);
      db.prepare('UPDATE abgleich SET schluessel = ?, geloescht = 0, offen = 0, version = ?, basis = ? WHERE uid = ?').run(
        schluessel,
        k.cloud_version,
        k.cloud,
        uid,
      );
      db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(uid);
    });
    return;
  }
  if (wahl !== 'loeschen') throw new AbgleichFehler('Wiederherstellen oder löschen?', 'daten');
  still(db, () => {
    db.prepare('UPDATE abgleich SET version = ?, offen = 1, aenderung = NULL WHERE uid = ?').run(k.cloud_version, uid);
    db.prepare('DELETE FROM abgleich_konflikte WHERE uid = ?').run(uid);
  });
}

// Füllt eine leere Datenbank mit frei erfundenen Beispieldaten, damit sich das
// Programm ohne echte Kundendaten ausprobieren und vorführen lässt.
//
//   npm run demo   (legt die Daten im Ordner demo-daten/ an und startet das Programm)

import { bruttoAusNetto, namensSchluessel, runde2 } from '../shared/calc.ts';
import { join } from 'node:path';
import { DB_DATEI, oeffneDb } from '../server/db.ts';
import { ladeKonfig, startOrdner } from '../server/ordner.ts';

// Mit --demo ist das der Ordner demo-daten/.
const DB_PFAD = join(startOrdner(ladeKonfig()), DB_DATEI);

const KUNDEN_ANZAHL = 90;
const AUFTRAEGE_ANZAHL = 480;
const TAGE_ZURUECK = 3 * 365;

/** Kleiner Zufallsgenerator mit festem Startwert: jede Demo sieht gleich aus. */
function zufallsgenerator(startwert: number): () => number {
  let a = startwert;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const zufall = zufallsgenerator(2026);
const aus = <T>(liste: readonly T[]): T => liste[Math.floor(zufall() * liste.length)];
const zwischen = (min: number, max: number) => min + Math.floor(zufall() * (max - min + 1));

const NACHNAMEN = [
  'Muster', 'Beispiel', 'Probst', 'Demel', 'Vorlage', 'Testor', 'Platzer', 'Fiktiv', 'Exempel', 'Schablon',
  'Modell', 'Entwurf', 'Skizze', 'Attrappe', 'Prototyp',
] as const;
const VORNAMEN = [
  'Max', 'Erika', 'Lena', 'Jonas', 'Paula', 'Felix', 'Greta', 'Anton', 'Mira', 'Oskar', 'Ida', 'Emil', 'Nora', 'Theo',
] as const;
const FIRMEN = [
  'Musterbau GmbH', 'Beispielhof', 'Gemeinde Musterdorf', 'Transporte Demo', 'Tischlerei Vorlage', 'Gärtnerei Probe',
] as const;

const MARKEN = ['Nordwind', 'Alpina Grip', 'Tauern', 'Viaroll', 'Kontura', 'Bergpass'] as const;
const PROFILE = {
  winter: ['Snow 3', 'Winter Sport', 'Ice Trac'],
  sommer: ['Blue Line', 'Prime 4', 'Eco Run'],
} as const;
const GROESSEN = [
  '175/65 R14 82 T', '185/65 R15 88 T', '195/65 R15 91 T', '205/55 R16 91 H', '205/60 R16 92 H', '215/55 R17 98 V',
  '215/65 R16 98 T', '225/45 R17 94 W', '225/60 R17 99 H', '235/55 R18 100 V', '245/45 R19 102 W',
] as const;
const SONSTIGES = ['Alufelge 7x16 ET40 5x112', 'Stahlfelge 6x15 ET38', 'RDKS-Sensor', 'Schlauch 12.4-24', 'Radschrauben-Satz'] as const;

const BESTELLQUELLEN = ['Großhandel A', 'Großhandel A', 'Großhandel B', 'Online 24', 'Online 24', 'Lager', 'Felgenpartner'] as const;

function isoDatum(tageZurueck: number): string {
  const d = new Date();
  d.setDate(d.getDate() - tageZurueck);
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${zwei(d.getMonth() + 1)}-${zwei(d.getDate())}`;
}

/** Offene Aufträge verteilen sich nach Alter auf die vier offenen Stufen (0, 0b, 0bg, 0bb). */
function offeneStufe(tageZurueck: number): string {
  if (tageZurueck < 12) return '0';
  if (tageZurueck < 28) return '0b';
  return tageZurueck < 38 ? '0bg' : '0bb';
}

/** Nummern aus dem Bereich 0660 000…, der erkennbar keine echten Anschlüsse bezeichnet. */
function telefon(nr: number): string {
  return `0660 000 ${String(1000 + nr).slice(-4)}`;
}

function kundenNamen(): string[] {
  const namen = new Map<string, string>();
  for (const firma of FIRMEN) namen.set(namensSchluessel(firma), firma);
  while (namen.size < KUNDEN_ANZAHL) {
    const name = `${aus(NACHNAMEN)} ${aus(VORNAMEN)}`;
    namen.set(namensSchluessel(name), name);
  }
  return [...namen.values()];
}

function main(): void {
  const db = oeffneDb(DB_PFAD);
  const vorhanden = (db.prepare('SELECT count(*) AS n FROM auftraege').get() as { n: number }).n;
  if (vorhanden > 0) {
    console.log(`Demo-Daten sind bereits vorhanden (${vorhanden} Aufträge in ${DB_PFAD}).`);
    db.close();
    return;
  }

  db.exec('BEGIN');
  const neuerKunde = db.prepare('INSERT INTO kunden (name, name_schluessel, telefon) VALUES (?, ?, ?)');
  const kundenIds = kundenNamen().map((name, i) =>
    Number(neuerKunde.run(name, namensSchluessel(name), zufall() < 0.7 ? telefon(i) : '').lastInsertRowid),
  );

  const neuerAuftrag = db.prepare(
    `INSERT INTO auftraege (kunde_id, position, datum, stk, artikel, ek_netto, vk_netto, vk_brutto, bez, bestellung, lager, notiz)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  // Älteste Aufträge zuerst, wie in einer fortlaufend geführten Tabelle.
  const tage = Array.from({ length: AUFTRAEGE_ANZAHL }, () => zwischen(0, TAGE_ZURUECK)).sort((a, b) => b - a);
  tage.forEach((tageZurueck, i) => {
    const datum = isoDatum(tageZurueck);
    const monat = Number(datum.slice(5, 7));
    const istReifen = zufall() < 0.88;
    const saison = monat >= 9 || monat <= 2 ? 'winter' : 'sommer';
    const artikel = istReifen ? `${aus(MARKEN)} ${aus(PROFILE[saison])} ${aus(GROESSEN)}` : aus(SONSTIGES);
    const ekNetto = runde2(istReifen ? 35 + zufall() * 95 : 8 + zufall() * 90);
    // Verkaufspreise sind meist runde Bruttobeträge; der Nettopreis ergibt sich daraus.
    const vkBruttoRund = Math.ceil((ekNetto * 1.2 * (1.25 + zufall() * 0.45)) / 5) * 5;
    const vkNetto = runde2(vkBruttoRund / 1.2);
    const bestellung = aus(BESTELLQUELLEN);
    neuerAuftrag.run(
      // Einige Stammkunden bestellen deutlich häufiger als der Rest.
      zufall() < 0.35 ? kundenIds[zwischen(0, 11)] : aus(kundenIds),
      i + 1,
      datum,
      istReifen ? aus([4, 4, 4, 4, 2, 2, 1]) : aus([1, 2, 4]),
      artikel,
      ekNetto,
      vkNetto,
      bruttoAusNetto(vkNetto),
      tageZurueck < 45 && zufall() < 0.5 ? offeneStufe(tageZurueck) : 'x',
      bestellung,
      bestellung === 'Lager' ? 'Lager' : '',
      zufall() < 0.06 ? aus(['Montage vereinbart', 'ruft zurück', 'Felgen mitgebracht', 'eilt']) : '',
    );
  });
  db.exec('COMMIT');
  db.close();
  console.log(`${AUFTRAEGE_ANZAHL} erfundene Aufträge für ${kundenIds.length} Kunden angelegt: ${DB_PFAD}`);
}

main();

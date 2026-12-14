// Gemeinsame Teile des Online-Abgleichs: Datentypen für Oberfläche und Server,
// das Zusammenführen zweier Änderungen und exakte Summen zum Gegenprüfen.

import { namensSchluessel } from './calc.ts';
import { fuehreEntfernteZusammen } from './entfernteSpalten.ts';

export const ABGLEICH_MODI = ['aus', 'probelauf', 'voll'] as const;
/**
 * aus: kein Abgleich
 * probelauf: nur hochladen und vergleichen, nie etwas hier ändern
 * voll: in beide Richtungen
 */
export type AbgleichModus = (typeof ABGLEICH_MODI)[number];

export type DatensatzArt = 'kunde' | 'auftrag' | 'einstellung';

/** Ein Datensatz, wie er in der Cloud liegt */
export type Dokument = Record<string, unknown>;

export interface Pruefergebnis {
  /** ISO-Zeitpunkt */
  zeit: string;
  art: 'summen' | 'vollstaendig';
  sauber: boolean;
  text: string;
  abweichungen: string[];
}

export interface AbgleichStatus {
  /** Grund, warum es hier keinen Abgleich gibt (z. B. im Demo-Modus) */
  gesperrt: string | null;
  /** Projekt-Adresse und öffentlicher Schlüssel sind hinterlegt */
  eingerichtet: boolean;
  url: string;
  schluessel: string;
  /** E-Mail-Adresse des angemeldeten Kontos */
  angemeldet: string | null;
  modus: AbgleichModus;
  laeuft: boolean;
  /** ISO-Zeitpunkt des letzten erfolgreichen Abgleichs */
  zuletzt: string | null;
  fehler: string | null;
  /** Der Datenordner gehört schon zu einem Betrieb in der Cloud */
  verbunden: boolean;
  /** Cloud und Datenordner haben beide eigene Daten: Übernahme nötig */
  fremdeDaten: boolean;
  /** Hier gibt es noch nichts abzugleichen (Gerät leer, Cloud leer oder Probelauf); fehler sagt, worauf */
  wartet: boolean;
  hinweise: string[];
  /** Hier geänderte Datensätze, die noch nicht hochgeladen sind */
  offen: number;
  konflikte: number;
  pruefung: Pruefergebnis | null;
  /** Zählt hoch, sobald Änderungen anderer Geräte übernommen wurden */
  datenStand: number;
}

export interface KonfliktFeld {
  /** z. B. "vkBrutto" oder "eigene.eigen-abc" */
  feld: string;
  titel: string;
  lokal: string;
  cloud: string;
}

export interface KonfliktAnzeige {
  uid: string;
  art: DatensatzArt;
  typ: 'felder' | 'geloescht_dort' | 'geloescht_hier';
  titel: string;
  felder: KonfliktFeld[];
}

export type KonfliktWahl = Record<string, 'lokal' | 'cloud'> | 'behalten' | 'loeschen' | 'wiederherstellen';

// ---------- Vergleichen ----------

/** Gleicher Inhalt? Zahlen werden genau verglichen, die Reihenfolge der Schlüssel zählt nicht. */
export function gleich(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a === null || b === null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((x, i) => gleich(x, bb[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const schluessel = new Set([...Object.keys(ao), ...Object.keys(bo)]);
  for (const k of schluessel) if (!gleich(ao[k], bo[k])) return false;
  return true;
}

/** Felder, in denen sich zwei Dokumente unterscheiden */
export function unterschiede(a: Dokument, b: Dokument): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !gleich(a[k], b[k]));
}

// ---------- Zusammenführen ----------

const KEINE_BASIS = Symbol('keine Basis');

const leer = (w: unknown) => w === undefined || w === null || w === '';

/**
 * Drei-Wege-Vergleich eines Feldes: Hat nur eine Seite seit dem gemeinsamen
 * Stand (basis) etwas geändert, gilt ihre Änderung. Haben beide es verschieden
 * geändert, ist das ein Konflikt. Ohne gemeinsamen Stand (derselbe Kunde auf
 * zwei Geräten neu angelegt) gilt ein leeres Feld als nicht ausgefüllt.
 */
function dreiWege(
  basis: unknown,
  lokal: unknown,
  cloud: unknown,
  wahl: 'lokal' | 'cloud' | undefined,
): { wert: unknown; konflikt: boolean } {
  if (gleich(lokal, cloud)) return { wert: lokal, konflikt: false };
  if (basis === KEINE_BASIS) {
    if (leer(lokal)) return { wert: cloud, konflikt: false };
    if (leer(cloud)) return { wert: lokal, konflikt: false };
  } else {
    if (gleich(lokal, basis)) return { wert: cloud, konflikt: false };
    if (gleich(cloud, basis)) return { wert: lokal, konflikt: false };
  }
  if (wahl) return { wert: wahl === 'lokal' ? lokal : cloud, konflikt: false };
  return { wert: cloud, konflikt: true };
}

/** Objekte Schlüssel für Schlüssel (eigene Spalten eines Auftrags) */
function fuehreObjektZusammen(
  basis: unknown,
  lokal: unknown,
  cloud: unknown,
  pfad: string,
  wahl: Record<string, 'lokal' | 'cloud'>,
  konflikte: string[],
): Record<string, unknown> {
  const b = basis === KEINE_BASIS ? KEINE_BASIS : ((basis ?? {}) as Record<string, unknown>);
  const l = (lokal ?? {}) as Record<string, unknown>;
  const c = (cloud ?? {}) as Record<string, unknown>;
  const ergebnis: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(c), ...Object.keys(l)])) {
    const r = dreiWege(b === KEINE_BASIS ? KEINE_BASIS : b[k], l[k], c[k], wahl[pfad + k]);
    if (r.konflikt) konflikte.push(pfad + k);
    if (r.wert !== undefined) ergebnis[k] = r.wert;
  }
  return ergebnis;
}

/** Listen mit id je Eintrag (die eigenen Spalten): Eintrag für Eintrag */
function fuehreListeZusammen(
  basis: unknown,
  lokal: unknown,
  cloud: unknown,
  pfad: string,
  wahl: Record<string, 'lokal' | 'cloud'>,
  konflikte: string[],
): unknown[] {
  const nachId = (liste: unknown) =>
    new Map(((Array.isArray(liste) ? liste : []) as { id: string }[]).map((e) => [String(e.id), e]));
  const b = basis === KEINE_BASIS ? null : nachId(basis);
  const l = nachId(lokal);
  const c = nachId(cloud);
  const ergebnis: unknown[] = [];
  // Reihenfolge der Cloud, hier neu Angelegtes dahinter
  for (const id of new Set([...c.keys(), ...l.keys()])) {
    const r = dreiWege(b ? b.get(id) : KEINE_BASIS, l.get(id), c.get(id), wahl[pfad + id]);
    if (r.konflikt) konflikte.push(pfad + id);
    if (r.wert !== undefined) ergebnis.push(r.wert);
  }
  return ergebnis;
}

export interface Zusammengefuehrt {
  dokument: Dokument;
  /** Felder, die beide Seiten verschieden geändert haben (dort gilt vorerst der Cloud-Stand) */
  konflikte: string[];
}

/**
 * Führt die Änderungen hier (lokal) und auf anderen Geräten (cloud) seit dem
 * gemeinsamen Stand (basis) zusammen. Mit wahl lassen sich Konflikte entscheiden.
 */
export function fuehreZusammen(
  art: DatensatzArt,
  basis: Dokument | null,
  lokal: Dokument,
  cloud: Dokument,
  wahl: Record<string, 'lokal' | 'cloud'> = {},
): Zusammengefuehrt {
  const b = (k: string) => (basis ? basis[k] : KEINE_BASIS);
  const dokument: Dokument = {};
  const konflikte: string[] = [];
  for (const k of new Set([...Object.keys(cloud), ...Object.keys(lokal)])) {
    if (k === 'geaendertAm') {
      // Zeitpunkt der letzten Änderung: der spätere
      const l = String(lokal[k] ?? '');
      const c = String(cloud[k] ?? '');
      dokument[k] = l > c ? lokal[k] : cloud[k];
    } else if (k === 'nameSchluessel' && art === 'kunde') {
      continue; // ergibt sich aus dem Namen, siehe unten
    } else if (k === 'eigene' && art === 'auftrag') {
      dokument[k] = fuehreObjektZusammen(b(k), lokal[k], cloud[k], 'eigene.', wahl, konflikte);
    } else if (k === 'wert' && art === 'einstellung' && (cloud.schluessel ?? lokal.schluessel) === 'eigene_spalten') {
      dokument[k] = fuehreListeZusammen(b(k), lokal[k], cloud[k], 'spalte.', wahl, konflikte);
    } else if (k === 'wert' && art === 'einstellung' && (cloud.schluessel ?? lokal.schluessel) === 'entfernte_spalten') {
      // Entfernte Spalten: Spalte für Spalte, ohne Konflikt
      dokument[k] = fuehreEntfernteZusammen(basis ? basis[k] : null, lokal[k], cloud[k]);
    } else {
      const r = dreiWege(b(k), lokal[k], cloud[k], wahl[k]);
      if (r.konflikt) konflikte.push(k);
      if (r.wert !== undefined) dokument[k] = r.wert;
    }
  }
  if (art === 'kunde') dokument.nameSchluessel = namensSchluessel(String(dokument.name ?? ''));
  return { dokument, konflikte };
}

// ---------- Exakte Summen ----------

/** Zahl als ganze Zahl z mit s Nachkommastellen (Wert = z / 10^s) */
function zerlege(text: string): { z: bigint; s: number } {
  const m = /^(-?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(text.trim());
  if (!m) throw new Error(`„${text}“ ist keine Zahl.`);
  const [, vorzeichen, ganz, bruch = '', hoch = '0'] = m;
  let z = BigInt(ganz + bruch);
  let s = bruch.length - Number(hoch);
  if (s < 0) {
    z *= 10n ** BigInt(-s);
    s = 0;
  }
  return { z: vorzeichen ? -z : z, s };
}

function alsText(z: bigint, s: number): string {
  while (s > 0 && z % 10n === 0n) {
    z /= 10n;
    s -= 1;
  }
  const negativ = z < 0n;
  const ziffern = (negativ ? -z : z).toString().padStart(s + 1, '0');
  const text = s > 0 ? `${ziffern.slice(0, -s)}.${ziffern.slice(-s)}` : ziffern;
  return negativ ? `-${text}` : text;
}

/**
 * Exakte Summe als Text, ohne Rundung: Jede Zahl zählt mit der kürzesten
 * Darstellung, die sie in JSON hat – genau der Wert, der in der Cloud steht.
 */
export function dezimalSumme(werte: Iterable<number | null | undefined>): string {
  let summe = 0n;
  let stellen = 0;
  for (const w of werte) {
    if (w == null) continue;
    if (!Number.isFinite(w)) throw new Error(`Ungültige Zahl: ${w}`);
    const { z, s } = zerlege(String(w));
    if (s > stellen) {
      summe *= 10n ** BigInt(s - stellen);
      stellen = s;
    }
    summe += z * 10n ** BigInt(stellen - s);
  }
  return alsText(summe, stellen);
}

/** Gleicher Zahlenwert zweier Dezimaltexte ("1234.50" = "1234.5") */
export function gleicherBetrag(a: string, b: string): boolean {
  const x = zerlege(a);
  const y = zerlege(b);
  return alsText(x.z, x.s) === alsText(y.z, y.s);
}

/** Summen, die beim Abgleich gegengeprüft werden, mit Anzeigenamen */
export const GEPRUEFTE_SUMMEN = {
  stk: 'Stück',
  ekNetto: 'Netto EK',
  vkNetto: 'VK netto',
  vkBrutto: 'VK inkl.',
  vkGesamtManuell: 'VK gesamt (von Hand)',
} as const;

// Excel-Datei nach der Vorlage der bisherigen Excel-Tabelle (meist .xlsm).
//
// Statt eine neue Mappe aufzubauen, schreibt das Programm die Aufträge in eine
// Kopie der Vorlage. Makros, Formate, bedingte Formatierungen, Spaltenbreiten,
// Filter, weitere Blätter und die vorbereiteten Leerzeilen mit Formeln bleiben,
// wie sie sind; neu geschrieben werden nur die Zeilen des ersten Blatts ab
// Zeile 2 und die Links darin. Gearbeitet wird direkt am XML der Datei, denn
// exceljs verliert beim Speichern Makros und Teile, die es nicht kennt.
//
// Aufbau der Zeilen wie beim Import (siehe excel.ts): A Kunde · B Datum ·
// C Stk. · D Artikel · E Netto EK · F 1,2 · G inkl.EK · H VK netto · I 1,2 ·
// J VK inkl. · K VK gesamt · L bez. · M–O Formeln · P Tel. · Q Bestellung ·
// R Tel: · S Lager · T Notiz, eigene Spalten ab U. Steht in einer Zeile
// derselbe Kunde wie in der Vorlage, behält sie die Formate von dort; sonst
// bekommt jede Zelle das Format, das ihre Spalte in der Vorlage meistens hat.

import JSZip from 'jszip';
import { berechne, bruttoAusNetto, namensSchluessel, UST_FAKTOR } from '../shared/calc.ts';
import type { Bezahlstufe } from '../shared/bezahlung.ts';
import type { EigeneSpaltenArt } from '../shared/eigeneSpalten.ts';
import type { Daten } from '../shared/types.ts';

const NS_BEZIEHUNG = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const TYP_LINK = `${NS_BEZIEHUNG}/hyperlink`;
const TYP_RECHENKETTE = `${NS_BEZIEHUNG}/calcChain`;
const TYP_TEXTE = `${NS_BEZIEHUNG}/sharedStrings`;
const TYP_BLATT = `${NS_BEZIEHUNG}/worksheet`;
const INHALT_TEXTE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml';

/** Spalte T ist die Notiz, eigene Spalten folgen ab U (wie in excel.ts). */
const NOTIZ_SPALTE = 'T';
const ERSTE_EIGENE = 21;
/** Spalten, an denen eine Auftragszeile zu erkennen ist (wie beim Import) */
const WERTSPALTEN = new Set(['A', 'B', 'C', 'D', 'E']);
/** So viele vorbereitete Leerzeilen bleiben mindestens unter den Aufträgen, wenn die Vorlage welche hat. */
const RESERVE = 1000;

export class VorlagenFehler extends Error {}

/** Formeln der Excel-Tabelle je Spalte, für Zeile r */
export const FORMELN: Record<'G' | 'J' | 'K' | 'M' | 'N' | 'O', (r: number) => string> = {
  G: (r) => `IF(OR(E${r}="",F${r}=""),"",E${r}*F${r})`,
  J: (r) => `IF(H${r}="","",ROUND(H${r}*1.2,2))`,
  K: (r) => `IF(OR(C${r}="",J${r}=""),"",C${r}*J${r})`,
  M: (r) => `IF(OR(C${r}="",E${r}=""),"",C${r}*E${r})`,
  N: (r) => `IF(OR(C${r}="",H${r}=""),"",C${r}*H${r})`,
  O: (r) => `IFERROR(IF(OR(M${r}="",N${r}=""),"",ABS(M${r}-N${r})),"")`,
};

// ---------- kleine Helfer ----------

const ISO_DATUM = /^\d{4}-\d{2}-\d{2}$/;

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const xmlAttr = (s: string) => xml(s).replace(/"/g, '&quot;');

/** Text einer Zelle, wie Excel ihn speichert: Steuerzeichen als _xHHHH_ */
function zellText(s: string): string {
  return xml(
    s
      .replace(/_x[0-9A-Fa-f]{4}_/g, (m) => `_x005F${m}`)
      // eslint-disable-next-line no-control-regex
      .replace(
        /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,
        (z) => `_x${z.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`,
      ),
  );
}

function attribut(attribute: string, name: string): string | null {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attribute);
  return m ? m[1] : null;
}

/** Nur die genannten Attribute behalten */
function behalte(attribute: string, namen: string[]): string {
  return namen
    .map((n) => {
      const w = attribut(attribute, n);
      return w == null ? '' : ` ${n}="${w}"`;
    })
    .join('');
}

function spaltenNr(name: string): number {
  let n = 0;
  for (const z of name) n = n * 26 + z.charCodeAt(0) - 64;
  return n;
}

function spaltenName(nr: number): string {
  let s = '';
  for (let n = nr; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function zahl(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`Ungültige Zahl für Excel: ${n}`);
  return String(n);
}

/** "2026-03-05" als Excel-Datum (Tage seit 30.12.1899) */
function excelDatum(iso: string): number {
  const [j, m, t] = iso.split('-').map(Number);
  return Date.UTC(j, m - 1, t) / 86_400_000 + 25_569;
}

interface Beziehung {
  id: string;
  typ: string;
  ziel: string;
  roh: string;
}

function beziehungen(rels: string): Beziehung[] {
  return [...rels.matchAll(/<Relationship\b[^>]*?\/?>/g)].map((m) => ({
    id: attribut(m[0], 'Id') ?? '',
    typ: attribut(m[0], 'Type') ?? '',
    ziel: attribut(m[0], 'Target') ?? '',
    roh: m[0],
  }));
}

/** Pfad eines Ziels relativ zur Datei, deren Beziehungen es nennen */
function aufloesen(basis: string, ziel: string): string {
  if (ziel.startsWith('/')) return ziel.slice(1);
  const teile = basis.split('/').slice(0, -1);
  for (const t of ziel.split('/')) {
    if (t === '..') teile.pop();
    else if (t !== '.' && t !== '') teile.push(t);
  }
  return teile.join('/');
}

const maskiere = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function relsPfad(datei: string): string {
  const i = datei.lastIndexOf('/');
  return `${datei.slice(0, i + 1)}_rels/${datei.slice(i + 1)}.rels`;
}

/** Datei in die Mappe legen, ohne eigene Ordner-Einträge (Excel legt keine an) */
function lege(zip: JSZip, pfad: string, inhalt: string): void {
  zip.file(pfad, inhalt, { createFolders: false });
}

async function lies(zip: JSZip, pfad: string): Promise<string | null> {
  const f = zip.file(pfad);
  return f ? f.async('string') : null;
}

// ---------- Programmdaten ----------
//
// Was die Tabelle nicht zeigt (Kunden mit Telefon und Notiz, auch ohne Auftrag,
// die Bezahlstufen, die eigenen Spalten und das Kürzel jedes Auftrags im
// Programm), steht unsichtbar als eigener XML-Teil in der Datei. Excel lässt
// solche Teile beim Speichern stehen. So holt der Import alles wieder heraus,
// ohne dass die Tabelle ein Blatt mehr hat als das Original.

const NS_DATEN = 'urn:auftragsverwaltung:programmdaten';
const TYP_EIGENES_XML = `${NS_BEZIEHUNG}/customXml`;
const TYP_EIGENES_XML_INFO = `${NS_BEZIEHUNG}/customXmlProps`;
const INHALT_EIGENES_XML_INFO = 'application/vnd.openxmlformats-officedocument.customXmlProperties+xml';

export interface Programmdaten {
  kunden: { name: string; telefon: string; notiz: string; erstelltAm: string | null }[];
  bezahlstufen: Bezahlstufe[];
  eigeneSpalten: { titel: string; art: EigeneSpaltenArt }[];
  /** Kürzel der Spalte "bez." im Programm, je Auftragszeile in Reihenfolge */
  bez: string[];
  /**
   * Steht in "bez." genau das Kürzel des Programms? Fehlt bei Dateien der
   * Versionen 1.0.8 bis 1.0.14, die dort ein umgerechnetes Kürzel schrieben.
   */
  bezWieImProgramm: boolean;
}

function ausXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

const eigeneTeile = (zip: JSZip) => Object.keys(zip.files).filter((p) => /^customXml\/item\d+\.xml$/.test(p));

async function findeProgrammdaten(zip: JSZip): Promise<{ pfad: string; inhalt: string } | null> {
  for (const pfad of eigeneTeile(zip)) {
    const inhalt = (await lies(zip, pfad)) ?? '';
    if (inhalt.includes(NS_DATEN)) return { pfad, inhalt };
  }
  return null;
}

/** Programmdaten einer nach Vorlage gespeicherten Datei; null, wenn es keine gibt */
export async function leseProgrammdaten(datei: Buffer | Uint8Array | ArrayBuffer): Promise<Programmdaten | null> {
  try {
    const teil = await findeProgrammdaten(await JSZip.loadAsync(datei));
    if (!teil) return null;
    const text = ausXml(
      teil.inhalt
        .replace(/<\?[\s\S]*?\?>/g, '')
        .replace(/<[^>]*>/g, '')
        .trim(),
    );
    const d = JSON.parse(text) as Partial<Programmdaten>;
    return {
      kunden: Array.isArray(d.kunden) ? d.kunden : [],
      bezahlstufen: Array.isArray(d.bezahlstufen) ? d.bezahlstufen : [],
      eigeneSpalten: Array.isArray(d.eigeneSpalten) ? d.eigeneSpalten : [],
      bez: Array.isArray(d.bez) ? d.bez.map(String) : [],
      bezWieImProgramm: d.bezWieImProgramm === true,
    };
  } catch {
    return null;
  }
}

async function schreibeProgrammdaten(m: Mappe, daten: Daten): Promise<void> {
  const { zip } = m;
  const inhalt: Programmdaten = {
    kunden: daten.kunden.map((k) => ({ name: k.name, telefon: k.telefon, notiz: k.notiz, erstelltAm: k.erstelltAm })),
    bezahlstufen: daten.bezahlstufen,
    eigeneSpalten: (daten.eigeneSpalten ?? []).map((s) => ({ titel: s.titel, art: s.art })),
    bez: daten.auftraege.map((a) => a.bez),
    bezWieImProgramm: true,
  };
  // Steuerzeichen maskiert JSON schon; U+FFFE und U+FFFF sind in XML verboten.
  const json = JSON.stringify(inhalt).replace(/[\uFFFE\uFFFF]/g, (z) => `\\u${z.charCodeAt(0).toString(16)}`);
  const teilXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<programmdaten xmlns="${NS_DATEN}">${xml(json)}</programmdaten>`;

  // Schon vorhanden (Vorlage war eine vom Programm gespeicherte Datei): nur den Inhalt ersetzen.
  const da = await findeProgrammdaten(zip);
  if (da) {
    lege(zip, da.pfad, teilXml);
    return;
  }

  const nummern = eigeneTeile(zip).map((p) => Number(/(\d+)\.xml$/.exec(p)![1]));
  const n = Math.max(0, ...nummern) + 1;
  const guid = `{${crypto.randomUUID().toUpperCase()}}`;
  lege(zip, `customXml/item${n}.xml`, teilXml);
  lege(
    zip,
    `customXml/itemProps${n}.xml`,
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n<ds:datastoreItem ds:itemID="${guid}" xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml"><ds:schemaRefs><ds:schemaRef ds:uri="${NS_DATEN}"/></ds:schemaRefs></ds:datastoreItem>`,
  );
  lege(
    zip,
    `customXml/_rels/item${n}.xml.rels`,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${TYP_EIGENES_XML_INFO}" Target="itemProps${n}.xml"/></Relationships>`,
  );

  const relsDatei = relsPfad(m.mappePfad);
  const rels = (await lies(zip, relsDatei)) ?? '';
  const naechste = Math.max(0, ...beziehungen(rels).map((b) => Number(/^rId(\d+)$/.exec(b.id)?.[1] ?? 0))) + 1;
  const tiefe = m.mappePfad.split('/').length - 1;
  lege(
    zip,
    relsDatei,
    rels.replace(
      /<\/Relationships>\s*$/,
      `<Relationship Id="rId${naechste}" Type="${TYP_EIGENES_XML}" Target="${'../'.repeat(tiefe)}customXml/item${n}.xml"/></Relationships>`,
    ),
  );

  let typen = (await lies(zip, '[Content_Types].xml')) ?? '';
  if (!/<Default\b[^>]*Extension="xml"/i.test(typen)) {
    typen = typen.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="xml" ContentType="application/xml"/>');
  }
  typen = typen.replace(
    /<\/Types>\s*$/,
    `<Override PartName="/customXml/itemProps${n}.xml" ContentType="${INHALT_EIGENES_XML_INFO}"/></Types>`,
  );
  lege(zip, '[Content_Types].xml', typen);
}

// ---------- Vorlage öffnen ----------

interface Mappe {
  zip: JSZip;
  mappePfad: string;
  mappeXml: string;
  mappeRels: string;
  blattPfad: string;
  blattXml: string;
  makros: boolean;
}

async function oeffne(vorlage: Buffer | Uint8Array): Promise<Mappe> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(vorlage);
  } catch {
    throw new VorlagenFehler('Die Vorlage ist keine Excel-Datei (.xlsm oder .xlsx).');
  }
  const wurzel = await lies(zip, '_rels/.rels');
  const mappeZiel = wurzel ? beziehungen(wurzel).find((b) => b.typ.endsWith('/officeDocument'))?.ziel : null;
  const mappePfad = mappeZiel ? aufloesen('', mappeZiel) : '';
  const mappeXml = mappePfad ? await lies(zip, mappePfad) : null;
  const mappeRels = mappePfad ? await lies(zip, relsPfad(mappePfad)) : null;
  if (!mappeXml || !mappeRels) throw new VorlagenFehler('Die Vorlage ist keine Excel-Datei (.xlsm oder .xlsx).');
  const erstes = /<sheet\b([^>]*?)\/?>/.exec(mappeXml);
  const rid = erstes ? /\s[\w]+:id="([^"]*)"/.exec(erstes[1])?.[1] : null;
  const ziel = rid ? beziehungen(mappeRels).find((b) => b.id === rid && b.typ === TYP_BLATT)?.ziel : null;
  const blattPfad = ziel ? aufloesen(mappePfad, ziel) : '';
  const blattXml = blattPfad ? await lies(zip, blattPfad) : null;
  if (!blattXml || !blattXml.includes('<sheetData')) {
    throw new VorlagenFehler('Das erste Blatt der Vorlage ist keine Tabelle.');
  }
  // Ob Excel die Datei als .xlsm erwartet, sagt der Inhaltstyp der Arbeitsmappe.
  const typen = (await lies(zip, '[Content_Types].xml')) ?? '';
  const eintrag = new RegExp(`<Override\\b[^>]*?PartName="/${maskiere(mappePfad)}"[^>]*?/>`).exec(typen);
  const makros = /macroEnabled/i.test(eintrag?.[0] ?? '');
  // Eine Excel-Vorlage (.xltm/.xltx) wird beim Speichern zur gewöhnlichen Arbeitsmappe.
  if (eintrag && /\.template\./.test(eintrag[0])) {
    lege(zip, '[Content_Types].xml', typen.replace(eintrag[0], eintrag[0].replace('.template.', '.sheet.')));
  }
  return { zip, mappePfad, mappeXml, mappeRels, blattPfad, blattXml, makros };
}

export interface VorlagenInfo {
  /** Enthält Makros: gespeichert wird dann als .xlsm */
  makros: boolean;
  /** Auftragszeilen in der Vorlage */
  zeilen: number;
}

/**
 * Prüft, ob sich die Datei als Vorlage eignet: Das erste Blatt muss wie die
 * Auftragstabelle aufgebaut sein (Datum in B, Artikel in D), damit nicht aus
 * Versehen eine ganz andere Tabelle überschrieben wird.
 */
export async function pruefeVorlage(vorlage: Buffer | Uint8Array): Promise<VorlagenInfo> {
  const m = await oeffne(vorlage);
  const blatt = untersucheBlatt(m.blattXml);
  const texte = new GeteilteTexte(await lies(m.zip, (await texteTeil(m)).pfad));
  const kopf = (spalte: string) => zellenText(blatt.kopfzeile?.zellen.find((c) => c.spalte === spalte), texte);
  if (!/datum/i.test(kopf('B')) || !/artikel/i.test(kopf('D'))) {
    throw new VorlagenFehler(
      'Das erste Blatt sieht nicht wie die Auftragstabelle aus: In Zeile 1 sollten „Datum“ (Spalte B) und „Artikel“ (Spalte D) stehen.',
    );
  }
  return { makros: m.makros, zeilen: blatt.datenZeilen };
}

/** Teil mit den gemeinsamen Texten der Mappe; vorhanden: ob die Vorlage ihn schon hat */
async function texteTeil(m: Mappe): Promise<{ pfad: string; vorhanden: boolean }> {
  const ziel = beziehungen(m.mappeRels).find((b) => b.typ === TYP_TEXTE)?.ziel;
  return { pfad: aufloesen(m.mappePfad, ziel ?? 'sharedStrings.xml'), vorhanden: ziel != null };
}

// ---------- erstes Blatt zerlegen ----------

interface Zelle {
  spalte: string;
  /** Attribute ohne r */
  attr: string;
  inhalt: string;
}

interface Zeile {
  nr: number;
  attr: string;
  zellen: Zelle[];
}

function zerlegeZeilen(daten: string): Zeile[] {
  const zeilen: Zeile[] = [];
  let vorige = 0;
  for (const m of daten.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const nr = Number(attribut(m[1], 'r') ?? vorige + 1);
    vorige = nr;
    const zellen: Zelle[] = [];
    let spalte = 0;
    for (const c of (m[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attribut(c[1], 'r');
      spalte = ref ? spaltenNr(ref.replace(/\d+$/, '')) : spalte + 1;
      zellen.push({ spalte: spaltenName(spalte), attr: c[1].replace(/\s+r="[^"]*"/, ''), inhalt: c[2] ?? '' });
    }
    zeilen.push({ nr, attr: m[1].replace(/\s+r="[^"]*"/, ''), zellen });
  }
  return zeilen;
}

const hatFormel = (z: Zelle) => /<f\b/.test(z.inhalt);
const hatWert = (z: Zelle) => /<v>[^<]+<\/v>|<is>/.test(z.inhalt);

/** Eine Auftragszeile hat wie beim Import einen Wert in A bis E (keine Formel). */
const istAuftragszeile = (z: Zeile) => z.zellen.some((c) => WERTSPALTEN.has(c.spalte) && !hatFormel(c) && hatWert(c));

interface LeereZelle {
  spalte: string;
  stil: string | null;
  /** Fester Wert (z. B. der Faktor 1,2) samt Typ-Attribut, roh aus der Vorlage */
  wert: { t: string | null; inhalt: string } | null;
  formel: boolean;
}

/** Auftragszeile der Vorlage: Formate je Spalte (null = ohne Format) */
interface VorlagenZeile {
  kunde: Zelle | undefined;
  stile: Map<string, string | null>;
  attr: string;
  link: boolean;
}

interface Blatt {
  kopf: string;
  ende: string;
  kopfzeile: Zeile | null;
  /** Häufigstes Format je Spalte in den Auftragszeilen */
  stile: Map<string, string>;
  /** Auftragszeilen der Vorlage je Zeilennummer */
  vorlageZeilen: Map<number, VorlagenZeile>;
  linkStil: string | null;
  zeilenAttr: string;
  leer: { attr: string; zellen: LeereZelle[] };
  letzteZeile: number;
  letzteDaten: number;
  datenZeilen: number;
}

const ZEILEN_ATTRIBUTE = ['s', 'customFormat', 'ht', 'customHeight', 'x14ac:dyDescent'];

function untersucheBlatt(blattXml: string): Blatt {
  const start = blattXml.search(/<sheetData\b/);
  const leerEnde = /<sheetData\b[^>]*\/>/.exec(blattXml.slice(start));
  const innenStart = leerEnde ? start + leerEnde[0].length : blattXml.indexOf('>', start) + 1;
  const innenEnde = leerEnde ? innenStart : blattXml.indexOf('</sheetData>', innenStart);
  const kopf = blattXml.slice(0, start);
  const ende = blattXml.slice(leerEnde ? innenStart : innenEnde + '</sheetData>'.length);
  const zeilen = zerlegeZeilen(blattXml.slice(innenStart, innenEnde));
  const kopfzeile = zeilen.find((z) => z.nr === 1) ?? null;
  const daten = zeilen.filter((z) => z.nr >= 2 && istAuftragszeile(z));
  const letzteDaten = daten.at(-1)?.nr ?? 1;
  const letzteZeile = zeilen.at(-1)?.nr ?? 1;

  // Häufigstes Format je Spalte; nur Spalten, die in mindestens der Hälfte der Zeilen vorkommen
  const links = new Set([...ende.matchAll(/<hyperlink\b[^>]*?\sref="([A-Z]+\d+)"/g)].map((m) => m[1]));
  const zaehler = new Map<string, Map<string, number>>();
  const linkZaehler = new Map<string, number>();
  for (const z of daten) {
    for (const c of z.zellen) {
      const s = attribut(c.attr, 's') ?? '0';
      const je = zaehler.get(c.spalte) ?? new Map<string, number>();
      zaehler.set(c.spalte, je.set(s, (je.get(s) ?? 0) + 1));
      if (c.spalte === 'D' && links.has(`D${z.nr}`)) linkZaehler.set(s, (linkZaehler.get(s) ?? 0) + 1);
    }
  }
  const haeufigster = (je: Map<string, number>) => [...je].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const stile = new Map<string, string>();
  for (const [spalte, je] of zaehler) {
    const anzahl = [...je.values()].reduce((a, b) => a + b, 0);
    if (anzahl * 2 >= daten.length) stile.set(spalte, haeufigster(je)!);
  }

  // Vorbereitete Leerzeile: die erste Zeile nach den Aufträgen
  const muster = zeilen.find((z) => z.nr === letzteDaten + 1 && !istAuftragszeile(z));
  const leer = muster
    ? {
        attr: behalte(muster.attr, ZEILEN_ATTRIBUTE),
        zellen: muster.zellen.map((c) => ({
          spalte: c.spalte,
          stil: attribut(c.attr, 's'),
          formel: hatFormel(c),
          wert: !hatFormel(c) && hatWert(c) ? { t: attribut(c.attr, 't'), inhalt: c.inhalt } : null,
        })),
      }
    : { attr: '', zellen: [] };

  const vorlageZeilen = new Map<number, VorlagenZeile>();
  for (const z of daten) {
    vorlageZeilen.set(z.nr, {
      kunde: z.zellen.find((c) => c.spalte === 'A'),
      stile: new Map(z.zellen.map((c) => [c.spalte, attribut(c.attr, 's')])),
      attr: behalte(z.attr, ZEILEN_ATTRIBUTE),
      link: links.has(`D${z.nr}`),
    });
  }

  return {
    kopf,
    ende,
    kopfzeile,
    stile,
    vorlageZeilen,
    linkStil: haeufigster(linkZaehler),
    zeilenAttr: behalte(daten.at(-1)?.attr ?? muster?.attr ?? '', ZEILEN_ATTRIBUTE),
    leer,
    letzteZeile,
    letzteDaten,
    datenZeilen: daten.length,
  };
}

// ---------- gemeinsame Texte ----------

class GeteilteTexte {
  private readonly eintraege: string[] = [];
  private readonly index = new Map<string, number>();
  private readonly start: string;

  constructor(vorhanden: string | null) {
    this.start =
      /<sst\b[^>]*>/.exec(vorhanden ?? '')?.[0] ??
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    for (const m of (vorhanden ?? '').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) {
      const einfach = /^<t(?: xml:space="preserve")?>([^<]*)<\/t>$/.exec(m[1] ?? '');
      if (einfach && !this.index.has(einfach[1])) this.index.set(einfach[1], this.eintraege.length);
      this.eintraege.push(m[0]);
    }
  }

  /** Reiner Text eines Eintrags (auch formatierter Text, ohne Lautschrift) */
  text(nr: number): string {
    const si = (this.eintraege[nr] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    return ausXml([...si.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
  }

  nr(text: string): number {
    const roh = zellText(text);
    const da = this.index.get(roh);
    if (da != null) return da;
    const leerzeichen = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
    this.eintraege.push(`<si><t${leerzeichen}>${roh}</t></si>`);
    this.index.set(roh, this.eintraege.length - 1);
    return this.eintraege.length - 1;
  }

  xml(verweise: number): string {
    let start = this.start.replace(/\s(count|uniqueCount)="[^"]*"/g, '');
    start = start.replace(/>$/, ` count="${verweise}" uniqueCount="${this.eintraege.length}">`);
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${start}${this.eintraege.join('')}</sst>`;
  }
}

// ---------- Zeilen bauen ----------

type Wert = { zahl: number } | { text: string } | { formel: string; ergebnis: number | null } | null;

class Zeilenbau {
  private readonly zellen = new Map<string, string>();
  private readonly nr: number;
  private readonly texte: GeteilteTexte;

  constructor(nr: number, texte: GeteilteTexte) {
    this.nr = nr;
    this.texte = texte;
  }

  setze(spalte: string, stil: string | null, wert: Wert): void {
    const r = `${spalte}${this.nr}`;
    const s = stil != null ? ` s="${stil}"` : '';
    let xmlZelle: string | null;
    if (wert == null || ('text' in wert && wert.text === '')) xmlZelle = s ? `<c r="${r}"${s}/>` : null;
    else if ('zahl' in wert) xmlZelle = `<c r="${r}"${s}><v>${zahl(wert.zahl)}</v></c>`;
    else if ('text' in wert) xmlZelle = `<c r="${r}"${s} t="s"><v>${this.texte.nr(wert.text)}</v></c>`;
    else if (wert.ergebnis == null) xmlZelle = `<c r="${r}"${s} t="str"><f>${xml(wert.formel)}</f><v></v></c>`;
    else xmlZelle = `<c r="${r}"${s}><f>${xml(wert.formel)}</f><v>${zahl(wert.ergebnis)}</v></c>`;
    if (xmlZelle) this.zellen.set(spalte, xmlZelle);
    else this.zellen.delete(spalte);
  }

  roh(spalte: string, xmlZelle: string): void {
    this.zellen.set(spalte, xmlZelle);
  }

  hat(spalte: string): boolean {
    return this.zellen.has(spalte);
  }

  xml(attr: string): string {
    const sortiert = [...this.zellen].sort((a, b) => spaltenNr(a[0]) - spaltenNr(b[0]));
    return `<row r="${this.nr}"${attr}>${sortiert.map((z) => z[1]).join('')}</row>`;
  }
}

/** Angezeigter Text einer Zelle der Vorlage (nur Text und Zahlen) */
function zellenText(c: Zelle | undefined, texte: GeteilteTexte): string {
  if (!c) return '';
  const typ = attribut(c.attr, 't');
  if (typ === 'inlineStr') return ausXml([...c.inhalt.matchAll(/<t\b[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
  const v = /<v>([^<]*)<\/v>/.exec(c.inhalt)?.[1] ?? '';
  return typ === 's' ? texte.text(Number(v)) : ausXml(v);
}

const n = (wert: number | null | undefined): Wert => (wert == null ? null : { zahl: wert });
const t = (wert: string | null | undefined): Wert => (wert ? { text: wert } : null);

// ---------- Datei schreiben ----------

/**
 * Schreibt alle Aufträge in eine Kopie der Vorlage. Zurück kommt die fertige
 * Datei; die Vorlage selbst bleibt unverändert.
 */
export async function excelAusVorlage(daten: Daten, vorlage: Buffer | Uint8Array): Promise<Buffer> {
  const m = await oeffne(vorlage);
  const { zip } = m;
  const blatt = untersucheBlatt(m.blattXml);
  const mappeRels = beziehungen(m.mappeRels);
  const { pfad: textePfad } = await texteTeil(m);
  const texte = new GeteilteTexte(await lies(zip, textePfad));

  const eigene = daten.eigeneSpalten ?? [];
  const namen = new Map(daten.kunden.map((k) => [k.id, k.name]));
  const anzahl = daten.auftraege.length;
  const letzte = Math.max(
    anzahl + 1,
    blatt.letzteZeile > blatt.letzteDaten ? Math.max(blatt.letzteZeile, anzahl + 1 + RESERVE) : 0,
  );
  const standard = (spalte: string) => blatt.stile.get(spalte) ?? null;
  const zeilen: string[] = [];
  let textVerweise = 0;

  // Kopfzeile wie in der Vorlage; Überschrift für Notiz und eigene Spalten, wo sie fehlt
  if (blatt.kopfzeile) {
    const kopf = new Zeilenbau(1, texte);
    for (const c of blatt.kopfzeile.zellen)
      kopf.roh(c.spalte, `<c r="${c.spalte}1"${c.attr}${c.inhalt ? `>${c.inhalt}</c>` : '/>'}`);
    // Notiz-Überschrift nur, wenn es Notizen gibt: sonst bleibt die Kopfzeile wie im Original.
    const titel: [string, string][] = [
      ...(daten.auftraege.some((a) => a.notiz) ? [[NOTIZ_SPALTE, 'Notiz'] as [string, string]] : []),
      ...eigene.map((s, i): [string, string] => [spaltenName(ERSTE_EIGENE + i), s.titel]),
    ];
    for (const [spalte, text] of titel) {
      const da = blatt.kopfzeile.zellen.find((c) => c.spalte === spalte);
      // Leere Kopfzelle: Format der Zelle, sonst das der letzten Überschrift
      if (da && hatWert(da)) continue;
      kopf.setze(spalte, (da && attribut(da.attr, 's')) ?? attribut(blatt.kopfzeile.zellen.at(-1)?.attr ?? '', 's'), {
        text,
      });
    }
    const kopfXml = kopf.xml(blatt.kopfzeile.attr.replace(/\s+spans="[^"]*"/, ''));
    textVerweise += (kopfXml.match(/\st="s"/g) ?? []).length;
    zeilen.push(kopfXml);
  }

  const links: { ref: string; url: string }[] = [];
  daten.auftraege.forEach((a, i) => {
    const r = i + 2;
    const b = berechne(a);
    const z = new Zeilenbau(r, texte);
    const kunde = namen.get(a.kundeId) ?? '';
    // Steht in der Vorlage an dieser Stelle derselbe Kunde, behält die Zeile ihre Formate von dort.
    const alt = blatt.vorlageZeilen.get(r);
    const wieVorher = alt && namensSchluessel(zellenText(alt.kunde, texte)) === namensSchluessel(kunde) ? alt : null;
    const stil = (spalte: string) => (wieVorher?.stile.has(spalte) ? wieVorher.stile.get(spalte)! : standard(spalte));
    z.setze('A', stil('A'), t(kunde));
    z.setze('B', stil('B'), a.datum ? { zahl: excelDatum(a.datum) } : null);
    z.setze('C', stil('C'), n(a.stk));
    const linkGleich = wieVorher?.link === Boolean(a.artikelLink);
    const dStil = linkGleich ? stil('D') : a.artikelLink ? (blatt.linkStil ?? standard('D')) : standard('D');
    z.setze('D', dStil, t(a.artikel));
    if (a.artikelLink) {
      // Der Link braucht eine Zelle, auch ohne Artikeltext.
      if (!z.hat('D')) z.setze('D', dStil ?? '0', null);
      links.push({ ref: `D${r}`, url: a.artikelLink });
    }
    z.setze('E', stil('E'), n(a.ekNetto));
    z.setze('F', stil('F'), { zahl: UST_FAKTOR });
    z.setze('G', stil('G'), { formel: FORMELN.G(r), ergebnis: b.inklEk });
    z.setze('H', stil('H'), n(a.vkNetto));
    z.setze('I', stil('I'), { zahl: UST_FAKTOR });
    // J und K als Formel wie in Excel, solange sie nicht von Hand anders eingetragen sind.
    z.setze(
      'J',
      stil('J'),
      a.vkBrutto === bruttoAusNetto(a.vkNetto) ? { formel: FORMELN.J(r), ergebnis: a.vkBrutto } : n(a.vkBrutto),
    );
    z.setze(
      'K',
      stil('K'),
      a.vkGesamtManuell == null ? { formel: FORMELN.K(r), ergebnis: b.vkGesamt } : n(a.vkGesamtManuell),
    );
    // In Excel heißen die Stufen gleich wie im Programm.
    z.setze('L', stil('L'), t(a.bez));
    z.setze('M', stil('M'), { formel: FORMELN.M(r), ergebnis: b.ekGesamt });
    z.setze('N', stil('N'), { formel: FORMELN.N(r), ergebnis: b.vkGesamtNetto });
    z.setze('O', stil('O'), { formel: FORMELN.O(r), ergebnis: b.db });
    z.setze('P', stil('P'), t(a.tel));
    z.setze('Q', stil('Q'), t(a.bestellung));
    z.setze('R', stil('R'), t(a.tel2));
    z.setze('S', stil('S'), t(a.lager));
    z.setze(NOTIZ_SPALTE, stil(NOTIZ_SPALTE), t(a.notiz));
    eigene.forEach((s, j) => {
      const spalte = spaltenName(ERSTE_EIGENE + j);
      const wert = a.eigene?.[s.id];
      if (wert == null || wert === '') z.setze(spalte, stil(spalte), null);
      // Unerwartete Werte als Text statt eines Fehlers, der das ganze Speichern verhindern würde
      else if (s.art === 'datum' && ISO_DATUM.test(String(wert))) {
        z.setze(spalte, stil('B'), { zahl: excelDatum(String(wert)) });
      } else if (s.art === 'zahl' && Number.isFinite(Number(wert))) z.setze(spalte, stil(spalte), { zahl: Number(wert) });
      else z.setze(spalte, stil(spalte), { text: String(wert) });
    });
    // Übrige Spalten mit festem Format bleiben formatiert, auch wenn sie leer sind.
    for (const [spalte, s] of wieVorher?.stile ?? blatt.stile) if (!z.hat(spalte)) z.setze(spalte, s, null);
    const zeile = z.xml(wieVorher?.attr ?? blatt.zeilenAttr);
    textVerweise += (zeile.match(/\st="s"/g) ?? []).length;
    zeilen.push(zeile);
  });

  // Vorbereitete Leerzeilen mit Formeln wie in der Vorlage
  for (let r = anzahl + 2; r <= letzte; r++) {
    const z = new Zeilenbau(r, texte);
    for (const c of blatt.leer.zellen) {
      const formel = c.formel ? FORMELN[c.spalte as keyof typeof FORMELN] : undefined;
      if (formel) z.setze(c.spalte, c.stil, { formel: formel(r), ergebnis: null });
      else if (c.wert && c.wert.t !== 's') {
        const typ = c.wert.t ? ` t="${c.wert.t}"` : '';
        z.roh(c.spalte, `<c r="${c.spalte}${r}"${c.stil != null ? ` s="${c.stil}"` : ''}${typ}>${c.wert.inhalt}</c>`);
      } else z.setze(c.spalte, c.stil, null);
    }
    zeilen.push(z.xml(blatt.leer.attr));
  }

  const letzteSpalte = Math.max(spaltenNr(NOTIZ_SPALTE), ERSTE_EIGENE + eigene.length - 1);
  const blattXml = baueBlatt(blatt, zeilen.join(''), { anzahl, letzte, letzteSpalte });
  const blattRelsPfad = relsPfad(m.blattPfad);
  const { ende, rels } = setzeLinks(blattXml.ende, await lies(zip, blattRelsPfad), blattXml.praefix, links);
  lege(zip, m.blattPfad, blattXml.kopf + ende);
  if (rels != null) lege(zip, blattRelsPfad, rels);

  await schreibeMappe(m, mappeRels, textePfad, letzte, blatt, anzahl);
  await schreibeProgrammdaten(m, daten);

  // Verweise auf gemeinsame Texte aus den anderen Blättern zählen
  for (const b of mappeRels.filter((x) => x.typ === TYP_BLATT)) {
    const pfad = aufloesen(m.mappePfad, b.ziel);
    if (pfad === m.blattPfad) continue;
    textVerweise += ((await lies(zip, pfad)) ?? '').match(/<c\b[^>]*\st="s"/g)?.length ?? 0;
  }
  lege(zip, textePfad, texte.xml(textVerweise));

  const kern = await lies(zip, 'docProps/core.xml');
  if (kern) {
    const jetzt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    lege(zip, 'docProps/core.xml', kern.replace(/(<dcterms:modified\b[^>]*>)[^<]*/, `$1${jetzt}`));
  }

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

/** Kopf und Ende des Blatts an die neue Zeilenzahl anpassen */
function baueBlatt(
  blatt: Blatt,
  zeilen: string,
  { anzahl, letzte, letzteSpalte }: { anzahl: number; letzte: number; letzteSpalte: number },
): { kopf: string; ende: string; praefix: string } {
  let kopf = blatt.kopf;
  // Präfix des Namensraums für Beziehungen (meist "r"), notfalls ergänzen
  let praefix = /\sxmlns:([\w]+)="http:\/\/schemas\.openxmlformats\.org\/officeDocument\/2006\/relationships"/.exec(
    kopf,
  )?.[1];
  if (!praefix) {
    praefix = 'r';
    kopf = kopf.replace(/<worksheet\b/, `<worksheet xmlns:r="${NS_BEZIEHUNG}"`);
  }

  // Benutzter Bereich
  kopf = kopf.replace(/(<dimension\b[^>]*?\sref=")([^"]*)(")/, (_, a: string, ref: string, b: string) => {
    const bis = /([A-Z]+)\d+$/.exec(ref)?.[1] ?? 'A';
    return `${a}A1:${spaltenName(Math.max(spaltenNr(bis), letzteSpalte))}${letzte}${b}`;
  });

  // Ansicht wie beim Speichern in Excel: am Ende der Aufträge, die erste freie Zeile ausgewählt
  const frei = anzahl + 2;
  kopf = kopf.replace(/<sheetView\b[\s\S]*?(?:<\/sheetView>|\/>)/, (ansicht) =>
    ansicht
      .replace(
        /(<pane\b[^>]*?\stopLeftCell=")([A-Z]+)(\d+)(")/,
        (_, a: string, sp: string, __: string, b: string) => `${a}${sp}${Math.max(2, frei - 15)}${b}`,
      )
      .replace(/<selection\b[^>]*?\/>/g, (auswahl) => {
        const zelle = /\sactiveCell="[A-Z]+(\d+)"/.exec(auswahl);
        if (!zelle || Number(zelle[1]) < 2) return auswahl;
        return auswahl.replace(/(\sactiveCell=")[^"]*"/, `$1A${frei}"`).replace(/(\ssqref=")[^"]*"/, `$1A${frei}"`);
      }),
  );

  // Filter über alle Zeilen
  let ende = blatt.ende.replace(
    /(<autoFilter\b[^>]*?\sref="[A-Z]+\d+:[A-Z]+)(\d+)(")/,
    (_, a: string, bis: string, b: string) => `${a}${neueFilterzeile(Number(bis), blatt, anzahl, letzte)}${b}`,
  );
  ende = ende.replace(/<hyperlinks\b[^>]*?(?:\/>|>[\s\S]*?<\/hyperlinks>)/, '');

  return { kopf: `${kopf}<sheetData>${zeilen}</sheetData>`, ende, praefix };
}

/** Endzeile eines Filterbereichs: reichte er bis ans Ende der Vorlage, dann auch jetzt. */
function neueFilterzeile(bis: number, blatt: Blatt, anzahl: number, letzte: number): number {
  return Math.max(anzahl + 1, bis >= blatt.letzteZeile ? letzte : bis);
}

/** Alte Links und ihre Beziehungen entfernen, neue anlegen */
function setzeLinks(
  ende: string,
  rels: string | null,
  praefix: string,
  links: { ref: string; url: string }[],
): { ende: string; rels: string | null } {
  const alle = rels ? beziehungen(rels) : [];
  let neuRels = rels;
  if (rels) for (const b of alle.filter((x) => x.typ === TYP_LINK)) neuRels = neuRels!.replace(b.roh, '');
  if (links.length === 0) return { ende, rels: neuRels };

  let nummer = Math.max(0, ...alle.map((b) => Number(/^rId(\d+)$/.exec(b.id)?.[1] ?? 0)));
  const eintraege: string[] = [];
  const verweise: string[] = [];
  for (const l of links) {
    const id = `rId${++nummer}`;
    eintraege.push(`<Relationship Id="${id}" Type="${TYP_LINK}" Target="${xmlAttr(l.url)}" TargetMode="External"/>`);
    verweise.push(`<hyperlink ref="${l.ref}" ${praefix}:id="${id}"/>`);
  }
  neuRels =
    neuRels != null
      ? neuRels.replace(/<\/Relationships>\s*$/, `${eintraege.join('')}</Relationships>`)
      : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${eintraege.join('')}</Relationships>`;

  // Laut Schema stehen die Links vor diesen Elementen
  const danach =
    /<(printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|drawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b|<\/worksheet>/.exec(
      ende,
    );
  const stelle = danach ? danach.index : ende.length;
  return {
    ende: `${ende.slice(0, stelle)}<hyperlinks>${verweise.join('')}</hyperlinks>${ende.slice(stelle)}`,
    rels: neuRels,
  };
}

/** Arbeitsmappe: Rechenkette entfernen (Excel baut sie neu), beim Öffnen neu rechnen, Filterbereich anpassen */
async function schreibeMappe(
  m: Mappe,
  rels: Beziehung[],
  textePfad: string,
  letzte: number,
  blatt: Blatt,
  anzahl: number,
): Promise<void> {
  const { zip } = m;
  let mappeRels = m.mappeRels;
  let typen = (await lies(zip, '[Content_Types].xml')) ?? '';

  for (const b of rels.filter((x) => x.typ === TYP_RECHENKETTE)) {
    const pfad = aufloesen(m.mappePfad, b.ziel);
    zip.remove(pfad);
    mappeRels = mappeRels.replace(b.roh, '');
    typen = typen.replace(new RegExp(`<Override\\b[^>]*?PartName="/${maskiere(pfad)}"[^>]*?/>`), '');
  }

  // Ohne gemeinsame Texte in der Vorlage: Teil anlegen
  if (!rels.some((x) => x.typ === TYP_TEXTE)) {
    const nummer = Math.max(0, ...rels.map((b) => Number(/^rId(\d+)$/.exec(b.id)?.[1] ?? 0))) + 1;
    const ziel = textePfad.slice(textePfad.lastIndexOf('/') + 1);
    mappeRels = mappeRels.replace(
      /<\/Relationships>\s*$/,
      `<Relationship Id="rId${nummer}" Type="${TYP_TEXTE}" Target="${ziel}"/></Relationships>`,
    );
    typen = typen.replace(
      /<\/Types>\s*$/,
      `<Override PartName="/${textePfad}" ContentType="${INHALT_TEXTE}"/></Types>`,
    );
  }

  let mappe = m.mappeXml;
  mappe = /<calcPr\b/.test(mappe)
    ? mappe.replace(
        /<calcPr\b([^>]*?)(\/?)>/,
        (_, attr: string, zu: string) =>
          `<calcPr${attr.replace(/\s+fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"${zu}>`,
      )
    : mappe.replace(
        /<(oleSize|customWorkbookViews|pivotCaches|smartTagPr|smartTagTypes|webPublishing|fileRecoveryPr|webPublishObjects|extLst)\b|<\/workbook>/,
        (treffer) => `<calcPr fullCalcOnLoad="1"/>${treffer}`,
      );
  // Filterbereich des ersten Blatts
  mappe = mappe.replace(
    /(<definedName\b[^>]*?name="_xlnm\._FilterDatabase"[^>]*?localSheetId="0"[^>]*>[^<]*?\$)(\d+)(<\/definedName>)/,
    (_, a: string, bis: string, b: string) => `${a}${neueFilterzeile(Number(bis), blatt, anzahl, letzte)}${b}`,
  );

  lege(zip, m.mappePfad, mappe);
  lege(zip, relsPfad(m.mappePfad), mappeRels);
  lege(zip, '[Content_Types].xml', typen);
}

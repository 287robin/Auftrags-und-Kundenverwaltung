// Anzeige und Eingabe von Zahlen, Beträgen und Datumsangaben in deutscher Schreibweise.

const ZWEI_STELLEN = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BIS_ZWEI_STELLEN = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const OHNE_STELLEN = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

/** 1234.5 → "€ 1.234,50" */
export function geld(wert: number | null): string {
  return wert == null ? '' : `€ ${ZWEI_STELLEN.format(wert)}`;
}

/** 1234.5 → "1.234,50" */
export function dezimal(wert: number | null): string {
  return wert == null ? '' : ZWEI_STELLEN.format(wert);
}

/** 4 → "4", 2.5 → "2,5" */
export function anzahl(wert: number | null): string {
  return wert == null ? '' : BIS_ZWEI_STELLEN.format(wert);
}

export function ganzzahl(wert: number): string {
  return OHNE_STELLEN.format(wert);
}

const PROZENT = new Intl.NumberFormat('de-DE', { style: 'percent', maximumFractionDigits: 1 });

/** 0.385 → "38,5 %" */
export function prozent(anteil: number): string {
  return PROZENT.format(anteil);
}

/** "2026-12-10" → "10.12.2026" */
export function datumDe(iso: string | null): string {
  if (!iso) return '';
  const [jahr, monat, tag] = iso.split('-');
  return `${tag}.${monat}.${jahr}`;
}

/**
 * Datum aus Text, wie es in der Tabelle steht ("10.12.2026") oder wie es ein
 * Datumsfeld liefert ("2026-12-10"): ergibt "2026-12-10"; leer ergibt null,
 * kein gültiger Kalendertag undefined.
 */
export function leseDatum(text: string): string | null | undefined {
  const t = text.trim();
  if (t === '') return null;
  const de = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(t);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const [jahr, monat, tag] = de ? [de[3], de[2], de[1]] : iso ? [iso[1], iso[2], iso[3]] : [];
  if (!jahr || !monat || !tag) return undefined;
  const j = Number(jahr);
  const m = Number(monat);
  const d = Number(tag);
  const probe = new Date(Date.UTC(j, m - 1, d));
  if (probe.getUTCFullYear() !== j || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return undefined;
  return `${jahr}-${monat.padStart(2, '0')}-${tag.padStart(2, '0')}`;
}

/** Zahl für ein Eingabefeld: 12.5 → "12,5" (ohne Tausenderpunkte). */
export function fuerEingabe(wert: number | null): string {
  return wert == null ? '' : String(wert).replace('.', ',');
}

/**
 * Liest eine eingetippte Zahl. Leerer Text ergibt null, Unlesbares undefined.
 * Mit Komma gilt die deutsche Schreibweise ("1.234,56"); ohne Komma zählt ein
 * einzelner Punkt als Dezimalzeichen ("12.5"), wie man es vom Ziffernblock kennt.
 */
export function leseZahl(text: string): number | null | undefined {
  const t = text.trim().replace(/€|\s/g, '');
  if (t === '') return null;
  const normal = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^-?\d*\.?\d+$/.test(normal) && !/^-?\d+\.$/.test(normal)) return undefined;
  const n = Number(normal);
  return Number.isFinite(n) ? n : undefined;
}

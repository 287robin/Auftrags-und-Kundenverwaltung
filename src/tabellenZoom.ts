// Zoom der Tabellen wie in Excel: Strg + Mausrad vergrößert oder verkleinert nur
// die Tabelle, nicht die übrige Oberfläche. Der Wert gilt für beide Tabellen
// und wird gemerkt.

import { ladeEintrag, speichereEintrag } from './speicher.ts';

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 2;
export const ZOOM_SCHRITT = 0.1;
const SPEICHER_NAME = 'tabellenzoom';

/** Auf ganze Zehntel runden, damit sich keine Rechenreste ansammeln */
const runde = (wert: number) => Math.round(wert * 10) / 10;

/** Prüft einen gespeicherten Wert; Unbrauchbares ergibt 100 %. */
export function leseZoom(text: string | null): number {
  if (text == null || text.trim() === '') return 1;
  const wert = Number(text);
  return Number.isFinite(wert) && wert >= ZOOM_MIN && wert <= ZOOM_MAX ? runde(wert) : 1;
}

/** Nächste Stufe; richtung 1 vergrößert, -1 verkleinert. */
export function naechsterZoom(aktuell: number, richtung: 1 | -1): number {
  return runde(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, aktuell + richtung * ZOOM_SCHRITT)));
}

/**
 * Ein Mausrad-Ereignis in Zoomschritte umrechnen. Eine Rasterstufe des Mausrads
 * ist ein Schritt; die vielen kleinen Ereignisse eines Touchpads werden
 * gesammelt, bis sie zusammen eine Rasterstufe ergeben.
 */
export class Radzaehler {
  private summe = 0;

  /** -1 (kleiner), 1 (größer) oder 0 (noch kein ganzer Schritt) */
  schritt(deltaY: number, inZeilen: boolean): -1 | 0 | 1 {
    if (deltaY === 0) return 0;
    const stufe = inZeilen || Math.abs(deltaY) >= RASTER;
    this.summe = stufe ? deltaY : this.summe + deltaY;
    if (!stufe && Math.abs(this.summe) < RASTER) return 0;
    const richtung = this.summe < 0 ? 1 : -1;
    this.summe = 0;
    return richtung;
  }
}
/** Ab diesem Ausschlag (Pixel) zählt ein Ereignis als ganze Rasterstufe */
const RASTER = 40;

// Beide Tabellen teilen sich einen Zoom; ändert er sich in der einen, folgt die andere.
let aktuell: number | null = null;
const beobachter = new Set<() => void>();

export function zoomJetzt(): number {
  if (aktuell == null) {
    try {
      aktuell = leseZoom(ladeEintrag(SPEICHER_NAME));
    } catch {
      aktuell = 1;
    }
  }
  return aktuell;
}

export function setzeZoom(zoom: number): void {
  if (zoom === zoomJetzt()) return;
  aktuell = zoom;
  try {
    speichereEintrag(SPEICHER_NAME, String(zoom));
  } catch {
    // ohne Speicherzugriff gilt der Zoom nur bis zum Neuladen
  }
  for (const f of beobachter) f();
}

export function beobachteZoom(f: () => void): () => void {
  beobachter.add(f);
  return () => beobachter.delete(f);
}

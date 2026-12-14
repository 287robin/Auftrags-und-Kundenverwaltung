// Farbschema der Oberfläche. Die Farben selbst stehen in styles.css unter
// [data-theme='hell'], [data-theme='dunkel'], [data-theme='glas'],
// [data-theme='buero'] und [data-theme='buero-dunkel'].

export type Theme = 'hell' | 'dunkel' | 'glas' | 'buero' | 'buero-dunkel';

export const THEMES: { wert: Theme; titel: string; beschreibung: string }[] = [
  { wert: 'hell', titel: 'Orange · Weiß', beschreibung: 'Helles Glas, angenehm bei Tageslicht' },
  { wert: 'dunkel', titel: 'Orange · Schwarz', beschreibung: 'Dunkles Glas, schont abends die Augen' },
  { wert: 'glas', titel: 'Mattglas', beschreibung: 'Dunkles Glas in einem Fenster, ruhige Karten' },
  { wert: 'buero', titel: 'Büro · Orange', beschreibung: 'Weiße Karten, orange Seitenleiste' },
  { wert: 'buero-dunkel', titel: 'Büro · Dunkel', beschreibung: 'Dunkle Karten, dunkel-orange Seitenleiste' },
];

const GUELTIG = new Set<string>(THEMES.map((t) => t.wert));

import { speichereEintrag } from './speicher.ts';

/** Derselbe Eintrag wird im Skript in index.html gelesen, bevor React startet. */
const SPEICHER_NAME = 'theme';

export function aktuellesTheme(): Theme {
  const theme = document.documentElement.dataset.theme ?? '';
  return GUELTIG.has(theme) ? (theme as Theme) : 'dunkel';
}

export function setzeTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    speichereEintrag(SPEICHER_NAME, theme);
  } catch {
    // Ohne Speicherzugriff gilt die Auswahl nur bis zum Neuladen.
  }
}

/** Das Schema nach dem gegebenen, für „Farbschema wechseln“; nach dem letzten kommt das erste. */
export function naechstesTheme(theme: Theme): Theme {
  const stelle = THEMES.findIndex((t) => t.wert === theme);
  return THEMES[(stelle + 1) % THEMES.length].wert;
}

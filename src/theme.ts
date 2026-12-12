// Farbschema der Oberfläche. Die Farben selbst stehen in styles.css unter
// [data-theme='hell'] und [data-theme='dunkel'].

export type Theme = 'hell' | 'dunkel';

export const THEMES: { wert: Theme; titel: string; beschreibung: string }[] = [
  { wert: 'hell', titel: 'Orange · Weiß', beschreibung: 'Helles Glas, angenehm bei Tageslicht' },
  { wert: 'dunkel', titel: 'Orange · Schwarz', beschreibung: 'Dunkles Glas, schont abends die Augen' },
];

/** Derselbe Schlüssel wird im Skript in index.html gelesen, bevor React startet. */
const SPEICHER_SCHLUESSEL = 'auftragsverwaltung.theme';

export function aktuellesTheme(): Theme {
  return document.documentElement.dataset.theme === 'hell' ? 'hell' : 'dunkel';
}

export function setzeTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(SPEICHER_SCHLUESSEL, theme);
  } catch {
    // Ohne Speicherzugriff gilt die Auswahl nur bis zum Neuladen.
  }
}

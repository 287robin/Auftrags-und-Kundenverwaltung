// Einstellungen im Browser (localStorage). Alle Einträge tragen denselben
// Vorsatz. Hat eine frühere Version denselben Eintrag unter einem anderen
// Vorsatz gespeichert (etwa "name.theme"), wird er beim ersten Lesen
// übernommen. Unter der Adresse des Programms speichert nur das Programm.

export const VORSATZ = 'auftragsverwaltung.';

/** Eintrag der Form "vorsatz.name" mit genau einem Punkt */
function istFruehererEintrag(schluessel: string, name: string): boolean {
  return schluessel.endsWith(`.${name}`) && schluessel.indexOf('.') === schluessel.length - name.length - 1;
}

/** Liest einen Eintrag. Wirft, wenn der Browser keinen Speicherzugriff erlaubt. */
export function ladeEintrag(name: string): string | null {
  const schluessel = VORSATZ + name;
  const wert = localStorage.getItem(schluessel);
  if (wert != null) return wert;
  for (let i = 0; i < localStorage.length; i++) {
    const frueher = localStorage.key(i);
    if (!frueher || frueher === schluessel || !istFruehererEintrag(frueher, name)) continue;
    const alt = localStorage.getItem(frueher);
    if (alt != null) {
      localStorage.setItem(schluessel, alt);
      return alt;
    }
  }
  return null;
}

/** Schreibt einen Eintrag. Wirft, wenn der Browser keinen Speicherzugriff erlaubt. */
export function speichereEintrag(name: string, wert: string): void {
  localStorage.setItem(VORSATZ + name, wert);
}

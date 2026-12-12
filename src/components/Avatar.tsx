// Farbige Kachel mit den Initialen eines Kunden. Die Farbe ergibt sich aus dem
// Namen, derselbe Kunde sieht also überall gleich aus.

const FARBEN = ['#e26800', '#c2410c', '#a16207', '#0f766e', '#4b5563', '#9a3412', '#b45309', '#7c5a3a'];

export function initialen(name: string): string {
  const woerter = name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (woerter.length === 0) return '?';
  const zeichen = (wort: string, anzahl: number) => [...wort].slice(0, anzahl).join('');
  const text = woerter.length === 1 ? zeichen(woerter[0], 2) : zeichen(woerter[0], 1) + zeichen(woerter[1], 1);
  return text.toLocaleUpperCase('de-AT');
}

function farbe(name: string): string {
  let streuwert = 0;
  for (const zeichen of name) streuwert = (streuwert * 31 + zeichen.codePointAt(0)!) >>> 0;
  return FARBEN[streuwert % FARBEN.length];
}

export function Avatar({ name, gross }: { name: string; gross?: boolean }) {
  return (
    <span className={`avatar${gross ? ' gross' : ''}`} style={{ background: farbe(name) }} aria-hidden="true">
      {initialen(name)}
    </span>
  );
}

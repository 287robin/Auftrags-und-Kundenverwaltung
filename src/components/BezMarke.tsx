// Markierung einer Bezahlstufe in der Farbe, die in den Einstellungen gewählt ist.

import { schriftAuf } from '../../shared/bezahlung.ts';
import type { Bezahlstufe } from '../../shared/bezahlung.ts';

export function BezMarke({ stufe, text }: { stufe: Bezahlstufe | null; text?: string }) {
  // Unbekannte Einträge zeigen den Text selbst und zählen wie in Excel als offen.
  if (!stufe) return <span className="bez">{text}</span>;
  return (
    <span
      className="bez"
      style={{ background: stufe.farbe, color: schriftAuf(stufe.farbe) }}
      title={`${stufe.kuerzel} · ${stufe.titel}${stufe.bezahlt ? ' (zählt als bezahlt)' : ''}`}
    >
      {stufe.kurz}
    </span>
  );
}

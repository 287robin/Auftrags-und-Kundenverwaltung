// Kennzahl-Karte: Icon, Titel, großer Wert und eine Zeile Erläuterung.

import type { ReactNode } from 'react';

export interface Chip {
  text: string;
  ton: 'gut' | 'warn';
}

interface Props {
  icon: ReactNode;
  titel: string;
  wert: string;
  unter?: ReactNode;
  chip?: Chip;
  /** Hebt die wichtigste Kennzahl einer Reihe in der Akzentfarbe hervor. */
  akzent?: boolean;
}

export function Kennzahl({ icon, titel, wert, unter, chip, akzent }: Props) {
  return (
    <div className={`kennzahl${akzent ? ' akzent' : ''}`}>
      <div className="kennzahl-kopf">
        <span className="kennzahl-icon">{icon}</span>
        <span className="kennzahl-titel">{titel}</span>
        {chip && <span className={`chip ${chip.ton}`}>{chip.text}</span>}
      </div>
      <strong className="kennzahl-wert" title={wert}>
        {wert}
      </strong>
      {unter != null && <span className="kennzahl-unter">{unter}</span>}
    </div>
  );
}

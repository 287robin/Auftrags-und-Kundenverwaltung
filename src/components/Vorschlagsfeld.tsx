// Eingabefeld mit Vorschlagsliste darunter, etwa für Kunden und Artikel.
// Bedienbar mit Maus und Tastatur: Pfeiltasten wählen, Enter übernimmt,
// Escape schließt nur die Liste (nicht den Dialog).

import { useState } from 'react';
import type { InputHTMLAttributes, KeyboardEvent } from 'react';

export interface Vorschlag {
  schluessel: string | number;
  text: string;
  /** Kleine Zusatzinfo rechts, z. B. Telefonnummer oder Häufigkeit */
  info?: string;
}

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  id: string;
  value: string;
  onChange: (text: string) => void;
  vorschlaege: Vorschlag[];
  /** Vorschlag, der dem Eingabetext entspricht (wird markiert) */
  passend?: string | number;
}

export function Vorschlagsfeld({ id, value, onChange, vorschlaege, passend, ...rest }: Props) {
  const [offen, setOffen] = useState(false);
  const [aktiv, setAktiv] = useState(-1);
  const listeId = `${id}-vorschlaege`;
  const sichtbar = offen && vorschlaege.length > 0;

  function waehle(v: Vorschlag) {
    onChange(v.text);
    setOffen(false);
    setAktiv(-1);
  }

  function taste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = vorschlaege.length;
      if (!n) return;
      e.preventDefault();
      setOffen(true);
      const runter = e.key === 'ArrowDown';
      setAktiv((i) => (runter ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
      return;
    }
    if (e.key === 'Enter' && sichtbar && aktiv >= 0 && aktiv < vorschlaege.length) {
      e.preventDefault();
      waehle(vorschlaege[aktiv]);
      return;
    }
    if (e.key === 'Escape' && sichtbar) {
      // Verhindert, dass der Dialog mit derselben Taste geschlossen wird.
      e.preventDefault();
      e.stopPropagation();
      setOffen(false);
      setAktiv(-1);
    }
  }

  return (
    <div className="vorschlagsanker">
      <input
        {...rest}
        id={id}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOffen(true);
          setAktiv(-1);
        }}
        onFocus={() => setOffen(true)}
        onBlur={() => {
          setOffen(false);
          setAktiv(-1);
        }}
        onKeyDown={taste}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={sichtbar}
        aria-controls={listeId}
        aria-activedescendant={sichtbar && aktiv >= 0 ? `${listeId}-${aktiv}` : undefined}
      />
      {sichtbar && (
        <ul className="vorschlaege" id={listeId} role="listbox">
          {vorschlaege.map((v, i) => (
            <li
              key={v.schluessel}
              id={`${listeId}-${i}`}
              role="option"
              aria-selected={i === aktiv || v.schluessel === passend}
              className={i === aktiv ? 'aktiv' : undefined}
            >
              {/* onMouseDown statt onClick, damit die Auswahl vor dem Blur des Eingabefelds greift. */}
              <button
                type="button"
                tabIndex={-1}
                onMouseDown={(e) => {
                  e.preventDefault();
                  waehle(v);
                }}
              >
                <span>{v.text}</span>
                {v.info && <small>{v.info}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

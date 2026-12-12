// Kontextmenü einer Spaltenüberschrift (Rechtsklick): umbenennen, sortieren,
// aus- und wieder einblenden.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ComponentProps, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Sortierung } from '../filter.ts';
import { STANDARD_SORTIERUNG, istStandardSortierung } from '../filter.ts';
import { MAX_SPALTENNAME } from '../spaltenAnsicht.ts';
import type { Spalte } from '../spalten.ts';
import { IconHoch, IconRunter, IconStift } from './Icons.tsx';

/** Was das Menü in einer Tabelle ändern kann */
export interface SpaltenAktionen {
  /** Ausgeblendete Spalten dieser Tabelle, zum Wiedereinblenden */
  ausgeblendet: Spalte[];
  /** null stellt den ursprünglichen Namen wieder her */
  onUmbenennen: (spalteId: string, name: string | null) => void;
  onSichtbar: (spalteIds: string[], sichtbar: boolean) => void;
}

interface Props {
  spalte: Spalte;
  /** Mausposition beim Rechtsklick */
  x: number;
  y: number;
  aktionen: SpaltenAktionen;
  /** Ausblenden geht nicht für die Kundenspalte und nicht für die letzte sichtbare Spalte. */
  kannAusblenden: boolean;
  sortierung?: Sortierung;
  onSortierung?: (s: Sortierung) => void;
  onSchliessen: () => void;
}

function Eintrag({ icon, children, ...rest }: { icon?: ReactNode } & ComponentProps<'button'>) {
  return (
    <button type="button" role="menuitem" tabIndex={-1} {...rest}>
      <span className="menuesymbol">{icon}</span>
      <span>{children}</span>
    </button>
  );
}

export function SpaltenMenue({
  spalte,
  x,
  y,
  aktionen,
  kannAusblenden,
  sortierung,
  onSortierung,
  onSchliessen,
}: Props) {
  const menue = useRef<HTMLDivElement>(null);
  const [ort, setOrt] = useState({ x, y });
  const [umbenennen, setUmbenennen] = useState(false);
  const [name, setName] = useState(spalte.titel);

  // Im Fenster halten, auch wenn rechts oder unten wenig Platz ist.
  useLayoutEffect(() => {
    const el = menue.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    setOrt({
      x: Math.max(8, Math.min(x, window.innerWidth - width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - height - 8)),
    });
  }, [x, y, umbenennen]);

  useEffect(() => {
    if (!umbenennen) menue.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
  }, [umbenennen]);

  // Klick daneben, Scrollen oder Fensterwechsel schließt das Menü.
  useEffect(() => {
    const daneben = (e: Event) => {
      if (!menue.current?.contains(e.target as Node)) onSchliessen();
    };
    document.addEventListener('pointerdown', daneben, true);
    document.addEventListener('scroll', daneben, true);
    window.addEventListener('resize', onSchliessen);
    window.addEventListener('blur', onSchliessen);
    return () => {
      document.removeEventListener('pointerdown', daneben, true);
      document.removeEventListener('scroll', daneben, true);
      window.removeEventListener('resize', onSchliessen);
      window.removeEventListener('blur', onSchliessen);
    };
  }, [onSchliessen]);

  function taste(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      onSchliessen();
      return;
    }
    if (umbenennen || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const eintraege = [...(menue.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const jetzt = eintraege.indexOf(document.activeElement as HTMLElement);
    const ziel =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? eintraege.length - 1
          : (jetzt + (e.key === 'ArrowDown' ? 1 : -1) + eintraege.length) % eintraege.length;
    eintraege[ziel]?.focus();
  }

  const tue = (aktion: () => void) => () => {
    aktion();
    onSchliessen();
  };
  const sortiert = sortierung?.spalte === spalte.id;

  return createPortal(
    <div
      ref={menue}
      className="kontextmenue"
      role="menu"
      aria-label={`Spalte „${spalte.titel}“`}
      style={{ left: ort.x, top: ort.y }}
      onKeyDown={taste}
      onContextMenu={(e) => e.preventDefault()}
    >
      {umbenennen ? (
        <form
          className="menueformular"
          onSubmit={(e) => {
            e.preventDefault();
            aktionen.onUmbenennen(spalte.id, name);
            onSchliessen();
          }}
        >
          <label>
            <span>Neuer Name für „{spalte.titel}“</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={MAX_SPALTENNAME}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              placeholder={spalte.urTitel ?? spalte.titel}
            />
          </label>
          <div className="knopfgruppe">
            <button type="button" className="knopf klein" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="submit" className="knopf primaer klein">
              Übernehmen
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="menuekopf">{spalte.titel}</div>
          <Eintrag icon={<IconStift />} onClick={() => setUmbenennen(true)}>
            Umbenennen …
          </Eintrag>
          {spalte.urTitel && (
            <Eintrag onClick={tue(() => aktionen.onUmbenennen(spalte.id, null))}>
              Ursprünglicher Name „{spalte.urTitel}“
            </Eintrag>
          )}
          {onSortierung && (
            <>
              <div role="separator" />
              <Eintrag
                icon={<IconHoch />}
                disabled={sortiert && !sortierung.absteigend}
                onClick={tue(() => onSortierung({ spalte: spalte.id, absteigend: false }))}
              >
                Aufsteigend sortieren
              </Eintrag>
              <Eintrag
                icon={<IconRunter />}
                disabled={sortiert && sortierung.absteigend}
                onClick={tue(() => onSortierung({ spalte: spalte.id, absteigend: true }))}
              >
                Absteigend sortieren
              </Eintrag>
              {sortierung && !istStandardSortierung(sortierung) && (
                <Eintrag onClick={tue(() => onSortierung(STANDARD_SORTIERUNG))}>Wie in Excel: neueste unten</Eintrag>
              )}
            </>
          )}
          <div role="separator" />
          <Eintrag
            disabled={!kannAusblenden}
            title={kannAusblenden ? undefined : 'Diese Spalte wird zum Eintragen gebraucht und bleibt sichtbar.'}
            onClick={tue(() => aktionen.onSichtbar([spalte.id], false))}
          >
            Spalte ausblenden
          </Eintrag>
          {aktionen.ausgeblendet.length > 0 && (
            <>
              <div role="separator" />
              <div className="menuekopf">Ausgeblendet</div>
              {aktionen.ausgeblendet.map((s) => (
                <Eintrag key={s.id} onClick={tue(() => aktionen.onSichtbar([s.id], true))}>
                  „{s.titel}“ einblenden
                </Eintrag>
              ))}
              {aktionen.ausgeblendet.length > 1 && (
                <Eintrag onClick={tue(() => aktionen.onSichtbar(aktionen.ausgeblendet.map((s) => s.id), true))}>
                  Alle einblenden
                </Eintrag>
              )}
            </>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}

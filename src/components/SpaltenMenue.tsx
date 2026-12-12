// Kontextmenü einer Spaltenüberschrift (Rechtsklick): umbenennen, sortieren,
// entfernen und wieder einblenden, ursprüngliche Reihenfolge.

import { useState } from 'react';
import type { Sortierung } from '../filter.ts';
import { STANDARD_SORTIERUNG, istStandardSortierung } from '../filter.ts';
import { MAX_SPALTENNAME } from '../spaltenAnsicht.ts';
import type { Spalte } from '../spalten.ts';
import { IconHoch, IconMuell, IconRunter, IconStift } from './Icons.tsx';
import { Eintrag, Kontextmenue } from './Kontextmenue.tsx';

/** Was das Menü in einer Tabelle ändern kann */
export interface SpaltenAktionen {
  /** Ausgeblendete Spalten dieser Tabelle, zum Wiedereinblenden */
  ausgeblendet: Spalte[];
  /** null stellt den ursprünglichen Namen wieder her */
  onUmbenennen: (spalteId: string, name: string | null) => void;
  onSichtbar: (spalteIds: string[], sichtbar: boolean) => void;
  /** Spalte vor eine andere schieben; null heißt ans Ende. */
  onVerschieben: (spalteId: string, vor: string | null) => void;
  /** Nur bei eigener Reihenfolge: zurück zur ursprünglichen */
  onReihenfolgeZuruecksetzen?: () => void;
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
  const [umbenennen, setUmbenennen] = useState(false);
  const [name, setName] = useState(spalte.titel);

  const tue = (aktion: () => void) => () => {
    aktion();
    onSchliessen();
  };
  const sortiert = sortierung?.spalte === spalte.id;

  return (
    <Kontextmenue x={x} y={y} titel={`Spalte „${spalte.titel}“`} onSchliessen={onSchliessen}>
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
            className="gefahr"
            icon={<IconMuell />}
            disabled={!kannAusblenden}
            title={
              kannAusblenden
                ? 'Die Spalte verschwindet aus dieser Tabelle. Die Werte bleiben in den Aufträgen gespeichert; hier im Menü lässt sie sich wieder anzeigen.'
                : 'Diese Spalte wird zum Eintragen gebraucht und bleibt sichtbar.'
            }
            onClick={tue(() => aktionen.onSichtbar([spalte.id], false))}
          >
            Spalte entfernen
          </Eintrag>
          {aktionen.onReihenfolgeZuruecksetzen && (
            <Eintrag onClick={tue(aktionen.onReihenfolgeZuruecksetzen)}>Ursprüngliche Reihenfolge</Eintrag>
          )}
          {aktionen.ausgeblendet.length > 0 && (
            <>
              <div role="separator" />
              <div className="menuekopf">Entfernte Spalten</div>
              {aktionen.ausgeblendet.map((s) => (
                <Eintrag key={s.id} onClick={tue(() => aktionen.onSichtbar([s.id], true))}>
                  „{s.titel}“ wieder anzeigen
                </Eintrag>
              ))}
              {aktionen.ausgeblendet.length > 1 && (
                <Eintrag onClick={tue(() => aktionen.onSichtbar(aktionen.ausgeblendet.map((s) => s.id), true))}>
                  Alle wieder anzeigen
                </Eintrag>
              )}
            </>
          )}
        </>
      )}
    </Kontextmenue>
  );
}

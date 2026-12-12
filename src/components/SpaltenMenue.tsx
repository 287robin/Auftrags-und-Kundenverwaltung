// Kontextmenü einer Spaltenüberschrift (Rechtsklick): umbenennen, sortieren,
// entfernen und wieder einblenden, ursprüngliche Reihenfolge.

import { useState } from 'react';
import type { ReactNode } from 'react';
import { EIGENE_SPALTEN_ARTEN, MAX_EIGENER_TITEL } from '../../shared/eigeneSpalten.ts';
import type { EigeneSpaltenArt } from '../../shared/eigeneSpalten.ts';
import type { Sortierung } from '../filter.ts';
import { STANDARD_SORTIERUNG, istStandardSortierung } from '../filter.ts';
import { MAX_SPALTENNAME, standardAusrichtung } from '../spaltenAnsicht.ts';
import type { Ausrichtung, Tabellenbereich } from '../spaltenAnsicht.ts';
import { ganzzahl } from '../format.ts';
import type { Spalte } from '../spalten.ts';
import {
  IconHoch,
  IconLinksbuendig,
  IconMuell,
  IconPlus,
  IconRechtsbuendig,
  IconRunter,
  IconStift,
  IconZentriert,
} from './Icons.tsx';
import { Eintrag, Kontextmenue } from './Kontextmenue.tsx';

/** Was das Menü in einer Tabelle ändern kann */
export interface SpaltenAktionen {
  /** Ausgeblendete Spalten dieser Tabelle, zum Wiedereinblenden */
  ausgeblendet: Spalte[];
  /** null stellt den ursprünglichen Namen wieder her */
  onUmbenennen: (spalteId: string, name: string | null) => void | Promise<void>;
  onSichtbar: (spalteIds: string[], sichtbar: boolean) => void;
  /** Spalte vor eine andere schieben; null heißt ans Ende. */
  onVerschieben: (spalteId: string, vor: string | null) => void;
  /** Nur bei eigener Reihenfolge: zurück zur ursprünglichen */
  onReihenfolgeZuruecksetzen?: () => void;
  /** Neue Breite in Pixeln; null stellt die ursprüngliche wieder her. */
  onBreite: (spalteId: string, breite: number | null) => void;
  /** null stellt die übliche Ausrichtung wieder her. */
  onAusrichtung: (spalteId: string, ausrichtung: Ausrichtung | null) => void;
  /** Neue eigene Spalte rechts neben dieser anlegen; wirft mit Meldung, wenn es nicht geht. */
  onNeueSpalte?: (nachId: string, titel: string, art: EigeneSpaltenArt) => Promise<void>;
  /** Eigene Spalte samt allem, was darin steht, löschen */
  onSpalteLoeschen?: (spalteId: string) => Promise<void>;
  /** Wie viele Aufträge in einer eigenen Spalte etwas eingetragen haben */
  eintraegeIn?: (spalteId: string) => number;
}

/** Eigene Spalten anlegen, umbenennen und löschen. Sie gelten für alle Tabellen. */
export interface EigeneSpaltenVerwaltung {
  /** spalten: alle Spalten der Tabelle, in der angelegt wird; dort kommt die neue rechts neben nachId. */
  anlegen: (
    titel: string,
    art: EigeneSpaltenArt,
    bereich: Tabellenbereich,
    spalten: readonly Spalte[],
    nachId: string,
  ) => Promise<void>;
  umbenennen: (id: string, titel: string) => Promise<void>;
  loeschen: (id: string) => Promise<void>;
}

const AUSRICHTUNG_AUSWAHL: { wert: Ausrichtung; titel: string; icon: ReactNode }[] = [
  { wert: 'links', titel: 'Links', icon: <IconLinksbuendig /> },
  { wert: 'mitte', titel: 'Mitte', icon: <IconZentriert /> },
  { wert: 'rechts', titel: 'Rechts', icon: <IconRechtsbuendig /> },
];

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
  const [modus, setModus] = useState<'menue' | 'umbenennen' | 'neu' | 'loeschen'>('menue');
  const [name, setName] = useState(spalte.titel);
  const [neuName, setNeuName] = useState('');
  const [neuArt, setNeuArt] = useState<EigeneSpaltenArt>('text');
  const [fehler, setFehler] = useState('');
  const [laeuft, setLaeuft] = useState(false);

  /** Wartet auf den Server; schließt bei Erfolg, zeigt sonst die Meldung im Menü. */
  async function warteAuf(aktion: () => Promise<void>) {
    setLaeuft(true);
    setFehler('');
    try {
      await aktion();
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Das hat nicht geklappt.');
      setLaeuft(false);
    }
  }

  const eintraege = spalte.eigen ? (aktionen.eintraegeIn?.(spalte.id) ?? 0) : 0;
  const fehlerzeile = fehler && (
    <p className="menuefehler" role="alert">
      {fehler}
    </p>
  );

  const tue = (aktion: () => void) => () => {
    aktion();
    onSchliessen();
  };
  const sortiert = sortierung?.spalte === spalte.id;

  return (
    <Kontextmenue x={x} y={y} titel={`Spalte „${spalte.titel}“`} onSchliessen={onSchliessen}>
      {modus === 'neu' && aktionen.onNeueSpalte ? (
        <form
          className="menueformular"
          onSubmit={(e) => {
            e.preventDefault();
            void warteAuf(() => aktionen.onNeueSpalte!(spalte.id, neuName, neuArt));
          }}
        >
          <label>
            <span>Neue Spalte rechts neben „{spalte.titel}“</span>
            <input
              value={neuName}
              onChange={(e) => setNeuName(e.target.value)}
              maxLength={MAX_EIGENER_TITEL}
              autoFocus
              placeholder="Name, z. B. Lieferdatum"
            />
          </label>
          <fieldset className="artwahl">
            <legend>Inhalt</legend>
            {EIGENE_SPALTEN_ARTEN.map((a) => (
              <label key={a.wert}>
                <input
                  type="radio"
                  name="spaltenart"
                  value={a.wert}
                  checked={neuArt === a.wert}
                  onChange={() => setNeuArt(a.wert)}
                />
                {a.titel}
              </label>
            ))}
          </fieldset>
          {fehlerzeile}
          <div className="knopfgruppe">
            <button type="button" className="knopf klein" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="submit" className="knopf primaer klein" disabled={laeuft || !neuName.trim()}>
              Spalte anlegen
            </button>
          </div>
        </form>
      ) : modus === 'loeschen' && aktionen.onSpalteLoeschen ? (
        <div className="menueformular">
          <p className="menuefrage">„{spalte.titel}“ endgültig löschen?</p>
          <p className="menuetext">
            {eintraege > 0
              ? `${ganzzahl(eintraege)} ${eintraege === 1 ? 'Auftrag hat' : 'Aufträge haben'} hier etwas eingetragen. Diese Einträge gehen verloren; vorher wird eine Sicherung im Datenordner angelegt.`
              : 'In dieser Spalte ist noch nichts eingetragen.'}
          </p>
          {fehlerzeile}
          <div className="knopfgruppe">
            <button type="button" className="knopf klein" onClick={onSchliessen} autoFocus>
              Abbrechen
            </button>
            <button
              type="button"
              className="knopf gefahr klein"
              disabled={laeuft}
              onClick={() => void warteAuf(() => aktionen.onSpalteLoeschen!(spalte.id))}
            >
              Spalte löschen
            </button>
          </div>
        </div>
      ) : modus === 'umbenennen' ? (
        <form
          className="menueformular"
          onSubmit={(e) => {
            e.preventDefault();
            void warteAuf(async () => {
              await aktionen.onUmbenennen(spalte.id, name);
            });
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
          {fehlerzeile}
          <div className="knopfgruppe">
            <button type="button" className="knopf klein" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="submit" className="knopf primaer klein" disabled={laeuft}>
              Übernehmen
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="menuekopf">{spalte.titel}</div>
          <Eintrag icon={<IconStift />} onClick={() => setModus('umbenennen')}>
            Umbenennen …
          </Eintrag>
          {spalte.urTitel && (
            <Eintrag onClick={tue(() => aktionen.onUmbenennen(spalte.id, null))}>
              Ursprünglicher Name „{spalte.urTitel}“
            </Eintrag>
          )}
          {aktionen.onNeueSpalte && (
            <Eintrag icon={<IconPlus />} onClick={() => setModus('neu')}>
              Neue Spalte rechts einfügen …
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
          <div className="menuekopf">Inhalt ausrichten</div>
          {AUSRICHTUNG_AUSWAHL.map((r) => (
            <Eintrag
              key={r.wert}
              icon={r.icon}
              gewaehlt={(spalte.ausrichtung ?? standardAusrichtung(spalte)) === r.wert}
              onClick={tue(() =>
                aktionen.onAusrichtung(spalte.id, r.wert === standardAusrichtung(spalte) ? null : r.wert),
              )}
            >
              {r.titel}
            </Eintrag>
          ))}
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
          {spalte.eigen && aktionen.onSpalteLoeschen && (
            <Eintrag
              className="gefahr"
              title="Löscht die selbst angelegte Spalte in allen Tabellen, samt allem, was darin eingetragen ist."
              onClick={() => setModus('loeschen')}
            >
              Spalte samt Inhalt löschen …
            </Eintrag>
          )}
          {spalte.urBreite != null && (
            <Eintrag onClick={tue(() => aktionen.onBreite(spalte.id, null))}>Ursprüngliche Breite</Eintrag>
          )}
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

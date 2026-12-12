// Hauptansicht: alle Aufträge mit Suche, Filtern, Sortierung und Summen.

import { useDeferredValue, useMemo, useState } from 'react';
import type { Auftrag, AuftragEingabe } from '../../shared/types.ts';
import {
  LEERER_FILTER,
  STANDARD_SORTIERUNG,
  bestellWerte,
  filtere,
  istFilterAktiv,
  offenAufteilung,
  sortiere,
  summiere,
} from '../filter.ts';
import type { BezFilter, Filter, Sortierung } from '../filter.ts';
import { anzahl, ganzzahl, geld, prozent } from '../format.ts';
import { KENNZAHLEN } from '../kennzahlen.ts';
import type { KennzahlId } from '../kennzahlen.ts';
import { mitName, mitReihenfolge, mitSichtbarkeit, mitVerschiebung, wendeAn } from '../spaltenAnsicht.ts';
import type { SpaltenAnsicht } from '../spaltenAnsicht.ts';
import { SPALTEN } from '../spalten.ts';
import type { Vorschlaege, Zeile } from '../spalten.ts';
import { IconEuro, IconPaket, IconSchliessen, IconStapel, IconSuche, IconTrend, IconUhr } from './Icons.tsx';
import { Kennzahl } from './Kennzahl.tsx';
import { Tabelle } from './Tabelle.tsx';
import type { FreieZeilen } from './Tabelle.tsx';

interface Props {
  zeilen: Zeile[];
  /** In den Einstellungen ausgeblendete Kennzahl-Karten */
  ausgeblendet: readonly string[];
  onOeffnen: (a: Auftrag) => void;
  onKunde: (kundeId: number) => void;
  onAendern: (a: Auftrag, aenderung: Partial<AuftragEingabe>) => Promise<void>;
  onLoeschen: (auftraege: Auftrag[]) => void;
  /** Freie Zeilen unter der Tabelle für neue Aufträge */
  freieZeilen: FreieZeilen;
  /** Vorschläge beim Eintippen in der Tabelle, wie im Auftragsdialog */
  vorschlaege: Vorschlaege;
  /** Eigene Spaltennamen und ausgeblendete Spalten */
  spaltenAnsicht: SpaltenAnsicht;
  onSpaltenAnsicht: (a: SpaltenAnsicht) => void;
}

const BEZ_AUSWAHL: { wert: BezFilter; titel: string }[] = [
  { wert: 'alle', titel: 'Alle' },
  { wert: 'offen', titel: 'Offen' },
  { wert: 'bezahlt', titel: 'Bezahlt' },
];

export function AuftraegeAnsicht({
  zeilen,
  ausgeblendet,
  onOeffnen,
  onKunde,
  onAendern,
  onLoeschen,
  freieZeilen,
  vorschlaege,
  spaltenAnsicht,
  onSpaltenAnsicht,
}: Props) {
  const [filter, setFilter] = useState<Filter>(LEERER_FILTER);
  const [sortierung, setSortierung] = useState<Sortierung>(STANDARD_SORTIERUNG);
  // Beim Tippen bleibt das Eingabefeld flüssig, die Tabelle zieht kurz danach nach.
  const verzoegert = useDeferredValue(filter);

  const jahre = useMemo(() => {
    const menge = new Set<string>();
    for (const z of zeilen) if (z.a.datum) menge.add(z.a.datum.slice(0, 4));
    return [...menge].sort().reverse();
  }, [zeilen]);
  // Einmalige Einträge (oft Notizen) würden die Auswahl überladen; sie bleiben über die Filterzeile erreichbar.
  const bestellungen = useMemo(() => bestellWerte(zeilen).filter((b) => b.anzahl >= 3), [zeilen]);

  const sichtbar = useMemo(
    () => sortiere(filtere(zeilen, SPALTEN, verzoegert), SPALTEN, sortierung),
    [zeilen, verzoegert, sortierung],
  );
  const summen = useMemo(() => summiere(sichtbar), [sichtbar]);
  const spalten = useMemo(() => wendeAn(SPALTEN, spaltenAnsicht, 'auftraege'), [spaltenAnsicht]);

  function schalteSpalten(ids: string[], zeigen: boolean) {
    let neu = spaltenAnsicht;
    for (const id of ids) neu = mitSichtbarkeit(neu, 'auftraege', id, zeigen);
    if (!zeigen) {
      // Filter und Sortierung einer ausgeblendeten Spalte würden unsichtbar weiterwirken.
      setFilter((f) => ({ ...f, spalten: Object.fromEntries(Object.entries(f.spalten).filter(([id]) => !ids.includes(id))) }));
      if (ids.includes(sortierung.spalte)) setSortierung(STANDARD_SORTIERUNG);
    }
    onSpaltenAnsicht(neu);
  }

  const setze = (teil: Partial<Filter>) => setFilter((f) => ({ ...f, ...teil }));
  const gewaehltesJahr =
    filter.von.endsWith('-01-01') && filter.bis === `${filter.von.slice(0, 4)}-12-31` ? filter.von.slice(0, 4) : '';
  const aktiv = istFilterAktiv(filter);
  const zeige = (id: KennzahlId<'auftraege'>) => !ausgeblendet.includes(id);

  return (
    <section className="ansicht">
      {KENNZAHLEN.auftraege.some((k) => zeige(k.id)) && (
        <div className="kennzahlen" aria-label="Summen der angezeigten Aufträge">
          {zeige('anzahl') && (
            <Kennzahl
              icon={<IconStapel />}
              titel="Aufträge"
              wert={ganzzahl(summen.anzahl)}
              unter={`${aktiv ? `von ${ganzzahl(zeilen.length)} · ` : ''}${anzahl(summen.stk)} Stück`}
            />
          )}
          {zeige('vk') && (
            <Kennzahl
              akzent
              icon={<IconEuro />}
              titel="VK gesamt inkl."
              wert={geld(summen.vkGesamt)}
              unter={`netto ${geld(summen.vkGesamtNetto)}`}
            />
          )}
          {zeige('ek') && (
            <Kennzahl icon={<IconPaket />} titel="EK gesamt" wert={geld(summen.ekGesamt)} unter="Einkauf netto" />
          )}
          {zeige('db') && (
            <Kennzahl
              icon={<IconTrend />}
              titel="DB"
              wert={geld(summen.db)}
              unter="Deckungsbeitrag"
              chip={summen.vkGesamtNetto > 0 ? { text: prozent(summen.db / summen.vkGesamtNetto), ton: 'gut' } : undefined}
            />
          )}
          {zeige('offen') && (
            <Kennzahl
              icon={<IconUhr />}
              titel="Offen"
              wert={geld(summen.offen)}
              unter={<span title={offenAufteilung(summen)}>{ganzzahl(summen.offenAnzahl)} nicht bezahlt</span>}
              chip={summen.offenAnzahl > 0 ? { text: 'offen', ton: 'warn' } : { text: 'alles bezahlt', ton: 'gut' }}
            />
          )}
        </div>
      )}

      <div className="filterleiste">
        <label className="suchfeld">
          <IconSuche />
          <input
            type="search"
            value={filter.suche}
            onChange={(e) => setze({ suche: e.target.value })}
            placeholder="Suchen: Kunde, Artikel, Telefon …"
            aria-label="Aufträge durchsuchen"
            spellCheck={false}
          />
        </label>

        <label className="feld-inline">
          <span>Jahr</span>
          <select
            value={gewaehltesJahr}
            onChange={(e) =>
              setze(e.target.value ? { von: `${e.target.value}-01-01`, bis: `${e.target.value}-12-31` } : { von: '', bis: '' })
            }
          >
            <option value="">Alle</option>
            {jahre.map((j) => (
              <option key={j}>{j}</option>
            ))}
          </select>
        </label>

        <label className="feld-inline">
          <span>von</span>
          <input type="date" value={filter.von} max={filter.bis || undefined} onChange={(e) => setze({ von: e.target.value })} />
        </label>
        <label className="feld-inline">
          <span>bis</span>
          <input type="date" value={filter.bis} min={filter.von || undefined} onChange={(e) => setze({ bis: e.target.value })} />
        </label>

        <div className="umschalter" role="group" aria-label="Nach Bezahlung filtern">
          {BEZ_AUSWAHL.map((b) => (
            <button
              key={b.wert}
              type="button"
              className={filter.bez === b.wert ? 'aktiv' : ''}
              aria-pressed={filter.bez === b.wert}
              onClick={() => setze({ bez: b.wert })}
            >
              {b.titel}
            </button>
          ))}
        </div>

        <label className="feld-inline">
          <span>Bestellung</span>
          <select value={filter.bestellung} onChange={(e) => setze({ bestellung: e.target.value })}>
            <option value="">Alle</option>
            {bestellungen.map((b) => (
              <option key={b.wert} value={b.wert}>
                {b.wert} ({b.anzahl})
              </option>
            ))}
          </select>
        </label>

        {aktiv && (
          <button type="button" className="knopf leise" onClick={() => setFilter(LEERER_FILTER)}>
            <IconSchliessen /> Filter zurücksetzen
          </button>
        )}
      </div>

      <Tabelle
        zeilen={sichtbar}
        spalten={spalten.sichtbar}
        sortierung={sortierung}
        onSortierung={setSortierung}
        spaltenFilter={filter.spalten}
        onSpaltenFilter={(id, eingabe) => setFilter((f) => ({ ...f, spalten: { ...f.spalten, [id]: eingabe } }))}
        onOeffnen={onOeffnen}
        onKunde={onKunde}
        onAendern={onAendern}
        onLoeschen={onLoeschen}
        freieZeilen={freieZeilen}
        vorschlaege={vorschlaege}
        spaltenAktionen={{
          ausgeblendet: spalten.ausgeblendet,
          onUmbenennen: (id, name) => onSpaltenAnsicht(mitName(spaltenAnsicht, id, name)),
          onSichtbar: schalteSpalten,
          onVerschieben: (id, vor) => onSpaltenAnsicht(mitVerschiebung(spaltenAnsicht, 'auftraege', SPALTEN, id, vor)),
          onReihenfolgeZuruecksetzen:
            spaltenAnsicht.reihenfolge.auftraege.length > 0
              ? () => onSpaltenAnsicht(mitReihenfolge(spaltenAnsicht, 'auftraege', null))
              : undefined,
        }}
        leerText={aktiv ? 'Keine Aufträge passen zu diesen Filtern.' : 'Noch keine Aufträge vorhanden.'}
      />

    </section>
  );
}

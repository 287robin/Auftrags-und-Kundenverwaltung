// Hauptansicht: alle Aufträge mit Suche, Filtern, Sortierung und Summen.

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { Bezahlstufe } from '../../shared/bezahlung.ts';
import { istEigeneSpaltenId } from '../../shared/eigeneSpalten.ts';
import type { EigeneSpalte } from '../../shared/eigeneSpalten.ts';
import type { Auftrag, AuftragEingabe } from '../../shared/types.ts';
import {
  LEERER_FILTER,
  STANDARD_SORTIERUNG,
  bestellWerte,
  filtere,
  istFilterAktiv,
  leseGemerkteAnsicht,
  offenAufteilung,
  sortiere,
  stufenFilter,
  summiere,
} from '../filter.ts';
import type { BezFilter, Filter, GemerkteAnsicht, Sortierung } from '../filter.ts';
import { anzahl, ganzzahl, geld, prozent } from '../format.ts';
import { KENNZAHLEN } from '../kennzahlen.ts';
import type { KennzahlId } from '../kennzahlen.ts';
import { mitAusrichtung, mitBreite, mitName, mitReihenfolge, mitSichtbarkeit, mitVerschiebung, wendeAn } from '../spaltenAnsicht.ts';
import type { SpaltenAnsicht } from '../spaltenAnsicht.ts';
import { SPALTEN, mitEigenenSpalten } from '../spalten.ts';
import { ladeEintrag, speichereEintrag } from '../speicher.ts';
import type { Vorschlaege, Zeile } from '../spalten.ts';
import { IconEuro, IconPaket, IconSchliessen, IconStapel, IconSuche, IconTrend, IconUhr } from './Icons.tsx';
import { Kennzahl } from './Kennzahl.tsx';
import { Tabelle } from './Tabelle.tsx';
import type { FreieZeilen } from './Tabelle.tsx';
import type { EigeneSpaltenVerwaltung } from './SpaltenMenue.tsx';

interface Props {
  zeilen: Zeile[];
  /** Bezahlstufen aus den Einstellungen, je ein Filterknopf */
  bezahlstufen: Bezahlstufe[];
  /** Selbst angelegte Spalten, hinter denen der Excel-Tabelle */
  eigeneSpalten: EigeneSpalte[];
  eigeneVerwaltung: EigeneSpaltenVerwaltung;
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

const SPEICHER_NAME = 'filter';

/**
 * Filter und Sortierung vom letzten Mal. Filter und Sortierung entfernter
 * Spalten würden unsichtbar weiterwirken und bleiben deshalb weg.
 */
function ladeGemerkteAnsicht(entfernt: readonly string[]): GemerkteAnsicht {
  let gemerkt: GemerkteAnsicht;
  try {
    gemerkt = leseGemerkteAnsicht(ladeEintrag(SPEICHER_NAME));
  } catch {
    gemerkt = leseGemerkteAnsicht(null);
  }
  const { filter, sortierung } = gemerkt;
  return {
    filter: { ...filter, spalten: Object.fromEntries(Object.entries(filter.spalten).filter(([id]) => !entfernt.includes(id))) },
    sortierung: entfernt.includes(sortierung.spalte) ? STANDARD_SORTIERUNG : sortierung,
  };
}

const BEZ_AUSWAHL: { wert: BezFilter; titel: string }[] = [
  { wert: 'alle', titel: 'Alle' },
  { wert: 'offen', titel: 'Offen' },
  { wert: 'bezahlt', titel: 'Bezahlt' },
];

export function AuftraegeAnsicht({
  zeilen,
  bezahlstufen,
  eigeneSpalten,
  eigeneVerwaltung,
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
  // Beim Öffnen gelten Filter und Sortierung vom letzten Mal.
  const [gemerkt] = useState(() => ladeGemerkteAnsicht(spaltenAnsicht.ausgeblendet.auftraege));
  const [filter, setFilter] = useState<Filter>(gemerkt.filter);
  const [sortierung, setSortierung] = useState<Sortierung>(gemerkt.sortierung);
  useEffect(() => {
    try {
      speichereEintrag(SPEICHER_NAME, JSON.stringify({ filter, sortierung }));
    } catch {
      // Ohne Speicherzugriff gelten Filter und Sortierung nur bis zum Schließen.
    }
  }, [filter, sortierung]);
  // Beim Tippen bleibt das Eingabefeld flüssig, die Tabelle zieht kurz danach nach.
  const verzoegert = useDeferredValue(filter);

  const jahre = useMemo(() => {
    const menge = new Set<string>();
    for (const z of zeilen) if (z.a.datum) menge.add(z.a.datum.slice(0, 4));
    return [...menge].sort().reverse();
  }, [zeilen]);
  const jeStufe = useMemo(() => {
    const anzahl = new Map<string, number>();
    for (const z of zeilen) if (z.stufe) anzahl.set(z.stufe.kuerzel, (anzahl.get(z.stufe.kuerzel) ?? 0) + 1);
    return anzahl;
  }, [zeilen]);
  // Wurde die gefilterte Stufe in den Einstellungen umbenannt oder entfernt, gilt wieder "Alle".
  const stufeFehlt =
    filter.bez.startsWith('stufe:') && !bezahlstufen.some((s) => stufenFilter(s.kuerzel) === filter.bez);
  useEffect(() => {
    if (stufeFehlt) setFilter((f) => ({ ...f, bez: 'alle' }));
  }, [stufeFehlt]);
  // Einmalige Einträge (oft Notizen) würden die Auswahl überladen; sie bleiben über die Filterzeile erreichbar.
  const bestellungen = useMemo(() => bestellWerte(zeilen).filter((b) => b.anzahl >= 3), [zeilen]);

  const alleSpalten = useMemo(() => mitEigenenSpalten(SPALTEN, eigeneSpalten), [eigeneSpalten]);
  // Ist eine eigene Spalte gelöscht, wirken ihr Filter und ihre Sortierung nicht unsichtbar weiter.
  const ids = alleSpalten.map((s) => s.id).join(' ');
  useEffect(() => {
    const da = new Set(ids.split(' '));
    setFilter((f) =>
      Object.keys(f.spalten).every((id) => da.has(id))
        ? f
        : { ...f, spalten: Object.fromEntries(Object.entries(f.spalten).filter(([id]) => da.has(id))) },
    );
    setSortierung((s) => (s.spalte === 'position' || da.has(s.spalte) ? s : STANDARD_SORTIERUNG));
  }, [ids]);
  const sichtbar = useMemo(
    () => sortiere(filtere(zeilen, alleSpalten, verzoegert), alleSpalten, sortierung),
    [zeilen, alleSpalten, verzoegert, sortierung],
  );
  const summen = useMemo(() => summiere(sichtbar), [sichtbar]);
  const spalten = useMemo(() => wendeAn(alleSpalten, spaltenAnsicht, 'auftraege'), [alleSpalten, spaltenAnsicht]);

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
          {bezahlstufen.length > 0 && <span className="umschalter-trenner" aria-hidden="true" />}
          {bezahlstufen.map((s) => {
            const wert = stufenFilter(s.kuerzel);
            const gewaehlt = filter.bez === wert;
            const n = jeStufe.get(s.kuerzel) ?? 0;
            return (
              <button
                key={s.kuerzel}
                type="button"
                className={`stufenknopf${gewaehlt ? ' aktiv' : ''}`}
                aria-pressed={gewaehlt}
                title={`${s.titel} (${s.kuerzel}) · ${ganzzahl(n)} ${n === 1 ? 'Auftrag' : 'Aufträge'}${
                  gewaehlt ? '\nNochmal klicken: alle zeigen' : ''
                }`}
                // Ein zweiter Klick auf die gewählte Stufe zeigt wieder alle Aufträge.
                onClick={() => setze({ bez: gewaehlt ? 'alle' : wert })}
              >
                <span className="stufenpunkt" style={{ background: s.farbe }} />
                {s.kurz}
              </button>
            );
          })}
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
          onUmbenennen: (id, name) =>
            istEigeneSpaltenId(id)
              ? eigeneVerwaltung.umbenennen(id, name ?? '')
              : onSpaltenAnsicht(mitName(spaltenAnsicht, id, name)),
          onSichtbar: schalteSpalten,
          onVerschieben: (id, vor) =>
            onSpaltenAnsicht(mitVerschiebung(spaltenAnsicht, 'auftraege', alleSpalten, id, vor)),
          onNeueSpalte: (nachId, titel, art) => eigeneVerwaltung.anlegen(titel, art, 'auftraege', alleSpalten, nachId),
          onSpalteLoeschen: eigeneVerwaltung.loeschen,
          eintraegeIn: (id) => zeilen.filter((z) => z.a.eigene[id] !== undefined).length,
          onBreite: (id, breite) => onSpaltenAnsicht(mitBreite(spaltenAnsicht, 'auftraege', id, breite)),
          onAusrichtung: (id, ausrichtung) => onSpaltenAnsicht(mitAusrichtung(spaltenAnsicht, id, ausrichtung)),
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

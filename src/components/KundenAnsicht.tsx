// Kundenliste mit Suche; rechts die Details und alle Aufträge des gewählten Kunden.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Bezahlstufe } from '../../shared/bezahlung.ts';
import { istEigeneSpaltenId } from '../../shared/eigeneSpalten.ts';
import type { EigeneSpalte } from '../../shared/eigeneSpalten.ts';
import type { Auftrag, AuftragEingabe, Kunde } from '../../shared/types.ts';
import { offenAufteilung, sortiere, summiere, STANDARD_SORTIERUNG } from '../filter.ts';
import type { Summen } from '../filter.ts';
import { datumDe, ganzzahl, geld, prozent } from '../format.ts';
import { KENNZAHLEN } from '../kennzahlen.ts';
import type { KennzahlId } from '../kennzahlen.ts';
import { mitAusrichtung, mitBreite, mitName, mitReihenfolge, mitSichtbarkeit, mitVerschiebung, wendeAn } from '../spaltenAnsicht.ts';
import type { SpaltenAnsicht } from '../spaltenAnsicht.ts';
import { KUNDEN_SPALTEN, mitEigenenSpalten } from '../spalten.ts';
import type { Vorschlaege, Zeile } from '../spalten.ts';
import { Avatar } from './Avatar.tsx';
import {
  IconEuro,
  IconKalender,
  IconPlus,
  IconStapel,
  IconStift,
  IconSuche,
  IconTelefon,
  IconTrend,
  IconUhr,
} from './Icons.tsx';
import { Kennzahl } from './Kennzahl.tsx';
import { Tabelle } from './Tabelle.tsx';
import type { EigeneSpaltenVerwaltung } from './SpaltenMenue.tsx';

interface Props {
  kunden: Kunde[];
  zeilen: Zeile[];
  gewaehlt: number | null;
  /** In den Einstellungen ausgeblendete Kennzahl-Karten */
  ausgeblendet: readonly string[];
  onWaehlen: (kundeId: number) => void;
  onNeueBestellung: (kundeId: number) => void;
  onKundeBearbeiten: (k: Kunde) => void;
  onOeffnen: (a: Auftrag) => void;
  onAendern: (a: Auftrag, aenderung: Partial<AuftragEingabe>) => Promise<void>;
  onLoeschen: (auftraege: Auftrag[]) => void;
  bezahlstufen: Bezahlstufe[];
  /** Selbst angelegte Spalten, hinter den übrigen */
  eigeneSpalten: EigeneSpalte[];
  eigeneVerwaltung: EigeneSpaltenVerwaltung;
  /** Neuer Auftrag aus einer freien Zeile, immer für den gewählten Kunden */
  onZeileAnlegen: (werte: Partial<AuftragEingabe>, kundeId: number) => Promise<Auftrag | null>;
  /** Kopierte Aufträge als neue Aufträge dieses Kunden anlegen */
  onEinfuegen: (kopien: readonly Auftrag[], kundeId: number) => void;
  /** Vorschläge beim Eintippen in der Tabelle, wie im Auftragsdialog */
  vorschlaege: Vorschlaege;
  /** Eigene Spaltennamen und ausgeblendete Spalten */
  spaltenAnsicht: SpaltenAnsicht;
  onSpaltenAnsicht: (a: SpaltenAnsicht) => void;
}

type Reihenfolge = 'name' | 'letzter' | 'umsatz' | 'offen';

interface KundeMitZahlen {
  kunde: Kunde;
  summen: Summen;
  letzterAuftrag: string | null;
  ersterAuftrag: string | null;
}

const SPRACHVERGLEICH = new Intl.Collator('de-AT', { sensitivity: 'base' });

export function KundenAnsicht({
  kunden,
  zeilen,
  gewaehlt,
  ausgeblendet,
  onWaehlen,
  onNeueBestellung,
  onKundeBearbeiten,
  onOeffnen,
  onAendern,
  onLoeschen,
  bezahlstufen,
  eigeneSpalten,
  eigeneVerwaltung,
  onZeileAnlegen,
  onEinfuegen,
  vorschlaege,
  spaltenAnsicht,
  onSpaltenAnsicht,
}: Props) {
  const [suche, setSuche] = useState('');
  const [reihenfolge, setReihenfolge] = useState<Reihenfolge>('name');
  const zeige = (id: KennzahlId<'kunde'>) => !ausgeblendet.includes(id);

  const zeilenJeKunde = useMemo(() => {
    const karte = new Map<number, Zeile[]>();
    for (const z of zeilen) {
      const liste = karte.get(z.a.kundeId);
      if (liste) liste.push(z);
      else karte.set(z.a.kundeId, [z]);
    }
    return karte;
  }, [zeilen]);

  const alle = useMemo<KundeMitZahlen[]>(
    () =>
      kunden.map((kunde) => {
        const eigene = zeilenJeKunde.get(kunde.id) ?? [];
        let letzterAuftrag: string | null = null;
        let ersterAuftrag: string | null = null;
        for (const z of eigene) {
          if (!z.a.datum) continue;
          if (!letzterAuftrag || z.a.datum > letzterAuftrag) letzterAuftrag = z.a.datum;
          if (!ersterAuftrag || z.a.datum < ersterAuftrag) ersterAuftrag = z.a.datum;
        }
        return { kunde, summen: summiere(eigene), letzterAuftrag, ersterAuftrag };
      }),
    [kunden, zeilenJeKunde],
  );

  const liste = useMemo(() => {
    const woerter = suche.toLocaleLowerCase('de-AT').split(/\s+/).filter(Boolean);
    const ziffern = suche.replace(/\D/g, '');
    const treffer = alle.filter(({ kunde }) => {
      if (!woerter.length) return true;
      const name = kunde.name.toLocaleLowerCase('de-AT');
      if (woerter.every((w) => name.includes(w))) return true;
      return ziffern.length >= 3 && kunde.telefon.replace(/\D/g, '').includes(ziffern);
    });
    const nachName = (a: KundeMitZahlen, b: KundeMitZahlen) => SPRACHVERGLEICH.compare(a.kunde.name, b.kunde.name);
    return treffer.sort((a, b) => {
      if (reihenfolge === 'letzter') return (b.letzterAuftrag ?? '').localeCompare(a.letzterAuftrag ?? '') || nachName(a, b);
      if (reihenfolge === 'umsatz') return b.summen.vkGesamt - a.summen.vkGesamt || nachName(a, b);
      if (reihenfolge === 'offen') return b.summen.offen - a.summen.offen || nachName(a, b);
      return nachName(a, b);
    });
  }, [alle, suche, reihenfolge]);

  const aktuell = alle.find((k) => k.kunde.id === gewaehlt);

  // Kommt die Wahl von außen (Befehlsfenster, Link in der Tabelle), den Kunden in der Liste zeigen.
  const listeRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listeRef.current?.querySelector('button.aktiv')?.scrollIntoView({ block: 'nearest' });
  }, [gewaehlt]);
  const alleSpalten = useMemo(() => mitEigenenSpalten(KUNDEN_SPALTEN, eigeneSpalten), [eigeneSpalten]);
  const spalten = useMemo(() => wendeAn(alleSpalten, spaltenAnsicht, 'kunde'), [alleSpalten, spaltenAnsicht]);
  const eigeneZeilen = useMemo(
    () => sortiere(gewaehlt == null ? [] : (zeilenJeKunde.get(gewaehlt) ?? []), alleSpalten, STANDARD_SORTIERUNG),
    [zeilenJeKunde, gewaehlt, alleSpalten],
  );

  return (
    <section className="ansicht kundenansicht">
      <aside className="kundenliste">
        <div className="kundenliste-kopf">
          <label className="suchfeld">
            <IconSuche />
            <input
              type="search"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              placeholder="Kunde suchen: Name oder Telefon"
              aria-label="Kunden durchsuchen"
              spellCheck={false}
              autoFocus
            />
          </label>
          <div className="kundenliste-zeile">
            <span>
              {ganzzahl(liste.length)} {liste.length === 1 ? 'Kunde' : 'Kunden'}
            </span>
            <select value={reihenfolge} onChange={(e) => setReihenfolge(e.target.value as Reihenfolge)} aria-label="Sortierung">
              <option value="name">nach Name</option>
              <option value="letzter">letzter Auftrag zuerst</option>
              <option value="umsatz">höchster Umsatz zuerst</option>
              <option value="offen">offene Beträge zuerst</option>
            </select>
          </div>
        </div>
        <ul ref={listeRef}>
          {liste.map(({ kunde, summen, letzterAuftrag }) => (
            <li key={kunde.id}>
              <button
                type="button"
                className={kunde.id === gewaehlt ? 'aktiv' : ''}
                aria-current={kunde.id === gewaehlt}
                onClick={() => onWaehlen(kunde.id)}
              >
                <Avatar name={kunde.name} />
                <span className="kundenname">{kunde.name}</span>
                <span className="kundeninfo">
                  {summen.anzahl} {summen.anzahl === 1 ? 'Auftrag' : 'Aufträge'}
                  {letzterAuftrag && ` · zuletzt ${datumDe(letzterAuftrag)}`}
                </span>
                {summen.offenAnzahl > 0 && <span className="offenmarke">offen</span>}
              </button>
            </li>
          ))}
          {liste.length === 0 && <li className="kundenliste-leer">Kein Kunde gefunden.</li>}
        </ul>
      </aside>

      {aktuell ? (
        <div className="kundendetail">
          <header className="kundenkopf">
            <Avatar name={aktuell.kunde.name} gross />
            <div className="kundenkopf-text">
              <h2>{aktuell.kunde.name}</h2>
              <p>
                {aktuell.kunde.telefon ? (
                  <a href={`tel:${aktuell.kunde.telefon.replace(/[^\d+]/g, '')}`}>
                    <IconTelefon /> {aktuell.kunde.telefon}
                  </a>
                ) : (
                  <span className="gedaempft">Keine Telefonnummer hinterlegt</span>
                )}
              </p>
              {aktuell.kunde.notiz && <p className="kundennotiz">{aktuell.kunde.notiz}</p>}
            </div>
            <div className="knopfgruppe">
              <button type="button" className="knopf" onClick={() => onKundeBearbeiten(aktuell.kunde)}>
                <IconStift /> Bearbeiten
              </button>
              <button type="button" className="knopf primaer" onClick={() => onNeueBestellung(aktuell.kunde.id)}>
                <IconPlus /> Neue Bestellung
              </button>
            </div>
          </header>

          {KENNZAHLEN.kunde.some((k) => zeige(k.id)) && (
            <div className="kennzahlen">
              {zeige('anzahl') && (
                <Kennzahl
                  icon={<IconStapel />}
                  titel="Aufträge"
                  wert={ganzzahl(aktuell.summen.anzahl)}
                  unter={`${ganzzahl(aktuell.summen.stk)} Stück`}
                />
              )}
              {zeige('umsatz') && (
                <Kennzahl
                  akzent
                  icon={<IconEuro />}
                  titel="Umsatz inkl."
                  wert={geld(aktuell.summen.vkGesamt)}
                  unter={`netto ${geld(aktuell.summen.vkGesamtNetto)}`}
                />
              )}
              {zeige('db') && (
                <Kennzahl
                  icon={<IconTrend />}
                  titel="DB"
                  wert={geld(aktuell.summen.db)}
                  unter="Deckungsbeitrag"
                  chip={
                    aktuell.summen.vkGesamtNetto > 0
                      ? { text: prozent(aktuell.summen.db / aktuell.summen.vkGesamtNetto), ton: 'gut' }
                      : undefined
                  }
                />
              )}
              {zeige('offen') && (
                <Kennzahl
                  icon={<IconUhr />}
                  titel="Offen"
                  wert={geld(aktuell.summen.offen)}
                  unter={
                    <span title={offenAufteilung(aktuell.summen)}>
                      {ganzzahl(aktuell.summen.offenAnzahl)} nicht bezahlt
                    </span>
                  }
                  chip={aktuell.summen.offenAnzahl > 0 ? { text: 'offen', ton: 'warn' } : undefined}
                />
              )}
              {zeige('letzter') && (
                <Kennzahl
                  icon={<IconKalender />}
                  titel="Letzter Auftrag"
                  wert={datumDe(aktuell.letzterAuftrag) || '–'}
                  unter={aktuell.ersterAuftrag ? `Kunde seit ${datumDe(aktuell.ersterAuftrag)}` : undefined}
                />
              )}
            </div>
          )}

          {/* Neu aufbauen je Kunde, damit die Tabelle bei jedem Kunden unten beim neuesten Auftrag beginnt. */}
          <Tabelle
            key={gewaehlt}
            zeilen={eigeneZeilen}
            spalten={spalten.sichtbar}
            spaltenAktionen={{
              ausgeblendet: spalten.ausgeblendet,
              onUmbenennen: (id, name) =>
                istEigeneSpaltenId(id)
                  ? eigeneVerwaltung.umbenennen(id, name ?? '')
                  : onSpaltenAnsicht(mitName(spaltenAnsicht, id, name)),
              onSichtbar: (ids, zeigen) =>
                onSpaltenAnsicht(ids.reduce((a, id) => mitSichtbarkeit(a, 'kunde', id, zeigen), spaltenAnsicht)),
              onVerschieben: (id, vor) =>
                onSpaltenAnsicht(mitVerschiebung(spaltenAnsicht, 'kunde', alleSpalten, id, vor)),
              onNeueSpalte: (nachId, titel, art) => eigeneVerwaltung.anlegen(titel, art, 'kunde', alleSpalten, nachId),
              onSpalteLoeschen: eigeneVerwaltung.loeschen,
              eintraegeIn: (id) => zeilen.filter((z) => z.a.eigene[id] !== undefined).length,
              onBreite: (id, breite) => onSpaltenAnsicht(mitBreite(spaltenAnsicht, 'kunde', id, breite)),
              onAusrichtung: (id, ausrichtung) => onSpaltenAnsicht(mitAusrichtung(spaltenAnsicht, id, ausrichtung)),
              onReihenfolgeZuruecksetzen:
                spaltenAnsicht.reihenfolge.kunde.length > 0
                  ? () => onSpaltenAnsicht(mitReihenfolge(spaltenAnsicht, 'kunde', null))
                  : undefined,
            }}
            onOeffnen={onOeffnen}
            onAendern={onAendern}
            onLoeschen={onLoeschen}
            freieZeilen={{
              bezahlstufen,
              onAnlegen: (werte) => onZeileAnlegen(werte, aktuell.kunde.id),
              onEinfuegen: (kopien) => onEinfuegen(kopien, aktuell.kunde.id),
            }}
            vorschlaege={vorschlaege}
            bezahlstufen={bezahlstufen}
            leerText="Für diesen Kunden gibt es noch keine Aufträge."
          />
        </div>
      ) : (
        <div className="kundendetail leer">
          <p>Links einen Kunden auswählen, um seine Aufträge zu sehen und eine neue Bestellung anzulegen.</p>
        </div>
      )}
    </section>
  );
}

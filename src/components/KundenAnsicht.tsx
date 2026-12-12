// Kundenliste mit Suche; rechts die Details und alle Aufträge des gewählten Kunden.

import { useMemo, useState } from 'react';
import type { Auftrag, AuftragEingabe, Kunde } from '../../shared/types.ts';
import { sortiere, summiere, STANDARD_SORTIERUNG } from '../filter.ts';
import type { Summen } from '../filter.ts';
import { datumDe, ganzzahl, geld } from '../format.ts';
import { KUNDEN_SPALTEN } from '../spalten.ts';
import type { Zeile } from '../spalten.ts';
import { IconPlus, IconStift, IconSuche, IconTelefon } from './Icons.tsx';
import { Tabelle } from './Tabelle.tsx';

interface Props {
  kunden: Kunde[];
  zeilen: Zeile[];
  gewaehlt: number | null;
  onWaehlen: (kundeId: number) => void;
  onNeueBestellung: (kundeId: number) => void;
  onKundeBearbeiten: (k: Kunde) => void;
  onOeffnen: (a: Auftrag) => void;
  onAendern: (a: Auftrag, aenderung: Partial<AuftragEingabe>) => Promise<void>;
}

type Reihenfolge = 'name' | 'letzter' | 'umsatz' | 'offen';

interface KundeMitZahlen {
  kunde: Kunde;
  summen: Summen;
  letzterAuftrag: string | null;
}

const SPRACHVERGLEICH = new Intl.Collator('de-AT', { sensitivity: 'base' });

export function KundenAnsicht({
  kunden,
  zeilen,
  gewaehlt,
  onWaehlen,
  onNeueBestellung,
  onKundeBearbeiten,
  onOeffnen,
  onAendern,
}: Props) {
  const [suche, setSuche] = useState('');
  const [reihenfolge, setReihenfolge] = useState<Reihenfolge>('name');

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
        for (const z of eigene) if (z.a.datum && (!letzterAuftrag || z.a.datum > letzterAuftrag)) letzterAuftrag = z.a.datum;
        return { kunde, summen: summiere(eigene), letzterAuftrag };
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
  const eigeneZeilen = useMemo(
    () => sortiere(gewaehlt == null ? [] : (zeilenJeKunde.get(gewaehlt) ?? []), KUNDEN_SPALTEN, STANDARD_SORTIERUNG),
    [zeilenJeKunde, gewaehlt],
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
        <ul>
          {liste.map(({ kunde, summen, letzterAuftrag }) => (
            <li key={kunde.id}>
              <button
                type="button"
                className={kunde.id === gewaehlt ? 'aktiv' : ''}
                aria-current={kunde.id === gewaehlt}
                onClick={() => onWaehlen(kunde.id)}
              >
                <span className="kundenname">{kunde.name}</span>
                <span className="kundeninfo">
                  {summen.anzahl} {summen.anzahl === 1 ? 'Auftrag' : 'Aufträge'}
                  {letzterAuftrag && ` · zuletzt ${datumDe(letzterAuftrag)}`}
                </span>
                {summen.offenAnzahl > 0 && <span className="bez offen">offen</span>}
              </button>
            </li>
          ))}
          {liste.length === 0 && <li className="kundenliste-leer">Kein Kunde gefunden.</li>}
        </ul>
      </aside>

      {aktuell ? (
        <div className="kundendetail">
          <header className="kundenkopf">
            <div>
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

          <div className="kennzahlen">
            <div className="summe">
              <span>Aufträge</span>
              <strong>{ganzzahl(aktuell.summen.anzahl)}</strong>
            </div>
            <div className="summe hervor">
              <span>Umsatz inkl.</span>
              <strong>{geld(aktuell.summen.vkGesamt)}</strong>
            </div>
            <div className="summe">
              <span>DB</span>
              <strong>{geld(aktuell.summen.db)}</strong>
            </div>
            <div className={`summe${aktuell.summen.offenAnzahl ? ' offen' : ''}`}>
              <span>Offen ({aktuell.summen.offenAnzahl})</span>
              <strong>{geld(aktuell.summen.offen)}</strong>
            </div>
            <div className="summe">
              <span>Letzter Auftrag</span>
              <strong>{datumDe(aktuell.letzterAuftrag) || '–'}</strong>
            </div>
          </div>

          <Tabelle
            zeilen={eigeneZeilen}
            spalten={KUNDEN_SPALTEN}
            onOeffnen={onOeffnen}
            onAendern={onAendern}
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

// Auftrag anlegen oder bearbeiten. Rechnet wie die Excel-Tabelle live mit und
// zieht Netto- und Bruttopreis gegenseitig nach.

import { useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { berechne, heute, namensSchluessel, verknuepfePreise } from '../../shared/calc.ts';
import type { Auftrag, AuftragEingabe, Kunde, KundeEingabe } from '../../shared/types.ts';
import { fuerEingabe, geld, leseZahl } from '../format.ts';
import { Dialog } from './Dialog.tsx';
import { IconEuro, IconKunden, IconPaket, IconStapel, IconStift, IconTrend, IconUhr } from './Icons.tsx';

interface Props {
  /** Vorhandener Auftrag zum Bearbeiten; ohne Angabe wird ein neuer angelegt. */
  auftrag?: Auftrag;
  /** Vorausgewählter Kunde für eine neue Bestellung. */
  kundeId?: number;
  kunden: Kunde[];
  bestellVorschlaege: string[];
  onSpeichern: (id: number | null, eingabe: AuftragEingabe, neuerKunde?: KundeEingabe) => Promise<void>;
  onLoeschen: (a: Auftrag) => Promise<void>;
  onSchliessen: () => void;
}

const ZAHLENFELDER = ['stk', 'ekNetto', 'vkNetto', 'vkBrutto', 'vkGesamtManuell'] as const;
type Zahlenfeld = (typeof ZAHLENFELDER)[number];

const FELDNAMEN: Record<Zahlenfeld, string> = {
  stk: 'Stk.',
  ekNetto: 'Netto EK',
  vkNetto: 'VK Stk. netto',
  vkBrutto: 'VK Stk. inkl.',
  vkGesamtManuell: 'VK gesamt',
};

interface Formular {
  datum: string;
  stk: string;
  artikel: string;
  artikelLink: string;
  ekNetto: string;
  vkNetto: string;
  vkBrutto: string;
  vkGesamtManuell: string;
  bez: string;
  tel: string;
  bestellung: string;
  tel2: string;
  lager: string;
  notiz: string;
}

function anfangswerte(a?: Auftrag): Formular {
  return {
    // Wie im Excel-Makro wird das heutige Datum vorbelegt.
    datum: a ? (a.datum ?? '') : heute(),
    stk: a ? fuerEingabe(a.stk) : '4',
    artikel: a?.artikel ?? '',
    artikelLink: a?.artikelLink ?? '',
    ekNetto: fuerEingabe(a?.ekNetto ?? null),
    vkNetto: fuerEingabe(a?.vkNetto ?? null),
    vkBrutto: fuerEingabe(a?.vkBrutto ?? null),
    vkGesamtManuell: fuerEingabe(a?.vkGesamtManuell ?? null),
    bez: a ? a.bez : '0b',
    tel: a?.tel ?? '',
    bestellung: a?.bestellung ?? '',
    tel2: a?.tel2 ?? '',
    lager: a?.lager ?? '',
    notiz: a?.notiz ?? '',
  };
}

export function AuftragDialog({ auftrag, kundeId, kunden, bestellVorschlaege, onSpeichern, onLoeschen, onSchliessen }: Props) {
  const startKunde = kunden.find((k) => k.id === (auftrag?.kundeId ?? kundeId));
  const [kundeText, setKundeText] = useState(startKunde?.name ?? '');
  const [kundeTelefon, setKundeTelefon] = useState('');
  const [vorschlaegeOffen, setVorschlaegeOffen] = useState(false);
  const [f, setF] = useState<Formular>(() => anfangswerte(auftrag));
  const [fehler, setFehler] = useState('');
  const [speichert, setSpeichert] = useState(false);
  const [loeschenBestaetigen, setLoeschenBestaetigen] = useState(false);

  const setze = (teil: Partial<Formular>) => setF((alt) => ({ ...alt, ...teil }));

  const gewaehlterKunde = useMemo(() => {
    const schluessel = namensSchluessel(kundeText);
    return schluessel ? kunden.find((k) => namensSchluessel(k.name) === schluessel) : undefined;
  }, [kunden, kundeText]);

  const vorschlaege = useMemo(() => {
    const suche = kundeText.trim().toLocaleLowerCase('de-AT');
    if (!suche) return [];
    return kunden
      .filter((k) => k.name.toLocaleLowerCase('de-AT').includes(suche) || k.telefon.replace(/\s/g, '').includes(suche))
      .slice(0, 8);
  }, [kunden, kundeText]);

  /** Makro-Verhalten: Die Eingabe in einem Preisfeld setzt das andere neu. */
  function setzePreis(feld: 'vkNetto' | 'vkBrutto', text: string) {
    const zahl = leseZahl(text);
    if (zahl === undefined) return setze({ [feld]: text });
    const beide = verknuepfePreise(feld, zahl);
    const anderes = feld === 'vkNetto' ? 'vkBrutto' : 'vkNetto';
    setze({ [feld]: text, [anderes]: fuerEingabe(beide[anderes]) });
  }

  const zahlen = Object.fromEntries(ZAHLENFELDER.map((feld) => [feld, leseZahl(f[feld])])) as Record<
    Zahlenfeld,
    number | null | undefined
  >;
  const vorschau = berechne({
    stk: zahlen.stk ?? null,
    ekNetto: zahlen.ekNetto ?? null,
    vkNetto: zahlen.vkNetto ?? null,
    vkBrutto: zahlen.vkBrutto ?? null,
    vkGesamtManuell: zahlen.vkGesamtManuell ?? null,
  });

  async function absenden(e: FormEvent) {
    e.preventDefault();
    const name = kundeText.trim();
    if (!name) return setFehler('Bitte einen Kunden eingeben.');
    const ungueltig = ZAHLENFELDER.find((feld) => zahlen[feld] === undefined);
    if (ungueltig) return setFehler(`${FELDNAMEN[ungueltig]}: „${f[ungueltig]}“ ist keine Zahl.`);

    const eingabe: AuftragEingabe = {
      kundeId: gewaehlterKunde?.id ?? -1,
      datum: f.datum || null,
      stk: zahlen.stk ?? null,
      artikel: f.artikel,
      artikelLink: f.artikelLink.trim() || null,
      ekNetto: zahlen.ekNetto ?? null,
      vkNetto: zahlen.vkNetto ?? null,
      vkBrutto: zahlen.vkBrutto ?? null,
      vkGesamtManuell: zahlen.vkGesamtManuell ?? null,
      bez: f.bez,
      tel: f.tel,
      bestellung: f.bestellung,
      tel2: f.tel2,
      lager: f.lager,
      notiz: f.notiz,
    };
    setSpeichert(true);
    try {
      await onSpeichern(
        auftrag?.id ?? null,
        eingabe,
        gewaehlterKunde ? undefined : { name, telefon: kundeTelefon, notiz: '' },
      );
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.');
      setSpeichert(false);
    }
  }

  async function loeschen() {
    if (!auftrag) return;
    if (!loeschenBestaetigen) return setLoeschenBestaetigen(true);
    setSpeichert(true);
    try {
      await onLoeschen(auftrag);
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Löschen fehlgeschlagen.');
      setSpeichert(false);
    }
  }

  const neuerKunde = kundeText.trim() !== '' && !gewaehlterKunde;

  return (
    <Dialog
      titel={auftrag ? 'Auftrag bearbeiten' : 'Neuer Auftrag'}
      klasse="auftragsdialog"
      onSchliessen={onSchliessen}
    >
      <form onSubmit={(e) => void absenden(e)} className="formular">
        <div className="formspalten">
          <div className="formspalte">
            <section className="formgruppe" aria-labelledby="gruppe-kunde">
              <h3 className="gruppentitel" id="gruppe-kunde">
                <IconKunden /> Kunde
              </h3>
              <div className="raster">
                <div className="feld spanne-4 kundenfeld">
                  <label htmlFor="auftrag-kunde">Name</label>
                  <input
                    id="auftrag-kunde"
                    value={kundeText}
                    onChange={(e) => {
                      setKundeText(e.target.value);
                      setVorschlaegeOffen(true);
                    }}
                    onFocus={() => setVorschlaegeOffen(true)}
                    onBlur={() => setVorschlaegeOffen(false)}
                    data-startfokus={!startKunde}
                    autoComplete="off"
                    role="combobox"
                    aria-expanded={vorschlaegeOffen && vorschlaege.length > 0}
                    aria-controls="kunden-vorschlaege"
                    placeholder="Name eintippen …"
                  />
                  {vorschlaegeOffen && vorschlaege.length > 0 && !(vorschlaege.length === 1 && gewaehlterKunde) && (
                    <ul className="vorschlaege" id="kunden-vorschlaege" role="listbox">
                      {vorschlaege.map((k) => (
                        <li key={k.id} role="option" aria-selected={k.id === gewaehlterKunde?.id}>
                          {/* onMouseDown statt onClick, damit die Auswahl vor dem Blur des Eingabefelds greift. */}
                          <button
                            type="button"
                            tabIndex={-1}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setKundeText(k.name);
                              setVorschlaegeOffen(false);
                            }}
                          >
                            <span>{k.name}</span>
                            <small>{k.telefon}</small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className={`feldhinweis${neuerKunde ? ' neu' : ''}`}>
                    {gewaehlterKunde
                      ? 'Bestehender Kunde'
                      : neuerKunde
                        ? 'Neuer Kunde – wird beim Speichern angelegt.'
                        : 'Bestehenden Kunden suchen oder neuen Namen eintippen.'}
                  </p>
                </div>
                {/* Bei bestehenden Kunden nur zur Ansicht; geändert wird sie über „Kunde bearbeiten“. */}
                <label className="feld spanne-2">
                  <span>Telefon</span>
                  <input
                    value={gewaehlterKunde ? gewaehlterKunde.telefon : kundeTelefon}
                    onChange={(e) => setKundeTelefon(e.target.value)}
                    readOnly={!!gewaehlterKunde}
                    disabled={!gewaehlterKunde && !neuerKunde}
                    inputMode="tel"
                  />
                </label>
              </div>
            </section>

            <section className="formgruppe" aria-labelledby="gruppe-auftrag">
              <h3 className="gruppentitel" id="gruppe-auftrag">
                <IconPaket /> Auftrag
              </h3>
              <div className="raster">
                <label className="feld spanne-6">
                  <span>Artikel</span>
                  <input
                    value={f.artikel}
                    onChange={(e) => setze({ artikel: e.target.value })}
                    data-startfokus={!!startKunde && !auftrag}
                    placeholder="z. B. 205/55 R16 91 H"
                  />
                </label>
                <label className="feld spanne-2">
                  <span>Datum</span>
                  <input type="date" value={f.datum} onChange={(e) => setze({ datum: e.target.value })} />
                </label>
                <label className="feld spanne-1">
                  <span>Stk.</span>
                  <input value={f.stk} onChange={(e) => setze({ stk: e.target.value })} inputMode="decimal" />
                </label>
                <label className="feld spanne-3">
                  <span>Artikel-Link (optional)</span>
                  <input
                    value={f.artikelLink}
                    onChange={(e) => setze({ artikelLink: e.target.value })}
                    placeholder="https://…"
                    inputMode="url"
                  />
                </label>
              </div>
            </section>

            <section className="formgruppe" aria-labelledby="gruppe-preise">
              <h3 className="gruppentitel" id="gruppe-preise">
                <IconEuro /> Preise je Stück
              </h3>
              <div className="raster">
                <label className="feld spanne-2">
                  <span>Netto EK</span>
                  <input value={f.ekNetto} onChange={(e) => setze({ ekNetto: e.target.value })} inputMode="decimal" />
                </label>
                <label className="feld spanne-2">
                  <span>VK Stk. netto</span>
                  <input value={f.vkNetto} onChange={(e) => setzePreis('vkNetto', e.target.value)} inputMode="decimal" />
                </label>
                <label className="feld spanne-2">
                  <span>VK Stk. inkl.</span>
                  <input value={f.vkBrutto} onChange={(e) => setzePreis('vkBrutto', e.target.value)} inputMode="decimal" />
                </label>
                <p className="feldhinweis spanne-6 rechts">
                  Netto und inkl. rechnen sich gegenseitig um (20 % USt) – ein Preis genügt.
                </p>
                <label className="feld spanne-3">
                  <span>VK gesamt von Hand (optional)</span>
                  <input
                    value={f.vkGesamtManuell}
                    onChange={(e) => setze({ vkGesamtManuell: e.target.value })}
                    inputMode="decimal"
                    placeholder="leer = Stk. × VK inkl."
                  />
                </label>
              </div>
            </section>
          </div>

          <div className="formspalte">
            <section className="formgruppe" aria-labelledby="gruppe-bezahlung">
              <h3 className="gruppentitel" id="gruppe-bezahlung">
                <IconUhr /> Bezahlung <small>bez.</small>
              </h3>
              <div className="bezwahl">
                <div className="umschalter" role="group" aria-labelledby="gruppe-bezahlung">
                  <button type="button" className={f.bez.trim().toLowerCase() === '0b' ? 'aktiv' : ''} onClick={() => setze({ bez: '0b' })}>
                    0b · offen
                  </button>
                  <button type="button" className={f.bez.trim().toLowerCase() === 'x' ? 'aktiv' : ''} onClick={() => setze({ bez: 'x' })}>
                    x · bezahlt
                  </button>
                </div>
                <input value={f.bez} onChange={(e) => setze({ bez: e.target.value })} aria-label="bez. als Text" maxLength={50} />
              </div>
            </section>

            <section className="formgruppe" aria-labelledby="gruppe-bestellung">
              <h3 className="gruppentitel" id="gruppe-bestellung">
                <IconStapel /> Bestellung &amp; Lager
              </h3>
              <div className="raster">
                <label className="feld spanne-6">
                  <span>Bestellung</span>
                  <input
                    value={f.bestellung}
                    onChange={(e) => setze({ bestellung: e.target.value })}
                    list="bestell-vorschlaege"
                    placeholder="Wo bestellt?"
                  />
                  <datalist id="bestell-vorschlaege">
                    {bestellVorschlaege.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </label>
                <label className="feld spanne-3">
                  <span>Tel.</span>
                  <input value={f.tel} onChange={(e) => setze({ tel: e.target.value })} />
                </label>
                <label className="feld spanne-3">
                  <span>Tel:</span>
                  <input value={f.tel2} onChange={(e) => setze({ tel2: e.target.value })} />
                </label>
                <label className="feld spanne-6">
                  <span>Lager</span>
                  <input value={f.lager} onChange={(e) => setze({ lager: e.target.value })} />
                </label>
              </div>
            </section>

            <section className="formgruppe" aria-labelledby="gruppe-notiz">
              <h3 className="gruppentitel" id="gruppe-notiz">
                <IconStift /> Notiz
              </h3>
              <textarea
                value={f.notiz}
                onChange={(e) => setze({ notiz: e.target.value })}
                rows={3}
                aria-labelledby="gruppe-notiz"
              />
            </section>
          </div>
        </div>

        <section className="formgruppe" aria-labelledby="gruppe-berechnung">
          <h3 className="gruppentitel" id="gruppe-berechnung">
            <IconTrend /> Berechnung <small>wie in der Excel-Tabelle</small>
          </h3>
          <dl className="vorschau">
            <div>
              <dt>inkl. EK</dt>
              <dd>{geld(vorschau.inklEk) || '–'}</dd>
            </div>
            <div>
              <dt>EK gesamt</dt>
              <dd>{geld(vorschau.ekGesamt) || '–'}</dd>
            </div>
            <div>
              <dt>VK gesamt netto</dt>
              <dd>{geld(vorschau.vkGesamtNetto) || '–'}</dd>
            </div>
            <div>
              <dt>DB</dt>
              <dd>{geld(vorschau.db) || '–'}</dd>
            </div>
            <div className="hervor">
              <dt>VK gesamt inkl.</dt>
              <dd>{geld(vorschau.vkGesamt) || '–'}</dd>
            </div>
          </dl>
        </section>

        {fehler && (
          <p className="fehlermeldung" role="alert">
            {fehler}
          </p>
        )}
        <footer className="dialogfuss">
          {auftrag ? (
            <button type="button" className="knopf gefahr" onClick={() => void loeschen()} disabled={speichert}>
              {loeschenBestaetigen ? 'Wirklich löschen?' : 'Löschen'}
            </button>
          ) : (
            <span />
          )}
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="submit" className="knopf primaer" disabled={speichert}>
              {auftrag ? 'Speichern' : 'Auftrag anlegen'}
            </button>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}

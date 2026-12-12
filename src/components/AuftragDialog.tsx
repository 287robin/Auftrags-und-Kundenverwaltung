// Auftrag anlegen oder bearbeiten. Die Preisfelder stehen wie die Spalten E bis O
// der Excel-Tabelle nebeneinander, rechnen mit denselben Formeln und ziehen
// Netto- und Bruttopreis gegenseitig nach wie das Makro.

import { useMemo, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { findeStufe, kuerzelSchluessel } from '../../shared/bezahlung.ts';
import type { Bezahlstufe, StufeMitVorher } from '../../shared/bezahlung.ts';
import { berechne, heute, namensSchluessel, verknuepfePreise } from '../../shared/calc.ts';
import type { EigeneSpalte, EigeneWerte } from '../../shared/eigeneSpalten.ts';
import type { Auftrag, AuftragEingabe, Kunde, KundeEingabe } from '../../shared/types.ts';
import { passendeArtikel } from '../filter.ts';
import type { Artikelwert } from '../filter.ts';
import { datumDe, dezimal, fuerEingabe, geld, leseZahl } from '../format.ts';
import { Dialog } from './Dialog.tsx';
import { BezahlstufenDialog } from './BezahlstufenDialog.tsx';
import { IconEuro, IconKunden, IconListe, IconPaket, IconStapel, IconStift, IconUhr, IconZahnrad } from './Icons.tsx';
import { Vorschlagsfeld } from './Vorschlagsfeld.tsx';

interface Props {
  /** Vorhandener Auftrag zum Bearbeiten; ohne Angabe wird ein neuer angelegt. */
  auftrag?: Auftrag;
  /** Vorausgewählter Kunde für eine neue Bestellung. */
  kundeId?: number;
  kunden: Kunde[];
  /** Bereits verwendete Artikel für die Vorschläge beim Tippen */
  artikelListe: Artikelwert[];
  bestellVorschlaege: string[];
  /** Einstellbare Stufen der Spalte "bez." */
  bezahlstufen: Bezahlstufe[];
  /** Selbst angelegte Spalten; je ein Feld unter „Weitere Spalten“ */
  eigeneSpalten: EigeneSpalte[];
  /** Wie oft jedes Kürzel in Aufträgen vorkommt (für die Stufen-Einstellungen) */
  bezVerwendung: Map<string, number>;
  onBezahlstufenSpeichern: (stufen: StufeMitVorher[]) => Promise<void>;
  onSpeichern: (id: number | null, eingabe: AuftragEingabe, neuerKunde?: KundeEingabe) => Promise<void>;
  onLoeschen: (a: Auftrag) => Promise<void>;
  onSchliessen: () => void;
}

const ZAHLENFELDER = ['stk', 'ekNetto', 'vkNetto', 'vkBrutto', 'vkGesamtManuell'] as const;
type Zahlenfeld = (typeof ZAHLENFELDER)[number];

/** Feldnamen wie die Spaltenüberschriften der Excel-Tabelle */
const FELDNAMEN: Record<Zahlenfeld, string> = {
  stk: 'Stk.',
  ekNetto: 'Netto EK',
  vkNetto: 'VK stk.netto Kunde',
  vkBrutto: 'VK Stk.Kunde inkl',
  vkGesamtManuell: 'VK gesammt Kunde inkl.',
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
  /** Eingaben der eigenen Spalten als Text, je id */
  eigene: Record<string, string>;
}

/** Ergebnisfeld einer Excel-Formel (nur Anzeige). */
function Formelzelle(props: { spalte: string; titel: string; formel: string; wert: number | null; klasse?: string }) {
  return (
    <div className={`excelzelle formel${props.klasse ? ` ${props.klasse}` : ''}`} title={`Formel: ${props.formel}`}>
      <span className="zellkopf">
        <b>{props.spalte}</b> {props.titel}
      </span>
      <output>{geld(props.wert) || '–'}</output>
    </div>
  );
}

/** Neue Aufträge beginnen mit der obersten Bezahlstufe. */
function anfangswerte(a: Auftrag | undefined, startBez: string): Formular {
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
    bez: a ? a.bez : startBez,
    tel: a?.tel ?? '',
    bestellung: a?.bestellung ?? '',
    tel2: a?.tel2 ?? '',
    lager: a?.lager ?? '',
    notiz: a?.notiz ?? '',
    eigene: Object.fromEntries(
      Object.entries(a?.eigene ?? {}).map(([id, wert]) => [id, typeof wert === 'number' ? fuerEingabe(wert) : wert]),
    ),
  };
}

export function AuftragDialog({
  auftrag,
  kundeId,
  kunden,
  artikelListe,
  bestellVorschlaege,
  bezahlstufen,
  eigeneSpalten,
  bezVerwendung,
  onBezahlstufenSpeichern,
  onSpeichern,
  onLoeschen,
  onSchliessen,
}: Props) {
  const startKunde = kunden.find((k) => k.id === (auftrag?.kundeId ?? kundeId));
  const [kundeText, setKundeText] = useState(startKunde?.name ?? '');
  const [kundeTelefon, setKundeTelefon] = useState('');
  const [f, setF] = useState<Formular>(() => anfangswerte(auftrag, bezahlstufen[0]?.kuerzel ?? ''));
  const [stufenEinstellen, setStufenEinstellen] = useState(false);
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
  // Ist der Kunde schon eindeutig gewählt, braucht es keine Liste mehr.
  const kundenVorschlaege =
    vorschlaege.length === 1 && gewaehlterKunde
      ? []
      : vorschlaege.map((k) => ({ schluessel: k.id, text: k.name, info: k.telefon }));

  const artikelVorschlaege = useMemo(
    () =>
      passendeArtikel(artikelListe, f.artikel).map((a) => ({
        schluessel: a.wert,
        text: a.wert,
        info: `${a.anzahl}×${a.zuletzt ? ` · zuletzt ${datumDe(a.zuletzt)}` : ''}`,
      })),
    [artikelListe, f.artikel],
  );
  const stufe = findeStufe(bezahlstufen, f.bez);

  async function speichereStufen(stufen: StufeMitVorher[]) {
    await onBezahlstufenSpeichern(stufen);
    // Hat die gewählte Stufe ein neues Kürzel bekommen, gilt es auch hier.
    const gewaehlt = stufen.find((s) => s.vorher && kuerzelSchluessel(s.vorher) === kuerzelSchluessel(f.bez));
    if (gewaehlt) setze({ bez: gewaehlt.kuerzel });
  }

  /**
   * Makro-Verhalten: Die Eingabe in H setzt J neu und umgekehrt. Ist die Eingabe
   * leer oder keine Zahl, wird das andere Feld geleert – wie im Makro.
   */
  function setzePreis(feld: 'vkNetto' | 'vkBrutto', text: string) {
    const anderes = feld === 'vkNetto' ? 'vkBrutto' : 'vkNetto';
    const zahl = leseZahl(text);
    const beide = verknuepfePreise(feld, zahl ?? null);
    setze({ [feld]: text, [anderes]: fuerEingabe(beide[anderes]) });
  }

  const zahlen = Object.fromEntries(ZAHLENFELDER.map((feld) => [feld, leseZahl(f[feld])])) as Record<
    Zahlenfeld,
    number | null | undefined
  >;
  const preise = {
    stk: zahlen.stk ?? null,
    ekNetto: zahlen.ekNetto ?? null,
    vkNetto: zahlen.vkNetto ?? null,
    vkBrutto: zahlen.vkBrutto ?? null,
    vkGesamtManuell: zahlen.vkGesamtManuell ?? null,
  };
  const vorschau = berechne(preise);
  // K nach Formel (Stk. × J); steht grau im Feld, solange nichts von Hand eingetragen ist.
  const kNachFormel = berechne({ ...preise, vkGesamtManuell: null }).vkGesamt;
  const kVonHand = f.vkGesamtManuell.trim() !== '';

  async function absenden(e: FormEvent) {
    e.preventDefault();
    const name = kundeText.trim();
    if (!name) return setFehler('Bitte einen Kunden eingeben.');
    const ungueltig = ZAHLENFELDER.find((feld) => zahlen[feld] === undefined);
    if (ungueltig) return setFehler(`${FELDNAMEN[ungueltig]}: „${f[ungueltig]}“ ist keine Zahl.`);
    const eigene: EigeneWerte = {};
    for (const s of eigeneSpalten) {
      const text = (f.eigene[s.id] ?? '').trim();
      if (s.art !== 'zahl') {
        eigene[s.id] = text;
        continue;
      }
      const zahl = leseZahl(text);
      if (zahl === undefined) return setFehler(`${s.titel}: „${text}“ ist keine Zahl.`);
      eigene[s.id] = zahl ?? '';
    }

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
      eigene,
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
                <div className="feld spanne-4">
                  <label htmlFor="auftrag-kunde">Name</label>
                  <Vorschlagsfeld
                    id="auftrag-kunde"
                    value={kundeText}
                    onChange={setKundeText}
                    vorschlaege={kundenVorschlaege}
                    passend={gewaehlterKunde?.id}
                    data-startfokus={!startKunde}
                    placeholder="Name eintippen …"
                  />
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
                <div className="feld spanne-6">
                  <label htmlFor="auftrag-artikel">Artikel</label>
                  <Vorschlagsfeld
                    id="auftrag-artikel"
                    value={f.artikel}
                    onChange={(artikel) => setze({ artikel })}
                    vorschlaege={artikelVorschlaege}
                    data-startfokus={!!startKunde && !auftrag}
                    placeholder="Tippen, um bisherige Artikel vorzuschlagen …"
                  />
                </div>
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

            {eigeneSpalten.length > 0 && (
              <section className="formgruppe" aria-labelledby="gruppe-eigene">
                <h3 className="gruppentitel" id="gruppe-eigene">
                  <IconListe /> Weitere Spalten <small>selbst angelegt</small>
                </h3>
                <div className="raster">
                  {eigeneSpalten.map((s) => (
                    <label key={s.id} className={`feld ${s.art === 'text' ? 'spanne-6' : 'spanne-3'}`}>
                      <span>{s.titel}</span>
                      <input
                        type={s.art === 'datum' ? 'date' : 'text'}
                        inputMode={s.art === 'zahl' ? 'decimal' : undefined}
                        value={f.eigene[s.id] ?? ''}
                        onChange={(e) => setze({ eigene: { ...f.eigene, [s.id]: e.target.value } })}
                      />
                    </label>
                  ))}
                </div>
              </section>
            )}
          </div>

          <div className="formspalte">
            <section className="formgruppe" aria-labelledby="gruppe-bezahlung">
              <div className="gruppenkopf">
                <h3 className="gruppentitel" id="gruppe-bezahlung">
                  <IconUhr /> Bezahlung <small>bez.</small>
                </h3>
                <button
                  type="button"
                  className="knopf nur-icon klein"
                  onClick={() => setStufenEinstellen(true)}
                  aria-label="Bezahlstufen einstellen"
                  title="Bezahlstufen einstellen: Text, Farbe, neue Stufen"
                >
                  <IconZahnrad />
                </button>
              </div>
              <div className="bezstufen" role="radiogroup" aria-labelledby="gruppe-bezahlung">
                {bezahlstufen.map((b) => (
                  <label
                    key={b.kuerzel}
                    className="bezstufe"
                    style={{ '--stufe-farbe': b.farbe } as CSSProperties}
                  >
                    <input type="radio" name="bez" checked={stufe === b} onChange={() => setze({ bez: b.kuerzel })} />
                    <span className="bezstufe-text">
                      <strong>{b.titel}</strong>
                      <small>
                        <i className="farbpunkt" aria-hidden="true" />
                        {b.kuerzel}
                        {b.bezahlt && ' · zählt als bezahlt'}
                      </small>
                    </span>
                  </label>
                ))}
              </div>
              {!stufe && f.bez.trim() !== '' && (
                <p className="feldhinweis">
                  Bisheriger Eintrag „{f.bez}“ bleibt, bis eine Stufe gewählt wird; er zählt als offen.
                </p>
              )}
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
          </div>
        </div>

        {/* Spalten E bis O in der Reihenfolge der Excel-Tabelle; L (bez.) steht oben bei der Bezahlung. */}
        <section className="formgruppe" aria-labelledby="gruppe-preise">
          <h3 className="gruppentitel" id="gruppe-preise">
            <IconEuro /> Preise und Berechnung <small>Spalten E bis O wie in der Excel-Tabelle</small>
          </h3>
          <div className="excelzeile">
            <label className="excelzelle">
              <span className="zellkopf">
                <b>E</b> Netto EK
              </span>
              <input value={f.ekNetto} onChange={(e) => setze({ ekNetto: e.target.value })} inputMode="decimal" />
            </label>
            <Formelzelle spalte="G" titel="inkl.EK" formel="Netto EK × 1,2" wert={vorschau.inklEk} />
            <label className="excelzelle">
              <span className="zellkopf">
                <b>H</b> VK stk.netto Kunde
              </span>
              <input value={f.vkNetto} onChange={(e) => setzePreis('vkNetto', e.target.value)} inputMode="decimal" />
            </label>
            <label className="excelzelle">
              <span className="zellkopf">
                <b>J</b> VK Stk.Kunde inkl
              </span>
              <input value={f.vkBrutto} onChange={(e) => setzePreis('vkBrutto', e.target.value)} inputMode="decimal" />
            </label>
            <label className="excelzelle hervor">
              <span className="zellkopf">
                <b>K</b> VK gesammt Kunde inkl.
              </span>
              <input
                value={f.vkGesamtManuell}
                onChange={(e) => setze({ vkGesamtManuell: e.target.value })}
                inputMode="decimal"
                placeholder={dezimal(kNachFormel)}
                title="Formel: Stk. × VK Stk.Kunde inkl – eine eigene Zahl überschreibt sie"
              />
            </label>
            <Formelzelle spalte="M" titel="inkl EK gesammt" formel="Stk. × Netto EK" wert={vorschau.ekGesamt} />
            <Formelzelle spalte="N" titel="inkl.VK gesammt" formel="Stk. × VK stk.netto Kunde" wert={vorschau.vkGesamtNetto} />
            <Formelzelle
              spalte="O"
              titel="DB"
              formel="Unterschied zwischen inkl EK gesammt und inkl.VK gesammt"
              wert={vorschau.db}
              klasse="db"
            />
          </div>
          <p className="feldhinweis">
            Graue Felder rechnen wie die Excel-Formeln. H und J ziehen sich gegenseitig nach wie das Makro (20 % USt, auf
            Cent gerundet).{' '}
            {kVonHand ? (
              <>
                K ist von Hand eingetragen.{' '}
                <button type="button" className="textknopf" onClick={() => setze({ vkGesamtManuell: '' })}>
                  Wieder Stk. × J rechnen
                </button>
              </>
            ) : (
              'K = Stk. × J; eine eigene Zahl dort überschreibt die Formel.'
            )}
          </p>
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

      {/* Außerhalb des Formulars, weil Formulare nicht ineinander stehen dürfen. */}
      {stufenEinstellen && (
        <BezahlstufenDialog
          stufen={bezahlstufen}
          verwendung={bezVerwendung}
          onSpeichern={speichereStufen}
          onSchliessen={() => setStufenEinstellen(false)}
        />
      )}
    </Dialog>
  );
}

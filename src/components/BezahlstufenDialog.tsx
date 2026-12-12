// Einstellungen der Bezahlstufen (Spalte "bez."): Text, Farbe, Reihenfolge,
// ob eine Stufe als bezahlt zählt, neue Stufen hinzufügen und unbenutzte entfernen.

import { useState } from 'react';
import type { FormEvent } from 'react';
import { EXCEL_GRUEN, MAX_STUFEN, WEISS, kuerzelSchluessel, pruefeBezahlstufen } from '../../shared/bezahlung.ts';
import type { Bezahlstufe, StufeMitVorher } from '../../shared/bezahlung.ts';
import { ganzzahl } from '../format.ts';
import { BezMarke } from './BezMarke.tsx';
import { Dialog } from './Dialog.tsx';
import { IconHoch, IconMuell, IconPlus, IconRunter } from './Icons.tsx';

/** Auswahl an Farben, angelehnt an die Füllfarben von Excel */
const FARBEN = [
  { name: 'Weiß', wert: WEISS },
  { name: 'Grün wie in Excel', wert: EXCEL_GRUEN },
  { name: 'Hellgrün', wert: '#c6efce' },
  { name: 'Gelb', wert: '#ffeb84' },
  { name: 'Orange', wert: '#ffc000' },
  { name: 'Hellrot', wert: '#ffc7ce' },
  { name: 'Rot', wert: '#f8696b' },
  { name: 'Blau', wert: '#9dc3e6' },
  { name: 'Lila', wert: '#cdb4f0' },
  { name: 'Grau', wert: '#d9d9d9' },
];

interface Entwurf extends Bezahlstufe {
  id: number;
  /** Kürzel, unter dem die Stufe gespeichert ist; null bei neuen Stufen */
  gespeichert: string | null;
}

interface Props {
  stufen: Bezahlstufe[];
  /** Wie oft jedes Kürzel (Vergleichsschlüssel) in Aufträgen vorkommt */
  verwendung: Map<string, number>;
  onSpeichern: (stufen: StufeMitVorher[]) => Promise<void>;
  onSchliessen: () => void;
}

let naechsteId = 1;

export function BezahlstufenDialog({ stufen, verwendung, onSpeichern, onSchliessen }: Props) {
  const [liste, setListe] = useState<Entwurf[]>(() =>
    stufen.map((s) => ({ ...s, id: naechsteId++, gespeichert: s.kuerzel })),
  );
  const [neueId, setNeueId] = useState<number | null>(null);
  const [fehler, setFehler] = useState('');
  const [speichert, setSpeichert] = useState(false);

  const anzahlIn = (e: Entwurf) => (e.gespeichert ? (verwendung.get(kuerzelSchluessel(e.gespeichert)) ?? 0) : 0);

  function aendere(id: number, teil: Partial<Bezahlstufe>) {
    setListe((alt) => alt.map((e) => (e.id === id ? { ...e, ...teil } : e)));
    setFehler('');
  }

  function verschiebe(index: number, richtung: -1 | 1) {
    setListe((alt) => {
      const neu = [...alt];
      [neu[index], neu[index + richtung]] = [neu[index + richtung], neu[index]];
      return neu;
    });
  }

  function hinzufuegen() {
    const id = naechsteId++;
    setListe((alt) => [...alt, { id, gespeichert: null, kuerzel: '', titel: '', kurz: '', farbe: WEISS, bezahlt: false }]);
    setNeueId(id);
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    let geprueft: Bezahlstufe[];
    try {
      geprueft = pruefeBezahlstufen(liste);
    } catch (grund) {
      return setFehler(grund instanceof Error ? grund.message : 'Ungültige Eingabe.');
    }
    setSpeichert(true);
    try {
      // Das bisherige Kürzel mitschicken, damit der Server die Aufträge umstellen kann.
      await onSpeichern(geprueft.map((s, i) => ({ ...s, vorher: liste[i].gespeichert })));
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.');
      setSpeichert(false);
    }
  }

  return (
    <Dialog
      titel="Bezahlstufen einstellen"
      untertitel="Gespeichert wird im Auftrag das Kürzel – wie bisher in der Spalte bez. der Excel-Tabelle."
      klasse="stufendialog"
      onSchliessen={onSchliessen}
    >
      <form onSubmit={(e) => void absenden(e)} className="formular">
        <ol className="stufenliste">
          {liste.map((e, i) => {
            const anzahl = anzahlIn(e);
            const neuesKuerzel =
              anzahl > 0 && e.kuerzel.trim() !== '' && kuerzelSchluessel(e.kuerzel) !== kuerzelSchluessel(e.gespeichert ?? '');
            return (
              <li key={e.id} className="stufenkarte">
                <div className="stufenkopf">
                  <BezMarke stufe={{ ...e, kurz: e.kurz.trim() || e.titel.trim() || e.kuerzel || 'neu' }} />
                  {i === 0 && <span className="stufenhinweis">Vorgabe für neue Aufträge</span>}
                  {anzahl > 0 && !neuesKuerzel && (
                    <span className="stufenhinweis">
                      in {ganzzahl(anzahl)} {anzahl === 1 ? 'Auftrag' : 'Aufträgen'}
                    </span>
                  )}
                  {neuesKuerzel && (
                    <span className="stufenhinweis wichtig">
                      {`„${e.gespeichert}“ wird in ${ganzzahl(anzahl)} ${anzahl === 1 ? 'Auftrag' : 'Aufträgen'} zu „${e.kuerzel.trim()}“`}
                    </span>
                  )}
                  <div className="stufenaktionen">
                    <button
                      type="button"
                      className="knopf nur-icon klein"
                      onClick={() => verschiebe(i, -1)}
                      disabled={i === 0}
                      aria-label="Nach oben"
                      title="Nach oben"
                    >
                      <IconHoch />
                    </button>
                    <button
                      type="button"
                      className="knopf nur-icon klein"
                      onClick={() => verschiebe(i, 1)}
                      disabled={i === liste.length - 1}
                      aria-label="Nach unten"
                      title="Nach unten"
                    >
                      <IconRunter />
                    </button>
                    <button
                      type="button"
                      className="knopf nur-icon klein gefahr"
                      onClick={() => setListe((alt) => alt.filter((x) => x.id !== e.id))}
                      disabled={anzahl > 0 || liste.length === 1}
                      aria-label="Stufe entfernen"
                      title={
                        anzahl > 0
                          ? 'Steht noch in Aufträgen und kann daher nicht entfernt werden'
                          : 'Stufe entfernen'
                      }
                    >
                      <IconMuell />
                    </button>
                  </div>
                </div>

                <div className="stufenfelder">
                  <label className="feld">
                    <span>Kürzel</span>
                    <input
                      value={e.kuerzel}
                      onChange={(ev) => aendere(e.id, { kuerzel: ev.target.value })}
                      maxLength={10}
                      autoFocus={e.id === neueId}
                      placeholder="z. B. 0bt"
                    />
                  </label>
                  <label className="feld">
                    <span>Bezeichnung im Auftrag</span>
                    <input
                      value={e.titel}
                      onChange={(ev) => aendere(e.id, { titel: ev.target.value })}
                      maxLength={60}
                      placeholder="z. B. offen – Teilzahlung"
                    />
                  </label>
                  <label className="feld">
                    <span>Text in der Liste</span>
                    <input
                      value={e.kurz}
                      onChange={(ev) => aendere(e.id, { kurz: ev.target.value })}
                      maxLength={20}
                      placeholder={e.titel || 'kurz'}
                    />
                  </label>
                  <label className="auswahlpille stufenbezahlt">
                    <input type="checkbox" checked={e.bezahlt} onChange={(ev) => aendere(e.id, { bezahlt: ev.target.checked })} />
                    zählt als bezahlt
                  </label>
                </div>

                <div className="farbwahl" role="group" aria-label={`Farbe für ${e.kuerzel || 'die neue Stufe'}`}>
                  {FARBEN.map((f) => (
                    <button
                      key={f.wert}
                      type="button"
                      className="farbfeld"
                      style={{ background: f.wert }}
                      aria-label={f.name}
                      aria-pressed={e.farbe === f.wert}
                      title={f.name}
                      onClick={() => aendere(e.id, { farbe: f.wert })}
                    />
                  ))}
                  <label
                    className="farbfeld eigene"
                    title="Eigene Farbe wählen"
                    aria-pressed={!FARBEN.some((f) => f.wert === e.farbe)}
                    style={FARBEN.some((f) => f.wert === e.farbe) ? undefined : { background: e.farbe }}
                  >
                    <input
                      type="color"
                      value={e.farbe}
                      onChange={(ev) => aendere(e.id, { farbe: ev.target.value })}
                      aria-label="Eigene Farbe"
                    />
                    <span aria-hidden="true">+</span>
                  </label>
                </div>
              </li>
            );
          })}
        </ol>

        <button type="button" className="knopf hinzufuegen" onClick={hinzufuegen} disabled={liste.length >= MAX_STUFEN}>
          <IconPlus /> Stufe hinzufügen
        </button>
        <p className="feldhinweis">
          Nur Stufen mit „zählt als bezahlt“ gelten als bezahlt, alle anderen zählen bei den Summen und beim Filter
          „Offen“ als offen. Ein geändertes Kürzel wird beim Speichern in alle Aufträge dieser Stufe übernommen.
          Stufen, die schon in Aufträgen stehen, lassen sich nicht entfernen.
        </p>

        {fehler && (
          <p className="fehlermeldung" role="alert">
            {fehler}
          </p>
        )}
        <footer className="dialogfuss">
          <span />
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={onSchliessen}>
              Abbrechen
            </button>
            <button type="submit" className="knopf primaer" disabled={speichert}>
              Speichern
            </button>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}

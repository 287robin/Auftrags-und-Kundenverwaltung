// Kunde ändern oder löschen. Neue Kunden werden im Auftragsdialog angelegt.

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Kunde, KundeEingabe } from '../../shared/types.ts';
import { ganzzahl } from '../format.ts';
import { Dialog } from './Dialog.tsx';

interface Props {
  kunde: Kunde;
  /** Zahl seiner Aufträge; sie werden beim Löschen mitgelöscht. */
  auftraege: number;
  onSpeichern: (eingabe: KundeEingabe) => Promise<void>;
  onLoeschen: () => Promise<void>;
  onSchliessen: () => void;
}

export function KundeDialog({ kunde, auftraege, onSpeichern, onLoeschen, onSchliessen }: Props) {
  const [name, setName] = useState(kunde.name);
  const [telefon, setTelefon] = useState(kunde.telefon);
  const [notiz, setNotiz] = useState(kunde.notiz);
  const [fehler, setFehler] = useState('');
  const [speichert, setSpeichert] = useState(false);
  const [loeschenBestaetigen, setLoeschenBestaetigen] = useState(false);
  const auftraegeText = auftraege === 1 ? 'seinem Auftrag' : `seinen ${ganzzahl(auftraege)} Aufträgen`;

  async function loeschen() {
    if (!loeschenBestaetigen) return setLoeschenBestaetigen(true);
    setSpeichert(true);
    try {
      await onLoeschen();
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Löschen fehlgeschlagen.');
      setSpeichert(false);
    }
  }

  async function absenden(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setFehler('Bitte einen Namen eingeben.');
    setSpeichert(true);
    try {
      await onSpeichern({ name, telefon, notiz });
      onSchliessen();
    } catch (grund) {
      setFehler(grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.');
      setSpeichert(false);
    }
  }

  return (
    <Dialog titel="Kunde bearbeiten" onSchliessen={onSchliessen}>
      <form onSubmit={(e) => void absenden(e)} className="formular">
        <label className="feld">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} data-startfokus maxLength={200} />
        </label>
        <label className="feld">
          <span>Telefon</span>
          <input value={telefon} onChange={(e) => setTelefon(e.target.value)} inputMode="tel" maxLength={100} />
        </label>
        <label className="feld">
          <span>Notiz</span>
          <textarea value={notiz} onChange={(e) => setNotiz(e.target.value)} rows={3} maxLength={2000} />
        </label>

        {loeschenBestaetigen && auftraege > 0 && (
          <p className="fehlermeldung" role="alert">
            Der Kunde wird mit {auftraegeText} gelöscht. Vorher wird eine Sicherung der Daten angelegt.
          </p>
        )}
        {fehler && (
          <p className="fehlermeldung" role="alert">
            {fehler}
          </p>
        )}
        <footer className="dialogfuss">
          <button type="button" className="knopf gefahr" onClick={() => void loeschen()} disabled={speichert}>
            {loeschenBestaetigen ? 'Wirklich löschen?' : 'Löschen'}
          </button>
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

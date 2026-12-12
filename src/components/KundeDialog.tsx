// Kunde anlegen oder ändern.

import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Kunde, KundeEingabe } from '../../shared/types.ts';
import { Dialog } from './Dialog.tsx';

interface Props {
  kunde?: Kunde;
  onSpeichern: (eingabe: KundeEingabe) => Promise<void>;
  onSchliessen: () => void;
}

export function KundeDialog({ kunde, onSpeichern, onSchliessen }: Props) {
  const [name, setName] = useState(kunde?.name ?? '');
  const [telefon, setTelefon] = useState(kunde?.telefon ?? '');
  const [notiz, setNotiz] = useState(kunde?.notiz ?? '');
  const [fehler, setFehler] = useState('');
  const [speichert, setSpeichert] = useState(false);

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
    <Dialog titel={kunde ? 'Kunde bearbeiten' : 'Neuer Kunde'} onSchliessen={onSchliessen}>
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
              {kunde ? 'Speichern' : 'Kunde anlegen'}
            </button>
          </div>
        </footer>
      </form>
    </Dialog>
  );
}

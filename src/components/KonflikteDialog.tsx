// Einträge, die hier und auf einem anderen Gerät verschieden geändert wurden.
// Der Abgleich entscheidet das nie selbst: Hier wählt man je Feld, welcher
// Stand gilt. Bis dahin bleibt der Eintrag auf beiden Seiten, wie er ist.

import { useEffect, useState } from 'react';
import type { AbgleichStatus, KonfliktAnzeige, KonfliktWahl } from '../../shared/abgleich.ts';
import { api } from '../api.ts';
import { Dialog } from './Dialog.tsx';

interface Props {
  onStatus: (s: AbgleichStatus) => void;
  /** Daten hier wurden geändert: neu laden */
  onDatenNeu: () => void;
  onSchliessen: () => void;
}

const fehlertext = (grund: unknown) => (grund instanceof Error ? grund.message : 'Das hat nicht geklappt.');

function Konflikt({ k, onLoesen }: { k: KonfliktAnzeige; onLoesen: (wahl: KonfliktWahl) => Promise<void> }) {
  const [wahl, setWahl] = useState<Record<string, 'lokal' | 'cloud'>>({});
  const [arbeitet, setArbeitet] = useState(false);
  const vollstaendig = k.felder.every((f) => wahl[f.feld]);

  async function loese(w: KonfliktWahl) {
    setArbeitet(true);
    try {
      await onLoesen(w);
    } finally {
      setArbeitet(false);
    }
  }

  return (
    <li className="konflikt">
      <h3>{k.titel}</h3>
      {k.typ === 'felder' ? (
        <>
          <table className="konflikt-felder">
            <thead>
              <tr>
                <th>Feld</th>
                <th>Auf diesem Gerät</th>
                <th>Auf dem anderen Gerät</th>
              </tr>
            </thead>
            <tbody>
              {k.felder.map((f) => (
                <tr key={f.feld}>
                  <th scope="row">{f.titel}</th>
                  {(['lokal', 'cloud'] as const).map((seite) => (
                    <td key={seite}>
                      <label className={`konflikt-wert${wahl[f.feld] === seite ? ' gewaehlt' : ''}`}>
                        <input
                          type="radio"
                          name={`${k.uid}-${f.feld}`}
                          checked={wahl[f.feld] === seite}
                          onChange={() => setWahl((w) => ({ ...w, [f.feld]: seite }))}
                          disabled={arbeitet}
                        />
                        <span>{seite === 'lokal' ? f.lokal : f.cloud}</span>
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="knopfgruppe">
            <button
              type="button"
              className="knopf primaer"
              disabled={!vollstaendig || arbeitet}
              onClick={() => void loese(wahl)}
            >
              Auswahl übernehmen
            </button>
          </div>
        </>
      ) : k.typ === 'geloescht_dort' ? (
        <>
          <p>Auf einem anderen Gerät gelöscht, hier aber inzwischen geändert.</p>
          <div className="knopfgruppe">
            <button type="button" className="knopf gefahr" disabled={arbeitet} onClick={() => void loese('loeschen')}>
              Auch hier löschen
            </button>
            <button type="button" className="knopf primaer" disabled={arbeitet} onClick={() => void loese('behalten')}>
              Behalten
            </button>
          </div>
        </>
      ) : (
        <>
          <p>Hier gelöscht, auf einem anderen Gerät aber inzwischen geändert.</p>
          <div className="knopfgruppe">
            <button type="button" className="knopf gefahr" disabled={arbeitet} onClick={() => void loese('loeschen')}>
              Überall löschen
            </button>
            <button type="button" className="knopf primaer" disabled={arbeitet} onClick={() => void loese('wiederherstellen')}>
              Wiederherstellen
            </button>
          </div>
        </>
      )}
    </li>
  );
}

export function KonflikteDialog({ onStatus, onDatenNeu, onSchliessen }: Props) {
  const [konflikte, setKonflikte] = useState<KonfliktAnzeige[] | null>(null);
  const [fehler, setFehler] = useState('');

  useEffect(() => {
    api.konflikte().then(setKonflikte, (g: unknown) => setFehler(fehlertext(g)));
  }, []);

  async function loese(uid: string, wahl: KonfliktWahl) {
    setFehler('');
    try {
      const ergebnis = await api.konfliktLoesen(uid, wahl);
      setKonflikte(ergebnis.konflikte);
      onStatus(ergebnis.status);
      onDatenNeu();
    } catch (g) {
      setFehler(fehlertext(g));
      api.konflikte().then(setKonflikte, () => null);
    }
  }

  return (
    <Dialog
      titel="Verschieden geänderte Einträge"
      untertitel="Bitte je Feld wählen, welcher Stand gilt. Danach gilt er auf allen Geräten."
      klasse="konfliktdialog"
      breit
      onSchliessen={onSchliessen}
    >
      <div className="formular">
        {konflikte == null ? (
          <p className="gruppentext">Wird geladen …</p>
        ) : konflikte.length === 0 ? (
          <p className="gruppentext">Alles entschieden.</p>
        ) : (
          <ul className="konfliktliste">
            {konflikte.map((k) => (
              <Konflikt key={k.uid} k={k} onLoesen={(w) => loese(k.uid, w)} />
            ))}
          </ul>
        )}
        {fehler && (
          <p className="fehlermeldung" role="alert">
            {fehler}
          </p>
        )}
        <footer className="dialogfuss">
          <span />
          <button type="button" className="knopf primaer" onClick={onSchliessen}>
            {konflikte?.length ? 'Später entscheiden' : 'Fertig'}
          </button>
        </footer>
      </div>
    </Dialog>
  );
}

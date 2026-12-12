// Abschnitt "Online-Abgleich" der Einstellungen: Projekt eintragen, anmelden,
// Abgleich ein- und ausschalten, Stand und Prüfung ansehen.

import { useState } from 'react';
import type { AbgleichModus, AbgleichStatus, Pruefergebnis } from '../../shared/abgleich.ts';
import { api } from '../api.ts';
import { ganzzahl } from '../format.ts';

interface Props {
  status: AbgleichStatus | null;
  onStatus: (s: AbgleichStatus) => void;
  /** Daten hier wurden ersetzt: neu laden */
  onDatenNeu: () => void;
  onKonflikte: () => void;
}

const MODI: { wert: AbgleichModus; titel: string; text: string }[] = [
  { wert: 'aus', titel: 'Aus', text: 'Kein Abgleich, die Daten bleiben nur auf diesem Rechner.' },
  {
    wert: 'probelauf',
    titel: 'Probelauf',
    text: 'Lädt die Daten hoch und vergleicht sie mit der Cloud. Hier wird dabei nie etwas verändert.',
  },
  {
    wert: 'voll',
    titel: 'Voll',
    text: 'Änderungen gehen in beide Richtungen: Alle angemeldeten Geräte haben dieselben Daten.',
  },
];

const fehlertext = (grund: unknown) => (grund instanceof Error ? grund.message : 'Das hat nicht geklappt.');

const uhrzeit = (iso: string) =>
  new Date(iso).toLocaleString('de-AT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

export function OnlineAbgleich({ status, onStatus, onDatenNeu, onKonflikte }: Props) {
  const [url, setUrl] = useState(status?.url ?? '');
  const [schluessel, setSchluessel] = useState(status?.schluessel ?? '');
  const [email, setEmail] = useState('');
  const [passwort, setPasswort] = useState('');
  const [arbeitet, setArbeitet] = useState<string | null>(null);
  const [fehler, setFehler] = useState('');
  const [pruefung, setPruefung] = useState<Pruefergebnis | null>(null);
  const [uebernahmeFrage, setUebernahmeFrage] = useState(false);

  if (!status) return <p className="gruppentext">Wird geladen …</p>;
  if (status.gesperrt) return <p className="gruppentext">{status.gesperrt}</p>;
  const s = status;

  async function tue(text: string, schritt: () => Promise<void>) {
    setFehler('');
    setArbeitet(text);
    try {
      await schritt();
    } catch (grund) {
      setFehler(fehlertext(grund));
    } finally {
      setArbeitet(null);
    }
  }

  const beschaeftigt = arbeitet != null || s.laeuft;
  const zugangGeaendert = url.trim() !== s.url || schluessel.trim() !== s.schluessel;

  return (
    <>
      <p className="gruppentext">
        Die Daten bleiben auf diesem Rechner und werden zusätzlich in einer eigenen Datenbank (Supabase) abgelegt. So
        arbeiten mehrere Geräte mit denselben Daten. Ohne Internet läuft alles normal weiter; abgeglichen wird, sobald
        die Verbindung wieder da ist.
      </p>

      <div className="feld">
        <span className="feldtitel">Projekt</span>
        <div className="abgleich-zugang">
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://….supabase.co"
            aria-label="Projekt-Adresse"
            spellCheck={false}
            disabled={beschaeftigt || s.modus !== 'aus'}
          />
          <input
            value={schluessel}
            onChange={(e) => setSchluessel(e.target.value)}
            placeholder="Öffentlicher Schlüssel (sb_publishable_…)"
            aria-label="Öffentlicher Schlüssel"
            spellCheck={false}
            disabled={beschaeftigt || s.modus !== 'aus'}
          />
          {zugangGeaendert && (
            <button
              type="button"
              className="knopf primaer"
              disabled={beschaeftigt || !url.trim() || !schluessel.trim()}
              onClick={() => void tue('Wird übernommen …', async () => onStatus(await api.abgleichZugang(url, schluessel)))}
            >
              Übernehmen
            </button>
          )}
        </div>
        <span className="feldhinweis">
          {s.modus !== 'aus'
            ? 'Zum Ändern den Abgleich erst ausschalten.'
            : 'Steht im Supabase-Projekt unter „Project Settings → API“. Der öffentliche Schlüssel allein gibt keinen Zugriff auf die Daten.'}
        </span>
      </div>

      {s.eingerichtet && (
        <div className="feld">
          <span className="feldtitel">Anmeldung</span>
          {s.angemeldet ? (
            <div className="abgleich-zeile">
              <span>
                Angemeldet als <strong>{s.angemeldet}</strong>
              </span>
              <button
                type="button"
                className="knopf leise"
                disabled={arbeitet != null}
                onClick={() => void tue('Wird abgemeldet …', async () => onStatus(await api.abgleichAbmelden()))}
              >
                Abmelden
              </button>
            </div>
          ) : (
            <form
              className="abgleich-zugang"
              onSubmit={(e) => {
                e.preventDefault();
                void tue('Wird angemeldet …', async () => {
                  onStatus(await api.abgleichAnmelden(email, passwort));
                  setPasswort('');
                });
              }}
            >
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="E-Mail-Adresse"
                aria-label="E-Mail-Adresse"
                autoComplete="username"
                disabled={arbeitet != null}
              />
              <input
                type="password"
                value={passwort}
                onChange={(e) => setPasswort(e.target.value)}
                placeholder="Passwort"
                aria-label="Passwort"
                autoComplete="current-password"
                disabled={arbeitet != null}
              />
              <button type="submit" className="knopf primaer" disabled={arbeitet != null || !email.trim() || !passwort}>
                Anmelden
              </button>
            </form>
          )}
          <span className="feldhinweis">
            Einmal je Gerät. Gespeichert wird nur die Anmeldung (verschlüsselt), nie das Passwort.
          </span>
        </div>
      )}

      {s.eingerichtet && s.angemeldet && (
        <fieldset className="feld abgleich-modi" disabled={beschaeftigt}>
          <legend className="feldtitel">Abgleich</legend>
          {MODI.map((m) => (
            <label key={m.wert} className="abgleich-modus">
              <input
                type="radio"
                name="abgleich-modus"
                checked={s.modus === m.wert}
                onChange={() => void tue('Wird umgestellt …', async () => onStatus(await api.abgleichModus(m.wert)))}
              />
              <span>
                <strong>{m.titel}</strong>
                <small>{m.text}</small>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {s.modus !== 'aus' && s.angemeldet && (
        <div className="feld">
          <span className="feldtitel">Stand</span>
          <ul className="abgleich-stand">
            <li>
              {s.laeuft
                ? 'Gleicht gerade ab …'
                : s.zuletzt
                  ? `Zuletzt abgeglichen: ${uhrzeit(s.zuletzt)}`
                  : 'Noch nicht abgeglichen.'}
            </li>
            {s.offen > 0 && <li>{ganzzahl(s.offen)} Änderungen warten aufs Hochladen.</li>}
            {s.pruefung && (
              <li className={s.pruefung.sauber ? 'gut' : 'schlecht'}>
                Prüfung {uhrzeit(s.pruefung.zeit)}: {s.pruefung.text}
                {!s.pruefung.sauber && (
                  <ul>
                    {s.pruefung.abweichungen.slice(0, 10).map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                )}
              </li>
            )}
          </ul>
          {s.konflikte > 0 && (
            <div className="rueckfrage" role="alert">
              <p>
                {s.konflikte === 1
                  ? 'Ein Eintrag wurde hier und auf einem anderen Gerät verschieden geändert.'
                  : `${ganzzahl(s.konflikte)} Einträge wurden hier und auf einem anderen Gerät verschieden geändert.`}{' '}
                Bis zur Entscheidung bleibt hier alles, wie es ist.
              </p>
              <div className="knopfgruppe">
                <button type="button" className="knopf primaer" onClick={onKonflikte}>
                  Ansehen und entscheiden
                </button>
              </div>
            </div>
          )}
          {s.fehler && s.wartet && (
            <p className="abgleich-wartet" role="status">
              {s.fehler}
            </p>
          )}
          {s.fehler && !s.fremdeDaten && !s.wartet && (
            <p className="fehlermeldung" role="alert">
              {s.fehler}
            </p>
          )}
          {s.fremdeDaten && (
            <div className="rueckfrage" role="alertdialog" aria-label="Daten aus der Cloud übernehmen">
              <p>{s.fehler}</p>
              {s.modus === 'voll' &&
                (uebernahmeFrage ? (
                  <>
                    <p>
                      <strong>Alle Kunden und Aufträge auf diesem Gerät werden durch die aus der Cloud ersetzt.</strong>{' '}
                      Vorher wird eine Sicherung im Datenordner angelegt.
                    </p>
                    <div className="knopfgruppe">
                      <button type="button" className="knopf" onClick={() => setUebernahmeFrage(false)} disabled={beschaeftigt}>
                        Abbrechen
                      </button>
                      <button
                        type="button"
                        className="knopf gefahr"
                        disabled={beschaeftigt}
                        onClick={() =>
                          void tue('Daten werden aus der Cloud geholt …', async () => {
                            onStatus(await api.abgleichUebernehmen());
                            setUebernahmeFrage(false);
                            onDatenNeu();
                          })
                        }
                      >
                        Ersetzen und übernehmen
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="knopfgruppe">
                    <button type="button" className="knopf" onClick={() => setUebernahmeFrage(true)} disabled={beschaeftigt}>
                      Daten aus der Cloud übernehmen …
                    </button>
                  </div>
                ))}
            </div>
          )}
          {s.hinweise.length > 0 && (
            <ul className="abgleich-hinweise">
              {s.hinweise.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          )}
          <div className="knopfgruppe">
            <button
              type="button"
              className="knopf"
              disabled={beschaeftigt}
              onClick={() => void tue('Gleicht ab …', async () => onStatus(await api.abgleichJetzt()))}
            >
              Jetzt abgleichen
            </button>
            <button
              type="button"
              className="knopf leise"
              disabled={beschaeftigt || !s.verbunden}
              title="Lädt alles aus der Cloud und vergleicht jeden Eintrag Feld für Feld mit den Daten hier."
              onClick={() =>
                void tue('Jeder Eintrag wird verglichen …', async () => {
                  setPruefung(null);
                  setPruefung(await api.abgleichPruefen());
                })
              }
            >
              Alles einzeln prüfen
            </button>
          </div>
          {pruefung && (
            <div className={`rueckfrage${pruefung.sauber ? ' erfolg' : ''}`} role="status">
              <p>{pruefung.text}</p>
              {pruefung.abweichungen.length > 0 && (
                <ul>
                  {pruefung.abweichungen.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {arbeitet && (
        <p className="gruppentext" role="status">
          {arbeitet}
        </p>
      )}
      {fehler && (
        <p className="fehlermeldung" role="alert">
          {fehler}
        </p>
      )}
    </>
  );
}

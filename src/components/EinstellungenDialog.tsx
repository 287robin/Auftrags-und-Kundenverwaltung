// Einstellungen, erreichbar über das Zahnrad unten in der Seitenleiste.
// Weitere Abschnitte kommen hier als eigene <section> dazu.

import type { AbgleichStatus } from '../../shared/abgleich.ts';
import type { Speicherort } from '../../shared/types.ts';
import { BEREICHE, KENNZAHLEN } from '../kennzahlen.ts';
import type { Ausgeblendet, Bereich } from '../kennzahlen.ts';
import type { Theme } from '../theme.ts';
import { THEMES } from '../theme.ts';
import { DatenEinstellungen } from './DatenEinstellungen.tsx';
import { Dialog } from './Dialog.tsx';
import { IconAktualisieren, IconDatenbank, IconKontrast, IconTrend, IconWolke } from './Icons.tsx';
import { OnlineAbgleich } from './OnlineAbgleich.tsx';
import { ProgrammEinstellungen } from './Updates.tsx';
import type { ProgrammZustand } from './Updates.tsx';

interface Props {
  theme: Theme;
  onTheme: (theme: Theme) => void;
  ausgeblendet: Ausgeblendet;
  onKennzahl: (bereich: Bereich, id: string, sichtbar: boolean) => void;
  speicher: Speicherort | null;
  onSpeicher: (s: Speicherort) => void;
  auftraege: number;
  onDatenNeu: () => void;
  programm: ProgrammZustand;
  abgleich: AbgleichStatus | null;
  onAbgleich: (s: AbgleichStatus) => void;
  onKonflikte: () => void;
  onSchliessen: () => void;
}

/** Verkleinerte Skizze der Oberfläche in den Farben des jeweiligen Schemas. */
function Vorschau({ theme }: { theme: Theme }) {
  return (
    <span className="themevorschau" data-theme={theme} aria-hidden="true">
      <span className="tv-seite">
        <span className="tv-logo" />
        <span className="tv-nav aktiv" />
        <span className="tv-nav" />
        <span className="tv-zahnrad" />
      </span>
      <span className="tv-haupt">
        <span className="tv-titel" />
        <span className="tv-karten">
          <span className="tv-karte" />
          <span className="tv-karte akzent" />
          <span className="tv-karte" />
        </span>
        <span className="tv-tabelle" />
      </span>
    </span>
  );
}

export function EinstellungenDialog({
  theme,
  onTheme,
  ausgeblendet,
  onKennzahl,
  speicher,
  onSpeicher,
  auftraege,
  onDatenNeu,
  programm,
  abgleich,
  onAbgleich,
  onKonflikte,
  onSchliessen,
}: Props) {
  return (
    <Dialog titel="Einstellungen" klasse="einstellungsdialog" onSchliessen={onSchliessen}>
      <div className="formular">
        <section className="formgruppe" aria-labelledby="titel-darstellung">
          <h3 className="gruppentitel" id="titel-darstellung">
            <IconKontrast /> Darstellung
          </h3>
          <div className="themewahl" role="radiogroup" aria-labelledby="titel-darstellung">
            {THEMES.map((t) => (
              <label key={t.wert} className="themekarte">
                <input
                  type="radio"
                  name="theme"
                  value={t.wert}
                  checked={theme === t.wert}
                  onChange={() => onTheme(t.wert)}
                  data-startfokus={theme === t.wert}
                />
                <Vorschau theme={t.wert} />
                <span className="themetext">
                  <strong>{t.titel}</strong>
                  <small>{t.beschreibung}</small>
                </span>
              </label>
            ))}
          </div>
        </section>

        <section className="formgruppe" aria-labelledby="titel-kennzahlen">
          <h3 className="gruppentitel" id="titel-kennzahlen">
            <IconTrend /> Kennzahlen <small>Karten über den Tabellen</small>
          </h3>
          {BEREICHE.map((b) => (
            <fieldset key={b.wert} className="kennzahlwahl">
              <legend>{b.titel}</legend>
              <div className="kennzahlwahl-optionen">
                {KENNZAHLEN[b.wert].map((k) => (
                  <label key={k.id} className="auswahlpille">
                    <input
                      type="checkbox"
                      checked={!ausgeblendet[b.wert].includes(k.id)}
                      onChange={(e) => onKennzahl(b.wert, k.id, e.target.checked)}
                    />
                    {k.titel}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </section>

        <section className="formgruppe" aria-labelledby="titel-daten">
          <h3 className="gruppentitel" id="titel-daten">
            <IconDatenbank /> Daten &amp; Speichern
          </h3>
          <DatenEinstellungen
            speicher={speicher}
            onSpeicher={onSpeicher}
            auftraege={auftraege}
            onDatenNeu={onDatenNeu}
          />
        </section>

        <section className="formgruppe" aria-labelledby="titel-abgleich">
          <h3 className="gruppentitel" id="titel-abgleich">
            <IconWolke /> Online-Abgleich <small>mehrere Geräte, gleiche Daten</small>
          </h3>
          <OnlineAbgleich status={abgleich} onStatus={onAbgleich} onDatenNeu={onDatenNeu} onKonflikte={onKonflikte} />
        </section>

        {programm.info?.fenster && (
          <section className="formgruppe" aria-labelledby="titel-programm">
            <h3 className="gruppentitel" id="titel-programm">
              <IconAktualisieren /> Programm &amp; Updates
            </h3>
            <ProgrammEinstellungen programm={programm} />
          </section>
        )}

        <footer className="dialogfuss">
          <span />
          <button type="button" className="knopf primaer" onClick={onSchliessen}>
            Fertig
          </button>
        </footer>
      </div>
    </Dialog>
  );
}

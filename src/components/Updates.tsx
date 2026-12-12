// Version und Updates des Programmfensters: ein Hinweis in der Kopfleiste,
// sobald eine neue Version bereitsteht, und der Abschnitt "Programm" in den
// Einstellungen. Im Browser (npm start) gibt es keine Updates; dort bleibt beides leer.

import { useCallback, useEffect, useState } from 'react';
import type { Programminfo, Updatestand } from '../../shared/types.ts';
import { api } from '../api.ts';
import { IconAktualisieren, IconHerunterladen } from './Icons.tsx';

type Schritt = 'suchen' | 'laden' | 'installieren';

export interface ProgrammZustand {
  info: Programminfo | null;
  tue: (schritt: Schritt) => void;
  /** Stand sofort neu abfragen */
  aktualisiere: () => void;
  /** Das Programm startet gerade für das Update neu */
  installiert: boolean;
}

/**
 * Fragt den Stand regelmäßig ab: bis zur ersten Suche und beim Suchen oder
 * Herunterladen jede Sekunde, sonst jede Minute.
 */
export function useProgramm(): ProgrammZustand {
  const [info, setInfo] = useState<Programminfo | null>(null);
  const [installiert, setInstalliert] = useState(false);
  const laden = useCallback(() => {
    api.programm().then(setInfo, () => null);
  }, []);
  const zustand = info?.update?.zustand;

  useEffect(laden, [laden]);
  useEffect(() => {
    if (!info?.update) return;
    const eilig = zustand === 'bereit' || zustand === 'sucht' || zustand === 'laedt';
    const uhr = window.setInterval(laden, eilig ? 1000 : 60_000);
    return () => window.clearInterval(uhr);
  }, [info?.update, zustand, laden]);

  const tue = useCallback((schritt: Schritt) => {
    if (schritt === 'installieren') setInstalliert(true);
    api.update(schritt).then(setInfo, () => {
      setInstalliert(false);
      laden();
    });
  }, [laden]);

  return { info, tue, aktualisiere: laden, installiert };
}

/** Kurzer Hinweis in der Kopfleiste, nur wenn es etwas zu tun gibt */
export function UpdateHinweis({ programm }: { programm: ProgrammZustand }) {
  const u = programm.info?.update;
  if (!u || !u.neueVersion) return null;
  if (programm.installiert) {
    return (
      <span className="speicherstand" role="status">
        Wird aktualisiert …
      </span>
    );
  }
  if (u.zustand === 'verfuegbar') {
    return (
      <button
        type="button"
        className="knopf updateknopf"
        onClick={() => programm.tue('laden')}
        title={`Version ${u.neueVersion} herunterladen${u.notiz ? `\n\n${u.notiz}` : ''}`}
      >
        <IconHerunterladen /> Update {u.neueVersion}
      </button>
    );
  }
  if (u.zustand === 'laedt') {
    return (
      <span className="speicherstand" role="status">
        Update wird geladen … {u.prozent ?? 0} %
      </span>
    );
  }
  if (u.zustand === 'geladen') {
    return (
      <button
        type="button"
        className="knopf primaer"
        onClick={() => programm.tue('installieren')}
        title="Das Programm startet kurz neu. Alle Daten bleiben erhalten."
      >
        <IconAktualisieren /> Neu starten und aktualisieren
      </button>
    );
  }
  return null;
}

function standText(u: Updatestand): string {
  switch (u.zustand) {
    case 'bereit':
      return 'Das Programm sucht kurz nach dem Start und dann alle vier Stunden nach Updates.';
    case 'sucht':
      return 'Sucht nach Updates …';
    case 'aktuell':
      return `Das Programm ist auf dem neuesten Stand${
        u.geprueft ? ` (geprüft ${new Date(u.geprueft).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })})` : ''
      }.`;
    case 'verfuegbar':
      return `Version ${u.neueVersion} ist verfügbar.`;
    case 'laedt':
      return `Version ${u.neueVersion} wird heruntergeladen … ${u.prozent ?? 0} %`;
    case 'geladen':
      return `Version ${u.neueVersion} ist bereit. Das Programm startet dafür kurz neu, alle Daten bleiben erhalten. Sonst wird sie beim nächsten Beenden installiert.`;
    case 'fehler':
      return u.fehler ?? 'Die Suche nach Updates hat nicht geklappt.';
  }
}

/** Abschnitt "Programm" der Einstellungen */
export function ProgrammEinstellungen({ programm }: { programm: ProgrammZustand }) {
  const { info, aktualisiere } = programm;
  useEffect(aktualisiere, [aktualisiere]);
  if (!info) return null;
  const u = info.update;
  return (
    <>
      <p className="gruppentext">Version {info.version}</p>
      {!u ? (
        <p className="feldhinweis">Für diese Ausgabe des Programms sind keine Updates eingerichtet.</p>
      ) : (
        <>
          <p className="gruppentext" role="status">
            {programm.installiert ? 'Wird aktualisiert …' : standText(u)}
          </p>
          {u.fehler && u.zustand !== 'fehler' && (
            <p className="fehlermeldung" role="alert">
              {u.fehler}
            </p>
          )}
          {u.notiz && (u.zustand === 'verfuegbar' || u.zustand === 'geladen') && (
            <div className="rueckfrage">
              <p className="updatenotiz">{u.notiz}</p>
            </div>
          )}
          <div className="knopfgruppe">
            {u.zustand === 'verfuegbar' ? (
              <button type="button" className="knopf primaer" onClick={() => programm.tue('laden')}>
                <IconHerunterladen /> Version {u.neueVersion} herunterladen
              </button>
            ) : u.zustand === 'geladen' ? (
              <button
                type="button"
                className="knopf primaer"
                onClick={() => programm.tue('installieren')}
                disabled={programm.installiert}
              >
                <IconAktualisieren /> Neu starten und aktualisieren
              </button>
            ) : (
              <button
                type="button"
                className="knopf"
                onClick={() => programm.tue('suchen')}
                disabled={u.zustand === 'sucht' || u.zustand === 'laedt'}
              >
                <IconAktualisieren /> Nach Updates suchen
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

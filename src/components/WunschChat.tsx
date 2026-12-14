// Wunsch-Chat: kleines Fenster unten links. Benutzer schreiben oder diktieren
// Wünsche ans Programm; die KI fragt bei Bedarf nach und reicht den Wunsch zur
// Freigabe beim Inhaber ein (server/wunsch.ts). Der Verlauf bleibt erhalten,
// solange das Programm läuft, auch wenn das Fenster zwischendurch zu ist.

import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { api } from '../api.ts';
import type { WunschEintrag, WunschStatus } from '../../shared/types.ts';
import { IconMikrofon, IconSchliessen, IconSenden } from './Icons.tsx';
import { TASTEN_HINWEIS, tasteSendet } from '../wunschTasten.ts';

// Grenzen wie in der Edge Function (supabase/functions/_shared/wunsch.ts)
const MAX_ZEICHEN = 2000;
const MAX_EINTRAEGE = 30;

const BEGRUESSUNG =
  'Hallo! Was können wir am Programm verbessern? Beschreiben Sie Ihren Wunsch oder Ihre Idee, gern auch per Mikrofon.';

interface Props {
  offen: boolean;
  status: WunschStatus;
  onSchliessen: () => void;
}

export function WunschChat({ offen, status, onSchliessen }: Props) {
  const [verlauf, setVerlauf] = useState<WunschEintrag[]>([]);
  const [entwurf, setEntwurf] = useState('');
  const [wartet, setWartet] = useState(false);
  const [fehler, setFehler] = useState('');
  const [eingereicht, setEingereicht] = useState(false);
  const [diktatHinweis, setDiktatHinweis] = useState(false);
  const feld = useRef<HTMLTextAreaElement>(null);
  const liste = useRef<HTMLOListElement>(null);

  const zuLang = verlauf.length >= MAX_EINTRAEGE - 1;
  const gesperrt = wartet || eingereicht || zuLang;

  useEffect(() => {
    if (offen) feld.current?.focus();
  }, [offen]);

  // Neue Nachrichten und der Hinweis „schreibt …“ bleiben sichtbar.
  useEffect(() => {
    const l = liste.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [verlauf, wartet, fehler]);

  useEffect(() => {
    if (!diktatHinweis) return;
    const uhr = window.setTimeout(() => setDiktatHinweis(false), 8000);
    return () => window.clearTimeout(uhr);
  }, [diktatHinweis]);

  async function senden() {
    const text = entwurf.trim();
    if (!text || gesperrt) return;
    const vorher = verlauf;
    const neu: WunschEintrag[] = [...verlauf, { rolle: 'kunde', text }];
    setVerlauf(neu);
    setEntwurf('');
    setFehler('');
    setWartet(true);
    try {
      const a = await api.wunschSenden(neu);
      setVerlauf([...neu, { rolle: 'ki', text: a.antwort }]);
      if (a.eingereicht) setEingereicht(true);
    } catch (f) {
      // Nachricht zurück ins Feld, damit nichts verloren geht
      setVerlauf(vorher);
      setEntwurf(text);
      setFehler(f instanceof Error ? f.message : String(f));
    } finally {
      setWartet(false);
      feld.current?.focus();
    }
  }

  function neuBeginnen() {
    setVerlauf([]);
    setEntwurf('');
    setFehler('');
    setEingereicht(false);
    // Erst nach dem Neuzeichnen: Bis dahin ist das Feld noch gesperrt.
    window.setTimeout(() => feld.current?.focus(), 0);
  }

  async function diktieren() {
    // Das Diktat von Windows schreibt dorthin, wo der Cursor steht.
    feld.current?.focus();
    setFehler('');
    try {
      await api.diktat();
      setDiktatHinweis(true);
    } catch (f) {
      setFehler(f instanceof Error ? f.message : String(f));
    }
  }

  function taste(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (tasteSendet({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing })) {
      e.preventDefault();
      void senden();
    }
  }

  return (
    <section
      className="wunschchat"
      hidden={!offen}
      aria-label="Wünsche und Ideen"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onSchliessen();
      }}
    >
      <header className="wunschchat-kopf">
        <div>
          <h2>Wünsche &amp; Ideen</h2>
          <p>{status.demo ? 'Demo: es wird nichts gesendet' : 'Wird vom Inhaber geprüft'}</p>
        </div>
        {verlauf.length > 0 && !wartet && (
          <button type="button" className="knopf leise wunschchat-neu" onClick={neuBeginnen}>
            Neuer Wunsch
          </button>
        )}
        <button type="button" className="knopf nur-icon klein" onClick={onSchliessen} aria-label="Schließen" title="Schließen (Esc)">
          <IconSchliessen />
        </button>
      </header>

      <ol className="wunschchat-verlauf" ref={liste} aria-live="polite">
        <li className="ki">{BEGRUESSUNG}</li>
        {verlauf.map((e, i) => (
          <li key={i} className={e.rolle}>
            {e.text}
          </li>
        ))}
        {wartet && (
          <li className="ki schreibt" aria-label="Antwort wird geschrieben">
            <span />
            <span />
            <span />
          </li>
        )}
        {eingereicht && <li className="hinweis">✓ Eingereicht. Für einen weiteren Wunsch „Neuer Wunsch“ drücken.</li>}
        {zuLang && !eingereicht && <li className="hinweis">Der Chat ist lang geworden. Bitte „Neuer Wunsch“ drücken.</li>}
      </ol>

      {fehler && (
        <p className="wunschchat-fehler" role="alert">
          {fehler}
        </p>
      )}
      {diktatHinweis && (
        <p className="wunschchat-diktat">Jetzt sprechen, Windows schreibt mit. Beenden mit Windows-Taste + H.</p>
      )}

      <div className="wunschchat-eingabe">
        <textarea
          ref={feld}
          value={entwurf}
          onChange={(e) => setEntwurf(e.target.value)}
          onKeyDown={taste}
          maxLength={MAX_ZEICHEN}
          rows={2}
          placeholder={eingereicht ? 'Eingereicht' : 'Wunsch beschreiben …'}
          disabled={eingereicht || zuLang}
          aria-label="Nachricht"
        />
        {status.diktat && (
          <button
            type="button"
            className="knopf nur-icon klein"
            onClick={() => void diktieren()}
            disabled={eingereicht || zuLang}
            aria-label="Spracheingabe"
            title="Spracheingabe (Windows-Taste + H)"
          >
            <IconMikrofon />
          </button>
        )}
        <button
          type="button"
          className="knopf primaer nur-icon wunschchat-senden"
          onClick={() => void senden()}
          disabled={gesperrt || !entwurf.trim()}
          aria-label="Senden"
          title="Senden (Enter)"
        >
          <IconSenden />
        </button>
      </div>
      <p className="wunschchat-tasten">{TASTEN_HINWEIS}</p>
      <p className="wunschchat-fuss">Nachrichten wertet eine KI (Claude) aus. Bitte keine Kundendaten eingeben.</p>
    </section>
  );
}

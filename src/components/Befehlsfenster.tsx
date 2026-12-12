// Befehlsfenster (Strg+K): Aktionen ausführen und Kunden oder Aufträge suchen,
// ohne erst durch Menüs zu gehen. Pfeiltasten wählen, Enter führt aus, Esc schließt.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { Auftrag, Kunde } from '../../shared/types.ts';
import { datumDe, geld } from '../format.ts';
import type { Zeile } from '../spalten.ts';
import { IconKunden, IconListe, IconSuche } from './Icons.tsx';

export interface Befehl {
  titel: string;
  icon: ReactNode;
  /** Tastenkürzel, das außerhalb des Fensters dasselbe tut (nur Anzeige) */
  taste?: string;
  aktion: () => void;
}

interface Eintrag {
  schluessel: string;
  titel: string;
  meta?: string;
  icon: ReactNode;
  taste?: string;
  ausfuehren: () => void;
}

interface Gruppe {
  titel: string;
  eintraege: Eintrag[];
}

interface Props {
  befehle: Befehl[];
  kunden: Kunde[];
  zeilen: Zeile[];
  onKunde: (kunde: Kunde) => void;
  onAuftrag: (auftrag: Auftrag) => void;
  onSchliessen: () => void;
}

const MAX_KUNDEN = 5;
const MAX_AUFTRAEGE = 6;

function vereinfache(text: string): string {
  return text.toLocaleLowerCase('de').replace(/\s+/g, ' ').trim();
}

/** Jedes Suchwort muss irgendwo im Text vorkommen, die Reihenfolge ist egal. */
function passt(text: string, woerter: string[]): boolean {
  const t = vereinfache(text);
  return woerter.every((w) => t.includes(w));
}

export function Befehlsfenster({ befehle, kunden, zeilen, onKunde, onAuftrag, onSchliessen }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [suche, setSuche] = useState('');
  const [aktiv, setAktiv] = useState(0);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  const auftraegeJeKunde = useMemo(() => {
    const anzahl = new Map<number, number>();
    for (const z of zeilen) anzahl.set(z.a.kundeId, (anzahl.get(z.a.kundeId) ?? 0) + 1);
    return anzahl;
  }, [zeilen]);

  const gruppen = useMemo<Gruppe[]>(() => {
    const woerter = vereinfache(suche).split(' ').filter(Boolean);
    const aktionen: Eintrag[] = befehle
      .filter((b) => passt(b.titel, woerter))
      .map((b) => ({ schluessel: `b:${b.titel}`, titel: b.titel, icon: b.icon, taste: b.taste, ausfuehren: b.aktion }));
    if (woerter.length === 0) return [{ titel: 'Schnellaktionen', eintraege: aktionen }];

    const suchwort = woerter.join(' ');
    const kundenTreffer = kunden
      .filter((k) => passt(`${k.name} ${k.telefon}`, woerter))
      .sort((x, y) => {
        // Wer mit dem Suchwort anfängt, steht oben.
        const vx = vereinfache(x.name).startsWith(suchwort) ? 0 : 1;
        const vy = vereinfache(y.name).startsWith(suchwort) ? 0 : 1;
        return vx - vy || x.name.localeCompare(y.name, 'de');
      })
      .slice(0, MAX_KUNDEN)
      .map<Eintrag>((k) => {
        const n = auftraegeJeKunde.get(k.id) ?? 0;
        return {
          schluessel: `k:${k.id}`,
          titel: k.name,
          meta: [k.telefon, n === 1 ? '1 Auftrag' : `${n} Aufträge`].filter(Boolean).join(' · '),
          icon: <IconKunden />,
          ausfuehren: () => onKunde(k),
        };
      });

    const auftragsTreffer = zeilen
      .filter((z) => passt(`${z.kunde} ${z.a.artikel} ${z.a.bestellung} ${datumDe(z.a.datum)}`, woerter))
      // Neueste zuerst; Aufträge ohne Datum ganz unten.
      .sort((x, y) => (y.a.datum ?? '').localeCompare(x.a.datum ?? '') || y.a.position - x.a.position)
      .slice(0, MAX_AUFTRAEGE)
      .map<Eintrag>((z) => ({
        schluessel: `a:${z.a.id}`,
        titel: z.a.artikel || '(ohne Artikel)',
        meta: [z.kunde, datumDe(z.a.datum), z.b.vkGesamt != null ? geld(z.b.vkGesamt) : ''].filter(Boolean).join(' · '),
        icon: <IconListe />,
        ausfuehren: () => onAuftrag(z.a),
      }));

    return [
      { titel: 'Aktionen', eintraege: aktionen },
      { titel: 'Kunden', eintraege: kundenTreffer },
      { titel: 'Aufträge', eintraege: auftragsTreffer },
    ].filter((g) => g.eintraege.length > 0);
  }, [suche, befehle, kunden, zeilen, auftraegeJeKunde, onKunde, onAuftrag]);

  const liste = useMemo(() => gruppen.flatMap((g) => g.eintraege), [gruppen]);
  const gewaehlt = Math.min(aktiv, liste.length - 1);

  useEffect(() => {
    if (gewaehlt >= 0) document.getElementById(`befehl-${gewaehlt}`)?.scrollIntoView({ block: 'nearest' });
  }, [gewaehlt]);

  function fuehreAus(e: Eintrag | undefined) {
    if (!e) return;
    // Erst schließen, damit ein Dialog, den die Aktion öffnet, nicht unter diesem Fenster liegt.
    onSchliessen();
    e.ausfuehren();
  }

  function taste(e: KeyboardEvent) {
    if (liste.length === 0) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const schritt = e.key === 'ArrowDown' ? 1 : -1;
      setAktiv((gewaehlt + schritt + liste.length) % liste.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      fuehreAus(liste[gewaehlt]);
    }
  }

  let nr = 0;
  return (
    <dialog
      ref={ref}
      className="befehlsfenster"
      aria-label="Befehle und Suche"
      onCancel={(e) => {
        e.preventDefault();
        onSchliessen();
      }}
      // Ein Klick neben das Fenster trifft das <dialog> selbst und schließt es.
      onClick={(e) => {
        if (e.target === e.currentTarget) onSchliessen();
      }}
    >
      <div className="befehlssuche">
        <IconSuche />
        <input
          autoFocus
          value={suche}
          onChange={(e) => {
            setSuche(e.target.value);
            setAktiv(0);
          }}
          onKeyDown={taste}
          placeholder="Befehl eingeben oder Kunde, Artikel suchen …"
          role="combobox"
          aria-expanded="true"
          aria-controls="befehlsliste"
          aria-activedescendant={gewaehlt >= 0 ? `befehl-${gewaehlt}` : undefined}
          spellCheck={false}
        />
        <kbd>Esc</kbd>
      </div>
      <div className="befehlsliste" id="befehlsliste" role="listbox" aria-label="Treffer">
        {gruppen.map((g) => (
          <div key={g.titel} role="group" aria-label={g.titel}>
            <p className="befehlsgruppe">{g.titel}</p>
            {g.eintraege.map((e) => {
              const i = nr++;
              return (
                <div
                  key={e.schluessel}
                  id={`befehl-${i}`}
                  role="option"
                  aria-selected={i === gewaehlt}
                  className={`befehl${i === gewaehlt ? ' aktiv' : ''}`}
                  onMouseMove={() => i !== gewaehlt && setAktiv(i)}
                  onClick={() => fuehreAus(e)}
                >
                  <span className="befehl-icon">{e.icon}</span>
                  <span className="befehl-titel">{e.titel}</span>
                  {e.meta && <span className="befehl-meta">{e.meta}</span>}
                  {i === gewaehlt ? <kbd>↵</kbd> : e.taste && <kbd>{e.taste}</kbd>}
                </div>
              );
            })}
          </div>
        ))}
        {liste.length === 0 && <p className="befehle-leer">Nichts gefunden für „{suche.trim()}“.</p>}
      </div>
    </dialog>
  );
}

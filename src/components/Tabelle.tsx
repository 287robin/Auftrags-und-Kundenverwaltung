// Auftragstabelle mit Sortierung, Filterzeile und Bearbeitung direkt in der Zelle.
// Es werden nur die sichtbaren Zeilen gerendert, damit auch mehrere tausend
// Aufträge flüssig scrollen.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { bezahlstufe, heute, verknuepfePreise } from '../../shared/calc.ts';
import type { Auftrag, AuftragEingabe } from '../../shared/types.ts';
import type { Sortierung } from '../filter.ts';
import { STANDARD_SORTIERUNG, istStandardSortierung } from '../filter.ts';
import { fuerEingabe, leseZahl } from '../format.ts';
import type { Spalte, Zeile } from '../spalten.ts';
import { IconLink, IconStift } from './Icons.tsx';

const ZEILENHOEHE = 34;
const AKTION_BREITE = 40;
/** Zusätzlich gerenderte Zeilen ober- und unterhalb des sichtbaren Bereichs. */
const PUFFER = 10;

interface Props {
  zeilen: Zeile[];
  spalten: Spalte[];
  sortierung?: Sortierung;
  onSortierung?: (s: Sortierung) => void;
  spaltenFilter?: Record<string, string>;
  onSpaltenFilter?: (spalteId: string, eingabe: string) => void;
  onOeffnen: (a: Auftrag) => void;
  onKunde?: (kundeId: number) => void;
  onAendern: (a: Auftrag, aenderung: Partial<AuftragEingabe>) => Promise<void>;
  leerText: string;
}

/** Übersetzt die Eingabe einer Zelle in die zu speichernde Änderung; undefined = ungültig. */
function alsAenderung(spalte: Spalte, text: string): Partial<AuftragEingabe> | undefined {
  const feld = spalte.feld!;
  if (feld === 'datum') return { datum: text || null };
  if (spalte.art !== 'zahl') return { [feld]: text.trim() };
  const zahl = leseZahl(text);
  if (zahl === undefined) return undefined;
  // Wie im Excel-Makro: Netto- und Bruttopreis ziehen sich gegenseitig nach.
  if (feld === 'vkNetto' || feld === 'vkBrutto') return verknuepfePreise(feld, zahl);
  return { [feld]: zahl };
}

function startwert(spalte: Spalte, a: Auftrag): string {
  const feld = spalte.feld!;
  // Wie im Excel-Makro: Ein leeres Datum wird mit dem heutigen Tag vorbelegt.
  if (feld === 'datum') return a.datum ?? heute();
  const wert = a[feld];
  return typeof wert === 'number' || wert == null ? fuerEingabe(wert) : wert;
}

function Eingabezelle({
  spalte,
  zeile,
  onFertig,
}: {
  spalte: Spalte;
  zeile: Zeile;
  onFertig: (aenderung: Partial<AuftragEingabe> | null) => void;
}) {
  const anfang = startwert(spalte, zeile.a);
  const [text, setText] = useState(anfang);
  const [ungueltig, setUngueltig] = useState(false);
  const erledigt = useRef(false);
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    feld.current?.focus();
    if (spalte.art !== 'datum') feld.current?.select();
  }, [spalte.art]);

  function uebernehmen() {
    if (erledigt.current) return;
    // Ein vorbelegtes Datum (heute) gilt als Änderung, wenn vorher keines eingetragen war.
    const unveraendert = text === anfang && !(spalte.feld === 'datum' && zeile.a.datum == null);
    const aenderung = unveraendert ? null : alsAenderung(spalte, text);
    if (aenderung === undefined) {
      setUngueltig(true);
      return;
    }
    erledigt.current = true;
    onFertig(aenderung);
  }

  function taste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') uebernehmen();
    if (e.key === 'Escape') {
      erledigt.current = true;
      onFertig(null);
    }
  }

  return (
    <input
      ref={feld}
      className={`zelleneingabe${ungueltig ? ' ungueltig' : ''}`}
      type={spalte.art === 'datum' ? 'date' : 'text'}
      inputMode={spalte.art === 'zahl' ? 'decimal' : undefined}
      value={text}
      placeholder={spalte.feld === 'vkGesamtManuell' ? 'automatisch' : undefined}
      aria-label={spalte.titel}
      aria-invalid={ungueltig}
      onChange={(e) => {
        setText(e.target.value);
        setUngueltig(false);
      }}
      onKeyDown={taste}
      onBlur={uebernehmen}
    />
  );
}

function Zellinhalt({ spalte, zeile }: { spalte: Spalte; zeile: Zeile }) {
  const text = spalte.text(zeile);
  if (spalte.id === 'bez' && text) {
    const stufe = bezahlstufe(zeile.a.bez);
    // Unbekannte Einträge zeigen den Text selbst und zählen wie in Excel als offen.
    return stufe ? (
      <span className={`bez ${stufe.status}`} title={`${stufe.kuerzel} · ${stufe.titel}`}>
        {stufe.kurz}
      </span>
    ) : (
      <span className="bez">{zeile.a.bez}</span>
    );
  }
  if (spalte.id === 'artikel' && zeile.a.artikelLink) {
    return (
      <>
        <span className="zelltext">{text}</span>
        <a
          className="artikellink"
          href={zeile.a.artikelLink}
          target="_blank"
          rel="noopener noreferrer"
          title="Artikel beim Lieferanten öffnen"
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <IconLink />
        </a>
      </>
    );
  }
  if (spalte.id === 'vkGesamt' && zeile.a.vkGesamtManuell != null) {
    return (
      <span className="zelltext" title="Von Hand eingetragen, nicht berechnet">
        <span className="handmarke" aria-hidden="true" />
        {text}
      </span>
    );
  }
  return <span className="zelltext">{text}</span>;
}

export function Tabelle({
  zeilen,
  spalten,
  sortierung,
  onSortierung,
  spaltenFilter,
  onSpaltenFilter,
  onOeffnen,
  onKunde,
  onAendern,
  leerText,
}: Props) {
  const rahmen = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [hoehe, setHoehe] = useState(600);
  const [bearbeitung, setBearbeitung] = useState<{ id: number; spalteId: string } | null>(null);
  const [speichert, setSpeichert] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = rahmen.current;
    if (!el) return;
    const beobachter = new ResizeObserver(() => setHoehe(el.clientHeight));
    beobachter.observe(el);
    setHoehe(el.clientHeight);
    return () => beobachter.disconnect();
  }, []);

  // In der Standard-Reihenfolge stehen die neuesten Aufträge unten; die Tabelle
  // beginnt dann wie die Excel-Tabelle am Ende. Nach anderem Sortieren oben.
  // Ändert sich die Zahl der Zeilen (Filter, neuer Auftrag), geht es wieder ans Ende.
  const unten = !sortierung || istStandardSortierung(sortierung);
  useLayoutEffect(() => {
    const el = rahmen.current;
    if (!el) return;
    el.scrollTop = unten ? el.scrollHeight : 0;
    setScrollTop(el.scrollTop);
  }, [sortierung?.spalte, sortierung?.absteigend, unten ? zeilen.length : 0]);

  const breite = AKTION_BREITE + spalten.reduce((summe, s) => summe + s.breite, 0);
  const erste = Math.max(0, Math.floor(scrollTop / ZEILENHOEHE) - PUFFER);
  const letzte = Math.min(zeilen.length, Math.ceil((scrollTop + hoehe) / ZEILENHOEHE) + PUFFER);

  function sortiereNach(spalteId: string) {
    if (!onSortierung) return;
    if (sortierung?.spalte !== spalteId) onSortierung({ spalte: spalteId, absteigend: false });
    else if (!sortierung.absteigend) onSortierung({ spalte: spalteId, absteigend: true });
    else onSortierung(STANDARD_SORTIERUNG);
  }

  async function fertig(zeile: Zeile, aenderung: Partial<AuftragEingabe> | null) {
    setBearbeitung(null);
    if (!aenderung) return;
    setSpeichert(zeile.a.id);
    try {
      await onAendern(zeile.a, aenderung);
    } finally {
      setSpeichert(null);
    }
  }

  const klassen = (s: Spalte, extra = '') =>
    `zelle ${s.art}${s.berechnet ? ' berechnet' : ''}${s.hervorgehoben ? ' hervor' : ''}${
      s.id === 'kunde' ? ' fest-kunde' : ''
    }${extra}`;

  return (
    <div className="tabelle" ref={rahmen} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)} role="table">
      <div className="tabellenkopf" style={{ width: breite }} role="rowgroup">
        <div className="kopfzeile" role="row">
          <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} role="columnheader" />
          {spalten.map((s) => {
            const aktiv = sortierung?.spalte === s.id;
            return (
              <button
                key={s.id}
                type="button"
                role="columnheader"
                aria-sort={aktiv ? (sortierung.absteigend ? 'descending' : 'ascending') : undefined}
                className={klassen(s, aktiv ? ' sortiert' : '')}
                style={{ width: s.breite }}
                title={s.hinweis ? `${s.titel} – ${s.hinweis}` : s.titel}
                onClick={() => sortiereNach(s.id)}
                disabled={!onSortierung}
              >
                <span className="zelltext">{s.titel}</span>
                {aktiv && <span className="sortierpfeil">{sortierung.absteigend ? '▼' : '▲'}</span>}
              </button>
            );
          })}
        </div>
        {onSpaltenFilter && (
          <div className="filterzeile" role="row">
            <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} />
            {spalten.map((s) => (
              <div key={s.id} className={klassen(s)} style={{ width: s.breite }}>
                <input
                  value={spaltenFilter?.[s.id] ?? ''}
                  onChange={(e) => onSpaltenFilter(s.id, e.target.value)}
                  placeholder={s.art === 'zahl' ? 'z. B. >100' : 'Filter'}
                  aria-label={`${s.titel} filtern`}
                  spellCheck={false}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {zeilen.length === 0 ? (
        <div className="tabelle-leer">{leerText}</div>
      ) : (
        <div className="tabellenkoerper" style={{ height: zeilen.length * ZEILENHOEHE, width: breite }} role="rowgroup">
          {zeilen.slice(erste, letzte).map((zeile, i) => {
            const index = erste + i;
            return (
              <div
                key={zeile.a.id}
                role="row"
                className={`zeile${index % 2 ? ' ungerade' : ''}${speichert === zeile.a.id ? ' speichert' : ''}`}
                style={{ top: index * ZEILENHOEHE, height: ZEILENHOEHE }}
              >
                <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} role="cell">
                  <button
                    type="button"
                    className="zeilenknopf"
                    title="Auftrag bearbeiten"
                    aria-label={`Auftrag von ${zeile.kunde} bearbeiten`}
                    onClick={() => onOeffnen(zeile.a)}
                  >
                    <IconStift />
                  </button>
                </div>
                {spalten.map((s) => {
                  const inBearbeitung = bearbeitung?.id === zeile.a.id && bearbeitung.spalteId === s.id;
                  if (inBearbeitung) {
                    return (
                      <div key={s.id} className={klassen(s, ' in-bearbeitung')} style={{ width: s.breite }} role="cell">
                        <Eingabezelle spalte={s} zeile={zeile} onFertig={(aenderung) => void fertig(zeile, aenderung)} />
                      </div>
                    );
                  }
                  if (s.id === 'kunde') {
                    return (
                      <div key={s.id} className={klassen(s)} style={{ width: s.breite }} role="cell">
                        <button
                          type="button"
                          className="kundenlink"
                          title={`${zeile.kunde} – alle Aufträge dieses Kunden anzeigen`}
                          onClick={() => onKunde?.(zeile.a.kundeId)}
                        >
                          {zeile.kunde}
                        </button>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={s.id}
                      role="cell"
                      className={klassen(s, s.feld ? ' editierbar' : '')}
                      style={{ width: s.breite }}
                      title={s.feld ? `${s.text(zeile)}${s.text(zeile) ? ' – ' : ''}Doppelklick zum Ändern` : s.text(zeile)}
                      onDoubleClick={s.feld ? () => setBearbeitung({ id: zeile.a.id, spalteId: s.id }) : undefined}
                    >
                      <Zellinhalt spalte={s} zeile={zeile} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

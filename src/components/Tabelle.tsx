// Auftragstabelle mit Sortierung, Filterzeile und Bearbeitung direkt in der Zelle.
// Es werden nur die sichtbaren Zeilen gerendert, damit auch mehrere tausend
// Aufträge flüssig scrollen. Unten stehen wie in Excel einige freie Zeilen, in
// die sich ein neuer Auftrag direkt eintippen lässt. Ein Klick in eine Zelle
// trägt ein. Ausgewählt wird über die Haken links oder wie in Excel durch
// Ziehen mit gedrückter Maustaste; die Summen der Auswahl stehen dann unten,
// und Entf löscht die ausgewählten Aufträge.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CSSProperties, ClipboardEvent, DragEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { findeStufe, passendeStufen } from '../../shared/bezahlung.ts';
import {
  KEINE_AUSWAHL,
  alsTabText,
  alsZellEingabe,
  zellText,
  auswahlSummen,
  mitBereich,
  ohneBereich,
  summeText,
} from '../auswahl.ts';
import type { Auswahl } from '../auswahl.ts';
import type { Bezahlstufe } from '../../shared/bezahlung.ts';
import { berechne, heute, verknuepfePreise } from '../../shared/calc.ts';
import type { Auftrag, AuftragEingabe } from '../../shared/types.ts';
import type { Sortierung } from '../filter.ts';
import { STANDARD_SORTIERUNG, istStandardSortierung } from '../filter.ts';
import { datumDe, fuerEingabe, ganzzahl, geld, leseZahl } from '../format.ts';
import { BREITE_MAX, BREITE_MIN, IMMER_SICHTBAR, IMMER_VORN, verschiebe } from '../spaltenAnsicht.ts';
import { LEERER_AUFTRAG, istEditierbar, vereine } from '../spalten.ts';
import type { Spalte, Vorschlaege, Zeile } from '../spalten.ts';
import { Radzaehler, beobachteZoom, naechsterZoom, setzeZoom, zoomJetzt } from '../tabellenZoom.ts';
import { BezMarke } from './BezMarke.tsx';
import { Dialog } from './Dialog.tsx';
import { IconEinfuegen, IconKopieren, IconLink, IconMuell, IconSchliessen, IconStift } from './Icons.tsx';
import {
  ablageJetzt,
  beobachteAblage,
  leseZwischenablage,
  merkeKopie,
  merkeZellKopie,
  passtZurAblage,
} from '../ablage.ts';
import { Eintrag, Kontextmenue } from './Kontextmenue.tsx';
import { ersteEntwuerfe, nachAngelegt, neuerEntwurf } from '../freieZeilen.ts';
import type { Entwurf } from '../freieZeilen.ts';
import { SpaltenMenue } from './SpaltenMenue.tsx';
import type { SpaltenAktionen } from './SpaltenMenue.tsx';

const ZEILENHOEHE = 34;
/** Haken und Stift links; .fest-kunde in styles.css rückt um dieselbe Breite ein. */
const AKTION_BREITE = 64;
/** Zusätzlich gerenderte Zeilen ober- und unterhalb des sichtbaren Bereichs. */
const PUFFER = 10;
/** Höchstes Tempo (Pixel je Sekunde), mit dem die Liste beim Ziehen am Rand weiterläuft. */
const ROLLEN_MAX = 2400;
/** Abstand der Schritte dabei in Millisekunden, etwa ein Bild bei 60 Hz */
const ROLL_TAKT = 16;

/** Weiter mit Tab (1), Umschalt+Tab (-1) oder fertig mit Enter bzw. Klick daneben (0) */
type Richtung = 1 | -1 | 0;

/** Eingabe einer Zelle; kundeName gibt es nur in freien Zeilen (Spalte Privat). */
type Aenderung = Partial<AuftragEingabe> & { kundeName?: string };

export interface FreieZeilen {
  bezahlstufen: Bezahlstufe[];
  /** Legt den Auftrag an; null, wenn das nicht geklappt hat (die Meldung zeigt die App). */
  onAnlegen: (werte: Partial<AuftragEingabe>, kundeName: string) => Promise<Auftrag | null>;
  /** Legt kopierte Aufträge als neue an (Strg+V, „Einfügen“ im Rechtsklick-Menü); die Meldung zeigt die App. */
  onEinfuegen?: (kopien: readonly Auftrag[]) => void;
}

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
  /** Löscht nach der Rückfrage der Tabelle (Entf, Papierkorb, Rechtsklick); die App bietet danach „Rückgängig“ an. */
  onLoeschen?: (auftraege: Auftrag[]) => void;
  /** Freie Zeilen am Ende, in die ein neuer Auftrag direkt eingetragen wird */
  freieZeilen?: FreieZeilen;
  vorschlaege?: Vorschlaege;
  /** Stufen zur Auswahl beim Eintragen in "bez."; ohne sie gibt es dort nur die Vorschläge beim Tippen. */
  bezahlstufen?: Bezahlstufe[];
  /** Rechtsklick auf eine Überschrift: umbenennen, ausblenden, einblenden */
  spaltenAktionen?: SpaltenAktionen;
  leerText: string;
}

const KEINE_VORSCHLAEGE: Vorschlaege = {};

/**
 * Legt Text in die Zwischenablage. Über ein kurz eingefügtes Textfeld, weil
 * das anders als navigator.clipboard ohne Erlaubnis des Browsers geht.
 */
function kopiereText(text: string, danach: HTMLElement): boolean {
  const feld = document.createElement('textarea');
  feld.value = text;
  feld.readOnly = true;
  feld.style.position = 'fixed';
  feld.style.opacity = '0';
  document.body.append(feld);
  feld.select();
  const geklappt = document.execCommand('copy');
  feld.remove();
  danach.focus({ preventScroll: true });
  return geklappt;
}

/** Ziehen mit gedrückter Maustaste über Haken oder Zellen */
interface Ziehen {
  /** Auswahl vor dem Ziehen */
  basis: Auswahl;
  anker: number;
  bis: number;
  /** Zeilen kommen dazu (true) oder fallen heraus */
  an: boolean;
  /** In einer Zelle begonnen und noch in derselben Zeile: noch ein Klick */
  wartet?: boolean;
  /** Wo die Maustaste gedrückt wurde */
  x: number;
  y: number;
  /** Die Maus hat sich seitdem merklich bewegt; erst dann läuft die Liste am Rand mit. */
  bewegt?: boolean;
}

function hatEintraege(e: Entwurf): boolean {
  const { eigene = {}, ...werte } = e.werte;
  return (
    e.kunde !== '' ||
    Object.values(werte).some((w) => w != null && w !== '') ||
    Object.values(eigene).some((w) => w !== '')
  );
}

/** Ein Entwurf als Tabellenzeile, damit Formeln wie inkl.EK schon beim Eintippen rechnen. */
function entwurfsZeile(e: Entwurf, bezahlstufen: Bezahlstufe[]): Zeile {
  const a: Auftrag = { ...LEERER_AUFTRAG, ...e.werte, id: e.id, kundeId: 0, position: 0 };
  return { a, kunde: e.kunde, b: berechne(a), stufe: findeStufe(bezahlstufen, a.bez) };
}

/** Übersetzt die Eingabe einer Zelle in die zu speichernde Änderung; undefined = ungültig. */
function alsAenderung(spalte: Spalte, text: string): Aenderung | undefined {
  if (spalte.id === 'kunde') return { kundeName: text.trim().replace(/\s+/g, ' ') };
  if (spalte.eigen) {
    // "" leert die Zelle; die übrigen eigenen Spalten des Auftrags bleiben, wie sie sind.
    if (spalte.art !== 'zahl') return { eigene: { [spalte.id]: text.trim() } };
    const zahl = leseZahl(text);
    return zahl === undefined ? undefined : { eigene: { [spalte.id]: zahl ?? '' } };
  }
  const feld = spalte.feld!;
  if (feld === 'datum') return { datum: text || null };
  if (spalte.art !== 'zahl') return { [feld]: text.trim() };
  const zahl = leseZahl(text);
  if (zahl === undefined) return undefined;
  // Wie im Excel-Makro: Netto- und Bruttopreis ziehen sich gegenseitig nach.
  if (feld === 'vkNetto' || feld === 'vkBrutto') return verknuepfePreise(feld, zahl);
  return { [feld]: zahl };
}

function startwert(spalte: Spalte, zeile: Zeile): string {
  if (spalte.id === 'kunde') return zeile.kunde;
  if (spalte.eigen) {
    const wert = zeile.a.eigene?.[spalte.id];
    return typeof wert === 'number' ? fuerEingabe(wert) : (wert ?? '');
  }
  const feld = spalte.feld!;
  // Wie im Excel-Makro: Ein leeres Datum wird mit dem heutigen Tag vorbelegt.
  if (feld === 'datum') return zeile.a.datum ?? heute();
  const wert = zeile.a[feld];
  return typeof wert === 'number' || wert == null ? fuerEingabe(wert) : wert;
}

function Eingabezelle({
  spalte,
  zeile,
  liste,
  stufen,
  vorgabe,
  onTippen,
  onFertig,
}: {
  spalte: Spalte;
  zeile: Zeile;
  /** id einer datalist mit Vorschlägen */
  liste?: string;
  /** Bezahlstufen für "bez.": Das Feld startet leer, darunter stehen alle Stufen zur Wahl. */
  stufen?: Bezahlstufe[];
  /** Schon getippter Text, der aus der freien Zeile mitgenommen wird */
  vorgabe?: string;
  onTippen?: (text: string) => void;
  onFertig: (aenderung: Aenderung | null, richtung: Richtung) => void;
}) {
  const anfang = startwert(spalte, zeile);
  const mitAuswahl = stufen != null && stufen.length > 0;
  const leerStart = mitAuswahl && vorgabe === undefined;
  const [text, setText] = useState(vorgabe ?? (leerStart ? '' : anfang));
  const [getippt, setGetippt] = useState(vorgabe !== undefined);
  const [ungueltig, setUngueltig] = useState(false);
  /** Mit den Pfeiltasten markierte Stufe der Auswahl */
  const [aktiv, setAktiv] = useState(-1);
  const [nachOben, setNachOben] = useState(false);
  const erledigt = useRef(false);
  const feld = useRef<HTMLInputElement>(null);
  const auswahlListe = useRef<HTMLUListElement>(null);
  const mitVorgabe = useRef(vorgabe !== undefined);
  const listenId = useId();
  const angeboten = useMemo(() => (mitAuswahl ? passendeStufen(stufen, text) : []), [mitAuswahl, stufen, text]);
  const zeigeAuswahl = angeboten.length > 0;

  useEffect(() => {
    feld.current?.focus();
    // Mitgenommener Text bleibt stehen, damit weiteres Tippen ihn nicht ersetzt.
    if (spalte.art !== 'datum' && !mitVorgabe.current) feld.current?.select();
  }, [spalte.art]);

  // Ändert sich der Wert von außen (Brutto nach Netto), solange hier noch nichts getippt wurde.
  useEffect(() => {
    if (!getippt) setText(leerStart ? '' : anfang);
  }, [anfang, getippt, leerStart]);

  // Reicht der Platz unter der Zelle nicht (unten in der Liste), klappt die Auswahl nach oben auf.
  useLayoutEffect(() => {
    const liste = auswahlListe.current;
    const rahmen = feld.current?.closest('.tabelle');
    if (!liste || !rahmen || !feld.current) return;
    const zelle = feld.current.getBoundingClientRect();
    const unten = Math.min(
      rahmen.getBoundingClientRect().bottom,
      rahmen.querySelector('.summenzeile')?.getBoundingClientRect().top ?? Infinity,
    );
    const oben = rahmen.querySelector('.tabellenkopf')?.getBoundingClientRect().bottom ?? 0;
    const hoehe = liste.getBoundingClientRect().height;
    setNachOben(zelle.bottom + hoehe > unten && zelle.top - oben > unten - zelle.bottom);
  }, [zeigeAuswahl]);

  function uebernehmen(richtung: Richtung) {
    if (erledigt.current) return;
    // Ein vorbelegtes Datum (heute) gilt als Änderung, wenn vorher keines eingetragen war.
    // "bez." leer gelassen, ohne etwas zu tippen: Die Stufe bleibt, wie sie war.
    const unveraendert =
      (text === anfang || (leerStart && !getippt)) && !(spalte.feld === 'datum' && zeile.a.datum == null);
    const aenderung = unveraendert ? null : alsAenderung(spalte, text);
    if (aenderung === undefined) {
      setUngueltig(true);
      return;
    }
    erledigt.current = true;
    onFertig(aenderung, richtung);
  }

  /** Eine Stufe der Auswahl übernehmen */
  function waehle(stufe: Bezahlstufe, richtung: Richtung) {
    if (erledigt.current) return;
    erledigt.current = true;
    onFertig(stufe.kuerzel === anfang ? null : alsAenderung(spalte, stufe.kuerzel)!, richtung);
  }

  /** Die mit den Pfeiltasten markierte Stufe, falls es eine gibt */
  const markiert = zeigeAuswahl && aktiv >= 0 && aktiv < angeboten.length ? angeboten[aktiv] : null;

  function taste(e: KeyboardEvent<HTMLInputElement>) {
    if (zeigeAuswahl && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = angeboten.length;
      setAktiv((i) => (e.key === 'ArrowDown' ? (i + 1) % n : i <= 0 ? n - 1 : i - 1));
      return;
    }
    if (e.key === 'Enter') {
      if (markiert) waehle(markiert, 0);
      else uebernehmen(0);
    }
    // Wie in Excel springt Tab in die nächste Zelle der Zeile.
    if (e.key === 'Tab') {
      e.preventDefault();
      const richtung = e.shiftKey ? -1 : 1;
      if (markiert) waehle(markiert, richtung);
      else uebernehmen(richtung);
    }
    if (e.key === 'Escape') {
      erledigt.current = true;
      onFertig(null, 0);
    }
  }

  const eingabe = (
    <input
      ref={feld}
      className={`zelleneingabe${ungueltig ? ' ungueltig' : ''}`}
      type={spalte.art === 'datum' ? 'date' : 'text'}
      inputMode={spalte.art === 'zahl' ? 'decimal' : undefined}
      list={mitAuswahl ? undefined : liste}
      value={text}
      placeholder={
        spalte.feld === 'vkGesamtManuell'
          ? 'automatisch'
          : spalte.id === 'kunde'
            ? 'Name'
            : leerStart
              ? anfang || 'Stufe wählen'
              : undefined
      }
      aria-label={spalte.titel}
      aria-invalid={ungueltig}
      autoComplete={mitAuswahl ? 'off' : undefined}
      role={mitAuswahl ? 'combobox' : undefined}
      aria-autocomplete={mitAuswahl ? 'list' : undefined}
      aria-expanded={mitAuswahl ? zeigeAuswahl : undefined}
      aria-controls={mitAuswahl ? listenId : undefined}
      aria-activedescendant={markiert ? `${listenId}-${aktiv}` : undefined}
      onChange={(e) => {
        setText(e.target.value);
        setGetippt(true);
        setUngueltig(false);
        setAktiv(-1);
        onTippen?.(e.target.value);
      }}
      onKeyDown={taste}
      onBlur={() => uebernehmen(0)}
    />
  );
  if (!mitAuswahl) return eingabe;
  return (
    <div className="vorschlagsanker zellenauswahl">
      {eingabe}
      {zeigeAuswahl && (
        <ul
          ref={auswahlListe}
          className={`vorschlaege stufenauswahl${nachOben ? ' oben' : ''}`}
          id={listenId}
          role="listbox"
          aria-label="Bezahlstufe wählen"
        >
          {angeboten.map((s, i) => (
            <li
              key={s.kuerzel}
              id={`${listenId}-${i}`}
              role="option"
              // Die Stufe, die der Auftrag gerade hat, ist hervorgehoben.
              aria-selected={s.kuerzel === anfang}
              className={i === aktiv ? 'aktiv' : undefined}
            >
              {/* onMouseDown statt onClick, damit die Wahl vor dem Blur des Eingabefelds greift. */}
              <button
                type="button"
                tabIndex={-1}
                title={s.titel}
                onMouseDown={(e) => {
                  e.preventDefault();
                  waehle(s, 0);
                }}
              >
                <BezMarke stufe={s} />
                <small>{s.kuerzel}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Zellinhalt({ spalte, zeile }: { spalte: Spalte; zeile: Zeile }) {
  const text = spalte.text(zeile);
  if (spalte.id === 'bez' && text) {
    return <BezMarke stufe={zeile.stufe} text={zeile.a.bez} />;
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
          // Der Link öffnet den Artikel; eintragen lässt sich daneben in der Zelle.
          onClick={(e) => e.stopPropagation()}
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
  spalten: spaltenEingang,
  sortierung,
  onSortierung,
  spaltenFilter,
  onSpaltenFilter,
  onOeffnen,
  onKunde,
  onAendern,
  onLoeschen,
  freieZeilen,
  vorschlaege = KEINE_VORSCHLAEGE,
  bezahlstufen,
  spaltenAktionen,
  leerText,
}: Props) {
  const rahmen = useRef<HTMLDivElement>(null);
  // Eine Überschrift lässt sich auf eine andere ziehen. Nach dem Loslassen steht
  // die Spalte schon zur Probe am neuen Platz; übernommen wird erst nach der Rückfrage.
  const [gezogen, setGezogen] = useState<{ id: string; ziel: { id: string; links: boolean } | null } | null>(null);
  const [verschiebung, setVerschiebung] = useState<{ id: string; vor: string | null; x: number; y: number } | null>(
    null,
  );
  // Breite ziehen wie in Excel am rechten Rand der Überschrift. Während des
  // Ziehens gilt die Breite nur hier; gespeichert wird beim Loslassen.
  const [breiteLive, setBreiteLive] = useState<{ id: string; breite: number } | null>(null);
  const breiteZiehen = useRef<{ id: string; x: number; breite: number; jetzt: number } | null>(null);
  const spalten = useMemo(() => {
    let liste = spaltenEingang;
    if (verschiebung) {
      const nachId = new Map(liste.map((s) => [s.id, s]));
      liste = verschiebe(
        liste.map((s) => s.id),
        verschiebung.id,
        verschiebung.vor,
      ).map((id) => nachId.get(id)!);
    }
    if (breiteLive) liste = liste.map((s) => (s.id === breiteLive.id ? { ...s, breite: breiteLive.breite } : s));
    return liste;
  }, [spaltenEingang, verschiebung, breiteLive]);
  const listenId = useId();
  /** id der datalist mit den Vorschlägen einer Spalte */
  const liste = (spalteId: string) => (vorschlaege[spalteId]?.length ? `${listenId}-${spalteId}` : undefined);
  // Die Listen können einige hundert Einträge haben; nicht bei jedem Scrollen neu aufbauen.
  const listen = useMemo(
    () =>
      Object.entries(vorschlaege).map(([spalteId, werte]) =>
        werte?.length ? (
          <datalist key={spalteId} id={`${listenId}-${spalteId}`}>
            {werte.map((v) => (
              <option key={v.wert} value={v.wert} label={v.info} />
            ))}
          </datalist>
        ) : null,
      ),
    [vorschlaege, listenId],
  );
  const [scrollTop, setScrollTop] = useState(0);
  const [hoehe, setHoehe] = useState(600);
  const [bearbeitung, setBearbeitung] = useState<{ id: number; spalteId: string } | null>(null);
  const [speichert, setSpeichert] = useState<number | null>(null);
  const [entwuerfe, setEntwuerfe] = useState<Entwurf[]>(ersteEntwuerfe);
  // Während eine freie Zeile angelegt wird, darf weitergetippt werden: der Text
  // wandert in die neue Auftragszeile, eine in der Zeit übernommene Eingabe wird
  // danach gespeichert.
  const [menue, setMenue] = useState<{ spalte: Spalte; x: number; y: number } | null>(null);
  const menueKnopf = useRef<HTMLElement | null>(null);
  /** Rechtsklick auf einen Auftrag oder eine freie Zeile */
  const [zeilenMenue, setZeilenMenue] = useState<ZeilenMenue | null>(null);
  /** Zeilen, nach deren Löschen gerade gefragt wird */
  const [loeschFrage, setLoeschFrage] = useState<Zeile[] | null>(null);
  const koerper = useRef<HTMLDivElement>(null);
  const [auswahl, setAuswahl] = useState<Auswahl>(KEINE_AUSWAHL);
  /** Zeile, von der ein Bereich mit Umschalt+Klick ausgeht */
  const anker = useRef<number | null>(null);
  /**
   * Läuft gerade ein Ziehen mit gedrückter Maustaste: die Auswahl davor, der
   * Anfang und ob Zeilen dazukommen (an) oder herausfallen. Beginnt es in einer
   * Zelle, wartet es, bis die Maus eine andere Zeile erreicht; bis dahin ist es
   * ein Klick zum Eintragen.
   */
  const ziehen = useRef<Ziehen | null>(null);
  /** Nach einem Ziehen über mehrere Zeilen darf der Klick am Ende nichts zum Eintragen öffnen. */
  const klickNachZiehen = useRef(false);
  /** Letzte Mausposition beim Ziehen; am Rand läuft die Liste auch ohne Bewegung weiter. */
  const maus = useRef<{ x: number; y: number } | null>(null);
  /** Nächster Schritt beim Weiterlaufen am Rand */
  const rollUhr = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Zeitpunkt des letzten Schritts; das Tempo hängt so nicht vom Takt ab. */
  const rollZeit = useRef<number | null>(null);
  /** Die Handler dieses Renderns, für die Ereignisse am Fenster und den Takt beim Weiterlaufen */
  const zug = useRef<{ bewege: (e: globalThis.PointerEvent) => void; los: () => void; rolle: () => void } | null>(null);
  const [kopiert, setKopiert] = useState<number | null>(null);
  /** Zelle, deren Wert gerade allein kopiert wurde (Auftrag:Spalte); kurz umrandet */
  const [kopierteZelle, setKopierteZelle] = useState<string | null>(null);
  /** Text der Zwischenablage, gelesen beim Öffnen des Rechtsklick-Menüs; null, solange er gelesen wird */
  const [ablageText, setAblageText] = useState<string | null>(null);
  const leseNummer = useRef(0);
  /** Kopierte Aufträge, die sich als neue einfügen lassen */
  const kopien = useSyncExternalStore(beobachteAblage, ablageJetzt);
  const onEinfuegen = freieZeilen?.onEinfuegen;
  const kannEinfuegen = kopien.length > 0 && onEinfuegen != null;
  const legtAn = useRef(new Set<number>());
  const getippt = useRef<{ id: number; spalteId: string; text: string } | null>(null);
  const nachAnlegen = useRef(new Map<number, Aenderung>());
  // Strg + Mausrad vergrößert die Tabelle wie in Excel. Gezeichnet wird mit
  // CSS-Zoom, gerechnet (welche Zeilen sichtbar sind) mit der vergrößerten Höhe.
  const zoom = useSyncExternalStore(beobachteZoom, zoomJetzt);
  const zeilenhoehe = ZEILENHOEHE * zoom;
  /** Wo die Maus beim Zoomen stand; dieser Punkt bleibt danach an seinem Platz. */
  const zoomPunkt = useRef<{ x: number; y: number; links: number; oben: number; vorher: number } | null>(null);

  useLayoutEffect(() => {
    const el = rahmen.current;
    if (!el) return;
    const beobachter = new ResizeObserver(() => setHoehe(el.clientHeight));
    beobachter.observe(el);
    setHoehe(el.clientHeight);
    return () => beobachter.disconnect();
  }, []);

  useEffect(() => {
    const el = rahmen.current;
    if (!el) return;
    const rad = new Radzaehler();
    function mausrad(e: WheelEvent) {
      if (!e.ctrlKey || !el) return;
      // Sonst vergrößert der Browser die ganze Seite.
      e.preventDefault();
      const richtung = rad.schritt(e.deltaY, e.deltaMode !== WheelEvent.DOM_DELTA_PIXEL);
      const vorher = zoomJetzt();
      const neu = richtung ? naechsterZoom(vorher, richtung) : vorher;
      if (neu === vorher) return;
      const rand = el.getBoundingClientRect();
      // Kommen mehrere Schritte, bevor neu gezeichnet ist, gilt der erste Punkt.
      zoomPunkt.current ??= {
        x: e.clientX - rand.left,
        y: e.clientY - rand.top,
        links: el.scrollLeft,
        oben: el.scrollTop,
        vorher,
      };
      setzeZoom(neu);
    }
    // Nicht passiv, damit preventDefault wirkt.
    el.addEventListener('wheel', mausrad, { passive: false });
    return () => el.removeEventListener('wheel', mausrad);
  }, []);

  useLayoutEffect(() => {
    const el = rahmen.current;
    const p = zoomPunkt.current;
    zoomPunkt.current = null;
    if (!el || !p) return;
    const faktor = zoom / p.vorher;
    el.scrollLeft = (p.links + p.x) * faktor - p.x;
    el.scrollTop = (p.oben + p.y) * faktor - p.y;
    setScrollTop(el.scrollTop);
  }, [zoom]);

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

  // Ohne Spalte "Privat" (Kundenansicht) steht der Kunde schon fest.
  const mitKunde = spalten.some((s) => s.id === 'kunde');
  const freie = freieZeilen ? entwuerfe : [];
  const breite = AKTION_BREITE + spalten.reduce((summe, s) => summe + s.breite, 0);
  const erste = Math.max(0, Math.floor(scrollTop / zeilenhoehe) - PUFFER);
  const letzte = Math.min(zeilen.length, Math.ceil((scrollTop + hoehe) / zeilenhoehe) + PUFFER);

  const summen = useMemo(() => auswahlSummen(zeilen, spalten, auswahl), [zeilen, spalten, auswahl]);
  const anzahlGewaehlt = summen.zeilen.length;
  // In der ersten Textspalte steht, wie viele Zeilen ausgewählt sind.
  const beschriftung = spalten.find((s) => s.art !== 'zahl')?.id;

  useEffect(() => {
    if (kopiert == null) return;
    const uhr = setTimeout(() => setKopiert(null), 2000);
    return () => clearTimeout(uhr);
  }, [kopiert]);

  useEffect(() => {
    if (kopierteZelle == null) return;
    const uhr = setTimeout(() => setKopierteZelle(null), 1500);
    return () => clearTimeout(uhr);
  }, [kopierteZelle]);

  /** Auftragszeile unter dem Mauszeiger; beim Ziehen zählt auch, was über oder unter der Liste liegt. */
  function zeileBei(clientY: number, begrenzen: boolean): Zeile | undefined {
    const oben = koerper.current?.getBoundingClientRect().top;
    if (oben == null || zeilen.length === 0) return undefined;
    const index = Math.floor((clientY - oben) / zeilenhoehe);
    return zeilen[begrenzen ? Math.min(Math.max(index, 0), zeilen.length - 1) : index];
  }

  const markiere = (z: Ziehen) => (z.an ? mitBereich : ohneBereich)(z.basis, zeilen, z.anker, z.bis);

  function zeileDruecken(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const ziel = e.target as HTMLElement;
    // Ein Klick in eine freie Zeile hebt die Auswahl auf, wie ein Klick in eine andere Zelle in Excel.
    if (ziel.closest('.zeile.frei')) {
      anker.current = null;
      ziehen.current = null;
      setAuswahl(KEINE_AUSWAHL);
      return;
    }
    klickNachZiehen.current = false;
    if (ziel.closest('input, a, .zeilenknopf, .vorschlaege')) return;
    const zeile = zeileBei(e.clientY, false);
    if (!zeile) return;
    const id = zeile.a.id;
    if (!ziel.closest('.fest-aktion')) {
      // In einer Zelle: Ein Klick trägt ein. Erst wenn die Maus mit gedrückter
      // Taste eine andere Zeile erreicht, wird wie in Excel ein Bereich
      // ausgewählt; mit Strg zusätzlich zur bisherigen Auswahl.
      ziehen.current = {
        basis: e.ctrlKey || e.metaKey ? auswahl : KEINE_AUSWAHL,
        anker: id,
        bis: id,
        an: true,
        wartet: true,
        x: e.clientX,
        y: e.clientY,
      };
      maus.current = { x: e.clientX, y: e.clientY };
      return;
    }
    // Umschalt+Klick hakt alles vom zuletzt angeklickten Haken bis hier an.
    const z: Ziehen =
      e.shiftKey && anker.current != null
        ? { basis: auswahl, anker: anker.current, bis: id, an: true, x: e.clientX, y: e.clientY }
        : { basis: auswahl, anker: id, bis: id, an: !auswahl.has(id), x: e.clientX, y: e.clientY };
    maus.current = { x: e.clientX, y: e.clientY };
    anker.current = id;
    ziehen.current = z;
    setAuswahl(markiere(z));
  }

  /** Bereich, in dem Auftragszeilen zu sehen sind: unter dem Kopf und über der Summenzeile */
  function sichtbereich(): { oben: number; unten: number } | null {
    const el = rahmen.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const boden = r.top + el.clientTop + el.clientHeight;
    const kopf = el.querySelector('.tabellenkopf')?.getBoundingClientRect().bottom ?? r.top;
    const summen = el.querySelector('.summenzeile')?.getBoundingClientRect().top ?? boden;
    return { oben: Math.max(r.top, kopf), unten: Math.min(boden, summen) };
  }

  /**
   * Markiert bis zur Zeile unter der Maus. Steht sie über oder unter der Liste,
   * gilt die erste oder letzte sichtbare Zeile.
   */
  function folgeMaus(z: Ziehen) {
    const m = maus.current;
    if (!m) return;
    const b = sichtbereich();
    const zeile = zeileBei(b ? Math.min(Math.max(m.y, b.oben), b.unten - 1) : m.y, true);
    if (!zeile || zeile.a.id === z.bis) return;
    if (z.wartet) {
      z.wartet = false;
      klickNachZiehen.current = true;
      anker.current = z.anker;
    }
    z.bis = zeile.a.id;
    setAuswahl(markiere(z));
  }

  // Am Fenster statt an der Liste, damit das Ziehen auch über dem Kopf, unter
  // der Liste und außerhalb des Fensters weitergeht.
  function zeileZiehen(e: globalThis.PointerEvent) {
    const z = ziehen.current;
    if (!z) return;
    // Maustaste losgelassen, ohne dass es hier ankam
    if (!(e.buttons & 1)) {
      lasseZeilenLos();
      return;
    }
    maus.current = { x: e.clientX, y: e.clientY };
    // Leichtes Verwackeln beim Klicken ist noch kein Ziehen.
    if (!z.bewegt && Math.hypot(e.clientX - z.x, e.clientY - z.y) >= 4) z.bewegt = true;
    folgeMaus(z);
    if (z.bewegt && rollUhr.current == null) rollUhr.current = setTimeout(() => zug.current?.rolle(), ROLL_TAKT);
  }

  /**
   * Wie in Excel: Steht die Maus beim Ziehen am oberen oder unteren Rand der
   * Liste oder darüber hinaus, läuft sie weiter und die Auswahl wächst mit –
   * je weiter draußen, desto schneller.
   */
  function rolle() {
    rollUhr.current = null;
    const jetzt = performance.now();
    const zuletzt = rollZeit.current;
    rollZeit.current = null;
    const z = ziehen.current;
    const el = rahmen.current;
    const m = maus.current;
    const b = sichtbereich();
    if (!z?.bewegt || !el || !m || !b) return;
    const rand = Math.min(zeilenhoehe, (b.unten - b.oben) / 4);
    const darueber = b.oben + rand - m.y;
    const darunter = m.y - (b.unten - rand);
    const abstand = darueber > 0 ? darueber : darunter > 0 ? darunter : 0;
    if (abstand === 0) return;
    // Pixel je Sekunde; nach einer Pause höchstens so weit wie in 50 ms.
    const tempo = Math.min(ROLLEN_MAX, 120 + abstand * 20);
    const dauer = Math.min(50, zuletzt == null ? ROLL_TAKT : jetzt - zuletzt);
    const schritt = Math.max(1, Math.round((tempo * dauer) / 1000));
    const vorher = el.scrollTop;
    el.scrollTop = vorher + (darueber > 0 ? -schritt : schritt);
    // Schon ganz oben oder unten: Weiter geht es erst, wenn sich die Maus wieder bewegt.
    if (el.scrollTop === vorher) return;
    setScrollTop(el.scrollTop);
    folgeMaus(z);
    rollZeit.current = jetzt;
    rollUhr.current = setTimeout(() => zug.current?.rolle(), ROLL_TAKT);
  }

  function lasseZeilenLos() {
    ziehen.current = null;
    maus.current = null;
    if (rollUhr.current != null) clearTimeout(rollUhr.current);
    rollUhr.current = null;
    rollZeit.current = null;
  }

  useLayoutEffect(() => {
    zug.current = { bewege: zeileZiehen, los: lasseZeilenLos, rolle };
  });

  useEffect(() => {
    const bewege = (e: globalThis.PointerEvent) => zug.current?.bewege(e);
    const los = () => zug.current?.los();
    window.addEventListener('pointermove', bewege);
    window.addEventListener('pointerup', los);
    window.addEventListener('pointercancel', los);
    return () => {
      window.removeEventListener('pointermove', bewege);
      window.removeEventListener('pointerup', los);
      window.removeEventListener('pointercancel', los);
      los();
    };
  }, []);

  /** Fragt erst nach; gelöscht wird in loescheBestaetigt. */
  function loesche(betroffene: Zeile[]) {
    if (!onLoeschen || betroffene.length === 0) return;
    setLoeschFrage(betroffene);
  }

  /** Schließt die Rückfrage; danach kommen Entf, Esc und Strg+A wieder in der Tabelle an. */
  function schliesseLoeschFrage() {
    setLoeschFrage(null);
    // Solange das Fenster offen ist, lässt sich die Tabelle nicht fokussieren.
    requestAnimationFrame(() => rahmen.current?.focus({ preventScroll: true }));
  }

  /** Nach „Löschen“ in der Rückfrage; die App zeigt danach „Rückgängig“. */
  function loescheBestaetigt() {
    if (!onLoeschen || !loeschFrage) return;
    const auftraege = loeschFrage.map((z) => z.a);
    schliesseLoeschFrage();
    onLoeschen(auftraege);
    anker.current = null;
    setAuswahl((a) => {
      const neu = new Set(a);
      for (const x of auftraege) neu.delete(x.id);
      return neu;
    });
  }

  /** Zeilen, für die ein Befehl an dieser Zeile gilt: die ganze Auswahl, wenn die Zeile dazugehört. */
  const betroffen = (zeile: Zeile) => (auswahl.has(zeile.a.id) ? summen.zeilen : [zeile]);

  /**
   * Merkt die ganzen Aufträge zum Einfügen und legt dieselben Zeilen wie bisher
   * als Text in die Zwischenablage (zum Einfügen in Excel).
   */
  function kopiere(betroffene: readonly Zeile[]) {
    if (betroffene.length === 0) return;
    const text = alsTabText(betroffene, spalten);
    merkeKopie(
      betroffene.map((z) => z.a),
      text,
    );
    if (rahmen.current) kopiereText(text, rahmen.current);
    setKopiert(betroffene.length);
  }

  function fuegeEin() {
    if (kopien.length > 0 && onEinfuegen) onEinfuegen(kopien);
  }

  /**
   * Strg+V: Liegen in der Zwischenablage noch die kopierten Aufträge, kommen sie
   * als neue Aufträge unten in die Tabelle. Das gilt auf der Tabelle und in einer
   * leeren freien Zeile; in den Feldern eines Auftrags wird Text wie gewohnt eingefügt.
   */
  function einfuegenMitStrgV(e: ClipboardEvent<HTMLDivElement>) {
    if (!kannEinfuegen || !passtZurAblage(e.clipboardData.getData('text/plain'))) return;
    const ziel = e.target as HTMLElement;
    const feld = ziel.closest('input, textarea, select');
    if (feld) {
      if (!ziel.closest('.zeile.frei') || !(feld instanceof HTMLInputElement) || feld.value !== '') return;
      const entwurf = entwuerfe.find((x) => x.id === bearbeitung?.id);
      if (!entwurf || hatEintraege(entwurf)) return;
      setBearbeitung(null);
      rahmen.current?.focus({ preventScroll: true });
    }
    e.preventDefault();
    fuegeEin();
  }

  /** Liest die Zwischenablage für „Einfügen“ im gerade geöffneten Menü. */
  function ladeAblageText() {
    const nummer = ++leseNummer.current;
    setAblageText(null);
    void leseZwischenablage().then((text) => {
      if (leseNummer.current === nummer) setAblageText(text);
    });
  }

  function oeffneZeilenMenue(e: MouseEvent<HTMLDivElement>) {
    const ziel = e.target as HTMLElement;
    // In Eingabefeldern bleibt das Menü zum Kopieren und Einfügen von Text.
    if (ziel.closest('input')) return;
    // Rechtsklick auf eine Zelle: Ihr Wert lässt sich allein kopieren, und ein
    // kopierter Wert lässt sich hineinsetzen. Die Spalte wird an ihrer Kennung
    // erkannt, nicht an der Überschrift.
    const spaltenId = ziel.closest<HTMLElement>('[data-spalte]')?.dataset.spalte;
    const spalte = spalten.find((s) => s.id === spaltenId);
    if (ziel.closest('.zeile.frei')) {
      const entwurfId = Number(ziel.closest<HTMLElement>('.zeile')?.dataset.id);
      const entwurf = entwuerfe.find((x) => x.id === entwurfId);
      const zelle =
        entwurf && spalte && bearbeitbar(spalte, true) ? { spalteId: spalte.id, titel: spalte.titel, text: '' } : undefined;
      if (!entwurf || (!zelle && !kannEinfuegen)) return;
      e.preventDefault();
      if (zelle) ladeAblageText();
      setZeilenMenue({ zeile: null, entwurfId, x: e.clientX, y: e.clientY, zelle });
      return;
    }
    const zeile = zeileBei(e.clientY, false);
    if (!zeile) return;
    e.preventDefault();
    const zelle = spalte && { spalteId: spalte.id, titel: spalte.titel, text: zellText(zeile, spalten, spalte.id) };
    if (zelle && bearbeitbar(spalte, false)) ladeAblageText();
    setZeilenMenue({ zeile, x: e.clientX, y: e.clientY, zelle });
  }

  /**
   * „Einfügen“ im Rechtsklick-Menü einer Zelle: Der kopierte Wert wird
   * übernommen, als wäre er dort eingetippt worden.
   */
  function fuegeInZelleEin(ziel: ZeilenMenue, spalte: Spalte, eingabe: string) {
    const aenderung = alsAenderung(spalte, eingabe);
    if (!aenderung) return;
    if (ziel.zeile) {
      if (eingabe === startwert(spalte, ziel.zeile)) return;
      void fertig(ziel.zeile, spalte, aenderung, 0);
      return;
    }
    const entwurf = entwuerfe.find((x) => x.id === ziel.entwurfId);
    if (entwurf) void fertigEntwurf(entwurf, spalte, aenderung, 0);
  }

  const schliesseZeilenMenue = useCallback(() => {
    if (document.querySelector('.kontextmenue')?.contains(document.activeElement)) {
      rahmen.current?.focus({ preventScroll: true });
    }
    setZeilenMenue(null);
  }, []);

  function tasteTabelle(e: KeyboardEvent<HTMLDivElement>) {
    // Tasten in Eingabefeldern und Knöpfen gehören diesen.
    if (e.target !== e.currentTarget) return;
    const strg = e.ctrlKey || e.metaKey;
    const taste = e.key.toLowerCase();
    if (e.key === 'Escape' && auswahl.size > 0) {
      setAuswahl(KEINE_AUSWAHL);
    } else if (strg && taste === 'a' && zeilen.length > 0) {
      e.preventDefault();
      anker.current = zeilen[0].a.id;
      setAuswahl(new Set(zeilen.map((z) => z.a.id)));
    } else if (strg && taste === 'c' && anzahlGewaehlt > 0) {
      e.preventDefault();
      kopiere(summen.zeilen);
    } else if (e.key === 'Delete' && anzahlGewaehlt > 0 && onLoeschen) {
      e.preventDefault();
      loesche(summen.zeilen);
    }
  }

  function oeffneMenue(e: MouseEvent<HTMLButtonElement>, spalte: Spalte) {
    e.preventDefault();
    const knopf = e.currentTarget;
    menueKnopf.current = knopf;
    // Über die Tastatur (Menütaste) gibt es keine Mausposition.
    const rand = knopf.getBoundingClientRect();
    const mitMaus = e.clientX !== 0 || e.clientY !== 0;
    setMenue({ spalte, x: mitMaus ? e.clientX : rand.left, y: mitMaus ? e.clientY : rand.bottom });
  }

  const schliesseMenue = useCallback(() => {
    // Lag der Fokus im Menü, geht es an der Überschrift weiter, von der es kam.
    const knopf = menueKnopf.current;
    if (knopf?.isConnected && document.querySelector('.kontextmenue')?.contains(document.activeElement)) {
      knopf.focus({ preventScroll: true });
    }
    setMenue(null);
  }, []);

  function ueberSpalte(e: DragEvent<HTMLButtonElement>, s: Spalte) {
    if (!gezogen) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const rand = e.currentTarget.getBoundingClientRect();
    // Vor die Kundenspalte kommt nichts; sie bleibt vorn.
    const links = !IMMER_VORN.has(s.id) && e.clientX < rand.left + rand.width / 2;
    if (gezogen.ziel?.id !== s.id || gezogen.ziel.links !== links) setGezogen({ ...gezogen, ziel: { id: s.id, links } });
  }

  function lasseSpalteFallen(e: DragEvent<HTMLButtonElement>) {
    e.preventDefault();
    const g = gezogen;
    setGezogen(null);
    if (!g?.ziel) return;
    const ids = spaltenEingang.map((s) => s.id);
    const vor = g.ziel.links ? g.ziel.id : (ids[ids.indexOf(g.ziel.id) + 1] ?? null);
    const neu = verschiebe(ids, g.id, vor);
    if (neu.every((id, i) => id === ids[i])) return;
    setVerschiebung({ id: g.id, vor, x: e.clientX, y: e.clientY });
  }

  const schliesseVerschiebung = useCallback(() => setVerschiebung(null), []);

  function greifeBreite(e: PointerEvent<HTMLSpanElement>, s: Spalte) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    breiteZiehen.current = { id: s.id, x: e.clientX, breite: s.breite, jetzt: s.breite };
    setBreiteLive({ id: s.id, breite: s.breite });
  }

  function ziehBreite(e: PointerEvent<HTMLSpanElement>) {
    const b = breiteZiehen.current;
    if (!b) return;
    // Bei vergrößerter Tabelle ist ein Bildschirmpixel weniger als ein Tabellenpixel.
    const neu = Math.round(Math.min(BREITE_MAX, Math.max(BREITE_MIN, b.breite + (e.clientX - b.x) / zoom)));
    if (neu === b.jetzt) return;
    b.jetzt = neu;
    setBreiteLive({ id: b.id, breite: neu });
  }

  function lasseBreite() {
    const b = breiteZiehen.current;
    breiteZiehen.current = null;
    if (!b) return;
    if (b.jetzt !== b.breite) spaltenAktionen?.onBreite(b.id, b.jetzt);
    setBreiteLive(null);
  }

  function sortiereNach(spalteId: string) {
    if (!onSortierung) return;
    if (sortierung?.spalte !== spalteId) onSortierung({ spalte: spalteId, absteigend: false });
    else if (!sortierung.absteigend) onSortierung({ spalte: spalteId, absteigend: true });
    else onSortierung(STANDARD_SORTIERUNG);
  }

  const bearbeitbar = (s: Spalte, entwurf: boolean) => istEditierbar(s) || (entwurf && s.id === 'kunde');

  function naechsteSpalte(spalteId: string, richtung: Richtung, entwurf: boolean): string | null {
    if (richtung === 0) return null;
    const reihe = spalten.filter((s) => bearbeitbar(s, entwurf));
    return reihe[reihe.findIndex((s) => s.id === spalteId) + richtung]?.id ?? null;
  }

  /** „Einfügen“ für die Zelle, deren Rechtsklick-Menü offen ist; null, wenn sie sich nicht bearbeiten lässt */
  const zellEinfuegen = (() => {
    const zelle = zeilenMenue?.zelle;
    const spalte = zelle && spalten.find((s) => s.id === zelle.spalteId);
    if (!zeilenMenue || !spalte || !bearbeitbar(spalte, zeilenMenue.zeile == null)) return null;
    if (ablageText == null) return { spalte, eingabe: undefined, hinweis: 'Die Zwischenablage wird gelesen …' };
    const eingabe = alsZellEingabe(spalte, ablageText, bezahlstufen);
    const kurz = ablageText.length > 60 ? `${ablageText.slice(0, 60)} …` : ablageText;
    const hinweis =
      eingabe !== undefined
        ? `${kurz} einfügen`
        : ablageText.trim() === ''
          ? 'Die Zwischenablage ist leer.'
          : `„${kurz.replace(/\s+/g, ' ')}“ passt nicht in diese Spalte.`;
    return { spalte, eingabe, hinweis };
  })();

  async function fertig(zeile: Zeile, spalte: Spalte, aenderung: Aenderung | null, richtung: Richtung) {
    const weiter = naechsteSpalte(spalte.id, richtung, false);
    setBearbeitung(weiter ? { id: zeile.a.id, spalteId: weiter } : null);
    if (getippt.current?.id === zeile.a.id) getippt.current = null;
    if (!aenderung) return;
    const { kundeName: _kundeName, ...werte } = aenderung;
    setSpeichert(zeile.a.id);
    try {
      await onAendern(zeile.a, werte);
    } finally {
      setSpeichert(null);
    }
  }

  function ersetzeEntwurf(id: number, neu: Entwurf) {
    setEntwuerfe((alle) => alle.map((e) => (e.id === id ? neu : e)));
  }

  /**
   * Eingabe in einer freien Zeile. Sobald feststeht, für welchen Kunden der
   * Auftrag ist, wird er angelegt; alles bis dahin Eingetragene geht mit.
   */
  async function fertigEntwurf(e: Entwurf, spalte: Spalte, aenderung: Aenderung | null, richtung: Richtung) {
    const weiter = naechsteSpalte(spalte.id, richtung, true);
    setBearbeitung(weiter ? { id: e.id, spalteId: weiter } : null);
    if (getippt.current?.id === e.id) getippt.current = null;
    if (!aenderung || !freieZeilen) return;
    if (legtAn.current.has(e.id)) {
      nachAnlegen.current.set(e.id, aenderung);
      return;
    }
    const { kundeName, ...werte } = aenderung;
    const neu: Entwurf = { ...e, werte: vereine(e.werte, werte), kunde: kundeName ?? e.kunde };
    const bereit = !mitKunde || neu.kunde !== '';
    ersetzeEntwurf(e.id, { ...neu, speichert: bereit });
    if (!bereit) return;

    legtAn.current.add(e.id);
    const auftrag = await freieZeilen.onAnlegen(neu.werte, neu.kunde);
    legtAn.current.delete(e.id);
    const danach = nachAnlegen.current.get(e.id);
    nachAnlegen.current.delete(e.id);
    if (!auftrag) {
      ersetzeEntwurf(e.id, neu);
      return;
    }
    // Aus der freien Zeile ist ein Auftrag geworden; unten kommt eine neue hinzu,
    // damit immer gleich viele freie Zeilen da sind. Die Eingabe läuft im Auftrag weiter.
    if (getippt.current?.id === e.id) getippt.current = { ...getippt.current, id: auftrag.id };
    setEntwuerfe((alle) => nachAngelegt(alle, e.id));
    setBearbeitung((b) => (b?.id === e.id ? { id: auftrag.id, spalteId: b.spalteId } : b));
    if (danach) {
      const { kundeName: _kundeName, ...nachtrag } = danach;
      await onAendern(auftrag, nachtrag);
    }
  }

  /** Zusatzklasse der Zelle, auf die rechts geklickt oder deren Wert eben kopiert wurde */
  const zellMarke = (id: number, spalteId: string) =>
    (zeilenMenue?.zeile?.a.id ?? zeilenMenue?.entwurfId) === id && zeilenMenue?.zelle?.spalteId === spalteId
      ? ' kontextzelle'
      : kopierteZelle === `${id}:${spalteId}`
        ? ' zelle-kopiert'
        : '';

  const klassen = (s: Spalte, extra = '') =>
    `zelle ${s.art}${s.berechnet ? ' berechnet' : ''}${s.hervorgehoben ? ' hervor' : ''}${
      s.id === 'kunde' ? ' fest-kunde' : ''
    }${s.ausrichtung ? ` ausrichtung-${s.ausrichtung}` : ''}${extra}`;

  function zeileAnzeigen(zeile: Zeile, index: number, entwurf: Entwurf | null) {
    const id = zeile.a.id;
    const leer = entwurf != null && !hatEintraege(entwurf);
    const gewaehlt = !entwurf && auswahl.has(id);
    // Die erste freie Zeile zeigt, wo man anfangen kann.
    const hinweisSpalte =
      entwurf === freie[0] && leer
        ? mitKunde
          ? 'kunde'
          : (spalten.find((s) => s.id === 'artikel') ?? spalten.find(istEditierbar))?.id
        : null;
    return (
      <div
        key={id}
        role="row"
        data-id={id}
        aria-selected={entwurf ? undefined : gewaehlt}
        className={`zeile${index % 2 ? ' ungerade' : ''}${entwurf ? ' frei' : ''}${gewaehlt ? ' ausgewaehlt' : ''}${
          speichert === id || entwurf?.speichert ? ' speichert' : ''
        }${zeilenMenue?.zeile?.a.id === id && !zeilenMenue.zelle ? ' kontextziel' : ''}`}
        style={{ top: index * ZEILENHOEHE, height: ZEILENHOEHE }}
      >
        <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} role="cell">
          {!entwurf ? (
            <>
              <span
                className={`haken${gewaehlt ? ' an' : ''}`}
                role="checkbox"
                aria-checked={gewaehlt}
                aria-label={`Auftrag von ${zeile.kunde} auswählen`}
                title="Auswählen (Umschalt+Klick: bis hier)"
              />
              <button
                type="button"
                className="zeilenknopf"
                title="Auftrag bearbeiten"
                aria-label={`Auftrag von ${zeile.kunde} bearbeiten`}
                onClick={() => onOeffnen(zeile.a)}
              >
                <IconStift />
              </button>
            </>
          ) : (
            !leer &&
            !entwurf.speichert && (
              <button
                type="button"
                className="zeilenknopf"
                title="Eingaben in dieser Zeile verwerfen"
                aria-label="Eingaben in dieser Zeile verwerfen"
                onClick={() => ersetzeEntwurf(entwurf.id, neuerEntwurf())}
              >
                <IconSchliessen />
              </button>
            )
          )}
        </div>
        {spalten.map((s) => {
          const kann = bearbeitbar(s, entwurf != null);
          if (kann && bearbeitung?.id === id && bearbeitung.spalteId === s.id) {
            const mitgenommen = getippt.current?.id === id && getippt.current.spalteId === s.id;
            return (
              <div key={s.id} className={klassen(s, ' in-bearbeitung')} style={{ width: s.breite }} role="cell">
                <Eingabezelle
                  spalte={s}
                  zeile={zeile}
                  liste={liste(s.id)}
                  stufen={s.id === 'bez' ? bezahlstufen : undefined}
                  vorgabe={mitgenommen && !entwurf ? getippt.current!.text : undefined}
                  onTippen={entwurf ? (text) => (getippt.current = { id, spalteId: s.id, text }) : undefined}
                  onFertig={(aenderung, richtung) =>
                    void (entwurf ? fertigEntwurf(entwurf, s, aenderung, richtung) : fertig(zeile, s, aenderung, richtung))
                  }
                />
              </div>
            );
          }
          if (entwurf) {
            // Freie Zeile: ein Klick genügt zum Eintragen, wie in einer leeren Excel-Zelle.
            return (
              <div
                key={s.id}
                role="cell"
                data-spalte={s.id}
                className={klassen(s, (kann ? ' editierbar' : '') + zellMarke(id, s.id))}
                style={{ width: s.breite }}
                title={kann ? 'Klicken zum Eintragen' : undefined}
                onClick={kann ? () => setBearbeitung({ id, spalteId: s.id }) : undefined}
              >
                {s.id === hinweisSpalte ? (
                  <span className="platzhalter">Neuer Auftrag: hier eintippen</span>
                ) : s.id === 'kunde' && !leer && !entwurf.kunde ? (
                  <span className="platzhalter fehlt">Kunde eintragen</span>
                ) : (
                  <Zellinhalt spalte={s} zeile={zeile} />
                )}
              </div>
            );
          }
          if (s.id === 'kunde') {
            return (
              <div
                key={s.id}
                className={klassen(s, zellMarke(id, s.id))}
                style={{ width: s.breite }}
                role="cell"
                data-spalte={s.id}
              >
                <button
                  type="button"
                  className="kundenlink"
                  title={`${zeile.kunde} – alle Aufträge dieses Kunden anzeigen`}
                  onClick={() => !klickNachZiehen.current && onKunde?.(zeile.a.kundeId)}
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
              data-spalte={s.id}
              className={klassen(s, (istEditierbar(s) ? ' editierbar' : '') + zellMarke(id, s.id))}
              style={{ width: s.breite }}
              title={istEditierbar(s) ? `${s.text(zeile)}${s.text(zeile) ? ' – ' : ''}Klicken zum Ändern` : s.text(zeile)}
              onClick={istEditierbar(s) ? () => !klickNachZiehen.current && setBearbeitung({ id, spalteId: s.id }) : undefined}
            >
              <Zellinhalt spalte={s} zeile={zeile} />
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="tabelle"
      ref={rahmen}
      style={{ '--tabellenzoom': zoom } as CSSProperties}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      // Fokus nach einem Klick in die Liste, damit Esc, Strg+A und Strg+C hier ankommen
      tabIndex={-1}
      onKeyDown={tasteTabelle}
      onPaste={einfuegenMitStrgV}
      role="table"
      aria-multiselectable
    >
      <div className="tabellenkopf" style={{ width: breite }} role="rowgroup">
        <div className="kopfzeile" role="row">
          <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} role="columnheader">
            {zeilen.length > 0 && (
              <span
                className={`haken${anzahlGewaehlt === zeilen.length ? ' an' : anzahlGewaehlt > 0 ? ' teils' : ''}`}
                role="checkbox"
                aria-checked={anzahlGewaehlt === zeilen.length ? true : anzahlGewaehlt > 0 ? 'mixed' : false}
                aria-label="Alle angezeigten Aufträge auswählen"
                title={anzahlGewaehlt > 0 ? 'Auswahl aufheben' : 'Alle auswählen (Strg+A)'}
                onClick={() => {
                  anker.current = null;
                  setAuswahl(anzahlGewaehlt > 0 ? KEINE_AUSWAHL : new Set(zeilen.map((z) => z.a.id)));
                }}
              />
            )}
          </div>
          {spalten.map((s) => {
            const aktiv = sortierung?.spalte === s.id;
            const ziehbar = spaltenAktionen != null && !IMMER_VORN.has(s.id);
            const ziel = gezogen?.ziel?.id === s.id && gezogen.id !== s.id ? gezogen.ziel : null;
            return (
              <button
                key={s.id}
                type="button"
                role="columnheader"
                aria-sort={aktiv ? (sortierung.absteigend ? 'descending' : 'ascending') : undefined}
                className={klassen(
                  s,
                  `${aktiv ? ' sortiert' : ''}${gezogen?.id === s.id ? ' wird-gezogen' : ''}${
                    ziel ? (ziel.links ? ' ziel-links' : ' ziel-rechts') : ''
                  }${verschiebung?.id === s.id ? ' verschoben' : ''}`,
                )}
                style={{ width: s.breite }}
                title={`${s.hinweis ? `${s.titel} – ${s.hinweis}` : s.titel}${
                  spaltenAktionen
                    ? `\nRechtsklick: umbenennen, sortieren, entfernen${ziehbar ? '\nZiehen: Spalte verschieben' : ''}`
                    : ''
                }`}
                draggable={ziehbar}
                onDragStart={
                  ziehbar
                    ? (e) => {
                        // Am Rand wird die Breite gezogen, nicht die Spalte verschoben.
                        if (breiteZiehen.current) {
                          e.preventDefault();
                          return;
                        }
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', s.titel);
                        setGezogen({ id: s.id, ziel: null });
                      }
                    : undefined
                }
                onDragOver={(e) => ueberSpalte(e, s)}
                onDrop={lasseSpalteFallen}
                onDragEnd={() => setGezogen(null)}
                // Ohne Sortierung (Kundenansicht) öffnet auch ein normaler Klick das Menü.
                onClick={(e) => (onSortierung ? sortiereNach(s.id) : spaltenAktionen && oeffneMenue(e, s))}
                onContextMenu={spaltenAktionen ? (e) => oeffneMenue(e, s) : undefined}
                aria-haspopup={spaltenAktionen ? 'menu' : undefined}
                disabled={!onSortierung && !spaltenAktionen}
              >
                <span className="zelltext">{s.titel}</span>
                {aktiv && <span className="sortierpfeil">{sortierung.absteigend ? '▼' : '▲'}</span>}
                {spaltenAktionen && (
                  <span
                    className={`spaltengriff${breiteLive?.id === s.id ? ' aktiv' : ''}`}
                    aria-hidden="true"
                    title="Ziehen: Breite ändern · Doppelklick: ursprüngliche Breite"
                    // Kein Verschieben der Spalte und kein Sortieren beim Ziehen am Rand
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerDown={(e) => greifeBreite(e, s)}
                    onPointerMove={ziehBreite}
                    onPointerUp={lasseBreite}
                    onPointerCancel={lasseBreite}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      spaltenAktionen.onBreite(s.id, null);
                    }}
                  />
                )}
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

      {zeilen.length === 0 && <div className="tabelle-leer">{leerText}</div>}
      {zeilen.length + freie.length > 0 && (
        <div
          ref={koerper}
          className="tabellenkoerper"
          style={{ height: (zeilen.length + freie.length) * ZEILENHOEHE, width: breite }}
          role="rowgroup"
          onPointerDown={zeileDruecken}
          onContextMenu={oeffneZeilenMenue}
        >
          {zeilen.slice(erste, letzte).map((zeile, i) => zeileAnzeigen(zeile, erste + i, null))}
          {freieZeilen &&
            freie.map((e, i) => zeileAnzeigen(entwurfsZeile(e, freieZeilen.bezahlstufen), zeilen.length + i, e))}
        </div>
      )}

      {anzahlGewaehlt > 0 && (
        // Wie die Statusleiste in Excel: Summen der ausgewählten Zeilen, unter der passenden Spalte
        <div className="summenzeile" style={{ width: breite }} role="row" aria-label="Summen der ausgewählten Zeilen">
          <div className="zelle fest-aktion" style={{ width: AKTION_BREITE }} role="cell">
            <button
              type="button"
              className="zeilenknopf"
              title="Auswahl aufheben (Esc)"
              aria-label="Auswahl aufheben"
              onClick={() => setAuswahl(KEINE_AUSWAHL)}
            >
              <IconSchliessen />
            </button>
            <button
              type="button"
              className="zeilenknopf"
              title="Ausgewählte Aufträge kopieren (Strg+C), danach mit Strg+V oder Rechtsklick in eine freie Zeile einfügen"
              aria-label="Ausgewählte Aufträge kopieren"
              onClick={() => kopiere(summen.zeilen)}
            >
              <IconKopieren />
            </button>
            {onLoeschen && (
              <button
                type="button"
                className="zeilenknopf loeschen"
                title="Ausgewählte Aufträge löschen (Entf)"
                aria-label="Ausgewählte Aufträge löschen"
                onClick={() => loesche(summen.zeilen)}
              >
                <IconMuell />
              </button>
            )}
          </div>
          {spalten.map((s) => {
            const summe = summen.summen.get(s.id);
            return (
              <div
                key={s.id}
                role="cell"
                className={klassen(s, s.id === beschriftung ? ' summenbeschriftung' : '')}
                style={{ width: s.breite }}
                title={
                  summe
                    ? `${s.titel}: Summe ${summeText(s, summe.summe)} · Mittelwert ${summeText(
                        s,
                        summe.summe / summe.werte,
                      )} · ${summe.werte} ${summe.werte === 1 ? 'Wert' : 'Werte'}`
                    : undefined
                }
              >
                {s.id === beschriftung ? (
                  <span className="zelltext" aria-live="polite">
                    {kopiert != null
                      ? `${kopiert} ${kopiert === 1 ? 'Auftrag' : 'Aufträge'} kopiert`
                      : `Σ ${anzahlGewaehlt} ${anzahlGewaehlt === 1 ? 'Zeile' : 'Zeilen'}`}
                  </span>
                ) : (
                  summe && <span className="zelltext">{summeText(s, summe.summe)}</span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {listen}

      {verschiebung && spaltenAktionen && (
        <Kontextmenue
          x={verschiebung.x}
          y={verschiebung.y}
          titel="Spalte verschieben"
          onSchliessen={schliesseVerschiebung}
        >
          <div className="menuekopf">„{spalten.find((s) => s.id === verschiebung.id)?.titel}“ hier lassen?</div>
          <Eintrag
            onClick={() => {
              spaltenAktionen.onVerschieben(verschiebung.id, verschiebung.vor);
              setVerschiebung(null);
            }}
          >
            Ja, Spalte verschieben
          </Eintrag>
          <Eintrag icon={<IconSchliessen />} onClick={schliesseVerschiebung}>
            Nein, zurück an den alten Platz
          </Eintrag>
        </Kontextmenue>
      )}

      {zeilenMenue && (
        <Kontextmenue
          key={`${zeilenMenue.zeile?.a.id ?? 'frei'}-${zeilenMenue.x}-${zeilenMenue.y}`}
          x={zeilenMenue.x}
          y={zeilenMenue.y}
          titel={zeilenMenue.zeile ? `Auftrag von ${zeilenMenue.zeile.kunde}` : 'Freie Zeile'}
          onSchliessen={schliesseZeilenMenue}
        >
          {zeilenMenue.zeile && zeilenMenue.zelle && (
            <Eintrag
              icon={<IconKopieren />}
              disabled={zeilenMenue.zelle.text === ''}
              title={zeilenMenue.zelle.text === '' ? 'Das Feld ist leer.' : zeilenMenue.zelle.text}
              onClick={() => {
                const { zeile, zelle } = zeilenMenue;
                schliesseZeilenMenue();
                if (!zeile || !zelle || !rahmen.current) return;
                merkeZellKopie(zelle.text);
                if (kopiereText(zelle.text, rahmen.current)) setKopierteZelle(`${zeile.a.id}:${zelle.spalteId}`);
              }}
            >
              „{zeilenMenue.zelle.titel}“ kopieren
            </Eintrag>
          )}
          {zellEinfuegen && (
            <Eintrag
              icon={<IconEinfuegen />}
              disabled={zellEinfuegen.eingabe === undefined}
              title={zellEinfuegen.hinweis}
              onClick={() => {
                const ziel = zeilenMenue;
                const { spalte, eingabe } = zellEinfuegen;
                schliesseZeilenMenue();
                if (eingabe !== undefined) fuegeInZelleEin(ziel, spalte, eingabe);
              }}
            >
              „{zellEinfuegen.spalte.titel}“ einfügen
            </Eintrag>
          )}
          {zeilenMenue.zelle && (zeilenMenue.zeile || kannEinfuegen) && <div role="separator" />}
          {zeilenMenue.zeile && (
            <>
              <Eintrag
                icon={<IconStift />}
                onClick={() => {
                  schliesseZeilenMenue();
                  if (zeilenMenue.zeile) onOeffnen(zeilenMenue.zeile.a);
                }}
              >
                Auftrag bearbeiten …
              </Eintrag>
              <Eintrag
                icon={<IconKopieren />}
                taste="Strg+C"
                onClick={() => {
                  const zeile = zeilenMenue.zeile;
                  schliesseZeilenMenue();
                  if (!zeile) return;
                  // Eine einzelne Zeile wird dabei ausgewählt, damit unten steht, dass sie kopiert ist.
                  if (!auswahl.has(zeile.a.id)) {
                    anker.current = zeile.a.id;
                    setAuswahl(new Set([zeile.a.id]));
                  }
                  kopiere(betroffen(zeile));
                }}
              >
                {betroffen(zeilenMenue.zeile).length > 1
                  ? `${betroffen(zeilenMenue.zeile).length} ausgewählte Aufträge kopieren`
                  : 'Auftrag kopieren'}
              </Eintrag>
            </>
          )}
          {kannEinfuegen && (
            <Eintrag
              icon={<IconEinfuegen />}
              taste="Strg+V"
              onClick={() => {
                schliesseZeilenMenue();
                fuegeEin();
              }}
            >
              {kopien.length === 1 ? 'Kopierten Auftrag einfügen' : `${kopien.length} kopierte Aufträge einfügen`}
            </Eintrag>
          )}
          {zeilenMenue.zeile && onLoeschen && (
            <>
              <div role="separator" />
              <Eintrag
                className="gefahr"
                icon={<IconMuell />}
                taste="Entf"
                onClick={() => {
                  schliesseZeilenMenue();
                  if (zeilenMenue.zeile) loesche(betroffen(zeilenMenue.zeile));
                }}
              >
                {betroffen(zeilenMenue.zeile).length > 1
                  ? `${betroffen(zeilenMenue.zeile).length} ausgewählte Aufträge löschen`
                  : 'Auftrag löschen'}
              </Eintrag>
            </>
          )}
        </Kontextmenue>
      )}

      {loeschFrage && (
        <LoeschFrage
          zeilen={loeschFrage}
          onLoeschen={loescheBestaetigt}
          onAbbrechen={schliesseLoeschFrage}
        />
      )}

      {menue && spaltenAktionen && (
        <SpaltenMenue
          key={`${menue.spalte.id}-${menue.x}-${menue.y}`}
          spalte={spalten.find((s) => s.id === menue.spalte.id) ?? menue.spalte}
          x={menue.x}
          y={menue.y}
          aktionen={spaltenAktionen}
          kannAusblenden={!IMMER_SICHTBAR.has(menue.spalte.id) && spalten.length > 1}
          sortierung={sortierung}
          onSortierung={onSortierung}
          onSchliessen={schliesseMenue}
        />
      )}
    </div>
  );
}

interface ZeilenMenue {
  /** null: Rechtsklick auf eine freie Zeile (dort gibt es nur Einfügen) */
  zeile: Zeile | null;
  x: number;
  y: number;
  /** Freie Zeile, auf die rechts geklickt wurde */
  entwurfId?: number;
  /** Angeklickte Zelle: Ihr Wert lässt sich allein kopieren, ein kopierter hineinsetzen. */
  zelle?: { spalteId: string; titel: string; text: string };
}

/** So viele Aufträge nennt die Rückfrage einzeln, der Rest steht als Anzahl darunter. */
const LOESCHFRAGE_ZEIGT = 5;

/** Rückfrage vor dem Löschen aus der Tabelle; der Fokus steht auf „Abbrechen“. */
function LoeschFrage({ zeilen, onLoeschen, onAbbrechen }: { zeilen: Zeile[]; onLoeschen: () => void; onAbbrechen: () => void }) {
  const anzahl = zeilen.length;
  const rest = anzahl - LOESCHFRAGE_ZEIGT;
  return (
    <Dialog
      titel={anzahl === 1 ? 'Auftrag löschen?' : `${ganzzahl(anzahl)} Aufträge löschen?`}
      untertitel="Gleich danach lässt sich das Löschen mit „Rückgängig“ (Strg+Z) zurücknehmen."
      klasse="loeschfrage"
      onSchliessen={onAbbrechen}
    >
      <div className="formular">
        <ul className="loeschliste">
          {zeilen.slice(0, LOESCHFRAGE_ZEIGT).map((z) => (
            <li key={z.a.id}>
              <strong>{z.kunde || 'Ohne Kunde'}</strong>
              <span>{[datumDe(z.a.datum), z.a.artikel].filter(Boolean).join(' · ')}</span>
              <span className="loeschbetrag">{geld(z.b.vkGesamt)}</span>
            </li>
          ))}
          {rest > 0 && <li className="loeschrest">und {rest === 1 ? 'ein weiterer Auftrag' : `${ganzzahl(rest)} weitere Aufträge`}</li>}
        </ul>
        <footer className="dialogfuss">
          <span />
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={onAbbrechen} data-startfokus="true">
              Abbrechen
            </button>
            <button type="button" className="knopf gefahr" onClick={onLoeschen}>
              {anzahl === 1 ? 'Löschen' : `${ganzzahl(anzahl)} löschen`}
            </button>
          </div>
        </footer>
      </div>
    </Dialog>
  );
}

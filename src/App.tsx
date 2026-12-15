// Rahmen der Anwendung: lädt die Daten, hält sie im Speicher und verteilt sie an
// die Ansichten. Alle Änderungen laufen über den Server und werden danach lokal
// nachgezogen, damit Tabelle und Summen sofort stimmen.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AbgleichStatus } from '../shared/abgleich.ts';
import { findeStufe, kuerzelSchluessel } from '../shared/bezahlung.ts';
import type { StufeMitVorher } from '../shared/bezahlung.ts';
import { berechne, heute, namensSchluessel } from '../shared/calc.ts';
import type { Auftrag, AuftragEingabe, Daten, Kunde, KundeEingabe, Speicherort, WunschStatus } from '../shared/types.ts';
import { ApiFehler, GEAENDERT, api } from './api.ts';
import demoLogo from './assets/logo-demo.svg';
import { artikelWerte, bestellWerte, tabellenVorschlaege } from './filter.ts';
import { ganzzahl } from './format.ts';
import { alsNeuerAuftrag } from './ablage.ts';
import { ladeAusgeblendet, mitSichtbarkeit, speichereAusgeblendet } from './kennzahlen.ts';
import {
  gleicheAusblendung,
  ladeSpaltenAnsicht,
  mitEntfernten,
  mitVerschiebung,
  ordne,
  speichereSpaltenAnsicht,
} from './spaltenAnsicht.ts';
import type { SpaltenAnsicht } from './spaltenAnsicht.ts';
import type { Ausgeblendet, Bereich } from './kennzahlen.ts';
import { LEERER_AUFTRAG, eigeneSpalte, vereine } from './spalten.ts';
import type { Zeile } from './spalten.ts';
import { aktuellesTheme, naechstesTheme, setzeTheme } from './theme.ts';
import type { Theme } from './theme.ts';
import { AuftraegeAnsicht } from './components/AuftraegeAnsicht.tsx';
import { AuftragDialog } from './components/AuftragDialog.tsx';
import { Befehlsfenster } from './components/Befehlsfenster.tsx';
import type { Befehl } from './components/Befehlsfenster.tsx';
import { EinstellungenDialog } from './components/EinstellungenDialog.tsx';
import { UpdateHinweis, useProgramm } from './components/Updates.tsx';
import {
  IconKontrast,
  IconKunden,
  IconListe,
  IconPlus,
  IconSpeichern,
  IconSprechblase,
  IconWolke,
  IconZahnrad,
} from './components/Icons.tsx';
import { KonflikteDialog } from './components/KonflikteDialog.tsx';
import { KundeDialog } from './components/KundeDialog.tsx';
import { KundenAnsicht } from './components/KundenAnsicht.tsx';
import type { EigeneSpaltenVerwaltung } from './components/SpaltenMenue.tsx';
import { WunschChat } from './components/WunschChat.tsx';

type Ansicht = { name: 'auftraege' } | { name: 'kunden'; kundeId: number | null };

type OffenerDialog =
  | { art: 'auftrag'; auftrag?: Auftrag; kundeId?: number }
  | { art: 'kunde'; kunde: Kunde }
  | { art: 'einstellungen' }
  | { art: 'konflikte' }
  | null;

/** Kurze Meldung unten in der Mitte, auf Wunsch mit einem Knopf (Rückgängig) */
interface Meldung {
  text: string;
  fehler: boolean;
  aktion?: { titel: string; taste?: string; tue: () => void };
}

/** Die Ansicht steht in der Adresse (#kunden/12), damit Neuladen und Zurück funktionieren. */
function leseAnsicht(): Ansicht {
  const [name, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'kunden') return { name: 'kunden', kundeId: id && Number.isInteger(Number(id)) ? Number(id) : null };
  return { name: 'auftraege' };
}

/** Auftrag ohne id und Reihenfolge: so, wie ein Eingabefenster ihn bearbeitet */
function ohneNummern(a: Auftrag): AuftragEingabe {
  const { id: _id, position: _position, ...eingabe } = a;
  return eingabe;
}

/** Kleine Anzeige oben: Stand des Online-Abgleichs, bei Konflikten auffällig */
function AbgleichAnzeige({ s, onClick }: { s: AbgleichStatus; onClick: () => void }) {
  const zustand =
    s.konflikte > 0 || s.fremdeDaten || (s.pruefung && !s.pruefung.sauber)
      ? 'achtung'
      : s.wartet
        ? 'laeuft'
        : s.fehler || !s.angemeldet
          ? 'fehler'
          : s.laeuft || s.offen > 0
            ? 'laeuft'
            : 'gut';
  const text =
    s.konflikte > 0
      ? `${ganzzahl(s.konflikte)} ${s.konflikte === 1 ? 'Konflikt' : 'Konflikte'}`
      : s.fremdeDaten
        ? 'Abgleich: Entscheidung nötig'
        : s.pruefung && !s.pruefung.sauber
          ? 'Abgleich: Abweichung'
          : !s.angemeldet
            ? 'Abgleich: nicht angemeldet'
            : s.wartet
              ? 'Abgleich: wartet auf Daten'
              : s.fehler
                ? 'Abgleich: offline'
                : s.laeuft
                  ? 'Gleicht ab …'
                  : s.offen > 0
                    ? 'Abgleich wartet'
                    : s.modus === 'probelauf'
                      ? 'Probelauf: gleich'
                      : 'Abgeglichen';
  return (
    <button
      type="button"
      className={`abgleich-anzeige ${zustand}`}
      onClick={onClick}
      title={s.fehler ?? s.pruefung?.text ?? 'Online-Abgleich'}
    >
      <IconWolke /> {text}
    </button>
  );
}

function alsAdresse(a: Ansicht): string {
  return a.name === 'kunden' ? `#kunden${a.kundeId == null ? '' : `/${a.kundeId}`}` : '#auftraege';
}

export function App() {
  const [daten, setDaten] = useState<Daten | null>(null);
  const [ladefehler, setLadefehler] = useState('');
  const [ansicht, setAnsicht] = useState<Ansicht>(leseAnsicht);
  const [dialog, setDialog] = useState<OffenerDialog>(null);
  /** Befehlsfenster (Strg+K) */
  const [befehleOffen, setBefehleOffen] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);
  /**
   * Was Strg+Z zurücknimmt: das zuletzt aus der Tabelle Gelöschte oder die
   * zuletzt eingefügten Aufträge. Gilt nur einmal.
   */
  const zuruecknehmen = useRef<(() => Promise<void>) | null>(null);
  /** Das zuletzt Eingefügte: welche Aufträge, und der Schritt, der sie wieder löscht */
  const letztesEinfuegen = useRef<{ ids: ReadonlySet<number>; zurueck: () => Promise<void> } | null>(null);
  const [theme, setTheme] = useState<Theme>(aktuellesTheme);

  const [ausgeblendet, setAusgeblendet] = useState<Ausgeblendet>(ladeAusgeblendet);
  const [spaltenAnsicht, setSpaltenAnsicht] = useState<SpaltenAnsicht>(ladeSpaltenAnsicht);
  const [speicher, setSpeicher] = useState<Speicherort | null>(null);
  /** Name und Logo des Betriebs; ohne eigene Marke gelten Demo-Logo und neutraler Name */
  const [marke, setMarke] = useState<{ name: string; logo: boolean } | null>(null);
  const [speichert, setSpeichert] = useState(false);
  const programm = useProgramm();
  const [abgleich, setAbgleich] = useState<AbgleichStatus | null>(null);
  const [wunsch, setWunsch] = useState<WunschStatus | null>(null);
  const [chatOffen, setChatOffen] = useState(false);
  /** Stand der Daten, die gerade angezeigt werden (zählt hoch, wenn der Abgleich etwas übernimmt) */
  const datenStand = useRef<number | null>(null);

  function waehleTheme(neu: Theme) {
    setzeTheme(neu);
    setTheme(neu);
  }

  function aendereSpaltenAnsicht(neu: SpaltenAnsicht) {
    const vorher = spaltenAnsicht.ausgeblendet;
    speichereSpaltenAnsicht(neu);
    setSpaltenAnsicht(neu);
    // Entfernte Spalten gelten auf allen Geräten; alles andere bleibt hier.
    if (!gleicheAusblendung(vorher, neu.ausgeblendet)) {
      api.entfernteSpaltenSpeichern(neu.ausgeblendet, vorher).then(
        ({ entfernteSpalten }) => setDaten((d) => d && { ...d, entfernteSpalten }),
        (grund: unknown) =>
          setMeldung({
            text: `Entfernte Spalten nicht für alle Geräte gespeichert: ${grund instanceof Error ? grund.message : 'unbekannter Fehler'}`,
            fehler: true,
          }),
      );
    }
  }

  // Entfernte Spalten aus der Datenbank übernehmen (auch nach dem Abgleich).
  // Gibt es sie dort noch nicht, bringt dieses Gerät seine bisher nur hier
  // entfernten Spalten ein, damit nichts verloren geht.
  const entfernteSpalten = daten?.entfernteSpalten;
  const datenGeladen = daten != null;
  const uebernahmeLaeuft = useRef(false);
  useEffect(() => {
    if (!datenGeladen) return;
    if (entfernteSpalten) {
      setSpaltenAnsicht((a) => {
        const neu = mitEntfernten(a, entfernteSpalten);
        if (neu !== a) speichereSpaltenAnsicht(neu);
        return neu;
      });
      return;
    }
    const hier = ladeSpaltenAnsicht().ausgeblendet;
    if (uebernahmeLaeuft.current || (hier.auftraege.length === 0 && hier.kunde.length === 0)) return;
    uebernahmeLaeuft.current = true;
    api
      .entfernteSpaltenSpeichern(hier, null)
      .then(({ entfernteSpalten: gespeichert }) => setDaten((d) => d && { ...d, entfernteSpalten: gespeichert }))
      .catch(() => null)
      .finally(() => {
        uebernahmeLaeuft.current = false;
      });
  }, [datenGeladen, entfernteSpalten]);

  /** Eigene Spalten; Fehler gehen an das Menü, das sie anzeigt. */
  const eigeneVerwaltung: EigeneSpaltenVerwaltung = {
    anlegen: async (titel, art, bereich, spalten, nachId) => {
      const { spalte, eigeneSpalten } = await api.spalteAnlegen(titel, art);
      setDaten((d) => d && { ...d, eigeneSpalten });
      // In dieser Tabelle gleich rechts neben die angeklickte Spalte, in der anderen ans Ende.
      const reihe = ordne(spalten, spaltenAnsicht.reihenfolge[bereich]).map((s) => s.id);
      const vor = reihe[reihe.indexOf(nachId) + 1] ?? null;
      aendereSpaltenAnsicht(mitVerschiebung(spaltenAnsicht, bereich, [...spalten, eigeneSpalte(spalte)], spalte.id, vor));
      setMeldung({ text: `Spalte „${spalte.titel}“ angelegt. Klick in eine Zelle, um etwas einzutragen.`, fehler: false });
    },
    umbenennen: async (id, titel) => {
      const { eigeneSpalten } = await api.spalteUmbenennen(id, titel);
      setDaten((d) => d && { ...d, eigeneSpalten });
    },
    loeschen: async (id) => {
      const titel = daten?.eigeneSpalten.find((s) => s.id === id)?.titel ?? '';
      const { eigeneSpalten, geleert } = await api.spalteLoeschen(id);
      setDaten(
        (d) =>
          d && {
            ...d,
            eigeneSpalten,
            auftraege: d.auftraege.map((a) => {
              if (!(id in a.eigene)) return a;
              const { [id]: _weg, ...eigene } = a.eigene;
              return { ...a, eigene };
            }),
          },
      );
      setMeldung({
        text: `Spalte „${titel}“ gelöscht${geleert > 0 ? ` (${ganzzahl(geleert)} ${geleert === 1 ? 'Eintrag' : 'Einträge'})` : ''}.`,
        fehler: false,
      });
    },
  };

  function schalteKennzahl(bereich: Bereich, id: string, sichtbar: boolean) {
    const neu = mitSichtbarkeit(ausgeblendet, bereich, id, sichtbar);
    speichereAusgeblendet(neu);
    setAusgeblendet(neu);
  }

  const laden = useCallback(() => {
    setLadefehler('');
    api.daten().then(setDaten, (grund: unknown) => setLadefehler(grund instanceof Error ? grund.message : 'Laden fehlgeschlagen.'));
  }, []);
  useEffect(laden, [laden]);

  // Wunsch-Chat: nur anzeigen, wenn er eingerichtet ist
  useEffect(() => {
    api.wunschStatus().then(setWunsch, () => null);
  }, []);

  // Speicherstand: beim Start, regelmäßig (Auto-Save läuft im Programmfenster) und nach jeder Änderung.
  useEffect(() => {
    api.marke().then(
      (m) => {
        setMarke(m);
        document.title = m.name;
      },
      () => setMarke({ name: document.title, logo: false }),
    );
  }, []);

  const ladeSpeicher = useCallback(() => {
    api.speicherort().then(setSpeicher, () => null);
  }, []);
  useEffect(() => {
    ladeSpeicher();
    const uhr = window.setInterval(ladeSpeicher, 20_000);
    const geaendert = () => setSpeicher((s) => s && { ...s, ungespeichert: true });
    window.addEventListener(GEAENDERT, geaendert);
    return () => {
      window.clearInterval(uhr);
      window.removeEventListener(GEAENDERT, geaendert);
    };
  }, [ladeSpeicher]);

  // Online-Abgleich: Stand regelmäßig abfragen. Hat er Änderungen anderer Geräte
  // übernommen, die Daten neu laden. Offene Eingabefenster behalten ihren Stand;
  // beim Speichern zählt nur, was dort geändert wurde (siehe api.auftragAendern).
  const zeigeAbgleich = useCallback(
    (s: AbgleichStatus) => {
      setAbgleich(s);
      if (datenStand.current != null && s.datenStand !== datenStand.current) laden();
      datenStand.current = s.datenStand;
    },
    [laden],
  );
  useEffect(() => {
    const frage = () => api.abgleich().then(zeigeAbgleich, () => null);
    frage();
    const uhr = window.setInterval(frage, 5_000);
    return () => window.clearInterval(uhr);
  }, [zeigeAbgleich]);

  /** Inzwischen anderswo geändert (409): neu laden statt etwas zu überschreiben */
  function istVeraltet(grund: unknown): boolean {
    if (!(grund instanceof ApiFehler) || grund.status !== 409) return false;
    laden();
    setMeldung({ text: grund.message, fehler: true });
    return true;
  }

  const speichern = useCallback(async () => {
    // Eine Zelle, die gerade bearbeitet wird, erst übernehmen – wie Excel beim Speichern.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await new Promise((weiter) => window.setTimeout(weiter, 0));
    setSpeichert(true);
    try {
      const ergebnis = await api.speichern();
      setSpeicher(ergebnis);
      setMeldung(
        ergebnis.hinweis
          ? { text: ergebnis.hinweis, fehler: true }
          : { text: `Gespeichert: Sicherung und ${ergebnis.excelDatei} im Datenordner.`, fehler: false },
      );
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.', fehler: true });
    } finally {
      setSpeichert(false);
    }
  }, []);

  // Strg+S speichert wie in Excel, statt die Seite herunterzuladen. Strg+Z nimmt
  // das Löschen aus der Tabelle zurück; in Eingabefeldern bleibt es beim Text.
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      const strg = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (strg && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void speichern();
      }
      // Strg+K öffnet das Befehlsfenster, aber nicht über einem offenen Dialog,
      // damit eine Aktion daraus keine halb ausgefüllte Eingabe verdrängt.
      if (strg && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (document.querySelector('dialog[open]:not(.befehlsfenster)')) return;
        setBefehleOffen((offen) => !offen);
      }
      const imFeld = (e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable="true"]');
      if (strg && !e.shiftKey && e.key.toLowerCase() === 'z' && !imFeld && zuruecknehmen.current) {
        e.preventDefault();
        void nimmZurueck();
      }
    };
    window.addEventListener('keydown', taste);
    return () => window.removeEventListener('keydown', taste);
  }, [speichern]);

  useEffect(() => {
    const beiWechsel = () => setAnsicht(leseAnsicht());
    window.addEventListener('hashchange', beiWechsel);
    return () => window.removeEventListener('hashchange', beiWechsel);
  }, []);

  useEffect(() => {
    if (!meldung) return;
    // Mit „Rückgängig“ bleibt die Meldung länger stehen.
    const uhr = window.setTimeout(() => setMeldung(null), meldung.aktion ? 8000 : meldung.fehler ? 6000 : 2500);
    return () => window.clearTimeout(uhr);
  }, [meldung]);

  const zeige = (a: Ansicht) => {
    window.location.hash = alsAdresse(a);
    setAnsicht(a);
  };

  const zeilen = useMemo<Zeile[]>(() => {
    if (!daten) return [];
    const namen = new Map(daten.kunden.map((k) => [k.id, k.name]));
    return daten.auftraege.map((a) => ({
      a,
      kunde: namen.get(a.kundeId) ?? '(unbekannt)',
      b: berechne(a),
      stufe: findeStufe(daten.bezahlstufen, a.bez),
    }));
  }, [daten]);
  const bestellVorschlaege = useMemo(() => bestellWerte(zeilen).slice(0, 40).map((b) => b.wert), [zeilen]);
  const artikelListe = useMemo(() => artikelWerte(zeilen), [zeilen]);
  const vorschlaege = useMemo(() => tabellenVorschlaege(zeilen, daten?.bezahlstufen ?? []), [zeilen, daten?.bezahlstufen]);
  // In freien Zeilen der Auftragsliste wird auch der Kunde eingetippt.
  const auftragsVorschlaege = useMemo(
    () => ({ ...vorschlaege, kunde: (daten?.kunden ?? []).map((k) => ({ wert: k.name })) }),
    [vorschlaege, daten?.kunden],
  );
  const bezVerwendung = useMemo(() => {
    const anzahl = new Map<string, number>();
    for (const a of daten?.auftraege ?? []) {
      const k = kuerzelSchluessel(a.bez);
      if (k) anzahl.set(k, (anzahl.get(k) ?? 0) + 1);
    }
    return anzahl;
  }, [daten]);

  function uebernimmAuftrag(a: Auftrag, neu: boolean) {
    // Ein eingefügter Auftrag, der schon bearbeitet wurde, geht mit Strg+Z nicht mehr verloren.
    const eingefuegt = letztesEinfuegen.current;
    if (!neu && eingefuegt?.ids.has(a.id)) {
      if (zuruecknehmen.current === eingefuegt.zurueck) zuruecknehmen.current = null;
      letztesEinfuegen.current = null;
    }
    setDaten((d) => d && { ...d, auftraege: neu ? [...d.auftraege, a] : d.auftraege.map((x) => (x.id === a.id ? a : x)) });
  }

  function uebernimmKunde(k: Kunde, neu: boolean) {
    setDaten((d) => d && { ...d, kunden: neu ? [...d.kunden, k] : d.kunden.map((x) => (x.id === k.id ? k : x)) });
  }

  async function speichereAuftrag(id: number | null, eingabe: AuftragEingabe, neuerKunde?: KundeEingabe) {
    let kundeId = eingabe.kundeId;
    if (neuerKunde) {
      const kunde = await api.kundeAnlegen(neuerKunde);
      uebernimmKunde(kunde, true);
      kundeId = kunde.id;
    }
    let auftrag: Auftrag;
    if (id == null) {
      auftrag = await api.auftragAnlegen({ ...eingabe, kundeId });
    } else {
      // Der Stand, mit dem das Fenster geöffnet wurde
      const offen = dialog?.art === 'auftrag' ? dialog.auftrag : undefined;
      const vorher = offen?.id === id ? ohneNummern(offen) : undefined;
      try {
        auftrag = await api.auftragAendern(id, { ...eingabe, kundeId }, vorher);
      } catch (grund) {
        // Das Fenster zeigt einen veralteten Stand: schließen, damit nichts davon gespeichert wird.
        if (istVeraltet(grund)) return setDialog(null);
        throw grund;
      }
    }
    uebernimmAuftrag(auftrag, id == null);
    setMeldung({ text: id == null ? 'Auftrag angelegt.' : 'Auftrag gespeichert.', fehler: false });
  }

  /**
   * Neuer Auftrag aus einer freien Zeile der Tabelle. kunde ist die Nummer eines
   * Kunden oder ein eingetippter Name; ein unbekannter Name legt wie im
   * Auftragsdialog einen neuen Kunden an.
   */
  async function legeZeileAn(werte: Partial<AuftragEingabe>, kunde: number | string): Promise<Auftrag | null> {
    if (!daten) return null;
    try {
      let kundeId: number;
      let neuerKunde: string | null = null;
      if (typeof kunde === 'number') {
        kundeId = kunde;
      } else {
        const schluessel = namensSchluessel(kunde);
        const vorhanden = daten.kunden.find((k) => namensSchluessel(k.name) === schluessel);
        if (vorhanden) {
          kundeId = vorhanden.id;
        } else {
          const angelegt = await api.kundeAnlegen({ name: kunde, telefon: '', notiz: '' });
          uebernimmKunde(angelegt, true);
          kundeId = angelegt.id;
          neuerKunde = angelegt.name;
        }
      }
      // Wie im Auftragsdialog: heutiges Datum und oberste Bezahlstufe, solange nichts anderes eingetragen ist.
      const auftrag = await api.auftragAnlegen({
        ...LEERER_AUFTRAG,
        datum: heute(),
        bez: daten.bezahlstufen[0]?.kuerzel ?? '',
        ...werte,
        kundeId,
      });
      uebernimmAuftrag(auftrag, true);
      setMeldung({
        text: neuerKunde ? `Auftrag angelegt, neuer Kunde „${neuerKunde}“.` : 'Auftrag angelegt.',
        fehler: false,
      });
      return auftrag;
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Anlegen fehlgeschlagen.', fehler: true });
      return null;
    }
  }

  /** Änderung einer einzelnen Zelle direkt in der Tabelle. */
  async function aendereZelle(a: Auftrag, aenderung: Partial<AuftragEingabe>) {
    const { id, position: _position, ...bisher } = a;
    try {
      uebernimmAuftrag(await api.auftragAendern(id, vereine(bisher, aenderung), bisher), false);
    } catch (grund) {
      if (istVeraltet(grund)) return;
      setMeldung({ text: grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.', fehler: true });
    }
  }

  async function loescheAuftrag(a: Auftrag) {
    await api.auftragLoeschen(a.id);
    setDaten((d) => d && { ...d, auftraege: d.auftraege.filter((x) => x.id !== a.id) });
    setMeldung({ text: 'Auftrag gelöscht.', fehler: false });
  }

  /** Löschen aus der Tabelle (Entf, Papierkorb, Rechtsklick) nach deren Rückfrage, danach mit „Rückgängig“. */
  async function loescheAuftraege(auftraege: Auftrag[]) {
    const ids = auftraege.map((a) => a.id);
    try {
      const { anzahl } = await api.auftraegeLoeschen(ids);
      const weg = new Set(ids);
      setDaten((d) => d && { ...d, auftraege: d.auftraege.filter((x) => !weg.has(x.id)) });
      zuruecknehmen.current = nimmLoeschenZurueck;
      setMeldung({
        text: anzahl === 1 ? 'Auftrag gelöscht.' : `${ganzzahl(anzahl)} Aufträge gelöscht.`,
        fehler: false,
        aktion: { titel: 'Rückgängig', taste: 'Strg+Z', tue: () => void nimmZurueck() },
      });
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Löschen fehlgeschlagen.', fehler: true });
    }
  }

  /**
   * Kopierte Aufträge als neue Aufträge anlegen, der Reihe nach unten an die
   * Tabelle. Mit kundeId (Kundenansicht) gehören sie diesem Kunden, sonst
   * bleiben sie beim Kunden des Originals.
   */
  async function fuegeAuftraegeEin(kopien: readonly Auftrag[], kundeId?: number) {
    if (!daten || kopien.length === 0) return;
    const eingefuegt: Auftrag[] = [];
    try {
      for (const kopie of kopien) {
        const werte = alsNeuerAuftrag(kopie, kundeId);
        if (!daten.kunden.some((k) => k.id === werte.kundeId)) {
          throw new Error('Den Kunden eines kopierten Auftrags gibt es nicht mehr.');
        }
        const auftrag = await api.auftragAnlegen(werte);
        uebernimmAuftrag(auftrag, true);
        eingefuegt.push(auftrag);
      }
    } catch (grund) {
      const text = grund instanceof Error ? grund.message : 'Einfügen fehlgeschlagen.';
      setMeldung({
        text: eingefuegt.length > 0 ? `${eingefuegt.length} von ${kopien.length} eingefügt. ${text}` : text,
        fehler: true,
      });
      if (eingefuegt.length > 0) merkeEinfuegen(eingefuegt);
      return;
    }
    merkeEinfuegen(eingefuegt);
    setMeldung({
      text: eingefuegt.length === 1 ? 'Auftrag eingefügt.' : `${ganzzahl(eingefuegt.length)} Aufträge eingefügt.`,
      fehler: false,
      aktion: { titel: 'Rückgängig', taste: 'Strg+Z', tue: () => void nimmZurueck() },
    });
  }

  function merkeEinfuegen(eingefuegt: readonly Auftrag[]) {
    const zurueck = () => nimmEinfuegenZurueck(eingefuegt);
    letztesEinfuegen.current = { ids: new Set(eingefuegt.map((a) => a.id)), zurueck };
    zuruecknehmen.current = zurueck;
  }

  /** Nimmt das Einfügen zurück, indem genau die eingefügten Aufträge gelöscht werden. */
  async function nimmEinfuegenZurueck(eingefuegt: readonly Auftrag[]) {
    const ids = eingefuegt.map((a) => a.id);
    try {
      await api.auftraegeLoeschen(ids);
      const weg = new Set(ids);
      setDaten((d) => d && { ...d, auftraege: d.auftraege.filter((x) => !weg.has(x.id)) });
      setMeldung({ text: 'Einfügen zurückgenommen.', fehler: false });
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Zurücknehmen fehlgeschlagen.', fehler: true });
    }
  }

  /** Strg+Z oder „Rückgängig“ in der Meldung; jeder Schritt lässt sich nur einmal zurücknehmen. */
  async function nimmZurueck() {
    const schritt = zuruecknehmen.current;
    zuruecknehmen.current = null;
    await schritt?.();
  }

  // Nutzt nur Setter, Refs und die API, daher auch aus dem Tastatur-Effekt heraus aktuell.
  async function nimmLoeschenZurueck() {
    try {
      const { auftraege } = await api.auftraegeWiederherstellen();
      setDaten(await api.daten());
      setMeldung({
        text:
          auftraege.length === 1
            ? 'Auftrag wiederhergestellt.'
            : `${ganzzahl(auftraege.length)} Aufträge wiederhergestellt.`,
        fehler: false,
      });
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Wiederherstellen fehlgeschlagen.', fehler: true });
    }
  }

  async function speichereBezahlstufen(stufen: StufeMitVorher[]) {
    const { stufen: gespeichert, umbenannt } = await api.bezahlstufenSpeichern(stufen);
    if (umbenannt > 0) {
      // Geänderte Kürzel stehen jetzt auch in den Aufträgen, daher alles frisch laden.
      setDaten(await api.daten());
    } else {
      setDaten((d) => (d ? { ...d, bezahlstufen: gespeichert } : d));
    }
    setMeldung({
      text:
        umbenannt > 0
          ? `Bezahlstufen gespeichert, Kürzel in ${ganzzahl(umbenannt)} ${umbenannt === 1 ? 'Auftrag' : 'Aufträgen'} geändert.`
          : 'Bezahlstufen gespeichert.',
      fehler: false,
    });
  }

  // Neue Kunden entstehen beim Anlegen eines Auftrags; hier wird nur geändert.
  async function speichereKunde(eingabe: KundeEingabe, vorhandener: Kunde) {
    const { name, telefon, notiz } = vorhandener;
    try {
      uebernimmKunde(await api.kundeAendern(vorhandener.id, eingabe, { name, telefon, notiz }), false);
    } catch (grund) {
      if (istVeraltet(grund)) return setDialog(null);
      throw grund;
    }
    setMeldung({ text: 'Kunde gespeichert.', fehler: false });
  }

  async function loescheKunde(k: Kunde) {
    const { auftraege } = await api.kundeLoeschen(k.id);
    setDaten(
      (d) =>
        d && {
          ...d,
          kunden: d.kunden.filter((x) => x.id !== k.id),
          auftraege: d.auftraege.filter((a) => a.kundeId !== k.id),
        },
    );
    if (ansicht.name === 'kunden' && ansicht.kundeId === k.id) zeige({ name: 'kunden', kundeId: null });
    setMeldung({
      text: `Kunde „${k.name}“ gelöscht${auftraege ? `, mit ${auftraege === 1 ? 'einem Auftrag' : `${ganzzahl(auftraege)} Aufträgen`}` : ''}.`,
      fehler: false,
    });
  }

  const befehle: Befehl[] = [
    { titel: 'Neuer Auftrag', icon: <IconPlus />, aktion: () => setDialog({ art: 'auftrag' }) },
    { titel: 'Speichern', icon: <IconSpeichern />, taste: 'Strg S', aktion: () => void speichern() },
    { titel: 'Aufträge anzeigen', icon: <IconListe />, aktion: () => zeige({ name: 'auftraege' }) },
    { titel: 'Kunden anzeigen', icon: <IconKunden />, aktion: () => zeige({ name: 'kunden', kundeId: null }) },
    { titel: 'Einstellungen', icon: <IconZahnrad />, aktion: () => setDialog({ art: 'einstellungen' }) },
    ...(wunsch?.verfuegbar
      ? [{ titel: 'Wunsch oder Idee schreiben', icon: <IconSprechblase />, aktion: () => setChatOffen(true) }]
      : []),
    {
      titel: 'Farbschema wechseln',
      icon: <IconKontrast />,
      aktion: () => waehleTheme(naechstesTheme(theme)),
    },
  ];

  const menue = [
    { name: 'auftraege' as const, titel: 'Aufträge', icon: <IconListe /> },
    { name: 'kunden' as const, titel: 'Kunden', icon: <IconKunden /> },
  ];
  const anzahl = ansicht.name === 'auftraege' ? daten?.auftraege.length : daten?.kunden.length;

  return (
    <div className="app">
      {/* Eingeklappt stehen nur die Symbole da; beim Überfahren mit der Maus klappt
          die Leiste über den Inhalt auf, erst dann mit Logo und Beschriftung. */}
      <nav className="seitenleiste" aria-label="Hauptmenü">
        <div className="marke">
          {/* Bis die Marke bekannt ist, hält das leere Bild den Platz frei, damit nichts springt. */}
          <img
            className={`markenbild${marke?.logo ? ' eigenes' : ''}`}
            src={marke ? (marke.logo ? '/api/marke/logo' : demoLogo) : undefined}
            alt={marke?.name ?? ''}
            width={640}
            height={187}
            style={marke ? undefined : { visibility: 'hidden' }}
          />
        </div>

        <p className="menuetitel">Menü</p>
        <ul>
          {menue.map((m) => (
            <li key={m.name}>
              <button
                type="button"
                className={ansicht.name === m.name ? 'aktiv' : ''}
                aria-current={ansicht.name === m.name ? 'page' : undefined}
                onClick={() => zeige(m.name === 'kunden' ? { name: 'kunden', kundeId: null } : { name: 'auftraege' })}
              >
                {m.icon}
                <span>{m.titel}</span>
              </button>
            </li>
          ))}
        </ul>

        {wunsch?.verfuegbar && (
          <button
            type="button"
            className={`einstellungsknopf chatknopf${chatOffen ? ' aktiv' : ''}`}
            onClick={() => setChatOffen((o) => !o)}
            aria-label="Wünsche und Ideen"
            aria-expanded={chatOffen}
            title="Wünsche und Ideen"
          >
            <span className="zahnrad">
              <IconSprechblase />
            </span>
            <span>Wünsche &amp; Ideen</span>
          </button>
        )}
        <button
          type="button"
          className={`einstellungsknopf${dialog?.art === 'einstellungen' ? ' aktiv' : ''}`}
          onClick={() => setDialog({ art: 'einstellungen' })}
          aria-label="Einstellungen"
          title="Einstellungen"
        >
          <span className="zahnrad">
            <IconZahnrad />
          </span>
          <span>Einstellungen</span>
        </button>
      </nav>
      {wunsch?.verfuegbar && <WunschChat offen={chatOffen} status={wunsch} onSchliessen={() => setChatOffen(false)} />}

      <main className="inhalt">
        <header className="kopfleiste">
          <h1>
            {ansicht.name === 'auftraege' ? 'Aufträge' : 'Kunden'}
            {anzahl != null && <span className="titelzahl"> {ganzzahl(anzahl)}</span>}
          </h1>
          <div className="knopfgruppe">
            <UpdateHinweis programm={programm} />
            {abgleich && !abgleich.gesperrt && abgleich.modus !== 'aus' && (
              <AbgleichAnzeige
                s={abgleich}
                onClick={() => setDialog(abgleich.konflikte > 0 ? { art: 'konflikte' } : { art: 'einstellungen' })}
              />
            )}
            {speicher && (
              <span
                className={`speicherstand${speicher.ungespeichert ? ' offen' : ''}${
                  speicher.ungespeichert && speicher.excelHinweis ? ' warnung' : ''
                }`}
                role="status"
                title={speicher.ungespeichert ? speicher.excelHinweis?.text : undefined}
              >
                {speichert
                  ? 'Speichert …'
                  : speicher.ungespeichert && speicher.excelHinweis
                    ? speicher.excelHinweis.grund === 'geoeffnet'
                      ? `${speicher.excelDatei} ist geöffnet, nicht gespeichert`
                      : 'Excel-Datei nicht gespeichert'
                    : speicher.ungespeichert
                      ? 'Ungespeicherte Änderungen'
                      : speicher.zuletztGespeichert
                        ? `Gespeichert ${new Date(speicher.zuletztGespeichert).toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' })}`
                        : ''}
              </span>
            )}
            <button
              type="button"
              className="knopf"
              onClick={() => void speichern()}
              disabled={!speicher || speichert}
              title={
                speicher
                  ? `Sicherung und ${speicher.excelDatei} in ${speicher.ordner} ablegen (Strg+S).\n` +
                    `Jede Änderung steht schon vorher in der Datenbank. Auto-Save: ${
                      speicher.autosaveMinuten ? `alle ${speicher.autosaveMinuten} Minuten` : 'aus'
                    }.`
                  : undefined
              }
            >
              <IconSpeichern /> Speichern
            </button>
            <button type="button" className="knopf primaer" onClick={() => setDialog({ art: 'auftrag' })} disabled={!daten}>
              <IconPlus /> Neuer Auftrag
            </button>
          </div>
        </header>

        {!daten ? (
          <div className="zustand">
            {ladefehler ? (
              <>
                <p role="alert">{ladefehler}</p>
                <button type="button" className="knopf primaer" onClick={laden}>
                  Erneut versuchen
                </button>
              </>
            ) : (
              <p>Daten werden geladen …</p>
            )}
          </div>
        ) : ansicht.name === 'auftraege' ? (
          <AuftraegeAnsicht
            zeilen={zeilen}
            bezahlstufen={daten.bezahlstufen}
            eigeneSpalten={daten.eigeneSpalten}
            eigeneVerwaltung={eigeneVerwaltung}
            ausgeblendet={ausgeblendet.auftraege}
            spaltenAnsicht={spaltenAnsicht}
            onSpaltenAnsicht={aendereSpaltenAnsicht}
            onOeffnen={(auftrag) => setDialog({ art: 'auftrag', auftrag })}
            onKunde={(kundeId) => zeige({ name: 'kunden', kundeId })}
            onAendern={aendereZelle}
            onLoeschen={(auftraege) => void loescheAuftraege(auftraege)}
            freieZeilen={{
              bezahlstufen: daten.bezahlstufen,
              onAnlegen: (werte, kundeName) => legeZeileAn(werte, kundeName),
              onEinfuegen: (kopien) => void fuegeAuftraegeEin(kopien),
            }}
            vorschlaege={auftragsVorschlaege}
          />
        ) : (
          <KundenAnsicht
            kunden={daten.kunden}
            zeilen={zeilen}
            gewaehlt={ansicht.kundeId}
            ausgeblendet={ausgeblendet.kunde}
            spaltenAnsicht={spaltenAnsicht}
            onSpaltenAnsicht={aendereSpaltenAnsicht}
            onWaehlen={(kundeId) => zeige({ name: 'kunden', kundeId })}
            onNeueBestellung={(kundeId) => setDialog({ art: 'auftrag', kundeId })}
            onKundeBearbeiten={(kunde) => setDialog({ art: 'kunde', kunde })}
            onOeffnen={(auftrag) => setDialog({ art: 'auftrag', auftrag })}
            onAendern={aendereZelle}
            onLoeschen={(auftraege) => void loescheAuftraege(auftraege)}
            bezahlstufen={daten.bezahlstufen}
            eigeneSpalten={daten.eigeneSpalten}
            eigeneVerwaltung={eigeneVerwaltung}
            onZeileAnlegen={(werte, kundeId) => legeZeileAn(werte, kundeId)}
            onEinfuegen={(kopien, kundeId) => void fuegeAuftraegeEin(kopien, kundeId)}
            vorschlaege={vorschlaege}
          />
        )}
      </main>

      {daten && dialog?.art === 'auftrag' && (
        <AuftragDialog
          auftrag={dialog.auftrag}
          kundeId={dialog.kundeId}
          kunden={daten.kunden}
          artikelListe={artikelListe}
          bestellVorschlaege={bestellVorschlaege}
          bezahlstufen={daten.bezahlstufen}
          eigeneSpalten={daten.eigeneSpalten}
          bezVerwendung={bezVerwendung}
          onBezahlstufenSpeichern={speichereBezahlstufen}
          onSpeichern={speichereAuftrag}
          onLoeschen={loescheAuftrag}
          onSchliessen={() => setDialog(null)}
        />
      )}
      {dialog?.art === 'einstellungen' && (
        <EinstellungenDialog
          theme={theme}
          onTheme={waehleTheme}
          ausgeblendet={ausgeblendet}
          onKennzahl={schalteKennzahl}
          speicher={speicher}
          onSpeicher={setSpeicher}
          auftraege={daten?.auftraege.length ?? 0}
          onDatenNeu={() => {
            laden();
            ladeSpeicher();
          }}
          programm={programm}
          abgleich={abgleich}
          onAbgleich={zeigeAbgleich}
          onKonflikte={() => setDialog({ art: 'konflikte' })}
          onSchliessen={() => setDialog(null)}
        />
      )}
      {dialog?.art === 'konflikte' && (
        <KonflikteDialog onStatus={zeigeAbgleich} onDatenNeu={laden} onSchliessen={() => setDialog(null)} />
      )}
      {dialog?.art === 'kunde' && (
        <KundeDialog
          kunde={dialog.kunde}
          auftraege={daten?.auftraege.filter((a) => a.kundeId === dialog.kunde.id).length ?? 0}
          onSpeichern={(eingabe) => speichereKunde(eingabe, dialog.kunde)}
          onLoeschen={() => loescheKunde(dialog.kunde)}
          onSchliessen={() => setDialog(null)}
        />
      )}

      {daten && befehleOffen && (
        <Befehlsfenster
          befehle={befehle}
          kunden={daten.kunden}
          zeilen={zeilen}
          onKunde={(k) => zeige({ name: 'kunden', kundeId: k.id })}
          onAuftrag={(auftrag) => setDialog({ art: 'auftrag', auftrag })}
          onSchliessen={() => setBefehleOffen(false)}
        />
      )}

      {meldung && (
        <div className={`meldung${meldung.fehler ? ' fehler' : ''}`} role="status">
          {meldung.text}
          {meldung.aktion && (
            <button
              type="button"
              className="meldungsknopf"
              title={meldung.aktion.taste}
              onClick={() => {
                meldung.aktion?.tue();
                setMeldung(null);
              }}
            >
              {meldung.aktion.titel}
              {meldung.aktion.taste && <kbd>{meldung.aktion.taste}</kbd>}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

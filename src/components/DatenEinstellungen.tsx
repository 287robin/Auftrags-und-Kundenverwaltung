// Abschnitt "Daten & Speichern" der Einstellungen: Datenordner wählen,
// Auto-Save einstellen, die Excel-Vorlage wählen und eine Excel-Tabelle importieren.

import { useRef, useState } from 'react';
import type { Importergebnis, Ordnerpruefung, Speicherergebnis, Speicherort } from '../../shared/types.ts';
import { api } from '../api.ts';
import { ganzzahl } from '../format.ts';
import { IconDatenbank, IconImport, IconOrdner, IconSpeichern, IconUhrPfeil } from './Icons.tsx';

interface Props {
  speicher: Speicherort | null;
  onSpeicher: (s: Speicherort) => void;
  /** Zahl der vorhandenen Aufträge, um vor dem Ersetzen zu warnen */
  auftraege: number;
  /** Die Daten haben sich grundlegend geändert (anderer Ordner, Import): neu laden */
  onDatenNeu: () => void;
}

const fehlertext = (grund: unknown) => (grund instanceof Error ? grund.message : 'Das hat nicht geklappt.');

function autosaveText(minuten: number): string {
  return minuten === 0 ? 'Aus' : `alle ${minuten} Minuten`;
}

export function DatenEinstellungen({ speicher, onSpeicher, auftraege, onDatenNeu }: Props) {
  const [eingabe, setEingabe] = useState(speicher?.ordner ?? '');
  const [pruefung, setPruefung] = useState<Ordnerpruefung | null>(null);
  const [arbeitet, setArbeitet] = useState<string | null>(null);
  const [fehler, setFehler] = useState('');
  const [gewechselt, setGewechselt] = useState<string | null>(null);
  const [importDatei, setImportDatei] = useState<File | null>(null);
  const [importErgebnis, setImportErgebnis] = useState<Importergebnis | null>(null);
  const dateiwahl = useRef<HTMLInputElement>(null);
  const vorlagenwahl = useRef<HTMLInputElement>(null);
  /** Ergebnis nach dem Wählen der Vorlage; vorher: Name der bisherigen Excel-Datei */
  const [vorlageErgebnis, setVorlageErgebnis] = useState<{ ergebnis: Speicherergebnis; vorher: string } | null>(null);

  if (!speicher) {
    return <p className="gruppentext">Speicherort wird geladen …</p>;
  }
  const s = speicher;

  async function tue(status: string, schritt: () => Promise<void>) {
    setFehler('');
    setGewechselt(null);
    setArbeitet(status);
    try {
      await schritt();
    } catch (grund) {
      setFehler(fehlertext(grund));
    } finally {
      setArbeitet(null);
    }
  }

  async function ordnerWechseln(ordner: string) {
    const neu = await api.ordnerWechseln(ordner);
    setPruefung(null);
    setEingabe(neu.ordner);
    setGewechselt(neu.ordner);
    onSpeicher(neu);
    onDatenNeu();
  }

  /**
   * Gewählten Ordner übernehmen. Ist er leer, ziehen die Daten gleich um. Liegen
   * dort schon Daten, fragt das Programm vorher nach, weil es dann mit diesen
   * weiterarbeitet.
   */
  async function uebernimm(ordner: string) {
    const p = await api.ordnerPruefen(ordner);
    setEingabe(p.ordner);
    if (p.aktuell) {
      setPruefung(null);
      setFehler('Das ist bereits der aktuelle Datenordner.');
    } else if (p.vorhanden) {
      setPruefung(p);
    } else {
      setArbeitet('Daten werden in den neuen Ordner kopiert …');
      await ordnerWechseln(p.ordner);
    }
  }

  const pruefe = (ordner: string) => tue('Ordner wird geprüft …', () => uebernimm(ordner));

  const auswaehlen = () =>
    tue('Das Auswahlfenster von Windows ist offen …', async () => {
      const { ordner } = await api.ordnerAuswaehlen();
      if (ordner) await uebernimm(ordner);
    });

  const wechseln = (p: Ordnerpruefung) => tue('Ordner wird gewechselt …', () => ordnerWechseln(p.ordner));

  const importieren = (datei: File, ersetzen: boolean) =>
    tue(`„${datei.name}“ wird importiert …`, async () => {
      setImportDatei(null);
      setImportErgebnis(null);
      setImportErgebnis(await api.importieren(datei, ersetzen));
      onDatenNeu();
    });

  function vorlageGewaehlt(datei: File | undefined) {
    if (vorlagenwahl.current) vorlagenwahl.current.value = '';
    if (!datei) return;
    const vorher = s.excelDatei;
    void tue(`„${datei.name}“ wird als Vorlage geprüft und gespeichert …`, async () => {
      setVorlageErgebnis(null);
      const ergebnis = await api.excelVorlageWaehlen(datei);
      onSpeicher(ergebnis);
      setVorlageErgebnis({ ergebnis, vorher });
    });
  }

  const vorlageEntfernen = () =>
    tue('Vorlage wird entfernt …', async () => {
      setVorlageErgebnis(null);
      onSpeicher(await api.excelVorlageEntfernen());
    });

  function dateiGewaehlt(datei: File | undefined) {
    if (dateiwahl.current) dateiwahl.current.value = '';
    if (!datei) return;
    setImportErgebnis(null);
    if (auftraege > 0) setImportDatei(datei);
    else void importieren(datei, false);
  }

  const beschaeftigt = arbeitet != null;
  const geaendert = eingabe.trim() !== '' && eingabe.trim() !== s.ordner;

  return (
    <>
      {s.warnung && (
        <p className="fehlermeldung" role="alert">
          {s.warnung}
        </p>
      )}

      <div className="feld">
        <span id="titel-datenordner" className="feldtitel">
          <IconOrdner /> Datenordner
        </span>
        <div className="ordnerzeile">
          <input
            value={eingabe}
            onChange={(e) => {
              setEingabe(e.target.value);
              setPruefung(null);
              setFehler('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && geaendert) {
                e.preventDefault();
                void pruefe(eingabe);
              }
            }}
            aria-labelledby="titel-datenordner"
            spellCheck={false}
            disabled={s.fest || beschaeftigt}
          />
          {geaendert ? (
            <button type="button" className="knopf primaer" onClick={() => void pruefe(eingabe)} disabled={beschaeftigt}>
              Übernehmen
            </button>
          ) : (
            s.kannOrdnerWaehlen &&
            !s.fest && (
              <button type="button" className="knopf" onClick={() => void auswaehlen()} disabled={beschaeftigt}>
                Ordner wählen …
              </button>
            )
          )}
          <button
            type="button"
            className="knopf leise"
            onClick={() => void api.ordnerAnzeigen().catch((g: unknown) => setFehler(fehlertext(g)))}
            title="Datenordner im Explorer öffnen"
            disabled={beschaeftigt}
          >
            Öffnen
          </button>
        </div>
        <p className="feldhinweis">
          {s.fest
            ? 'Für diesen Start fest vorgegeben (Demo) – hier nicht änderbar.'
            : `Hier liegen die Datenbank (immer aktuell), der Ordner „Sicherungen“ und beim Speichern die Excel-Datei „${s.excelDatei}“. Ein Ordner in OneDrive oder auf einem USB-Stick ist möglich.`}
        </p>
      </div>

      {pruefung && (
        <div className="rueckfrage" role="alertdialog" aria-label="Datenordner wechseln">
          <p>
            In „{pruefung.ordner}“ liegen schon Daten ({ganzzahl(pruefung.auftraege ?? 0)} Aufträge). Das Programm arbeitet
            ab jetzt mit diesen weiter. Die bisherigen Daten bleiben unverändert im alten Ordner.
          </p>
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={() => setPruefung(null)} disabled={beschaeftigt}>
              Abbrechen
            </button>
            <button type="button" className="knopf primaer" onClick={() => void wechseln(pruefung)} disabled={beschaeftigt}>
              Ordner wechseln
            </button>
          </div>
        </div>
      )}

      {gewechselt && (
        <div className="rueckfrage erfolg" role="status">
          <p>
            Datenordner gewechselt. Die Datenbank und „{s.excelDatei}“ liegen jetzt in „{gewechselt}“ und werden ab jetzt
            dort gespeichert.
          </p>
        </div>
      )}

      <label className="feld">
        <span className="feldtitel">
          <IconUhrPfeil /> Auto-Save
        </span>
        <select
          value={s.autosaveMinuten}
          onChange={(e) =>
            void tue('Wird übernommen …', async () => onSpeicher(await api.autosave(Number(e.target.value))))
          }
          disabled={beschaeftigt}
        >
          {s.autosaveStufen.map((m) => (
            <option key={m} value={m}>
              {autosaveText(m)}
            </option>
          ))}
        </select>
        <span className="feldhinweis">
          Jede Änderung steht sofort in der Datenbank. Speichern (Knopf oben oder Strg+S) und Auto-Save legen
          zusätzlich eine Sicherung und „{s.excelDatei}“ im Datenordner ab – Auto-Save nur, wenn sich etwas geändert hat.
        </span>
      </label>

      <div className="feld">
        <span className="feldtitel">
          <IconSpeichern /> Excel-Vorlage
        </span>
        <div className="knopfgruppe">
          <button type="button" className="knopf" onClick={() => vorlagenwahl.current?.click()} disabled={beschaeftigt}>
            <IconDatenbank /> {s.excelVorlage ? 'Andere Vorlage wählen …' : 'Vorlage wählen …'}
          </button>
          {s.excelVorlage && (
            <button type="button" className="knopf leise" onClick={() => void vorlageEntfernen()} disabled={beschaeftigt}>
              Vorlage entfernen
            </button>
          )}
          <input
            ref={vorlagenwahl}
            type="file"
            accept=".xlsm,.xlsx,.xltm,.xltx"
            hidden
            onChange={(e) => vorlageGewaehlt(e.target.files?.[0])}
          />
        </div>
        <span className="feldhinweis">
          {s.excelVorlage
            ? `Beim Speichern entsteht „${s.excelDatei}“ als Kopie der Vorlage „${s.excelVorlage}“ im Datenordner: gleiches Blatt, gleiche Formate, Formeln und Makros, darin alle Aufträge aus dem Programm. Die Kürzel in „bez.“ heißen dort wie in der Excel-Tabelle.`
            : 'Mit der bisherigen Excel-Tabelle (.xlsm) als Vorlage wird beim Speichern eine Kopie davon mit allen Aufträgen aus dem Programm geschrieben, samt Formaten, Formeln und Makros. Ohne Vorlage legt das Programm eine eigene Excel-Datei an.'}
        </span>
      </div>

      {vorlageErgebnis && (
        <div className={`rueckfrage${vorlageErgebnis.ergebnis.hinweis ? '' : ' erfolg'}`} role="status">
          <p>
            {vorlageErgebnis.ergebnis.hinweis ??
              `Vorlage übernommen. „${vorlageErgebnis.ergebnis.excelDatei}“ liegt jetzt mit allen Aufträgen im Datenordner und wird bei jedem Speichern aktualisiert.`}
            {!vorlageErgebnis.ergebnis.hinweis &&
              vorlageErgebnis.vorher !== vorlageErgebnis.ergebnis.excelDatei &&
              ` Die bisherige „${vorlageErgebnis.vorher}“ wird nicht mehr aktualisiert und kann gelöscht werden.`}
          </p>
        </div>
      )}

      <div className="feld">
        <span className="feldtitel">
          <IconImport /> Excel-Tabelle importieren
        </span>
        <div className="knopfgruppe">
          <button type="button" className="knopf" onClick={() => dateiwahl.current?.click()} disabled={beschaeftigt}>
            <IconDatenbank /> Excel-Datei wählen …
          </button>
          <input
            ref={dateiwahl}
            type="file"
            accept=".xlsx,.xlsm"
            hidden
            onChange={(e) => dateiGewaehlt(e.target.files?.[0])}
          />
        </div>
        <span className="feldhinweis">
          Übernimmt die Aufträge aus der bisherigen Excel-Tabelle (.xlsm oder .xlsx) genau so, wie sie dort stehen. Die
          Kürzel der Spalte „bez.“ werden dabei den Bezahlstufen zugeordnet: 0b → offen, 0bg → bekommen, 0bgg → bek. +
          gel., 0bgb → bek. + bez., x bleibt abgeschlossen. Auch eine vom Programm gespeicherte „{s.excelDatei}“ lässt
          sich wieder einlesen.
        </span>
      </div>

      {importDatei && (
        <div className="rueckfrage" role="alertdialog" aria-label="Daten ersetzen">
          <p>
            Die vorhandenen {ganzzahl(auftraege)} Aufträge und alle Kunden werden durch den Inhalt von „{importDatei.name}“
            ersetzt. Vorher wird eine Sicherung angelegt.
          </p>
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={() => setImportDatei(null)} disabled={beschaeftigt}>
              Abbrechen
            </button>
            <button
              type="button"
              className="knopf gefahr"
              onClick={() => void importieren(importDatei, true)}
              disabled={beschaeftigt}
            >
              Ersetzen und importieren
            </button>
          </div>
        </div>
      )}

      {importErgebnis && (
        <div className="rueckfrage erfolg" role="status">
          <p>
            {ganzzahl(importErgebnis.auftraege)} Aufträge und {ganzzahl(importErgebnis.kunden)} Kunden übernommen.
            {importErgebnis.bezahlstufen && ' Die Bezahlstufen kamen aus der Datei mit.'}
            {importErgebnis.abweichungen > 0 &&
              ` ${importErgebnis.abweichungen} berechnete Zellen weichen von den Excel-Ergebnissen ab.`}
          </p>
          {importErgebnis.hinweiseAnzahl > 0 && (
            <details>
              <summary>{importErgebnis.hinweiseAnzahl} Hinweise zu einzelnen Zellen</summary>
              <ul>
                {importErgebnis.hinweise.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            </details>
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

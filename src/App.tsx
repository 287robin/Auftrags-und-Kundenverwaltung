// Rahmen der Anwendung: lädt die Daten, hält sie im Speicher und verteilt sie an
// die Ansichten. Alle Änderungen laufen über den Server und werden danach lokal
// nachgezogen, damit Tabelle und Summen sofort stimmen.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { berechne } from '../shared/calc.ts';
import type { Auftrag, AuftragEingabe, Daten, Kunde, KundeEingabe } from '../shared/types.ts';
import { api } from './api.ts';
import logoBild from './assets/logo-demo.svg';
import { bestellWerte } from './filter.ts';
import { begruessung, datumLang, ganzzahl } from './format.ts';
import { ladeAusgeblendet, mitSichtbarkeit, speichereAusgeblendet } from './kennzahlen.ts';
import type { Ausgeblendet, Bereich } from './kennzahlen.ts';
import type { Zeile } from './spalten.ts';
import { aktuellesTheme, setzeTheme } from './theme.ts';
import type { Theme } from './theme.ts';
import { AuftraegeAnsicht } from './components/AuftraegeAnsicht.tsx';
import { AuftragDialog } from './components/AuftragDialog.tsx';
import { EinstellungenDialog } from './components/EinstellungenDialog.tsx';
import { IconKunden, IconListe, IconPlus, IconZahnrad, Logo } from './components/Icons.tsx';
import { KundeDialog } from './components/KundeDialog.tsx';
import { KundenAnsicht } from './components/KundenAnsicht.tsx';

type Ansicht = { name: 'auftraege' } | { name: 'kunden'; kundeId: number | null };

type OffenerDialog =
  | { art: 'auftrag'; auftrag?: Auftrag; kundeId?: number }
  | { art: 'kunde'; kunde?: Kunde }
  | { art: 'einstellungen' }
  | null;

/** Die Ansicht steht in der Adresse (#kunden/12), damit Neuladen und Zurück funktionieren. */
function leseAnsicht(): Ansicht {
  const [name, id] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (name === 'kunden') return { name: 'kunden', kundeId: id && Number.isInteger(Number(id)) ? Number(id) : null };
  return { name: 'auftraege' };
}

function alsAdresse(a: Ansicht): string {
  return a.name === 'kunden' ? `#kunden${a.kundeId == null ? '' : `/${a.kundeId}`}` : '#auftraege';
}

export function App() {
  const [daten, setDaten] = useState<Daten | null>(null);
  const [ladefehler, setLadefehler] = useState('');
  const [ansicht, setAnsicht] = useState<Ansicht>(leseAnsicht);
  const [dialog, setDialog] = useState<OffenerDialog>(null);
  const [meldung, setMeldung] = useState<{ text: string; fehler: boolean } | null>(null);
  const [theme, setTheme] = useState<Theme>(aktuellesTheme);

  const [ausgeblendet, setAusgeblendet] = useState<Ausgeblendet>(ladeAusgeblendet);

  function waehleTheme(neu: Theme) {
    setzeTheme(neu);
    setTheme(neu);
  }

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

  useEffect(() => {
    const beiWechsel = () => setAnsicht(leseAnsicht());
    window.addEventListener('hashchange', beiWechsel);
    return () => window.removeEventListener('hashchange', beiWechsel);
  }, []);

  useEffect(() => {
    if (!meldung) return;
    const uhr = window.setTimeout(() => setMeldung(null), meldung.fehler ? 6000 : 2500);
    return () => window.clearTimeout(uhr);
  }, [meldung]);

  const zeige = (a: Ansicht) => {
    window.location.hash = alsAdresse(a);
    setAnsicht(a);
  };

  const zeilen = useMemo<Zeile[]>(() => {
    if (!daten) return [];
    const namen = new Map(daten.kunden.map((k) => [k.id, k.name]));
    return daten.auftraege.map((a) => ({ a, kunde: namen.get(a.kundeId) ?? '(unbekannt)', b: berechne(a) }));
  }, [daten]);
  const bestellVorschlaege = useMemo(() => bestellWerte(zeilen).slice(0, 40).map((b) => b.wert), [zeilen]);

  function uebernimmAuftrag(a: Auftrag, neu: boolean) {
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
    const auftrag =
      id == null ? await api.auftragAnlegen({ ...eingabe, kundeId }) : await api.auftragAendern(id, { ...eingabe, kundeId });
    uebernimmAuftrag(auftrag, id == null);
    setMeldung({ text: id == null ? 'Auftrag angelegt.' : 'Auftrag gespeichert.', fehler: false });
  }

  /** Änderung einer einzelnen Zelle direkt in der Tabelle. */
  async function aendereZelle(a: Auftrag, aenderung: Partial<AuftragEingabe>) {
    const { id, position: _position, ...bisher } = a;
    try {
      uebernimmAuftrag(await api.auftragAendern(id, { ...bisher, ...aenderung }), false);
    } catch (grund) {
      setMeldung({ text: grund instanceof Error ? grund.message : 'Speichern fehlgeschlagen.', fehler: true });
    }
  }

  async function loescheAuftrag(a: Auftrag) {
    await api.auftragLoeschen(a.id);
    setDaten((d) => d && { ...d, auftraege: d.auftraege.filter((x) => x.id !== a.id) });
    setMeldung({ text: 'Auftrag gelöscht.', fehler: false });
  }

  async function speichereKunde(eingabe: KundeEingabe, vorhandener?: Kunde) {
    const kunde = vorhandener ? await api.kundeAendern(vorhandener.id, eingabe) : await api.kundeAnlegen(eingabe);
    uebernimmKunde(kunde, !vorhandener);
    setMeldung({ text: vorhandener ? 'Kunde gespeichert.' : 'Kunde angelegt.', fehler: false });
    if (!vorhandener) zeige({ name: 'kunden', kundeId: kunde.id });
  }

  const menue = [
    { name: 'auftraege' as const, titel: 'Aufträge', icon: <IconListe /> },
    { name: 'kunden' as const, titel: 'Kunden', icon: <IconKunden /> },
  ];
  const anzahl = ansicht.name === 'auftraege' ? daten?.auftraege.length : daten?.kunden.length;

  return (
    <div className="app">
      <nav className="seitenleiste" aria-label="Hauptmenü">
        <div className="marke">
          <img className="markenbild" src={logoBild} alt="Auftragsverwaltung" width={640} height={187} />
          {/* In der schmalen Seitenleiste wäre das Logo zu klein; dort steht nur das Reifensymbol. */}
          <span className="markenlogo" aria-hidden="true">
            <Logo groesse={24} />
          </span>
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

      <main className="inhalt">
        <header className="kopfleiste">
          <div>
            <p className="gruss">
              {begruessung()} · {datumLang()}
            </p>
            <h1>
              {ansicht.name === 'auftraege' ? 'Aufträge' : 'Kunden'}
              {anzahl != null && <span className="titelzahl"> {ganzzahl(anzahl)}</span>}
            </h1>
          </div>
          <div className="knopfgruppe">
            <button type="button" className="knopf" onClick={() => setDialog({ art: 'kunde' })} disabled={!daten}>
              <IconPlus /> Neuer Kunde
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
            ausgeblendet={ausgeblendet.auftraege}
            onOeffnen={(auftrag) => setDialog({ art: 'auftrag', auftrag })}
            onKunde={(kundeId) => zeige({ name: 'kunden', kundeId })}
            onAendern={aendereZelle}
          />
        ) : (
          <KundenAnsicht
            kunden={daten.kunden}
            zeilen={zeilen}
            gewaehlt={ansicht.kundeId}
            ausgeblendet={ausgeblendet.kunde}
            onWaehlen={(kundeId) => zeige({ name: 'kunden', kundeId })}
            onNeueBestellung={(kundeId) => setDialog({ art: 'auftrag', kundeId })}
            onKundeBearbeiten={(kunde) => setDialog({ art: 'kunde', kunde })}
            onOeffnen={(auftrag) => setDialog({ art: 'auftrag', auftrag })}
            onAendern={aendereZelle}
          />
        )}
      </main>

      {daten && dialog?.art === 'auftrag' && (
        <AuftragDialog
          auftrag={dialog.auftrag}
          kundeId={dialog.kundeId}
          kunden={daten.kunden}
          bestellVorschlaege={bestellVorschlaege}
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
          onSchliessen={() => setDialog(null)}
        />
      )}
      {dialog?.art === 'kunde' && (
        <KundeDialog
          kunde={dialog.kunde}
          onSpeichern={(eingabe) => speichereKunde(eingabe, dialog.kunde)}
          onSchliessen={() => setDialog(null)}
        />
      )}

      {meldung && (
        <div className={`meldung${meldung.fehler ? ' fehler' : ''}`} role="status">
          {meldung.text}
        </div>
      )}
    </div>
  );
}

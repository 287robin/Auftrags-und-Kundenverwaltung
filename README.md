# Auftrags- und Kundenverwaltung

Lokales Programm für einen kleinen Handelsbetrieb, das eine über Jahre
gewachsene Excel-Tabelle mit Makros ablöst. Die Beispieldaten zeigen einen
Reifenhandel. Aufträge und Kunden werden in einem eigenen Programmfenster
(Windows, mit Installer und Updates) oder im Browser gepflegt, die Daten
bleiben in einer SQLite-Datei in einem frei wählbaren Ordner auf dem eigenen
Rechner. Wer an mehreren Geräten arbeitet, kann sie zusätzlich über eine
eigene Supabase-Datenbank abgleichen lassen.

![Auftragsansicht im Farbschema Mattglas mit eingeklappter Seitenleiste, Kennzahlen, Filtern samt Knöpfen je Bezahlstufe und Tabelle; drei Zeilen sind über die Haken links ausgewählt, darunter ihre Summen](docs/auftraege.png)

Die Screenshots zeigen frei erfundene Beispieldaten (`npm run demo`).

## Ausgangslage

Die bisherige Arbeitsmappe enthielt mehrere tausend Auftragszeilen, sechs
Formelspalten und zwei VBA-Makros. Sie funktionierte, hatte aber typische
Schwächen: Kunden existierten nur als frei getippter Name je Zeile,
Telefonnummern verloren als Zahl ihre führende Null, einzelne Formeln
lieferten `#WERT!`, und Filtern war nur über den Autofilter möglich.

Ziel war, die gewohnte Tabelle **eins zu eins** zu übernehmen – gleiche
Spalten, gleiche Überschriften, gleiche Rechenergebnisse – und darauf
aufbauend Kunden als eigene Einträge, bessere Filter und eine sichere
Dateneingabe zu ergänzen.

## Funktionen

**Aufträge**

- Tabelle mit allen Spalten der Excel-Vorlage, fixierter Kundenspalte und
  flüssigem Scrollen auch bei mehreren tausend Zeilen
- Bearbeiten direkt in der Zelle mit einem Klick oder im Dialog; Tab springt
  wie in Excel in die nächste Zelle der Zeile. Beim Eintippen schlägt jede
  Spalte außer Datum und Preisen die bisher eingetragenen Werte vor, häufigste
  zuerst; bei `bez.` die Bezahlstufen mit ihrer Bezeichnung
- Unter den Aufträgen stehen wie in Excel immer fünf freie Zeilen. Ein Klick
  in eine Zelle genügt, um einen neuen Auftrag Spalte für Spalte einzutippen;
  Formeln wie `inkl.EK` rechnen dabei schon mit. Sobald der Kunde eingetragen
  ist, wird der Auftrag angelegt – ein unbekannter Name legt den Kunden neu an.
  In der Kundenansicht steht der Kunde fest, dort zählt schon der erste Eintrag
- Volltextsuche, Zeitraum, Bezahlstatus und Bestellquelle als Filter. Neben
  „Alle“ gibt es einen Knopf je Bezahlstufe, mit ihrer Farbe; mehrere Stufen
  lassen sich zusammen wählen, „Alle“ hebt die Auswahl wieder auf. Filter und
  Sortierung gelten beim nächsten Öffnen wieder
- Filterzeile je Spalte: Text, Zahlenvergleiche (`>100`, `<=50`), Bereiche
  (`100-200`) und `leer`
- Zeilen auswählen über Haken links: Klick, Umschalt+Klick für einen
  Bereich, Ziehen über die Haken, der Haken im Kopf oder Strg+A für alle.
  Wie in Excel geht es auch durch Ziehen mit gedrückter Maustaste über die
  Zeilen (mit Strg zusätzlich); ein einfacher Klick trägt dagegen ein. Am
  oberen oder unteren Rand läuft die Liste beim Ziehen weiter, je weiter
  draußen, desto schneller.
  Unten erscheinen die Summen der Auswahl unter der jeweiligen Spalte
  (Mittelwert im Tooltip); Strg+C kopiert die Zeilen zum Einfügen in Excel.
  Esc oder ein Klick in eine freie Zeile hebt die Auswahl auf
- Löschen mit Rückfrage: Entf, der Papierkorb in der Summenzeile und
  „Löschen“ im Rechtsklick-Menü einer Zeile fragen erst nach und nennen die
  betroffenen Aufträge mit Kunde, Datum, Artikel und Betrag; der Fokus steht
  auf „Abbrechen“. Als zweites Sicherheitsnetz bietet die Meldung danach
  „Rückgängig“ an (auch Strg+Z); die Aufträge kommen mit Nummer und an ihren
  Platz zurück
- Strg + Mausrad vergrößert oder verkleinert die Tabelle wie in Excel, in
  Schritten von 10 % zwischen 50 und 200 %. Die Zeile unter der Maus bleibt
  dabei stehen; die Größe gilt für beide Tabellen und wird gemerkt
- Rechtsklick auf eine Überschrift öffnet ein Menü: Spalte umbenennen,
  sortieren, den Inhalt links, mittig oder rechts ausrichten, entfernen und
  entfernte Spalten wieder anzeigen (die Werte bleiben dabei gespeichert).
  Spalten lassen sich per Ziehen an der Überschrift verschieben; die Spalte
  steht dann zur Probe am neuen Platz, übernommen wird nach einer kurzen
  Rückfrage. Die Breite zieht man wie in Excel am rechten Rand der
  Überschrift, ein Doppelklick dort stellt sie zurück. Namen und Ausrichtung
  gelten in beiden Tabellen, Entfernen, Reihenfolge und Breite je Tabelle;
  gespeichert im Browser
- Eigene Spalten: „Neue Spalte rechts einfügen …“ im selben Menü legt eine
  Spalte für Text, Zahlen oder ein Datum an. Sie lässt sich wie die übrigen
  eintragen, filtern, sortieren und summieren, steht im Auftragsdialog unter
  „Weitere Spalten“ und wird in der Excel-Datei ab Spalte U mitgespeichert.
  Gelöscht wird sie samt Inhalt nur nach einer Rückfrage und mit Sicherung
- Sortieren per Klick auf die Überschrift. Standard wie in Excel: nach
  Datum, die neuesten Aufträge unten; die Tabelle beginnt am Ende
- Kennzahlen der aktuellen Auswahl über der Tabelle: Aufträge, Umsatz,
  Einkauf, Deckungsbeitrag mit Marge und offene Beträge
- Auftragsdialog in klar getrennten Gruppen (Kunde, Auftrag, Notiz,
  Bezahlung, Bestellung & Lager). Die Preise stehen wie die Excel-Spalten
  E, G, H, J, K, M, N, O in einer Zeile – gleiche Reihenfolge, Namen und
  Breitenverhältnis – und rechnen live mit denselben Formeln
- Artikel werden beim Tippen aus den bisherigen Aufträgen vorgeschlagen,
  mit Häufigkeit und letztem Verkauf; Auswahl auch per Pfeiltasten
- Bezahlung in Stufen: `0` offen (rot) · `0b` offen – bekommen (grün) ·
  `0bg` offen – bekommen und geliefert · `x` abgeschlossen · `0bb` offen –
  bekommen und bezahlt. Wie in Excel zählt nur `x` als bezahlt, alle anderen
  bei den Summen und beim Filter „Offen“ als offen.
- Über das Zahnrad bei „Bezahlung“ im Auftragsdialog lassen sich die Stufen
  einstellen: Bezeichnung, Text in der Liste, Farbe, Reihenfolge und ob eine
  Stufe als bezahlt zählt. Auch das Kürzel ist änderbar; es wird dann in
  allen Aufträgen dieser Stufe mitgeändert. Neue Stufen kommen hinzu,
  unbenutzte können weg; Stufen, die schon in Aufträgen stehen, bleiben.

**Kunden**

- Neue Kunden entstehen direkt beim Anlegen eines Auftrags; bearbeiten und
  nach Name oder Telefon suchen in der Kundenansicht. Wird ein Kunde von
  außen geöffnet (Link in der Tabelle, Strg+K), springt die Liste zu ihm
- Kunden löschen im Dialog „Bearbeiten“ nach Rückfrage. Hat der Kunde
  Aufträge, nennt die Rückfrage ihre Zahl; sie werden mitgelöscht, vorher
  legt das Programm eine Sicherung der Datenbank an
- Kennzahlen je Kunde (Umsatz, Deckungsbeitrag, offen, letzter Auftrag)
- Neue Bestellung direkt beim Kunden anlegen; im Auftragsdialog werden
  bestehende Kunden beim Tippen vorgeschlagen

**Speichern und Daten**

- Jede Änderung steht sofort in der Datenbank – auch ohne Speichern geht
  nichts verloren. Der Knopf „Speichern“ oben (oder Strg+S) legt wie in Excel
  zusätzlich einen Stand ab: eine Sicherung der Datenbank und `Aufträge.xlsx`
  im Aufbau der alten Tabelle, mit Formeln, Farben der Bezahlstufen und Links.
  Neben dem Knopf steht, wann zuletzt gespeichert wurde oder ob seitdem
  etwas geändert ist
- Auto-Save in den Einstellungen: aus oder alle 5, 10, 15, 30 oder 60
  Minuten, nur wenn sich etwas geändert hat
- Excel-Vorlage in den Einstellungen: Ist die bisherige Excel-Tabelle als
  Vorlage gewählt, entsteht beim Speichern statt `Aufträge.xlsx` eine
  `Aufträge.xlsm` als Kopie davon – dasselbe Blatt mit Formaten, bedingten
  Formatierungen, Filter, vorbereiteten Leerzeilen und Makros, darin alle
  Aufträge aus dem Programm. Zeilen, in denen derselbe Kunde steht wie in der
  Vorlage, behalten ihre Formate von dort; die Kürzel in `bez.` heißen wie in
  der Excel-Tabelle (`0b` offen, `0bg` bekommen, `0bgb` bekommen und bezahlt).
  Kunden, Bezahlstufen und eigene Spalten liegen unsichtbar als eigener
  XML-Teil in der Datei, damit ein Import wieder alles herausholt
- Datenordner in den Einstellungen wählbar, über das Auswahlfenster von
  Windows oder als Pfad – auch in OneDrive oder auf einem USB-Stick. In
  einen leeren Ordner ziehen die Daten gleich nach der Auswahl um, und die
  Excel-Datei wird sofort dort gespeichert; eine gewählte Excel-Vorlage zieht
  mit. Liegen dort schon Daten, fragt das Programm nach und arbeitet dann mit
  diesen weiter. Der alte Ordner bleibt unverändert
- Excel-Tabelle importieren in den Einstellungen: die alte `.xlsm` oder eine
  vom Programm gespeicherte `Aufträge.xlsx` bzw. `Aufträge.xlsm`. Die Kürzel
  der Spalte `bez.` werden den Bezahlstufen zugeordnet; vorhandene Daten
  werden erst nach Rückfrage und einer Sicherung ersetzt

**Online-Abgleich (optional)**

- Die Daten bleiben auf dem Rechner und liegen zusätzlich in einer eigenen
  Supabase-Datenbank. Jedes Gerät holt beim Start und danach alle 30 Sekunden
  den neuesten Stand und lädt eigene Änderungen wenige Sekunden später hoch.
  Ohne Internet läuft alles wie vorher; abgeglichen wird, sobald die
  Verbindung wieder da ist
- Anmeldung einmal je Gerät mit E-Mail-Adresse und Passwort. Gespeichert wird
  nur die Anmeldung, mit Windows verschlüsselt, nie das Passwort
- Drei Stufen in den Einstellungen: **Aus**, **Probelauf** (lädt nur hoch und
  vergleicht, ändert hier nie etwas) und **Voll** (beide Richtungen)
- Nichts wird still überschrieben. Ändern zwei Geräte verschiedene Felder
  desselben Auftrags, gelten beide Änderungen. Ändern sie dasselbe Feld
  verschieden, oder löscht eines, was das andere geändert hat, fragt das
  Programm: Ein Dialog zeigt je Feld beide Stände zur Wahl. Bis dahin bleibt
  der Stand auf diesem Gerät
- Auch ein offenes Fenster ist geschützt: Speichert man einen Auftrag, den
  ein anderes Gerät inzwischen geändert hat, übernimmt das Programm nur die
  eigenen Änderungen. Hat das andere Gerät dasselbe Feld geändert, wird
  nichts gespeichert, und die Anzeige lädt neu
- Nach jedem Abgleich vergleicht das Programm Anzahl und Summen (Stück, EK,
  VK netto und brutto) auf den Cent genau mit der Datenbank. „Alles einzeln
  prüfen“ vergleicht zusätzlich jeden Datensatz Feld für Feld. Die Kopfleiste
  zeigt den Stand („Abgeglichen“, „offline“, „1 Konflikt“ …)
- Bevor Daten aus der Cloud übernommen werden, legt das Programm eine
  Sicherung an (höchstens eine je Stunde, 48 aufbewahrt)

**Darstellung**

- Oberfläche in Glasoptik mit orangem Akzent und nur leicht gerundeten Ecken
- Die Seitenleiste ist eingeklappt und zeigt nur Symbole, damit die Tabelle
  mehr Platz hat. Mit der Maus über Aufträge oder Kunden klappt sie über den
  Inhalt auf, mit Logo und Beschriftungen
- Drei Farbschemata, umschaltbar über das Zahnrad unten links:
  Orange · Weiß, Orange · Schwarz und Mattglas. Mattglas fasst Seitenleiste
  und Inhalt in ein dunkles Glasfenster, zeigt alle Kennzahlen in derselben
  ruhigen Kartenform mit kleinen Beschriftungen und hat genau einen hellen
  Hauptknopf. Die Wahl wird gespeichert; beim ersten Start gilt die
  Einstellung des Betriebssystems.
- Kennzahl-Karten in den Einstellungen einzeln ein- und ausblendbar,
  getrennt für die Aufträge-Übersicht und die Kundenansicht
- Befehlsfenster mit Strg+K: Schnellaktionen (neuer Auftrag, Speichern,
  Ansicht, Einstellungen, Farbschema) und Suche nach Kunden und Aufträgen.
  Pfeiltasten wählen, Enter öffnet den Treffer, Esc schließt

![Befehlsfenster mit der Suche „probst“: oben passende Kunden mit Telefon und Zahl der Aufträge, darunter passende Aufträge mit Kunde, Datum und Betrag](docs/befehle.png)

![Kundenansicht im Farbschema Mattglas: links die Kundenliste, rechts der gewählte Kunde mit Kennzahlen und seinen Aufträgen](docs/kunden.png)

## Technik

| Bereich    | Eingesetzt                                                              |
| ---------- | ----------------------------------------------------------------------- |
| Oberfläche | React 19, TypeScript, Vite – ohne UI-Bibliothek, eigenes CSS            |
| Server     | Node.js (`node:http`), TypeScript wird von Node direkt ausgeführt       |
| Datenbank  | SQLite über das eingebaute `node:sqlite`                                |
| Tests      | `node:test`                                                             |
| Excel      | `exceljs` für Import und Export, `jszip` für die Kopie der Vorlage      |
| Programm   | Electron mit Installer (electron-builder, NSIS), gebündelt mit Rolldown |
| Updates    | electron-updater über GitHub Releases, auch aus einem privaten Repo     |
| Abgleich   | Supabase (Postgres) über Auth und RPC per `fetch`, ohne Client-Paket    |

```
shared/   Rechenregeln und Datentypen – von Server, Import und Oberfläche genutzt
server/   HTTP-Server, Datenbankschema, Datenzugriff mit Eingabeprüfung,
          Excel lesen und schreiben, Datenordner und Einstellungen
programm/ Programmfenster (Electron): Fenster, Dialoge von Windows, Updates
src/      Oberfläche; filter.ts und format.ts sind reine Logik ohne React
supabase/ Schema und Funktionen der Abgleich-Datenbank (einmal ausführen)
tools/    Excel-Import für die Kommandozeile, Demo-Daten, Bau des Installers
tests/    Tests für Rechenregeln, Bezahlstufen, Filter, Sortierung, Excel,
          Server-Zugang, Ordnerwechsel, Löschen mit Rückgängig, eigene
          Spalten, Spaltenansicht, gemerkte Filter, Tabellenzoom und den
          Online-Abgleich (gegen echtes Postgres in WASM über PGlite)
```

Einige bewusste Entscheidungen:

- **Wenige Abhängigkeiten.** Server und Datenbank kommen ohne Zusatzpakete
  aus; zur Laufzeit werden nur React und – für Import und Export – exceljs
  und jszip geladen.
- **Eine Stelle für die Rechenregeln.** Was Excel in Formeln und Makros
  verteilt hatte, steht getestet in `shared/calc.ts`.
- **Vorlage statt Nachbau.** Für die Excel-Kopie nach Vorlage schreibt
  `server/excelVorlage.ts` direkt in das XML der Vorlage und ersetzt nur die
  Zeilen des ersten Blatts und deren Links. exceljs würde beim Speichern
  Makros und unbekannte Teile verlieren; so bleibt alles andere Byte für
  Byte, wie es war.
- **Datenzugriff gekapselt.** Die Oberfläche spricht nur mit der REST-API,
  SQL steht in `server/repo.ts` und, für den Abgleich, in
  `server/abgleich*.ts`.
- **Ein Server, zwei Wege.** `server/server.ts` startet den Server; aus der
  Kommandozeile läuft er auf Port 5180 für den Browser, im Programmfenster
  im selben Prozess auf einem freien Port. Das Fenster lädt die Oberfläche
  über die feste Adresse `app://programm/` und reicht jede Anfrage weiter –
  so bleiben die Einstellungen im `localStorage` über Neustarts erhalten.
- **Daten bleiben lokal.** Der Server lauscht nur auf `127.0.0.1`, und
  Anfragen, die am Rechner etwas auslösen (Auswahlfenster, Import), brauchen
  einen eigenen Header, den fremde Webseiten nicht senden dürfen. Im
  Programmfenster legt das Programm jeder Anfrage zusätzlich einen
  zufälligen Zugangsschlüssel bei; andere Programme auf dem Rechner bekommen
  keine Daten. Der Datenordner ist von Git ausgeschlossen.
- **Sicherungen ohne Zutun.** Im Unterordner `Sicherungen` entsteht beim
  Start einmal täglich eine Kopie der Datenbank (30 Tage aufbewahrt), bei
  jedem Speichern eine weitere (die letzten 20) und vor jedem Import oder
  Löschen eines Kunden eine, die bleibt. Geschrieben wird mit `VACUUM INTO`
  bzw. erst in eine Zwischendatei – ein Absturz hinterlässt keine halbe
  Datei.
- **Lokal zuerst, Cloud nebenbei.** Das Programm arbeitet immer mit der
  SQLite-Datei; die Online-Datenbank ist eine zweite Ablage. Trigger merken
  sich jede Änderung, auch die aus dem Excel-Import. Jeder Datensatz
  hat in der Cloud eine Versionsnummer: Gespeichert wird dort nur, wenn das
  Gerät die aktuelle Version kannte, sonst führt das Gerät die Felder
  zusammen oder fragt nach. Jede Änderung trägt eine eigene Kennung; geht
  eine Antwort unterwegs verloren, wird sie beim zweiten Senden erkannt und
  nicht doppelt gebucht.
- **Zahlen exakt.** In der Cloud liegen die Datensätze als `jsonb`, dessen
  Zahlen exakte Dezimalzahlen sind (95.106 bleibt 95.106). Die Kontrollsummen
  rechnet das Programm mit ganzen Zahlen nach und vergleicht sie mit den
  `numeric`-Summen von Postgres als Text – ohne Rundung auf dem Weg.
- **Kein direkter Tabellenzugriff.** In Supabase ist Row Level Security ohne
  Freigaben aktiv; das Programm ruft nur vier Funktionen auf, die prüfen, ob
  der angemeldete Benutzer zum Betrieb gehört. Der öffentliche Schlüssel
  allein öffnet damit nichts.

## Ausprobieren

Voraussetzung: [Node.js](https://nodejs.org) ab Version 24.

```bash
npm install
npm run demo
```

`npm run demo` legt erfundene Beispieldaten im Ordner `demo-daten/` an und
öffnet das Programm unter <http://localhost:5180>.

## Mit eigenen Daten arbeiten

Die bisherige Excel-Tabelle lässt sich in den Einstellungen unter „Daten &
Speichern“ importieren. Dasselbe geht auf der Kommandozeile:

```bash
npm run import -- "C:\Pfad\zur\Tabelle.xlsm"
```

Der Import erwartet den Aufbau der ursprünglichen Tabelle (siehe Kopf von
[`server/excel.ts`](server/excel.ts)), meldet bereinigte Werte und
überschreibt vorhandene Daten nur mit `--ersetzen` – nach einer
automatischen Sicherung.

Danach genügt unter Windows ein Doppelklick auf `start.bat`. Läuft das
Programm schon, öffnet sich nur der Browser; läuft noch ein älterer Stand
(etwa nach einem Update), wird er automatisch abgelöst. Alternativ:

```bash
npm run build
npm start
```

## Als Windows-Programm weitergeben

```bash
npm run programm
```

baut einen Installer nach `programm-bau/ausgabe/` (rund 110 MB). Er
installiert das Programm mit einem Klick und ohne Administratorrechte, mit
Verknüpfung auf dem Desktop und im Startmenü. Das Programm öffnet ein eigenes
Fenster, ein Browser wird nicht gebraucht. Es enthält keine Daten: Beim
ersten Start ist die Liste leer, und die bisherige Excel-Tabelle lässt sich in
den Einstellungen importieren.

- Datenordner beim ersten Start: `Dokumente\Auftragsverwaltung`, die
  Einstellungen stehen in `%APPDATA%\Auftragsverwaltung`. Beides liegt
  außerhalb des Programms und bleibt bei Updates und beim Deinstallieren
  erhalten.
- Beim Schließen mit ungespeicherten Änderungen fragt das Programm wie Excel,
  ob gespeichert werden soll. Ein zweiter Start holt das offene Fenster nach
  vorn; Größe, Lage und Zoom (Strg + Plus/Minus) merkt es sich.
- Der Installer ist nicht signiert. Windows SmartScreen warnt deshalb beim
  ersten Start; über „Weitere Informationen“ → „Trotzdem ausführen“ geht es
  weiter.

`npm run programm:start` bündelt nur und startet das Programmfenster direkt,
ohne Installer.

### Updates

Neue Versionen kommen über GitHub Releases. `marke/update.json` nennt das
Repo und einen Schlüssel, der dort nur lesen darf (Fine-grained Token mit
„Contents: Read-only“ für dieses eine Repo):

```json
{ "repo": "besitzer/name", "schluessel": "github_pat_…" }
```

Der Schlüssel wird in das Programm gebaut; so kann es auch aus einem
privaten Repo laden. Eine neue Version veröffentlichen:

```bash
npm version patch --no-git-tag-version
npm run release -- "Was neu ist"
```

`release` baut den Installer und lädt ihn mit dem Zugang der GitHub-CLI
(`gh auth login`) als Release hoch. Installierte Programme suchen kurz nach
dem Start und dann alle vier Stunden danach. Die Kopfleiste zeigt dann
„Update“: Ein Klick lädt es herunter, ein zweiter startet das Programm neu,
ungespeicherte Änderungen werden vorher gespeichert. Unter Einstellungen →
„Programm & Updates“ stehen die Version und die Suche von Hand. Ohne
`update.json` bietet das Programm keine Updates an.

## Online-Abgleich einrichten

Einmal je Betrieb, im kostenlosen Tarif von [Supabase](https://supabase.com)
(500 MB Datenbank; mehrere tausend Aufträge belegen wenige MB):

1. Neues Projekt anlegen. Im **SQL Editor** den Inhalt von
   [`supabase/abgleich.sql`](supabase/abgleich.sql) ausführen. Erneutes
   Ausführen schadet nicht.
2. Unter **Authentication → Users → Add user** einen Benutzer mit
   E-Mail-Adresse und Passwort anlegen („Auto Confirm User“ an).
3. Unter **Authentication → Sign In / Providers** „Allow new users to sign
   up“ ausschalten, damit sich niemand sonst ein Konto anlegt.
4. Im Programm unter Einstellungen → „Online-Abgleich“ die Projekt-Adresse
   und den öffentlichen Schlüssel (`sb_publishable_…`, unter **Project
   Settings → API Keys**) eintragen und anmelden. Der geheime Schlüssel
   gehört nie ins Programm; das Programm lehnt ihn ab.
5. Auf dem Gerät mit den Daten zuerst **Probelauf** wählen: Das Programm
   lädt alles hoch und meldet, ob Anzahl und Summen übereinstimmen. Passt
   alles, auf **Voll** stellen.
6. Weitere Geräte: anmelden und **Voll** wählen. Ein Gerät ohne Daten holt
   alles aus der Cloud; ist die Cloud noch leer, wartet es und holt die
   Daten, sobald sie hochgeladen sind. Hat es schon eigene Daten, fragt es,
   bevor es sie durch den Stand der Cloud ersetzt (nach einer Sicherung).

Adresse und Schlüssel lassen sich auch in `marke/cloud.json` hinterlegen,
dann bringt das gebaute Programm sie schon mit:

```json
{ "url": "https://….supabase.co", "schluessel": "sb_publishable_…" }
```

Kostenlose Projekte pausiert Supabase nach einer Woche ohne Zugriff. Das
Programm arbeitet dann lokal weiter und meldet „offline“; nach dem
Fortsetzen im Supabase-Dashboard gleicht es nach. Im Demo-Modus gibt es
keinen Abgleich.

## Eigener Name und eigenes Logo

Das Repository enthält einen neutralen Namen, ein Demo-Logo und ein neutrales
Programmsymbol. Ein Betrieb legt seine eigenen in den Ordner `marke/`, der
von Git ausgeschlossen ist:

```
marke/marke.json   {"name": "Name des Betriebs"}
marke/logo.svg     oder logo.png / logo.webp, etwa 640 × 187 Pixel
marke/symbol.png   Programmsymbol, quadratisch, mindestens 256 × 256 Pixel
marke/update.json  Zugang für Updates (siehe oben)
marke/cloud.json   Projekt-Adresse und öffentlicher Schlüssel für den Abgleich
```

Der Name erscheint im Fenstertitel, im Startmenü, im Namen des Installers
und in den Ordnern, die das Programm anlegt; das Logo oben in der
Seitenleiste, das Symbol in der Taskleiste. `npm run programm` nimmt alles
mit. Im Demo-Modus gelten immer Demo-Name und Demo-Logo.

Viele Logos sind für dunklen Grund gemacht. Im hellen Farbschema bekommt ein
eigenes Logo deshalb eine feine dunkle Kontur, damit helle oder durchsichtige
Teile nicht im Hintergrund verschwinden.

## Entwicklung

```bash
npm run dev        # Server und Oberfläche mit automatischem Neuladen
npm test           # Tests
npm run typecheck  # Typprüfung
```

## Ausblick

- Weitere Menüpunkte (z. B. Auswertungen, Lagerbestand)
- Kunden zusammenführen, die in der alten Tabelle unterschiedlich
  geschrieben wurden
- Installer signieren, damit der SmartScreen-Hinweis entfällt
- Weitere Benutzer für denselben Betrieb in der Oberfläche einladen
  (bisher melden sich alle Geräte mit demselben Konto an)

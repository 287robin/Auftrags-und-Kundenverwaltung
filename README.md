# Auftrags- und Kundenverwaltung

Windows-Programm, mit dem ein kleiner Handelsbetrieb seine Aufträge und
Kunden verwaltet. Die Daten liegen in einer lokalen SQLite-Datenbank, auf
Wunsch gleichen mehrere Geräte über Supabase ab. Das Programm installiert
sich ohne Administratorrechte und aktualisiert sich selbst über GitHub
Releases.

![Auftragsansicht im Farbschema Mattglas mit eingeklappter Seitenleiste, Kennzahlen, Filtern samt Knöpfen je Bezahlstufe und Tabelle; drei Zeilen sind über die Haken links ausgewählt, darunter ihre Summen](docs/auftraege.png)

<sub>Alle Screenshots zeigen erfundene Beispieldaten (`npm run demo`) im Farbschema Mattglas.</sub>

**Auf einen Blick**

- React 19 und TypeScript, Node.js-Server mit `node:sqlite`, Electron
- Preise, Summen und Deckungsbeitrag an einer Stelle berechnet und getestet
- Import und Export als Excel-Datei, auch in eine eigene Vorlage mit Makros
- Optionaler Abgleich über Supabase, offline-fähig, mit Konflikterkennung
  und Kontrollsummen auf den Cent
- Automatische Updates und Sicherungen, über 100 Tests

## Funktionen

**Aufträge**

- Tabelle mit Bearbeiten direkt in der Zelle: Tab springt weiter, freie
  Zeilen für neue Aufträge, Vorschläge aus den bisherigen Einträgen
- Filter nach Text, Zeitraum, Bezahlstufen, Bestellquelle und je Spalte
  (`>100`, `100-200`, `leer`); Filter und Sortierung bleiben gemerkt
- Zeilen auswählen per Haken, Ziehen oder Strg+A, mit Summen je Spalte;
  Strg+C kopiert die Auswahl in eine Tabellenkalkulation
- Löschen mit Rückfrage, danach „Rückgängig“ (Strg+Z)
- Spalten umbenennen, verschieben, ausrichten, ausblenden und in der Breite
  ziehen; eigene Spalten für Text, Zahl oder Datum
- Kennzahlen über der Tabelle: Umsatz, Einkauf, Deckungsbeitrag mit Marge,
  offene Beträge
- Bezahlstufen (`0` offen bis `x` abgeschlossen) mit Kürzel, Bezeichnung und
  Farbe frei einstellbar

**Kunden**

- Kundenansicht mit Suche nach Name oder Telefon, Kennzahlen je Kunde und
  allen Aufträgen
- Neue Kunden entstehen beim Eintragen eines Auftrags; Löschen nur nach
  Rückfrage und mit Sicherung

**Speichern und Daten**

- Jede Änderung steht sofort in der Datenbank. Strg+S legt zusätzlich eine
  Sicherung und eine Excel-Datei ab; Auto-Save alle 5 bis 60 Minuten
- Export auch in eine eigene Excel-Vorlage (`.xlsm`), deren Formate und
  Makros erhalten bleiben
- Import aus Excel; Datenordner frei wählbar, auch OneDrive oder USB-Stick
- Sicherungen ohne Zutun: täglich, bei jedem Speichern und vor jedem Import
  oder Löschen eines Kunden

**Online-Abgleich (optional)**

- Die Daten bleiben lokal und liegen zusätzlich in einer eigenen
  Supabase-Datenbank. Abgeglichen wird alle 30 Sekunden; ohne Internet läuft
  alles weiter
- Nichts wird still überschrieben: Änderungen an verschiedenen Feldern werden
  zusammengeführt, bei demselben Feld zeigt ein Dialog beide Stände zur Wahl
- Nach jedem Abgleich prüft das Programm Anzahl und Summen auf den Cent; ein
  Probelauf lädt nur hoch und vergleicht

**Programm und automatische Updates**

- Windows-Installer ohne Administratorrechte; Daten und Einstellungen
  bleiben bei Updates und beim Deinstallieren erhalten
- Das Programm ist mit einem GitHub-Repo verbunden, auch einem privaten. Es
  sucht kurz nach dem Start und alle vier Stunden nach einem neuen Release
  und zeigt dann „Update“: Ein Klick lädt nur die geänderten Teile, ein
  zweiter speichert und startet neu

**Oberfläche**

- Drei Farbschemata: Orange · Weiß, Orange · Schwarz und Mattglas
- Eingeklappte Seitenleiste für mehr Platz, Kennzahl-Karten ein- und
  ausblendbar, Zoom mit Strg + Mausrad
- Befehlsfenster mit Strg+K für Aktionen und die Suche nach Kunden und
  Aufträgen

<p>
  <img src="docs/kunden.png" width="49%" alt="Kundenansicht im Farbschema Mattglas: links die Kundenliste, rechts der gewählte Kunde mit Kennzahlen und seinen Aufträgen">
  <img src="docs/befehle.png" width="49%" alt="Befehlsfenster mit der Suche „probst“: oben passende Kunden, darunter passende Aufträge mit Kunde, Datum und Betrag">
</p>

## Technik

| Bereich    | Eingesetzt                                                              |
| ---------- | ----------------------------------------------------------------------- |
| Oberfläche | React 19, TypeScript, Vite – ohne UI-Bibliothek, eigenes CSS            |
| Server     | Node.js (`node:http`), TypeScript wird von Node direkt ausgeführt       |
| Datenbank  | SQLite über das eingebaute `node:sqlite`                                |
| Tests      | `node:test`, der Abgleich gegen echtes Postgres (PGlite)                |
| Excel      | `exceljs` für Import und Export, `jszip` für den Export in Vorlagen     |
| Programm   | Electron mit Installer (electron-builder, NSIS), gebündelt mit Rolldown |
| Updates    | electron-updater über GitHub Releases, auch aus einem privaten Repo     |
| Abgleich   | Supabase (Postgres) über Auth und RPC per `fetch`, ohne Client-Paket    |

```
shared/    Rechenregeln und Datentypen für Server, Import und Oberfläche
server/    HTTP-Server, Datenbankschema, Datenzugriff, Excel, Abgleich
programm/  Programmfenster (Electron), Dialoge von Windows, Updates
src/       Oberfläche
supabase/  Schema und Funktionen der Abgleich-Datenbank
tools/     Import über die Kommandozeile, Demo-Daten, Bau des Installers
tests/     Tests
```

**Bewusste Entscheidungen**

- **Wenige Abhängigkeiten.** Server und Datenbank kommen ohne Zusatzpakete
  aus; zur Laufzeit werden nur React, exceljs und jszip geladen.
- **Rechenregeln an einer Stelle.** Preise, Summen und Deckungsbeitrag
  stehen getestet in `shared/calc.ts` und gelten für Server, Import und
  Oberfläche.
- **Vorlage bleibt unangetastet.** Beim Export in eine `.xlsm`-Vorlage
  schreibt `server/excelVorlage.ts` direkt in deren XML und ersetzt nur die
  Zeilen; Makros und alles andere bleiben Byte für Byte erhalten.
- **Lokal zuerst.** Das Programm arbeitet immer mit SQLite. Trigger merken
  sich jede Änderung; in der Cloud trägt jeder Datensatz eine Versionsnummer
  und jede Änderung eine Kennung, damit nichts doppelt gebucht wird.
- **Zahlen exakt.** Kontrollsummen rechnet das Programm mit ganzen Zahlen nach
  und vergleicht sie mit den `numeric`-Summen von Postgres als Text.
- **Abgesichert.** Der Server lauscht nur auf `127.0.0.1`; das Programmfenster
  legt jeder Anfrage einen zufälligen Schlüssel bei. In Supabase gilt Row
  Level Security ohne Freigaben, das Programm ruft nur vier Funktionen auf,
  die den Benutzer prüfen.
- **Ein Server, zwei Wege.** Derselbe Server läuft für den Browser auf Port
  5180 oder im Programmfenster hinter `app://programm/`.

## Ausprobieren

Voraussetzung: [Node.js](https://nodejs.org) ab Version 24.

```bash
npm install
npm run demo       # erfundene Beispieldaten, öffnet http://localhost:5180
npm run dev        # Entwicklung mit automatischem Neuladen
npm test           # Tests
npm run typecheck  # Typprüfung
```

## Einrichtung

<details>
<summary><b>Daten aus Excel importieren</b></summary>

Eine Excel-Tabelle lässt sich in den Einstellungen unter „Daten & Speichern“
importieren, oder auf der Kommandozeile:

```bash
npm run import -- "C:\Pfad\zur\Tabelle.xlsm"
```

Den erwarteten Aufbau beschreibt der Kopf von
[`server/excel.ts`](server/excel.ts). Vorhandene Daten ersetzt der Import nur
mit `--ersetzen`, nach einer Sicherung. Ohne Installer startet `start.bat` den
Server und öffnet den Browser.

</details>

<details>
<summary><b>Windows-Programm bauen</b></summary>

```bash
npm run programm        # Installer nach programm-bau/ausgabe/
npm run programm:start  # nur bündeln und das Fenster direkt starten
```

Der Installer enthält keine Daten. Beim ersten Start liegen sie in
`Dokumente\Auftragsverwaltung`, die Einstellungen in
`%APPDATA%\Auftragsverwaltung`. Er ist nicht signiert; Windows SmartScreen
warnt deshalb beim ersten Start („Weitere Informationen“ → „Trotzdem
ausführen“).

</details>

<details>
<summary><b>Updates veröffentlichen</b></summary>

`marke/update.json` nennt das Repo für die Releases und einen Schlüssel, der
dort nur lesen darf (Fine-grained Token, „Contents: Read-only“). Er wird in
das Programm gebaut, so lädt es auch aus einem privaten Repo:

```json
{ "repo": "besitzer/name", "schluessel": "github_pat_…" }
```

```bash
npm version patch --no-git-tag-version
npm run release -- "Was neu ist"
```

`release` baut den Installer und lädt ihn mit dem Zugang der GitHub-CLI
(`gh auth login`) als Release hoch. Ohne `update.json` bietet das Programm
keine Updates an.

</details>

<details>
<summary><b>Online-Abgleich einrichten</b></summary>

Einmal je Betrieb, im kostenlosen Tarif von [Supabase](https://supabase.com):

1. Projekt anlegen und im **SQL Editor**
   [`supabase/abgleich.sql`](supabase/abgleich.sql) ausführen.
2. Unter **Authentication → Users** einen Benutzer mit E-Mail und Passwort
   anlegen und unter **Sign In / Providers** neue Anmeldungen abschalten.
3. Im Programm unter Einstellungen → „Online-Abgleich“ Projekt-Adresse und
   öffentlichen Schlüssel (`sb_publishable_…`) eintragen und anmelden. Den
   geheimen Schlüssel lehnt das Programm ab.
4. Auf dem Gerät mit den Daten zuerst **Probelauf** wählen, passt alles,
   **Voll**. Weitere Geräte melden sich an und holen die Daten.

Adresse und Schlüssel können auch in `marke/cloud.json` stehen, dann bringt
das gebaute Programm sie mit. Pausiert Supabase ein Projekt, arbeitet das
Programm lokal weiter und gleicht später nach.

</details>

<details>
<summary><b>Eigener Name und eigenes Logo</b></summary>

Das Repository enthält einen neutralen Namen und ein Demo-Logo. Eigene liegen
im Ordner `marke/`, der von Git ausgeschlossen ist:

```
marke/marke.json   {"name": "Name des Betriebs"}
marke/logo.svg     oder logo.png / logo.webp, etwa 640 × 187 Pixel
marke/symbol.png   Programmsymbol, mindestens 256 × 256 Pixel
marke/update.json  Zugang für Updates
marke/cloud.json   Projekt-Adresse und öffentlicher Schlüssel
```

</details>

## Ausblick

- Auswertungen und Lagerbestand als weitere Menüpunkte
- Kunden zusammenführen, die früher unterschiedlich geschrieben wurden
- Installer signieren
- Mehrere Benutzer je Betrieb

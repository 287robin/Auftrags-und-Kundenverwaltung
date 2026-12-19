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
- Ganze Aufträge kopieren (Strg+C, Knopf oder Rechtsklick) und mit Strg+V
  oder Rechtsklick in eine freie Zeile als neue Aufträge einfügen
- Rechtsklick auf eine Zelle kopiert nur ihren Wert, in jeder Spalte, und setzt
  einen kopierten Wert in eine andere Zelle oder eine freie Zeile ein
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

**Wunsch-Chat mit KI (optional)**

- Ein Symbol über den Einstellungen öffnet einen kleinen Chat: Wünsche und
  Ideen tippen oder diktieren (Spracheingabe von Windows)
- Claude fragt bei Bedarf nach, fasst den Wunsch zusammen und reicht ihn mit
  Plan und Risikoeinschätzung ein
- Der Inhaber bekommt ihn per Telegram und entscheidet mit zwei Knöpfen:
  **Umsetzen** lässt Claude Code die Änderung samt Tests in GitHub umsetzen
  und einen Pull Request öffnen, **Veröffentlichen** führt ihn zusammen und
  liefert die neue Version als Update aus. Ohne diese Klicks ändert sich nichts
- Vor dem Veröffentlichen zeigt ein Bildschirmfoto aus dem Demo-Modus die
  Änderung (`tools/bildschirmfoto.ts`, steuert Chrome ohne Zusatzpaket)

**Programm und automatische Updates**

- Windows-Installer ohne Administratorrechte; Daten und Einstellungen
  bleiben bei Updates und beim Deinstallieren erhalten
- Das Programm ist mit einem GitHub-Repo verbunden, auch einem privaten. Es
  sucht kurz nach dem Start und alle vier Stunden nach einem neuen Release
  und zeigt dann „Update“: Ein Klick lädt nur die geänderten Teile, ein
  zweiter speichert und startet neu

**Oberfläche**

- Fünf Farbschemata: Orange · Weiß, Orange · Schwarz, Mattglas, Büro · Orange und Büro · Dunkel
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
| Wunsch-KI  | Claude Opus 5.5 in einer Supabase Edge Function, Claude Code mit Sonnet 5.5 in Actions |

```
shared/    Rechenregeln und Datentypen für Server, Import und Oberfläche
server/    HTTP-Server, Datenbankschema, Datenzugriff, Excel, Abgleich
programm/  Programmfenster (Electron), Dialoge von Windows, Updates
src/       Oberfläche
supabase/  Datenbank für Abgleich und Wünsche, Edge Functions des Wunsch-Chats
.github/   Workflow, der freigegebene Wünsche umsetzt und veröffentlicht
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
- **Mensch entscheidet.** Der Wunsch-Chat setzt nichts von selbst um: Erst
  der Klick des Inhabers startet die Umsetzung, ein zweiter veröffentlicht.
  Claude Code arbeitet ohne Schreibrechte und ohne weitere Schlüssel; ein
  eigener Schritt prüft die Änderung, lässt Typprüfung und Tests laufen und
  öffnet erst dann den Pull Request.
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
<summary><b>Wunsch-Chat einrichten</b></summary>

Vorbereitung, alles mit eigenen Konten:

1. In Telegram bei **@BotFather** mit `/newbot` einen Bot anlegen und den
   Token kopieren.
2. Auf [platform.claude.com](https://platform.claude.com) einen API-Schlüssel
   anlegen und ein Ausgabenlimit setzen.
3. Zwei Fine-grained Tokens auf GitHub: einer nur für dieses Repo mit
   „Actions: Read and write“, einer nur für das Update-Repo mit
   „Contents: Read and write“.

Dann `node tools/wunsch-einrichten.ts` ausführen. Das Skript fragt die
Schlüssel verdeckt ab, legt Tabellen und Edge Functions in Supabase an,
verbindet den Telegram-Bot, setzt die Secrets in Supabase und GitHub und
schreibt `marke/wunsch.json`. Mit dem nächsten Release erscheint der Chat im
Programm.

Kosten: Eine Chatnachricht kostet mit Claude Opus 5.5 ein bis drei Cent, eine
Umsetzung mit Claude Code (Sonnet 5.5) je nach Umfang etwa ein bis zwei
Dollar (höchstens 15 $ je Lauf). Je Installation sind 60 Nachrichten und 5 Wünsche pro Tag möglich.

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
marke/wunsch.json  Projekt des Wunsch-Chats (legt das Einrichtungsskript an)
```

</details>

## Ausblick

- Auswertungen und Lagerbestand als weitere Menüpunkte
- Kunden zusammenführen, die früher unterschiedlich geschrieben wurden
- Installer signieren
- Mehrere Benutzer je Betrieb

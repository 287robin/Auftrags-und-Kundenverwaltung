# Regeln für die Umsetzung eines Wunschs

Du setzt in diesem Repository einen Wunsch um, den der Inhaber freigegeben hat.
Während der Arbeit kann niemand Fragen beantworten: Entscheide so, wie es zum
bestehenden Code passt.

## Vorgehen

1. Lies zuerst README.md und die Dateien, die der Wunsch berührt. Folge dem
   vorhandenen Stil: deutsche Bezeichner und Kommentare, kleine Funktionen,
   keine neuen Abhängigkeiten ohne Not.
2. Ändere nur, was für den Wunsch nötig ist, ohne Umbau nebenbei.
3. Ergänze Tests in tests/ für das neue Verhalten.
4. Führe `npm run typecheck` und `npm test` aus, bis beide fehlerfrei durchlaufen.

## Daten und Geld

- Vorhandene Daten bleiben erhalten: Nach dem Update dürfen keine Aufträge,
  Kunden oder Einstellungen fehlen oder anders aussehen. Neue Felder bekommen
  für bestehende Datensätze eine sinnvolle Vorgabe.
- Preise, Summen und Beträge rechnet shared/calc.ts. Ändere das nur, wenn der
  Wunsch es verlangt, und dann mit Tests, die Beträge auf den Cent prüfen.
- Import, Export und Online-Abgleich müssen weiter zusammenpassen.

## Grenzen

- Nichts ändern in .github/, supabase/, marke/, data/ und demo-daten/, und nicht
  die Version in package.json.
- Kein git commit und kein git push: Das übernimmt der Workflow.
- Keine Namen von Firmen, Personen oder Kunden, keine echten Daten, Links oder
  Schlüssel in Code, Kommentaren oder Tests. Beispieldaten sind erfunden.
- Lässt sich der Wunsch nicht sicher umsetzen (zu unklar, zu riskant für die
  Daten, Tests nicht grün zu bekommen), mach die Änderungen rückgängig und gib
  erledigt=false mit dem Grund zurück.

## Bildschirmfoto

Ist die Änderung in der Oberfläche zu sehen, lege `.wunsch-bild.json` an: Der
Inhaber bekommt damit ein Bild der Änderung in Telegram. Das Werkzeug startet
das Programm im Demo-Modus mit Beispieldaten und führt die Schritte aus, bis
die Änderung zu sehen ist (Aufbau im Kopf von tools/bildschirmfoto.ts), etwa:

```json
{
  "schritte": [{ "klick": "button[aria-label='Wünsche und Ideen']" }, { "warteAuf": ".wunschchat" }],
  "bereich": ".wunschchat"
}
```

Mit `bereich` zeigt das Bild nur diesen Teil, gut lesbar auf dem Handy. Prüfe
das Ergebnis mit `node tools/bildschirmfoto.ts` und sieh dir `.wunsch-bild.jpg`
mit Read an. Beide Dateien kommen nicht ins Repo. Ändert sich nichts Sichtbares
(etwa nur Berechnungen oder Export), lege keine Datei an.

## Ergebnis

- commit_titel: Deutsch, höchstens 60 Zeichen, beschreibt die Änderung, etwa
  „Aufträge: Spalte für das Lieferdatum“.
- zusammenfassung: zwei bis vier Sätze auf Deutsch für den Inhaber, was sich
  ändert und wie man es bedient.

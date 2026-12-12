// Übernimmt die Auftragstabelle aus der Excel-Datei in die Datenbank – dasselbe
// wie "Excel importieren" in den Einstellungen, nur von der Kommandozeile.
//
//   npm run import -- "C:\Pfad\zur\Tabelle.xlsm"            (nur in eine leere Datenbank)
//   npm run import -- "C:\Pfad\zur\Tabelle.xlsm" --ersetzen (vorher Sicherung, dann alles neu)
//
// Den Aufbau der Tabelle beschreibt server/excel.ts.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DB_DATEI, oeffneDb, sichereDb, zaehleAuftraege } from '../server/db.ts';
import { leseExcel, uebernimmExcel } from '../server/excel.ts';
import { ladeKonfig, startOrdner } from '../server/ordner.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const ersetzen = args.includes('--ersetzen');
  const datei = args.find((a) => !a.startsWith('--'));
  if (!datei) {
    console.error('Aufruf: npm run import -- "<Pfad zur Excel-Datei>" [--ersetzen]');
    process.exit(1);
  }

  console.log(`Lese ${datei} …`);
  const inhalt = await leseExcel(readFileSync(datei));

  const ordner = startOrdner(ladeKonfig());
  const db = oeffneDb(join(ordner, DB_DATEI));
  const vorhanden = zaehleAuftraege(db);
  if (vorhanden > 0 && !ersetzen) {
    console.error(
      `Die Datenbank in ${ordner} enthält bereits ${vorhanden} Aufträge. Zum Überschreiben mit --ersetzen ` +
        'aufrufen (vorher wird automatisch eine Sicherung angelegt).',
    );
    process.exit(1);
  }
  if (vorhanden > 0) console.log(`Sicherung des alten Stands: ${sichereDb(db, ordner, 'vor-import')}`);

  const { auftraege, kunden } = uebernimmExcel(db, inhalt);
  db.close();

  console.log(`\n${auftraege} Aufträge und ${kunden} Kunden übernommen nach ${ordner}.`);
  if (inhalt.hinweise.length) {
    console.log(`\n${inhalt.hinweise.length} Hinweise:`);
    for (const h of inhalt.hinweise) console.log(`  - ${h}`);
  }
  if (inhalt.nurImProgramm.length) {
    console.log(
      `\n${inhalt.nurImProgramm.length} Zellen waren in Excel leer oder fehlerhaft (z. B. Zahl als Text) ` +
        `und werden jetzt berechnet: ${inhalt.nurImProgramm.join(', ')}`,
    );
  }
  if (inhalt.abweichungen.length) {
    console.log(`\n${inhalt.abweichungen.length} Zellen weichen von den Excel-Ergebnissen ab:`);
    for (const a of inhalt.abweichungen.slice(0, 30)) console.log(`  - ${a}`);
    if (inhalt.abweichungen.length > 30) console.log(`  … und ${inhalt.abweichungen.length - 30} weitere`);
  } else {
    console.log('Kontrolle bestanden: Alle berechneten Werte stimmen mit den Excel-Formeln überein.');
  }
}

main().catch((fehler: unknown) => {
  console.error(fehler);
  process.exit(1);
});

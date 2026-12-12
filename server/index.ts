// Start aus der Kommandozeile (npm start, start.bat): Server auf Port 5180,
// die Oberfläche läuft im Browser. Mit --oeffnen öffnet sie sich gleich.
//
// Läuft auf dem Port schon ein älterer Stand des Programms, wird er abgelöst,
// damit nach einem Update nicht unbemerkt der alte Server antwortet.

import { spawn } from 'node:child_process';
import { KONFIG_PFAD, PROGRAMMNAME } from './ordner.ts';
import { HOST, NEUSTART_KOPF, VERSION, starteServer } from './server.ts';
import type { LaufenderServer } from './server.ts';

const PORT = Number(process.env.PORT ?? 5180);
const ADRESSE = `http://localhost:${PORT}`;
const BROWSER_OEFFNEN = process.argv.includes('--oeffnen');

function oeffneBrowser(): void {
  if (process.platform !== 'win32') return;
  spawn('cmd', ['/c', 'start', '', ADRESSE], { detached: true, stdio: 'ignore' }).unref();
}

async function laufendeVersion(): Promise<string | null> {
  try {
    const antwort = await fetch(`http://${HOST}:${PORT}/api/version`);
    return antwort.ok ? ((await antwort.json()) as { version: string }).version : null;
  } catch {
    return null;
  }
}

async function portFrei(): Promise<boolean> {
  return fetch(`http://${HOST}:${PORT}/api/version`).then(
    () => false,
    () => true,
  );
}

let server: LaufenderServer | null = null;

function beende(): void {
  void (server?.schliesse() ?? Promise.resolve()).finally(() => process.exit(0));
}

/**
 * Der Port ist belegt. Läuft dort derselbe Programmstand, wird nur der Browser
 * geöffnet (zweiter Start per Doppelklick). Läuft ein älterer Stand, wird er
 * abgelöst.
 */
async function portBelegt(abgeloest: boolean): Promise<void> {
  const version = await laufendeVersion();
  if (version === VERSION) {
    console.log(`Das Programm läuft bereits auf ${ADRESSE}.`);
    if (BROWSER_OEFFNEN) oeffneBrowser();
    process.exit(0);
  }
  if (version === null || abgeloest) {
    console.error(
      `\nAuf ${ADRESSE} läuft schon ein Programm, das sich nicht ablösen lässt ` +
        '(z. B. ein älteres Programmfenster). Bitte dieses schließen und neu starten.',
    );
    process.exit(1);
  }
  console.log('Ein älterer Stand des Programms läuft noch und wird abgelöst ...');
  await fetch(`http://${HOST}:${PORT}/api/beenden`, { method: 'POST', headers: { [NEUSTART_KOPF]: '1' } }).catch(
    () => null,
  );
  for (let versuch = 0; versuch < 50 && !(await portFrei()); versuch++) {
    await new Promise((weiter) => setTimeout(weiter, 100));
  }
  await starte(true);
}

async function starte(abgeloest = false): Promise<void> {
  try {
    server = await starteServer({ port: PORT, onBeenden: beende });
  } catch (fehler) {
    if ((fehler as NodeJS.ErrnoException).code === 'EADDRINUSE') return portBelegt(abgeloest);
    console.error(`\n${fehler instanceof Error ? fehler.message : String(fehler)}`);
    process.exit(1);
  }
  console.log(`${PROGRAMMNAME}: ${ADRESSE}`);
  console.log(`Einstellungen: ${KONFIG_PFAD}`);
  console.log('Dieses Fenster offen lassen, solange das Programm benutzt wird.');
  if (BROWSER_OEFFNEN) oeffneBrowser();
}

process.on('SIGINT', beende);
process.on('SIGTERM', beende);
await starte();

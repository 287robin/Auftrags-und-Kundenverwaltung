// Programmfenster (Electron): startet den Server im selben Prozess und zeigt die
// Oberfläche in einem eigenen Fenster – ohne Browser und ohne Adresszeile.
//
// Die Oberfläche lädt über app://programm/. Diese Adresse bleibt immer gleich,
// die Einstellungen der Oberfläche (localStorage) bleiben so erhalten. Jede
// Anfrage reicht das Programm mit einem zufälligen Zugangsschlüssel an den
// Server auf einem freien Port weiter; andere Programme auf dem Rechner kennen
// den Schlüssel nicht und bekommen keine Daten.

import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { format } from 'node:util';
import { BrowserWindow, Menu, app, dialog, nativeTheme, protocol, safeStorage, screen, shell } from 'electron';
import type { Rectangle } from 'electron';
import { MARKE } from '../server/marke.ts';
import { KONFIG_PFAD } from '../server/ordner.ts';
import { ZUGANG_KOPF, starteServer } from '../server/server.ts';
import type { LaufenderServer } from '../server/server.ts';
import type { Tresor } from '../server/cloud.ts';
import { richteUpdatesEin, updateZugang } from './updates.ts';

const SCHEMA = 'app';
const STARTSEITE = `${SCHEMA}://programm/`;

// Programmdaten von Electron (Zwischenspeicher, localStorage) neben die
// Einstellungen: %APPDATA%\<Name>, bei Tests der Ordner aus AUFTRAGSVERWALTUNG_KONFIG.
app.setName(MARKE.name);
app.setPath('userData', dirname(KONFIG_PFAD));

protocol.registerSchemesAsPrivileged([
  { scheme: SCHEMA, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// ---------- Protokoll ----------

/** Im installierten Programm gibt es keine Konsole: Meldungen in eine Datei schreiben. */
function protokolliereInDatei(): void {
  const datei = join(app.getPath('userData'), 'protokoll.log');
  try {
    mkdirSync(dirname(datei), { recursive: true });
    if (existsSync(datei) && statSync(datei).size > 1_000_000) renameSync(datei, `${datei}.alt`);
  } catch {
    // ohne Protokoll weiter
  }
  for (const art of ['log', 'warn', 'error'] as const) {
    const original = console[art].bind(console);
    console[art] = (...teile: unknown[]) => {
      original(...teile);
      try {
        appendFileSync(datei, `${new Date().toISOString()} ${art === 'log' ? '' : `${art.toUpperCase()} `}${format(...teile)}\n`);
      } catch {
        // Protokoll ist nicht wichtig genug, um daran zu scheitern
      }
    };
  }
}
if (app.isPackaged) protokolliereInDatei();

// ---------- Fensterlage merken ----------

interface Fensterlage {
  bounds?: Rectangle;
  maximiert: boolean;
  zoom: number;
}

const LAGE_DATEI = join(app.getPath('userData'), 'fenster.json');

function ladeLage(): Fensterlage {
  try {
    const roh = JSON.parse(readFileSync(LAGE_DATEI, 'utf8')) as Partial<Fensterlage>;
    const b = roh.bounds;
    // Nur übernehmen, wenn das Fenster noch auf einem vorhandenen Bildschirm läge.
    const sichtbar =
      b != null &&
      screen.getAllDisplays().some(({ workArea: w }) => b.x < w.x + w.width - 100 && b.x + b.width > w.x + 100 && b.y >= w.y - 10 && b.y < w.y + w.height - 100);
    return { bounds: sichtbar ? b : undefined, maximiert: roh.maximiert ?? true, zoom: Number(roh.zoom) || 0 };
  } catch {
    return { maximiert: true, zoom: 0 };
  }
}

function merkeLage(fenster: BrowserWindow): void {
  try {
    const lage: Fensterlage = {
      bounds: fenster.getNormalBounds(),
      maximiert: fenster.isMaximized(),
      zoom: fenster.webContents.getZoomLevel(),
    };
    writeFileSync(LAGE_DATEI, JSON.stringify(lage));
  } catch {
    // nächstes Mal eben mit Standardgröße
  }
}

// ---------- Anmeldung beim Online-Abgleich ----------

/**
 * Die Sitzung des Online-Abgleichs (nie das Passwort) liegt verschlüsselt mit
 * dem Schutz von Windows: Nur dieses Windows-Konto kann sie lesen. Ohne diesen
 * Schutz bleibt sie nur im Speicher, die Anmeldung gilt dann bis zum Beenden.
 */
function verschluesselterTresor(): Tresor {
  const datei = join(app.getPath('userData'), 'cloud-sitzung.bin');
  let imSpeicher: string | null = null;
  return {
    lies() {
      if (!safeStorage.isEncryptionAvailable()) return imSpeicher;
      try {
        return existsSync(datei) ? safeStorage.decryptString(readFileSync(datei)) : null;
      } catch {
        return null;
      }
    },
    schreibe(inhalt) {
      if (!safeStorage.isEncryptionAvailable()) {
        imSpeicher = inhalt;
        return;
      }
      if (inhalt == null) {
        if (existsSync(datei)) writeFileSync(datei, Buffer.alloc(0));
        return;
      }
      writeFileSync(`${datei}.neu`, safeStorage.encryptString(inhalt));
      renameSync(`${datei}.neu`, datei);
    },
  };
}

// ---------- Start ----------

let server: LaufenderServer | null = null;
let fenster: BrowserWindow | null = null;
/** Ungespeicherte Änderungen sind geklärt, das Fenster darf zugehen. */
let schliessenErlaubt = false;

function zeigeFenster(): void {
  if (!fenster) return;
  if (fenster.isMinimized()) fenster.restore();
  fenster.show();
  fenster.focus();
}

/** Vor einem Update: offene Änderungen speichern und den Server sauber beenden. */
async function vorUpdate(): Promise<void> {
  schliessenErlaubt = true;
  if (server?.ungespeichert()) await server.speichere().catch((fehler: unknown) => console.error(fehler));
  if (fenster) merkeLage(fenster);
  await server?.schliesse();
}

function erstelleFenster(lage: Fensterlage): BrowserWindow {
  const f = new BrowserWindow({
    ...(lage.bounds ?? { width: 1400, height: 900 }),
    minWidth: 900,
    minHeight: 560,
    title: MARKE.name,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141414' : '#f5f5f5',
    autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, spellcheck: false },
  });

  f.once('ready-to-show', () => {
    if (lage.maximiert) f.maximize();
    f.webContents.setZoomLevel(lage.zoom);
    f.show();
  });

  // Links nach außen im Browser öffnen, das Fenster selbst bleibt beim Programm.
  f.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  f.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(STARTSEITE)) e.preventDefault();
  });

  // Rechtsklick in ein Eingabefeld: Ausschneiden, Kopieren und Einfügen wie
  // gewohnt. Ohne das zeigt das Programmfenster dort gar kein Menü.
  f.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable) return;
    Menu.buildFromTemplate([
      { label: 'Ausschneiden', role: 'cut', enabled: p.editFlags.canCut },
      { label: 'Kopieren', role: 'copy', enabled: p.editFlags.canCopy },
      { label: 'Einfügen', role: 'paste', enabled: p.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Alles auswählen', role: 'selectAll', enabled: p.editFlags.canSelectAll },
    ]).popup({ window: f });
  });

  // Strg + Plus/Minus/0 vergrößert wie im Browser; F12 nur beim Ausprobieren.
  f.webContents.on('before-input-event', (e, taste) => {
    if (taste.type !== 'keyDown') return;
    const wc = f.webContents;
    if (taste.control && (taste.key === '+' || taste.key === '=')) wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4));
    else if (taste.control && taste.key === '-') wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3));
    else if (taste.control && taste.key === '0') wc.setZoomLevel(0);
    else if (!app.isPackaged && taste.key === 'F12') wc.toggleDevTools();
    else return;
    e.preventDefault();
  });

  // Wie Excel: beim Schließen mit ungespeicherten Änderungen nachfragen.
  f.on('close', (e) => {
    merkeLage(f);
    if (schliessenErlaubt || !server?.ungespeichert()) return;
    e.preventDefault();
    const wahl = dialog.showMessageBoxSync(f, {
      type: 'question',
      title: MARKE.name,
      message: 'Vor dem Beenden speichern?',
      detail:
        'Alle Änderungen stehen schon in der Datenbank. Speichern legt zusätzlich eine Sicherung und die Excel-Datei im Datenordner ab.',
      buttons: ['Speichern', 'Nicht speichern', 'Abbrechen'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    if (wahl === 2) return;
    void (async () => {
      if (wahl === 0 && server) {
        try {
          const ergebnis = await server.speichere();
          if (ergebnis.hinweis) {
            const weiter = dialog.showMessageBoxSync(f, {
              type: 'warning',
              title: MARKE.name,
              message: 'Die Excel-Datei wurde nicht gespeichert.',
              detail: ergebnis.hinweis,
              buttons: ['Trotzdem beenden', 'Abbrechen'],
              defaultId: 1,
              cancelId: 1,
              noLink: true,
            });
            if (weiter === 1) return;
          }
        } catch (fehler) {
          dialog.showErrorBox(MARKE.name, `Speichern fehlgeschlagen: ${String(fehler)}`);
          return;
        }
      }
      schliessenErlaubt = true;
      f.close();
    })();
  });

  return f;
}

async function starte(): Promise<void> {
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const zugang = randomBytes(32).toString('hex');
  const zugangUpdates = updateZugang();
  try {
    server = await starteServer({
      port: 0,
      dokumente: app.getPath('documents'),
      zugang,
      waehleOrdner: async (start) => {
        const ergebnis = await dialog.showOpenDialog(fenster ?? BrowserWindow.getFocusedWindow()!, {
          title: `Ordner für die Daten von ${MARKE.name} wählen`,
          defaultPath: start,
          properties: ['openDirectory', 'createDirectory'],
        });
        return ergebnis.canceled ? null : (ergebnis.filePaths[0] ?? null);
      },
      programm: {
        version: app.getVersion(),
        updates: zugangUpdates ? richteUpdatesEin(zugangUpdates, vorUpdate) : null,
      },
      tresor: verschluesselterTresor(),
    });
  } catch (fehler) {
    dialog.showErrorBox(MARKE.name, `Das Programm konnte nicht starten.\n\n${fehler instanceof Error ? fehler.message : String(fehler)}`);
    app.exit(1);
    return;
  }
  const port = server.port;

  // Anfragen der Oberfläche an den Server weiterreichen, mit Zugangsschlüssel.
  // Nur die Köpfe, die der Server auswertet; Herkunft und Browserkennung bleiben weg.
  protocol.handle(SCHEMA, async (anfrage) => {
    const { pathname, search } = new URL(anfrage.url);
    const kopf = new Headers({ [ZUGANG_KOPF]: zugang });
    for (const [name, wert] of anfrage.headers) {
      if (name === 'content-type' || name === 'accept' || name.startsWith('x-')) kopf.set(name, wert);
    }
    kopf.set(ZUGANG_KOPF, zugang);
    const inhalt = anfrage.method === 'GET' || anfrage.method === 'HEAD' ? undefined : await anfrage.arrayBuffer();
    return fetch(`http://127.0.0.1:${port}${pathname}${search}`, { method: anfrage.method, headers: kopf, body: inhalt });
  });

  fenster = erstelleFenster(ladeLage());
  fenster.on('closed', () => (fenster = null));
  await fenster.loadURL(STARTSEITE);
}

if (!app.requestSingleInstanceLock()) {
  // Läuft schon: das vorhandene Fenster kommt nach vorn (siehe second-instance).
  app.quit();
} else {
  app.on('second-instance', zeigeFenster);
  app.on('window-all-closed', () => app.quit());
  let serverZu = false;
  app.on('will-quit', (e) => {
    if (serverZu || !server) return;
    e.preventDefault();
    void server.schliesse().finally(() => {
      serverZu = true;
      app.quit();
    });
  });
  void starte();
}

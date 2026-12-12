// Updates über GitHub Releases (electron-updater).
//
// Das Programm sucht kurz nach dem Start und danach alle vier Stunden nach einer
// neuen Version. Herunterladen und Installieren stößt der Nutzer in der
// Oberfläche an; eine geladene Version wird spätestens beim Beenden installiert.
// Die Daten liegen außerhalb des Programms und bleiben bei einem Update erhalten.
//
// Welches Repo die Versionen enthält, legt der Bau fest (marke/update.json, siehe
// tools/baue-programm.ts). Ein privates Repo braucht einen Schlüssel, der dort
// nur lesen darf.

import electronUpdater from 'electron-updater';
import type { ProgressInfo, UpdateInfo } from 'electron-updater';
import type { Updatestand } from '../shared/types.ts';
import type { Updates } from '../server/server.ts';

export interface UpdateZugang {
  owner: string;
  repo: string;
  /** Leseschlüssel für ein privates Repo */
  token?: string;
}

/** Vom Bau eingesetzt; fehlt er, bietet diese Ausgabe keine Updates an. */
export function updateZugang(): UpdateZugang | null {
  return (globalThis as { AUFTRAGSVERWALTUNG_UPDATES?: UpdateZugang }).AUFTRAGSVERWALTUNG_UPDATES ?? null;
}

const ERSTE_SUCHE_MS = 15_000;
const SUCHABSTAND_MS = 4 * 60 * 60_000;

/** Versionshinweise kommen von GitHub teils als HTML. */
function alsText(notiz: UpdateInfo['releaseNotes']): string | null {
  const roh = Array.isArray(notiz) ? notiz.map((n) => n.note ?? '').join('\n') : (notiz ?? '');
  const text = roh
    .replace(/<br\s*\/?>|<\/(p|li|h\d)>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text || null;
}

/** Technische Fehler in einen Satz für den Nutzer übersetzen. */
function fehlertext(fehler: unknown): string {
  const meldung = fehler instanceof Error ? fehler.message : String(fehler);
  if (/ERR_INTERNET_DISCONNECTED|ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|ETIMEDOUT|ERR_CONNECTION/i.test(meldung)) {
    return 'Keine Verbindung zum Internet. Später noch einmal versuchen.';
  }
  if (/\b(401|403|404)\b|Bad credentials|Not Found/i.test(meldung)) {
    return 'Kein Zugriff auf die Updates. Der Zugangsschlüssel ist ungültig oder abgelaufen.';
  }
  return `Das Update hat nicht geklappt (${meldung.split('\n')[0]?.slice(0, 200)}).`;
}

export function richteUpdatesEin(zugang: UpdateZugang, vorBeenden: () => Promise<void>): Updates {
  const { autoUpdater } = electronUpdater;
  autoUpdater.setFeedURL({
    provider: 'github',
    owner: zugang.owner,
    repo: zugang.repo,
    private: zugang.token != null,
    token: zugang.token,
  });
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  // Aus einem privaten Repo liefert GitHub die Blockmap nicht als Datei, ein
  // Teil-Download scheitert dort immer. Gleich den ganzen Installer laden.
  autoUpdater.disableDifferentialDownload = true;
  autoUpdater.disableWebInstaller = true;
  // Beim Ausprobieren ohne Installer trotzdem suchen können.
  autoUpdater.forceDevUpdateConfig = true;
  autoUpdater.logger = { info: console.log, warn: console.warn, error: console.error, debug: () => undefined };

  let stand: Updatestand = { zustand: 'bereit', neueVersion: null, notiz: null, prozent: null, fehler: null, geprueft: null };
  const setze = (neu: Partial<Updatestand>) => (stand = { ...stand, ...neu });

  autoUpdater.on('checking-for-update', () => setze({ zustand: 'sucht', fehler: null }));
  autoUpdater.on('update-not-available', () =>
    setze({ zustand: 'aktuell', neueVersion: null, notiz: null, geprueft: new Date().toISOString() }),
  );
  autoUpdater.on('update-available', (info: UpdateInfo) =>
    setze({ zustand: 'verfuegbar', neueVersion: info.version, notiz: alsText(info.releaseNotes), geprueft: new Date().toISOString() }),
  );
  autoUpdater.on('download-progress', (p: ProgressInfo) => setze({ zustand: 'laedt', prozent: Math.floor(p.percent) }));
  autoUpdater.on('update-downloaded', () => setze({ zustand: 'geladen', prozent: 100 }));
  autoUpdater.on('error', (fehler: Error) => {
    // Noch keine Version veröffentlicht: nichts zu tun.
    if (/No published versions/i.test(fehler.message)) {
      setze({ zustand: 'aktuell', fehler: null, geprueft: new Date().toISOString() });
      return;
    }
    console.error('Update:', fehler.message);
    // Ging das Herunterladen schief, bleibt die Version zum erneuten Versuch stehen.
    setze({ zustand: stand.neueVersion ? 'verfuegbar' : 'fehler', fehler: fehlertext(fehler), prozent: null });
  });

  function suche(): void {
    if (stand.zustand === 'sucht' || stand.zustand === 'laedt' || stand.zustand === 'geladen') return;
    autoUpdater.checkForUpdates().catch(() => null); // Fehler kommen über das Ereignis "error"
  }

  setTimeout(suche, ERSTE_SUCHE_MS).unref();
  setInterval(suche, SUCHABSTAND_MS).unref();

  return {
    stand: () => stand,
    suche,
    lade() {
      if (stand.zustand !== 'verfuegbar') return;
      setze({ zustand: 'laedt', prozent: 0, fehler: null });
      autoUpdater.downloadUpdate().catch(() => null);
    },
    installiere() {
      void vorBeenden().finally(() => autoUpdater.quitAndInstall(true, true));
    },
  };
}

// Bildschirmfoto der Oberfläche mit Beispieldaten, etwa um eine Änderung zu
// zeigen. Startet das Programm im Demo-Modus mit frischen Daten auf Zeit und
// steuert Chrome (oder Edge) über das DevTools-Protokoll, ohne Zusatzpaket.
//
//   node tools/bildschirmfoto.ts [auftrag.json] [--datei bild.jpg]
//
// Der Auftrag (Vorgabe: .wunsch-bild.json) beschreibt, was zu tun ist, bis die
// Änderung zu sehen ist:
//   {
//     "schritte": [
//       {"klick": "button[aria-label='Wünsche und Ideen']"},
//       {"warteAuf": ".wunschchat"},
//       {"tippe": "Text ins Feld mit dem Fokus"},
//       {"taste": "Enter"},
//       {"warte": 500}
//     ],
//     "bereich": ".wunschchat",     optional: nur dieses Element zeigen
//     "thema": "hell"               optional: hell, dunkel, glas, buero oder buero-dunkel
//   }
// Das Bild (Vorgabe: .wunsch-bild.jpg) ist ein JPEG. Der GitHub-Workflow für
// Wünsche schickt es mit der Nachricht über die Umsetzung an Telegram.

import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJEKT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BREITE = 1400;
const HOEHE = 900;
const THEMEN = ['hell', 'dunkel', 'glas', 'buero', 'buero-dunkel'];

// ---------- Auftrag ----------

export type Schritt =
  | { klick: string }
  | { tippe: string }
  | { taste: string }
  | { warte: number }
  | { warteAuf: string };

export interface Auftrag {
  schritte: Schritt[];
  bereich?: string;
  thema?: string;
}

const TASTEN: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, Backspace: 8 };

/** Prüft den Auftrag; wirft eine verständliche Meldung, wenn etwas nicht passt. */
export function pruefeAuftrag(roh: unknown): Auftrag {
  const o = (roh && typeof roh === 'object' ? roh : {}) as Record<string, unknown>;
  const text = (wert: unknown, wo: string) => {
    if (typeof wert !== 'string' || !wert || wert.length > 500) throw new Error(`${wo}: Text fehlt oder ist zu lang.`);
    return wert;
  };
  const schritte = o.schritte ?? [];
  if (!Array.isArray(schritte) || schritte.length > 30) throw new Error('"schritte" muss eine Liste mit höchstens 30 Schritten sein.');
  const auftrag: Auftrag = {
    schritte: schritte.map((s: unknown, i): Schritt => {
      const x = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
      const wo = `Schritt ${i + 1}`;
      if ('klick' in x) return { klick: text(x.klick, wo) };
      if ('tippe' in x) return { tippe: text(x.tippe, wo) };
      if ('warteAuf' in x) return { warteAuf: text(x.warteAuf, wo) };
      if ('taste' in x) {
        if (typeof x.taste !== 'string' || !(x.taste in TASTEN)) throw new Error(`${wo}: Taste ${String(x.taste)} unbekannt (${Object.keys(TASTEN).join(', ')}).`);
        return { taste: x.taste };
      }
      if ('warte' in x) {
        if (typeof x.warte !== 'number' || x.warte < 0 || x.warte > 5000) throw new Error(`${wo}: "warte" in Millisekunden, höchstens 5000.`);
        return { warte: x.warte };
      }
      throw new Error(`${wo}: erwartet klick, tippe, taste, warte oder warteAuf.`);
    }),
  };
  if (o.bereich !== undefined) auftrag.bereich = text(o.bereich, '"bereich"');
  if (o.thema !== undefined) {
    if (typeof o.thema !== 'string' || !THEMEN.includes(o.thema)) throw new Error(`"thema" muss ${THEMEN.join(', ')} sein.`);
    auftrag.thema = o.thema;
  }
  return auftrag;
}

// ---------- Browser ----------

/** Chrome oder Edge: CHROME aus der Umgebung, sonst die üblichen Orte. */
function findeBrowser(): string {
  if (process.env.CHROME) return process.env.CHROME;
  const kandidaten =
    process.platform === 'win32'
      ? [
          join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
          join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].flatMap((n) =>
          (process.env.PATH ?? '').split(delimiter).map((d) => join(d, n)),
        );
  const gefunden = kandidaten.find((k) => k && existsSync(k));
  if (!gefunden) throw new Error('Kein Chrome oder Edge gefunden; Pfad über die Umgebungsvariable CHROME angeben.');
  return gefunden;
}

const warte = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function bisBereit<T>(pruefe: () => Promise<T | null | undefined>, ms: number, was: string): Promise<T> {
  const ende = Date.now() + ms;
  while (Date.now() < ende) {
    const wert = await pruefe().catch(() => null);
    if (wert) return wert;
    await warte(150);
  }
  throw new Error(`${was}: Zeit abgelaufen.`);
}

/** Kleiner Client für das DevTools-Protokoll über den eingebauten WebSocket. */
async function verbinde(url: string) {
  const ws = new WebSocket(url);
  await new Promise((fertig, fehler) => {
    ws.addEventListener('open', fertig, { once: true });
    ws.addEventListener('error', () => fehler(new Error('Keine Verbindung zum Browser.')), { once: true });
  });
  let naechste = 0;
  const offen = new Map<number, { fertig: (w: unknown) => void; fehler: (e: Error) => void }>();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown; error?: { message: string } };
    const wartet = m.id === undefined ? undefined : offen.get(m.id);
    if (!wartet) return;
    offen.delete(m.id!);
    if (m.error) wartet.fehler(new Error(m.error.message));
    else wartet.fertig(m.result);
  });
  return {
    rufe<T = Record<string, unknown>>(methode: string, parameter: Record<string, unknown> = {}): Promise<T> {
      const id = ++naechste;
      ws.send(JSON.stringify({ id, method: methode, params: parameter }));
      return new Promise((fertig, fehler) => offen.set(id, { fertig: fertig as (w: unknown) => void, fehler }));
    },
    schliesse: () => ws.close(),
  };
}

// ---------- Ablauf ----------

async function freierPort(): Promise<number> {
  return new Promise((fertig) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => fertig(port));
    });
  });
}

export async function machBildschirmfoto(auftrag: Auftrag, datei: string): Promise<void> {
  const zeit = mkdtempSync(join(tmpdir(), 'bildschirmfoto-'));
  const umgebung = {
    ...process.env,
    AUFTRAGSVERWALTUNG_DATEN: join(zeit, 'daten'),
    AUFTRAGSVERWALTUNG_KONFIG: join(zeit, 'einstellungen.json'),
  };
  let server: ChildProcess | undefined;
  let browser: ChildProcess | undefined;
  try {
    // Oberfläche bauen und Beispieldaten anlegen, beides ohne die echten Ordner zu berühren
    execFileSync(process.execPath, [join(PROJEKT, 'node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error'], {
      cwd: PROJEKT,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    execFileSync(process.execPath, [join(PROJEKT, 'tools', 'demo-daten.ts'), '--demo'], {
      cwd: PROJEKT,
      env: umgebung,
      stdio: ['ignore', 'ignore', 'inherit'],
    });

    const port = await freierPort();
    server = spawn(process.execPath, [join(PROJEKT, 'server', 'index.ts'), '--demo'], {
      cwd: PROJEKT,
      env: { ...umgebung, PORT: String(port) },
      stdio: 'ignore',
    });
    const adresse = `http://127.0.0.1:${port}/`;
    await bisBereit(async () => (await fetch(`${adresse}api/version`)).ok, 20_000, 'Start des Programms');

    const profil = join(zeit, 'browser');
    browser = spawn(
      findeBrowser(),
      [
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        '--remote-debugging-port=0',
        `--user-data-dir=${profil}`,
        `--window-size=${BREITE},${HOEHE}`,
        ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    // Chrome schreibt seinen Port in DevToolsActivePort im Profilordner.
    const devtoolsPort = await bisBereit(
      async () => readFileSync(join(profil, 'DevToolsActivePort'), 'utf8').split('\n')[0]?.trim(),
      20_000,
      'Start des Browsers',
    );
    const seiten = (await (await fetch(`http://127.0.0.1:${devtoolsPort}/json/list`)).json()) as Array<{
      type: string;
      webSocketDebuggerUrl: string;
    }>;
    const seite = seiten.find((s) => s.type === 'page');
    if (!seite) throw new Error('Der Browser hat keine Seite geöffnet.');
    const cdp = await verbinde(seite.webSocketDebuggerUrl);

    const werte = async <T>(ausdruck: string): Promise<T> => {
      const r = await cdp.rufe<{ result: { value?: T }; exceptionDetails?: { text: string } }>('Runtime.evaluate', {
        expression: ausdruck,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value as T;
    };
    const rechteck = (selektor: string) =>
      werte<{ x: number; y: number; width: number; height: number } | null>(`(() => {
        const e = document.querySelector(${JSON.stringify(selektor)});
        if (!e) return null;
        e.scrollIntoView({ block: 'center', inline: 'center' });
        const r = e.getBoundingClientRect();
        return r.width && r.height ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
      })()`);

    await cdp.rufe('Emulation.setDeviceMetricsOverride', { width: BREITE, height: HOEHE, deviceScaleFactor: 2, mobile: false });
    await cdp.rufe('Page.enable');
    await cdp.rufe('Page.navigate', { url: adresse });
    await bisBereit(() => werte<boolean>(`document.readyState === 'complete' && !!document.querySelector('nav')`), 20_000, 'Laden der Oberfläche');
    if (auftrag.thema) await werte(`document.documentElement.dataset.theme = ${JSON.stringify(auftrag.thema)}`);
    await warte(800);

    for (const [i, s] of auftrag.schritte.entries()) {
      const wo = `Schritt ${i + 1}`;
      if ('klick' in s) {
        const r = await bisBereit(() => rechteck(s.klick), 5_000, `${wo}: ${s.klick} nicht gefunden`);
        const x = r.x + r.width / 2;
        const y = r.y + r.height / 2;
        await cdp.rufe('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await cdp.rufe('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await cdp.rufe('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        await warte(250);
      } else if ('tippe' in s) {
        await cdp.rufe('Input.insertText', { text: s.tippe });
        await warte(100);
      } else if ('taste' in s) {
        const code = TASTEN[s.taste]!;
        const taste = { key: s.taste, code: s.taste, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code };
        await cdp.rufe('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...taste, ...(s.taste === 'Enter' ? { text: '\r' } : {}) });
        await cdp.rufe('Input.dispatchKeyEvent', { type: 'keyUp', ...taste });
        await warte(250);
      } else if ('warteAuf' in s) {
        await bisBereit(() => rechteck(s.warteAuf), 10_000, `${wo}: ${s.warteAuf} erscheint nicht`);
      } else {
        await warte(s.warte);
      }
    }
    await warte(400);

    let ausschnitt: Record<string, number> | undefined;
    if (auftrag.bereich) {
      const r = await bisBereit(() => rechteck(auftrag.bereich!), 5_000, `Bereich ${auftrag.bereich} nicht gefunden`);
      await warte(200);
      const rand = 16;
      const x = Math.max(0, r.x - rand);
      const y = Math.max(0, r.y - rand);
      ausschnitt = {
        x,
        y,
        width: Math.min(BREITE, r.x + r.width + rand) - x,
        height: Math.min(HOEHE, r.y + r.height + rand) - y,
        scale: 1,
      };
    }
    const bild = await cdp.rufe<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 85,
      ...(ausschnitt ? { clip: ausschnitt } : {}),
    });
    writeFileSync(datei, Buffer.from(bild.data, 'base64'));
    await cdp.rufe('Browser.close').catch(() => null);
    cdp.schliesse();
  } finally {
    browser?.kill();
    server?.kill();
    await warte(300);
    rmSync(zeit, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

// ---------- Kommandozeile ----------

if (import.meta.main) {
  const argumente = process.argv.slice(2);
  const dateiIndex = argumente.indexOf('--datei');
  const datei = dateiIndex >= 0 ? argumente.splice(dateiIndex, 2)[1] : join(PROJEKT, '.wunsch-bild.jpg');
  const auftragsDatei = argumente[0] ?? join(PROJEKT, '.wunsch-bild.json');
  try {
    const auftrag = pruefeAuftrag(existsSync(auftragsDatei) ? JSON.parse(readFileSync(auftragsDatei, 'utf8')) : {});
    await machBildschirmfoto(auftrag, datei!);
    console.log(`Bildschirmfoto: ${datei}`);
  } catch (f) {
    console.error(`Bildschirmfoto fehlgeschlagen: ${f instanceof Error ? f.message : String(f)}`);
    process.exit(1);
  }
}

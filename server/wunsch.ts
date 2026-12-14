// Wunsch-Chat im Programm: Benutzer schreiben oder sprechen Wünsche, Claude
// klärt sie und reicht sie beim Inhaber ein (Ablauf in
// supabase/functions/_shared/wunsch.ts).
//
// Der Server leitet den Chatverlauf nur an die Edge Function "wunsch-chat"
// weiter. Der Schlüssel für Claude liegt dort, nie im Programm. Ziel ist das
// Projekt aus marke/wunsch.json, sonst das aus marke/cloud.json; ohne beides
// ist der Chat aus. Im Demo-Modus antwortet er mit festen Texten und sendet
// nichts.
//
// Spracheingabe: Electron bringt keine eigene Spracherkennung mit. Der
// Mikrofon-Knopf öffnet deshalb das Diktat von Windows (Windows-Taste + H), das
// in das Textfeld schreibt, in dem der Cursor steht.

import { spawn } from 'node:child_process';
import { Fehler, pruefeChatAnfrage } from '../supabase/functions/_shared/wunsch.ts';
import type { WunschAntwort, WunschEintrag, WunschStatus } from '../shared/types.ts';
import type { CloudZugang } from './cloud.ts';
import { EingabeFehler } from './repo.ts';

export interface WunschOptionen {
  ziel: CloudZugang | null;
  demo: boolean;
  /** Kennung dieser Installation (für die Grenzen je Gerät) */
  installation: () => string;
  betrieb: string;
  version: string;
  abruf?: typeof fetch;
}

// Claude denkt vor der Antwort nach; die Edge Function darf bis 150 s laufen.
const ZEITLIMIT = 150_000;

export function erstelleWunschChat(o: WunschOptionen) {
  const abruf = o.abruf ?? fetch;

  return {
    status(): WunschStatus {
      return { verfuegbar: o.demo || o.ziel != null, diktat: process.platform === 'win32', demo: o.demo };
    },

    async sende(verlauf: unknown): Promise<WunschAntwort> {
      let anfrage;
      try {
        // Im Demo-Modus keine Kennung anlegen: Die Einstellungen bleiben unberührt.
        const installation = o.demo ? 'demo-installation' : o.installation();
        anfrage = pruefeChatAnfrage({ installation, betrieb: o.betrieb, version: o.version, verlauf });
      } catch (f) {
        if (f instanceof Fehler) throw new EingabeFehler(f.message, f.status);
        throw f;
      }
      if (o.demo) return demoAntwort(anfrage.verlauf);
      if (!o.ziel) throw new EingabeFehler('Der Wunsch-Chat ist in diesem Programm nicht eingerichtet.', 409);

      let r: Response;
      try {
        r = await abruf(`${o.ziel.url}/functions/v1/wunsch-chat`, {
          method: 'POST',
          headers: { apikey: o.ziel.schluessel, 'Content-Type': 'application/json' },
          body: JSON.stringify(anfrage),
          signal: AbortSignal.timeout(ZEITLIMIT),
        });
      } catch {
        throw new EingabeFehler('Keine Verbindung zum Wunsch-Chat. Bitte die Internetverbindung prüfen und noch einmal senden.', 503);
      }
      const j = (await r.json().catch(() => null)) as { antwort?: unknown; eingereicht?: unknown; fehler?: unknown } | null;
      if (!r.ok || typeof j?.antwort !== 'string') {
        const meldung =
          typeof j?.fehler === 'string' ? j.fehler : 'Der Wunsch-Chat antwortet gerade nicht. Bitte später noch einmal versuchen.';
        throw new EingabeFehler(meldung, r.status === 429 || r.status === 413 ? r.status : 502);
      }
      return { antwort: j.antwort, eingereicht: j.eingereicht === true };
    },
  };
}

function demoAntwort(verlauf: WunschEintrag[]): WunschAntwort {
  if (verlauf.length === 1) {
    return {
      antwort:
        'Danke für Ihren Wunsch! Das hier ist der Demo-Modus, es wird nichts gesendet. ' +
        'Im eingerichteten Programm fragt die KI bei Bedarf kurz nach und fasst den Wunsch zusammen. Soll ich ihn so einreichen?',
      eingereicht: false,
    };
  }
  return {
    antwort: 'Im Demo-Modus eingereicht, also nicht wirklich. Im eingerichteten Programm prüft der Inhaber den Wunsch jetzt und gibt ihn frei.',
    eingereicht: true,
  };
}

// Drückt Windows-Taste + H. Das Skript geht kodiert an PowerShell, damit
// keine Anführungszeichen verloren gehen.
const WINDOWS_H = `
Add-Type -Namespace Wunsch -Name Tasten -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);'
[Wunsch.Tasten]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)
[Wunsch.Tasten]::keybd_event(0x48, 0, 0, [UIntPtr]::Zero)
[Wunsch.Tasten]::keybd_event(0x48, 0, 2, [UIntPtr]::Zero)
[Wunsch.Tasten]::keybd_event(0x5B, 0, 2, [UIntPtr]::Zero)
`;

/** Öffnet das Diktat von Windows für das Fenster im Vordergrund. */
export function starteDiktat(): void {
  if (process.platform !== 'win32') throw new EingabeFehler('Die Spracheingabe gibt es nur unter Windows.', 409);
  const kodiert = Buffer.from(WINDOWS_H, 'utf16le').toString('base64');
  spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', kodiert], { windowsHide: true, stdio: 'ignore' })
    .on('error', (f) => console.error('Spracheingabe:', f.message))
    .unref();
}

// Richtet den Wunsch-Chat ein: Datenbank, Edge Functions, Telegram-Bot und den
// GitHub-Workflow. Läuft im eigenen Terminal, alle Schlüssel gibt man selbst
// ein; sie landen nur in den Secrets von Supabase und GitHub, nie in Dateien
// des Repos.
//
//   node tools/wunsch-einrichten.ts
//
// Vorher:
//   - Telegram: bei @BotFather mit /newbot einen Bot anlegen, Token kopieren.
//   - Anthropic: API-Schlüssel auf platform.claude.com, mit Ausgabenlimit.
//   - GitHub: zwei Fine-grained Tokens (github.com/settings/personal-access-tokens/new)
//       1. nur dieses Repo, Berechtigung "Actions: Read and write"
//       2. nur das Update-Repo, Berechtigung "Contents: Read and write"
//   - gh auth login (Besitzer beider Repos); Supabase-Anmeldung fragt das Skript ab.
//
// Das Skript lässt sich jederzeit erneut ausführen; es setzt dann alles neu.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const PROJEKT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MARKE = join(PROJEKT, 'marke');
const SUPABASE = 'supabase@3';
const FUNKTIONEN = ['wunsch-chat', 'wunsch-steuerung'];

// ---------- Hilfen ----------

function abbrechen(meldung: string): never {
  console.error(`\n✖ ${meldung}`);
  process.exit(1);
}

function schritt(titel: string): void {
  console.log(`\n── ${titel} ──`);
}

async function frage(text: string, vorgabe = ''): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const antwort = (await rl.question(vorgabe ? `${text} [${vorgabe}]: ` : `${text}: `)).trim();
    return antwort || vorgabe;
  } finally {
    rl.close();
  }
}

async function weiter(text: string): Promise<void> {
  await frage(`${text} – Enter drücken`);
}

/** Eingabe ohne Echo: Schlüssel erscheinen nicht im Terminal. */
function geheim(text: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) return frage(text);
  process.stdout.write(`${text}: `);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  let wert = '';
  return new Promise((fertig) => {
    const ende = () => {
      stdin.off('data', lies);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
    };
    const lies = (teil: string) => {
      for (const z of teil) {
        if (z === '\r' || z === '\n') {
          ende();
          fertig(wert.trim());
          return;
        }
        if (z === '\u0003') {
          ende();
          process.exit(130);
        }
        if (z === '\u007f' || z === '\b') {
          if (wert) {
            wert = wert.slice(0, -1);
            process.stdout.write('\b \b');
          }
        } else if (z >= ' ') {
          wert += z;
          process.stdout.write('•');
        }
      }
    };
    stdin.on('data', lies);
  });
}

/** Führt ein Programm aus; mit sichtbar=true sieht und bedient man es selbst. */
function fuehreAus(
  befehl: string,
  argumente: string[],
  optionen: { eingabe?: string; sichtbar?: boolean } = {},
): { ok: boolean; ausgabe: string } {
  const r = spawnSync(befehl, argumente, {
    cwd: PROJEKT,
    encoding: 'utf8',
    input: optionen.eingabe,
    stdio: optionen.sichtbar ? 'inherit' : [optionen.eingabe === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  return { ok: r.status === 0, ausgabe: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

// npx direkt über Node starten: Unter Windows ist "npx" ein .cmd, das nur über
// die Shell liefe.
const NPX = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');

function supabase(argumente: string[], sichtbar = false) {
  const npx = existsSync(NPX) ? [process.execPath, NPX] : ['npx'];
  return fuehreAus(npx[0]!, [...npx.slice(1), '--yes', SUPABASE, ...argumente], { sichtbar });
}

function gh(argumente: string[], eingabe?: string) {
  const r = fuehreAus('gh', argumente, { eingabe });
  if (!r.ok) abbrechen(`gh ${argumente.slice(0, 3).join(' ')} …: ${r.ausgabe.split('\n')[0]}`);
  return r.ausgabe;
}

async function json(url: string, init: RequestInit = {}): Promise<{ status: number; daten: Record<string, unknown> }> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  return { status: r.status, daten: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

function leseJson(datei: string): Record<string, unknown> | null {
  return existsSync(datei) ? (JSON.parse(readFileSync(datei, 'utf8')) as Record<string, unknown>) : null;
}

// ---------- Ausgangslage ----------

schritt('Ausgangslage');

const projekt = leseJson(join(MARKE, 'wunsch.json')) ?? leseJson(join(MARKE, 'cloud.json'));
const supabaseUrl = String(projekt?.url ?? '').replace(/\/+$/, '');
const oeffentlich = String(projekt?.schluessel ?? '');
const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(supabaseUrl)?.[1];
if (!ref || !oeffentlich.startsWith('sb_publishable_')) {
  abbrechen('marke/cloud.json (oder marke/wunsch.json) braucht {"url": "https://….supabase.co", "schluessel": "sb_publishable_…"}.');
}
const updateRepo = String(leseJson(join(MARKE, 'update.json'))?.repo ?? '');
if (!/^[\w.-]+\/[\w.-]+$/.test(updateRepo)) abbrechen('marke/update.json nennt kein Update-Repo ("repo": "besitzer/name").');
const codeRepo = gh(['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']);
if (!/^[\w.-]+\/[\w.-]+$/.test(codeRepo)) abbrechen('Dieses Repo ist auf GitHub nicht zu finden (gh repo view).');
const markenName = String(leseJson(join(MARKE, 'marke.json'))?.name ?? '');

console.log(`Supabase-Projekt: ${ref}`);
console.log(`Code-Repo:        ${codeRepo}`);
console.log(`Update-Repo:      ${updateRepo}`);

// ---------- Schlüssel ----------

schritt('Schlüssel (Eingabe bleibt unsichtbar)');

/** Fragt verdeckt, bis die Prüfung den Wert annimmt; nach drei Fehlversuchen Abbruch. */
async function gueltig(text: string, pruefe: (wert: string) => Promise<string | null>): Promise<string> {
  for (let versuch = 1; versuch <= 3; versuch++) {
    const wert = await geheim(text);
    const fehler = wert ? await pruefe(wert) : 'Eingabe leer.';
    if (!fehler) return wert;
    console.log(`  ✖ ${fehler}${versuch < 3 ? ' Bitte noch einmal.' : ''}`);
  }
  abbrechen(`${text}: drei Fehlversuche.`);
}

const pruefeAnthropic = async (schluessel: string) => {
  const r = await json('https://api.anthropic.com/v1/models?limit=1', {
    headers: { 'x-api-key': schluessel, 'anthropic-version': '2023-06-01' },
  });
  return r.status === 200 ? null : `Anthropic lehnt den Schlüssel ab (HTTP ${r.status}).`;
};
const anthropicChat = await gueltig('Anthropic-API-Schlüssel', pruefeAnthropic);
// Ein eigener Schlüssel für GitHub ist möglich, etwa mit eigenem Ausgabenlimit.
const anthropicGithub = /^j/i.test(await frage('Für die Umsetzung in GitHub einen anderen Anthropic-Schlüssel nehmen? (j/n)', 'n'))
  ? await gueltig('Anthropic-API-Schlüssel für GitHub', pruefeAnthropic)
  : anthropicChat;
console.log('✔ Anthropic-Schlüssel gültig');

let botName = '';
const telegramToken = await gueltig('Telegram-Bot-Token von @BotFather', async (token) => {
  if (!/^\d+:[\w-]+$/.test(token)) return 'Das ist kein Bot-Token (Form 123456:ABC…).';
  const r = await json(`https://api.telegram.org/bot${token}/getMe`);
  botName = String((r.daten.result as { username?: string } | undefined)?.username ?? '');
  return r.status === 200 && botName ? null : 'Telegram kennt diesen Bot-Token nicht.';
});
const telegram = (methode: string, daten: Record<string, unknown> = {}) =>
  json(`https://api.telegram.org/bot${telegramToken}/${methode}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(daten),
  });
console.log(`✔ Bot @${botName}`);

const pruefeGithub = (pfad: string) => async (token: string) => {
  const r = await json(`https://api.github.com${pfad}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  return r.status === 200 ? null : `GitHub lehnt den Token ab (HTTP ${r.status}); Repo und Berechtigung prüfen.`;
};
const githubStart = await gueltig(
  `GitHub-Token 1 (Actions: Read and write auf ${codeRepo})`,
  pruefeGithub(`/repos/${codeRepo}/actions/workflows`),
);
const githubRelease = await gueltig(
  `GitHub-Token 2 (Contents: Read and write auf ${updateRepo})`,
  pruefeGithub(`/repos/${updateRepo}/releases?per_page=1`),
);
console.log('✔ GitHub-Tokens gültig');

const vorschlag = [...new Set([markenName, markenName.replace(/\s+/g, '')].filter((w) => w.length >= 3))].join(', ');
const verboten = await frage('Wörter, die nie ins Repo dürfen (Komma-getrennt, z. B. Firmenname)', vorschlag);

// ---------- Telegram-Chat ----------

schritt('Telegram');

await telegram('deleteWebhook', { drop_pending_updates: true });
console.log(`Öffnen Sie Telegram, suchen Sie @${botName} und schicken Sie ihm /start.`);
let chatId = 0;
let versatz = 0;
for (let versuch = 0; versuch < 40 && !chatId; versuch++) {
  const r = await telegram('getUpdates', { offset: versatz, timeout: 5, allowed_updates: ['message'] });
  for (const u of (r.daten.result as Array<{ update_id: number; message?: { chat?: { id?: number; type?: string; first_name?: string } } }>) ?? []) {
    versatz = u.update_id + 1;
    if (u.message?.chat?.type === 'private' && u.message.chat.id) {
      chatId = u.message.chat.id;
      console.log(`✔ Nachricht von ${u.message.chat.first_name ?? 'Ihnen'} erhalten`);
    }
  }
}
if (!chatId) abbrechen('Keine Nachricht an den Bot angekommen (über 3 Minuten). Skript erneut starten.');
await telegram('getUpdates', { offset: versatz, timeout: 0 });

// ---------- Supabase ----------

schritt('Supabase');

if (!supabase(['projects', 'list']).ok) {
  console.log('Die Supabase-CLI ist nicht angemeldet; die Anmeldung öffnet den Browser.');
  if (!supabase(['login'], true).ok) abbrechen('Anmeldung bei Supabase fehlgeschlagen.');
}

// Legt nur eigene Tabellen und Funktionen an und lässt sich wiederholen.
console.log('Lege Tabellen und Funktionen an (supabase/wunsch.sql) …');
const sqlGelaufen = supabase(['db', 'query', `--remote=${ref}`, '--file', join('supabase', 'wunsch.sql'), '--yes'], true).ok;

// Prüfen, ob die Datenbankfunktion da ist: Der öffentliche Schlüssel darf sie
// nicht ausführen (42501), unbekannt wäre sie mit PGRST202. Supabase lädt das
// Schema nach Änderungen mit kurzer Verzögerung neu.
const pruefeDatenbank = async () => {
  for (let versuch = 0; versuch < 5; versuch++) {
    if (versuch) await new Promise((r) => setTimeout(r, 2000));
    const probe = await json(`${supabaseUrl}/rest/v1/rpc/wunsch_anfrage`, {
      method: 'POST',
      headers: { apikey: oeffentlich, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_installation: 'probe', p_je_installation: 1, p_gesamt: 1 }),
    });
    if (probe.daten.code !== 'PGRST202') return probe;
  }
  return null;
};
let probe = sqlGelaufen ? await pruefeDatenbank() : null;
for (let versuch = 0; !probe && versuch < 3; versuch++) {
  console.log('Die Datenbankfunktionen fehlen noch. Bitte den Inhalt von supabase/wunsch.sql hier ausführen:');
  console.log(`  https://supabase.com/dashboard/project/${ref}/sql/new`);
  await weiter('Wenn das SQL gelaufen ist');
  probe = await pruefeDatenbank();
}
if (!probe) abbrechen('Die Datenbankfunktionen fehlen: supabase/wunsch.sql ausführen und Skript erneut starten.');
if (probe.daten.code !== '42501') console.log(`Hinweis: Prüfung der Datenbank ergab HTTP ${probe.status}, weiter.`);
else console.log('✔ Datenbank eingerichtet');

const telegramGeheimnis = randomBytes(32).toString('base64url');
const rueckmeldung = randomBytes(32).toString('base64url');
const ordner = mkdtempSync(join(tmpdir(), 'wunsch-'));
try {
  const datei = join(ordner, 'secrets.env');
  const werte: Record<string, string> = {
    ANTHROPIC_API_KEY: anthropicChat,
    TELEGRAM_TOKEN: telegramToken,
    TELEGRAM_CHAT_ID: String(chatId),
    TELEGRAM_GEHEIMNIS: telegramGeheimnis,
    WUNSCH_RUECKMELDUNG: rueckmeldung,
    GITHUB_SCHLUESSEL: githubStart,
    GITHUB_REPO: codeRepo,
  };
  writeFileSync(datei, Object.entries(werte).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 });
  const r = supabase(['secrets', 'set', `--remote=${ref}`, '--env-file', datei, '--yes']);
  if (!r.ok) abbrechen(`Secrets ließen sich nicht setzen: ${r.ausgabe.split('\n').at(-1)}`);
} finally {
  rmSync(ordner, { recursive: true, force: true });
}
console.log('✔ Secrets gesetzt');

for (const name of FUNKTIONEN) {
  const r = supabase(['functions', 'deploy', name, `--remote=${ref}`, '--no-verify-jwt', '--use-api', '--yes']);
  if (!r.ok) abbrechen(`${name} ließ sich nicht bereitstellen:\n${r.ausgabe}`);
  console.log(`✔ ${name} bereitgestellt`);
}

// ---------- Telegram-Webhook ----------

const webhook = await telegram('setWebhook', {
  url: `${supabaseUrl}/functions/v1/wunsch-steuerung`,
  secret_token: telegramGeheimnis,
  allowed_updates: ['callback_query', 'message'],
  drop_pending_updates: true,
});
if (webhook.status !== 200) abbrechen(`Telegram-Webhook: ${String(webhook.daten.description ?? webhook.status)}`);
console.log('✔ Telegram-Webhook gesetzt');

// ---------- GitHub ----------

schritt('GitHub');

for (const [name, wert] of [
  ['ANTHROPIC_API_KEY', anthropicGithub],
  ['WUNSCH_RUECKMELDUNG', rueckmeldung],
  ['RELEASE_SCHLUESSEL', githubRelease],
  ['VERBOTENE_WOERTER', verboten],
] as const) {
  gh(['secret', 'set', name, '--repo', codeRepo], wert);
}
gh(['variable', 'set', 'WUNSCH_URL', '--repo', codeRepo, '--body', supabaseUrl]);
gh(['variable', 'set', 'UPDATE_REPO', '--repo', codeRepo, '--body', updateRepo]);
// GITHUB_TOKEN darf Pull Requests anlegen, sonst nur lesen.
gh([
  'api', '-X', 'PUT', `repos/${codeRepo}/actions/permissions/workflow`,
  '-f', 'default_workflow_permissions=read', '-F', 'can_approve_pull_request_reviews=true',
]);
console.log('✔ Secrets, Variablen und Rechte gesetzt');

// ---------- Marke ----------

schritt('Marke');

writeFileSync(join(MARKE, 'wunsch.json'), `${JSON.stringify({ url: supabaseUrl, schluessel: oeffentlich }, null, 2)}\n`);
console.log('✔ marke/wunsch.json geschrieben (der Chat erscheint ab dem nächsten Release)');

// Der Workflow baut das Programm in GitHub und braucht dazu marke/. Die Dateien
// stecken ohnehin im Installer; sie liegen im privaten Update-Repo, Zweig "marke".
const kopie = mkdtempSync(join(tmpdir(), 'marke-'));
try {
  for (const datei of readdirSync(MARKE, { withFileTypes: true })) {
    if (datei.isFile()) cpSync(join(MARKE, datei.name), join(kopie, datei.name));
  }
  const git = (...argumente: string[]) => {
    const r = spawnSync('git', argumente, { cwd: kopie, encoding: 'utf8' });
    if (r.status !== 0) abbrechen(`git ${argumente[0]}: ${(r.stderr || r.stdout).trim().split('\n').at(-1)}`);
  };
  git('init', '-q', '-b', 'marke');
  git('add', '-A');
  git('-c', 'user.name=Einrichtung', '-c', 'user.email=einrichtung@localhost', 'commit', '-q', '-m', 'Marke');
  git(
    '-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential',
    'push', '-q', '--force', `https://github.com/${updateRepo}.git`, 'HEAD:refs/heads/marke',
  );
} finally {
  rmSync(kopie, { recursive: true, force: true });
}
console.log(`✔ marke/ liegt im Zweig "marke" von ${updateRepo}`);

schritt('Fertig');
console.log('Der Wunsch-Chat ist eingerichtet. Damit er im Programm erscheint:');
console.log('  1. Workflow und Code nach main pushen (git push).');
console.log('  2. Ein Release bauen: npm version patch, dann npm run release -- "Wunsch-Chat".');
console.log(`Danach kommen eingereichte Wünsche als Nachricht von @${botName}.`);

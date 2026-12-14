// Baut das Windows-Programm (Electron) und seinen Installer.
//
//   npm run programm                     Installer nach programm-bau/ausgabe/
//   npm run programm:start               nur bündeln und gleich starten (zum Ausprobieren)
//   npm run release -- "Was neu ist"     bauen und als neue Version veröffentlichen
//
// Das Programm enthält keine Daten: beim ersten Start ist die Liste leer, die
// Excel-Tabelle lässt sich in den Einstellungen importieren. Name, Logo und
// Symbol kommen aus marke/ (siehe server/marke.ts).
//
// Updates: marke/update.json nennt das GitHub-Repo, dessen Releases die
// Versionen aufnehmen, und einen Schlüssel, der dort nur lesen darf:
//   {"repo": "besitzer/name", "schluessel": "github_pat_…"}
// Der Schlüssel steckt im Programm, damit es aus einem privaten Repo laden
// kann. Veröffentlicht wird mit dem Zugang der GitHub-CLI (gh auth login),
// im GitHub-Workflow (.github/workflows/wunsch.yml) mit GH_TOKEN.
// Vor jedem Release die Version erhöhen: npm version patch (oder minor).

import { execFileSync, execSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import builder from 'electron-builder';
import type { Configuration } from 'electron-builder';
import { build } from 'rolldown';
import { MARKE, MARKEN_ORDNER } from '../server/marke.ts';
import type { UpdateZugang } from '../programm/updates.ts';

const PROJEKT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BAU = join(PROJEKT, 'programm-bau');
const APP = join(BAU, 'app');
const AUSGABE = join(BAU, 'ausgabe');
const MARKEN = join(PROJEKT, MARKEN_ORDNER);

const START = process.argv.includes('--start');
const RELEASE = process.argv.includes('--release');
const NOTIZ = process.argv
  .slice(2)
  .filter((a) => !a.startsWith('--'))
  .join(' ')
  .trim();

function abbrechen(meldung: string): never {
  console.error(`\n${meldung}`);
  process.exit(1);
}

const paket = JSON.parse(readFileSync(join(PROJEKT, 'package.json'), 'utf8')) as { version: string; description: string };
const version = paket.version;

/** Zugang für Updates aus marke/update.json; ohne Datei bietet das Programm keine Updates an. */
function leseUpdateZugang(): (UpdateZugang & { token: string }) | null {
  const datei = join(MARKEN, 'update.json');
  if (!existsSync(datei)) return null;
  const roh = JSON.parse(readFileSync(datei, 'utf8')) as { repo?: unknown; schluessel?: unknown };
  const [owner, repo, rest] = String(roh.repo ?? '').split('/');
  if (!owner || !repo || rest !== undefined) abbrechen(`${relative(PROJEKT, datei)}: "repo" muss "besitzer/name" sein.`);
  if (typeof roh.schluessel !== 'string' || !roh.schluessel) abbrechen(`${relative(PROJEKT, datei)}: "schluessel" fehlt.`);
  return { owner, repo, token: roh.schluessel };
}
const zugang = leseUpdateZugang();

/** Vergleicht Versionen wie 1.2.10 und 1.2.9 */
function neuer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.replace(/^v/, '').split('.').map(Number));
  for (let i = 0; i < 3; i++) if ((x![i] ?? 0) !== (y![i] ?? 0)) return (x![i] ?? 0) > (y![i] ?? 0);
  return false;
}

// 0. Vor einem Release: ist die Version neuer als die zuletzt veröffentlichte?
let ghToken = '';
if (RELEASE) {
  if (!zugang) abbrechen('Für ein Release fehlt marke/update.json (siehe Kopf dieser Datei).');
  try {
    ghToken = process.env.GH_TOKEN?.trim() || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim();
  } catch {
    abbrechen('Die GitHub-CLI ist nicht angemeldet: gh auth login');
  }
  let letzte: string | null = null;
  try {
    letzte = execFileSync('gh', ['release', 'view', '--repo', `${zugang.owner}/${zugang.repo}`, '--json', 'tagName', '-q', '.tagName'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    // noch kein Release
  }
  if (letzte && !neuer(version, letzte)) {
    abbrechen(`Version ${version} ist nicht neuer als das letzte Release ${letzte}. Erst erhöhen: npm version patch`);
  }
  console.log(`Release ${version}${letzte ? ` (bisher ${letzte})` : ' (erstes Release)'} nach ${zugang.owner}/${zugang.repo}`);
}

// 1. Typen prüfen und Oberfläche bauen
execSync('npm run build', { cwd: PROJEKT, stdio: 'inherit' });

// 2. Programm, Server und Abhängigkeiten zu einer Datei bündeln
console.log('\nProgramm wird gebündelt …');
try {
  rmSync(BAU, { recursive: true, force: true });
} catch {
  abbrechen(`${relative(PROJEKT, BAU)} ist in Benutzung. Bitte das Programm schließen und erneut bauen.`);
}
await build({
  input: join(PROJEKT, 'programm', 'main.ts'),
  platform: 'node',
  external: ['electron'],
  logLevel: 'warn',
  output: {
    file: join(APP, 'programm', 'main.mjs'),
    format: 'esm',
    codeSplitting: false,
    banner: [
      `globalThis.AUFTRAGSVERWALTUNG_VERSION = ${JSON.stringify(version)};`,
      zugang ? `globalThis.AUFTRAGSVERWALTUNG_UPDATES = ${JSON.stringify(zugang)};` : '',
    ].join('\n'),
  },
});

// 3. Oberfläche, Marke und Paketbeschreibung dazulegen. Die Pfade entsprechen
// dem Projektordner (dist/, marke/), damit der Server sie gleich findet.
cpSync(join(PROJEKT, 'dist'), join(APP, 'dist'), { recursive: true });
if (existsSync(MARKEN)) {
  mkdirSync(join(APP, MARKEN_ORDNER));
  for (const datei of ['marke.json', 'cloud.json', 'wunsch.json', ...(MARKE.logo ? [`logo${MARKE.logo.endung}`] : [])]) {
    if (existsSync(join(MARKEN, datei))) cpSync(join(MARKEN, datei), join(APP, MARKEN_ORDNER, datei));
  }
}
writeFileSync(
  join(APP, 'package.json'),
  JSON.stringify(
    {
      name: 'auftragsverwaltung',
      productName: MARKE.name,
      version,
      description: paket.description,
      author: MARKE.name,
      type: 'module',
      main: 'programm/main.mjs',
    },
    null,
    2,
  ),
);

// Zum Ausprobieren: gleich starten, ohne Installer
if (START) {
  const electron = createRequire(import.meta.url)('electron') as string;
  console.log('\nProgramm startet …');
  spawn(electron, [APP], { stdio: 'inherit', env: process.env }).on('exit', (code) => process.exit(code ?? 0));
} else {
  // 4. Installer bauen (und beim Release hochladen)
  const symbol = existsSync(join(MARKEN, 'symbol.png')) ? join(MARKEN, 'symbol.png') : join(PROJEKT, 'programm', 'symbol.png');
  const dateiname = MARKE.name.replace(/\s+/g, '-');
  const kennung =
    MARKE.name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'programm';

  const konfig: Configuration = {
    // Bleibt über alle Versionen gleich, sonst gilt ein Update als anderes Programm.
    appId: `auftragsverwaltung.${kennung}`,
    productName: MARKE.name,
    copyright: `© ${new Date().getFullYear()} ${MARKE.name}`,
    directories: { app: relative(PROJEKT, APP), output: relative(PROJEKT, AUSGABE) },
    electronDist: join(PROJEKT, 'node_modules', 'electron', 'dist'),
    asar: true,
    // Alles Nötige steckt schon in main.mjs; ohne diese Regel packt electron-builder
    // die Abhängigkeiten des Projekts noch einmal dazu.
    files: ['**/*', '!node_modules{,/**/*}'],
    // Nur die Sprachen der Oberfläche (Menüs von Windows-Dialogen); spart Platz.
    electronLanguages: ['de', 'en-US'],
    compression: 'maximum',
    npmRebuild: false,
    win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: symbol },
    nsis: {
      // Ein Klick, ohne Fragen und ohne Administratorrechte nach %LOCALAPPDATA%\Programs
      oneClick: true,
      perMachine: false,
      runAfterFinish: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: MARKE.name,
      uninstallDisplayName: MARKE.name,
      // Daten und Einstellungen bleiben beim Deinstallieren erhalten.
      deleteAppDataOnUninstall: false,
      artifactName: `${dateiname}-Setup-\${version}.\${ext}`,
    },
    publish: zugang ? [{ provider: 'github', owner: zugang.owner, repo: zugang.repo, private: true, releaseType: 'release' }] : null,
    releaseInfo: NOTIZ ? { releaseNotes: NOTIZ } : undefined,
  };

  // Electron lädt sein Programm erst beim ersten Gebrauch, npm install holt es
  // nicht mehr. Auf einem frischen Rechner (etwa im GitHub-Workflow) hier nachholen.
  const electron = join(PROJEKT, 'node_modules', 'electron');
  if (!existsSync(join(electron, 'dist'))) {
    console.log('\nElectron wird geladen …');
    execFileSync(process.execPath, [join(electron, 'install.js')], { stdio: 'inherit' });
  }

  console.log('\nInstaller wird gebaut …');
  if (RELEASE) process.env.GH_TOKEN = ghToken;
  await builder.build({
    projectDir: PROJEKT,
    targets: builder.Platform.WINDOWS.createTarget(),
    config: konfig,
    publish: RELEASE ? 'always' : 'never',
  });

  const installer = readdirSync(AUSGABE).find((f) => f.endsWith('.exe'));
  if (!installer) abbrechen('Der Installer fehlt in der Ausgabe.');
  const groesse = (statSync(join(AUSGABE, installer)).size / 1024 / 1024).toFixed(0);
  console.log(`\nFertig: ${relative(PROJEKT, join(AUSGABE, installer))} (${groesse} MB), Version ${version}`);
  if (RELEASE) console.log(`Veröffentlicht in ${zugang!.owner}/${zugang!.repo}. Installierte Programme bieten das Update an.`);
  else if (!zugang) console.log('Ohne marke/update.json: diese Ausgabe sucht nicht nach Updates.');
}

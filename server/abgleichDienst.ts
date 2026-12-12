// Online-Abgleich im laufenden Programm: wann abgeglichen wird, Anmeldung und
// Zustand für die Oberfläche.
//
// Im vollen Abgleich alle 30 Sekunden und kurz nach jeder Änderung hier; im
// Probelauf jede Minute. Ohne Verbindung arbeitet das Programm ganz normal
// weiter, der Abgleich holt alles nach, sobald die Cloud wieder erreichbar ist.

import { hostname } from 'node:os';
import type { DatabaseSync } from 'node:sqlite';
import type { AbgleichModus, AbgleichStatus, KonfliktAnzeige, KonfliktWahl, Pruefergebnis } from '../shared/abgleich.ts';
import { ABGLEICH_MODI } from '../shared/abgleich.ts';
import {
  AbgleichFehler,
  gleicheAb,
  konfliktListe,
  leseModus,
  loeseKonflikt,
  pruefeVollstaendig,
  setzeModus,
  uebernimmCloud,
  zaehleOffen,
} from './abgleich.ts';
import type { Lauf } from './abgleich.ts';
import { leseInfo } from './abgleichDb.ts';
import { CloudVerbindung, pruefeZugang } from './cloud.ts';
import type { CloudZugang, Tresor } from './cloud.ts';

const ABSTAND_VOLL = 30_000;
const ABSTAND_PROBELAUF = 60_000;
const NACH_AENDERUNG = 3_000;
/** Ohne Verbindung seltener versuchen, höchstens alle 5 Minuten */
const MAX_PAUSE = 5 * 60_000;

export class DienstFehler extends Error {
  status: number;
  constructor(meldung: string, status = 400) {
    super(meldung);
    this.status = status;
  }
}

export interface DienstOptionen {
  /** Die gerade geöffnete Datenbank (wechselt mit dem Datenordner) */
  db(): DatabaseSync;
  zugang: CloudZugang | null;
  speichereZugang(zugang: CloudZugang | null): void;
  tresor: Tresor;
  /** Sicherungskopie anlegen, bevor fremde Änderungen übernommen werden */
  sichere(anlass: string): void;
  /** Daten hier wurden durch den Abgleich verändert */
  geaendert(): void;
  /** Grund, warum es hier keinen Abgleich gibt (z. B. Demo-Modus) */
  gesperrt?: string;
  /** Für Tests: Uhr abschalten */
  ohneUhr?: boolean;
}

export interface AbgleichDienst {
  status(): AbgleichStatus;
  setzeZugang(url: unknown, schluessel: unknown): AbgleichStatus;
  anmelden(email: unknown, passwort: unknown): Promise<AbgleichStatus>;
  abmelden(): Promise<AbgleichStatus>;
  setzeModus(modus: unknown): Promise<AbgleichStatus>;
  /** Gleich abgleichen und auf das Ergebnis warten */
  jetzt(): Promise<AbgleichStatus>;
  pruefeVollstaendig(): Promise<Pruefergebnis>;
  /** Daten hier durch die aus der Cloud ersetzen (nach Rückfrage in der Oberfläche) */
  uebernehmeCloud(): Promise<AbgleichStatus>;
  konflikte(): KonfliktAnzeige[];
  loese(uid: unknown, wahl: unknown): Promise<AbgleichStatus>;
  /** Hier wurde etwas geändert: bald hochladen */
  geaendert(): void;
  /** Wartet, bis ein laufender Abgleich fertig ist, und hält weitere an, solange f läuft */
  exklusiv<T>(f: () => T | Promise<T>): Promise<T>;
  schliesse(): Promise<void>;
}

export function starteAbgleichDienst(o: DienstOptionen): AbgleichDienst {
  let zugang = o.gesperrt ? null : o.zugang;
  let verbindung = zugang ? new CloudVerbindung(zugang, o.tresor) : null;
  let laeuft: Promise<void> | null = null;
  let gesperrt: Promise<unknown> | null = null;
  let fehler: { text: string; art: string } | null = null;
  let hinweise: string[] = [];
  let datenStand = 0;
  let pause = 0;
  let uhr: NodeJS.Timeout | null = null;
  let geschlossen = false;
  const geraet = hostname().slice(0, 100);

  function modus(): AbgleichModus {
    return leseModus(o.db());
  }

  function status(): AbgleichStatus {
    const db = o.db();
    const { offen, konflikte } = zaehleOffen(db);
    let pruefung: Pruefergebnis | null = null;
    try {
      pruefung = JSON.parse(leseInfo(db, 'pruefung') ?? 'null') as Pruefergebnis | null;
    } catch {
      pruefung = null;
    }
    return {
      gesperrt: o.gesperrt ?? null,
      eingerichtet: zugang != null,
      url: zugang?.url ?? '',
      schluessel: zugang?.schluessel ?? '',
      angemeldet: verbindung?.angemeldet() ?? null,
      modus: modus(),
      laeuft: laeuft != null,
      zuletzt: leseInfo(db, 'zuletzt'),
      fehler: fehler?.text ?? null,
      verbunden: leseInfo(db, 'betrieb') != null,
      fremdeDaten: fehler?.art === 'fremde_daten',
      wartet: fehler?.art === 'wartet',
      hinweise,
      offen,
      konflikte,
      pruefung,
      datenStand,
    };
  }

  function zaehleUebernommenes(lauf: Lauf | null): void {
    const h = lauf?.holen;
    const hier = (h ? h.neu + h.geaendert + h.geloescht + h.zusammengefuehrt : 0) + (lauf?.hoch.zusammengefuehrt ?? 0);
    if (hier > 0) {
      datenStand += 1;
      o.geaendert();
    }
  }

  /** Ein Durchlauf; nie zwei gleichzeitig */
  function lauf(): Promise<void> {
    if (laeuft) return laeuft;
    laeuft = (async () => {
      if (gesperrt) await gesperrt.catch(() => null);
      if (!verbindung || !verbindung.angemeldet() || modus() === 'aus') return;
      const db = o.db();
      try {
        const ergebnis = await gleicheAb(db, verbindung, { geraet, sichere: o.sichere });
        if (db !== o.db()) return; // Datenordner wurde inzwischen gewechselt
        fehler = null;
        pause = 0;
        hinweise = ergebnis?.hoch.hinweise.slice(0, 20) ?? [];
        zaehleUebernommenes(ergebnis);
        if (ergebnis?.pruefung && !ergebnis.pruefung.sauber) console.error('Abgleich: Prüfung fehlgeschlagen', ergebnis.pruefung);
      } catch (f) {
        if (f instanceof AbgleichFehler) {
          fehler = { text: f.message, art: f.art };
          if (f.art !== 'verbindung' && f.art !== 'wartet') console.error(`Abgleich: ${f.message}`);
          pause = f.art === 'verbindung' ? Math.min(MAX_PAUSE, Math.max(ABSTAND_VOLL, pause * 2)) : 0;
        } else {
          // Unerwartet: anhalten und melden. Wegen der Transaktionen ist hier nichts halb geschrieben.
          console.error('Abgleich fehlgeschlagen:', f);
          fehler = { text: `Abgleich angehalten: ${f instanceof Error ? f.message : String(f)}`, art: 'intern' };
        }
      }
    })().finally(() => {
      laeuft = null;
      plane();
    });
    return laeuft;
  }

  function plane(warten?: number): void {
    if (o.ohneUhr || geschlossen) return;
    if (uhr) clearTimeout(uhr);
    uhr = null;
    const m = modus();
    if (m === 'aus' || !verbindung?.angemeldet()) return;
    // Nach Fehlern, die nur ein Mensch lösen kann, nicht immer wieder versuchen.
    if (fehler && ['fremde_daten', 'anderer_betrieb', 'abgemeldet'].includes(fehler.art)) return;
    const abstand = warten ?? (pause || (m === 'voll' ? ABSTAND_VOLL : ABSTAND_PROBELAUF));
    uhr = setTimeout(() => void lauf(), abstand);
    uhr.unref();
  }

  async function exklusiv<T>(f: () => T | Promise<T>): Promise<T> {
    while (gesperrt) await gesperrt.catch(() => null);
    const sperre = (async () => {
      if (laeuft) await laeuft;
      return f();
    })();
    gesperrt = sperre;
    try {
      return await sperre;
    } finally {
      if (gesperrt === sperre) gesperrt = null;
    }
  }

  plane(5_000);

  return {
    status,
    setzeZugang(url, schluessel) {
      if (o.gesperrt) throw new DienstFehler(o.gesperrt, 409);
      if (modus() !== 'aus') throw new DienstFehler('Bitte den Abgleich erst ausschalten.', 409);
      const neu = pruefeZugangOderFehler(url, schluessel);
      zugang = neu;
      verbindung = new CloudVerbindung(neu, o.tresor);
      o.tresor.schreibe(null);
      o.speichereZugang(neu);
      fehler = null;
      return status();
    },
    async anmelden(email, passwort) {
      if (!verbindung) throw new DienstFehler('Bitte zuerst Projekt-Adresse und Schlüssel eintragen.', 409);
      const e = String(email ?? '').trim();
      const p = String(passwort ?? '');
      if (!e || !p) throw new DienstFehler('Bitte E-Mail-Adresse und Passwort eingeben.');
      try {
        await verbindung.anmelden(e, p);
      } catch (f) {
        throw new DienstFehler(f instanceof Error ? f.message : 'Anmeldung fehlgeschlagen.', 400);
      }
      fehler = null;
      plane(1_000);
      return status();
    },
    async abmelden() {
      await exklusiv(async () => {
        await verbindung?.abmelden();
        fehler = null;
      });
      plane();
      return status();
    },
    async setzeModus(neu) {
      if (!(ABGLEICH_MODI as readonly unknown[]).includes(neu)) throw new DienstFehler('Ungültige Auswahl.');
      await exklusiv(() => {
        setzeModus(o.db(), neu as AbgleichModus);
        fehler = null;
        hinweise = [];
      });
      plane(1_000);
      return status();
    },
    async jetzt() {
      if (!verbindung?.angemeldet()) throw new DienstFehler('Nicht angemeldet.', 409);
      if (modus() === 'aus') throw new DienstFehler('Der Abgleich ist ausgeschaltet.', 409);
      fehler = null;
      await lauf();
      return status();
    },
    async pruefeVollstaendig() {
      if (!verbindung?.angemeldet()) throw new DienstFehler('Nicht angemeldet.', 409);
      const betrieb = leseInfo(o.db(), 'betrieb');
      if (!betrieb) throw new DienstFehler('Dieser Datenordner wurde noch nie abgeglichen.', 409);
      return exklusiv(async () => {
        const v = verbindung!;
        try {
          const ergebnis = await pruefeVollstaendig(o.db(), v, betrieb);
          return ergebnis;
        } catch (f) {
          throw new DienstFehler(f instanceof Error ? f.message : String(f), 502);
        }
      });
    },
    async uebernehmeCloud() {
      if (!verbindung?.angemeldet()) throw new DienstFehler('Nicht angemeldet.', 409);
      if (modus() !== 'voll') throw new DienstFehler('Daten aus der Cloud übernehmen geht nur im vollen Abgleich.', 409);
      await exklusiv(async () => {
        try {
          await uebernimmCloud(o.db(), verbindung!, o.sichere);
        } catch (f) {
          throw new DienstFehler(f instanceof Error ? f.message : String(f), 502);
        }
        fehler = null;
        datenStand += 1;
        o.geaendert();
      });
      await lauf();
      return status();
    },
    konflikte: () => konfliktListe(o.db()),
    async loese(uid, wahl) {
      if (typeof uid !== 'string') throw new DienstFehler('Ungültige Anfrage.');
      const gueltig =
        wahl === 'behalten' ||
        wahl === 'loeschen' ||
        wahl === 'wiederherstellen' ||
        (wahl != null &&
          typeof wahl === 'object' &&
          !Array.isArray(wahl) &&
          Object.values(wahl).every((w) => w === 'lokal' || w === 'cloud'));
      if (!gueltig) throw new DienstFehler('Ungültige Auswahl.');
      await exklusiv(() => {
        try {
          loeseKonflikt(o.db(), uid, wahl as KonfliktWahl);
        } catch (f) {
          throw new DienstFehler(f instanceof Error ? f.message : String(f), 409);
        }
      });
      datenStand += 1;
      o.geaendert();
      plane(NACH_AENDERUNG);
      return status();
    },
    geaendert() {
      if (modus() === 'voll' && !laeuft && (!fehler || fehler.art === 'verbindung')) plane(NACH_AENDERUNG);
    },
    exklusiv,
    async schliesse() {
      geschlossen = true;
      if (uhr) clearTimeout(uhr);
      await laeuft?.catch(() => null);
    },
  };
}

function pruefeZugangOderFehler(url: unknown, schluessel: unknown): CloudZugang {
  try {
    return pruefeZugang(url, schluessel);
  } catch (f) {
    throw new DienstFehler(f instanceof Error ? f.message : String(f));
  }
}
